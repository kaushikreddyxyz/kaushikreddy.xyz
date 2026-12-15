/// <reference lib="webworker" />

import { queryCatalog } from './agent-query';

// On static previews WebMCP cannot delegate regex to the site Worker.
// Use the same RE2 search locally, behind the browser's termination timer.
const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = async ({ data: { args, catalog, index } }) => {
  try {
    const result = await queryCatalog('search', args, async path => path === '/catalog.json' ? catalog : index);
    worker.postMessage({ result });
  } catch (error) {
    worker.postMessage({ error: (error as Error).message });
  }
};
