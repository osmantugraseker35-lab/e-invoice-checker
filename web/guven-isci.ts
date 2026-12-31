import { check } from './guven.ts';
import type { Check } from './guven-tip.ts';
import { setLanguage } from '../src/dil.ts';
addEventListener('message', async ({data}: MessageEvent<Check>) => {
  setLanguage(data.lang ?? 'tr');
  postMessage(await check(data));
});
