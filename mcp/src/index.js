// Stateless Streamable HTTP. The site owns all content and ranking.
import { MCP_TOOLS, siteTool, validate } from '../../src/lib/agent-tools.mjs';
import { DEFAULT_ORIGIN } from '../../src/lib/site-actions.mjs';
import { bookMeeting } from './availability.js';
import { serverInfo, versions } from '../discovery.mjs';
import { discoveryResponse } from './discovery.js';

const FEEDBACK_FORM =
  "https://docs.google.com/forms/d/e/1FAIpQLSeq4Za7B76NJS2ah6FWCes2hw6lSU2WTviFJLtMEqaew5rA8g/formResponse";
// Form fields: sender identity (required), feedback text (required),
// optional contact.
const FB_SENDER = "entry.1438150438";
const FB_MESSAGE = "entry.274389824";
const FB_CONTACT = "entry.1158843188";

async function callTool(name, args, origin) {
  if (name === 'book_meeting') return bookMeeting(args);
  if (name === "send_feedback") {
    const message = String(args.message || "").slice(0, 4000).trim();
    if (!message) throw new Error("empty message");
    const form = new URLSearchParams();
    form.set(FB_SENDER, args.sender === "Human" ? "Human" : "AI");
    form.set(FB_MESSAGE, message);
    if (args.contact) form.set(FB_CONTACT, String(args.contact).slice(0, 200));
    // Never replay feedback or contact details on a redirect. A normal
    // post-redirect-get confirmation needs only a GET, with no form body.
    const signal = AbortSignal.timeout(10000);
    try {
      let res = await fetch(FEEDBACK_FORM, {
        method: "POST", redirect: 'manual', signal,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      });
      const location = res.headers.get('Location');
      if (location && [301, 302, 303].includes(res.status)) {
        const next = new URL(location, FEEDBACK_FORM);
        if (next.origin === new URL(FEEDBACK_FORM).origin && next.pathname.startsWith('/forms/')) {
          res = await fetch(next, { method: 'GET', redirect: 'manual', signal });
        }
      }
      if (!res.ok) throw new Error();
    } catch {
      throw new Error('Could not confirm feedback delivery. Do not retry automatically.');
    }
    return { delivered: true, note: "Feedback submitted." };
  }
  return siteTool(name, args, origin);
}

function rpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

// The binding reports success, not the exact reset time. Give clients one
// full window and never dispatch a write if the binding is unavailable.
async function checkLimit(limiter, key, headers) {
  let status = 503;
  try {
    if ((await limiter.limit({ key })).success) return null;
    status = 429;
  } catch {
    // No client identifiers or request contents in logs or error responses.
  }
  return Response.json({ error: status === 429 ? 'Too many requests.' : 'Rate limiter unavailable.' }, {
    status, headers: { ...headers, 'Retry-After': '60', 'Cache-Control': 'no-store' },
  });
}

function validMessage(msg) {
  return msg?.jsonrpc === '2.0' && typeof msg.method === 'string' &&
    !('result' in msg) && !('error' in msg) &&
    (!('id' in msg) || typeof msg.id === 'string' || Number.isFinite(msg.id));
}

function submitsFeedback(msg) {
  if (!validMessage(msg) || msg.id === undefined || msg.method !== 'tools/call' ||
      msg.params?.name !== 'send_feedback') return false;
  try {
    validate(MCP_TOOLS.find(t => t.name === 'send_feedback'), msg.params.arguments);
    return true;
  } catch {
    return false; // handleRpc will return the normal validation error.
  }
}

async function handleRpc(msg, origin, version) {
  if (!validMessage(msg)) return rpcError(null, -32600, 'Invalid JSON-RPC request.');
  const { id, method, params } = msg;
  // Never dispatch a tool from a notification, including in legacy batches.
  if (id === undefined) return null;
  if (method === 'initialize') {
    return rpcResult(id, {
      protocolVersion: versions.includes(params?.protocolVersion) ? params.protocolVersion : versions[0],
      capabilities: { tools: {} },
      serverInfo,
      instructions: 'Search sections, then use collection and slug to read or cite. For the latest post use list_posts with limit 1. For current activities use get_post with collection "pages" and slug "now". Only send_feedback sends a message to the site owner. Invoke it solely on explicit request.',
    });
  }
  if (method === 'ping') return rpcResult(id, {});
  if (method === 'tools/list') return rpcResult(id, { tools: MCP_TOOLS });
  if (method !== 'tools/call') return rpcError(id, -32601, 'Method not found: ' + method);
  const tool = MCP_TOOLS.find(t => t.name === params?.name);
  if (!tool) return rpcError(id, -32602, 'Unknown tool. See tools/list.');
  const args = params.arguments === undefined ? {} : params.arguments;
  try {
    validate(tool, args);
    const out = await callTool(tool.name, args, origin);
    // Stateless HTTP clients echo the negotiated version on each call.
    // Keep the required content array without sending the entire post twice.
    if (version && version !== '2025-03-26')
      return rpcResult(id, { content: [], structuredContent: out });
    return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify(out) }] });
  } catch (error) {
    return rpcResult(id, {
      content: [{ type: 'text', text: 'Error: ' + error.message }], isError: true,
    });
  }
}

export default {
  async fetch(request, env) {
    const origin = new URL(env.SITE_ORIGIN || DEFAULT_ORIGIN).origin;
    const metadata = await discoveryResponse(request, origin, env.PUBLIC_MCP_URL);
    if (metadata) return metadata;
    const endpoint = new URL(request.url);
    if (!['/', '/mcp', '/mcp/'].includes(endpoint.pathname)) return new Response('Not found', { status: 404 });
    const browser = request.headers.get('Origin');
    if (browser && ![origin, endpoint.origin, ...(env.ALLOWED_ORIGINS ?? '').split(',').map(s => s.trim())].includes(browser))
      return new Response('Origin not allowed', { status: 403 });
    const headers = {
      'Access-Control-Allow-Origin': browser || '*',
      'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type, mcp-session-id, mcp-protocol-version',
      'Access-Control-Expose-Headers': 'Retry-After',
      'Vary': 'Origin, Accept',
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers });
    if (request.method !== 'POST') {
      const accept = request.headers.get('Accept') ?? '';
      const title = serverInfo.title;
      const links = [
        ['My AI Agent Guide', '/agents/#mcp'],
        ['Site catalog (JSON)', '/catalog.json'],
        ['Markdown index', '/llms.txt'],
        ['All pages in Markdown', '/llms-full.txt'],
      ];
      if (request.method === 'GET' && accept.includes('text/html') && !accept.includes('text/event-stream')) {
        return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>MCP Server - Kaushik Reddy</title>
<main style="max-width:36em;margin:10vh auto;padding:1em;font:1.1rem/1.6 system-ui">
<h1>${title}</h1>
<p>I use this server to give my agents access to my website. You can use it too: add this URL to your MCP client and choose Streamable HTTP. No sign-in required.</p>
<p><a href="/server-card">Server card</a></p>
<ul>${links.map(([label, path]) => `<li><a href="${origin}${path}">${label}</a></li>`).join('')}</ul></main></html>`,
          { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
      }
      return new Response([
        title, 'POST JSON-RPC to this URL using Streamable HTTP. No authentication required.',
        'There’s no standalone event stream.', '',
        ...links.map(([label, path]) => `${label}  ${origin}${path}`),
      ].join('\n'),
        { status: 405, headers: { ...headers, Allow: 'POST, OPTIONS' } });
    }
    // Cloudflare supplies the connecting IP. Missing IPs (e.g. local
    // previews) share one bucket; never trust a client-supplied forwarded IP.
    const key = request.headers.get('CF-Connecting-IP') || 'unknown';
    const blocked = await checkLimit(env.MCP_LIMIT, key, headers);
    if (blocked) return blocked;
    const version = request.headers.get('MCP-Protocol-Version');
    if (version && !versions.includes(version))
      return new Response('Unsupported MCP protocol version', { status: 400, headers });
    let body;
    try {
      body = await request.json();
    } catch {
      return Response.json(rpcError(null, -32700, 'Invalid JSON.'), { status: 400, headers });
    }
    const batch = Array.isArray(body);
    if (batch && (!body.length || (version && version !== '2025-03-26'))) {
      return Response.json(rpcError(null, -32600, 'Expected one JSON-RPC message.'), { status: 400, headers });
    }
    const messages = batch ? body : [body];
    if (messages.length > 10) {
      return Response.json(rpcError(null, -32600, 'Maximum batch size is 10.'), { status: 400, headers });
    }
    // Reserve the entire batch before any side effects. The first message
    // was charged above. This Wrangler version lacks weighted limit calls.
    for (let i = 1; i < messages.length; i++) {
      const denied = await checkLimit(env.MCP_LIMIT, key, headers);
      if (denied) return denied;
    }
    if (batch) {
      const ids = messages.filter(m => m?.id !== undefined).map(m => m.id);
      if (new Set(ids).size !== ids.length) {
        return Response.json(rpcError(null, -32600, 'Use a unique request ID for each batch entry.'), { status: 400, headers });
      }
    }
    for (const message of messages) {
      if (!submitsFeedback(message)) continue;
      const denied = await checkLimit(env.FEEDBACK_LIMIT, key, headers);
      if (denied) return denied;
    }
    const replies = [];
    for (const message of messages) {
      const reply = await handleRpc(message, origin, version);
      if (reply) replies.push(reply);
    }
    if (!replies.length) return new Response(null, { status: 202, headers });
    return Response.json(batch ? replies : replies[0], { headers });
  },
};
