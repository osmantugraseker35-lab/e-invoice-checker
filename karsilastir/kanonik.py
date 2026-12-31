# /// script
# dependencies = ["lxml"]
# ///
"""Rastgele belgelerin kanonik biçimini libxml2'ninkiyle karşılaştırır: kanonik.py [adet] [ilk tohum]"""

import base64
import json
import random
import sys

from lxml import etree
from rastgele import ask

WORDS = ["a", "  ", "\n", "\r\n", "\r", "\t", "&#13;", "&#10;", "&#9;", "&#xD;&#xA;", "&lt;", "&amp;&gt;", "ğ", "\U0001f600", "&ad;", "'", "\u2028"]


class Maker:
    def __init__(self, seed):
        self.dice = random.Random(seed)

    def words(self, extra=()):
        return "".join(self.dice.choice([*WORDS, *extra]) for _ in range(self.dice.randrange(4)))

    def aside(self):
        return self.dice.choice(["<!-- y\r\nğ -->", "<!---->", "<?t?>", "<?t  a='1' ?>", "\n", ""])

    def element(self, depth, known):
        known = dict(known)
        spaces = []
        for prefix in ["", "p", "q", "\U00010400", "\uffd0"]:
            if self.dice.random() < 0.25:
                known[prefix] = self.dice.choice(["urn:1", "urn:2", "urn:3", *([""] if not prefix else [])])
                spaces.append(f"xmlns{':' + prefix if prefix else ''}={self.dice.choice([chr(34), chr(39)])}{known[prefix]}")
        spaces = [f"{text}{text.split('=')[1][0]}" for text in spaces]
        prefixes = [p for p in known if p]
        name = lambda: self.dice.choice([*(f"{p}:" for p in prefixes), "", ""]) + self.dice.choice("abc")
        attributes = {}
        for _ in range(self.dice.randrange(4)):
            key = self.dice.choice([name(), name(), "xml:lang", "xml:space"])
            full = (known[key.split(":")[0]] if ":" in key and not key.startswith("xml") else "", key.split(":")[-1])
            attributes[full] = f'{key}="{self.words([">"])}"' if key != "xml:space" else 'xml:space="preserve"'
        parts = [*spaces, *attributes.values()]
        self.dice.shuffle(parts)
        tag = name()
        inner = ""
        for _ in range(self.dice.randrange(4 if depth else 1)):
            inner += self.dice.choice([
                lambda: self.element(depth - 1, known), lambda: self.element(depth - 1, known), lambda: self.words(['"', ">"]), self.aside,
                lambda: "<![CDATA[<&]]" + self.dice.choice(["", "\r\n", "ğ"]) + "]]>",
            ])()
        head = f"<{tag}{''.join(self.dice.choice([' ', chr(10), '  ']) + part for part in parts)}"
        return f"{head}/>" if not inner and self.dice.random() < 0.5 else f"{head}>{inner}</{tag} >"

    def document(self):
        head = "<?xml version='1.0' encoding='UTF-8'?>" if self.dice.random() < 0.5 else ""
        entity = "<!DOCTYPE a [<!ENTITY ad 'x &amp; \"y\"'>]>"
        return head + self.aside() + entity + self.aside() + self.aside() + self.element(3, {}) + self.aside() + self.aside()


def main(count=3000, first=0):
    jobs, wanted = [], []
    for seed in range(first, first + count):
        maker = Maker(seed)
        xml = maker.document().encode()
        try:
            root = etree.fromstring(xml, etree.XMLParser(resolve_entities=True))
        except etree.XMLSyntaxError as error:
            assert "redefined" in str(error) or "Attribute" in str(error), (error, xml.decode())
            continue
        exclusive, comments = maker.dice.random() < 0.5, maker.dice.random() < 0.5
        prefixes = maker.dice.sample(["p", "q"], maker.dice.randrange(3)) if exclusive else []
        jobs.append({"xml": base64.b64encode(xml).decode(), "kanonik": {"exclusive": exclusive, "comments": comments, "prefixes": prefixes}})
        wanted.append(etree.tostring(root.getroottree(), method="c14n", exclusive=exclusive, with_comments=comments, inclusive_ns_prefixes=prefixes or None).decode())
    different = 0
    for job, ours, theirs in zip(jobs, ask(jobs), wanted, strict=True):
        if ours.get("text") != theirs:
            different += 1
            if different < 5:
                print(base64.b64decode(job["xml"]).decode(), job["kanonik"], f"biz   {ours}", f"onlar {theirs!r}", sep="\n", end="\n\n")
    print(f"{len(jobs)} kanonik biçim, {different} farklı")
    sys.exit(bool(different))


if __name__ == "__main__":
    main(*map(int, sys.argv[1:]))
