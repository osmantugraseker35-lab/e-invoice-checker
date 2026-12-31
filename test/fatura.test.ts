import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inert, render } from '../src/belge.ts';
import { attachments, inspect, validIban, validTckn, validVkn } from '../src/fatura.ts';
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
    'hata 2. satır, KDV: yazılı oran %18, tutarın karşılığı %20. Beklenen 164,16, yazılan 182,40, fark 18,24 fazla',
    'hata KDV: yazılı oran %18, tutarın karşılığı %20. Beklenen 164,16, yazılan 182,40, fark 18,24 fazla',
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

test('KDV ve diğer vergilerde görünen, uygulanan oran ve para farkı', () => {
  for (const [code,name] of [['0015','KDV'],['0071','ÖTV'],['4080','ÖİV'],['9999','Diğer']]) {
    const result = look(`<Invoice><TaxTotal><TaxAmount>210</TaxAmount><TaxSubtotal>
      <TaxableAmount>1000</TaxableAmount><TaxAmount>210</TaxAmount><Percent>20</Percent>
      <TaxCategory><TaxScheme><TaxTypeCode>${code}</TaxTypeCode><Name>${name}</Name></TaxScheme></TaxCategory>
      </TaxSubtotal></TaxTotal></Invoice>`);
    assert.ok(result.includes(`hata ${name}: yazılı oran %20, tutarın karşılığı %21. Beklenen 200,00, yazılan 210,00, fark 10,00 fazla`));
  }
});

test('satır tevkifatı, kategori oranı ve eksik kesinti', () => {
  const result = look(`<Invoice><InvoiceLine><WithholdingTaxTotal><TaxAmount>90</TaxAmount>
    <TaxSubtotal><TaxableAmount>200</TaxableAmount><TaxAmount>90</TaxAmount><TaxCategory><Percent>50</Percent></TaxCategory></TaxSubtotal>
    </WithholdingTaxTotal></InvoiceLine></Invoice>`);
  assert.ok(result.some(x => x.includes('1. satır, Tevkifat: yazılı oran %50, tutarın karşılığı %45') && x.endsWith('10,00 eksik')));
});

test('ek ücret ve iskonto, belge ve satır düzeyinde tutarlar', () => {
  for (const charge of ['false','true','1']) {
    const item = `<AllowanceCharge><ChargeIndicator>${charge}</ChargeIndicator><MultiplierFactorNumeric>0.025</MultiplierFactorNumeric>
      <BaseAmount>2000</BaseAmount><Amount>60</Amount></AllowanceCharge>`;
    const results = look(`<Invoice>${item}<InvoiceLine>${item}</InvoiceLine></Invoice>`);
    assert.equal(results.filter(x=>x.includes((charge === 'false' ? 'iskonto' : 'ek ücret') + ': yazılı oran %2,5, tutarın karşılığı %3')).length,2);
  }
});

test('matrah eksik veya sıfır, birim başına vergi, farklı matrah', () => {
  const check = (content:string) => look(`<Invoice><InvoiceLine><LineExtensionAmount>100</LineExtensionAmount>
    <TaxTotal><TaxSubtotal>${content}</TaxSubtotal></TaxTotal></InvoiceLine></Invoice>`).join(' ');
  assert.match(check('<TaxAmount>21</TaxAmount><Percent>20</Percent>'), /matrah yok.*%21/);
  assert.match(check('<TaxableAmount>0</TaxableAmount><TaxAmount>3</TaxAmount><Percent>20</Percent>'), /sıfır matrahta/);
  assert.match(check('<BaseUnitMeasure>3</BaseUnitMeasure><PerUnitAmount>2</PerUnitAmount><TaxAmount>7</TaxAmount>'), /hesaba göre 6,00/);
  assert.match(check('<TaxableAmount>105</TaxableAmount><TaxAmount>21</TaxAmount><Percent>20</Percent>'), /Net tutara göre oran %21/);
});

test('satır tevkifatı belge toplamına yansıtılmalı', () => {
  const rows = look('<Invoice><InvoiceLine><WithholdingTaxTotal><TaxAmount>27</TaxAmount></WithholdingTaxTotal></InvoiceLine></Invoice>');
  assert.ok(rows.includes('hata Tevkifat: belge toplamında 0,00, satırların toplamı 27,00'));
});

test('satır ve belge iskontosu, ek ücreti birlikte', () => {
  for (const [charge, field] of [['false', 'AllowanceTotalAmount'], ['true', 'ChargeTotalAmount']]) {
    const entry = (amount: number) => `<AllowanceCharge><ChargeIndicator>${charge}</ChargeIndicator><Amount>${amount}</Amount></AllowanceCharge>`;
    const found = (total: number) => look(`<Invoice>${entry(5)}<LegalMonetaryTotal><${field}>${total}</${field}></LegalMonetaryTotal><InvoiceLine>${entry(10)}</InvoiceLine></Invoice>`).filter((text) => /(iskonto|ek ücret) toplamı/.test(text));
    assert.deepEqual(found(15), []);
    assert.deepEqual(found(5), []);
    assert.equal(found(12).length, 1);
  }
});

test('bozuk base64 ek faturayı durdurmaz', () => {
  const root = parse(SOUND.replace(/(<cbc:EmbeddedDocumentBinaryObject[^>]*>)[^<]*/, '$1A'));
  assert.deepEqual(attachments(root), []);
  assert.match(render(root).html, /8\.569,64 TL/);
  assert.ok(inspect(root, NOW).findings.some(({ place, text }) => place === 'Ekler' && /ORN2026000000001\.xslt bozuk/.test(text)));
});

test('rakamla yazılan kuruş', () => {
  for (const note of ['Yalnız Yüz TL 50 Kr.', 'Yalnız #YüzTL,50Kr#', 'Yalnız Yüz TL Elli Kr.']) assert.equal(amountInWords(note), 100.5, note);
  assert.equal(amountInWords('Yalnız Yüz TL 5 Kuruş'), 100.05);
  assert.equal(amountInWords('Yalnız Yüz TL. 30 gün vadeli'), 100);
});

test('saklanan görünümde betik çalışmaz, dışarı istek çıkmaz', () => {
  const html = inert('<!DOCTYPE html><html><head><meta http-equiv="refresh" content="0;url=https://kotu.example"><link rel="dns-prefetch" href="//kotu.example"></head><body><script>fetch(1)</script></body></html>');
  assert.match(html, /^<!DOCTYPE html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';/);
  assert.doesNotMatch(html.slice(html.indexOf('form-action')), / http-equiv|<link/i);
  assert.doesNotMatch(html, /script-src/);
});
