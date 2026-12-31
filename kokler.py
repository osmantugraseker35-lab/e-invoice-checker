# /// script
# dependencies = ["cryptography"]
# ///
"""src/kokler.ts dosyasını Kamu SM'nin sertifika deposundan üretir.

Depo, Türkiye'deki bütün elektronik sertifika sağlayıcılarının köklerini taşır. Yeni alt kökler depoda
olmadığı için tek tek indirilir. Köke bağlanmayan alt kök yazılmaz.
"""

import base64
import datetime
import pathlib
import re
import urllib.request

from cryptography import x509
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec, padding

HOST = "http://depo.kamusm.gov.tr/"
HERE = pathlib.Path(__file__).parent
# Alt kök ve onun iptal listesi. Süresi dolanların listesi boş yayımlandığı için yazılmaz.
FILES = {
    "nes/KOKSHS.V6.crt": "nes/kokshs.v6.crl",
    "nes/KOKSHS.V7.crt": "nes/kokshs.v7.crl",
    "kurumsal/kurumsal-s2.crt": "kurumsal/kurumsal-s2.crl",
    "kurumsal/mmeshs-s3.crt": "kurumsal/mmeshs-s3.crl",
    "emuhur/emuhur.v1.crt": "emuhur/emuhur.v1.crl",
    "emuhur/emuhur.v2.crt": "emuhur/emuhur.v2.crl",
    "nemuhur/nemuhur.v1.crt": "nemuhur/nemuhur.v1.crl",
    "nes/NESHS.v6.crt": "nes/NESIL.v6.crl",
    "nes/NESHS.v7.crt": "nes/NESIL.v7.crl",
    "mobil/mobil-s4.crt": "mobil/mobil-s4.crl",
    "mobil/mobil-s5.crt": "mobil/mobil-s5.crl",
    "kurumsal/mmeshs-s2.crt": "",
    "nes/NESHS.v5.crt": "",
    "mobil/mobil-s3.crt": "",
}


def get(path):
    with urllib.request.urlopen(HOST + path, timeout=30) as answer:
        return answer.read()


def load(data):
    try:
        return x509.load_pem_x509_certificate(data) if data.startswith(b"-----") else x509.load_der_x509_certificate(data)
    except ValueError as error:
        print("atlandı:", error)


def issued(one, above):
    # verify_directly_issued_by, 2013 öncesinin SHA-1 imzalarını kabul etmiyor.
    key, how = above.public_key(), one.signature_hash_algorithm
    try:
        if isinstance(key, ec.EllipticCurvePublicKey):
            key.verify(one.signature, one.tbs_certificate_bytes, ec.ECDSA(how))
        else:
            key.verify(one.signature, one.tbs_certificate_bytes, padding.PKCS1v15(), how)
    except (InvalidSignature, TypeError):
        return False
    return one.issuer == above.subject


def main():
    store = get("depo/SertifikaDeposu.xml").decode()
    values = lambda kind: [load(base64.b64decode(value)) for block in re.findall(rf"<{kind}>(.*?)</{kind}>", store, re.S) for value in re.findall("<mValue>(.*?)</mValue>", block, re.S)]
    roots = [one for one in values("koksertifika") if one]
    lists = {}
    subs = [one for one in values("sertifika") if one]
    for path, crl in FILES.items():
        one = load(get(path))
        lists[one] = crl
        if one not in roots and one not in subs:
            subs.append(one)

    def rooted(one, depth=0):
        for above in roots + subs:
            if depth < 4 and issued(one, above) and (above in roots or rooted(above, depth + 1)):
                return True
        return False

    rows = []
    for one in roots + subs:
        name = one.subject.get_attributes_for_oid(x509.NameOID.COMMON_NAME)[0].value
        if one not in roots and (name.startswith("Cihaz") or not rooted(one)):
            print("alınmadı:", name)
            continue
        text = base64.b64encode(one.public_bytes(serialization.Encoding.DER)).decode()
        rows.append(f"  // {name}\n  ['{lists.get(one, '')}', {int(one in roots)}, '{text}'],\n")
    today = datetime.date.today().isoformat()
    text = f"/** Kamu SM deposundan kokler.py ile {today} günü üretildi. [iptal listesi, kök mü, sertifika] */\n"
    (HERE / "src/kokler.ts").write_text(text + "export const AUTHORITIES: [list: string, root: 0 | 1, bytes: string][] = [\n" + "".join(rows) + "];\n", "utf8", newline="\n")
    print(len(roots), "kök,", len(rows) - len(roots), "alt kök")


if __name__ == "__main__":
    main()
