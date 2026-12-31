import { check } from './guven.ts';
import type { Check } from './guven-tip.ts';
addEventListener('message', async ({data}: MessageEvent<Check>) => postMessage(await check(data)));
