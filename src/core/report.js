/**
 * Generates a standalone, self-contained HTML migration proof report
 * suitable for attaching or sending directly to API providers & YC reviewers.
 */

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderMigrationReportHtml({ run, campaign }) {
  const before = run.beforeTest;
  const after = run.afterTest;
  const confidencePct = typeof run.confidence === 'number' ? Math.round(run.confidence * 100) : null;

  const diffBlocks = (run.diff?.diffs || []).map((f) => {
    const lines = [];
    for (const h of f.hunks || []) {
      lines.push(`<div class="line hunk">${esc(h.header)}</div>`);
      for (const l of h.lines || []) {
        const sign = l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' ';
        const cls = l.type === 'add' ? 'add' : l.type === 'del' ? 'del' : '';
        lines.push(`<div class="line ${cls}"><span class="sign">${sign}</span><span>${esc(l.line)}</span></div>`);
      }
    }
    return `
      <div class="file">
        <div class="file-head">
          <span>${esc(f.filePath)}</span>
          <span><b class="p">+${f.additions}</b> <b class="m">-${f.deletions}</b></span>
        </div>
        <div class="code">${lines.join('')}</div>
      </div>
    `;
  }).join('');

  const changesRows = (run.breakingChanges || []).map((c) => `
    <tr>
      <td><span class="tag">${esc(c.severity)}</span></td>
      <td class="mono">${esc(c.category)}</td>
      <td class="mono">${esc(c.operation)}</td>
      <td>${esc(c.message)}</td>
    </tr>
  `).join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>PatchShip Proof Report — ${esc(run.repoName)}</title>
<style>
  body{margin:0;background:#09090b;color:#fafafa;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;line-height:1.5;padding:36px 20px}
  .wrap{max-width:960px;margin:0 auto}
  .top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:1px solid rgba(255,255,255,.12);padding-bottom:18px;margin-bottom:24px}
  .brand{font-family:Consolas,monospace;font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#34d399;font-weight:700;margin-bottom:6px}
  h1{margin:0;font-size:26px;letter-spacing:-.025em}
  .sub{color:#8f9099;font-size:13px;font-family:Consolas,monospace;margin-top:6px}
  .badge{display:inline-block;padding:4px 10px;border-radius:999px;font-family:Consolas,monospace;font-size:11px;font-weight:700;background:rgba(16,185,129,.14);color:#34d399;border:1px solid rgba(16,185,129,.28)}
  .badge.fail{background:rgba(239,68,68,.14);color:#f87171;border-color:rgba(239,68,68,.28)}
  .badge.warn{background:rgba(245,158,11,.14);color:#fbbf24;border-color:rgba(245,158,11,.28)}
  .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:26px}
  .kpi{padding:14px 16px;background:#111114;border:1px solid rgba(255,255,255,.09);border-radius:10px}
  .kpi .k{font-family:Consolas,monospace;font-size:10.5px;color:#8f9099;text-transform:uppercase;letter-spacing:.05em}
  .kpi .v{font-size:24px;font-weight:700;margin-top:4px}
  h2{font-family:Consolas,monospace;font-size:11.5px;text-transform:uppercase;letter-spacing:.08em;color:#8f9099;margin:26px 0 10px}
  .file{border:1px solid rgba(255,255,255,.12);border-radius:10px;overflow:hidden;margin-bottom:14px;background:#0c0c0f}
  .file-head{display:flex;justify-content:space-between;padding:8px 14px;background:#16161b;border-bottom:1px solid rgba(255,255,255,.09);font-family:Consolas,monospace;font-size:12px}
  .p{color:#34d399}.m{color:#f87171}
  .code{font-family:Consolas,monospace;font-size:12px;overflow-x:auto}
  .line{display:flex;padding:1px 12px;white-space:pre;color:#d4d4d8}
  .line.hunk{color:#8f9099;background:rgba(255,255,255,.03);padding:4px 12px;font-size:11px}
  .line.add{background:rgba(16,185,129,.13);color:#a7f3d0}
  .line.del{background:rgba(239,68,68,.13);color:#fecaca}
  .sign{width:16px;opacity:.7;flex-shrink:0}
  table{width:100%;border-collapse:collapse;background:#111114;border:1px solid rgba(255,255,255,.12);border-radius:10px;overflow:hidden}
  th,td{padding:10px 12px;border-bottom:1px solid rgba(255,255,255,.08);text-align:left;font-size:12.5px}
  th{color:#8f9099;font-family:Consolas,monospace;font-size:10.5px;text-transform:uppercase;background:#16161b}
  .mono{font-family:Consolas,monospace}
  .tag{background:rgba(239,68,68,.14);color:#fca5a5;padding:2px 6px;border-radius:4px;font-family:Consolas,monospace;font-size:10.5px;font-weight:700}
  pre{background:#0c0c0f;border:1px solid rgba(255,255,255,.1);border-radius:8px;padding:12px 14px;font-family:Consolas,monospace;font-size:12px;overflow-x:auto;color:#d4d4d8}
  .foot{margin-top:34px;color:#71717a;font-family:Consolas,monospace;font-size:11.5px;border-top:1px solid rgba(255,255,255,.08);padding-top:14px}
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <div>
      <div class="brand">PatchShip · Verified API Migration Report</div>
      <h1>${esc(run.repoName)}</h1>
      <div class="sub">${esc(campaign?.name || run.campaignName)} · Run ${esc(run.id)} · ${esc(run.createdAt)}</div>
    </div>
    <span class="badge ${after?.skipped ? 'warn' : after?.ok ? '' : 'fail'}">${after?.skipped ? 'PR READY — NO TESTS DETECTED' : after?.ok ? 'TESTS PASSING — PR READY' : esc(run.status.toUpperCase())}</span>
  </div>

  <div class="grid">
    <div class="kpi"><div class="k">Before Migration</div><div class="v">${before?.skipped ? 'N/A' : before?.ok ? 'PASS' : 'FAIL'}</div></div>
    <div class="kpi"><div class="k">After Migration</div><div class="v" style="color:${after?.skipped ? '#8f9099' : after?.ok ? '#34d399' : '#f87171'}">${after?.skipped ? 'N/A' : after?.ok ? 'PASS' : 'FAIL'}</div></div>
    <div class="kpi"><div class="k">Diff Size</div><div class="v">+${run.diff?.additions || 0} / -${run.diff?.deletions || 0}</div></div>
    <div class="kpi"><div class="k">Confidence</div><div class="v">${confidencePct !== null ? `${confidencePct}%` : '—'}</div></div>
  </div>

  <h2>Unified Patch (${run.diff?.filesChanged || 0} file(s))</h2>
  ${diffBlocks || '<p class="sub">No file changes.</p>'}

  ${after && !after.skipped ? `<h2>Post-Migration Test Verification (${after.durationMs}ms)</h2><pre>${esc((after.stdout + '\n' + after.stderr).trim())}</pre>` : ''}

  ${changesRows ? `<h2>Breaking Changes Addressed</h2><table><thead><tr><th>Severity</th><th>Category</th><th>Operation</th><th>Details</th></tr></thead><tbody>${changesRows}</tbody></table>` : ''}

  <div class="foot">Generated automatically by PatchShip — Self-Maintaining APIs. Isolated workspace verification; test files are never modified.</div>
</div>
</body>
</html>`;
}
