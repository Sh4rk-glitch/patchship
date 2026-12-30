import test from 'node:test';
import assert from 'node:assert/strict';
import { applyRulesToContent } from '../src/core/patcher.js';
import { createUnifiedDiff } from '../src/core/diff.js';

test('applyRulesToContent transforms endpoint, header, nested field, and response destructuring cleanly', () => {
  const source = [
    'export async function charge(baseUrl, key, cents, cid) {',
    '  // keep comment /v1/charges untouched',
    '  const res = await fetch(`${baseUrl}/v1/charges`, {',
    "    method: 'POST',",
    "    headers: { 'X-API-Key': key },",
    '    body: JSON.stringify({ amount_cents: cents, customer_id: cid }),',
    '  });',
    '  const { charge_id, status } = await res.json();',
    '  return { id: charge_id, status };',
    '}',
  ].join('\n');

  const rules = [
    { id: 'r1', type: 'replace_endpoint', from: '/v1/charges', to: '/v2/payments' },
    { id: 'r2', type: 'replace_header', fromHeader: 'X-API-Key', toHeader: 'Authorization', prefix: 'Bearer ' },
    { id: 'r3', type: 'rename_request_field', from: 'amount_cents', to: 'amount.value', endpoint: '/v2/payments', fromEndpoint: '/v1/charges' },
    { id: 'r4', type: 'rename_request_field', from: 'customer_id', to: 'payer_id', endpoint: '/v2/payments', fromEndpoint: '/v1/charges' },
    { id: 'r5', type: 'rename_response_field', from: 'charge_id', to: 'payment_id', endpoint: '/v2/payments', fromEndpoint: '/v1/charges' },
  ];

  const first = applyRulesToContent(source, rules);
  assert.equal(first.changed, true);
  assert.match(first.content, /\/\/ keep comment \/v1\/charges untouched/);
  assert.match(first.content, /\$\{baseUrl\}\/v2\/payments/);
  assert.match(first.content, /'Authorization': `Bearer \$\{key\}`/);
  assert.match(first.content, /amount: \{ value: cents \}/);
  assert.match(first.content, /payer_id: cid/);
  assert.match(first.content, /const \{ payment_id: charge_id, status \} = await res\.json\(\);/);

  // Idempotency check: applying again produces zero extra changes
  const second = applyRulesToContent(first.content, rules);
  assert.equal(second.changed, false);
  assert.equal(second.content, first.content);
});

test('endpoint-scoped rules do not collide between /v2/payments and /v2/payments/refunds', () => {
  const refundSrc = [
    'const r = await fetch(`${baseUrl}/v1/refunds`, {',
    '  body: JSON.stringify({ charge_id: pid, amount_cents: amt }),',
    '});',
  ].join('\n');

  const rules = [
    { id: 'ep1', type: 'replace_endpoint', from: '/v1/charges', to: '/v2/payments' },
    { id: 'ep2', type: 'replace_endpoint', from: '/v1/refunds', to: '/v2/payments/refunds' },
    { id: 'c_amt', type: 'rename_request_field', from: 'amount_cents', to: 'amount.value', endpoint: '/v2/payments', fromEndpoint: '/v1/charges' },
    { id: 'r_amt', type: 'rename_request_field', from: 'amount_cents', to: 'amount_minor', endpoint: '/v2/payments/refunds', fromEndpoint: '/v1/refunds' },
    { id: 'r_cid', type: 'rename_request_field', from: 'charge_id', to: 'payment_id', endpoint: '/v2/payments/refunds', fromEndpoint: '/v1/refunds' },
  ];

  const out = applyRulesToContent(refundSrc, rules);
  assert.match(out.content, /\/v2\/payments\/refunds/);
  assert.match(out.content, /amount_minor: amt/);
  assert.match(out.content, /payment_id: pid/);
  assert.doesNotMatch(out.content, /amount: \{ value:/);
});

test('replace_enum_value handles standalone, provider-prefixed, and URL-embedded model IDs', () => {
  const src = [
    'const a = "gemini-1.5-flash";',
    'const b = "google/gemini-1.5-flash";',
    'const c = `${base}/models/gemini-1.5-flash:generateContent`;',
    'const d = "gemini-1.5-flash-8b";', // should NOT match a different model ID!
  ].join('\n');
  const rules = [{ id: 'm1', type: 'replace_enum_value', from: 'gemini-1.5-flash', to: 'gemini-2.5-flash' }];
  const out = applyRulesToContent(src, rules);
  assert.equal(out.totalReplacements, 3);
  assert.match(out.content, /const a = "gemini-2\.5-flash";/);
  assert.match(out.content, /const b = "google\/gemini-2\.5-flash";/);
  assert.match(out.content, /models\/gemini-2\.5-flash:generateContent/);
  assert.match(out.content, /const d = "gemini-1\.5-flash-8b";/);
});

test('createUnifiedDiff outputs standard patch hunks and accurate stats', () => {
  const diff = createUnifiedDiff('src/a.js', 'const a = 1;\nconst b = 2;\n', 'const a = 1;\nconst b = 99;\nconst c = 3;\n');
  assert.equal(diff.additions, 2);
  assert.equal(diff.deletions, 1);
  assert.match(diff.patch, /^diff --git a\/src\/a\.js b\/src\/a\.js/m);
  assert.match(diff.patch, /^-const b = 2;$/m);
  assert.match(diff.patch, /^\+const b = 99;$/m);
  assert.match(diff.patch, /^\+const c = 3;$/m);
});
