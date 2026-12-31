import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Canonical, canonical } from '../src/kanonik.ts';
import { parse } from '../src/xml.ts';
import { select, toBoolean } from '../src/xpath.ts';

const c14n = (xml: string, options?: Canonical) => canonical(parse(xml), options);

test('öznitelikler ad alanına göre sıralanır, yinelenen bildirim atılır', () => {
  assert.equal(
    c14n('<a:k xmlns:b="urn:b" xmlns:a="urn:a" b:x="1" a:y="2" z="3" c="4"><a:k xmlns:a="urn:a"/></a:k>'),
    '<a:k xmlns:a="urn:a" xmlns:b="urn:b" c="4" z="3" a:y="2" b:x="1"><a:k></a:k></a:k>',
  );
});

test('kaçışlar ve satır sonları', () => {
  assert.equal(c14n('<k a="&#9;&#10;&#13;&quot;&lt;&amp;\'">&#13;&gt;&amp;<![CDATA[<x>]]>\r\n</k>'), '<k a="&#x9;&#xA;&#xD;&quot;&lt;&amp;\'">&#xD;&gt;&amp;&lt;x&gt;\n</k>');
});

test('yorum istenirse kalır, belge dışındakiler satır sonuyla ayrılır', () => {
  const xml = '<!--ön--><?iş  ne ?><k><!--iç--></k><!--son-->';
  assert.equal(c14n(xml), '<?iş ne ?>\n<k></k>');
  assert.equal(c14n(xml, { comments: true }), '<!--ön-->\n<?iş ne ?>\n<k><!--iç--></k>\n<!--son-->');
});

test('dışlayan biçim yalnızca kullanılan ön eki yazar', () => {
  const xml = '<k xmlns="urn:k" xmlns:a="urn:a" xmlns:b="urn:b"><a:i/></k>';
  assert.equal(c14n(xml, { exclusive: true }), '<k xmlns="urn:k"><a:i xmlns:a="urn:a"></a:i></k>');
  assert.equal(c14n(xml, { exclusive: true, prefixes: new Set(['b']) }), '<k xmlns="urn:k" xmlns:b="urn:b"><a:i xmlns:a="urn:a"></a:i></k>');
});

test('parçaya üst öğelerin ad alanı ve xml: öznitelikleri geçer', () => {
  const root = parse('<k xmlns:a="urn:a" xml:lang="tr" a:x="1"><i><a:j/></i></k>');
  const [node] = select('//*[local-name() = "j"]', root) as ReturnType<typeof parse>[];
  assert.equal(canonical(node!), '<a:j xmlns:a="urn:a" xml:lang="tr"></a:j>');
  assert.equal(canonical(node!, { exclusive: true }), '<a:j xmlns:a="urn:a"></a:j>');
});

test('belirtimdeki 3.7 örneği: süzülmüş düğüm kümesi', () => {
  const root = parse(`<doc xmlns="http://www.ietf.org" xmlns:w3c="http://www.w3.org">
   <e1>
      <e2 xmlns="" xml:space="preserve">
         <e3 id="E3"/>
      </e2>
   </e1>
</doc>`);
  const rule = 'self::ietf:e1 or (parent::ietf:e1 and not(self::text() or self::e2)) or count(//e3 | ancestor-or-self::node()) = count(ancestor-or-self::node())';
  const visible = (node: typeof root) => toBoolean(select(rule, node, { ietf: 'http://www.ietf.org' }));
  assert.equal(canonical(root, { visible }), '<e1 xmlns="http://www.ietf.org" xmlns:w3c="http://www.w3.org"><e3 xmlns="" id="E3" xml:space="preserve"></e3></e1>');
});
