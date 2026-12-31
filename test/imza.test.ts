import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { open, render, signedByOther, verdict } from '../src/belge.ts';
import { attachments } from '../src/fatura.ts';
import { SAMPLE } from '../ornek/kok.ts';
import { Trust, authority } from '../src/guven.ts';
import { signatures } from '../src/imza.ts';
import { parse } from '../src/xml.ts';

const crl = async () => new Uint8Array(readFileSync(new URL('../ornek/ornek.crl', import.meta.url)));
const trust = new Trust({ list: crl, extra: [authority('ornek.crl', true, SAMPLE)] });
const SOUND = readFileSync(new URL('../ornek/fatura.xml', import.meta.url), 'utf8');

async function problems(change: (xml: string) => string): Promise<string> {
  const xml = change(SOUND);
  assert.notEqual(xml, SOUND, 'belge değişmedi, sınama bir şey sınamıyor');
  const [signature] = await signatures(parse(xml), trust);
  assert.ok(signature);
  assert.equal(signature.valid, signature.problems.length === 0);
  return signature.problems.join('; ');
}

test('sağlam imza', async () => {
  const [signature, ...rest] = await signatures(parse(SOUND), trust);
  assert.equal(rest.length, 0);
  assert.deepEqual(signature?.problems, []);
  assert.equal(signature?.valid, true);
  assert.equal(signature?.trusted, true);
  assert.equal(signature?.certificate?.subject.number, '1234567890');
  assert.match(signature?.certificate?.subject.name ?? '', /^ÖRNEK DEĞİRMEN/);
  assert.ok(signature?.time instanceof Date);
});

test('tek hanesi değişen belge', async () => {
  assert.match(await problems((xml) => xml.replace('8569.64</cbc:PayableAmount>', '8569.65</cbc:PayableAmount>')), /belge imzalandıktan sonra değişmiş/);
  assert.match(await problems((xml) => xml.replace('TR330006100519786457841326', 'TR320010009999901234567890')), /belge imzalandıktan sonra değişmiş/);
});

test('anlamı değiştirmeyen yazım farkı imzayı bozmaz', async () => {
  assert.equal(await problems((xml) => xml.replaceAll('\n', '\r\n')), '');
  assert.equal(await problems((xml) => xml.replace('schemeID="VKN"', "schemeID  =  'VKN'")), '');
  assert.equal(await problems((xml) => xml.replace('<cbc:UUID>', '<!-- not --><cbc:UUID>')), '');
});

test('özet yeniden hesaplanırsa imza değeri tutmaz', async () => {
  const changed = await problems((xml) => xml.replace(/(<ds:DigestValue>)./, (_, tag: string) => `${tag}A`));
  assert.match(changed, /imza değeri sertifikadaki anahtarla tutmuyor/);
});

test('imza zamanı değiştirilemez', async () => {
  assert.match(await problems((xml) => xml.replace(/(SigningTime>)20\d\d/, '$12019')), /parçası imzalandıktan sonra değişmiş/);
});

test('imzanın içine fatura öğesi konamaz', async () => {
  const planted = '<ds:Object><cbc:Note xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">Yeni IBAN</cbc:Note></ds:Object></ds:Signature>';
  assert.match(await problems((xml) => xml.replace('</ds:Signature>', planted)), /imzanın içine sonradan konmuş öğe var: <cbc:Note>/);
});

test('imzanın içine konan şablon kullanılmaz', () => {
  const planted = SOUND.replace('</ds:Signature>', '<ds:Object><EmbeddedDocumentBinaryObject filename="a.xslt">PGEvPg==</EmbeddedDocumentBinaryObject></ds:Object></ds:Signature>');
  assert.equal(attachments(parse(planted)).length, 1);
  assert.equal(attachments(parse(planted))[0]?.name, 'ORN2026000000001.xslt');
});

test('aynı kimlikten iki tane varsa hangisinin imzalandığı seçilmez', async () => {
  const id = /<xades:SignedProperties[^>]* Id="([^"]+)"/.exec(SOUND)?.[1];
  assert.ok(id);
  assert.match(await problems((xml) => xml.replace('<cbc:UBLVersionID>', `<cbc:UBLVersionID Id="${id}">`)), /kimliği belgede 2 kez geçiyor/);
});

test('XPath dönüşümüyle dışarıda bırakılan öğe söylenir', async () => {
  const filter = '<ds:Transform Algorithm="http://www.w3.org/TR/1999/REC-xpath-19991116"><ds:XPath>not(ancestor-or-self::*[local-name() = "PayableAmount"])</ds:XPath></ds:Transform>';
  assert.match(await problems((xml) => xml.replace('<ds:Transforms>', `<ds:Transforms>${filter}`)), /belge imzalandıktan sonra değişmiş/);
});

test('bilinmeyen sağlayıcı belgeyi geçerli yapmaz, iptal edilmiş sertifika geçersiz yapar', async () => {
  const file = (name: string) => new Uint8Array(readFileSync(new URL(`../ornek/${name}.xml`, import.meta.url)));
  const [stranger] = await Array.fromAsync(open('a.xml', file('fatura')));
  assert.ok(stranger && !('error' in stranger));
  assert.equal(verdict(stranger), 'belirsiz');
  const [gone] = await Array.fromAsync(open('a.xml', file('iptal'), trust));
  assert.ok(gone && !('error' in gone));
  assert.equal(verdict(gone), 'geçersiz');
  assert.match(gone.signatures[0]?.problems.join() ?? '', /^sertifika imzadan önce .* günü iptal edilmiş, anahtarı çalınmış$/);
});

test('imzasız belge, başkasının imzası, zarf', async () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const unsigned = SOUND.replace(/<ds:Signature[\s\S]*<\/ds:Signature>/, '');
  const [plain] = await Array.fromAsync(open('a.xml', bytes(unsigned)));
  assert.ok(plain && !('error' in plain));
  assert.equal(verdict(plain), 'imzasız');

  const bare = SOUND.replace(/<\?xml[^>]*\?>/, '');
  const envelope = `<sh:StandardBusinessDocument xmlns:sh="urn:sh" xmlns="urn:baska" xmlns:z="urn:z"><sh:Header/><Elements><ElementList>${bare}</ElementList></Elements></sh:StandardBusinessDocument>`;
  const [inside] = await Array.fromAsync(open('zarf.xml', bytes(envelope), trust));
  assert.ok(inside && !('error' in inside));
  assert.equal(verdict(inside), 'geçerli');
  assert.equal(signedByOther(inside), undefined);
  inside.invoice.supplier.id = '1111111114';
  assert.match(signedByOther(inside) ?? '', /^imza satıcının değil, ÖRNEK DEĞİRMEN .* \(1234567890\) adına$/);
});

test('görünüm belgenin kendi şablonundan, bozuksa bizimkinden', () => {
  const page = render(parse(SOUND));
  assert.equal(page.own, true);
  assert.match(page.html, /8\.569,64 TL/);
  const broken = render(parse(SOUND.replace(/(<cbc:EmbeddedDocumentBinaryObject[^>]*>)[^<]*/, '$1PGEv')));
  assert.equal(broken.own, false);
  assert.ok(broken.problem);
  assert.match(broken.html, /8\.569,64 TL/);
});
