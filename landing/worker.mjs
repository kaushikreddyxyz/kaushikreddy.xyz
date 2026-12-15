import { preflight } from '../mcp/discovery.mjs';

export default {
  fetch(request, env) {
    return preflight(request) ?? env.ASSETS.fetch(request);
  },
};
