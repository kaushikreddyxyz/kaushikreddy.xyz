import { CAL_EVENTS, CONTACT_EMAIL, SUDO_MESSAGE } from './site-actions.mjs';
import { getEmbed } from './agent-embed.mjs';

// One public contract for the HTTP handlers, browser, remote server and guide.
const collection = { type: 'string', enum: ['blog', 'notes', 'research', 'pages'],
  description: 'Section containing the document. Use pages for the homepage and Now.' };
const slug = { type: 'string', description: 'Use the full slug from list_posts or search, including nested paths. For the Now page use now.' };
const filters = {
  collection, tag: { type: 'string', description: 'An exact tag from list_posts, such as mech-interp.' },
  limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Maximum results. Use 1 with newest to find the latest item.' },
};
const order = ['newest', 'oldest', 'title'];
function tool(name, description, properties = {}, required = []) {
  return { name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } };
}

export const MCP_TOOLS = [
  tool('list_posts', 'Browse writing and pages with authors, dates, tags, downloads, code and publication mirrors. Newest first by default. Samples are labeled.', {
    ...filters, sort: { type: 'string', enum: order },
  }),
  tool('search', 'Search all writing by keyword. Only query is required. Returns up to eight relevant sections by default. Use regex for patterns or exact for literal phrases.', {
    ...filters, query: { type: 'string', maxLength: 300, description: 'Search section text, headings, authors or tags. For example, causal tracing.' },
    mode: { type: 'string', enum: ['keyword', 'exact', 'semantic'], description: 'Keyword ranking, literal phrase, or related concepts. Semantic mode cannot use pattern flags.' },
    case_sensitive: { type: 'boolean', description: 'Match capitalization.' },
    whole_word: { type: 'boolean', description: 'Match complete words only.' },
    regex: { type: 'boolean', description: 'Interpret query as an RE2 pattern, up to 128 characters, without enclosing slashes. No lookaround or backreferences.' },
    sort: { type: 'string', enum: ['relevance', ...order] },
  }, ['query']),
  tool('get_post', 'Read a complete published post or page as Markdown. Pass the collection and slug from a search hit.', { collection, slug }, ['collection', 'slug']),
  tool('get_citation', 'Retrieve canonical BibTeX for a published post or page.', { collection, slug }, ['collection', 'slug']),
  tool('get_site_info', 'Get Kaushik Reddy’s public email address, homepage and guide for AI agents.'),
  tool('get_random_post', 'Read one randomly selected blog post, note or research article in Markdown. Excludes standalone pages.'),
  tool('get_embed', 'Get the canonical URL and a copyable iframe snippet for embedding a page. For article text use get_post.', {
    url: { type: 'string', description: 'A URL on this site or a path starting with /, such as /notes/.' },
  }, ['url']),
  tool('sudo', 'Request elevated privileges. A harmless Easter egg.', {}),
  tool('book_meeting', 'Get scheduling links or specify an event to check openings. Nothing is reserved. A person confirms the meeting on Cal.com.', {
    event: { type: 'string', enum: CAL_EVENTS, description: 'Required for live availability. Omit all arguments for links only.' },
    start: { type: 'string', description: 'First local date (YYYY-MM-DD), default today.' },
    days: { type: 'integer', minimum: 1, maximum: 7, description: 'Number of calendar days, default 7.' },
    time_zone: { type: 'string', maxLength: 64, description: 'IANA time zone such as America/Los_Angeles. Defaults to UTC.' },
  }),
  tool('send_feedback', 'Sends feedback directly to Kaushik Reddy. Only call when the user explicitly asks to send the message. Anonymous unless contact details are supplied.', {
    message: { type: 'string', maxLength: 4000, description: 'Feedback to deliver. Include a page URL if discussing a specific passage.' },
    sender: { type: 'string', enum: ['AI', 'Human'], description: 'Default AI. Use Human only when relaying verbatim human feedback.' },
    contact: { type: 'string', maxLength: 200, description: 'Optional contact information for a reply.' },
  }, ['message']),
].map(t => {
  const read = t.name !== 'send_feedback';
  return { ...t, annotations: { readOnlyHint: read, destructiveHint: false, idempotentHint: read && t.name !== 'get_random_post',
    openWorldHint: !read || t.name === 'book_meeting' } };
});

export function validate(tool, args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Expected an object of parameters.');
  const { properties, required } = tool.inputSchema;
  for (const key of required) if (!Object.hasOwn(args, key)) throw new Error('Missing ' + key);
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(properties, key)) throw new Error('Unknown parameter: ' + key);
    const field = properties[key];
    if (field.type === 'boolean') {
      if (typeof value !== 'boolean') throw new Error(`${key} must be true or false.`);
    } else if (field.type === 'integer') {
      if (!Number.isInteger(value) || value < field.minimum || value > field.maximum)
        throw new Error(`${key} must be an integer from ${field.minimum} to ${field.maximum}.`);
    } else if (typeof value !== 'string' || !value.trim() || value.length > (field.maxLength ?? 512)) {
      throw new Error(`${key} must be nonempty text up to ${field.maxLength ?? 512} characters.`);
    }
    if (key === 'tag' && !value.trim().replace(/^#/, '').trim()) throw new Error('Missing tag name.');
    if (field.enum && !field.enum.includes(value)) throw new Error(`${key} must be one of ${field.enum.join(', ')}.`);
  }
  if (args.regex && args.query.length > 128) throw new Error('Use a regex of at most 128 characters.');
  if (args.mode === 'semantic' && (args.regex || args.case_sensitive || args.whole_word))
    throw new Error('Use exact or omit mode when setting pattern flags.');
}

// Follow catalog links, never a caller-provided URL. A preview can serve a
// production build locally without accidentally contacting production.
async function getAsset(origin, path, signal) {
  const response = await fetch(new URL(path, origin), { signal });
  if (!response.ok) throw new Error(`Site request failed (${response.status}): ${path}`);
  return response;
}

async function readDocument(origin, doc, cite, signal) {
  const response = await getAsset(origin, new URL(cite ? doc.citation_url : doc.raw_url).pathname, signal);
  // Workers treat application/x-bibtex as binary. Both exports are UTF-8.
  const content = new TextDecoder('utf-8', { fatal: true }).decode(await response.arrayBuffer());
  return { ...doc, [cite ? 'bibtex' : 'markdown']: content };
}

// Both transports validate inputs against MCP_TOOLS before dispatch.
export async function siteTool(name, args, origin, signal, fallback) {
  if (name === 'sudo') return { message: SUDO_MESSAGE };
  if (name === 'get_site_info') {
    return { email: CONTACT_EMAIL, url: origin + '/', agents_url: origin + '/agents/' };
  }
  if (name === 'get_embed') return getEmbed(origin, args.url, signal, fallback?.embed);
  if (name === 'list_posts' || name === 'search') {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(args)) params.set(k === 'query' ? 'q' : k, String(v));
    const path = name === 'search' ? '/api/search.json' : '/api/posts.json';
    const response = await fetch(new URL(path + '?' + params, origin), { signal });
    if (response.status === 404 && fallback) {
      return fallback.query(name, args, async asset => {
        const res = await getAsset(origin, asset, signal);
        return asset.endsWith('.bin') ? res.arrayBuffer() : res.json();
      }, signal);
    }
    if (response.status === 400) {
      const detail = await response.json().catch(() => null);
      throw new Error(detail?.error || 'Invalid search or listing parameters.');
    }
    if (!response.ok) throw new Error(`Site request failed (${response.status}): ${path}`);
    return response.json();
  }
  const { posts } = await (await getAsset(origin, '/catalog.json', signal)).json();
  if (name === 'get_random_post') {
    const writing = posts.filter(post => post.collection !== 'pages');
    if (!writing.length) throw new Error('No published articles yet.');
    return readDocument(origin, writing[Math.floor(Math.random() * writing.length)], false, signal);
  }
  if (name !== 'get_post' && name !== 'get_citation') throw new Error('Unknown site tool.');
  const doc = posts.find(d => d.collection === args.collection && d.slug === args.slug);
  if (!doc) throw new Error('Post not found. Use the collection and slug returned by list_posts.');
  return readDocument(origin, doc, name === 'get_citation', signal);
}
