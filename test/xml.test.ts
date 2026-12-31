import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse, XmlError } from '../src/xml.ts';

const fails = (source: string, message: RegExp) => assert.throws(() => parse(source), (error) => error instanceof XmlError && message.test(error.message));

test('ad alanları kapsama göre çözülür', () => {
  const root = parse('<a xmlns="x" xmlns:p="y"><p:b c="1" p:d="2"/><e xmlns=""/></a>');
  const [a] = root.children;
  const [b, e] = a?.children ?? [];
  assert.deepEqual([a?.uri, b?.uri, b?.local, e?.uri], ['x', 'y', 'b', '']);
  assert.equal(b?.attribute('c'), '1');
  assert.equal(b?.attribute('d', 'y'), '2');
});

test('varlıklar, CDATA ve satır sonları', () => {
  const root = parse('<!DOCTYPE a [<!ENTITY ad "Çınar &amp; Oğlu">]><a>&ad;&#x20BA;&lt;<![CDATA[<b>&amp;]]>\r\n</a>');
  assert.equal(root.text, 'Çınar & Oğlu₺<<b>&amp;\n');
});

test('bildirilen kodlama okunur', () => {
  const bytes = Buffer.concat([Buffer.from('<?xml version="1.0" encoding="iso-8859-9"?><a>'), Buffer.from([0xde, 0xfd, 0xf0]), Buffer.from('</a>')]);
  assert.equal(parse(bytes).text, 'Şığ');
  assert.equal(parse(Buffer.from('\uFEFF<a>ğ</a>', 'utf16le')).text, 'ğ');
});

test('bozuk belge yeriyle bildirilir', () => {
  fails('<a>\n  <b></a>', /2\. satır/);
  fails('<a b="1" b="2"/>', /./);
  fails('<a><p:b/></a>', /./);
  fails('<a>&yok;</a>', /yok/);
  fails('<a/><b/>', /./);
  fails('', /./);
});

test('iç içe varlıklarla belleği doldurmaz', () => {
  const lines = ['<!ENTITY a0 "aaaaaaaaaa">'];
  for (let at = 1; at < 12; at++) lines.push(`<!ENTITY a${at} "${`&a${at - 1};`.repeat(10)}">`);
  fails(`<!DOCTYPE a [${lines.join('')}]><a>&a11;</a>`, /./);
  fails('<!DOCTYPE a [<!ENTITY a "&b;"><!ENTITY b "&a;">]><a>&a;</a>', /./);
});

test('dış varlık okunmaz', () => {
  fails('<!DOCTYPE a [<!ENTITY dis SYSTEM "file:///etc/passwd">]><a>&dis;</a>', /./);
});
