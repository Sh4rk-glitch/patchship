// @patchship-ignore-file
// Strict NovaAI v2 contract mock server: rejects /v1/completions, nova-chat-1, prompt, max_tokens.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { generateSummary } from '../src/assistant.js';

function startMockNovaV2() {
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const send = (code, obj) => {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      if (req.method !== 'POST' || req.url !== '/v2/responses') {
        return send(404, { error: `Deprecated endpoint ${req.url}` });
      }
      const body = JSON.parse(raw || '{}');
      if (body.model !== 'nova-chat-2') {
        return send(400, { error: `Model ${body.model} retired; use nova-chat-2` });
      }
      if (!body.input || typeof body.max_output_tokens !== 'number') {
        return send(400, { error: 'Expected input and max_output_tokens in v2' });
      }
      return send(200, { output_text: `Summary: ${body.input}` });
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

test('generateSummary works against NovaAI v2 contract', async () => {
  const { server, baseUrl } = await startMockNovaV2();
  try {
    const out = await generateSummary({
      baseUrl,
      apiKey: 'nv_test',
      userText: 'hello world',
    });
    assert.equal(out, 'Summary: hello world');
  } finally {
    await new Promise((r) => server.close(r));
  }
});
