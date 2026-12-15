// Stateless Streamable HTTP. The site owns all content and ranking.
import { READ_TOOLS, REMOTE_TOOLS, readDocument, readTool, validate } from '../../src/lib/agent-tools.mjs';
import { DEFAULT_ORIGIN, CAL_URL as CAL_BASE, CONTACT_EMAIL } from '../../src/lib/site-actions.mjs';
import { getEmbed } from './embed.js';

const versions = ['2025-11-25', '2025-06-18', '2025-03-26'];

const FEEDBACK_FORM =
  "https://docs.google.com/forms/d/e/1FAIpQLSeq4Za7B76NJS2ah6FWCes2hw6lSU2WTviFJLtMEqaew5rA8g/formResponse";
// Form fields: sender identity (required), feedback text (required),
// optional contact.
const FB_SENDER = "entry.1438150438";
const FB_MESSAGE = "entry.274389824";
const FB_CONTACT = "entry.1158843188";

async function callTool(name, args, origin) {
  if (READ_TOOLS.some(tool => tool.name === name)) return readTool(name, args, origin);
  if (name === 'get_site_info') {
    return { email: CONTACT_EMAIL, url: origin + '/', agents_url: origin + '/agents/' };
  }
  if (name === 'get_embed') return getEmbed(origin, args.url);
  if (name === 'get_random_post') {
    const { posts } = await readTool('list_posts', {}, origin);
    const writing = posts.filter(post => post.collection !== 'pages');
    if (!writing.length) throw new Error('No published articles yet.');
    return readDocument(origin, writing[Math.floor(Math.random() * writing.length)]);
  }
  if (name === "book_meeting") {
    // Probe candidate event slugs so renames on Cal.com are picked up
    // automatically. No meeting is booked.
    const candidates = ["chat", "15min", "30min", "book-meeting"];
    const checks = await Promise.all(
      candidates.map(async (s) => {
        try {
          const r = await fetch(`${CAL_BASE}/${s}`, { method: "HEAD" });
          return r.ok ? { slug: s, url: `${CAL_BASE}/${s}` } : null;
        } catch {
          return null;
        }
      })
    );
    const options = checks.filter(Boolean);
    return {
      booking_page: CAL_BASE,
      options: options.length ? options : [{ slug: "all", url: CAL_BASE }],
      note: "Open the url to pick a time slot; booking completes on Cal.com.",
    };
  }
  if (name === "send_feedback") {
    const message = String(args.message || "").slice(0, 4000).trim();
    if (!message) throw new Error("empty message");
    const form = new URLSearchParams();
    form.set(FB_SENDER, args.sender === "Human" ? "Human" : "AI");
    form.set(FB_MESSAGE, message);
    if (args.contact) form.set(FB_CONTACT, String(args.contact).slice(0, 200));
    const res = await fetch(FEEDBACK_FORM, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    if (!res.ok) throw new Error(`form submission failed: ${res.status}`);
    return { delivered: true, note: "Feedback submitted." };
  }
  throw new Error(`unknown tool: ${name}`);
}

function rpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

async function handleRpc(msg, origin, version) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string' ||
      ('id' in msg && !['number', 'string'].includes(typeof msg.id))) {
    return rpcError(null, -32600, 'Invalid JSON-RPC request.');
  }
  const { id, method, params } = msg;
  // Never dispatch a tool from a notification, including in legacy batches.
  if (id === undefined) return null;
  if (method === 'initialize') {
    return rpcResult(id, {
      protocolVersion: versions.includes(params?.protocolVersion) ? params.protocolVersion : versions[0],
      capabilities: { tools: {} },
      serverInfo: { name: 'kaushikreddy-xyz', version: '1.4.0' },
      instructions: 'Search sections, then use collection and slug to read or cite. For the latest post use list_posts with limit 1. For current activities use get_post with collection "pages" and slug "now". Only send_feedback writes to Kaushik. Invoke it solely on explicit request.',
    });
  }
  if (method === 'ping') return rpcResult(id, {});
  if (method === 'tools/list') return rpcResult(id, { tools: REMOTE_TOOLS });
  if (method !== 'tools/call') return rpcError(id, -32601, 'Method not found: ' + method);
  const tool = REMOTE_TOOLS.find(t => t.name === params?.name);
  if (!tool) return rpcError(id, -32602, 'Unknown tool. See tools/list.');
  const args = params.arguments === undefined ? {} : params.arguments;
  try {
    validate(tool, args);
    const out = await callTool(tool.name, args, origin);
    return rpcResult(id, {
      content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
      ...(version && version !== '2025-03-26' ? { structuredContent: out } : {}),
    });
  } catch (error) {
    return rpcResult(id, {
      content: [{ type: 'text', text: 'Error: ' + error.message }], isError: true,
    });
  }
}

export default {
  async fetch(request, env) {
    const origin = new URL(env.SITE_ORIGIN || DEFAULT_ORIGIN).origin;
    const browser = request.headers.get('Origin');
    if (browser && ![origin, new URL(request.url).origin, ...(env.ALLOWED_ORIGINS ?? '').split(',')].includes(browser))
      return new Response('Origin not allowed', { status: 403 });
    const headers = {
      'Access-Control-Allow-Origin': browser || '*',
      'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type, mcp-session-id, mcp-protocol-version',
      'Vary': 'Origin, Accept',
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers });
    if (request.method !== 'POST') {
      const accept = request.headers.get('Accept') ?? '';
      const title = 'Kaushik Reddy’s MCP server';
      const links = [
        ['Guide for AI agents', '/agents/'],
        ['Article catalog (JSON)', '/catalog.json'],
        ['Markdown index', '/llms.txt'],
        ['All my writing in one file', '/llms-full.txt'],
      ];
      if (request.method === 'GET' && accept.includes('text/html') && !accept.includes('text/event-stream')) {
        return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<main style="max-width:36em;margin:10vh auto;padding:1em;font:1.1rem/1.6 system-ui">
<h1>${title}</h1>
<p>To search my writing or get a citation, add this URL to your MCP client using Streamable HTTP. You don’t need an account.</p>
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
    const replies = [];
    for (const message of batch ? body : [body]) {
      const reply = await handleRpc(message, origin, version);
      if (reply) replies.push(reply);
    }
    if (!replies.length) return new Response(null, { status: 202, headers });
    return Response.json(batch ? replies : replies[0], { headers });
  },
};
