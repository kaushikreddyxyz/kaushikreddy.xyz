import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker from '../mcp/src/index.js';

const origin = 'https://site.example';
const ping = { jsonrpc: '2.0', method: 'ping', id: 1 };
const feedback = { ...ping, method: 'tools/call', params: { name: 'send_feedback', arguments: { message: 'mock' } } };

// Per-test stand-in for the Cloudflare binding. No clocks or external traffic.
function limits(requests, submissions = 0) {
  function counter(max) {
    const counts = new Map();
    return { async limit({ key }) {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return { success: count <= max };
    } };
  }
  return { SITE_ORIGIN: origin, MCP_LIMIT: counter(requests), FEEDBACK_LIMIT: counter(submissions) };
}

function post(env, body = ping, headers = {}) {
  return worker.fetch(new Request('https://mcp.example/', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }), env);
}

test('per-IP limits return a browser-readable backoff, keeping preflight and GET free', async () => {
  const env = limits(1);
  const headers = { Origin: origin, 'CF-Connecting-IP': '192.0.2.1' };
  for (const method of ['OPTIONS', 'GET']) {
    const req = new Request('https://mcp.example/', { method, headers: { ...headers, Accept: 'text/html' } });
    assert.equal((await worker.fetch(req, env)).status, 200);
  }
  assert.equal((await post(env, ping, headers)).status, 200);
  const response = await post(env, ping, headers);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('Retry-After'), '60');
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
  assert.equal(response.headers.get('Access-Control-Expose-Headers'), 'Retry-After');
  assert.equal((await post(env, ping, { 'CF-Connecting-IP': '2001:db8::1' })).status, 200);
});

test('invalid POSTs count, and missing connecting IPs use a shared fallback', async () => {
  const env = limits(1);
  assert.equal((await post(env, '{')).status, 400);
  assert.equal((await post(env, ping, { 'X-Forwarded-For': '192.0.2.2' })).status, 429);
  assert.equal((await post({})).status, 503);
});

test('legacy batches count each message, cap batch size, and check quotas before dispatch', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('mock'));
  const env = limits(2);
  assert.equal((await post(env, [ping, ping])).status, 200);
  assert.equal((await post(env)).status, 429);
  assert.equal((await post(limits(20), Array(11).fill(ping))).status, 400);
  assert.equal((await post(limits(1, 1), [feedback, ping])).status, 429);
  assert.equal((await post(limits(10, 1), [feedback, feedback])).status, 429);
  assert.equal(fetch.mock.callCount(), 0);
});

test('only valid submissions consume the tighter quota and reads still work', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('mock'));
  const env = limits(10, 1);
  const notification = { jsonrpc: '2.0', method: feedback.method, params: feedback.params };
  assert.equal((await post(env, notification)).status, 202);
  const invalid = await post(env, { ...feedback, params: { name: 'send_feedback', arguments: {} } });
  assert.equal((await invalid.json()).result.isError, true);
  assert.equal((await post(env, feedback)).status, 200);
  assert.equal((await post(env, feedback)).status, 429);
  assert.equal((await post(env)).status, 200);
  assert.equal(fetch.mock.callCount(), 1);
});
