import fs from 'node:fs';
import path from 'node:path';
import { copyDirSync, nowIso, uid } from './util.js';
import { scanRepo } from './scanner.js';
import { patchRepoDeterministic, repairWithLlm, detectLlmProvider } from './patcher.js';
import { combineDiffs } from './diff.js';
import { runVerification } from './verifier.js';
import { downloadGithubRepoSnapshot, openGithubPullRequest, saveLocalPrBundle } from './github.js';

/**
 * Core PatchShip migration orchestrator.
 * Runs the full Self-Maintaining API pipeline inside an isolated workspace so
 * consumer repositories are NEVER corrupted unless explicitly approved/applied.
 */

export async function executeMigration({
  campaign,
  repo,
  store,
  mode = 'migrate', // 'scan' | 'migrate'
  applyToSource = false,
  openPr = false,
  onProgress = () => {},
}) {
  const runId = uid('run');
  const startTime = Date.now();
  const runsRoot = path.join(store.dataDir, 'runs', runId);
  const workDir = path.join(runsRoot, 'work');
  const prOutDir = path.join(store.dataDir, 'prs');
  const timeline = [];

  const logStep = (step, status, detail) => {
    const entry = { ts: nowIso(), step, status, detail };
    timeline.push(entry);
    onProgress(entry);
  };

  try {
    // 1. Prepare workspace
    let sourceDir = repo.localPath;
    if (repo.kind === 'github') {
      logStep('clone', 'running', `Downloading snapshot of ${repo.githubOwner}/${repo.githubRepo}`);
      await downloadGithubRepoSnapshot({
        owner: repo.githubOwner,
        repo: repo.githubRepo,
        destDir: workDir,
      });
      sourceDir = workDir;
      logStep('clone', 'done', `Downloaded ${repo.githubOwner}/${repo.githubRepo}`);
    } else {
      if (!sourceDir || !fs.existsSync(sourceDir)) {
        throw new Error(`Local repository path does not exist: ${sourceDir}`);
      }
      logStep('prepare', 'running', `Isolating workspace copy of ${repo.name}`);
      copyDirSync(sourceDir, workDir);
      // Link node_modules if present so real deps work without copying GBs
      const srcNm = path.join(sourceDir, 'node_modules');
      const dstNm = path.join(workDir, 'node_modules');
      if (fs.existsSync(srcNm) && !fs.existsSync(dstNm)) {
        fs.symlinkSync(srcNm, dstNm, process.platform === 'win32' ? 'junction' : 'dir');
      }
      logStep('prepare', 'done', `Isolated workspace ready`);
    }

    // 2. Scan repository for affected call sites
    logStep('scan', 'running', `Scanning repository against ${campaign.rules.length} migration rule(s)`);
    const scan = scanRepo(workDir, campaign.rules);
    logStep('scan', 'done', `Found ${scan.totalFindings} hit(s) across ${scan.filesAffected} file(s)`);

    if (mode === 'scan') {
      const scanRun = {
        id: runId,
        mode: 'scan',
        status: scan.totalFindings > 0 ? 'affected' : 'clean',
        campaignId: campaign.id,
        campaignName: campaign.name,
        repoId: repo.id,
        repoName: repo.name,
        createdAt: nowIso(),
        durationMs: Date.now() - startTime,
        scan,
        breakingChanges: campaign.diff?.changes || [],
        timeline,
      };
      store.addRun(scanRun);
      return scanRun;
    }

    // 3. Run baseline tests BEFORE patching (proves migration fixes real failing contract checks)
    logStep('baseline_test', 'running', 'Running pre-migration test suite');
    const beforeTest = await runVerification(workDir, repo.testCommand);
    logStep(
      'baseline_test',
      beforeTest.ok ? 'done' : 'warning',
      beforeTest.skipped
        ? 'No test suite detected'
        : beforeTest.ok
          ? `PASS (${beforeTest.durationMs}ms)`
          : `FAIL exit ${beforeTest.exitCode} (${beforeTest.durationMs}ms) — expected before migration`
    );

    // 4. Deterministic patch pass
    logStep('patch', 'running', 'Applying deterministic migration rules');
    const patchResult = patchRepoDeterministic(workDir, campaign.rules);
    logStep(
      'patch',
      'done',
      `Modified ${patchResult.filesModified} file(s) (${patchResult.totalReplacements} replacement(s))`
    );

    // 5. Post-migration verification test pass
    logStep('verify_test', 'running', 'Running post-migration verification tests');
    let afterTest = await runVerification(workDir, repo.testCommand);
    logStep(
      'verify_test',
      afterTest.ok ? 'done' : 'warning',
      afterTest.skipped
        ? 'No test suite detected'
        : afterTest.ok
          ? `PASS (${afterTest.durationMs}ms)`
          : `FAIL exit ${afterTest.exitCode} (${afterTest.durationMs}ms)`
    );

    // 6. Optional LLM repair pass if deterministic patch left failing tests
    let repair = {
      used: false,
      available: Boolean(detectLlmProvider()),
      reason: afterTest.ok ? 'Not needed — deterministic rules passed verification.' : 'No LLM API key configured.',
    };
    const fileChangesMap = new Map(
      patchResult.fileChanges.map((fc) => [fc.filePath, { ...fc }])
    );

    if (!afterTest.ok && !afterTest.skipped && detectLlmProvider()) {
      logStep('llm_repair', 'running', 'Invoking LLM repair loop on failing test output');
      const candidates = Array.from(new Set([
        ...patchResult.fileChanges.map((f) => f.filePath),
        ...scan.affectedFiles.map((f) => f.filePath),
      ]));
      const llmRes = await repairWithLlm({
        workDir,
        filePaths: candidates,
        testOutput: `${afterTest.stdout}\n${afterTest.stderr}`,
        changes: campaign.diff?.changes || [],
        rules: campaign.rules,
      });
      repair = { ...llmRes, available: true };
      if (llmRes.editsApplied > 0) {
        for (const fc of llmRes.fileChanges) {
          const prev = fileChangesMap.get(fc.filePath);
          fileChangesMap.set(fc.filePath, {
            filePath: fc.filePath,
            before: prev ? prev.before : fc.before,
            after: fc.after,
            replacements: (prev?.replacements || 0) + 1,
            appliedRules: prev?.appliedRules || [{ ruleId: 'llm_repair', ruleType: 'llm', description: llmRes.explanation || 'LLM repair', hits: 1 }],
          });
        }
        afterTest = await runVerification(workDir, repo.testCommand);
        logStep('llm_repair', afterTest.ok ? 'done' : 'warning', `Applied ${llmRes.editsApplied} LLM edit(s); re-test ${afterTest.ok ? 'PASS' : 'FAIL'}`);
      } else {
        logStep('llm_repair', 'warning', llmRes.reason || 'LLM proposed no edits');
      }
    }

    // 7. Re-scan after patch to measure residual unmigrated references
    const postScan = scanRepo(workDir, campaign.rules);
    const mergedChanges = Array.from(fileChangesMap.values()).filter((fc) => fc.before !== fc.after);
    const diff = combineDiffs(mergedChanges);

    // 8. Confidence score
    const confidence = computeConfidence({
      scan,
      postScan,
      diff,
      beforeTest,
      afterTest,
      repair,
    });

    // 9. Determine status
    let status = 'no_changes';
    if (diff.filesChanged > 0 && afterTest.ok) {
      status = 'ready';
    } else if (diff.filesChanged > 0 && !afterTest.ok) {
      status = 'needs_review';
    } else if (scan.totalFindings === 0) {
      status = 'clean';
    }

    const run = {
      id: runId,
      mode: 'migrate',
      status,
      campaignId: campaign.id,
      campaignName: campaign.name,
      repoId: repo.id,
      repoName: repo.name,
      repoKind: repo.kind,
      createdAt: nowIso(),
      durationMs: Date.now() - startTime,
      workDir,
      confidence,
      scan,
      postScan,
      patch: {
        filesModified: patchResult.filesModified,
        totalReplacements: patchResult.totalReplacements,
      },
      appliedRules: patchResult.appliedSummary,
      breakingChanges: campaign.diff?.changes || [],
      beforeTest,
      afterTest,
      repair,
      diff,
      // Store file contents for one-click PR opening / apply later
      fileChanges: mergedChanges.map((fc) => ({
        filePath: fc.filePath,
        after: fc.after,
      })),
      pr: null,
      timeline,
    };

    // 10. Save PR bundle preview (always)
    if (diff.filesChanged > 0) {
      run.pr = saveLocalPrBundle({ outDir: prOutDir, campaign, run });
      logStep('pr_bundle', 'done', `Prepared PR preview (${run.pr.branch})`);
    }

    // 11. Optionally apply changes back to local source repo
    if (applyToSource && repo.kind === 'local' && diff.filesChanged > 0) {
      applyFileChangesToLocalRepo(repo.localPath, mergedChanges);
      run.status = 'applied';
      logStep('apply', 'done', `Applied ${mergedChanges.length} file(s) to ${repo.localPath}`);
    }

    // 12. Optionally open real GitHub PR
    if (openPr && repo.kind === 'github' && diff.filesChanged > 0) {
      logStep('github_pr', 'running', `Opening Pull Request on ${repo.githubOwner}/${repo.githubRepo}`);
      const ghPr = await openGithubPullRequest({
        owner: repo.githubOwner,
        repo: repo.githubRepo,
        campaign,
        run,
        fileChanges: mergedChanges,
      });
      run.pr = ghPr;
      run.status = 'pr_opened';
      logStep('github_pr', 'done', `Opened PR #${ghPr.number}: ${ghPr.url}`);
    }

    store.addRun(run);
    return run;
  } catch (err) {
    logStep('error', 'failed', err.message);
    const failedRun = {
      id: runId,
      mode,
      status: 'failed',
      error: err.message,
      campaignId: campaign.id,
      campaignName: campaign.name,
      repoId: repo.id,
      repoName: repo.name,
      createdAt: nowIso(),
      durationMs: Date.now() - startTime,
      timeline,
    };
    store.addRun(failedRun);
    return failedRun;
  }
}

export function applyFileChangesToLocalRepo(localPath, fileChanges) {
  const root = path.resolve(localPath);
  for (const fc of fileChanges) {
    const abs = path.resolve(root, fc.filePath);
    if (!abs.startsWith(root + path.sep)) {
      throw new Error(`Refusing to write outside repository root: ${fc.filePath}`);
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, fc.after, 'utf8');
  }
}

function computeConfidence({ scan, postScan, diff, beforeTest, afterTest, repair }) {
  if (diff.filesChanged === 0 && scan.totalFindings === 0) return 1.0;
  let score = 0.45;
  if (afterTest?.ok && !afterTest.skipped) score += 0.38;
  else if (afterTest?.skipped) score += 0.12;
  if (beforeTest && !beforeTest.ok && afterTest?.ok) score += 0.08;
  if (postScan.totalFindings === 0) score += 0.09;
  else if (scan.totalFindings > 0) {
    const reduction = Math.max(0, 1 - postScan.totalFindings / scan.totalFindings);
    score += 0.07 * reduction;
  }
  if (repair?.used && repair.editsApplied > 0) score -= 0.04;
  return Math.max(0.05, Math.min(0.99, Number(score.toFixed(2))));
}
