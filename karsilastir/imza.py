# /// script
# dependencies = ["lxml", "signxml", "cryptography"]
# ///
"""Rastgele belgeleri signxml ile XAdES imzalar, suret'in geçerli saydığına, bozulanı yakaladığına bakar.

imza.py [adet] [ilk tohum]
"""

import base64
import datetime
import random
import re
import sys

from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from cryptography.x509.oid import NameOID
from kanonik import Maker
from lxml import etree
from rastgele import ask
from signxml import CanonicalizationMethod, DigestAlgorithm, SignatureMethod
from signxml.xades import XAdESSigner

DS = "{http://www.w3.org/2000/09/xmldsig#}"


def holder(key):
    name = x509.Name([
        x509.NameAttribute(NameOID.COMMON_NAME, "ÖRNEK SINAMA A.Ş."),
        x509.NameAttribute(NameOID.SERIAL_NUMBER, "1234567890"),
    ])
    now = datetime.datetime.now(datetime.timezone.utc)
    built = x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
    built = built.serial_number(x509.random_serial_number())
    built = built.not_valid_before(now - datetime.timedelta(days=1)).not_valid_after(now + datetime.timedelta(days=365))
    return key, built.sign(key, hashes.SHA256())


RSA = [holder(rsa.generate_private_key(65537, size)) for size in (2048, 3072)]
EC = [holder(ec.generate_private_key(curve())) for curve in (ec.SECP256R1, ec.SECP384R1, ec.SECP521R1)]


def sign(dice, xml):
    root = etree.fromstring(xml)
    # signxml, kanonik biçimin parçaya geçirmesi gereken xml:lang ve xml:space'i geçirmez.
    for name in ["lang", "space"]:
        root.attrib.pop(f"{{http://www.w3.org/XML/1998/namespace}}{name}", None)
    place = etree.Element(f"{DS}Signature", Id="placeholder")
    root.insert(dice.randrange(len(root) + 1), place)
    size = dice.choice(["SHA256", "SHA256", "SHA384", "SHA512"])
    kind = dice.choice(["RSA_{}", "RSA_{}", "ECDSA_{}", "{}_RSA_MGF1"])
    key, cert = dice.choice(EC if kind.startswith("EC") else RSA)
    signer = XAdESSigner(
        signature_algorithm=SignatureMethod[kind.format(size)],
        digest_algorithm=DigestAlgorithm[size],
        c14n_algorithm=dice.choice(list(CanonicalizationMethod)),
        claimed_roles=["Supplier"],
    )
    return etree.tostring(signer.sign(root, key=key, cert=[cert]).getroottree(), encoding="unicode")


def breaks(dice, text):
    """İmzalı belgenin bir yerini anlamı değişecek biçimde bozar."""
    at = text.index("<ds:Signature ") if "<ds:Signature " in text else text.index("Signature ")
    end = text.index("Signature>", at)
    kind = dice.choice(["öğe", "öznitelik", "metin", "özet", "imza", "zaman", "sertifika"])
    if kind == "öğe":
        return kind, re.sub(r"(</[^<>]*>)([^<>]*)$", r"<yeni/>\1\2", text)
    if kind == "öznitelik":
        return kind, re.sub(r"(<[\w\U00010000-\U0010ffff\uffd0:]+)([ />])", r'\1 yeni="1"\2', text, count=1)
    if kind == "metin":
        return kind, re.sub(r"(</[^<>]*>)([^<>]*)$", r".\1\2", text)
    pattern = {"özet": "DigestValue", "imza": "SignatureValue", "zaman": "SigningTime", "sertifika": "X509Certificate"}[kind]
    found = dice.choice(list(re.finditer(rf"{pattern}>([^<]+)<", text)))
    spot = dice.choice([i for i in range(*found.span(1)) if text[i].isalnum() and i < found.end(1) - 4])
    letter = str((int(text[spot]) + 1) % 10) if text[spot].isdigit() else "B" if text[spot] != "B" else "C"
    assert at < spot < end + 100000
    return kind, text[:spot] + letter + text[spot + 1 :]


def main(count=400, first=0):
    jobs, kinds = [], []
    for seed in range(first, first + count):
        maker = Maker(seed)
        xml = maker.document().encode()
        try:
            text = sign(maker.dice, xml)
        except etree.XMLSyntaxError:
            continue
        for kind, version in [("sağlam", text), breaks(maker.dice, text), breaks(maker.dice, text)]:
            jobs.append({"imza": base64.b64encode(version.encode()).decode()})
            kinds.append(kind)
    wrong = 0
    for kind, job, found in zip(kinds, jobs, ask(jobs), strict=True):
        if isinstance(found, list) and len(found) == 1 and found[0]["valid"] == (kind == "sağlam"):
            continue
        if isinstance(found, dict) and kind != "sağlam":
            # Bozulunca belge olmaktan çıkmış.
            continue
        wrong += 1
        if wrong < 6:
            print(kind, found, base64.b64decode(job["imza"]).decode()[:1500], sep="\n", end="\n\n")
    print(f"{kinds.count('sağlam')} imzalı belge, {len(jobs) - kinds.count('sağlam')} bozuk kopya, {wrong} yanlış karar")
    sys.exit(bool(wrong))


if __name__ == "__main__":
    main(*map(int, sys.argv[1:]))
