import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../src/core/store.js';
import { createAppServer } from '../src/server/server.js';

test('HTTP API serves dashboard, overview, OpenAPI diff, demo suite, and patch downloads', async () => {
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'patchship-http-'));
  const store = createStore(tmpDataDir);
  const server = createAppServer({ store });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // Health
    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.service, 'patchship');

    // Public landing page
    const landRes = await fetch(`${baseUrl}/`);
    assert.equal(landRes.status, 200);
    const landHtml = await landRes.text();
    assert.match(landHtml, /API upgrades shouldn’t break your customers\./);

    // Dashboard console HTML
    const htmlRes = await fetch(`${baseUrl}/dashboard`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /PatchShip Console/);

    // Overview
    const ov = await fetch(`${baseUrl}/api/overview`).then((r) => r.json());
    assert.equal(ov.campaigns.length, 2);
    assert.equal(ov.repos.length, 3);

    // Run full demo suite via REST API
    const demoRes = await fetch(`${baseUrl}/api/demo/run`, { method: 'POST' });
    assert.equal(demoRes.status, 201);
    const demo = await demoRes.json();
    assert.equal(demo.metrics.totalMigrations, 3);
    assert.equal(demo.metrics.verifiedPass, 3);
    assert.equal(demo.metrics.ciPassRate, 100);

    // Inspect run detail + download unified patch
    const firstId = demo.runs[0].id;
    const detail = await fetch(`${baseUrl}/api/runs/${firstId}`).then((r) => r.json());
    assert.equal(detail.run.beforeTest.ok, false);
    assert.equal(detail.run.afterTest.ok, true);
    assert.ok(detail.run.diff.patch.includes('diff --git'));

    const patchText = await fetch(`${baseUrl}/api/runs/${firstId}/patch`).then((r) => r.text());
    assert.match(patchText, /^diff --git/m);

    // Shareable HTML proof report
    const reportRes = await fetch(`${baseUrl}/api/runs/${firstId}/report`);
    assert.equal(reportRes.status, 200);
    const reportHtml = await reportRes.text();
    assert.match(reportHtml, /TESTS PASSING — PR READY/);
    assert.match(reportHtml, /PatchShip/);

    // Config reload endpoint (never leaks secret values)
    const reloadRes = await fetch(`${baseUrl}/api/config/reload`, { method: 'POST' });
    assert.equal(reloadRes.status, 200);
    const reloadData = await reloadRes.json();
    assert.equal(reloadData.ok, true);
    assert.equal(typeof reloadData.githubTokenConfigured, 'boolean');

    // OpenAPI Diff Studio endpoint
    const cmp = (await fetch(`${baseUrl}/api/campaigns`).then((r) => r.json())).campaigns[0];
    const diffOut = await fetch(`${baseUrl}/api/diff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldSpec: cmp.oldSpec, newSpec: cmp.newSpec }),
    }).then((r) => r.json());
    assert.ok(diffOut.diff.summary.breakingChanges >= 1);
    assert.ok(diffOut.rules.length >= 1);

    // Public un-gated documentation & /llms.txt machine-readable index
    const docsRes = await fetch(`${baseUrl}/docs`);
    assert.equal(docsRes.status, 200);
    const docsHtml = await docsRes.text();
    assert.match(docsHtml, /PatchShip Docs/);

    const llmsRes = await fetch(`${baseUrl}/llms.txt`);
    assert.equal(llmsRes.status, 200);
    const llmsTxt = await llmsRes.text();
    assert.match(llmsTxt, /Self-Maintaining APIs/);

    // Coding-agent prompt & targeted upgrade checklist endpoints
    const promptRes = await fetch(`${baseUrl}/api/campaigns/cmp_payflow_v1_v2/agent-prompt?repo=acme/checkout`);
    assert.equal(promptRes.status, 200);
    const promptData = await promptRes.json();
    assert.match(promptData.prompt, /acme\/checkout/);
    assert.match(promptData.prompt, /NEVER modify test files/);

    const chkRes = await fetch(`${baseUrl}/api/campaigns/cmp_payflow_v1_v2/checklist?runId=${encodeURIComponent(firstId)}`);
    assert.equal(chkRes.status, 200);
    const chkData = await chkRes.json();
    assert.ok(chkData.totalRules >= 5);
    assert.ok(chkData.testCheck);

    // Live interactive sandbox rewrite endpoint
    const sbRes = await fetch(`${baseUrl}/api/sandbox/rewrite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        preset: 'gemini',
        code: 'const m = "google/gemini-1.5-flash";\nconst keep = "gemini-1.5-flash-8b";\n',
      }),
    });
    assert.equal(sbRes.status, 200);
    const sb = await sbRes.json();
    assert.equal(sb.changed, true);
    assert.equal(sb.totalReplacements, 1);
    assert.match(sb.rewritten, /google\/gemini-2\.5-flash/);
    assert.match(sb.rewritten, /gemini-1\.5-flash-8b/);

    // Policy & GitHub Actions workflow generator
    const policyRes = await fetch(`${baseUrl}/api/campaigns/cmp_payflow_v1_v2/policy`);
    assert.equal(policyRes.status, 200);
    const policy = await policyRes.json();
    assert.match(policy.patchshipJson, /neverModifyTests/);
    assert.match(policy.workflowYaml, /actions\/checkout@v4/);

    // --- Real Paywall & Billing Enforcement Lifecycle ---
    const b0 = await fetch(`${baseUrl}/api/billing/status`).then((r) => r.json());
    assert.equal(b0.plan, 'starter');
    assert.equal(b0.limits.maxRepos, 5);
    assert.equal(b0.features.batchRollout, false);

    // 1. Starter plan BLOCKS batch rollout with HTTP 402
    const blockedRollout = await fetch(`${baseUrl}/api/campaigns/cmp_payflow_v1_v2/rollout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'scan' }),
    });
    assert.equal(blockedRollout.status, 402);
    const blockedJson = await blockedRollout.json();
    assert.equal(blockedJson.code, 'PLAN_LIMIT_FEATURE');
    assert.equal(blockedJson.requiredPlan, 'growth');

    // 2. Starter plan allows up to 5 repos (3 seeded + 2 new), BLOCKS 6th with HTTP 402
    for (const n of [4, 5]) {
      const rAdd = await fetch(`${baseUrl}/api/repos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'github', name: `org/repo-${n}`, githubOwner: 'org', githubRepo: `repo-${n}` }),
      });
      assert.equal(rAdd.status, 201);
    }
    const r6Blocked = await fetch(`${baseUrl}/api/repos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'github', name: 'org/repo-6', githubOwner: 'org', githubRepo: 'repo-6' }),
    });
    assert.equal(r6Blocked.status, 402);
    const r6Json = await r6Blocked.json();
    assert.equal(r6Json.code, 'PLAN_LIMIT_REPOS');

    // 3. Upgrade via checkout -> activate (sandbox mode when STRIPE_SECRET_KEY unset)
    const chkOut = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'growth' }),
    }).then((r) => r.json());
    assert.equal(chkOut.mode, 'sandbox');

    const activated = await fetch(`${baseUrl}/api/billing/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'growth' }),
    }).then((r) => r.json());
    assert.equal(activated.plan, 'growth');
    assert.equal(activated.features.batchRollout, true);

    // 4. Growth plan unlocks 6th repo AND batch campaign rollout!
    const r6Ok = await fetch(`${baseUrl}/api/repos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'github', name: 'org/repo-6', githubOwner: 'org', githubRepo: 'repo-6' }),
    });
    assert.equal(r6Ok.status, 201);
    const added6 = (await r6Ok.json()).repo;

    // Clean up added github dummy repos so rollout scans the 3 real local sample repos
    const allRepos = (await fetch(`${baseUrl}/api/repos`).then((r) => r.json())).repos;
    for (const rp of allRepos) {
      if (rp.kind === 'github') {
        await fetch(`${baseUrl}/api/repos/${encodeURIComponent(rp.id)}`, { method: 'DELETE' });
      }
    }
    assert.ok(added6.id);

    // Batch campaign rollout endpoint now succeeds with 201 on Growth
    const rolloutRes = await fetch(`${baseUrl}/api/campaigns/cmp_payflow_v1_v2/rollout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'scan' }),
    });
    assert.equal(rolloutRes.status, 201);
    const rollout = await rolloutRes.json();
    assert.equal(rollout.summary.reposTargeted, 3);
    assert.equal(rollout.summary.affected, 2);
    assert.equal(rollout.summary.clean, 1);

    // 5. Downgrade returns workspace back to Starter
    const down = await fetch(`${baseUrl}/api/billing/downgrade`, { method: 'POST' }).then((r) => r.json());
    assert.equal(down.plan, 'starter');

    // Waitlist signup & duplicate handling + analytics tracking
    const wl1 = await fetch(`${baseUrl}/api/waitlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'cto@acme.dev', company: 'Acme', repoCount: '40' }),
    });
    assert.equal(wl1.status, 201);
    const wl2 = await fetch(`${baseUrl}/api/waitlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'CTO@acme.dev', company: 'Acme Inc' }),
    });
    assert.equal(wl2.status, 200);
    const wlList = await fetch(`${baseUrl}/api/waitlist`).then((r) => r.json());
    assert.equal(wlList.total, 1);
    const an = await fetch(`${baseUrl}/api/analytics`).then((r) => r.json());
    assert.ok(an.counts.sandbox_run >= 1);
    assert.ok(an.counts.rollout_run >= 1);
    assert.ok(an.counts.waitlist_signup >= 1);

    // Delete run endpoint
    const delRes = await fetch(`${baseUrl}/api/runs/${firstId}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    const afterDel = await fetch(`${baseUrl}/api/runs/${firstId}`);
    assert.equal(afterDel.status, 404);

    // Error handling: missing route returns 404 JSON, malformed JSON returns 400
    const missing = await fetch(`${baseUrl}/api/runs/does-not-exist`);
    assert.equal(missing.status, 404);
    const badJson = await fetch(`${baseUrl}/api/diff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid',
    });
    assert.equal(badJson.status, 400);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }
});
