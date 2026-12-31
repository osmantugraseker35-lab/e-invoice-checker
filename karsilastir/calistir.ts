// Standart girdideki her satır bir iş: şablon ve belge (metin ya da `dosya` ile yol) veya her öğede hesaplanacak bir
// XPath ifadesi. Yanıtlar satır satır yazılır.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Node } from '../src/dugum.ts';
import { Trust } from '../src/guven.ts';
import { signatures } from '../src/imza.ts';
import { canonical } from '../src/kanonik.ts';
import { parse } from '../src/xml.ts';
import { select, type Value } from '../src/xpath.ts';
import { Stylesheet } from '../src/xslt.ts';
import { serialize } from '../src/yaz.ts';

/** Kaçışsız metin ağaçta düz metindir, karşılaştırma ağaca bakar. */
function plain(node: Node) {
  node.raw = false;
  node.children.forEach(plain);
}

function* elements(node: Node): Generator<Node> {
  if (node.kind === 'element') yield node;
  for (const child of node.children) yield* elements(child);
}

const shown = (value: Value) =>
  typeof value === 'object'
    ? value.map((node) => [node.kind, node.name, node.text])
    : typeof value === 'number' && !Number.isFinite(value)
      ? { sayı: String(value) }
      : value;

const sheets = new Map<string, Stylesheet>();

for await (const line of createInterface({ input: process.stdin })) {
  const job = JSON.parse(line);
  try {
    if (job.ifade) {
      const root = parse(job.xml);
      console.log(JSON.stringify({ values: [...elements(root)].map((node) => shown(select(job.ifade, node, { p: 'urn:p' }))) }));
      continue;
    }
    if (job.imza) {
      const found = await signatures(parse(Buffer.from(job.imza, 'base64')), new Trust());
      console.log(JSON.stringify(found.map(({ valid, problems }) => ({ valid, problems }))));
      continue;
    }
    if (job.kanonik) {
      const root = parse(Buffer.from(job.xml, 'base64'));
      const top = job.sıra === undefined ? root : ([...elements(root)][job.sıra] as Node);
      console.log(JSON.stringify({ text: canonical(top, { ...job.kanonik, prefixes: new Set(job.kanonik.prefixes) }) }));
      continue;
    }
    const key = job.xslt;
    const load = (address: string) => {
      const path = join(dirname(key), address);
      return existsSync(path) ? readFileSync(path) : undefined;
    };
    const sheet = sheets.get(key) ?? (job.dosya ? new Stylesheet(readFileSync(key), { load }) : new Stylesheet(key));
    if (job.dosya) sheets.set(key, sheet);
    const from = performance.now();
    const { root, output, text: page } = sheet.transform(job.dosya ? readFileSync(job.xml) : job.xml);
    const time = performance.now() - from;
    plain(root);
    const text = serialize(root, { ...output, method: 'xml', declaration: false, publicId: undefined, systemId: undefined, cdata: new Set() });
    console.log(JSON.stringify({ text, page: job.dosya && page, time }));
  } catch (error) {
    console.log(JSON.stringify({ hata: String(error) }));
  }
}
