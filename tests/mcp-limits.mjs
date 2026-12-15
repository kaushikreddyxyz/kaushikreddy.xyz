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
  assert.equal((await post(env, [ping, { ...ping, id: 2 }])).status, 200);
  assert.equal((await post(env)).status, 429);
  assert.equal((await post(limits(20), Array(11).fill(ping))).status, 400);
  assert.equal((await post(limits(1, 1), [feedback, { ...ping, id: 2 }])).status, 429);
  assert.equal((await post(limits(10, 1), [feedback, { ...feedback, id: 2 }])).status, 429);
  assert.equal(fetch.mock.callCount(), 0);
});

test('only the advertised RPC routes accept calls, including older clients without version headers', async () => {
  const env = limits(10);
  const method = 'POST';
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  const request = (path, msg) => worker.fetch(new Request('https://mcp.example' + path,
    { method, headers, body: JSON.stringify(msg) }), env);
  const card = await worker.fetch(new Request('https://mcp.example/server-card',
    { headers: { Origin: 'https://reader.example' } }), env);
  assert.equal(card.headers.get('Access-Control-Allow-Origin'), '*');
  const { name, version } = await card.json();
  for (const path of ['/', '/mcp', '/mcp/']) {
    const init = await request(path, { ...ping, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
    assert.equal(init.headers.get('Mcp-Session-Id'), null);
    const { result } = await init.json();
    assert.equal(result.protocolVersion, '2025-03-26');
    assert.equal(result.serverInfo.name, name);
    assert.equal(result.serverInfo.version, version);
    const { result: read } = await (await request(path, { ...ping, method: 'tools/call', params: { name: 'get_site_info' } })).json();
    assert.equal(read.structuredContent, undefined);
    assert.equal(JSON.parse(read.content[0].text).url, origin + '/');
  }
});

test('each protocol version returns a long article exactly once, even with interleaved clients', async t => {
  const env = limits(20);
  const doc = { collection: 'blog', slug: 'long', raw_url: origin + '/raw/blog/long.md' };
  const markdown = '# Café\n' + 'Long article. '.repeat(4000);
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.pathname === '/catalog.json') return Response.json({ posts: [doc] });
    assert.equal(url.href, doc.raw_url);
    return new Response(markdown);
  });
  const expected = { ...doc, markdown };
  const clients = ['2025-11-25', '2025-03-26', '2025-06-18', undefined];
  for (const protocolVersion of clients.filter(Boolean)) {
    const init = await post(env, { ...ping, method: 'initialize', params: { protocolVersion } });
    assert.equal((await init.json()).result.protocolVersion, protocolVersion);
  }
  for (const version of clients) {
    const headers = version ? { 'MCP-Protocol-Version': version } : {};
    for (const name of ['get_post', 'get_random_post']) {
      const args = name === 'get_post' ? { collection: doc.collection, slug: doc.slug } : {};
      const response = await post(env, { ...ping, method: 'tools/call', params: { name, arguments: args } }, headers);
      const { result } = await response.json();
      if (version === '2025-06-18' || version === '2025-11-25') {
        assert.deepEqual(result, { content: [], structuredContent: expected });
      } else {
        assert.equal(result.structuredContent, undefined);
        assert.equal(result.content.length, 1);
        assert.deepEqual(JSON.parse(result.content[0].text), expected);
      }
    }
  }
});

test('a repeated ID, ambiguous RPC message or wrong path cannot submit feedback', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected request'));
  const env = limits(10, 10);
  assert.equal((await post(env, [feedback, feedback])).status, 400);
  for (const field of ['result', 'error']) {
    const reply = await post(env, { ...feedback, [field]: {} });
    assert.equal((await reply.json()).error.code, -32600);
  }
  const wrong = new Request('https://mcp.example/missing', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(feedback),
  });
  assert.equal((await worker.fetch(wrong, env)).status, 404);
  assert.equal(fetch.mock.callCount(), 0);
});

test('feedback handles confirmation pages but never replays a POST or claims unknown delivery', async t => {
  const env = limits(10, 10);
  const mock = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.redirect, 'manual');
    if (init.method === 'POST') return new Response(null, { status: 303, headers: { Location: '/forms/confirmed' } });
    assert.equal(init.method, 'GET');
    assert.equal(init.body, undefined);
    assert.equal(String(url), 'https://docs.google.com/forms/confirmed');
    return new Response('OK');
  });
  const result = await post(env, feedback, { 'MCP-Protocol-Version': '2025-11-25' });
  const receipt = (await result.json()).result.structuredContent;
  assert.equal(receipt.submitted, true);
  assert.equal(receipt.delivered, undefined);
  assert.match(receipt.note, /unconfirmed/);
  assert.equal(mock.mock.callCount(), 2);
  // A provider can return a generic HTML page with a 200 status.
  mock.mock.resetCalls();
  mock.mock.mockImplementation(async () => new Response('Form is closed'));
  const legacy = await post(env, feedback);
  assert.deepEqual(JSON.parse((await legacy.json()).result.content[0].text), receipt);
  assert.equal(mock.mock.callCount(), 1);
  for (const reply of [
    () => Response.redirect('https://other.example/', 302),
    () => Response.redirect('https://docs.google.com/forms/again', 307),
    () => { throw new Error('mock timeout'); },
  ]) {
    mock.mock.resetCalls();
    mock.mock.mockImplementation(reply);
    const { result } = await (await post(env, feedback)).json();
    assert(result.isError);
    assert.match(result.content[0].text, /Do not retry automatically/);
    assert.equal(mock.mock.callCount(), 1);
  }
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
