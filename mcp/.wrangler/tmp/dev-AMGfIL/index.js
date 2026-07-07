var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/index.js
var PROTOCOL_VERSION = "2025-03-26";
var TOOLS = [
  {
    name: "list_posts",
    description: "List everything published on kaushikreddy.xyz (blog posts, notes, research write-ups) with title, date, tags, HTML url, and raw markdown url.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }
  },
  {
    name: "get_post",
    description: "Fetch the full raw Markdown of one post. Use the collection and slug from list_posts (e.g. collection='blog', slug='localizing-factual-recall').",
    inputSchema: {
      type: "object",
      properties: {
        collection: { type: "string", enum: ["blog", "notes", "research", "pages"] },
        slug: { type: "string" }
      },
      required: ["collection", "slug"],
      additionalProperties: false
    }
  },
  {
    name: "search",
    description: "Search the site's per-section index. Returns matching sections with title, heading, deep-link url, and a snippet.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "number", description: "Max results (default 8)" }
      },
      required: ["query"],
      additionalProperties: false
    }
  }
];
var indexCache = null;
var indexCacheAt = 0;
var INDEX_TTL_MS = 5 * 60 * 1e3;
async function loadIndex(origin) {
  const now = Date.now();
  if (indexCache && now - indexCacheAt < INDEX_TTL_MS) return indexCache;
  const res = await fetch(`${origin}/search/index.json`);
  if (!res.ok) throw new Error(`index fetch failed: ${res.status}`);
  const j = await res.json();
  indexCache = j.entries || j;
  indexCacheAt = now;
  return indexCache;
}
__name(loadIndex, "loadIndex");
function docsFrom(entries, origin) {
  const seen = /* @__PURE__ */ new Map();
  for (const e of entries) {
    const path = e.u.split("#")[0];
    if (seen.has(path)) continue;
    const m = path.match(/^\/(blog|notes|research)\/([^/]+)\/?$/);
    seen.set(path, {
      title: e.t,
      url: origin + path,
      raw_url: m ? `${origin}/raw/${m[1]}/${m[2]}.md` : void 0,
      collection: m ? m[1] : "pages",
      slug: m ? m[2] : void 0,
      date: e.d || void 0,
      tags: e.g || []
    });
  }
  return [...seen.values()];
}
__name(docsFrom, "docsFrom");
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
__name(lexScore, "lexScore");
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
    const scored = idx.map((e) => ({ e, s: lexScore(e, terms) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, limit);
    return {
      results: scored.map(({ e }) => ({
        title: e.t,
        heading: e.h || null,
        url: origin + e.u,
        date: e.d || void 0,
        tags: e.g || [],
        snippet: e.o.slice(0, 240)
      }))
    };
  }
  throw new Error(`unknown tool: ${name}`);
}
__name(callTool, "callTool");
function rpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}
__name(rpcResult, "rpcResult");
function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}
__name(rpcError, "rpcError");
async function handleRpc(msg, env) {
  const { id, method, params } = msg;
  if (method === "initialize") {
    return rpcResult(id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: "kaushikreddy-xyz", version: "1.0.0" },
      instructions: "Tools for reading and searching kaushikreddy.xyz. Cite sections with their deep-link urls (heading anchors are stable)."
    });
  }
  if (method === "ping") return rpcResult(id, {});
  if (method === "tools/list") return rpcResult(id, { tools: TOOLS });
  if (method === "tools/call") {
    try {
      const out = await callTool(params.name, params.arguments || {}, env.SITE_ORIGIN);
      return rpcResult(id, {
        content: [{ type: "text", text: JSON.stringify(out, null, 2) }]
      });
    } catch (err) {
      return rpcResult(id, {
        content: [{ type: "text", text: `Error: ${err.message}` }],
        isError: true
      });
    }
  }
  if (method?.startsWith("notifications/")) return null;
  return rpcError(id, -32601, `method not found: ${method}`);
}
__name(handleRpc, "handleRpc");
var src_default = {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
      "Access-Control-Allow-Headers": "content-type, mcp-session-id, mcp-protocol-version"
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
      if (r && m.id !== void 0) replies.push(r);
    }
    if (replies.length === 0) return new Response(null, { status: 202, headers: cors });
    const payload = Array.isArray(body) ? replies : replies[0];
    return Response.json(payload, { headers: cors });
  }
};

// ../../../.npm/_npx/32026684e21afda6/node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// ../../../.npm/_npx/32026684e21afda6/node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    return Response.json(error, {
      status: 500,
      headers: { "MF-Experimental-Error-Stack": "true" }
    });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-FjoB9L/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = src_default;

// ../../../.npm/_npx/32026684e21afda6/node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-FjoB9L/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  scheduledTime;
  cron;
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=index.js.map
