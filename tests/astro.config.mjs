import cloudflare from '@astrojs/cloudflare';
import site from '../astro.config.mjs';

// The tests provide reranking responses, so the local server needs no remote AI binding.
export default { ...site, adapter: cloudflare({ platformProxy: { enabled: false } }) };
