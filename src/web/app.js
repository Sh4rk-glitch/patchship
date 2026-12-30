const state = {
  overview: null,
  campaignsFull: [],
  activeView: 'overview',
  runFilter: 'all',
  runSearch: '',
  campaignSearch: '',
  activeRun: null,
  drawerTab: 'diff',
};

const VIEW_META = {
  overview: ['Overview', 'Automated OpenAPI diffs, isolated contract verification, and ready-to-merge upgrade PRs.'],
  campaigns: ['Migration Campaigns', 'Compiled OpenAPI diffs and endpoint-scoped codemod rules ready to roll out across consumer repos.'],
  repos: ['Connected Repositories', 'Attach local folders or browse and connect GitHub repositories in one click.'],
  playground: ['OpenAPI Diff Studio', 'Compare any two OpenAPI 3.x specs to detect breaking changes and save as a campaign.'],
  billing: ['Billing & Plan', 'Real server-side plan limits, repo quotas, batch rollout entitlements, and Stripe checkout.'],
  setup: ['Setup & Keys', 'Connect your own local .env keys to unlock live GitHub PRs and optional LLM fallback repair.'],
};

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function toast(msg, kind = 'ok') {
  const wrap = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

async function copyText(text, label = 'Copied to clipboard') {
  try {
    await navigator.clipboard.writeText(text);
    toast(label);
  } catch {
    toast('Clipboard unavailable — select and copy manually', 'err');
  }
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 402) {
      openPaywallModal(data.error || 'Upgrade your plan to use this feature.', data.requiredPlan || 'growth');
    }
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function switchView(name) {
  if (!VIEW_META[name]) name = 'overview';
  state.activeView = name;
  location.hash = name;
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
  const [title, sub] = VIEW_META[name];
  document.getElementById('page-title').textContent = title;
  document.getElementById('page-subtitle').textContent = sub;
  if (name === 'playground' && !document.getElementById('spec-old').value) {
    loadStudioPreset('payflow');
  }
  if (name === 'setup') refreshGrowthPanels();
  if (name === 'billing') refreshBilling();
}

function statusBadge(status) {
  switch (status) {
    case 'ready': return `<span class="badge badge-green">PR Ready</span>`;
    case 'pr_opened': return `<span class="badge badge-green">PR Opened</span>`;
    case 'applied': return `<span class="badge badge-blue">Applied</span>`;
    case 'needs_review': return `<span class="badge badge-amber">Needs Review</span>`;
    case 'affected': return `<span class="badge badge-amber">Affected</span>`;
    case 'clean': return `<span class="badge badge-muted">Clean</span>`;
    case 'failed': return `<span class="badge badge-red">Failed</span>`;
    default: return `<span class="badge badge-muted">${esc(status)}</span>`;
  }
}

function testBadge(t) {
  if (!t) return '<span class="badge badge-muted">—</span>';
  if (t.skipped) return '<span class="badge badge-muted">No Tests</span>';
  return t.ok ? '<span class="badge badge-green">PASS</span>' : '<span class="badge badge-red">FAIL</span>';
}

async function refreshAll() {
  const [overview, campaignsData] = await Promise.all([
    api('/api/overview'),
    api('/api/campaigns'),
  ]);
  state.overview = overview;
  state.campaignsFull = campaignsData.campaigns || [];
  renderAll();
}

function renderCharts() {
  const ov = state.overview;
  const runs = ov.runs || [];
  const counts = {
    ready: runs.filter((r) => r.status === 'ready' || r.status === 'pr_opened').length,
    applied: runs.filter((r) => r.status === 'applied').length,
    clean: runs.filter((r) => r.status === 'clean').length,
    review: runs.filter((r) => r.status === 'needs_review' || r.status === 'affected' || r.status === 'failed').length,
  };
  const total = Math.max(1, counts.ready + counts.applied + counts.clean + counts.review);
  const segs = [
    { key: 'PR Ready / Opened', val: counts.ready, color: '#10b981' },
    { key: 'Applied Locally', val: counts.applied, color: '#e4e4e7' },
    { key: 'Clean (No Hits)', val: counts.clean, color: '#52525b' },
    { key: 'Review / Affected', val: counts.review, color: '#f59e0b' },
  ];
  const r = 46;
  const circ = 2 * Math.PI * r;
  let offset = 0;
  const arcs = segs.filter((s) => s.val > 0).map((s) => {
    const len = (s.val / total) * circ;
    const el = `<circle cx="60" cy="60" r="${r}" fill="none" stroke="${s.color}" stroke-width="14" stroke-dasharray="${len.toFixed(1)} ${circ.toFixed(1)}" stroke-dashoffset="${(-offset).toFixed(1)}" transform="rotate(-90 60 60)" />`;
    offset += len;
    return el;
  }).join('');

  document.getElementById('chart-outcomes').innerHTML = `
    <svg width="120" height="120" viewBox="0 0 120 120" style="flex-shrink:0;">
      <circle cx="60" cy="60" r="${r}" fill="none" stroke="rgba(255,255,255,0.07)" stroke-width="14"/>
      ${arcs}
      <text x="60" y="57" text-anchor="middle" fill="#fafafa" font-size="22" font-weight="700" font-family="Space Grotesk,sans-serif">${runs.length}</text>
      <text x="60" y="73" text-anchor="middle" fill="#8f9099" font-size="10" font-family="JetBrains Mono,monospace">RUNS</text>
    </svg>
    <div class="legend">
      ${segs.map((s) => `
        <div class="legend-row">
          <span class="legend-left"><span class="swatch" style="background:${s.color}"></span>${esc(s.key)}</span>
          <strong>${s.val}</strong>
        </div>
      `).join('')}
    </div>
  `;

  // Category bars from live campaigns
  const catCounts = new Map();
  for (const c of state.campaignsFull) {
    for (const ch of c.diff?.changes || []) {
      catCounts.set(ch.category, (catCounts.get(ch.category) || 0) + 1);
    }
  }
  const sorted = Array.from(catCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const maxVal = sorted[0]?.[1] || 1;
  document.getElementById('chart-categories').innerHTML = sorted.length
    ? `<div class="cat-bars">${sorted.map(([cat, count]) => `
        <div class="cat-row">
          <div class="cat-head"><span class="mono">${esc(cat)}</span><strong>${count}</strong></div>
          <div class="cat-track"><i style="width:${Math.round((count / maxVal) * 100)}%"></i></div>
        </div>
      `).join('')}</div>`
    : `<div class="muted">No breaking changes analyzed yet.</div>`;
}

function renderRunsTable() {
  const q = state.runSearch.trim().toLowerCase();
  const f = state.runFilter;
  const rows = (state.overview?.runs || []).filter((r) => {
    if (f === 'ready' && r.status !== 'ready' && r.status !== 'pr_opened') return false;
    if (f === 'applied' && r.status !== 'applied') return false;
    if (f === 'clean' && r.status !== 'clean') return false;
    if (f === 'scan' && r.mode !== 'scan') return false;
    if (q && !`${r.repoName} ${r.campaignName} ${r.id}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const tbody = document.getElementById('runs-tbody');
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="8" class="empty-state">No matching runs found. Try clearing filters or clicking <strong>Run Demo Suite</strong>.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map((r) => `
    <tr class="clickable" data-run-id="${esc(r.id)}">
      <td class="mono">${esc(r.repoName)}</td>
      <td>${esc(r.campaignName)}</td>
      <td><span class="badge badge-muted">${esc(r.mode)}</span></td>
      <td>${r.mode === 'migrate' ? `${testBadge(r.beforeTest)} → ${testBadge(r.afterTest)}` : `<span class="muted">${r.scan?.totalFindings ?? 0} hits</span>`}</td>
      <td>${r.diff ? `<span class="add">+${r.diff.additions}</span> <span class="del">-${r.diff.deletions}</span> <span class="muted">(${r.diff.filesChanged}f)</span>` : '<span class="muted">—</span>'}</td>
      <td>${typeof r.confidence === 'number' ? `<strong>${Math.round(r.confidence * 100)}%</strong>` : '—'}</td>
      <td>${statusBadge(r.status)}</td>
      <td style="text-align:right;white-space:nowrap;">
        <button class="btn btn-ghost btn-sm">Inspect →</button>
        <button class="btn btn-danger-ghost btn-sm" data-del-run="${esc(r.id)}" title="Delete run">×</button>
      </td>
    </tr>
  `).join('');

  tbody.querySelectorAll('tr[data-run-id]').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('[data-del-run]')) return;
      openRunDrawer(row.dataset.runId);
    });
  });
  tbody.querySelectorAll('button[data-del-run]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await api(`/api/runs/${encodeURIComponent(btn.dataset.delRun)}`, { method: 'DELETE' });
        toast('Run deleted');
        await refreshAll();
      } catch (err) {
        toast(err.message, 'err');
      }
    });
  });
}

function renderCampaigns() {
  const q = state.campaignSearch.trim().toLowerCase();
  const list = state.campaignsFull.filter((c) => !q || `${c.name} ${c.provider} ${c.description}`.toLowerCase().includes(q));
  const cgrid = document.getElementById('campaigns-grid');
  cgrid.innerHTML = list.map((c) => `
    <div class="campaign-card">
      <div class="campaign-top">
        <div>
          <h3 class="campaign-title">${esc(c.name)}</h3>
          <div class="muted">${esc(c.provider)} · <span class="mono">${esc(c.fromVersion)} → ${esc(c.toVersion)}</span></div>
        </div>
        <span class="badge badge-red">${c.diff?.summary?.breakingChanges || 0} breaking</span>
      </div>
      <p class="campaign-desc">${esc(c.description || 'Auto-compiled OpenAPI migration campaign.')}</p>
      <div class="rule-list">
        ${(c.rules || []).map((r) => `
          <div class="rule-item">
            <span class="rule-type">${esc(r.type)}</span>
            <span>${esc(r.description)}</span>
          </div>
        `).join('')}
      </div>
      <div class="row-actions" style="justify-content:space-between;margin-top:auto;">
        <span class="muted">${c.rules?.length || 0} rule(s)</span>
        <div class="row-actions">
          <button class="btn btn-secondary btn-sm" data-policy-cmp="${esc(c.id)}">Export Kit</button>
          <button class="btn btn-secondary btn-sm" data-rollout-cmp="${esc(c.id)}">${state.billing?.features?.batchRollout ? 'Roll Out All' : 'Roll Out All (Growth)'}</button>
          <button class="btn btn-primary btn-sm" data-launch-campaign="${esc(c.id)}">Run…</button>
          <button class="btn btn-danger-ghost btn-sm" data-del-cmp="${esc(c.id)}" title="Delete campaign">×</button>
        </div>
      </div>
    </div>
  `).join('') || `<div class="empty-state">No campaigns match your search.</div>`;

  cgrid.querySelectorAll('button[data-launch-campaign]').forEach((btn) => {
    btn.addEventListener('click', () => openRunnerModal(btn.dataset.launchCampaign));
  });
  cgrid.querySelectorAll('button[data-policy-cmp]').forEach((btn) => {
    btn.addEventListener('click', () => openPolicyModal(btn.dataset.policyCmp));
  });
  cgrid.querySelectorAll('button[data-rollout-cmp]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Rolling out…';
      try {
        const res = await api(`/api/campaigns/${encodeURIComponent(btn.dataset.rolloutCmp)}/rollout`, {
          method: 'POST',
          body: JSON.stringify({ mode: 'migrate' }),
        });
        await refreshAll();
        toast(`Rollout done: ${res.summary.ready} PR ready, ${res.summary.clean} clean (${res.summary.totalSitesFixed} sites)`);
        switchView('overview');
      } catch (err) {
        toast(err.message, 'err');
      } finally {
        btn.disabled = false;
        btn.textContent = state.billing?.features?.batchRollout ? 'Roll Out All' : 'Roll Out All (Growth)';
      }
    });
  });
  cgrid.querySelectorAll('button[data-del-cmp]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api(`/api/campaigns/${encodeURIComponent(btn.dataset.delCmp)}`, { method: 'DELETE' });
        toast('Campaign deleted');
        await refreshAll();
      } catch (err) {
        toast(err.message, 'err');
      }
    });
  });
}

function renderAll() {
  const ov = state.overview;
  if (!ov) return;

  document.getElementById('nav-campaigns-count').textContent = ov.campaigns.length;
  document.getElementById('nav-repos-count').textContent = ov.repos.length;

  const ghActive = ov.config.githubTokenConfigured;
  document.getElementById('env-github').innerHTML = `<span class="dot ${ghActive ? '' : 'dot-amber'}"></span><span>${ghActive ? 'GitHub: Connected' : 'GitHub: Preview Only'}</span>`;
  document.getElementById('env-llm').innerHTML = `<span class="dot ${ov.config.llmProvider ? '' : 'dot-muted'}"></span><span>${ov.config.llmProvider ? `LLM: ${esc(ov.config.llmProvider)}` : 'Engine: Deterministic'}</span>`;

  const ghStatus = document.getElementById('setup-gh-status');
  ghStatus.textContent = ghActive ? 'Connected' : 'Not Configured';
  ghStatus.className = `badge ${ghActive ? 'badge-green' : 'badge-amber'}`;
  const llmStatus = document.getElementById('setup-llm-status');
  llmStatus.textContent = ov.config.llmProvider ? ov.config.llmProvider : 'Deterministic Only';
  llmStatus.className = `badge ${ov.config.llmProvider ? 'badge-green' : 'badge-muted'}`;

  const m = ov.metrics;
  document.getElementById('metrics-grid').innerHTML = `
    <div class="metric-card">
      <div class="metric-label">CI Verification Pass Rate</div>
      <div class="metric-value">${m.ciPassRate}%</div>
      <div class="metric-sub">${m.verifiedPass}/${m.totalMigrations} migrations verified passing</div>
      <div class="mini-progress"><i style="width:${m.ciPassRate}%"></i></div>
    </div>
    <div class="metric-card">
      <div class="metric-label">Call Sites Rewritten</div>
      <div class="metric-value">${m.totalSitesFixed}</div>
      <div class="metric-sub">Across ${m.totalFilesModified} modified file(s)</div>
      <div class="mini-progress"><i style="width:${Math.min(100, m.totalSitesFixed * 4)}%"></i></div>
    </div>
    <div class="metric-card">
      <div class="metric-label">PRs Ready / Opened</div>
      <div class="metric-value">${m.prsReady}</div>
      <div class="metric-sub">${m.prsOpened} opened directly on GitHub</div>
      <div class="mini-progress"><i style="width:${m.totalMigrations ? Math.round((m.prsReady / m.totalMigrations) * 100) : 0}%"></i></div>
    </div>
    <div class="metric-card">
      <div class="metric-label">Active Campaigns</div>
      <div class="metric-value">${m.campaigns}</div>
      <div class="metric-sub">${m.repos} connected consumer repo(s)</div>
      <div class="mini-progress"><i style="width:${Math.min(100, m.campaigns * 25)}%"></i></div>
    </div>
  `;

  renderCharts();
  renderRunsTable();
  renderCampaigns();

  const rtbody = document.getElementById('repos-tbody');
  if (!ov.repos.length) {
    rtbody.innerHTML = `<tr><td colspan="5" class="empty-state">No repositories connected.</td></tr>`;
  } else {
    rtbody.innerHTML = ov.repos.map((r) => `
      <tr>
        <td class="mono">${esc(r.name)}</td>
        <td><span class="badge ${r.kind === 'github' ? 'badge-blue' : 'badge-muted'}">${esc(r.kind)}</span></td>
        <td class="mono muted">${esc(r.kind === 'github' ? `${r.githubOwner}/${r.githubRepo}` : r.localPath)}</td>
        <td>${esc(r.language)}</td>
        <td style="text-align:right;white-space:nowrap;">
          <button class="btn btn-secondary btn-sm" data-run-repo="${esc(r.id)}">Migrate</button>
          <button class="btn btn-danger-ghost btn-sm" data-del-repo="${esc(r.id)}">Remove</button>
        </td>
      </tr>
    `).join('');
    rtbody.querySelectorAll('button[data-run-repo]').forEach((btn) => btn.addEventListener('click', () => openRunnerModal(null, btn.dataset.runRepo)));
    rtbody.querySelectorAll('button[data-del-repo]').forEach((btn) => btn.addEventListener('click', async () => {
      try {
        await api(`/api/repos/${encodeURIComponent(btn.dataset.delRepo)}`, { method: 'DELETE' });
        toast('Repository removed');
        await refreshAll();
        refreshBilling();
      } catch (err) {
        toast(err.message, 'err');
      }
    }));
  }
}

function openRunnerModal(campaignId = null, repoId = null) {
  const ov = state.overview;
  if (!ov?.campaigns?.length || !ov?.repos?.length) {
    return toast('Need at least one campaign and one repo.', 'err');
  }
  const cSel = document.getElementById('runner-campaign');
  const rSel = document.getElementById('runner-repo');
  cSel.innerHTML = ov.campaigns.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  rSel.innerHTML = ov.repos.map((r) => `<option value="${esc(r.id)}">${esc(r.name)} (${esc(r.kind)})</option>`).join('');
  if (campaignId) cSel.value = campaignId;
  if (repoId) rSel.value = repoId;
  document.getElementById('runner-modal').classList.remove('hidden');
}

function closeRunnerModal() { document.getElementById('runner-modal').classList.add('hidden'); }

function renderDrawerTab() {
  const run = state.activeRun;
  if (!run) return;
  document.querySelectorAll('.dtab').forEach((b) => b.classList.toggle('active', b.dataset.dtab === state.drawerTab));
  const body = document.getElementById('drawer-body');
  const actions = [];
  if (run.diff?.filesChanged > 0) {
    actions.push(`<button class="btn btn-secondary btn-sm" id="btn-copy-patch">Copy .patch</button>`);
    actions.push(`<a class="btn btn-secondary btn-sm" target="_blank" href="/api/runs/${encodeURIComponent(run.id)}/report">Share Report ↗</a>`);
    actions.push(`<a class="btn btn-secondary btn-sm" href="/api/runs/${encodeURIComponent(run.id)}/patch">Download</a>`);
    if (run.repoKind === 'local' && run.status !== 'applied') {
      actions.push(`<button class="btn btn-primary btn-sm" id="btn-apply-local">Apply Patch</button>`);
    }
    if (run.repoKind === 'github' && run.status !== 'pr_opened') {
      actions.push(`<button class="btn btn-primary btn-sm" id="btn-open-gh-pr">Open GitHub PR</button>`);
    }
  }

  const headerBar = `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        ${statusBadge(run.status)}
        ${run.beforeTest ? `<span class="muted">Before:</span> ${testBadge(run.beforeTest)}` : ''}
        ${run.afterTest ? `<span class="muted">After:</span> ${testBadge(run.afterTest)}` : ''}
        ${run.pr?.url ? `<a class="btn btn-secondary btn-sm" target="_blank" href="${esc(run.pr.url)}">PR #${esc(run.pr.number)} ↗</a>` : ''}
      </div>
      <div class="row-actions">${actions.join('')}</div>
    </div>
  `;

  let tabHtml = '';
  if (state.drawerTab === 'diff') {
    if (run.error) {
      tabHtml = `<div><div class="section-title">Error</div><div class="terminal">${esc(run.error)}</div></div>`;
    } else if (run.diff?.diffs?.length) {
      tabHtml = run.diff.diffs.map((f) => {
        const lines = [];
        for (const h of f.hunks) {
          lines.push(`<div class="diff-line hunk">${esc(h.header)}</div>`);
          for (const l of h.lines) {
            const sign = l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' ';
            const cls = l.type === 'add' ? 'add' : l.type === 'del' ? 'del' : '';
            lines.push(`<div class="diff-line ${cls}"><span class="diff-ln">${l.oldLine ?? ''}</span><span class="diff-ln">${l.newLine ?? ''}</span><span class="diff-sign">${sign}</span><span class="diff-code">${esc(l.line)}</span></div>`);
          }
        }
        return `<div class="diff-file"><div class="diff-file-head"><span>${esc(f.filePath)}</span><span><span class="add">+${f.additions}</span> <span class="del">-${f.deletions}</span></span></div><div class="diff-lines">${lines.join('')}</div></div>`;
      }).join('');
    } else if (run.scan?.findings?.length) {
      tabHtml = `<div class="section-title">Detected Call Sites (${run.scan.totalFindings})</div><div class="rule-list" style="max-height:420px;">${run.scan.findings.map((f) => `<div class="rule-item"><span class="rule-type">${esc(f.ruleType)}</span><span class="mono">${esc(f.filePath)}:${f.line} — ${esc(f.snippet)}</span></div>`).join('')}</div>`;
    } else {
      tabHtml = `<div class="empty-state">No code changes needed — this repository is clean for this campaign.</div>`;
    }
  } else if (state.drawerTab === 'tests') {
    const pct = typeof run.confidence === 'number' ? Math.round(run.confidence * 100) : 0;
    const color = pct >= 85 ? '#34d399' : pct >= 60 ? '#fbbf24' : '#f87171';
    tabHtml = `
      <div class="conf-box">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>Honest Confidence Score</strong>
          <strong style="color:${color};font-size:18px;">${pct}%</strong>
        </div>
        <div class="conf-track"><i style="width:${pct}%;background:${color};"></i></div>
        <div class="muted" style="margin-top:8px;">
          ${run.afterTest?.skipped
            ? 'No automated test suite was detected in this repo, so confidence is transparently capped.'
            : run.afterTest?.ok
              ? 'Real tests passed post-migration with zero test-file edits.'
              : 'Post-migration tests did not pass — review the output below before merging.'}
        </div>
      </div>
      ${run.beforeTest && !run.beforeTest.skipped ? `<div><div class="section-title">Pre-Migration Test Output (${run.beforeTest.ok ? 'PASS' : 'FAIL'} · ${run.beforeTest.durationMs}ms)</div><div class="terminal">${esc((run.beforeTest.stdout + '\n' + run.beforeTest.stderr).trim())}</div></div>` : ''}
      ${run.afterTest && !run.afterTest.skipped ? `<div><div class="section-title">Post-Migration Test Output (${run.afterTest.ok ? 'PASS' : 'FAIL'} · ${run.afterTest.durationMs}ms)</div><div class="terminal">${esc((run.afterTest.stdout + '\n' + run.afterTest.stderr).trim())}</div></div>` : ''}
    `;
  } else if (state.drawerTab === 'checklist') {
    const chk = state.activeChecklist;
    if (!chk) {
      tabHtml = `<div class="muted">Loading targeted upgrade checklist…</div>`;
    } else {
      tabHtml = `
        <div class="conf-box">
          <strong>Targeted Pre-Upgrade Checklist</strong>
          <div class="muted">${chk.applicableCount} of ${chk.totalRules} campaign rule(s) matched this repository (Stripe-Workbench-style endpoint filter — unrelated changes hidden).</div>
        </div>
        <div class="timeline">
          ${chk.items.map((it) => `
            <div class="timeline-item" style="justify-content:space-between;">
              <div style="display:flex;gap:9px;align-items:center;">
                <span class="badge ${it.status === 'migrated' ? 'badge-green' : 'badge-muted'}">${it.status === 'migrated' ? 'MIGRATED' : 'N/A'}</span>
                <span>${esc(it.description)}</span>
              </div>
              <span class="rule-type">${esc(it.type)}</span>
            </div>
          `).join('')}
          ${chk.testCheck ? `
            <div class="timeline-item" style="justify-content:space-between;">
              <div style="display:flex;gap:9px;align-items:center;">
                <span class="badge ${chk.testCheck.status === 'passed' ? 'badge-green' : chk.testCheck.status === 'manual_required' ? 'badge-amber' : 'badge-red'}">${esc(chk.testCheck.status.toUpperCase().replace('_', ' '))}</span>
                <span>${esc(chk.testCheck.description)}</span>
              </div>
              <span class="rule-type">verify</span>
            </div>
          ` : ''}
        </div>
      `;
    }
  } else if (state.drawerTab === 'pr') {
    const prTitle = run.pr?.title || `chore(api): migrate ${run.campaignName}`;
    const prBody = run.pr?.body || 'No PR body generated for this run.';
    tabHtml = `
      <div class="conf-box">
        <div class="section-title">Branch</div>
        <div class="mono">${esc(run.pr?.branch || '—')}</div>
        <div class="section-title" style="margin-top:12px;">PR Title</div>
        <div><strong>${esc(prTitle)}</strong></div>
      </div>
      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <span class="section-title" style="margin:0;">Markdown PR Body</span>
          <button class="btn btn-secondary btn-sm" id="btn-copy-pr">Copy PR Body</button>
        </div>
        <div class="terminal" style="max-height:420px;">${esc(prBody)}</div>
      </div>
    `;
  } else {
    tabHtml = `<div class="timeline">${(run.timeline || []).map((t) => `<div class="timeline-item"><span class="rule-type">${esc(t.step)}</span><span>${esc(t.detail)}</span></div>`).join('')}</div>`;
  }

  body.innerHTML = headerBar + tabHtml;

  const copyPatchBtn = document.getElementById('btn-copy-patch');
  if (copyPatchBtn) copyPatchBtn.addEventListener('click', () => copyText(run.diff?.patch || '', 'Unified patch copied'));
  const copyPrBtn = document.getElementById('btn-copy-pr');
  if (copyPrBtn) copyPrBtn.addEventListener('click', () => copyText(run.pr?.body || '', 'PR description copied'));
  const applyBtn = document.getElementById('btn-apply-local');
  if (applyBtn) applyBtn.addEventListener('click', async () => {
    applyBtn.disabled = true;
    try {
      await api(`/api/runs/${encodeURIComponent(run.id)}/apply`, { method: 'POST' });
      toast('Applied verified patch to local repository');
      await refreshAll();
      await openRunDrawer(run.id);
    } catch (err) {
      toast(err.message, 'err');
      applyBtn.disabled = false;
    }
  });
  const prBtn = document.getElementById('btn-open-gh-pr');
  if (prBtn) prBtn.addEventListener('click', async () => {
    prBtn.disabled = true;
    try {
      const { run: updated } = await api(`/api/runs/${encodeURIComponent(run.id)}/open-pr`, { method: 'POST' });
      toast(`Opened GitHub PR #${updated.pr.number}`);
      await refreshAll();
      await openRunDrawer(run.id);
    } catch (err) {
      toast(err.message, 'err');
      prBtn.disabled = false;
    }
  });
}

async function openRunDrawer(runId) {
  try {
    const { run } = await api(`/api/runs/${encodeURIComponent(runId)}`);
    state.activeRun = run;
    state.activeChecklist = null;
    state.drawerTab = 'diff';
    document.getElementById('drawer-title').textContent = `${run.repoName} — ${run.campaignName}`;
    document.getElementById('drawer-sub').textContent = `Run ${run.id} · ${run.durationMs}ms · Confidence ${typeof run.confidence === 'number' ? Math.round(run.confidence * 100) + '%' : '—'}`;
    renderDrawerTab();
    document.getElementById('run-drawer').classList.remove('hidden');
    // Fetch targeted checklist in background
    api(`/api/campaigns/${encodeURIComponent(run.campaignId)}/checklist?runId=${encodeURIComponent(run.id)}`)
      .then((chk) => {
        state.activeChecklist = chk;
        if (state.drawerTab === 'checklist') renderDrawerTab();
      })
      .catch(() => {});
  } catch (err) {
    toast(err.message, 'err');
  }
}

function validateJsonField(textareaId, statusId) {
  const txt = document.getElementById(textareaId).value.trim();
  const el = document.getElementById(statusId);
  if (!txt) { el.textContent = ''; return; }
  try {
    JSON.parse(txt);
    el.textContent = '✓ Valid JSON';
    el.style.color = '#34d399';
  } catch {
    el.textContent = '✗ Invalid JSON';
    el.style.color = '#f87171';
  }
}

function loadStudioPreset(presetKey) {
  const match = presetKey === 'novaai'
    ? state.campaignsFull.find((c) => c.id === 'cmp_novaai_v1_v2')
    : state.campaignsFull.find((c) => c.id === 'cmp_payflow_v1_v2');
  const cmp = match || state.campaignsFull[0];
  if (!cmp) return;
  document.getElementById('spec-old').value = JSON.stringify(cmp.oldSpec, null, 2);
  document.getElementById('spec-new').value = JSON.stringify(cmp.newSpec, null, 2);
  document.getElementById('new-campaign-name').value = `${cmp.name} (Copy)`;
  validateJsonField('spec-old', 'old-json-status');
  validateJsonField('spec-new', 'new-json-status');
}

async function runSpecDiff() {
  try {
    const oldSpec = JSON.parse(document.getElementById('spec-old').value);
    const newSpec = JSON.parse(document.getElementById('spec-new').value);
    const { diff, rules } = await api('/api/diff', { method: 'POST', body: JSON.stringify({ oldSpec, newSpec }) });
    document.getElementById('diff-results').innerHTML = `
      <div class="card">
        <div class="card-header">
          <h2>Detected ${diff.summary.breakingChanges} Breaking Change(s) · ${rules.length} Auto-Fix Rule(s)</h2>
          <span class="badge badge-blue">${esc(diff.oldInfo.version)} → ${esc(diff.newInfo.version)}</span>
        </div>
        <div style="padding:18px 20px;display:grid;grid-template-columns:1fr 1fr;gap:16px;">
          <div>
            <div class="section-title">Breaking Changes</div>
            <div class="rule-list" style="max-height:320px;">
              ${diff.changes.map((c) => `<div class="rule-item"><span class="rule-type">${esc(c.severity)}</span><span>${esc(c.message)}</span></div>`).join('')}
            </div>
          </div>
          <div>
            <div class="section-title">Compiled Codemod Rules</div>
            <div class="rule-list" style="max-height:320px;">
              ${rules.map((r) => `<div class="rule-item"><span class="rule-type">${esc(r.type)}</span><span>${esc(r.description)}</span></div>`).join('')}
            </div>
          </div>
        </div>
      </div>
    `;
    toast(`Found ${diff.summary.breakingChanges} breaking change(s)`);
  } catch (err) {
    toast(err.message, 'err');
  }
}

// Command Palette
function openCmdK() {
  document.getElementById('cmdk-modal').classList.remove('hidden');
  const input = document.getElementById('cmdk-input');
  input.value = '';
  renderCmdK('');
  setTimeout(() => input.focus(), 10);
}
function closeCmdK() { document.getElementById('cmdk-modal').classList.add('hidden'); }
function renderCmdK(q) {
  const query = q.trim().toLowerCase();
  const items = [
    { label: 'Go to Overview', tag: 'view', act: () => switchView('overview') },
    { label: 'Go to Campaigns', tag: 'view', act: () => switchView('campaigns') },
    { label: 'Go to Connected Repos', tag: 'view', act: () => switchView('repos') },
    { label: 'Go to OpenAPI Diff Studio', tag: 'view', act: () => switchView('playground') },
    { label: 'Go to Setup & Keys', tag: 'view', act: () => switchView('setup') },
    { label: 'New Migration Run…', tag: 'action', act: () => openRunnerModal() },
    { label: 'Run Demo Suite', tag: 'action', act: () => document.getElementById('btn-run-demo').click() },
    ...(state.overview?.runs || []).slice(0, 6).map((r) => ({
      label: `Inspect ${r.repoName} (${r.status})`, tag: 'run', act: () => openRunDrawer(r.id),
    })),
  ].filter((i) => !query || `${i.label} ${i.tag}`.toLowerCase().includes(query));

  const list = document.getElementById('cmdk-list');
  list.innerHTML = items.map((i, idx) => `<button class="cmdk-item" data-cidx="${idx}"><span>${esc(i.label)}</span><span class="cmdk-tag">${esc(i.tag)}</span></button>`).join('') || `<div class="empty-state" style="padding:18px;">No commands found.</div>`;
  list.querySelectorAll('button[data-cidx]').forEach((b) => {
    b.addEventListener('click', () => { closeCmdK(); items[Number(b.dataset.cidx)].act(); });
  });
}

// Wire events
document.querySelectorAll('.nav-item').forEach((btn) => btn.addEventListener('click', () => switchView(btn.dataset.view)));
document.querySelectorAll('.dtab').forEach((btn) => btn.addEventListener('click', () => { state.drawerTab = btn.dataset.dtab; renderDrawerTab(); }));
document.getElementById('btn-cmdk').addEventListener('click', openCmdK);
document.getElementById('cmdk-input').addEventListener('input', (e) => renderCmdK(e.target.value));
document.getElementById('cmdk-modal').addEventListener('click', (e) => { if (e.target.id === 'cmdk-modal') closeCmdK(); });
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmdK(); }
  if (e.key === 'Escape') { closeCmdK(); closeRunnerModal(); document.getElementById('run-drawer').classList.add('hidden'); }
});

document.getElementById('runs-search').addEventListener('input', (e) => { state.runSearch = e.target.value; renderRunsTable(); });
document.querySelectorAll('#runs-filters .fp').forEach((p) => p.addEventListener('click', () => {
  document.querySelectorAll('#runs-filters .fp').forEach((x) => x.classList.remove('active'));
  p.classList.add('active');
  state.runFilter = p.dataset.filter;
  renderRunsTable();
}));
document.getElementById('campaigns-search').addEventListener('input', (e) => { state.campaignSearch = e.target.value; renderCampaigns(); });
document.getElementById('btn-new-campaign').addEventListener('click', () => switchView('playground'));
document.getElementById('btn-open-runner').addEventListener('click', () => openRunnerModal());
document.getElementById('btn-close-runner').addEventListener('click', closeRunnerModal);
document.getElementById('btn-cancel-runner').addEventListener('click', closeRunnerModal);
document.getElementById('btn-close-drawer').addEventListener('click', () => document.getElementById('run-drawer').classList.add('hidden'));
document.getElementById('run-drawer').addEventListener('click', (e) => { if (e.target.id === 'run-drawer') e.target.classList.add('hidden'); });

document.getElementById('btn-run-demo').addEventListener('click', async (e) => {
  const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Running Demo…';
  try {
    const res = await api('/api/demo/run', { method: 'POST' });
    await refreshAll();
    toast(`Demo complete: ${res.metrics.verifiedPass}/${res.metrics.totalMigrations} verified PASS`);
  } catch (err) { toast(err.message, 'err'); }
  finally { btn.disabled = false; btn.textContent = 'Run Demo Suite'; }
});

document.getElementById('btn-reset-demo').addEventListener('click', async () => {
  try { await api('/api/demo/reset', { method: 'POST' }); await refreshAll(); toast('Demo data reset'); }
  catch (err) { toast(err.message, 'err'); }
});

document.getElementById('runner-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('btn-submit-runner'); btn.disabled = true; btn.textContent = 'Running…';
  try {
    const { run } = await api('/api/runs', {
      method: 'POST',
      body: JSON.stringify({
        campaignId: document.getElementById('runner-campaign').value,
        repoId: document.getElementById('runner-repo').value,
        mode: document.getElementById('runner-mode').value,
        applyToSource: document.getElementById('runner-apply').checked,
      }),
    });
    closeRunnerModal(); await refreshAll(); toast(`Run complete: ${run.status.toUpperCase()}`); await openRunDrawer(run.id);
  } catch (err) { toast(err.message, 'err'); }
  finally { btn.disabled = false; btn.textContent = 'Run Migration'; }
});

document.getElementById('repo-kind').addEventListener('change', (e) => {
  const isGh = e.target.value === 'github';
  document.getElementById('field-local-path').classList.toggle('hidden', isGh);
  document.getElementById('field-gh-owner').classList.toggle('hidden', !isGh);
  document.getElementById('field-gh-repo').classList.toggle('hidden', !isGh);
});

document.getElementById('repo-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = Object.fromEntries(new FormData(e.currentTarget).entries());
  try {
    await api('/api/repos', { method: 'POST', body: JSON.stringify(payload) });
    e.currentTarget.reset();
    document.getElementById('repo-kind').dispatchEvent(new Event('change'));
    await refreshAll();
    refreshBilling();
    toast('Repository connected');
  } catch (err) { toast(err.message, 'err'); }
});

document.getElementById('btn-load-gh-repos').addEventListener('click', async () => {
  const box = document.getElementById('gh-browser');
  box.classList.remove('hidden');
  box.innerHTML = `<div class="muted">Loading your GitHub repositories…</div>`;
  try {
    const { repos } = await api('/api/github/repos');
    box.innerHTML = `
      <div class="section-title" style="margin-bottom:4px;">Click to connect (${repos.length} found)</div>
      <div class="gh-grid">
        ${repos.map((r) => `
          <div class="gh-item">
            <span class="gh-item-name" title="${esc(r.fullName)}">${esc(r.fullName)}</span>
            <button class="btn btn-secondary btn-sm" data-add-gh="${esc(r.owner)}/${esc(r.repo)}/${esc(r.language)}">+ Add</button>
          </div>
        `).join('')}
      </div>
    `;
    box.querySelectorAll('button[data-add-gh]').forEach((b) => {
      b.addEventListener('click', async () => {
        const [owner, repo, lang] = b.dataset.addGh.split('/');
        try {
          await api('/api/repos', {
            method: 'POST',
            body: JSON.stringify({ kind: 'github', name: `${owner}/${repo}`, githubOwner: owner, githubRepo: repo, language: lang.toLowerCase() }),
          });
          toast(`Connected ${owner}/${repo}`);
          await refreshAll();
        } catch (err) { toast(err.message, 'err'); }
      });
    });
  } catch (err) {
    box.innerHTML = `<div class="muted" style="color:#f87171;">${esc(err.message)}</div>`;
  }
});

document.getElementById('spec-old').addEventListener('input', () => validateJsonField('spec-old', 'old-json-status'));
document.getElementById('spec-new').addEventListener('input', () => validateJsonField('spec-new', 'new-json-status'));
document.getElementById('btn-load-sample').addEventListener('click', () => loadStudioPreset(document.getElementById('studio-preset').value));
document.getElementById('btn-run-spec-diff').addEventListener('click', runSpecDiff);
document.getElementById('btn-save-campaign').addEventListener('click', async () => {
  try {
    const oldSpec = JSON.parse(document.getElementById('spec-old').value);
    const newSpec = JSON.parse(document.getElementById('spec-new').value);
    const name = document.getElementById('new-campaign-name').value.trim();
    if (!name) throw new Error('Enter a campaign name first.');
    await api('/api/campaigns', { method: 'POST', body: JSON.stringify({ name, oldSpec, newSpec }) });
    await refreshAll(); toast(`Saved campaign "${name}"`); switchView('campaigns');
  } catch (err) { toast(err.message, 'err'); }
});

document.getElementById('btn-reload-env').addEventListener('click', async () => {
  try {
    const res = await api('/api/config/reload', { method: 'POST' });
    await refreshAll();
    toast(res.githubTokenConfigured ? 'Reloaded .env — GitHub token active!' : 'Reloaded .env (no GITHUB_TOKEN set yet)');
  } catch (err) { toast(err.message, 'err'); }
});

document.getElementById('btn-check-gh').addEventListener('click', async () => {
  try {
    const s = await api('/api/github/status');
    document.getElementById('setup-gh-detail').textContent = s.authenticated
      ? `Authenticated as ${s.login} · Rate limit ${s.rateLimitRemaining}/${s.rateLimitLimit} remaining.`
      : 'GITHUB_TOKEN is not configured. Public read-only scans still work.';
    toast(s.authenticated ? `GitHub connected as ${s.login}` : 'No GITHUB_TOKEN configured', s.authenticated ? 'ok' : 'err');
  } catch (err) { toast(err.message, 'err'); }
});

async function refreshGrowthPanels() {
  try {
    const [an, wl] = await Promise.all([api('/api/analytics'), api('/api/waitlist')]);
    const labels = [
      ['sandbox_run', 'Sandbox rewrites'],
      ['cli_copy', 'CLI command copies'],
      ['docs_view', 'Docs page views'],
      ['console_click', 'Landing → Console clicks'],
      ['rollout_run', 'Batch rollouts'],
      ['policy_copy', 'Policy / CI copies'],
      ['waitlist_signup', 'Pilot signups'],
    ];
    document.getElementById('analytics-panel').innerHTML = `<div class="cat-bars">${labels.map(([k, lbl]) => `
      <div class="legend-row">
        <span class="muted">${esc(lbl)}</span>
        <strong class="mono">${an.counts?.[k] || 0}</strong>
      </div>
    `).join('')}</div>`;

    document.getElementById('waitlist-count').textContent = wl.total || 0;
    document.getElementById('waitlist-panel').innerHTML = wl.entries?.length
      ? `<div class="rule-list" style="max-height:220px;">${wl.entries.map((e) => `
          <div class="rule-item" style="justify-content:space-between;">
            <span class="mono">${esc(e.email)}</span>
            <span class="muted">${esc(e.company || e.repoCount || '—')}</span>
          </div>
        `).join('')}</div>`
      : `<div class="muted">No early-access signups yet. Share <code>/#pilot</code> to collect leads.</div>`;
  } catch {
    // non-fatal
  }
}

let activePolicy = null;
async function openPolicyModal(campaignId) {
  try {
    const [data, promptData] = await Promise.all([
      api(`/api/campaigns/${encodeURIComponent(campaignId)}/policy`),
      api(`/api/campaigns/${encodeURIComponent(campaignId)}/agent-prompt`),
    ]);
    activePolicy = { ...data, prompt: promptData.prompt };
    document.getElementById('policy-title').textContent = `Export Kit — ${data.campaignName}`;
    document.getElementById('policy-prompt-out').textContent = promptData.prompt;
    document.getElementById('policy-json-out').textContent = data.patchshipJson;
    document.getElementById('policy-yaml-out').textContent = data.workflowYaml;
    document.getElementById('policy-modal').classList.remove('hidden');
  } catch (err) { toast(err.message, 'err'); }
}

document.getElementById('btn-copy-aprompt').addEventListener('click', () => {
  if (!activePolicy) return;
  copyText(activePolicy.prompt, 'Coding-agent prompt copied');
  api('/api/analytics', { method: 'POST', body: JSON.stringify({ event: 'policy_copy' }) }).catch(() => {});
});

document.getElementById('btn-close-policy').addEventListener('click', () => document.getElementById('policy-modal').classList.add('hidden'));
document.getElementById('policy-modal').addEventListener('click', (e) => { if (e.target.id === 'policy-modal') e.target.classList.add('hidden'); });
document.getElementById('btn-copy-pjson').addEventListener('click', () => {
  if (!activePolicy) return;
  copyText(activePolicy.patchshipJson, '.patchship.json copied');
  api('/api/analytics', { method: 'POST', body: JSON.stringify({ event: 'policy_copy' }) }).catch(() => {});
});
document.getElementById('btn-copy-pyaml').addEventListener('click', () => {
  if (!activePolicy) return;
  copyText(activePolicy.workflowYaml, 'GitHub Action workflow copied');
  api('/api/analytics', { method: 'POST', body: JSON.stringify({ event: 'policy_copy' }) }).catch(() => {});
});

// --- Real Billing, Paywall & Checkout Flow ---
let pendingUpgradePlan = 'growth';

function openPaywallModal(message, requiredPlan = 'growth') {
  pendingUpgradePlan = requiredPlan === 'enterprise' ? 'enterprise' : 'growth';
  document.getElementById('paywall-msg').textContent = message;
  const stripeOn = Boolean(state.billing?.stripeConfigured);
  document.getElementById('paywall-mode-hint').textContent = stripeOn
    ? 'Live Stripe Checkout is active — you will be redirected to Stripe to complete payment.'
    : 'Running in labeled sandbox billing mode (STRIPE_SECRET_KEY unset). No real card is charged.';
  document.getElementById('btn-paywall-upgrade').textContent =
    pendingUpgradePlan === 'enterprise' ? 'Request Enterprise Pilot' : 'Upgrade to Growth ($499/mo)';
  document.getElementById('paywall-modal').classList.remove('hidden');
}

function closePaywallModal() {
  document.getElementById('paywall-modal').classList.add('hidden');
}

async function startPlanUpgrade(planId) {
  try {
    const res = await api('/api/billing/checkout', {
      method: 'POST',
      body: JSON.stringify({ plan: planId }),
    });
    if (res.mode === 'stripe' && res.url) {
      location.href = res.url;
      return;
    }
    if (planId === 'enterprise' && res.mode === 'contact') {
      location.href = res.pilotUrl || '/#pilot';
      return;
    }
    // Sandbox activation (explicitly labeled — only allowed server-side when STRIPE_SECRET_KEY is unset)
    await api('/api/billing/activate', {
      method: 'POST',
      body: JSON.stringify({ plan: planId }),
    });
    closePaywallModal();
    await refreshBilling();
    await refreshAll();
    toast(`Activated ${planId.toUpperCase()} plan (sandbox mode — no card charged)`);
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function refreshBilling() {
  try {
    const b = await api('/api/billing/status');
    state.billing = b;
    document.getElementById('nav-plan-badge').textContent = b.plan.toUpperCase();
    document.getElementById('billing-active-badge').textContent = `${b.planName.toUpperCase()} · ${b.mode.toUpperCase()}`;
    document.getElementById('billing-active-badge').className = `badge ${b.plan === 'starter' ? 'badge-muted' : 'badge-green'}`;
    document.getElementById('billing-mode-note').textContent = b.stripeConfigured
      ? 'Live Stripe Billing enabled — upgrades verify payment directly with Stripe.'
      : 'Sandbox Billing Mode (STRIPE_SECRET_KEY unset) — paywall enforcement is 100% real; test upgrades charge no card.';
    const used = b.limits.reposUsed;
    const max = b.limits.maxRepos;
    const pct = Math.min(100, Math.round((used / max) * 100));
    document.getElementById('billing-quota-text').textContent = `${used} / ${max >= 10000 ? '∞' : max} connected repos`;
    document.getElementById('billing-quota-bar').style.width = `${pct}%`;

    document.getElementById('billing-plans-grid').innerHTML = b.allPlans.map((p) => {
      const isCurrent = p.id === b.plan;
      let btnHtml = '';
      if (isCurrent) {
        btnHtml = `<span class="badge badge-green">Current Plan</span>`;
      } else if (p.id === 'starter') {
        btnHtml = `<button class="btn btn-secondary btn-sm" data-downgrade-btn>Downgrade to Starter</button>`;
      } else {
        btnHtml = `<button class="btn btn-primary btn-sm" data-upgrade-plan="${esc(p.id)}">${p.id === 'enterprise' ? 'Activate Enterprise Preview' : 'Upgrade to Growth'}</button>`;
      }
      return `
        <div class="campaign-card" style="${isCurrent ? 'border-color:rgba(16,185,129,0.55);' : ''}">
          <div class="campaign-top">
            <div>
              <h3 class="campaign-title">${esc(p.name)}</h3>
              <div class="mono" style="font-size:18px;font-weight:700;margin-top:2px;">${esc(p.priceLabel)}</div>
            </div>
            ${btnHtml}
          </div>
          <p class="campaign-desc">${esc(p.description)}</p>
          <div class="rule-list">
            <div class="rule-item"><span class="badge badge-muted">${p.maxRepos >= 10000 ? '∞' : p.maxRepos}</span><span>Connected repositories</span></div>
            <div class="rule-item"><span class="badge ${p.features.batchRollout ? 'badge-green' : 'badge-muted'}">${p.features.batchRollout ? 'YES' : 'NO'}</span><span>Batch Roll Out All campaigns</span></div>
            <div class="rule-item"><span class="badge ${p.features.llmRepair ? 'badge-green' : 'badge-muted'}">${p.features.llmRepair ? 'YES' : 'NO'}</span><span>LLM fallback repair loop</span></div>
            <div class="rule-item"><span class="badge ${p.features.selfHosted ? 'badge-green' : 'badge-muted'}">${p.features.selfHosted ? 'YES' : 'NO'}</span><span>Self-hosted VPC zero-egress runner</span></div>
          </div>
        </div>
      `;
    }).join('');

    document.querySelectorAll('[data-upgrade-plan]').forEach((el) => {
      el.addEventListener('click', () => startPlanUpgrade(el.dataset.upgradePlan));
    });
    const downBtn = document.querySelector('[data-downgrade-btn]');
    if (downBtn) {
      downBtn.addEventListener('click', async () => {
        try {
          await api('/api/billing/downgrade', { method: 'POST' });
          await refreshBilling();
          await refreshAll();
          toast('Switched back to Starter ($0/mo)');
        } catch (err) { toast(err.message, 'err'); }
      });
    }

    document.getElementById('billing-history').innerHTML = b.history?.length
      ? `<div class="timeline">${b.history.map((h) => `
          <div class="timeline-item" style="justify-content:space-between;">
            <span>${esc(h.note)}</span>
            <span class="badge badge-muted">${esc(h.mode)}</span>
          </div>
        `).join('')}</div>`
      : `<div class="muted">No billing events yet.</div>`;
  } catch {
    // non-fatal
  }
}

document.getElementById('btn-close-paywall').addEventListener('click', closePaywallModal);
document.getElementById('btn-cancel-paywall').addEventListener('click', closePaywallModal);
document.getElementById('btn-view-billing').addEventListener('click', () => { closePaywallModal(); switchView('billing'); });
document.getElementById('btn-paywall-upgrade').addEventListener('click', () => startPlanUpgrade(pendingUpgradePlan));

// Handle real Stripe Checkout return URL (?checkout=success&session_id=...)
const qs = new URLSearchParams(location.search);
if (qs.get('checkout') === 'success' && qs.get('session_id')) {
  api('/api/billing/activate', {
    method: 'POST',
    body: JSON.stringify({ plan: qs.get('plan') || 'growth', sessionId: qs.get('session_id') }),
  })
    .then(() => {
      toast('Payment verified via Stripe — plan upgraded!');
      history.replaceState({}, '', '/dashboard#billing');
      refreshBilling();
      refreshAll();
    })
    .catch((err) => toast(err.message, 'err'));
}

refreshBilling().then(() => refreshAll())
  .then(() => {
    refreshGrowthPanels();
    const initialHash = location.hash.replace(/^#/, '');
    if (initialHash && VIEW_META[initialHash]) switchView(initialHash);
  })
  .catch((err) => toast(err.message, 'err'));
