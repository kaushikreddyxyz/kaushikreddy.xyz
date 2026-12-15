import { MCP_TOOLS, validate } from '../lib/agent-tools.mjs';
import { versions } from '../../mcp/discovery.mjs';

// Only the stateless MCP Worker talks to Cal.com and the feedback form.
// Never follow redirects or retry a submission if its outcome is uncertain.
async function remoteCall(endpoint, name, args, signal) {
  const id = crypto.randomUUID();
  const response = await fetch(endpoint, {
    method: 'POST', credentials: 'omit', redirect: 'error', signal,
    headers: {
      'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': versions[0],
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
  });
  if (response.status === 429) {
    const wait = response.headers.get('Retry-After') || '60';
    throw new Error(`Rate limit reached (429). Wait ${wait} seconds before trying again.`);
  }
  if (!response.ok) throw new Error(`MCP request failed (${response.status}).`);
  const reply = await response.json();
  if (reply.id !== id) throw new Error('Mismatched MCP response.');
  if (reply.error) throw new Error(reply.error.message);
  if (reply.result?.isError) throw new Error(reply.result.content[0].text);
  if (reply.result?.structuredContent) return reply.result.structuredContent;
  // A previous Worker release may still return text-only JSON during rollout.
  // Recognize a successful submission without sending the message twice.
  const text = reply.result?.content?.[0]?.text;
  if (text) return JSON.parse(text);
  throw new Error('Missing MCP result.');
}

export async function registerTools(context, endpoint, localCall) {
  await Promise.all(MCP_TOOLS.map(async tool => {
    const { readOnlyHint, openWorldHint } = tool.annotations;
    try {
      await context.registerTool({
        ...tool,
        annotations: { readOnlyHint, consequentialHint: !readOnlyHint, untrustedContentHint: openWorldHint },
        async execute(args = {}, options) {
          validate(tool, args);
          const signal = options?.signal;
          signal?.throwIfAborted();
          if (!localCall || tool.name === 'book_meeting' || tool.name === 'send_feedback') {
            return remoteCall(endpoint, tool.name, args, signal);
          }
          return localCall(tool.name, args, signal);
        },
      });
    } catch (error) {
      console.warn('Could not register WebMCP tool', tool.name, error);
    }
  }));
}
