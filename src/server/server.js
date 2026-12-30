import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv, safeJsonParse } from '../core/util.js';
import { createStore } from '../core/store.js';
import { diffOpenApiSpecs } from '../core/openapi-diff.js';
import { compileRules } from '../core/rules.js';
import { detectLlmProvider } from '../core/patcher.js';
import { applyFileChangesToLocalRepo, executeMigration } from '../core/engine.js';
import { getGithubStatus, listUserGithubRepos, openGithubPullRequest } from '../core/github.js';
import { renderMigrationReportHtml } from '../core/report.js';
import { applyRulesToContent } from '../core/patcher.js';
import { createUnifiedDiff } from '../core/diff.js';
import { generateGithubActionWorkflow, generatePatchshipConfig } from '../core/policy.js';
import { createGrowthStore } from '../core/events.js';
import { buildLlmsTxt, generateAgentPrompt, generateTargetedChecklist } from '../core/agent-kit.js';
import { createBillingStore, createStripeCheckoutSession, verifyStripeCheckoutSession } from '../core/billing.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_DIR = path.resolve(__dirname, '..', 'web');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

function readBody(req, maxBytes = 5 * 1024 * 1024) {
  // Support serverless runtimes (e.g., Vercel) that pre-parse JSON into req.body
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      return Promise.resolve(req.body);
    }
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body);
    if (!raw) return Promise.resolve({});
    const parsed = safeJsonParse(raw);
    if (parsed === null) {
      const err = new Error('Invalid JSON request body');
      err.status = 400;
      return Promise.reject(err);
    }
    return Promise.resolve(parsed);
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        const err = new Error('Request body too large');
        err.status = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      const parsed = safeJsonParse(raw);
      if (parsed === null) {
        const err = new Error('Invalid JSON request body');
        err.status = 400;
        return reject(err);
      }
      resolve(parsed);
    });
    req.on('error', reject);
  });
}

function sanitizeRunForList(run) {
  // Keep payload lean in list views
  return {
    id: run.id,
    mode: run.mode,
    status: run.status,
    campaignId: run.campaignId,
    campaignName: run.campaignName,
    repoId: run.repoId,
    repoName: run.repoName,
    repoKind: run.repoKind,
    createdAt: run.createdAt,
    durationMs: run.durationMs,
    confidence: run.confidence,
    error: run.error || null,
    scan: run.scan ? {
      filesScanned: run.scan.filesScanned,
      filesAffected: run.scan.filesAffected,
      totalFindings: run.scan.totalFindings,
    } : null,
    patch: run.patch || null,
    diff: run.diff ? {
      filesChanged: run.diff.filesChanged,
      additions: run.diff.additions,
      deletions: run.diff.deletions,
    } : null,
    beforeTest: run.beforeTest ? {
      ok: run.beforeTest.ok,
      skipped: run.beforeTest.skipped,
      exitCode: run.beforeTest.exitCode,
      durationMs: run.beforeTest.durationMs,
    } : null,
    afterTest: run.afterTest ? {
      ok: run.afterTest.ok,
      skipped: run.afterTest.skipped,
      exitCode: run.afterTest.exitCode,
      durationMs: run.afterTest.durationMs,
    } : null,
    pr: run.pr ? {
      mode: run.pr.mode,
      number: run.pr.number || null,
      url: run.pr.url || null,
      branch: run.pr.branch,
      title: run.pr.title,
    } : null,
  };
}

export function createAppServer({
  store = createStore(),
  growth = createGrowthStore(store.dataDir),
  billing = createBillingStore(store.dataDir),
} = {}) {
  loadEnv();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();

    try {
      // --- Public /llms.txt (Fern/Stripe-style machine-readable index for AI agents) ---
      if (pathname === '/llms.txt' && method === 'GET') {
        const hostHeader = req.headers.host || 'patchship.vercel.app';
        const proto = req.headers['x-forwarded-proto'] || (hostHeader.startsWith('127.') ? 'http' : 'https');
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end(buildLlmsTxt({ baseUrl: `${proto}://${hostHeader}` }));
      }

      // --- API routes ---
      if (pathname === '/api/health' && method === 'GET') {
        const llm = detectLlmProvider();
        return sendJson(res, 200, {
          ok: true,
          service: 'patchship',
          version: '1.0.0',
          nodeVersion: process.version,
          githubTokenConfigured: Boolean(process.env.GITHUB_TOKEN),
          stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY),
          llmProvider: llm ? llm.provider : null,
          llmModel: llm ? llm.model : null,
        });
      }

      // --- Real Billing, Entitlements & 402 Paywall API ---
      if (pathname === '/api/billing/status' && method === 'GET') {
        const reposCount = store.load().repos.length;
        return sendJson(res, 200, billing.getStatus({ reposCount }));
      }

      if (pathname === '/api/billing/checkout' && method === 'POST') {
        const body = await readBody(req);
        const planId = String(body.plan || 'growth');
        if (!['growth', 'enterprise'].includes(planId)) {
          return sendError(res, 400, 'Choose `growth` or `enterprise` to upgrade.');
        }
        if (planId === 'enterprise') {
          return sendJson(res, 200, {
            mode: process.env.STRIPE_SECRET_KEY ? 'contact' : 'sandbox',
            plan: 'enterprise',
            message: 'Enterprise uses custom invoicing. Request a pilot on /#pilot or activate sandbox Enterprise preview.',
            pilotUrl: '/#pilot',
          });
        }
        const hostHeader = req.headers.host || '127.0.0.1:4321';
        const proto = req.headers['x-forwarded-proto'] || (hostHeader.startsWith('127.') ? 'http' : 'https');
        if (process.env.STRIPE_SECRET_KEY) {
          const session = await createStripeCheckoutSession({ planId, baseUrl: `${proto}://${hostHeader}` });
          return sendJson(res, 200, { mode: 'stripe', plan: planId, url: session.url, sessionId: session.sessionId });
        }
        return sendJson(res, 200, {
          mode: 'sandbox',
          plan: planId,
          message: 'Stripe is not configured (STRIPE_SECRET_KEY unset). Confirm to activate Growth in labeled sandbox billing mode — no card charged.',
        });
      }

      if (pathname === '/api/billing/activate' && method === 'POST') {
        const body = await readBody(req);
        const planId = String(body.plan || 'growth');
        if (process.env.STRIPE_SECRET_KEY) {
          // Strict verification against Stripe API when live billing is enabled
          if (!body.sessionId) {
            return sendError(res, 402, 'Completed Stripe Checkout sessionId is required when live billing is enabled.');
          }
          const verified = await verifyStripeCheckoutSession(body.sessionId);
          if (!verified?.paid) {
            return sendError(res, 402, 'Stripe Checkout session has not been paid.');
          }
          billing.setPlan(verified.plan, {
            mode: 'stripe',
            note: `Activated via Stripe Checkout (${body.sessionId})`,
            stripeCustomerId: verified.customerId,
            stripeSubscriptionId: verified.subscriptionId,
          });
        } else {
          billing.setPlan(planId, {
            mode: 'sandbox',
            note: `Sandbox upgrade to ${planId} (no card charged — STRIPE_SECRET_KEY unset)`,
          });
        }
        const reposCount = store.load().repos.length;
        return sendJson(res, 200, billing.getStatus({ reposCount }));
      }

      if (pathname === '/api/billing/downgrade' && method === 'POST') {
        billing.setPlan('starter', {
          mode: process.env.STRIPE_SECRET_KEY ? 'stripe' : 'sandbox',
          note: 'Downgraded workspace to Starter ($0/mo)',
        });
        const reposCount = store.load().repos.length;
        return sendJson(res, 200, billing.getStatus({ reposCount }));
      }

      if (pathname === '/api/config/reload' && method === 'POST') {
        loadEnv(undefined, { override: true });
        const llm = detectLlmProvider();
        return sendJson(res, 200, {
          ok: true,
          githubTokenConfigured: Boolean(process.env.GITHUB_TOKEN),
          llmProvider: llm ? llm.provider : null,
          llmModel: llm ? llm.model : null,
        });
      }

      if (pathname === '/api/overview' && method === 'GET') {
        const state = store.load();
        const llm = detectLlmProvider();
        return sendJson(res, 200, {
          metrics: store.getMetrics(),
          config: {
            githubTokenConfigured: Boolean(process.env.GITHUB_TOKEN),
            llmProvider: llm ? llm.provider : null,
            llmModel: llm ? llm.model : null,
          },
          campaigns: state.campaigns.map((c) => ({
            id: c.id,
            name: c.name,
            provider: c.provider,
            fromVersion: c.fromVersion,
            toVersion: c.toVersion,
            description: c.description,
            createdAt: c.createdAt,
            summary: c.diff?.summary || null,
            rulesCount: c.rules?.length || 0,
          })),
          repos: state.repos,
          runs: state.runs.slice(0, 30).map(sanitizeRunForList),
        });
      }

      if (pathname === '/api/campaigns' && method === 'GET') {
        return sendJson(res, 200, { campaigns: store.load().campaigns });
      }

      if (pathname === '/api/campaigns' && method === 'POST') {
        const body = await readBody(req);
        if (!body.name || !body.oldSpec || !body.newSpec) {
          return sendError(res, 400, 'Fields `name`, `oldSpec`, and `newSpec` are required.');
        }
        const campaign = store.addCampaign({
          name: String(body.name).trim(),
          provider: body.provider ? String(body.provider).trim() : undefined,
          fromVersion: body.fromVersion ? String(body.fromVersion).trim() : undefined,
          toVersion: body.toVersion ? String(body.toVersion).trim() : undefined,
          description: body.description ? String(body.description).trim() : '',
          oldSpec: body.oldSpec,
          newSpec: body.newSpec,
          manifest: body.manifest || null,
        });
        return sendJson(res, 201, { campaign });
      }

      // --- Public interactive sandbox rewrite (no login, no disk writes) ---
      if (pathname === '/api/sandbox/rewrite' && method === 'POST') {
        const body = await readBody(req);
        const code = String(body.code ?? '');
        if (!code.trim()) return sendError(res, 400, 'Please paste a code snippet to rewrite.');
        if (code.length > 50_000) return sendError(res, 413, 'Snippet exceeds 50KB sandbox limit.');

        const preset = String(body.preset || 'payflow');
        let rules = [];
        let campaignName = '';
        let fileName = 'example.js';

        if (body.campaignId) {
          const cmp = store.getCampaign(body.campaignId);
          if (!cmp) return sendError(res, 404, 'Campaign not found.');
          rules = cmp.rules || [];
          campaignName = cmp.name;
        } else if (preset === 'gemini') {
          campaignName = 'Gemini 1.5 Flash Deprecation';
          fileName = 'api/ai.ts';
          rules = [
            { id: 'sb_gem', type: 'replace_enum_value', from: 'gemini-1.5-flash', to: 'gemini-2.5-flash', description: 'Upgrade retired gemini-1.5-flash -> gemini-2.5-flash' },
            { id: 'sb_gpt', type: 'replace_enum_value', from: 'gpt-4o-mini', to: 'gpt-4.1-mini', description: 'Upgrade gpt-4o-mini -> gpt-4.1-mini' },
          ];
        } else if (preset === 'novaai') {
          const cmp = store.getCampaign('cmp_novaai_v1_v2');
          rules = cmp?.rules || [];
          campaignName = cmp?.name || 'NovaAI Inference Deprecation';
          fileName = 'src/assistant.js';
        } else {
          const cmp = store.getCampaign('cmp_payflow_v1_v2');
          rules = cmp?.rules || [];
          campaignName = cmp?.name || 'PayFlow API v1 → v2';
          fileName = 'src/billing.js';
        }

        const start = Date.now();
        const patched = applyRulesToContent(code, rules);
        const diff = createUnifiedDiff(fileName, code, patched.content);
        growth.track('sandbox_run');

        return sendJson(res, 200, {
          campaignName,
          fileName,
          durationMs: Date.now() - start,
          changed: patched.changed,
          totalReplacements: patched.totalReplacements,
          appliedRules: patched.appliedRules,
          rewritten: patched.content,
          diff,
        });
      }

      // --- Batch campaign rollout across ALL connected consumer repos (Growth+ paywalled!) ---
      const cmpRolloutMatch = pathname.match(/^\/api\/campaigns\/([^/]+)\/rollout$/);
      if (cmpRolloutMatch && method === 'POST') {
        billing.assertFeature('batchRollout', 'Batch Campaign Rollout ("Roll Out All")', 'growth');
        const cmp = store.getCampaign(decodeURIComponent(cmpRolloutMatch[1]));
        if (!cmp) return sendError(res, 404, 'Campaign not found.');
        const body = await readBody(req);
        const mode = body.mode === 'scan' ? 'scan' : 'migrate';
        const repos = store.load().repos;
        const results = [];
        for (const repo of repos) {
          const run = await executeMigration({ campaign: cmp, repo, store, mode });
          results.push(sanitizeRunForList(run));
        }
        growth.track('rollout_run');
        const summary = {
          reposTargeted: repos.length,
          ready: results.filter((r) => r.status === 'ready' || r.status === 'pr_opened').length,
          affected: results.filter((r) => r.status === 'affected').length,
          clean: results.filter((r) => r.status === 'clean').length,
          needsReview: results.filter((r) => r.status === 'needs_review' || r.status === 'failed').length,
          totalSitesFixed: results.reduce((s, r) => s + (r.patch?.totalReplacements || 0), 0),
        };
        return sendJson(res, 201, { campaignId: cmp.id, campaignName: cmp.name, mode, summary, runs: results });
      }

      // --- Fern/Stripe-style Coding Agent Prompt & Targeted Upgrade Checklist ---
      const cmpPromptMatch = pathname.match(/^\/api\/campaigns\/([^/]+)\/agent-prompt$/);
      if (cmpPromptMatch && method === 'GET') {
        const cmp = store.getCampaign(decodeURIComponent(cmpPromptMatch[1]));
        if (!cmp) return sendError(res, 404, 'Campaign not found.');
        const repoName = url.searchParams.get('repo') || null;
        return sendJson(res, 200, {
          campaignId: cmp.id,
          campaignName: cmp.name,
          prompt: generateAgentPrompt(cmp, repoName),
        });
      }

      const cmpChecklistMatch = pathname.match(/^\/api\/campaigns\/([^/]+)\/checklist$/);
      if (cmpChecklistMatch && method === 'GET') {
        const cmp = store.getCampaign(decodeURIComponent(cmpChecklistMatch[1]));
        if (!cmp) return sendError(res, 404, 'Campaign not found.');
        const runId = url.searchParams.get('runId');
        const run = runId ? store.getRun(runId) : null;
        return sendJson(res, 200, generateTargetedChecklist(cmp, run));
      }

      // --- Anti-noise .patchship.json + GitHub Action generator ---
      const cmpPolicyMatch = pathname.match(/^\/api\/campaigns\/([^/]+)\/policy$/);
      if (cmpPolicyMatch && method === 'GET') {
        const cmp = store.getCampaign(decodeURIComponent(cmpPolicyMatch[1]));
        if (!cmp) return sendError(res, 404, 'Campaign not found.');
        const config = generatePatchshipConfig(cmp);
        const workflowYaml = generateGithubActionWorkflow(cmp);
        return sendJson(res, 200, {
          campaignName: cmp.name,
          patchshipJson: JSON.stringify(config, null, 2),
          workflowYaml,
        });
      }

      // --- Waitlist & privacy-first micro-conversion analytics ---
      if (pathname === '/api/waitlist' && method === 'GET') {
        const entries = growth.listWaitlist();
        return sendJson(res, 200, { total: entries.length, entries });
      }
      if (pathname === '/api/waitlist' && method === 'POST') {
        const body = await readBody(req);
        const result = growth.addWaitlist(body);
        return sendJson(res, result.duplicate ? 200 : 201, result);
      }
      if (pathname === '/api/analytics' && method === 'GET') {
        return sendJson(res, 200, growth.getAnalytics());
      }
      if (pathname === '/api/analytics' && method === 'POST') {
        const body = await readBody(req);
        const updated = growth.track(String(body.event || ''));
        return sendJson(res, 200, updated);
      }

      const cmpMatch = pathname.match(/^\/api\/campaigns\/([^/]+)$/);
      if (cmpMatch && method === 'GET') {
        const cmp = store.getCampaign(decodeURIComponent(cmpMatch[1]));
        if (!cmp) return sendError(res, 404, 'Campaign not found.');
        return sendJson(res, 200, { campaign: cmp });
      }
      if (cmpMatch && method === 'DELETE') {
        const ok = store.deleteCampaign(decodeURIComponent(cmpMatch[1]));
        if (!ok) return sendError(res, 404, 'Campaign not found.');
        return sendJson(res, 200, { ok: true });
      }

      if (pathname === '/api/diff' && method === 'POST') {
        const body = await readBody(req);
        if (!body.oldSpec || !body.newSpec) {
          return sendError(res, 400, 'Both `oldSpec` and `newSpec` JSON objects are required.');
        }
        const diff = diffOpenApiSpecs(body.oldSpec, body.newSpec);
        const rules = compileRules(diff.rules, body.manifest || null);
        return sendJson(res, 200, { diff, rules });
      }

      if (pathname === '/api/repos' && method === 'GET') {
        return sendJson(res, 200, { repos: store.load().repos });
      }

      if (pathname === '/api/repos' && method === 'POST') {
        const body = await readBody(req);
        // Server-side paywall quota check
        billing.assertRepoQuota(store.load().repos.length);
        const kind = body.kind === 'github' ? 'github' : 'local';
        if (kind === 'local') {
          if (!body.localPath || !fs.existsSync(body.localPath)) {
            return sendError(res, 400, 'Valid existing `localPath` is required for local repos.');
          }
        } else if (!body.githubOwner || !body.githubRepo) {
          return sendError(res, 400, '`githubOwner` and `githubRepo` are required for GitHub repos.');
        }
        const name = body.name?.trim() || (kind === 'github'
          ? `${body.githubOwner}/${body.githubRepo}`
          : path.basename(body.localPath));
        const repo = store.addRepo({
          name,
          kind,
          localPath: kind === 'local' ? path.resolve(body.localPath) : null,
          githubOwner: kind === 'github' ? String(body.githubOwner).trim() : null,
          githubRepo: kind === 'github' ? String(body.githubRepo).trim() : null,
          testCommand: body.testCommand?.trim() || null,
          language: body.language || 'javascript',
        });
        return sendJson(res, 201, { repo });
      }

      const repoMatch = pathname.match(/^\/api\/repos\/([^/]+)$/);
      if (repoMatch && method === 'DELETE') {
        const ok = store.deleteRepo(decodeURIComponent(repoMatch[1]));
        if (!ok) return sendError(res, 404, 'Repo not found.');
        return sendJson(res, 200, { ok: true });
      }

      if (pathname === '/api/github/status' && method === 'GET') {
        if (!process.env.GITHUB_TOKEN) {
          return sendJson(res, 200, { configured: false, authenticated: false, login: null, rateLimitRemaining: null, rateLimitLimit: null });
        }
        const status = await getGithubStatus(process.env.GITHUB_TOKEN);
        return sendJson(res, 200, status);
      }

      if (pathname === '/api/github/repos' && method === 'GET') {
        if (!process.env.GITHUB_TOKEN) {
          return sendError(res, 400, 'GITHUB_TOKEN is not configured in .env.');
        }
        const repos = await listUserGithubRepos(process.env.GITHUB_TOKEN, 40);
        return sendJson(res, 200, { repos });
      }

      if (pathname === '/api/runs' && method === 'GET') {
        return sendJson(res, 200, { runs: store.load().runs.map(sanitizeRunForList) });
      }

      if (pathname === '/api/runs' && method === 'POST') {
        const body = await readBody(req);
        const campaign = store.getCampaign(body.campaignId);
        const repo = store.getRepo(body.repoId);
        if (!campaign) return sendError(res, 404, 'Campaign not found.');
        if (!repo) return sendError(res, 404, 'Repository not found.');
        const mode = body.mode === 'scan' ? 'scan' : 'migrate';
        const run = await executeMigration({
          campaign,
          repo,
          store,
          mode,
          applyToSource: Boolean(body.applyToSource),
          openPr: Boolean(body.openPr),
        });
        return sendJson(res, 201, { run });
      }

      if (pathname === '/api/demo/run' && method === 'POST') {
        const state = store.load();
        const created = [];
        for (const repo of state.repos) {
          const campaign = state.campaigns.find((c) => c.id === repo.suggestedCampaignId) || state.campaigns[0];
          if (!campaign) continue;
          const run = await executeMigration({
            campaign,
            repo,
            store,
            mode: 'migrate',
          });
          created.push(sanitizeRunForList(run));
        }
        return sendJson(res, 201, {
          runs: created,
          metrics: store.getMetrics(),
        });
      }

      if (pathname === '/api/demo/reset' && method === 'POST') {
        store.resetToSeed();
        return sendJson(res, 200, { ok: true, metrics: store.getMetrics() });
      }

      const runDetailMatch = pathname.match(/^\/api\/runs\/([^/]+)$/);
      if (runDetailMatch && method === 'GET') {
        const run = store.getRun(decodeURIComponent(runDetailMatch[1]));
        if (!run) return sendError(res, 404, 'Run not found.');
        return sendJson(res, 200, { run });
      }
      if (runDetailMatch && method === 'DELETE') {
        const ok = store.deleteRun(decodeURIComponent(runDetailMatch[1]));
        if (!ok) return sendError(res, 404, 'Run not found.');
        return sendJson(res, 200, { ok: true });
      }

      const runReportMatch = pathname.match(/^\/api\/runs\/([^/]+)\/report$/);
      if (runReportMatch && method === 'GET') {
        const run = store.getRun(decodeURIComponent(runReportMatch[1]));
        if (!run) return sendError(res, 404, 'Run not found.');
        const campaign = store.getCampaign(run.campaignId);
        const html = renderMigrationReportHtml({ run, campaign });
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(html);
      }

      const runPatchMatch = pathname.match(/^\/api\/runs\/([^/]+)\/patch$/);
      if (runPatchMatch && method === 'GET') {
        const run = store.getRun(decodeURIComponent(runPatchMatch[1]));
        if (!run) return sendError(res, 404, 'Run not found.');
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Disposition': `attachment; filename="${run.id}.patch"`,
        });
        return res.end(run.diff?.patch || '');
      }

      const runApplyMatch = pathname.match(/^\/api\/runs\/([^/]+)\/apply$/);
      if (runApplyMatch && method === 'POST') {
        const run = store.getRun(decodeURIComponent(runApplyMatch[1]));
        if (!run) return sendError(res, 404, 'Run not found.');
        const repo = store.getRepo(run.repoId);
        if (!repo || repo.kind !== 'local') {
          return sendError(res, 400, 'Direct apply is only available for local repositories.');
        }
        if (!run.fileChanges?.length) {
          return sendError(res, 400, 'This run has no file changes to apply.');
        }
        applyFileChangesToLocalRepo(repo.localPath, run.fileChanges);
        const updated = store.updateRun(run.id, { status: 'applied' });
        return sendJson(res, 200, { run: updated });
      }

      const runPrMatch = pathname.match(/^\/api\/runs\/([^/]+)\/open-pr$/);
      if (runPrMatch && method === 'POST') {
        const run = store.getRun(decodeURIComponent(runPrMatch[1]));
        if (!run) return sendError(res, 404, 'Run not found.');
        const repo = store.getRepo(run.repoId);
        const campaign = store.getCampaign(run.campaignId);
        if (!repo || repo.kind !== 'github') {
          return sendError(res, 400, 'Connect a GitHub repository (`owner/repo`) and set GITHUB_TOKEN in .env to open live PRs.');
        }
        if (!campaign) return sendError(res, 404, 'Campaign not found.');
        const ghPr = await openGithubPullRequest({
          owner: repo.githubOwner,
          repo: repo.githubRepo,
          campaign,
          run,
          fileChanges: run.fileChanges || [],
        });
        const updated = store.updateRun(run.id, { pr: ghPr, status: 'pr_opened' });
        return sendJson(res, 200, { run: updated });
      }

      // Unknown API route
      if (pathname.startsWith('/api/')) {
        return sendError(res, 404, `Unknown API route: ${method} ${pathname}`);
      }

      // --- Static web assets ---
      let relAsset;
      if (pathname === '/') {
        relAsset = 'landing.html';
      } else if (pathname === '/docs' || pathname === '/docs/') {
        relAsset = 'docs.html';
      } else if (pathname === '/dashboard' || pathname === '/dashboard/' || pathname === '/app') {
        relAsset = 'index.html';
      } else {
        relAsset = pathname.replace(/^\/+/, '');
      }
      const fullAsset = path.resolve(WEB_DIR, relAsset);
      if (!fullAsset.startsWith(WEB_DIR + path.sep) && fullAsset !== path.join(WEB_DIR, 'landing.html') && fullAsset !== path.join(WEB_DIR, 'docs.html') && fullAsset !== path.join(WEB_DIR, 'index.html')) {
        res.writeHead(403);
        return res.end('Forbidden');
      }
      const targetFile = fs.existsSync(fullAsset) && fs.statSync(fullAsset).isFile()
        ? fullAsset
        : path.join(WEB_DIR, 'landing.html');
      const ext = path.extname(targetFile).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(targetFile).pipe(res);
    } catch (err) {
      const payload = { error: err.message || 'Internal server error' };
      if (err.code) payload.code = err.code;
      if (err.requiredPlan) payload.requiredPlan = err.requiredPlan;
      if (err.status === 402) payload.upgradeUrl = '/dashboard#billing';
      sendJson(res, err.status || 500, payload);
    }
  });

  return server;
}

export async function startServer({ port = Number(process.env.PORT || 4321), host = process.env.HOST || '127.0.0.1' } = {}) {
  const server = createAppServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  console.log(`\n  PatchShip dashboard running at http://${host}:${actualPort}\n`);
  return { server, port: actualPort, host };
}

// Run directly when invoked as `node src/server/server.js`
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  startServer().catch((err) => {
    console.error(`Failed to start server: ${err.message}`);
    process.exit(1);
  });
}
