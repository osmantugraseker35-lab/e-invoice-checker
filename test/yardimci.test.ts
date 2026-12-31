import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Helpers } from '../web/yardimci.ts';

test('satıra tıklamak süren yüklemeyi durdurmaz', () => {
  const made: Fake[] = [];
  class Fake {
    stopped = false;
    onmessage: ((event: { data: unknown }) => void) | undefined;
    constructor() {
      made.push(this);
    }
    postMessage() {}
    terminate() {
      this.stopped = true;
    }
  }
  Object.assign(globalThis, { Worker: Fake });
  const helpers = new Helpers();
  const heard: unknown[] = [];
  helpers.ask({ files: [], sample: false }, (answer) => heard.push(answer));
  made[0]!.onmessage!({ data: { rows: [], failed: [], done: false } });
  helpers.ask({ source: new Uint8Array(), part: 0, own: true }, () => {});
  assert.equal(made[0]!.stopped, false);
  made[0]!.onmessage!({ data: { rows: [], failed: [], done: true } });
  assert.equal(heard.length, 2);
  made[1]!.onmessage!({ data: {} });
});
