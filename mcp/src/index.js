// MCP server for kaushikreddy.xyz — stateless Streamable HTTP transport.
// Exposes the site's machine-access surface (raw markdown mirrors +
// static search index) as MCP tools: list_posts, get_post, search.
// Data is fetched from the deployed static site (SITE_ORIGIN); the
// worker holds no state of its own beyond an in-isolate cache.

const PROTOCOL_VERSION = "2025-03-26";

const TOOLS = [
  {
    name: "list_posts",
    description:
      "List everything published on kaushikreddy.xyz (blog posts, notes, research write-ups) with title, date, tags, HTML url, and raw markdown url.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_post",
    description:
      "Fetch the full raw Markdown of one post. Use the collection and slug from list_posts (e.g. collection='blog', slug='localizing-factual-recall').",
    inputSchema: {
      type: "object",
      properties: {
        collection: { type: "string", enum: ["blog", "notes", "research", "pages"] },
        slug: { type: "string" },
      },
      required: ["collection", "slug"],
      additionalProperties: false,
    },
  },
  {
    name: "search",
    description:
      "Search the site's per-section index. Returns matching sections with title, heading, deep-link url, and a snippet.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "number", description: "Max results (default 8)" },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "get_citation",
    description:
      "Get a BibTeX citation for a post (same output as the site's /cite command).",
    inputSchema: {
      type: "object",
      properties: {
        collection: { type: "string", enum: ["blog", "notes", "research"] },
        slug: { type: "string" },
      },
      required: ["collection", "slug"],
      additionalProperties: false,
    },
  },
  {
    name: "book_meeting",
    description:
      "Get Kaushik's meeting-booking links (Cal.com). Returns direct scheduling URLs for 15- and 30-minute slots; give the URL to your human to pick a time (the booking page itself is interactive).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_site_actions",
    description:
      "The parity map between the human UI (command palette) and this MCP server: every human-facing site action with its command name, MCP tool equivalent, and URL. Fetch this to see everything a human can do here.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "send_feedback",
    description:
      "Send Kaushik feedback (anonymous by default; same form humans use). Kaushik aspires to Crocker's Rules — be maximally clear and direct. The form asks whether the sender is a human or an AI; identify accordingly (default: AI).",
    inputSchema: {
      type: "object",
      properties: {
        message: { type: "string", description: "The feedback text (max ~4000 chars)" },
        sender: {
          type: "string",
          enum: ["AI", "Human"],
          description: "Who this feedback is from — 'AI' if you (the agent) authored it, 'Human' only when relaying a human's words verbatim. Default: AI.",
        },
        contact: { type: "string", description: "Optional contact info (email/handle) if a reply is wanted." },
      },
      required: ["message"],
      additionalProperties: false,
    },
  },
];

const CAL_BASE = "https://cal.com/kaushikreddyxyz";
const FEEDBACK_FORM =
  "https://docs.google.com/forms/d/e/1FAIpQLSeq4Za7B76NJS2ah6FWCes2hw6lSU2WTviFJLtMEqaew5rA8g/formResponse";
// Form fields: sender identity (required), feedback text (required),
// optional contact.
const FB_SENDER = "entry.1438150438";
const FB_MESSAGE = "entry.274389824";
const FB_CONTACT = "entry.1158843188";

let indexCache = null;
let indexCacheAt = 0;
const INDEX_TTL_MS = 5 * 60 * 1000;

async function loadIndex(origin) {
  const now = Date.now();
  if (indexCache && now - indexCacheAt < INDEX_TTL_MS) return indexCache;
  const res = await fetch(`${origin}/search/index.json`);
  if (!res.ok) throw new Error(`index fetch failed: ${res.status}`);
  const j = await res.json();
  // index.json is { dims, calib, entries: [...] }
  indexCache = j.entries || j;
  indexCacheAt = now;
  return indexCache;
}

function docsFrom(entries, origin) {
  const seen = new Map();
  for (const e of entries) {
    const path = e.u.split("#")[0];
    if (seen.has(path)) continue;
    const m = path.match(/^\/(blog|notes|research)\/([^/]+)\/?$/);
    seen.set(path, {
      title: e.t,
      url: origin + path,
      raw_url: m ? `${origin}/raw/${m[1]}/${m[2]}.md` : undefined,
      collection: m ? m[1] : "pages",
      slug: m ? m[2] : undefined,
      date: e.d || undefined,
      tags: e.g || [],
    });
  }
  return [...seen.values()];
}

function lexScore(entry, terms) {
  const hay = (entry.t + " " + (entry.h || "") + " " + entry.o).toLowerCase();
  let score = 0;
  for (const t of terms) {
    if (!t) continue;
    const inTitle = (entry.t + " " + (entry.h || "")).toLowerCase().includes(t);
    const n = hay.split(t).length - 1;
    if (n > 0) score += Math.log(1 + n) + (inTitle ? 2 : 0);
  }
  return score;
}

async function callTool(name, args, origin) {
  if (name === "list_posts") {
    const idx = await loadIndex(origin);
    return { posts: docsFrom(idx, origin) };
  }
  if (name === "get_post") {
    const { collection, slug } = args;
    if (!/^[a-z0-9-]+$/i.test(slug)) throw new Error("bad slug");
    const res = await fetch(`${origin}/raw/${collection}/${slug}.md`);
    if (!res.ok) throw new Error(`not found: ${collection}/${slug} (${res.status})`);
    return { markdown: await res.text(), url: `${origin}/${collection}/${slug}/` };
  }
  if (name === "search") {
    const idx = await loadIndex(origin);
    const terms = String(args.query).toLowerCase().split(/\s+/).filter(Boolean);
    const limit = Math.min(Math.max(args.limit || 8, 1), 25);
    const scored = idx
      .map((e) => ({ e, s: lexScore(e, terms) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, limit);
    return {
      results: scored.map(({ e }) => ({
        title: e.t,
        heading: e.h || null,
        url: origin + e.u,
        date: e.d || undefined,
        tags: e.g || [],
        snippet: e.o.slice(0, 240),
      })),
    };
  }
  if (name === "get_citation") {
    const { collection, slug } = args;
    const idx = await loadIndex(origin);
    const doc = docsFrom(idx, origin).find(
      (d) => d.collection === collection && d.slug === slug
    );
    if (!doc) throw new Error(`not found: ${collection}/${slug}`);
    const year = (doc.date || "").slice(0, 4) || "n.d.";
    const key = `reddy${year}${slug.replace(/[^a-z0-9]/gi, "").slice(0, 24)}`;
    const bib = `@misc{${key},\n  author = {Reddy, Kaushik},\n  title = {${doc.title}},\n  year = {${year}},\n  howpublished = {\\url{${doc.url}}}\n}`;
    return { bibtex: bib };
  }
  if (name === "book_meeting") {
    // Probe candidate event slugs so renames on Cal.com are picked up
    // automatically (cached with the index TTL semantics).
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
  if (name === "list_site_actions") {
    const res = await fetch(`${origin}/actions.json`);
    if (!res.ok) throw new Error(`actions fetch failed: ${res.status}`);
    return await res.json();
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
    return { delivered: true, note: "Feedback submitted anonymously." };
  }
  throw new Error(`unknown tool: ${name}`);
}

function rpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

async function handleRpc(msg, env) {
  const { id, method, params } = msg;
  if (method === "initialize") {
    return rpcResult(id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: "kaushikreddy-xyz", version: "1.2.0" },
      instructions:
        "Tools for reading and searching kaushikreddy.xyz. Cite sections with their deep-link urls (heading anchors are stable).",
    });
  }
  if (method === "ping") return rpcResult(id, {});
  if (method === "tools/list") return rpcResult(id, { tools: TOOLS });
  if (method === "tools/call") {
    try {
      const out = await callTool(params.name, params.arguments || {}, env.SITE_ORIGIN);
      return rpcResult(id, {
        content: [{ type: "text", text: JSON.stringify(out, null, 2) }],
      });
    } catch (err) {
      return rpcResult(id, {
        content: [{ type: "text", text: `Error: ${err.message}` }],
        isError: true,
      });
    }
  }
  if (method?.startsWith("notifications/")) return null; // ack, no body
  return rpcError(id, -32601, `method not found: ${method}`);
}

export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
      "Access-Control-Allow-Headers": "content-type, mcp-session-id, mcp-protocol-version",
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    if (request.method !== 'POST') {
      const origin = new URL(env.SITE_ORIGIN || 'https://dev.kaushikreddy.xyz').origin;
      const headers = { ...cors, Vary: 'Accept' };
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
    let body;
    try {
      body = await request.json();
    } catch {
      return Response.json(rpcError(null, -32700, "parse error"), { status: 400, headers: cors });
    }
    const messages = Array.isArray(body) ? body : [body];
    const replies = [];
    for (const m of messages) {
      const r = await handleRpc(m, env);
      if (r && m.id !== undefined) replies.push(r);
    }
    if (replies.length === 0) return new Response(null, { status: 202, headers: cors });
    const payload = Array.isArray(body) ? replies : replies[0];
    return Response.json(payload, { headers: cors });
  },
};
