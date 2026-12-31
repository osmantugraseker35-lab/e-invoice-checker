# /// script
# dependencies = ["lxml"]
# ///
"""Verilen klasördeki şablonları faturalara uygular, sonucu libxslt'ninkiyle düğüm düğüm karşılaştırır."""

import json
import subprocess
import sys
import time
from pathlib import Path

from lxml import etree


def flat(node):
    yield ("aç", node.tag if isinstance(node.tag, str) else str(node.tag)[:25], tuple(sorted(node.attrib.items())))
    if node.text:
        yield ("metin", node.text)
    for child in node:
        yield from flat(child)
        if child.tail:
            yield ("metin", child.tail)
    yield ("kapat",)


def main(folder, *invoices):
    sheets = sorted(Path(folder).glob("*.xslt"))
    jobs = [(sheet, Path(invoice)) for sheet in sheets for invoice in invoices]
    lines = "\n".join(json.dumps({"dosya": True, "xslt": str(a), "xml": str(b)}) for a, b in jobs)
    out = subprocess.run(["node", str(Path(__file__).parent / "calistir.ts")], input=lines, capture_output=True, encoding="utf-8")
    print(out.stderr[:2000])
    same = 0
    for (sheet, invoice), line in zip(jobs, out.stdout.splitlines()):
        ours = json.loads(line)
        name = f"{sheet.name} + {invoice.name}"
        try:
            work = etree.XSLT(etree.parse(sheet, etree.XMLParser(huge_tree=True)))
            document = etree.parse(invoice)
            begin = time.perf_counter()
            theirs = work(document)
            took = (time.perf_counter() - begin) * 1000
        except etree.XSLTError as error:
            print(f"{name}: libxslt yapamadı ({str(error)[:90]}); biz: {ours.get('hata', 'yaptık')[:120]}")
            continue
        if "hata" in ours:
            print(f"{name}: {ours['hata'][:300]}")
            continue
        a = list(flat(etree.fromstring(ours["text"], etree.XMLParser(huge_tree=True))))
        b = list(flat(theirs.getroot()))
        if a == b:
            same += 1
            print(f"{name}: aynı, {len(a)} parça, {ours['time']:.0f} ms, libxslt {took:.0f} ms")
            continue
        at = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
        print(f"{name}: FARKLI {len(a)}/{len(b)}, {at}. parça\n  biz   {a[at:at + 2]}\n  onlar {b[at:at + 2]}"[:900])
    print(f"{same}/{len(jobs)} aynı")


main(*sys.argv[1:])
