import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { setLanguage } from '../src/dil.ts';
import { open } from '../src/index.ts';

/** sayfa.ts'in dokunduğu kadarıyla bir sayfa. */
function element(): any {
  const listeners: Record<string, () => void> = {};
  const node: any = {
    textContent: '', value: '', checked: false, hidden: false, dataset: {}, style: {}, children: [] as any[], files: null,
    listeners,
    addEventListener: (type: string, listener: () => void) => (listeners[type] = listener),
    append: (...items: any[]) => node.children.push(...items),
    replaceChildren: (...items: any[]) => (node.children = items),
    querySelector: () => element(),
    querySelectorAll: () => [],
    setAttribute() {},
    toggleAttribute() {},
    remove() {},
  };
  return node;
}
const page = new Map<string, any>();
const find = (id: string) => page.get(id) ?? page.set(id, element()).get(id);
const read = (name: string) => new Uint8Array(readFileSync(new URL(`../ornek/${name}`, import.meta.url)));
const rows: unknown[] = [];
for await (const row of open('fatura.xml', read('fatura.xml'))) rows.push(row);
let loads = 0;

Object.assign(globalThis, {
  document: {
    getElementById: find, createElement: element, querySelectorAll: () => [], createTreeWalker: () => ({ nextNode: () => null }),
    body: element(), documentElement: { lang: 'en', dataset: {} },
  },
  NodeFilter: { SHOW_TEXT: 4 },
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  addEventListener() {},
  localStorage: { getItem: () => null, setItem() {} },
  location: { href: 'https://example.test/' },
  history: { replaceState() {} },
  fetch: async () => ({ arrayBuffer: async () => read('fatura.xml').buffer }),
  ResizeObserver: class {
    observe() {}
  },
  Worker: class {
    onmessage: ((event: { data: unknown }) => void) | undefined;
    postMessage(question: object) {
      if (!('files' in question)) return;
      loads++;
      setImmediate(() => this.onmessage!({ data: { rows, failed: [], done: true } }));
    }
    terminate() {}
  },
});

after(() => setLanguage('tr'));

const until = async (count: number) => {
  while (loads < count) await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
};

test('dil değişince arama ve süzgeç kalır, yeni dosyada sıfırlanır', async () => {
  await import('../web/sayfa.ts');
  await until(1);
  find('ara').value = 'örnek';
  find('sorunlu').checked = true;
  find('dil').listeners.click();
  await until(2);
  assert.deepEqual([find('ara').value, find('sorunlu').checked], ['örnek', true]);

  find('dosya').files = [{ name: 'fatura.xml', arrayBuffer: async () => read('fatura.xml').buffer }];
  find('dosya').listeners.change();
  await until(3);
  assert.deepEqual([find('ara').value, find('sorunlu').checked], ['', false]);
});
