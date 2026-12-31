import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { after, test } from 'node:test';
import { setLanguage } from '../src/dil.ts';
import { EN } from '../src/en.ts';
import { inspect, open, parse, Trust, rateClashes } from '../src/index.ts';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
after(() => setLanguage('tr'));

/** `${` sonrasından kapanan `}` sonrasına. İçteki şablon ve tırnaklar atlanır. */
function skip(source: string, at: number): number {
  for (let depth = 0; ; at++) {
    const char = source[at]!;
    if (char === '`') at = template(source, at).end - 1;
    else if (char === "'" || char === '"') for (at++; source[at] !== char; at++) at += source[at] === '\\' ? 1 : 0;
    else if (char === '{') depth++;
    else if (char === '}' && depth-- === 0) return at + 1;
  }
}

function template(source: string, at: number): { key: string; end: number } {
  let key = '', values = 0;
  for (at++; source[at] !== '`'; ) {
    if (source[at] === '\\') {
      key += source[at + 1] === 'n' ? '\n' : source[at + 1];
      at += 2;
    } else if (source.startsWith('${', at)) {
      at = skip(source, at + 2);
      key += `{${values++}}`;
    } else key += source[at++];
  }
  return { key, end: at + 1 };
}

test('t`...` ile yazılan her metnin İngilizcesi var', () => {
  const missing: string[] = [];
  let found = 0;
  for (const folder of ['src/', 'web/']) {
    for (const name of readdirSync(new URL(folder, root))) {
      if (!name.endsWith('.ts') || name === 'dil.ts') continue;
      const source = read(folder + name);
      for (const match of source.matchAll(/(?<![\w.])t`/g)) {
        const { key } = template(source, match.index + 1);
        found++;
        if (!Object.hasOwn(EN, key)) missing.push(`${name}: ${key}`);
      }
    }
  }
  assert.ok(found > 200);
  assert.deepEqual(missing, []);
});

test('sayfadaki sabit yazıların İngilizcesi var', () => {
  const html = read('web/index.html').replace(/<!--[^]*?-->|<(script|style)\b[^]*?<\/\1>/g, '<x>').replace(/>[^<]*<\/title>/, '></title>');
  const shown = [
    ...[...html.matchAll(/>([^<>]+)</g)].map(([, text]) => text!),
    ...[...html.matchAll(/\s(?:aria-label|title|placeholder|data-tr)="([^"]*)"/g)].map(([, text]) => text!),
  ].map((text) => text.trim()).filter((text) => /\p{L}/u.test(text));
  assert.deepEqual(shown.filter((text) => !Object.hasOwn(EN, text)), []);
});

test('örnek faturaların bulguları İngilizcede Türkçe kalmıyor', async () => {
  setLanguage('en');
  const said: string[] = [];
  const opened = [];
  for (const name of readdirSync(new URL('ornek/', root)).filter((name) => name.endsWith('.xml'))) {
    const bytes = new Uint8Array(readFileSync(new URL(`ornek/${name}`, root)));
    said.push(...inspect(parse(bytes)).findings.flatMap(({ place, text }) => [place, text]));
    for await (const found of open(name, bytes, new Trust())) {
      assert.ok(!('error' in found));
      opened.push(found);
      const { invoice, signatures } = found;
      said.push(invoice.kind, invoice.vat?.text ?? '', invoice.vat?.short ?? '', ...signatures.flatMap(({ problems, doubts, notes }) => [...problems, ...doubts, ...notes]));
    }
  }
  said.push(...[...rateClashes(opened).values()].flat().flatMap(({ place, text }) => [place, text]));
  assert.ok(said.length > 20);
  assert.deepEqual(said.filter((text) => /(?<![\p{L}])(değil|yazıyor|kesilmiş|satır|tutar|fatura|imza|sertifika|genelde|hesaba|beklenen|matrah)(?![\p{L}])/u.test(text)), []);
  if (process.env.GOSTER) console.log([...new Set(said)].join('\n'));
});
