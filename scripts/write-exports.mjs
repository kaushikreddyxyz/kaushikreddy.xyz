import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse, serialize } from 'parse5';
import { absolute, srcset } from '../src/lib/portable-markdown.mjs';
import { MCP_URL, SITE_ACTIONS } from '../src/lib/site-actions.mjs';
import { agentExamples } from '../src/lib/agent-examples.mjs';
import { READ_TOOLS, REMOTE_TOOLS } from '../src/lib/agent-tools.mjs';

const xml = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const toolNames = tools => tools.map(t => t.name).join(', ');

function rssBody(html, base) {
  let content;
  function walk(node) {
    for (const a of node.attrs ?? []) {
      if (a.name === 'class' && a.value.split(' ').includes('post-content')) content = node;
      if (['href', 'src', 'poster', 'cite'].includes(a.name)) a.value = absolute(a.value, base);
      if (a.name === 'srcset') a.value = srcset(a.value, base);
    }
    if (node.childNodes) {
      node.childNodes = node.childNodes.filter(child => !['script', 'style', 'button'].includes(child.tagName));
      node.childNodes.forEach(walk);
    }
  }
  walk(parse(html));
  if (!content) throw new Error('No article body in ' + base);
  return serialize(content);
}

const AI_BOTS = [
  // Search and user-requested retrieval. The wildcard also covers new agents.
  "OAI-SearchBot", "ChatGPT-User", "Claude-SearchBot", "Claude-User",
  "PerplexityBot", "Perplexity-User", "MistralAI-Index", "MistralAI-User",
  "Googlebot", "bingbot", "Applebot",
  // Other crawlers and product tokens, including training permissions.
  "GPTBot", "ClaudeBot", "Claude-Web", "anthropic-ai", "Google-Extended",
  "CCBot", "Amazonbot", "Applebot-Extended", "Bytespider",
  "cohere-ai", "Meta-ExternalAgent",
];

export async function writeExports(dist, posts) {
  const site = new URL(posts[0].url).origin;
  const read = url => readFile(join(dist, decodeURIComponent(new URL(url).pathname)), 'utf8');
  const write = (path, text) => writeFile(join(dist, path), text);
  const sorted = [...posts].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  const { links } = agentExamples(posts);
  let guide = `# Kaushik Reddy

> AI safety research, essays and notes.${posts.some(p => p.sample) ? ' Entries marked sample include placeholders or layout demonstrations.' : ''}

## Read over HTTP

- [Agent guide](${site}/agents/) and [complete catalog](${site}/catalog.json)
- ${links.map(([label, path]) => `[${label}](${site}${path})`).join(' · ')}
- [Full corpus](${site}/llms-full.txt), [RSS](${site}/rss.xml), [sitemap](${site}/sitemap.xml), [actions](${site}/actions.json)
- [Section index](${site}/search/index.json) with optional [vectors](${site}/search/m2v.bin) and [vocabulary](${site}/search/vocab.json)

## Optional tools

- WebMCP on ordinary pages: ${toolNames(READ_TOOLS)}.
- [Remote MCP](${MCP_URL}) (Streamable HTTP, no authentication). [Discovery](${site}/.well-known/mcp.json).
- Read only: ${toolNames(REMOTE_TOOLS.filter(t => t.annotations.readOnlyHint))}. book_meeting returns scheduling links.
- Write: send_feedback sends general feedback directly to Kaushik. Invoke only on explicit request.
`;
  const labelText = text => text.replace(/[\\[\]]/g, '\\$&').replace(/\s+/g, ' ');
  for (const group of new Set(sorted.map(doc => doc.collection))) {
    const docs = sorted.filter(d => d.collection === group);
    guide += '\n## ' + group[0].toUpperCase() + group.slice(1) + '\n\n';
    for (const doc of docs) {
      const links = [['Markdown', doc.raw_url], ['BibTeX', doc.citation_url], ['PDF', doc.pdf_url]]
        .filter(([, url]) => url).map(([label, url]) => `[${label}](${url})`).join(' · ');
      guide += `- [${labelText(doc.title)}](${doc.url})${doc.date ? ' (' + doc.date + ')' : ''}${doc.updated ? ' · updated ' + doc.updated : ''}${doc.sample ? ' · sample' : ''} · ${links}\n  ${doc.description}\n`;
    }
  }
  let corpus = guide;
  const items = [];
  for (const doc of sorted) {
    corpus += `\n\n===== ${doc.url} =====\n\n${await read(doc.raw_url)}`;
    if (!doc.date) continue;
    if (doc.pdf_url && new URL(doc.pdf_url).origin === site) {
      const pdf = await readFile(join(dist, decodeURIComponent(new URL(doc.pdf_url).pathname)));
      if (pdf.toString('ascii', 0, 5) !== '%PDF-') throw new Error('Invalid PDF: ' + doc.pdf_url);
    }
    const body = rssBody(await read(doc.url + 'index.html'), doc.url);
    items.push(`<item><title>${xml(doc.title)}</title><link>${xml(doc.url)}</link><guid>${xml(doc.url)}</guid>
<pubDate>${new Date(doc.date).toUTCString()}</pubDate><description>${xml(doc.description)}</description>
<content:encoded>${xml(body)}</content:encoded></item>`);
  }
  await write('rss.xml', `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:atom="http://www.w3.org/2005/Atom">
<channel><title>Kaushik Reddy</title><link>${site}/</link><description>Research, essays and notes</description>
<atom:link href="${site}/rss.xml" rel="self" type="application/rss+xml"/>
${items.join('\n')}
</channel></rss>\n`);
  const pages = JSON.parse(await readFile(join(dist, 'embed-catalog.json'), 'utf8'));
  const dates = new Map(posts.map(doc => [doc.url, doc.updated ?? doc.date]));
  const urls = Object.keys(pages).map(path => {
    const url = site + path;
    const date = dates.get(url);
    return `<url><loc>${xml(url)}</loc>${date ? '<lastmod>' + date + '</lastmod>' : ''}</url>`;
  });
  await write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>\n`);
  await write('llms.txt', guide);
  await write('llms-full.txt', corpus);
  await write('robots.txt',
    '# Crawling, retrieval and model training welcome. tdm-reservation: 0\n' +
    'User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=yes\nAllow: /\n\n' +
    AI_BOTS.map(bot => `User-agent: ${bot}\nAllow: /\n`).join('\n') +
    `\nSitemap: ${site}/sitemap.xml\n# RSS: ${site}/rss.xml\n# ${site}/llms.txt\n# ${site}/agents/\n# MCP: ${MCP_URL}\n`);
  await write('actions.json', JSON.stringify({ actions: SITE_ACTIONS }, null, 2));
  await mkdir(join(dist, '.well-known'), { recursive: true });
  await write('.well-known/mcp.json', JSON.stringify({ servers: [{
    name: 'kaushikreddy-xyz', url: MCP_URL, transport: 'streamable-http', auth: 'none',
    description: 'Read, search and cite writing, get scheduling links or deliberately send general feedback.',
    documentation: site + '/agents/',
  }] }, null, 2));
}
