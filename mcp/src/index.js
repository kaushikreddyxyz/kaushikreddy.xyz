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
];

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
      serverInfo: { name: "kaushikreddy-xyz", version: "1.0.0" },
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
    if (request.method !== "POST") {
      return new Response(
        "kaushikreddy.xyz MCP server. POST JSON-RPC (MCP Streamable HTTP) to this URL.",
        { status: 405, headers: cors }
      );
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
