// @patchship-ignore-file
// Strict PayFlow v2 contract mock server for indie-saas-billing
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { billSubscription } from '../src/invoice.js';

function startMock() {
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const send = (code, obj) => {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      if (!req.headers.authorization?.startsWith('Bearer ')) {
        return send(401, { error: 'Bearer token required' });
      }
      if (req.method !== 'POST' || req.url !== '/v2/payments') {
        return send(404, { error: `Unknown endpoint ${req.url}` });
      }
      const body = JSON.parse(raw || '{}');
      if (typeof body?.amount?.value !== 'number' || !body.payer_id) {
        return send(400, { error: 'Invalid v2 payment payload' });
      }
      return send(201, { payment_id: 'pay_sub_77', amount_minor: body.amount.value, status: 'paid' });
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

test('billSubscription matches PayFlow v2 contract', async () => {
  const { server, baseUrl } = await startMock();
  try {
    const res = await billSubscription({
      baseUrl,
      token: 'pf_secret',
      priceCents: 2900,
      subscriberId: 'sub_99',
    });
    assert.equal(res.paymentId, 'pay_sub_77');
    assert.equal(res.status, 'paid');
  } finally {
    await new Promise((r) => server.close(r));
  }
});
