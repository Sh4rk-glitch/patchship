import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../src/core/store.js';
import { executeMigration } from '../src/core/engine.js';

test('End-to-end: all 3 seeded sample repos fail v2 contract before migration and PASS after', async () => {
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'patchship-e2e-'));
  try {
    const store = createStore(tmpDataDir);
    const state = store.load();
    assert.equal(state.campaigns.length, 2);
    assert.equal(state.repos.length, 3);

    for (const repo of state.repos) {
      const campaign = state.campaigns.find((c) => c.id === repo.suggestedCampaignId);
      assert.ok(campaign, `Missing suggested campaign for ${repo.name}`);

      const run = await executeMigration({
        campaign,
        repo,
        store,
        mode: 'migrate',
        applyToSource: false,
      });

      assert.equal(run.status, 'ready', `Expected ready for ${repo.name}, got ${run.status} (${run.error || run.afterTest?.stderr})`);
      assert.equal(run.beforeTest.ok, false, `Expected pre-migration contract test to FAIL for ${repo.name}`);
      assert.equal(run.afterTest.ok, true, `Expected post-migration contract test to PASS for ${repo.name}: ${run.afterTest.stdout}\n${run.afterTest.stderr}`);
      assert.ok(run.diff.filesChanged >= 1);
      assert.ok(run.pr?.patchPath && fs.existsSync(run.pr.patchPath));
      assert.ok(run.confidence >= 0.85, `Expected high confidence for ${repo.name}, got ${run.confidence}`);
    }

    const metrics = store.getMetrics();
    assert.equal(metrics.totalMigrations, 3);
    assert.equal(metrics.verifiedPass, 3);
    assert.equal(metrics.ciPassRate, 100);
  } finally {
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }
});

test('Scan mode is read-only and reports exact findings without modifying source repo', async () => {
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'patchship-scan-'));
  try {
    const store = createStore(tmpDataDir);
    const state = store.load();
    const repo = state.repos.find((r) => r.id === 'repo_promptkit');
    const campaign = state.campaigns.find((c) => c.id === 'cmp_novaai_v1_v2');
    const beforeContent = fs.readFileSync(path.join(repo.localPath, 'src/assistant.js'), 'utf8');

    const run = await executeMigration({ campaign, repo, store, mode: 'scan' });
    assert.equal(run.status, 'affected');
    assert.ok(run.scan.totalFindings >= 4);

    const afterContent = fs.readFileSync(path.join(repo.localPath, 'src/assistant.js'), 'utf8');
    assert.equal(afterContent, beforeContent, 'Scan must never modify source repo');
  } finally {
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }
});
