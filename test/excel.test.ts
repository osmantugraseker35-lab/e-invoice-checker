import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { amounts, items, parse } from '../src/index.ts';
import { unzip } from '../src/zip.ts';
import { workbook } from '../web/excel.ts';

const invoice = parse(new Uint8Array(readFileSync(new URL('../ornek/fatura.xml', import.meta.url))));

test('kalemler ve toplamlar faturada yazdığı gibi okunur', () => {
  assert.deepEqual(items(invoice).map(({ name, quantity, net, vatPercent }) => [name, quantity, net, vatPercent])[0], ['Tam buğday unu, 25 kg çuval', 8, 4864, 1]);
  assert.equal(items(invoice).length, 3);
  assert.deepEqual(amounts(invoice), { net: 8004, vat: 565.64, otherTaxes: undefined, inclusive: 8569.64 });
});

test('Excel dosyası açılır, metin kaçışlı, tarih gün sayısıdır', async () => {
  const bytes = workbook([{ name: 'A & B', heads: [['x', 10], ['y', 10]], rows: [['<b>\u0001', new Date('2026-12-31T00:00:00Z')], [undefined, 1.5]] }]);
  const files = new Map<string, string>();
  for await (const { name, bytes: data } of unzip(bytes, () => true)) files.set(name, new TextDecoder().decode(data as Uint8Array));
  for (const text of files.values()) parse(new TextEncoder().encode(text));
  assert.match(files.get('xl/workbook.xml')!, /name="A &amp; B"/);
  const sheet = files.get('xl/sayfa1.xml')!;
  assert.match(sheet, /<c r="A2"[^>]*><is><t [^>]*>&lt;b&gt;<\/t>/);
  assert.match(sheet, /<c r="B2" s="2"><v>46387<\/v>/);
  assert.match(sheet, /<row r="3"><c r="B3" s="3"><v>1.5<\/v>/);
});
