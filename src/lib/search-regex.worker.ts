/// <reference lib="webworker" />
import { buildGrepRegex, patternHits, type PatternOptions } from './search-matching';

export type RegexRequest = { texts: string[]; query: string; options: PatternOptions };
const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = ({ data }: MessageEvent<RegexRequest>) => {
  const pattern = buildGrepRegex(data.query, data.options);
  worker.postMessage(pattern ? { result: patternHits(data.texts, pattern) } :
    { error: 'Invalid regular expression. Edit the pattern or turn off Regex.' });
};
