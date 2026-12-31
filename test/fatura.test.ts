import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inspect, validIban, validTckn, validVkn } from '../src/fatura.ts';
import { parse } from '../src/xml.ts';
import { amountInWords } from '../src/yazi.ts';

const read = (name: string) => readFileSync(new URL(`../ornek/${name}`, import.meta.url), 'utf8');
const SOUND = read('fatura.xml').replace(/<ds:Signature[\s\S]*<\/ds:Signature>/, '');
const NOW = new Date('2026-12-31');
const look = (xml: string) => inspect(parse(xml), NOW).findings.map(({ level, place, text }) => `${level} ${place}: ${text}`);
function after(...changes: [string | RegExp, string][]): string[] {
  let xml = SOUND;
  for (const [from, to] of changes) {
    const next = xml.replace(from, to);
    assert.notEqual(next, xml, `${from} belgede yok`);
    xml = next;
  }
  return look(xml);
}

test('kimlik numaraları', () => {
  // İlk üçü herkesin bildiği kurum numaraları, 10000000146 örneklerde kullanılan TCKN.
  for (const id of ['0730018000', '8760047464', '6220529513', '1234567890']) assert.ok(validVkn(id), id);
  for (const id of ['0730018001', '8760074464', '123456789', '12345678901', '']) assert.ok(!validVkn(id), id);
  assert.ok(validTckn('10000000146'));
  for (const id of ['10000000147', '10000000156', '01000000146', '1000000014', '11111111111']) assert.ok(!validTckn(id), id);
  assert.ok(validIban('TR33 0006 1005 1978 6457 8413 26'));
  assert.ok(validIban('GB82WEST12345698765432'));
  for (const iban of ['TR330006100519784657841326', 'TR3300061005197864578413', 'TR33', '']) assert.ok(!validIban(iban), iban);
});

test('sağlam faturada bulgu yok', () => {
  const invoice = inspect(parse(SOUND), NOW);
  assert.deepEqual(invoice.findings, []);
  assert.equal(invoice.payable, 8569.64);
  assert.equal(invoice.lines, 3);
  assert.deepEqual(invoice.supplier, { name: 'ÖRNEK DEĞİRMEN GIDA SAN. VE TİC. LTD. ŞTİ.', id: '1234567890', scheme: 'VKN' });
  assert.equal(invoice.customer.name, 'Deneme Alıcı');
});

test('hatalı örnekteki her hata bir kez söylenir', () => {
  assert.deepEqual(look(read('hatali.xml')), [
    'hata Alıcı: TCKN 10000000147 geçerli değil, son hanesi tutmuyor',
    'hata IBAN: TR330006100519784657841326 geçerli değil, ödeme yapmadan önce satıcıya sorun',
    'hata 1. satır: tutar 8.700,00 yazılmış, hesaba göre 7.250,00',
    'hata 2. satır, KDV %18: vergi 182,40 yazılmış, hesaba göre 164,16',
    'hata KDV %18: vergi 182,40 yazılmış, hesaba göre 164,16',
    "uyarı KDV %18: 10 Temmuz 2023'ten beri KDV oranları %1, %10 ve %20",
  ]);
});

test('toplamlar', () => {
  assert.deepEqual(after(['8569.64</cbc:PayableAmount>', '8659.64</cbc:PayableAmount>']), [
    'hata Toplamlar: ödenecek tutar 8.659,64 yazılmış, hesaba göre 8.569,64',
    'uyarı Yazıyla tutar: notta 8.569,64 yazıyor, ödenecek tutar 8.659,64',
  ]);
  assert.deepEqual(after(['8569.64</cbc:TaxInclusiveAmount>', '8600.00</cbc:TaxInclusiveAmount>']), [
    'hata Toplamlar: vergiler dahil tutar 8.600,00 yazılmış, hesaba göre 8.569,64',
    'hata Toplamlar: ödenecek tutar 8.569,64 yazılmış, hesaba göre 8.600,00',
  ]);
  assert.deepEqual(after(['<cbc:LineCountNumeric>3', '<cbc:LineCountNumeric>4']), ['uyarı Satırlar: 4 satır yazılmış, 3 satır var']);
});

test('kuruş yuvarlaması hata sayılmaz', () => {
  assert.deepEqual(after(['48.64</cbc:TaxAmount>', '48.65</cbc:TaxAmount>']), []);
});

test('fatura numarası, ETTN ve tarih', () => {
  assert.deepEqual(after(['<cbc:ID>ORN2026000000001', '<cbc:ID>ORN2025000000001']), ['hata Fatura no: numaradaki yıl 2025, fatura tarihi 2026-12-28']);
  assert.deepEqual(after(['<cbc:UUID>5b0c7d1e-', '<cbc:UUID>5b0c7d1']), ['hata ETTN: 5b0c7d13a4f-4c62-9d18-2f6a7e90b341 geçerli bir ETTN değil']);
  assert.deepEqual(after(['<cbc:IssueDate>2026-12-28</cbc:IssueDate>\n  <cbc:IssueTime>', '<cbc:IssueDate>2027-03-01</cbc:IssueDate>\n  <cbc:IssueTime>'], ['ORN2026000000001</cbc:ID>', 'ORN2027000000001</cbc:ID>']), ['uyarı Tarih: 2027-03-01 ileri bir tarih']);
});

test('tevkifat ödenecek tutardan düşer', () => {
  const held = '<cac:WithholdingTaxTotal><cbc:TaxAmount currencyID="TRY">1.00</cbc:TaxAmount></cac:WithholdingTaxTotal>\n  <cac:LegalMonetaryTotal>';
  const base: [string, string][] = [['<cac:LegalMonetaryTotal>', held], ['SATIS</cbc:InvoiceTypeCode>', 'TEVKIFAT</cbc:InvoiceTypeCode>'], ['ALTMIŞDOKUZ', 'ALTMIŞSEKİZ']];
  assert.deepEqual(after(...base, ['8569.64</cbc:PayableAmount>', '8568.64</cbc:PayableAmount>']), []);
  assert.deepEqual(after(['SATIS</cbc:InvoiceTypeCode>', 'TEVKIFAT</cbc:InvoiceTypeCode>']), ['uyarı Tevkifat: fatura tipi TEVKIFAT ama tevkifat tutarı yok']);
});

test('döviz faturasında karışık para birimi ve kur', () => {
  const found = after(['TRY</cbc:DocumentCurrencyCode>', 'USD</cbc:DocumentCurrencyCode>']);
  assert.ok(found.includes('hata Para birimi: fatura USD, içinde TRY tutar da var'));
  assert.ok(found.includes('uyarı Para birimi: USD fatura, kur yazılmamış'));
});

test('e-belge olmayan XML', () => {
  assert.deepEqual(look('<rss/>'), ['hata Belge: <rss> bilinen bir e-belge değil']);
});

test('yazıyla tutar', () => {
  assert.equal(amountInWords('Yalnız SEKİZBİNBEŞYÜZALTMIŞDOKUZ TL ALTMIŞDÖRT Kr.'), 8569.64);
  assert.equal(amountInWords('Yalnız: Bin iki yüz Türk Lirası'), 1200);
  assert.equal(amountInWords('Yalnız ONMİLYONÜÇ TL'), 10000003);
  assert.equal(amountInWords('Yalnız perakende satış içindir'), undefined);
  assert.equal(amountInWords('30 gün içinde ödenmelidir'), undefined);
});
