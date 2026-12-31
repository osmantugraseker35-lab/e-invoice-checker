# /// script
# dependencies = ["lxml", "signxml", "cryptography"]
# ///
"""ornek/ altındaki faturaları üretir. Firmalar uydurma, sertifikalar o an üretilir, anahtarları saklanmaz.

fatura.xml     imzalı, sağlam
iptal.xml      sertifikası imzadan önce iptal edilmiş
oynanmis.xml   aynı fatura, imzadan sonra IBAN'ı değiştirilmiş
hatali.xml     imzasız, hesabı ve kimlikleri yanlış, kendi görünümü yok
kdv.xml        imzasız, %20 yazıp %21 KDV kesilmiş
urun.xml       imzasız, ekmek ve süt %20 ile
iki-1, iki-2   imzasız, aynı ürün iki faturada iki ayrı oranla

Örneklerin sertifikasını uydurma bir sağlayıcı verir: kok.ts onun sertifikası, ornek.crl iptal listesi.
test/sertifikalar.json, güven denetiminin sınandığı sertifikaları ve listeleri taşır.
"""

import base64
import datetime
import json
import pathlib
import re

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID
from lxml import etree
from signxml import CanonicalizationMethod, DigestAlgorithm, SignatureMethod
from signxml.xades import XAdESSigner

HERE = pathlib.Path(__file__).parent
IBAN = "TR330006100519786457841326"
OTHER = "TR320010009999901234567890"

HEAD = """<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"
  xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2">
"""


def tax(rates):
    total = sum(base * rate / 100 for base, rate in rates)
    parts = "".join(
        f"""
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="TRY">{base:.2f}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="TRY">{base * rate / 100:.2f}</cbc:TaxAmount>
      <cbc:Percent>{rate}</cbc:Percent>
      <cac:TaxCategory><cac:TaxScheme><cbc:Name>KDV</cbc:Name><cbc:TaxTypeCode>0015</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory>
    </cac:TaxSubtotal>"""
        for base, rate in rates
    )
    return f"""<cac:TaxTotal>
    <cbc:TaxAmount currencyID="TRY">{total:.2f}</cbc:TaxAmount>{parts}
  </cac:TaxTotal>"""


def party(kind, scheme, number, name, street, no, district, city, office="", person=()):
    title = f"<cac:PartyName><cbc:Name>{name}</cbc:Name></cac:PartyName>" if name else ""
    who = "<cac:Person><cbc:FirstName>{}</cbc:FirstName><cbc:FamilyName>{}</cbc:FamilyName></cac:Person>".format(*person) if person else ""
    where = f"<cac:PartyTaxScheme><cac:TaxScheme><cbc:Name>{office}</cbc:Name></cac:TaxScheme></cac:PartyTaxScheme>" if office else ""
    return f"""  <cac:{kind}><cac:Party>
    <cac:PartyIdentification><cbc:ID schemeID="{scheme}">{number}</cbc:ID></cac:PartyIdentification>
    {title}
    <cac:PostalAddress><cbc:StreetName>{street}</cbc:StreetName><cbc:BuildingNumber>{no}</cbc:BuildingNumber><cbc:CitySubdivisionName>{district}</cbc:CitySubdivisionName><cbc:CityName>{city}</cbc:CityName><cac:Country><cbc:Name>Türkiye</cbc:Name></cac:Country></cac:PostalAddress>
    {where}{who}
  </cac:Party></cac:{kind}>
"""


def line(number, name, quantity, unit, price, rate, cut=0):
    gross = round(quantity * price, 2)
    off = round(gross * cut / 100, 2)
    allowance = f"""
    <cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:MultiplierFactorNumeric>{cut / 100}</cbc:MultiplierFactorNumeric><cbc:Amount currencyID="TRY">{off:.2f}</cbc:Amount><cbc:BaseAmount currencyID="TRY">{gross:.2f}</cbc:BaseAmount></cac:AllowanceCharge>""" if cut else ""
    return f"""  <cac:InvoiceLine>
    <cbc:ID>{number}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="{unit}">{quantity}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="TRY">{gross - off:.2f}</cbc:LineExtensionAmount>{allowance}
    {tax([(gross - off, rate)])}
    <cac:Item><cbc:Name>{name}</cbc:Name></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="TRY">{price:.2f}</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>
""", gross - off, rate, off


def invoice(number, uuid, day, note, parties, rows, account, view=None):
    lines = [line(at + 1, *row) for at, row in enumerate(rows)]
    rates = {}
    for _, net, rate, _ in lines:
        rates[rate] = rates.get(rate, 0) + net
    net = sum(rates.values())
    whole = net + sum(base * rate / 100 for rate, base in rates.items())
    look = f"""  <cac:AdditionalDocumentReference>
    <cbc:ID>{uuid}</cbc:ID><cbc:IssueDate>{day}</cbc:IssueDate><cbc:DocumentType>XSLT</cbc:DocumentType>
    <cac:Attachment><cbc:EmbeddedDocumentBinaryObject characterSetCode="UTF-8" encodingCode="Base64" filename="{number}.xslt" mimeCode="application/xml">{base64.b64encode(view.encode()).decode()}</cbc:EmbeddedDocumentBinaryObject></cac:Attachment>
  </cac:AdditionalDocumentReference>
""" if view else ""
    return f"""{HEAD}  <ext:UBLExtensions><ext:UBLExtension><ext:ExtensionContent/></ext:UBLExtension></ext:UBLExtensions>
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  <cbc:CustomizationID>TR1.2</cbc:CustomizationID>
  <cbc:ProfileID>EARSIVFATURA</cbc:ProfileID>
  <cbc:ID>{number}</cbc:ID>
  <cbc:CopyIndicator>false</cbc:CopyIndicator>
  <cbc:UUID>{uuid}</cbc:UUID>
  <cbc:IssueDate>{day}</cbc:IssueDate>
  <cbc:IssueTime>10:24:00</cbc:IssueTime>
  <cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode>
  <cbc:Note>{note}</cbc:Note>
  <cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
  <cbc:LineCountNumeric>{len(rows)}</cbc:LineCountNumeric>
{look}{parties}  <cac:PaymentMeans><cbc:PaymentMeansCode>42</cbc:PaymentMeansCode><cac:PayeeFinancialAccount><cbc:ID>{account}</cbc:ID></cac:PayeeFinancialAccount></cac:PaymentMeans>
  {tax([(base, rate) for rate, base in sorted(rates.items())])}
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="TRY">{net:.2f}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="TRY">{net:.2f}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="TRY">{whole:.2f}</cbc:TaxInclusiveAmount>
    <cbc:AllowanceTotalAmount currencyID="TRY">{sum(off for *_, off in lines):.2f}</cbc:AllowanceTotalAmount>
    <cbc:PayableAmount currencyID="TRY">{whole:.2f}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
{"".join(text for text, *_ in lines)}</Invoice>
"""


NOW = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0)
days = lambda count: datetime.timedelta(days=count)


def subject(name, number=""):
    parts = [x509.NameAttribute(NameOID.COUNTRY_NAME, "TR"), x509.NameAttribute(NameOID.COMMON_NAME, name)]
    if number:
        parts.insert(1, x509.NameAttribute(NameOID.SERIAL_NUMBER, number))
    return x509.Name(parts)


def certify(who, key, issuer=None, above=None, ca=False, start=30, end=3650, purposes=()):
    """`issuer` sertifikası ve `above` anahtarıyla, yoksa kendi kendine imzalanmış sertifika."""
    built = x509.CertificateBuilder().subject_name(who).issuer_name(issuer.subject if issuer else who).public_key(key.public_key())
    built = built.serial_number(x509.random_serial_number()).not_valid_before(NOW - days(start)).not_valid_after(NOW + days(end))
    built = built.add_extension(x509.BasicConstraints(ca, None), True)
    built = built.add_extension(x509.KeyUsage(not ca, not ca, False, False, False, ca, ca, False, False), True)
    built = built.add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), False)
    if issuer:
        known = issuer.extensions.get_extension_for_class(x509.SubjectKeyIdentifier).value
        built = built.add_extension(x509.AuthorityKeyIdentifier.from_issuer_subject_key_identifier(known), False)
    if purposes:
        built = built.add_extension(x509.ExtendedKeyUsage(list(purposes)), False)
    return built.sign(above or key, hashes.SHA384())


def revoke(issuer, key, revoked, next_update=3650):
    built = x509.CertificateRevocationListBuilder().issuer_name(issuer.subject).last_update(NOW - days(0 if next_update > 0 else 20)).next_update(NOW + days(next_update))
    for one, ago, reason in revoked:
        entry = x509.RevokedCertificateBuilder().serial_number(one.serial_number).revocation_date(NOW - days(ago)).add_extension(x509.CRLReason(reason), False)
        built = built.add_revoked_certificate(entry.build())
    return built.sign(key, hashes.SHA384()).public_bytes(serialization.Encoding.DER)


def sign(xml, key, certificate):
    root = etree.fromstring(xml.encode())
    content = next(root.iter("{*}ExtensionContent"))
    etree.SubElement(content, "{http://www.w3.org/2000/09/xmldsig#}Signature", Id="placeholder", nsmap={"ds": "http://www.w3.org/2000/09/xmldsig#"})
    signer = XAdESSigner(
        signature_algorithm=SignatureMethod.RSA_SHA256,
        digest_algorithm=DigestAlgorithm.SHA256,
        c14n_algorithm=CanonicalizationMethod.CANONICAL_XML_1_0,
        claimed_roles=["Supplier"],
    )
    signed = signer.sign(root, key=key, cert=[certificate])
    return etree.tostring(signed.getroottree(), encoding="UTF-8", xml_declaration=True).decode()


def rate_samples(seller, buyer, declaration, save):
    """Hesabı doğru, yalnızca oranı şüpheli faturalar."""
    for name, number, day, rows in [
        ("urun", 5, "2026-12-30", [("Tam buğday ekmeği", 40, "C62", 12, 20), ("Süt 1 lt", 24, "C62", 30, 20), ("Ekmek kızartma makinesi", 1, "C62", 900, 20)]),
        ("iki-1", 6, "2026-03-12", [("Kabartma tozu, 1 kg", 10, "PA", 90, 10)]),
        ("iki-2", 7, "2026-04-02", [("Kabartma tozu, 1 kg", 10, "PA", 95, 20)]),
    ]:
        text = invoice(f"ORN202600000000{number}", f"00000000-0000-4000-8000-00000000000{number}", day, "Örnek belgedir, mali değeri yoktur.", seller + buyer, rows, IBAN)
        save(f"{name}.xml", declaration + text)


def main():
    view = re.search(r"`(.*)`", (HERE.parent / "src/gorunum.ts").read_text("utf8"), re.S)[1]
    save = lambda name, text: (HERE / name).write_text(text, "utf8", newline="\n")
    declaration = '<?xml version="1.0" encoding="UTF-8"?>\n'
    seller = party("AccountingSupplierParty", "VKN", "1234567890", "ÖRNEK DEĞİRMEN GIDA SAN. VE TİC. LTD. ŞTİ.", "Örnek Mah. Uydurma Sok.", 12, "Örnekköy", "ANKARA", "Örnek")
    buyer = party("AccountingCustomerParty", "TCKN", "10000000146", "", "Deneme Cad.", 5, "Örnekköy", "ANKARA", person=("Deneme", "Alıcı"))
    sound = invoice(
        "ORN2026000000001", "5b0c7d1e-3a4f-4c62-9d18-2f6a7e90b341", "2026-12-28",
        "Yalnız SEKİZBİNBEŞYÜZALTMIŞDOKUZ TL ALTMIŞDÖRT Kr. (Örnek belgedir, mali değeri yoktur.)",
        seller + buyer,
        [("Tam buğday unu, 25 kg çuval", 8, "C62", 640, 1, 5), ("Kuru maya, 500 g", 12, "PA", 92.5, 10), ("Hamur yoğurma kazanı, 20 litre", 1, "C62", 2030, 20)],
        IBAN, view,
    )
    rate_samples(seller, buyer, declaration, save)
    top, key, other = ec.generate_private_key(ec.SECP384R1()), rsa.generate_private_key(65537, 2048), ec.generate_private_key(ec.SECP384R1())
    root = certify(subject("Örnek Sertifika Sağlayıcısı"), top, ca=True)
    who = subject("ÖRNEK DEĞİRMEN GIDA SAN. VE TİC. LTD. ŞTİ.", "1234567890")
    good, gone = (certify(who, key, root, top) for _ in range(2))
    signed = sign(sound, key, good)
    save("fatura.xml", signed)
    save("iptal.xml", sign(sound.replace("ORN2026000000001", "ORN2026000000003").replace("5b0c7d1e", "7c21e0f4"), key, gone))
    crl = revoke(root, top, [(gone, 10, x509.ReasonFlags.key_compromise)])
    (HERE / "ornek.crl").write_bytes(crl)
    text = lambda one: base64.b64encode(one if isinstance(one, bytes) else one.public_bytes(serialization.Encoding.DER)).decode()
    save("kok.ts", f"/** Örnek faturaların uydurma sağlayıcısı, uret.py yazar. */\nexport const SAMPLE = '{text(root)}';\n")
    middle = certify(subject("Ara Sağlayıcı"), other, root, top, ca=True)
    fixtures = {
        "time": NOW.isoformat(),
        "root": root,
        "good": good,
        "gone": gone,
        "own": certify(who, key),
        "forged": certify(who, key, root, other),
        "middle": middle,
        "below": certify(who, key, middle, other),
        "posing": certify(subject("BAŞKA A.Ş.", "1111111114"), other, good, key),
        "server": certify(who, key, root, top, purposes=[ExtendedKeyUsageOID.SERVER_AUTH]),
        "mail": certify(who, key, root, top, purposes=[ExtendedKeyUsageOID.CLIENT_AUTH, ExtendedKeyUsageOID.EMAIL_PROTECTION]),
        "old": certify(who, key, root, top, start=60, end=-1),
        "list": crl,
        "later": revoke(root, top, [(good, -3, x509.ReasonFlags.superseded)]),
        "stale": revoke(root, top, [], next_update=-10),
        "fakeList": revoke(root, other, []),
    }
    (HERE.parent / "test/sertifikalar.json").write_text(json.dumps({name: one if isinstance(one, str) else text(one) for name, one in fixtures.items()}, indent=2) + "\n", "utf8", newline="\n")
    save("oynanmis.xml", signed.replace(IBAN, OTHER))
    wrong = invoice(
        "ORN2026000000002", "e1f7a2b8-6c3d-4e59-8a70-b94d15c6f283", "2026-12-29", "Örnek belgedir, mali değeri yoktur.",
        seller + buyer.replace("10000000146", "10000000147"),
        [("Zeytinyağı, 5 litre", 6, "C62", 1450, 1), ("Cam şişe, 1 litre", 24, "C62", 38, 20)],
        IBAN.replace("7864", "7846"),
    )
    wrong = wrong.replace('unitCode="C62">6<', 'unitCode="C62">5<').replace("<cbc:Percent>20<", "<cbc:Percent>18<")
    save("hatali.xml", declaration + wrong)
    high = invoice(
        "ORN2026000000004", "9d3b6f10-2a7c-4b81-95e4-0c8f1a6d27b5", "2026-12-30", "Yalnız BİNİKİYÜZON TL (Örnek belgedir, mali değeri yoktur.)",
        seller + buyer, [("Buğday unu, 50 kg çuval", 1, "C62", 1000, 21)], IBAN, view,
    )
    save("kdv.xml", declaration + high.replace("<cbc:Percent>21<", "<cbc:Percent>20<"))


if __name__ == "__main__":
    main()
