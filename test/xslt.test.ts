import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Stylesheet, transform, XsltError } from '../src/xslt.ts';

const sheet = (body: string, version = '1.0') => `<xsl:stylesheet version="${version}" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:output omit-xml-declaration="yes"/>${body}</xsl:stylesheet>`;
const run = (body: string, xml = '<k/>', version?: string) => transform(sheet(body, version), xml).text;
const show = (select: string, xml?: string, rest = '') => run(`${rest}<xsl:template match="/"><xsl:value-of select="${select}"/></xsl:template>`, xml);

const EURO = '<xsl:decimal-format name="tr" decimal-separator="," grouping-separator="."/>';
const LIST = '<l><i a="2">b</i><i a="10">a</i><i a="1">ç</i><i>c</i></l>';

test('Türkçe sayı biçimi', () => {
  assert.equal(show(`format-number(1234567.5, '###.##0,00', 'tr')`, undefined, EURO), '1.234.567,50');
  assert.equal(show(`format-number(-0.004, '###.##0,00', 'tr')`, undefined, EURO), '-0,00');
  assert.equal(show(`format-number('', '###.##0,00', 'tr')`, undefined, EURO), 'NaN');
});

test('yarım kuruş ikili gösterime takılmadan yukarı yuvarlanır', () => {
  for (const [value, wanted] of [['1.005', '1.01'], ['2.675', '2.68'], ['1.115', '1.12'], ['0.125', '0.13'], ['99999.995', '100000.00']]) {
    assert.equal(show(`format-number(${value}, '0.00')`), wanted);
  }
});

test('büyük tutar üslü yazılmaz', () => {
  assert.equal(show('1234567890.5 * 1'), '1234567890.5');
});

test('sıralama metin, sayı ve dile göre', () => {
  const sorted = (rest: string) => run(`<xsl:template match="/"><xsl:for-each select="//i"><xsl:sort ${rest}/><xsl:value-of select="."/></xsl:for-each></xsl:template>`, LIST);
  assert.equal(sorted('select="."'), 'abcç');
  assert.equal(sorted('select="." lang="tr" order="descending"'), 'çcba');
  assert.equal(sorted('select="@a" data-type="number"'), 'cçba');
});

test('öncelik, kip ve yerleşik kurallar', () => {
  assert.equal(
    run('<xsl:template match="i">1</xsl:template><xsl:template match="i[@a]">2</xsl:template><xsl:template match="i" mode="m">3</xsl:template><xsl:template match="/"><xsl:apply-templates/><xsl:apply-templates select="//i" mode="m"/></xsl:template>', LIST),
    '22213333',
  );
  assert.equal(run(''), '');
});

test('öznitelik kümesi, değer kalıbı ve ad alanı', () => {
  assert.equal(
    run('<xsl:attribute-set name="s"><xsl:attribute name="x">1</xsl:attribute></xsl:attribute-set><xsl:template match="/"><a xsl:use-attribute-sets="s" y="{1+1}{{}}"><xsl:element name="p:b" namespace="urn:p"/></a></xsl:template>'),
    '<a x="1" y="2{}"><p:b xmlns:p="urn:p"/></a>',
  );
});

test('anahtarla gruplama', () => {
  const xml = '<s><i o="20" t="1"/><i o="10" t="2"/><i o="20" t="3"/></s>';
  assert.equal(
    run(`<xsl:key name="o" match="i" use="@o"/><xsl:template match="/"><xsl:for-each select="//i[generate-id() = generate-id(key('o', @o)[1])]"><xsl:value-of select="concat(@o, '=', sum(key('o', @o)/@t), ' ')"/></xsl:for-each></xsl:template>`, xml),
    '20=4 10=2 ',
  );
});

test('sürümü 2.0 yazan şablon çalışır, yalnızca kullanılan 2.0 ifadesi hatadır', () => {
  const body = (test: string) => `<xsl:template match="/"><xsl:if test="${test}"><xsl:value-of select="for $a in 1 to 3 return $a"/></xsl:if>tamam</xsl:template>`;
  assert.equal(run(body('false()'), undefined, '2.0'), 'tamam');
  assert.throws(() => run(body('true()'), undefined, '2.0'));
  assert.throws(() => run(body('false()')));
});

test('derin özyineleme yığını taşırmaz, sonsuz iç içe çağrı anlaşılır hata verir', () => {
  const loop = '<xsl:template name="t"><xsl:param name="n"/><xsl:if test="$n > 0"><xsl:call-template name="t"><xsl:with-param name="n" select="$n - 1"/></xsl:call-template></xsl:if></xsl:template>';
  assert.equal(run(`${loop}<xsl:template match="/"><xsl:call-template name="t"><xsl:with-param name="n" select="200000"/></xsl:call-template>bitti</xsl:template>`), 'bitti');
  assert.throws(() => run('<xsl:template match="/"><a><xsl:apply-templates select="/"/></a></xsl:template>'), XsltError);
});

test('küresel değişken kendine bağlanamaz', () => {
  assert.throws(() => show('$a', undefined, '<xsl:variable name="a" select="$b"/><xsl:variable name="b" select="$a"/>'), /kendine bağlı/);
});

test('içe alma sırası ve verilen dosya dışında okuma yapılmaması', () => {
  const files: Record<string, string> = { 'ortak/a.xsl': sheet('<xsl:include href="b.xsl"/><xsl:template match="k">a</xsl:template>'), 'ortak/b.xsl': sheet('<xsl:template match="/">[<xsl:apply-templates/>]</xsl:template>') };
  const main = sheet('<xsl:import href="ortak/a.xsl"/><xsl:template match="k">1<xsl:apply-imports/></xsl:template>');
  assert.equal(new Stylesheet(main, { load: (address) => files[address] }).transform('<k/>').text, '[1a]');
  assert.throws(() => new Stylesheet(main), /okunamadı/);
  assert.equal(show(`count(document('gizli.xml'))`), '0');
});

test('HTML çıktısı', () => {
  const html = run('<xsl:template match="/"><html><head/><body class="a&amp;&lt;b"><br/><input checked="checked"/><script>if (a &lt; b) x("&amp;")</script><p>&lt;&#160;</p><xsl:value-of select="\'&lt;i>\'" disable-output-escaping="yes"/></body></html></xsl:template>');
  assert.equal(html, '<html><head><meta charset="UTF-8"></head><body class="a&amp;<b"><br><input checked><script>if (a < b) x("&")</script><p>&lt;&nbsp;</p><i></body></html>');
});

test('xsl:message ve terminate', () => {
  assert.deepEqual(transform(sheet('<xsl:template match="/"><xsl:message>not</xsl:message></xsl:template>'), '<k/>').messages, ['not']);
  assert.throws(() => run('<xsl:template match="/"><xsl:message terminate="yes">dur</xsl:message></xsl:template>'), /dur/);
});

test('bitmeyen şablon durdurulur', () => {
  assert.throws(() => run('<xsl:template match="/" name="a"><xsl:call-template name="a"/></xsl:template>'), /şablon bitmiyor/);
  assert.throws(() => run('<xsl:template match="/" name="a"><xsl:call-template name="a"/><b/></xsl:template>'), /çok derin çağırıyor/);
  assert.throws(() => run('<xsl:template match="/"><xsl:apply-templates select="//*"/></xsl:template><xsl:template match="*"><xsl:apply-templates select="//*"/><xsl:apply-templates select="//*"/></xsl:template>'), /çok derin çağırıyor|şablon bitmiyor/);
});
