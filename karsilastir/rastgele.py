# /// script
# dependencies = ["lxml"]
# ///
"""Rastgele belge, XPath ifadesi ve şablon üretir, suret'in sonucunu libxml2 ve libxslt'ninkiyle karşılaştırır.

rastgele.py [adet] [ilk tohum]
rastgele.py göster <tohum>
"""

import json
import math
import random
import re
import subprocess
import sys
from pathlib import Path
from xml.sax.saxutils import escape, quoteattr

from lxml import etree

NS = {"p": "urn:p"}
# Üslü sayı yok: XPath 1.0'da `1e3` sayı değildir, libxml2 yine de okur.
WORDS = ["1", "2", "3.5", "-7", "10", "abc", "Ğüş", "a b", " x  y ", "", "0.1", "0.2", "B", "z", "1,5", "\U0001f600k"]


class Maker:
    def __init__(self, seed, sheet=True):
        self.dice = random.Random(seed)
        self.sheet_ = sheet
        self.pick = self.dice.choice
        self.count = 0
        self.matching = False
        # libxml2 işlem yönergesi olan belgede öznitelikleri yanlış sıraya koyuyor, ikisi bir arada üretilmez.
        self.targets = self.dice.random() < 0.2

    def fresh(self):
        self.count += 1
        return f"v{self.count}"

    def element(self, depth):
        name = self.pick(["a", "a", "b", "b", "c", "p:d"])
        attributes = [f" {key}={quoteattr(self.pick(WORDS))}" for key in ["x", "y", "p:z"] if not self.targets and self.dice.random() < 0.3]
        inner = ""
        for _ in range(self.dice.randrange(5 if depth else 1)):
            kind = self.dice.random()
            if self.sheet_ and ">" in inner:
                # libxslt öğeden sonra gelen metni belgede yanlış yere koyuyor.
                kind *= 0.6
            if kind < 0.6:
                inner += self.element(depth - 1)
            elif kind < 0.9:
                inner += escape(self.pick(WORDS))
            elif kind < 0.95 or not self.targets:
                inner += f"<!--{self.pick(['not', '1'])}-->"
            else:
                inner += f"<?{self.pick(['t', 'u'])} v?>"
        if self.dice.random() < 0.4 and not (self.sheet_ and ">" in inner):
            inner += escape(self.pick(WORDS))
        return f"<{name}{''.join(attributes)}>{inner}</{name}>"

    def document(self):
        return f'<k xmlns:p="urn:p">{"".join(self.element(3) for _ in range(self.dice.randrange(1, 5)))}</k>'

    # XPath

    def test(self):
        return self.pick(["a", "b", "c", "p:d", "*", "p:*", "node()", "text()", "comment()", "processing-instruction()", "k", "processing-instruction('t')"])

    def step(self, depth):
        kind = self.dice.random()
        if kind < 0.05:
            out = "."
            return out
        if kind < 0.12:
            return ".."
        if kind < 0.3:
            out = "@" + self.pick(["x", "y", "p:z", "*", "node()"])
        elif kind < 0.65:
            out = self.test()
        else:
            # Özniteliğin following ekseni libxml2'de sahibinin içini atlar, bu yüzden öğeden başlatılır.
            axes = ["ancestor", "ancestor-or-self", "child", "descendant", "descendant-or-self", "self::*/following", "following-sibling"]
            out = self.pick([*axes, "parent", "preceding", "preceding-sibling", "self"]) + "::" + self.test()
        while depth and self.dice.random() < 0.3:
            out += f"[{self.pick([self.number, self.boolean, self.boolean, self.nodes])(depth - 1)}]"
        return out

    def nodes(self, depth):
        kind = self.dice.random()
        if depth and kind < 0.1:
            return f"{self.nodes(depth - 1)} | {self.nodes(depth - 1)}"
        if depth and kind < 0.17:
            return f"({self.nodes(depth - 1)})[{self.pick([self.number, self.boolean])(depth - 1)}]"
        if depth and kind < 0.22 and self.sheet_:
            return f"key('k', {self.string(depth - 1)})"
        start = self.pick(["", "", "/", "//", ".//", "" if self.matching or not self.sheet_ else "current()/"])
        out = start + self.pick(["/", "/", "//"]).join(self.step(depth) for _ in range(self.dice.randrange(1, 4)))
        # `//.` ve `//..` libxml2'de eksik düğüm veriyor.
        return out if not re.search(r"//\.", out) else self.nodes(depth)

    def number(self, depth):
        if not depth or self.dice.random() < 0.3:
            return self.pick(["1", "2", "3", "0.5", "-1", "position()", "last()", "10", ".25"])
        a, b = (self.pick([self.number, self.number, self.nodes, self.string])(depth - 1) for _ in range(2))
        n = self.nodes(depth - 1)
        return self.pick([
            f"({a} + {b})", f"({a} - {b})", f"({a} * {b})", f"({a} div {b})", f"({a} mod {b})", f"count({n})", f"sum({n})",
            f"string-length({a})", f"round({a})", f"floor({a})", f"ceiling({a})", f"number({b})", f"-({a})",
        ])

    def string(self, depth):
        if not depth or self.dice.random() < 0.3:
            return self.pick(["'a'", "'1'", "''", "'Ğ'", "' x '", "name()", "local-name()", "string()", "namespace-uri()"])
        a, b, c = (self.pick([self.string, self.number, self.nodes])(depth - 1) for _ in range(3))
        n = self.nodes(depth - 1)
        return self.pick([
            f"concat({a}, {b}, '-')", f"substring({a}, {self.number(depth - 1)}, {self.number(depth - 1)})", f"substring({a}, 2)",
            f"substring-before({a}, {b})", f"substring-after({a}, {b})", f"normalize-space({a})", f"translate({a}, 'abĞ1', 'BA')",
            f"string({c})", f"name({n})", f"local-name({n})", f"translate({a}, {b}, {c})",
        ])

    def boolean(self, depth):
        if not depth:
            return self.pick(["true()", "false()", "@x", "text()", "position() = 1", "position() = last()"])
        a, b = (self.pick([self.string, self.number, self.nodes, self.nodes, self.boolean])(depth - 1) for _ in range(2))
        op = self.pick(["=", "!=", "<", "<=", ">", ">=", " and ", " or "])
        return self.pick([
            f"({a}{op}{b})", f"({a}{op}{b})", f"({a}{op}{b})", f"not({a})", f"boolean({a})", f"contains({a}, {b})", f"starts-with({a}, {b})",
        ])

    # XSLT

    def pattern(self):
        # current() kalıpta yasaktır. `*//x` ise libxslt'de belgenin kök öğesine de uyar.
        self.matching = True
        out = self.pattern_()
        while re.search(r"(node\(\)|\*)(\[.*\])?//", out):
            out = self.pattern_()
        self.matching = False
        return out

    def pattern_(self):
        def step(depth):
            out = self.pick(["a", "b", "c", "p:d", "*", "text()", "node()", "k", "p:*"])
            if self.dice.random() < 0.3:
                out += f"[{self.pick([self.number, self.boolean])(depth)}]"
            return out

        kind = self.dice.random()
        if kind < 0.1:
            return self.pick(["/", "@x", "@*", "a/@y", "key('k', '1')", "comment()"])
        out = self.pick(["", "", "", "/", "//"]) + self.pick(["/", "//"]).join(step(1) for _ in range(self.pick([1, 1, 2, 3])))
        return out + (f" | {self.pattern_()}" if self.dice.random() < 0.1 else "")

    def body(self, depth):
        return "".join(self.instruction(depth) for _ in range(self.dice.randrange(1, 4)))

    def instruction(self, depth):
        q = quoteattr
        flat = [
            lambda: f"<xsl:value-of select={q(self.string(2))}/>",
            lambda: f"<xsl:value-of select={q(self.number(2))}/>",
            lambda: f"<w x={q('{' + self.string(1) + '}')} y='{{{{{{position()}}}}}}'/>",
            lambda: "<xsl:text> t </xsl:text>",
            lambda: f"<xsl:copy-of select={q(self.nodes(1))}/>",
            # libxslt öznitelikte sayı yazmaz.
            lambda: "<xsl:if test='count(. | ../@*) != count(../@*)'>" + f"<xsl:number level='{self.pick(['single', 'multiple', 'any'])}' format='{self.pick(['1', '1.1', '(a)', 'I-1', '01', 'A.'])}'"
            + (f" count={q(self.pick(['a', 'b|c', '*', 'a[@x]']))}" if self.dice.random() < 0.6 else "")
            + (f" from={q(self.pick(['k', 'b']))}" if self.dice.random() < 0.3 else "") + "/></xsl:if>",
            lambda: f"<xsl:number value={q(self.pick(['position()', '27', '1999', 'last()', '4000']))} format='{self.pick(['1', 'a', 'A', 'i', 'I', '001'])}'"
            + self.pick(["", " grouping-separator='.' grouping-size='3'"]) + "/>",
            # Tam yarımları libxslt tutarsız yuvarlar, çarpan onlardan uzaklaştırır.
            lambda: f"<xsl:value-of select={q('format-number((' + self.number(1) + ') * 1.0000001, ' + self.pick(FORMATS) + ')')}/>",
            lambda: "<xsl:value-of select='$g'/>",
        ]
        if not depth:
            return self.pick(flat)()
        inner = lambda: self.body(depth - 1)
        sort = lambda: "".join(
            f"<xsl:sort select={q(self.pick(['.', '@x', 'name()', 'string-length()', 'count(*)']))} data-type='{self.pick(['text', 'number'])}'"
            f" order='{self.pick(['ascending', 'descending'])}'/>" for _ in range(self.dice.randrange(3) if self.dice.random() < 0.5 else 0))
        # Aşağıdan başka yere gitmeyen seçimler, yoksa şablonlar sonsuz döner.
        down = lambda: self.pick(["*", "node()", "a", ".//b[not(.//b)]/text()", "@*", "b|c", "*[position() mod 2 = 1]", "text()", "p:d"])
        deep = [
            lambda: f"<xsl:for-each select={q(self.nodes(2))}>{sort()}{inner()}</xsl:for-each>",
            lambda: f"<xsl:if test={q(self.boolean(2))}>{inner()}</xsl:if>",
            lambda: f"<xsl:choose><xsl:when test={q(self.boolean(2))}>{inner()}</xsl:when><xsl:otherwise>{inner()}</xsl:otherwise></xsl:choose>",
            lambda: f"<xsl:apply-templates select={q(down())}{self.pick(['', chr(32) + 'mode=' + chr(39) + 'm' + chr(39)])}>{sort()}"
            f"{self.pick(['', '<xsl:with-param name=' + chr(39) + 'q' + chr(39) + ' select=' + chr(39) + 'position()' + chr(39) + '/>'])}</xsl:apply-templates>",
            # select yazılmazsa libxslt özniteliğin değerini de çocuk sayar.
            lambda: "<xsl:apply-templates select='node()'/>",
            lambda: f"<e><xsl:attribute name='{self.pick(['x', 'p:n'])}'>{self.instruction(0)}</xsl:attribute>{inner()}</e>",
            lambda: f"<xsl:element name='{self.pick(['e', 'p:e', '{concat(' + chr(34) + 'x' + chr(34) + ', count(*))}'])}'>{inner()}</xsl:element>",
            lambda: f"<xsl:copy>{inner()}</xsl:copy>",
            lambda: "<xsl:variable name='{0}' select={1}/><v><xsl:value-of select='${0}'/></v>".format(
                self.fresh(), q(self.pick([self.nodes, self.string, self.number])(2))),
            lambda: "<xsl:variable name='{0}'>{1}</xsl:variable><xsl:value-of select='string-length(${0})'/><xsl:copy-of select='${0}'/>".format(
                self.fresh(), inner()),
            lambda: f"<xsl:call-template name='t'><xsl:with-param name='n' select={q(self.pick(['3', '1', 'count(*)']))}/></xsl:call-template>",
        ]
        return self.pick(deep if self.dice.random() < 0.7 else flat)()

    def sheet(self):
        rules = "".join(
            f"<xsl:template match={quoteattr(self.pattern())}{self.pick(['', '', ' priority=' + chr(34) + self.pick(['1', '-1', '0.5']) + chr(34)])}"
            f"{self.pick(['', '', ' mode=' + chr(34) + 'm' + chr(34)])}><xsl:param name='q'/>[{self.body(self.dice.randrange(3))}<xsl:value-of select='$q'/>]</xsl:template>"
            for _ in range(self.dice.randrange(1, 6)))
        strip = self.pick(["", "", "<xsl:strip-space elements='*'/>", "<xsl:strip-space elements='a p:d'/><xsl:preserve-space elements='b'/>"])
        return (
            "<xsl:stylesheet version='1.0' xmlns:xsl='http://www.w3.org/1999/XSL/Transform' xmlns:p='urn:p'>"
            f"<xsl:output omit-xml-declaration='yes'/>{strip}<xsl:key name='k' match={quoteattr(self.pick(['*', 'a', '@x', 'b|c']))} use={quoteattr(self.pick(['@x', '.', 'name()', '*', 'string-length(.)']))}/>"
            f"<xsl:variable name='g' select={quoteattr(self.pick([self.string, self.number])(2))}/>"
            "<xsl:template name='t'><xsl:param name='n' select='0'/><xsl:if test='$n &gt; 0'>.<xsl:value-of select='$n'/>"
            "<xsl:call-template name='t'><xsl:with-param name='n' select='$n - 1'/></xsl:call-template></xsl:if></xsl:template>"
            f"<xsl:template match='/k'><r><xsl:for-each select={quoteattr(self.nodes(3))}><n a='{{name()}}' p='{{position()}}/{{last()}}' "
            "k='{count(preceding::node())},{count(ancestor::node())}' v='{.}'/></xsl:for-each>"
            f"<s><xsl:value-of select={quoteattr(self.string(3))}/></s><i><xsl:value-of select={quoteattr(self.number(3))}/></i>"
            f"<b><xsl:value-of select={quoteattr(self.boolean(3))}/></b>{self.body(2)}<xsl:apply-templates/></r></xsl:template>{rules}</xsl:stylesheet>")


FORMATS = ["'#,##0.00'", "'0'", "'#.##'", "'000.0'", "'#%'", "'#,###'", "'0.00;(0.00)'", "'##0.###'"]


def flat(node):
    yield ("aç", node.tag if isinstance(node.tag, str) else str(node.tag)[:25], tuple(sorted(node.attrib.items())))
    yield ("metin", node.text or "")
    for child in node:
        yield from flat(child)
        yield ("metin", child.tail or "")
    yield ("kapat",)


def tree(text):
    # libxslt 9.8'i 9.800000000000001, 1234567890.5'i 1.2345678905e+09 yazar.
    text = re.sub(r"\d*\.\d{13,}|\d+(\.\d+)?e[+-]\d\d+", lambda found: format(float(found[0]), ".12g"), text)
    root = etree.fromstring(f"<kök>{text}</kök>")
    # libxslt en dıştaki düğümlerin ardına ve sona satır sonu koyar.
    if len(root):
        root[-1].tail = (root[-1].tail or "").removesuffix("\n")
    else:
        root.text = (root.text or "").removesuffix("\n")
    for child in root:
        child.tail = (child.tail or "").removeprefix("\n")
    return list(flat(root))


def show(seed):
    maker = Maker(seed)
    print(maker.document())
    print(maker.sheet().replace("><", ">\n<"))


def ask(jobs):
    command = ["node", str(Path(__file__).parent / "calistir.ts")]
    out = subprocess.run(command, input="\n".join(map(json.dumps, jobs)), capture_output=True, encoding="utf-8")
    if out.returncode:
        sys.exit(out.stderr[:3000])
    return map(json.loads, out.stdout.rstrip("\n").split("\n"))


def shown(value):
    if isinstance(value, float):
        return value if math.isfinite(value) else {"sayı": str(value).replace("nan", "NaN").replace("inf", "Infinity")}
    if not isinstance(value, list):
        return value
    out = []
    for node in value:
        if isinstance(node, tuple):
            continue
        if not isinstance(node, str):
            kind = "comment" if node.tag is etree.Comment else "instruction" if node.tag is etree.PI else "element"
            out.append([kind, node.xpath("name()"), node.xpath("string()")])
        elif node.is_attribute:
            out.append(["attribute", node.attrname.replace("{urn:p}", "p:"), str(node)])
        else:
            out.append(["text", "", str(node)])
    return out


def expressions(seeds):
    cases = []
    for seed in seeds:
        maker = Maker(seed, sheet=False)
        cases.append((seed, maker.document(), maker.pick([maker.nodes, maker.nodes, maker.number, maker.string, maker.boolean])(3)))
    for (seed, xml, source), ours in zip(cases, ask({"ifade": source, "xml": xml} for _, xml, source in cases)):
        work = etree.XPath(source, namespaces=NS)
        try:
            theirs = [shown(work(node)) for node in etree.fromstring(xml).iter("*")]
        except etree.XPathEvalError as error:
            # lxml en dışta position() ve last() hesaplamaz.
            assert "context position" in str(error) or "context size" in str(error), error
            continue
        for value in ours.get("values", []):
            if isinstance(value, list) and value and value[0][0] == "root":
                # lxml belge düğümünü sonuçtan atar.
                del value[0]
        if ours.get("values") != theirs:
            at = next((i for i, (x, y) in enumerate(zip(ours.get("values", []), theirs)) if x != y), 0)
            yield seed, f"{source}  ({at}. öğe)", f"biz   {ours['values'][at] if 'values' in ours else ours}", f"onlar {theirs[at]}"


def sheets(seeds):
    cases = []
    for seed in seeds:
        maker = Maker(seed)
        cases.append((seed, maker.document(), maker.sheet()))
    for (seed, xml, xslt), ours in zip(cases, ask({"xslt": xslt, "xml": xml} for _, xml, xslt in cases)):
        try:
            theirs = str(etree.XSLT(etree.fromstring(xslt))(etree.fromstring(xml)))
            if re.search(r"\de[+-]\d\d", theirs):
                # Üslü yazılan sayının uzunluğu da farklıdır.
                continue
            theirs = tree(theirs)
        except etree.XSLTError as error:
            # Ağaca eklenemeyen özniteliği biz atlarız, XSLT 1.0 ikisine de izin verir.
            if "hata" not in ours and "ttribute" not in str(error):
                yield seed, "libxslt: " + str(error)[:200], "biz yaptık"
            continue
        if "hata" in ours:
            yield seed, "biz: " + ours["hata"][:200]
            continue
        mine = tree(ours["text"])
        if mine != theirs:
            at = next((i for i, (x, y) in enumerate(zip(mine, theirs)) if x != y), 0)
            yield seed, f"biz   {mine[at]}", f"onlar {theirs[at]}"


def main(count=300, first=0):
    seeds = range(first, first + count)
    failed = False
    for name, work in [("ifade", expressions), ("şablon", sheets)]:
        different = list(work(seeds))
        failed |= bool(different)
        print(f"{count} {name}, {len(different)} farklı")
        for seed, *rest in different[:12]:
            print(f"tohum {seed}\n  " + "\n  ".join(text[:330] for text in rest))
    sys.exit(failed)


if __name__ == "__main__":
    if sys.argv[1:2] == ["göster"]:
        show(int(sys.argv[2]))
    else:
        main(*map(int, sys.argv[1:]))
