import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { rateClashes } from '../src/belge.ts';
import { inspect } from '../src/fatura.ts';
import { groupOf } from '../src/oran.ts';
import { parse } from '../src/xml.ts';

interface Line {
  name: string;
  rate: number;
  code?: string;
  exemption?: string;
}
interface Options {
  date?: string;
  type?: string;
  profile?: string;
  seller?: string;
  extra?: string;
}

function invoice(lines: Line[], { date = '2026-03-12', type = 'SATIS', profile = 'EARSIVFATURA', seller = '1234567890', extra = '' }: Options = {}) {
  const xml = `<Invoice><ProfileID>${profile}</ProfileID><IssueDate>${date}</IssueDate><InvoiceTypeCode>${type}</InvoiceTypeCode>
    <AccountingSupplierParty><Party><PartyIdentification><ID schemeID="VKN">${seller}</ID></PartyIdentification></Party></AccountingSupplierParty>${extra}
    ${lines.map(({ name, rate, code, exemption }, at) => `<InvoiceLine><ID>${at + 1}</ID><LineExtensionAmount>100</LineExtensionAmount><TaxTotal><TaxAmount>${rate}</TaxAmount><TaxSubtotal><TaxableAmount>100</TaxableAmount><TaxAmount>${rate}</TaxAmount><Percent>${rate}</Percent><TaxCategory>${exemption ? `<TaxExemptionReasonCode>${exemption}</TaxExemptionReasonCode>` : ''}<TaxScheme><TaxTypeCode>0015</TaxTypeCode></TaxScheme></TaxCategory></TaxSubtotal></TaxTotal><Item><Name>${name}</Name>${code ? `<SellersItemIdentification><ID>${code}</ID></SellersItemIdentification>` : ''}</Item></InvoiceLine>`).join('')}</Invoice>`;
  return inspect(parse(xml));
}
const named = (lines: Line[], options?: Options) => invoice(lines, options).findings.filter(({ text }) => text.includes('genelde')).map(({ level, text }) => `${level} ${text}`);

test('ürün adından oran', () => {
  assert.deepEqual(named([{ name: 'Ekmek', rate: 20 }]), ["uyarı Ekmek genelde %1 KDV'li, burada %20 yazıyor. Kontrol et."]);
  for (const name of ['EKMEK', 'Tam Buğday Ekmeği 350 gr', 'SÜT 1 LT', '%3,1 Yağlı Süt 1lt', 'Buğday unu, 50 kg çuval', "Yumurta 30'lu", 'Beyaz Peynir 500g', 'Kırmızı Mercimek', 'Zeytinyağı, 5 litre']) assert.equal(named([{ name, rate: 20 }]).length, 1, name);
  for (const name of ['Diş Macunu 75 ml', "BEBEK BEZİ 4 numara 40'lı", 'Kurşun kalem 12 adet']) assert.equal(named([{ name, rate: 20 }]).length, 1, name);
  assert.equal(named([{ name: 'Ekmek', rate: 18 }], { date: '2023-01-05' }).length, 1);
});

test('tuzak adlar ve belirsiz adlar', () => {
  for (const name of [
    'Ekmek kızartma makinesi', 'Ekmek bıçağı', 'Ekmek kutusu', 'Süt tozu', 'Süt tozu makinesi', 'Süt şişesi', 'Süt şişe', 'Et doğrama hizmeti', 'Zeytinyağlı sabun', 'Zeytinyağı sabunu', 'Elma şampuanı',
    'Çikolatalı süt', 'Soya sütü', 'Domates salçası', 'Balık unu', 'Pirinç', 'Pirinç musluk', 'Diş macunu standı', 'Bebek bezi çöp kovası', 'Ekmek ve süt', 'Un eleme makinesi', 'Yumurta pişirici', 'Peynir altı suyu tozu',
  ]) assert.equal(groupOf(name), undefined, name);
});

test('istisna, tevkifat, iade, ihracat, %0, lokanta oranı ve eski tarih', () => {
  const bread = [{ name: 'Ekmek', rate: 20 }];
  for (const type of ['IADE', 'TEVKIFAT', 'ISTISNA', 'OZELMATRAH', 'IHRACKAYITLI', '']) assert.deepEqual(named(bread, { type }), [], type);
  assert.deepEqual(named(bread, { profile: 'IHRACAT' }), []);
  assert.deepEqual(named([{ name: 'Ekmek', rate: 20, exemption: '351' }]), []);
  assert.deepEqual(named(bread, { extra: '<WithholdingTaxTotal/>' }), []);
  for (const rate of [0, 1, 10]) assert.deepEqual(named([{ name: 'Ekmek', rate }]), []);
  assert.deepEqual(named(bread, { date: '2022-02-13' }), []);
  assert.deepEqual(named([{ name: 'Diş macunu', rate: 18 }], { date: '2023-07-09' }), []);
});

const clashes = (...list: ReturnType<typeof invoice>[]) => {
  const opened = list.map((one) => ({ invoice: one }));
  const found = rateClashes(opened);
  return opened.map((one) => (found.get(one) ?? []).map(({ level, text }) => `${level} ${text}`));
};
const yeast = (rate: number, options?: Options, code?: string) => invoice([{ name: 'Kuru maya', rate, ...(code ? { code } : {}) }], options);

test('aynı satıcının aynı ürünü iki oranla', () => {
  assert.deepEqual(clashes(yeast(10), yeast(20, { date: '2026-04-02' })), [['uyarı Aynı ürün 02.04.2026 tarihli faturada %20, burada %10.'], ['uyarı Aynı ürün 12.03.2026 tarihli faturada %10, burada %20.']]);
  assert.equal(clashes(invoice([{ name: 'Maya', rate: 10, code: 'M1' }]), invoice([{ name: 'Yaş maya', rate: 20, code: 'M1' }]))[1]!.length, 1);
  assert.equal(clashes(invoice([{ name: 'KURU  MAYA.', rate: 10 }]), yeast(20))[1]!.length, 1);
  assert.deepEqual(clashes(invoice([{ name: 'Kuru maya', rate: 10 }, { name: 'Kuru maya', rate: 20 }])), [['uyarı Aynı ürün bu faturada 1. satırda %10, 2. satırda %20.']]);
});

test('farklı satıcı, farklı kod, aynı oran, oran değişikliği ve iade karışmaz', () => {
  for (const pair of [
    [yeast(10), yeast(20, { seller: '9876543210' })],
    [yeast(10, {}, 'A'), yeast(20, {}, 'B')],
    [yeast(10), yeast(10)],
    [yeast(8, { date: '2023-07-09' }), yeast(10, { date: '2023-07-10' })],
    [yeast(8, { date: '2022-05-01' }), yeast(18, { date: '2022-06-01' })],
    [yeast(10, { date: '2024-11-14' }), yeast(20, { date: '2024-11-15' })],
    [yeast(10), yeast(20, { type: 'IADE' })],
    [yeast(0), yeast(20)],
  ]) assert.deepEqual(clashes(...pair), [[], []]);
});

test('hazır örnekler yalnızca beklenen uyarıları verir', () => {
  const folder = new URL('../ornek/', import.meta.url);
  const expected: Record<string, number> = { 'kdv.xml': 1, 'urun.xml': 2 };
  const read = (name: string) => inspect(parse(readFileSync(new URL(name, folder), 'utf8')));
  for (const name of readdirSync(folder).filter((file) => file.endsWith('.xml'))) assert.equal(read(name).findings.filter(({ text }) => text.includes('genelde')).length, expected[name] ?? 0, name);
  const two = [read('iki-1.xml'), read('iki-2.xml')];
  for (const one of two) assert.deepEqual(one.findings.filter(({ level }) => level === 'hata'), []);
  assert.deepEqual(clashes(...two).map((list) => list.length), [1, 1]);
  assert.deepEqual(read('urun.xml').findings.filter(({ level }) => level === 'hata'), []);
});
