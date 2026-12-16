// The apex site is a separate static deployment. Keep its discovery links
// current without copying any development articles into the landing page.
import { cp, rm, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { DEFAULT_ORIGIN, FEEDBACK_INVITATION, FEEDBACK_FORM_URL, MCP_URL } from '../src/lib/site-actions.mjs';
import { writeDiscovery } from './write-discovery.mjs';

const dist = 'landing/dist';
const site = new URL(process.env.SITE || DEFAULT_ORIGIN).origin;
await rm(dist, { recursive: true, force: true });
await cp('landing/assets', dist, { recursive: true });
// Keep the small homepage independent of the article build. A WebMCP
// browser uses the same schemas and the official remote endpoint.
await build({
  stdin: {
    contents: `import { registerTools } from './src/scripts/webmcp-client.mjs';
      export const register = context => registerTools(context, ${JSON.stringify(MCP_URL)});`,
    resolveDir: process.cwd(),
  },
  outfile: dist + '/webmcp.js', format: 'esm', bundle: true, minify: true,
});
await writeDiscovery(dist, site, MCP_URL);
await writeFile(dist + '/llms.txt', `# Kaushik Reddy

[Remote MCP](${MCP_URL}) uses Streamable HTTP without authentication.
[Server card](${MCP_URL.replace(/\/$/, '')}/server-card), [AI Agent Guide](${site}/agents/)

${FEEDBACK_INVITATION} Use send_feedback or [my feedback form](${FEEDBACK_FORM_URL}).
`);
