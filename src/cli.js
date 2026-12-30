#!/usr/bin/env node
import path from 'node:path';
import fs from 'node:fs';
import { loadEnv, readJson, PROJECT_ROOT } from './core/util.js';
import { diffOpenApiSpecs } from './core/openapi-diff.js';
import { compileRules } from './core/rules.js';
import { scanRepo } from './core/scanner.js';
import { createStore } from './core/store.js';
import { executeMigration } from './core/engine.js';
import { startServer } from './server/server.js';

loadEnv();

const [, , command, ...rest] = process.argv;

function parseFlags(args) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq !== -1) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else if (i + 1 < args.length && !args[i + 1].startsWith('--')) {
        flags[a.slice(2)] = args[++i];
      } else {
        flags[a.slice(2)] = true;
      }
    } else {
      positional.push(a);
    }
  }
  return { flags, positional };
}

function printHelp() {
  console.log(`
PatchShip — Self-Maintaining APIs CLI

Usage:
  patchship serve [--port 4321]
      Start the PatchShip REST API and interactive web dashboard.

  patchship diff <old-spec.json> <new-spec.json> [--json]
      Diff two OpenAPI 3.x specs and print detected breaking changes + rules.

  patchship scan <repo-path> --old <v1.json> --new <v2.json> [--manifest <m.json>]
      Scan a local repository for breaking API call sites (read-only).

  patchship migrate <repo-path> --old <v1.json> --new <v2.json> [--manifest <m.json>] [--apply] [--test "cmd"]
      Isolate, patch, verify tests, and generate a unified diff & PR bundle.

  patchship demo
      Run all seeded demo migrations end-to-end and print verified results.
`);
}

async function main() {
  const { flags, positional } = parseFlags(rest);

  switch (command) {
    case 'diff': {
      const [oldPath, newPath] = positional;
      if (!oldPath || !newPath) {
        console.error('Usage: patchship diff <old-spec.json> <new-spec.json>');
        process.exit(1);
      }
      const oldSpec = readJson(path.resolve(oldPath));
      const newSpec = readJson(path.resolve(newPath));
      const result = diffOpenApiSpecs(oldSpec, newSpec);
      if (flags.json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }
      console.log(`\nDiff: ${result.oldInfo.title} ${result.oldInfo.version} -> ${result.newInfo.version}`);
      console.log(`Breaking changes: ${result.summary.breakingChanges} | Warnings: ${result.summary.warnings} | Auto-fix rules: ${result.summary.autoFixableRules}\n`);
      for (const c of result.changes) {
        console.log(`  [${c.severity.toUpperCase()}] ${c.category}: ${c.message}`);
      }
      console.log('\nCompiled rules:');
      for (const r of result.rules) {
        console.log(`  - (${r.type}) ${r.description}`);
      }
      return;
    }

    case 'scan': {
      const [repoArg] = positional;
      if (!repoArg || !flags.old || !flags.new) {
        console.error('Usage: patchship scan <repo-path> --old <v1.json> --new <v2.json> [--manifest <m.json>]');
        process.exit(1);
      }
      const oldSpec = readJson(path.resolve(flags.old));
      const newSpec = readJson(path.resolve(flags.new));
      const manifest = flags.manifest ? readJson(path.resolve(flags.manifest)) : null;
      const diff = diffOpenApiSpecs(oldSpec, newSpec);
      const rules = compileRules(diff.rules, manifest);
      const report = scanRepo(path.resolve(repoArg), rules);
      if (flags.json) {
        console.log(JSON.stringify(report, null, 2));
        return;
      }
      console.log(`\nScanned ${report.filesScanned} file(s); ${report.filesAffected} affected (${report.totalFindings} finding(s))\n`);
      for (const f of report.findings) {
        console.log(`  ${f.filePath}:${f.line}:${f.column}  [${f.ruleType}] ${f.snippet}`);
      }
      return;
    }

    case 'migrate': {
      const [repoArg] = positional;
      if (!repoArg || !flags.old || !flags.new) {
        console.error('Usage: patchship migrate <repo-path> --old <v1.json> --new <v2.json> [--manifest <m.json>] [--apply] [--test "cmd"]');
        process.exit(1);
      }
      const absRepo = path.resolve(repoArg);
      const oldSpec = readJson(path.resolve(flags.old));
      const newSpec = readJson(path.resolve(flags.new));
      const manifest = flags.manifest ? readJson(path.resolve(flags.manifest)) : null;
      const diff = diffOpenApiSpecs(oldSpec, newSpec);
      const rules = compileRules(diff.rules, manifest);
      const store = createStore();
      const campaign = {
        id: 'cmp_cli',
        name: `${newSpec.info?.title || 'API'} ${oldSpec.info?.version || 'v1'} -> ${newSpec.info?.version || 'v2'}`,
        fromVersion: oldSpec.info?.version || 'v1',
        toVersion: newSpec.info?.version || 'v2',
        diff,
        rules,
      };
      const repo = {
        id: 'repo_cli',
        name: path.basename(absRepo),
        kind: 'local',
        localPath: absRepo,
        testCommand: typeof flags.test === 'string' ? flags.test : null,
      };
      const run = await executeMigration({
        campaign,
        repo,
        store,
        mode: 'migrate',
        applyToSource: Boolean(flags.apply),
        onProgress: (e) => console.log(`  [${e.step}] ${e.status.toUpperCase()} — ${e.detail}`),
      });
      console.log(`\nStatus: ${run.status.toUpperCase()} | Confidence: ${Math.round((run.confidence || 0) * 100)}%`);
      console.log(`Files changed: ${run.diff?.filesChanged || 0} (+${run.diff?.additions || 0} / -${run.diff?.deletions || 0})`);
      if (run.pr?.patchPath) {
        console.log(`PR patch saved: ${run.pr.patchPath}`);
        console.log(`PR summary saved: ${run.pr.mdPath}`);
      }
      if (run.status === 'failed' || (run.afterTest && !run.afterTest.ok)) {
        process.exit(1);
      }
      return;
    }

    case 'demo': {
      const store = createStore();
      store.resetToSeed();
      const state = store.load();
      console.log('\nRunning PatchShip End-to-End Demo across seeded sample repositories...\n');
      let anyFail = false;
      for (const repo of state.repos) {
        const campaign = state.campaigns.find((c) => c.id === repo.suggestedCampaignId) || state.campaigns[0];
        if (!campaign) continue;
        console.log(`=== ${repo.name}  x  ${campaign.name} ===`);
        const run = await executeMigration({
          campaign,
          repo,
          store,
          mode: 'migrate',
          onProgress: (e) => console.log(`  [${e.step}] ${e.status.toUpperCase()} — ${e.detail}`),
        });
        console.log(`  => ${run.status.toUpperCase()} | Before: ${run.beforeTest?.ok ? 'PASS' : 'FAIL'} | After: ${run.afterTest?.ok ? 'PASS' : 'FAIL'} | Diff: +${run.diff?.additions || 0}/-${run.diff?.deletions || 0} | Confidence: ${Math.round((run.confidence || 0) * 100)}%\n`);
        if (!run.afterTest?.ok || run.status === 'failed') anyFail = true;
      }
      const m = store.getMetrics();
      console.log(`Summary: ${m.verifiedPass}/${m.totalMigrations} verified PASS (${m.ciPassRate}%), ${m.totalSitesFixed} call sites fixed across ${m.totalFilesModified} file(s).`);
      console.log(`Tip: run \`npm start\` to inspect all diffs & test logs in the web dashboard.\n`);
      if (anyFail) process.exit(1);
      return;
    }

    case 'serve': {
      const port = Number(flags.port || process.env.PORT || 4321);
      const host = typeof flags.host === 'string' ? flags.host : (process.env.HOST || '127.0.0.1');
      await startServer({ port, host });
      return;
    }

    case 'help':
    case '--help':
    case '-h':
    case undefined: {
      printHelp();
      return;
    }

    default: {
      console.error(`Unknown command: ${command}`);
      printHelp();
      process.exit(1);
    }
  }
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
