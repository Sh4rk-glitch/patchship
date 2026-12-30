import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { PROJECT_ROOT, readJson } from '../src/core/util.js';
import { diffOpenApiSpecs } from '../src/core/openapi-diff.js';

test('PayFlow v1 -> v2 OpenAPI diff detects endpoints, auth, and field renames', () => {
  const v1 = readJson(path.join(PROJECT_ROOT, 'examples/specs/payflow-v1.openapi.json'));
  const v2 = readJson(path.join(PROJECT_ROOT, 'examples/specs/payflow-v2.openapi.json'));

  const result = diffOpenApiSpecs(v1, v2);
  assert.equal(result.oldInfo.version, '1.4.0');
  assert.equal(result.newInfo.version, '2.0.0');
  assert.ok(result.summary.breakingChanges >= 6, `Expected >=6 breaking changes, got ${result.summary.breakingChanges}`);

  const ruleTypes = new Set(result.rules.map((r) => r.type));
  assert.ok(ruleTypes.has('replace_endpoint'));
  assert.ok(ruleTypes.has('replace_header'));
  assert.ok(ruleTypes.has('rename_request_field'));
  assert.ok(ruleTypes.has('rename_response_field'));

  const chargesEndpointRule = result.rules.find((r) => r.type === 'replace_endpoint' && r.from === '/v1/charges');
  assert.equal(chargesEndpointRule?.to, '/v2/payments');

  const refundsEndpointRule = result.rules.find((r) => r.type === 'replace_endpoint' && r.from === '/v1/refunds');
  assert.equal(refundsEndpointRule?.to, '/v2/payments/refunds');

  const headerRule = result.rules.find((r) => r.type === 'replace_header');
  assert.equal(headerRule?.fromHeader, 'X-API-Key');
  assert.equal(headerRule?.toHeader, 'Authorization');
  assert.equal(headerRule?.prefix, 'Bearer ');

  // Endpoint scoping: /v1/charges amount_cents -> amount.value, /v1/refunds amount_cents -> amount_minor
  const chargesAmt = result.rules.find(
    (r) => r.type === 'rename_request_field' && r.from === 'amount_cents' && r.endpoint === '/v2/payments'
  );
  const refundsAmt = result.rules.find(
    (r) => r.type === 'rename_request_field' && r.from === 'amount_cents' && r.endpoint === '/v2/payments/refunds'
  );
  assert.equal(chargesAmt?.to, 'amount.value');
  assert.equal(refundsAmt?.to, 'amount_minor');
});

test('NovaAI v1 -> v2 OpenAPI diff detects deprecated model enum replacement', () => {
  const v1 = readJson(path.join(PROJECT_ROOT, 'examples/specs/novaai-v1.openapi.json'));
  const v2 = readJson(path.join(PROJECT_ROOT, 'examples/specs/novaai-v2.openapi.json'));

  const result = diffOpenApiSpecs(v1, v2);
  const enumRule = result.rules.find((r) => r.type === 'replace_enum_value' && r.from === 'nova-chat-1');
  assert.ok(enumRule, 'Expected enum replacement rule for nova-chat-1');
  assert.equal(enumRule.to, 'nova-chat-2');

  const endpointRule = result.rules.find((r) => r.type === 'replace_endpoint' && r.from === '/v1/completions');
  assert.equal(endpointRule?.to, '/v2/responses');
});

test('diffOpenApiSpecs throws on invalid inputs', () => {
  assert.throws(() => diffOpenApiSpecs(null, {}), /valid OpenAPI/);
});
