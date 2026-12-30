import {
  initDotGrid,
  initSpotlightCards,
  initMagneticButtons,
  initDecryptedText,
  initScrollReveals,
} from '/rb-effects.js';

// Initialize React Bits-inspired motion suite
initDotGrid(document.getElementById('hero-dotgrid'));
initSpotlightCards('.spotlight-card');
initMagneticButtons('.magnet', 0.22);
initDecryptedText('[data-decrypt]');
initScrollReveals('[data-reveal]');

const DEMOS = {
  payflow: {
    file: 'acme/checkout-service · src/billing.js',
    stats: '+6 -6',
    badge: { text: 'FAIL → PASS · 99%', cls: '' },
    foot: 'Endpoint-scoped diff: /v1/charges → /v2/payments, X-API-Key → Bearer, amount_cents → amount.value. Zero test files touched.',
    lines: [
      { t: 'hunk', s: '@@ -1,14 +1,14 @@' },
      { t: 'eq', s: ' export async function createCharge({ baseUrl, apiKey, amountCents, customerId }) {' },
      { t: 'del', s: '-  const res = await fetch(`${baseUrl}/v1/charges`, {' },
      { t: 'add', s: '+  const res = await fetch(`${baseUrl}/v2/payments`, {' },
      { t: 'eq', s: "     method: 'POST'," },
      { t: 'del', s: "-    headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey }," },
      { t: 'add', s: "+    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` }," },
      { t: 'eq', s: '     body: JSON.stringify({' },
      { t: 'del', s: '-      amount_cents: amountCents,' },
      { t: 'add', s: '+      amount: { value: amountCents },' },
      { t: 'del', s: '-      customer_id: customerId,' },
      { t: 'add', s: '+      payer_id: customerId,' },
      { t: 'eq', s: '     }),' },
      { t: 'eq', s: '   });' },
      { t: 'del', s: '-  return { id: data.charge_id, amountMinor: data.amount_cents };' },
      { t: 'add', s: '+  return { id: data.payment_id, amountMinor: data.amount_minor };' },
    ],
  },
  clearmind: {
    file: 'Sh4rk-glitch/ClearMind · api/ai.ts + server.ts',
    stats: '+2 -2',
    badge: { text: '2 → 0 HITS · 66%', cls: 'warn' },
    foot: 'Real public repo scan. Confidence honestly capped at 66% because no automated test suite was detected.',
    lines: [
      { t: 'hunk', s: 'diff --git a/api/ai.ts b/api/ai.ts' },
      { t: 'eq', s: '   try {' },
      { t: 'del', s: '-    const { messages, model = "google/gemini-1.5-flash", systemInstruction } = req.body;' },
      { t: 'add', s: '+    const { messages, model = "google/gemini-2.5-flash", systemInstruction } = req.body;' },
      { t: 'hunk', s: 'diff --git a/server.ts b/server.ts' },
      { t: 'eq', s: '     try {' },
      { t: 'del', s: '-      const { messages, model = "google/gemini-1.5-flash", systemInstruction } = req.body;' },
      { t: 'add', s: '+      const { messages, model = "google/gemini-2.5-flash", systemInstruction } = req.body;' },
    ],
  },
  novaai: {
    file: 'promptkit/assistant-api · src/assistant.js',
    stats: '+5 -5',
    badge: { text: 'FAIL → PASS · 99%', cls: '' },
    foot: 'Migrated /v1/completions → /v2/responses, retired nova-chat-1 → nova-chat-2, and renamed payload keys.',
    lines: [
      { t: 'hunk', s: '@@ -1,19 +1,19 @@' },
      { t: 'del', s: '-  const res = await fetch(`${baseUrl}/v1/completions`, {' },
      { t: 'add', s: '+  const res = await fetch(`${baseUrl}/v2/responses`, {' },
      { t: 'del', s: "-      model: 'nova-chat-1'," },
      { t: 'add', s: "+      model: 'nova-chat-2'," },
      { t: 'del', s: '-      prompt: userText,' },
      { t: 'add', s: '+      input: userText,' },
      { t: 'del', s: '-      max_tokens: 256,' },
      { t: 'add', s: '+      max_output_tokens: 256,' },
      { t: 'del', s: '-  return payload.completion_text;' },
      { t: 'add', s: '+  return payload.output_text;' },
    ],
  },
  peerpath: {
    file: 'Sh4rk-glitch/PeerPath · TSX + Edge Function',
    stats: '+2 -2',
    badge: { text: '2 → 0 HITS · DRY RUN', cls: 'warn' },
    foot: 'Real public repo dry-run across React TSX and a Supabase Edge Function. Provider prefixes preserved.',
    lines: [
      { t: 'hunk', s: 'diff --git a/src/components/CourseOverview.tsx b/src/components/CourseOverview.tsx' },
      { t: 'del', s: "-          model: 'openai/gpt-4o-mini'," },
      { t: 'add', s: "+          model: 'openai/gpt-4.1-mini'," },
      { t: 'hunk', s: 'diff --git a/supabase/functions/generate-practice-question/index.ts' },
      { t: 'del', s: "-          model: 'google/gemini-3.5-flash'," },
      { t: 'add', s: "+          model: 'google/gemini-2.5-flash'," },
    ],
  },
};

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function track(event) {
  fetch('/api/analytics', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event }),
  }).catch(() => {});
}

function renderDemo(key) {
  const d = DEMOS[key] || DEMOS.payflow;
  document.querySelectorAll('#showcase-tabs .wtab').forEach((b) => b.classList.toggle('active', b.dataset.demo === key));
  const badge = document.getElementById('showcase-badge');
  badge.textContent = d.badge.text;
  badge.className = `win-pill ${d.badge.cls}`;
  document.getElementById('showcase-sub').innerHTML = `<span>${esc(d.file)}</span><span>${esc(d.stats)}</span>`;
  document.getElementById('showcase-diff').innerHTML = d.lines.map((l) => {
    const cls = l.t === 'add' ? 'add' : l.t === 'del' ? 'del' : l.t === 'hunk' ? 'hunk' : '';
    return `<div class="dline ${cls}">${esc(l.s)}</div>`;
  }).join('');
  document.getElementById('showcase-foot').textContent = d.foot;

  // Trigger emerald scan sweep animation
  const line = document.getElementById('win-scanline');
  if (line) {
    line.classList.remove('sweep');
    void line.offsetWidth;
    line.classList.add('sweep');
  }
}

document.querySelectorAll('#showcase-tabs .wtab').forEach((btn) => {
  btn.addEventListener('click', () => renderDemo(btn.dataset.demo));
});
renderDemo('payflow');

// 3-mode Quickstart Bar
const QS_SNIPPETS = {
  cli: 'node src/cli.js migrate ./my-app --old v1.openapi.json --new v2.openapi.json',
  agent: 'Read https://patchship.vercel.app/llms.txt and migrate this repo using deterministic OpenAPI rules without editing test files.',
  llms: 'https://patchship.vercel.app/llms.txt  (machine-readable index for Claude Code, Cursor & Codex)',
};
let activeQs = 'cli';
document.querySelectorAll('.qs-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeQs = btn.dataset.qs;
    document.querySelectorAll('.qs-tab').forEach((b) => b.classList.toggle('active', b === btn));
    document.getElementById('cli-sample').textContent = QS_SNIPPETS[activeQs];
    document.getElementById('btn-open-llms').classList.toggle('hidden', activeQs !== 'llms');
  });
});

document.getElementById('btn-copy-cli').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  try {
    const val = activeQs === 'llms' ? 'https://patchship.vercel.app/llms.txt' : QS_SNIPPETS[activeQs];
    await navigator.clipboard.writeText(val);
    btn.textContent = 'Copied';
    track('cli_copy');
    setTimeout(() => (btn.textContent = 'Copy'), 1500);
  } catch {
    btn.textContent = 'Select text';
  }
});

document.querySelectorAll('a[href^="/dashboard"]').forEach((a) => {
  a.addEventListener('click', () => track('console_click'));
});

// Live Sandbox
const SANDBOX_PRESETS = {
  payflow: `export async function chargeCustomer({ baseUrl, apiKey, cents, cid }) {
  const res = await fetch(\`\${baseUrl}/v1/charges\`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': apiKey,
    },
    body: JSON.stringify({
      amount_cents: cents,
      currency: 'usd',
      customer_id: cid,
    }),
  });
  const data = await res.json();
  return { id: data.charge_id, amount: data.amount_cents };
}`,
  gemini: `export async function askModel(req) {
  const { messages, model = "google/gemini-1.5-flash" } = req.body;
  const fallback = "openai/gpt-4o-mini";
  const untouched = "gemini-1.5-flash-8b";
  return { messages, model, fallback, untouched };
}`,
  novaai: `export async function summarize({ baseUrl, apiKey, text }) {
  const res = await fetch(\`\${baseUrl}/v1/completions\`, {
    method: 'POST',
    headers: { 'Authorization': \`Bearer \${apiKey}\` },
    body: JSON.stringify({
      model: 'nova-chat-1',
      prompt: text,
      max_tokens: 256,
    }),
  });
  const data = await res.json();
  return data.completion_text;
}`,
};

let activeSbPreset = 'payflow';
async function runSandbox() {
  const meta = document.getElementById('sb-meta');
  const out = document.getElementById('sb-output');
  const rulesEl = document.getElementById('sb-rules');
  meta.textContent = 'Running…';
  try {
    const res = await fetch('/api/sandbox/rewrite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset: activeSbPreset, code: document.getElementById('sb-input').value }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Sandbox error');
    meta.textContent = `${data.totalReplacements} rewrite(s) · ${data.durationMs}ms`;
    if (!data.changed) {
      out.innerHTML = `<div class="dline muted">No deprecated patterns found for ${esc(data.campaignName)}.</div>`;
      rulesEl.textContent = '0 rules triggered.';
      return;
    }
    const lines = [];
    for (const h of data.diff.hunks || []) {
      lines.push(`<div class="dline hunk">${esc(h.header)}</div>`);
      for (const l of h.lines || []) {
        const cls = l.type === 'add' ? 'add' : l.type === 'del' ? 'del' : '';
        const sign = l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' ';
        lines.push(`<div class="dline ${cls}">${sign} ${esc(l.line)}</div>`);
      }
    }
    out.innerHTML = lines.join('');
    rulesEl.textContent = `Rules applied: ${data.appliedRules.map((r) => `${r.ruleType} (${r.hits}×)`).join(' · ')}`;
  } catch (err) {
    meta.textContent = 'Error';
    out.innerHTML = `<div class="dline del">${esc(err.message)}</div>`;
    rulesEl.textContent = '';
  }
}

document.querySelectorAll('[data-sb]').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeSbPreset = btn.dataset.sb;
    document.querySelectorAll('[data-sb]').forEach((b) => b.classList.toggle('active', b === btn));
    document.getElementById('sb-input').value = SANDBOX_PRESETS[activeSbPreset];
    runSandbox();
  });
});
document.getElementById('btn-sb-run').addEventListener('click', runSandbox);
document.getElementById('sb-input').value = SANDBOX_PRESETS.payflow;
runSandbox();

// ROI
function updateRoi() {
  const repos = Number(document.getElementById('roi-repos').value);
  const breaks = Number(document.getElementById('roi-breaks').value);
  const hours = repos * breaks * 4;
  document.getElementById('roi-repos-lbl').textContent = repos;
  document.getElementById('roi-breaks-lbl').textContent = breaks;
  document.getElementById('roi-hours').textContent = `${hours.toLocaleString()} hrs`;
  document.getElementById('roi-dollars').textContent = `$${(hours * 150).toLocaleString()}`;
}
document.getElementById('roi-repos').addEventListener('input', updateRoi);
document.getElementById('roi-breaks').addEventListener('input', updateRoi);
updateRoi();

// Waitlist
document.getElementById('waitlist-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('btn-wl-submit');
  const msg = document.getElementById('wl-msg');
  btn.disabled = true;
  msg.style.color = '#a1a1aa';
  msg.textContent = 'Submitting…';
  try {
    const res = await fetch('/api/waitlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: document.getElementById('wl-email').value,
        company: document.getElementById('wl-company').value,
        repoCount: document.getElementById('wl-repos').value,
        apiUrl: document.getElementById('wl-url').value,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not submit.');
    msg.style.color = '#34d399';
    msg.textContent = data.duplicate
      ? 'Updated your pilot request — email already registered.'
      : `Saved — you’re #${data.total} on the pilot list.`;
    e.currentTarget.reset();
  } catch (err) {
    msg.style.color = '#f87171';
    msg.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

// Live metrics from backend
fetch('/api/overview')
  .then((r) => (r.ok ? r.json() : null))
  .then((ov) => {
    if (!ov?.metrics) return;
    document.getElementById('live-pass-rate').textContent = `${ov.metrics.ciPassRate}%`;
    document.getElementById('live-sites-fixed').textContent = ov.metrics.totalSitesFixed;
    document.getElementById('live-repos').textContent = ov.metrics.repos;
  })
  .catch(() => {});
