import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT, nowIso, readJson, writeJson, uid } from './util.js';
import { diffOpenApiSpecs } from './openapi-diff.js';
import { compileRules } from './rules.js';

/**
 * Lightweight persistent JSON store for campaigns, connected repositories, and migration runs.
 * Automatically seeds realistic PayFlow & NovaAI demo campaigns + sample repos on first boot.
 */

export const DEFAULT_DATA_DIR = process.env.VERCEL
  ? '/tmp/patchship-data'
  : path.join(PROJECT_ROOT, 'data');

export function createStore(dataDir = DEFAULT_DATA_DIR) {
  const storePath = path.join(dataDir, 'store.json');

  function ensureInitialized() {
    if (fs.existsSync(storePath)) return;
    const seeded = buildSeedData();
    writeJson(storePath, seeded);
  }

  function load() {
    ensureInitialized();
    return readJson(storePath);
  }

  function save(state) {
    state.updatedAt = nowIso();
    writeJson(storePath, state);
    return state;
  }

  return {
    dataDir,
    storePath,
    load,
    save,
    resetToSeed() {
      const seeded = buildSeedData();
      writeJson(storePath, seeded);
      return seeded;
    },
    getCampaign(id) {
      return load().campaigns.find((c) => c.id === id) || null;
    },
    addCampaign(input) {
      const state = load();
      const diff = diffOpenApiSpecs(input.oldSpec, input.newSpec);
      const rules = compileRules(diff.rules, input.manifest || null);
      const campaign = {
        id: input.id || uid('cmp'),
        name: input.name,
        provider: input.provider || input.newSpec?.info?.title || 'Custom API',
        fromVersion: input.fromVersion || input.oldSpec?.info?.version || 'v1',
        toVersion: input.toVersion || input.newSpec?.info?.version || 'v2',
        description: input.description || '',
        createdAt: nowIso(),
        oldSpec: input.oldSpec,
        newSpec: input.newSpec,
        manifest: input.manifest || null,
        diff,
        rules,
      };
      state.campaigns.unshift(campaign);
      save(state);
      return campaign;
    },
    deleteCampaign(id) {
      const state = load();
      const before = state.campaigns.length;
      state.campaigns = state.campaigns.filter((c) => c.id !== id);
      if (state.campaigns.length === before) return false;
      save(state);
      return true;
    },
    getRepo(id) {
      return load().repos.find((r) => r.id === id) || null;
    },
    addRepo(input) {
      const state = load();
      const repo = {
        id: input.id || uid('repo'),
        name: input.name,
        kind: input.kind || (input.githubOwner ? 'github' : 'local'),
        localPath: input.localPath || null,
        githubOwner: input.githubOwner || null,
        githubRepo: input.githubRepo || null,
        testCommand: input.testCommand || null,
        language: input.language || 'javascript',
        createdAt: nowIso(),
      };
      state.repos.unshift(repo);
      save(state);
      return repo;
    },
    deleteRepo(id) {
      const state = load();
      const before = state.repos.length;
      state.repos = state.repos.filter((r) => r.id !== id);
      if (state.repos.length === before) return false;
      save(state);
      return true;
    },
    addRun(run) {
      const state = load();
      state.runs.unshift(run);
      // Keep the most recent 100 runs
      state.runs = state.runs.slice(0, 100);
      save(state);
      return run;
    },
    getRun(id) {
      return load().runs.find((r) => r.id === id) || null;
    },
    updateRun(id, patch) {
      const state = load();
      const idx = state.runs.findIndex((r) => r.id === id);
      if (idx === -1) return null;
      state.runs[idx] = { ...state.runs[idx], ...patch, updatedAt: nowIso() };
      save(state);
      return state.runs[idx];
    },
    deleteRun(id) {
      const state = load();
      const before = state.runs.length;
      state.runs = state.runs.filter((r) => r.id !== id);
      if (state.runs.length === before) return false;
      save(state);
      return true;
    },
    getMetrics() {
      const state = load();
      const migrations = state.runs.filter((r) => r.mode === 'migrate');
      const verifiedPass = migrations.filter((r) => r.afterTest?.ok).length;
      const prsOpened = migrations.filter((r) => r.pr?.mode === 'github').length;
      const prsReady = migrations.filter((r) => r.status === 'ready' || r.status === 'pr_opened' || r.status === 'applied').length;
      const totalSitesFixed = migrations.reduce((sum, r) => sum + (r.patch?.totalReplacements || 0), 0);
      const totalFilesModified = migrations.reduce((sum, r) => sum + (r.diff?.filesChanged || 0), 0);
      const ciPassRate = migrations.length ? Math.round((verifiedPass / migrations.length) * 100) : 0;

      return {
        campaigns: state.campaigns.length,
        repos: state.repos.length,
        totalRuns: state.runs.length,
        totalMigrations: migrations.length,
        verifiedPass,
        ciPassRate,
        prsReady,
        prsOpened,
        totalSitesFixed,
        totalFilesModified,
      };
    },
  };
}

function loadExampleIfExists(rel) {
  const full = path.join(PROJECT_ROOT, rel);
  return fs.existsSync(full) ? readJson(full) : null;
}

function buildSeedData() {
  const campaigns = [];

  const pfV1 = loadExampleIfExists('examples/specs/payflow-v1.openapi.json');
  const pfV2 = loadExampleIfExists('examples/specs/payflow-v2.openapi.json');
  const pfManifest = loadExampleIfExists('examples/migrations/payflow-v1-to-v2.json');
  if (pfV1 && pfV2) {
    const diff = diffOpenApiSpecs(pfV1, pfV2);
    campaigns.push({
      id: 'cmp_payflow_v1_v2',
      name: 'PayFlow API v1 → v2',
      provider: 'PayFlow Payments',
      fromVersion: pfV1.info?.version || '1.4.0',
      toVersion: pfV2.info?.version || '2.0.0',
      description: 'Replaces /v1/charges with /v2/payments, moves X-API-Key to Authorization Bearer, restructures amount_cents → amount.value, and updates response fields.',
      createdAt: nowIso(),
      oldSpec: pfV1,
      newSpec: pfV2,
      manifest: pfManifest,
      diff,
      rules: compileRules(diff.rules, pfManifest),
    });
  }

  const nvV1 = loadExampleIfExists('examples/specs/novaai-v1.openapi.json');
  const nvV2 = loadExampleIfExists('examples/specs/novaai-v2.openapi.json');
  const nvManifest = loadExampleIfExists('examples/migrations/novaai-v1-to-v2.json');
  if (nvV1 && nvV2) {
    const diff = diffOpenApiSpecs(nvV1, nvV2);
    campaigns.push({
      id: 'cmp_novaai_v1_v2',
      name: 'NovaAI Inference Deprecation',
      provider: 'NovaAI Cloud',
      fromVersion: nvV1.info?.version || '1.0.0',
      toVersion: nvV2.info?.version || '2.0.0',
      description: 'Retires nova-chat-1 in favor of nova-chat-2, moves /v1/completions to /v2/responses, renames max_tokens → max_output_tokens, and updates usage.total_tokens.',
      createdAt: nowIso(),
      oldSpec: nvV1,
      newSpec: nvV2,
      manifest: nvManifest,
      diff,
      rules: compileRules(diff.rules, nvManifest),
    });
  }

  const repos = [];
  const sampleDefs = [
    {
      id: 'repo_acme_checkout',
      name: 'acme/checkout-service',
      rel: 'examples/sample-repos/acme-checkout',
      language: 'javascript',
      suggestedCampaignId: 'cmp_payflow_v1_v2',
    },
    {
      id: 'repo_indie_billing',
      name: 'indie-saas/billing-worker',
      rel: 'examples/sample-repos/indie-saas-billing',
      language: 'javascript',
      suggestedCampaignId: 'cmp_payflow_v1_v2',
    },
    {
      id: 'repo_promptkit',
      name: 'promptkit/assistant-api',
      rel: 'examples/sample-repos/promptkit-app',
      language: 'javascript',
      suggestedCampaignId: 'cmp_novaai_v1_v2',
    },
  ];

  for (const def of sampleDefs) {
    const abs = path.join(PROJECT_ROOT, def.rel);
    if (fs.existsSync(abs)) {
      repos.push({
        id: def.id,
        name: def.name,
        kind: 'local',
        localPath: abs,
        githubOwner: null,
        githubRepo: null,
        testCommand: null,
        language: def.language,
        suggestedCampaignId: def.suggestedCampaignId,
        createdAt: nowIso(),
      });
    }
  }

  return {
    version: 1,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    campaigns,
    repos,
    runs: [],
  };
}
