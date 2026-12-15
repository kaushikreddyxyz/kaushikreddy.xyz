import { registerTools } from './webmcp-client.mjs';
import { siteTool } from '../lib/agent-tools.mjs';
import { MCP_URL } from '../lib/site-actions.mjs';

export function register(context, origin, endpoint = MCP_URL) {
  return registerTools(context, endpoint, (name, args, signal) =>
    siteTool(name, args, origin, signal));
}
