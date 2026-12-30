// @patchship-ignore-file
// Strict PayFlow v2 contract mock server: rejects v1 endpoints, X-API-Key, and v1 fields.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createCharge } from '../src/billing.js';
import { issueRefund } from '../src/refunds.js';

function startMockPayflowV2() {
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const send = (code, obj) => {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };

      const auth = req.headers.authorization;
      if (!auth || !auth.startsWith('Bearer ')) {
        return send(401, { error: 'Authorization Bearer token required in PayFlow v2' });
      }

      const body = raw ? JSON.parse(raw) : {};

      if (req.method === 'POST' && req.url === '/v2/payments') {
        if (!body.amount || typeof body.amount.value !== 'number') {
          return send(400, { error: 'Expected amount.value integer in v2' });
        }
        if (!body.payer_id) {
          return send(400, { error: 'Expected payer_id in v2' });
        }
        return send(201, {
          payment_id: 'pay_v2_9001',
          amount_minor: body.amount.value,
          status: 'succeeded',
        });
      }

      if (req.method === 'POST' && req.url === '/v2/payments/refunds') {
        if (!body.payment_id || typeof body.amount_minor !== 'number') {
          return send(400, { error: 'Expected payment_id and amount_minor in v2 refund' });
        }
        return send(201, {
          refund_id: 'ref_v2_3001',
          payment_id: body.payment_id,
        });
      }

      return send(404, { error: `Deprecated or unknown endpoint: ${req.method} ${req.url}` });
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

test('createCharge works against PayFlow v2 contract', async () => {
  const { server, baseUrl } = await startMockPayflowV2();
  try {
    const out = await createCharge({
      baseUrl,
      apiKey: 'sk_live_demo',
      amountCents: 4900,
      customerId: 'cus_42',
    });
    assert.equal(out.id, 'pay_v2_9001');
    assert.equal(out.amountMinor, 4900);
    assert.equal(out.status, 'succeeded');
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('issueRefund works against PayFlow v2 contract', async () => {
  const { server, baseUrl } = await startMockPayflowV2();
  try {
    const out = await issueRefund({
      baseUrl,
      apiKey: 'sk_live_demo',
      paymentId: 'pay_v2_9001',
      amountMinor: 1000,
    });
    assert.equal(out.refundId, 'ref_v2_3001');
    assert.equal(out.paymentId, 'pay_v2_9001');
  } finally {
    await new Promise((r) => server.close(r));
  }
});
