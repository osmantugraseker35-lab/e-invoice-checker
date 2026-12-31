# /// script
# dependencies = ["lxml", "signxml", "cryptography"]
# ///
"""ornek/ altındaki faturaları üretir. Firmalar uydurma, sertifika o an üretilir, anahtarı saklanmaz.

fatura.xml     imzalı, sağlam
oynanmis.xml   aynı fatura, imzadan sonra IBAN'ı değiştirilmiş
hatali.xml     imzasız, hesabı ve kimlikleri yanlış, kendi görünümü yok
"""

import base64
import datetime
import pathlib
import re

from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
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


def sign(xml, name, number):
    key = rsa.generate_private_key(65537, 2048)
    who = x509.Name([
        x509.NameAttribute(NameOID.COUNTRY_NAME, "TR"),
        x509.NameAttribute(NameOID.SERIAL_NUMBER, number),
        x509.NameAttribute(NameOID.COMMON_NAME, name),
    ])
    now = datetime.datetime.now(datetime.timezone.utc)
    built = x509.CertificateBuilder().subject_name(who).issuer_name(who).public_key(key.public_key())
    built = built.serial_number(x509.random_serial_number())
    built = built.not_valid_before(now - datetime.timedelta(days=30)).not_valid_after(now + datetime.timedelta(days=3650))
    root = etree.fromstring(xml.encode())
    content = next(root.iter("{*}ExtensionContent"))
    etree.SubElement(content, "{http://www.w3.org/2000/09/xmldsig#}Signature", Id="placeholder", nsmap={"ds": "http://www.w3.org/2000/09/xmldsig#"})
    signer = XAdESSigner(
        signature_algorithm=SignatureMethod.RSA_SHA256,
        digest_algorithm=DigestAlgorithm.SHA256,
        c14n_algorithm=CanonicalizationMethod.CANONICAL_XML_1_0,
        claimed_roles=["Supplier"],
    )
    signed = signer.sign(root, key=key, cert=[built.sign(key, hashes.SHA256())])
    return etree.tostring(signed.getroottree(), encoding="UTF-8", xml_declaration=True).decode()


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
    signed = sign(sound, "ÖRNEK DEĞİRMEN GIDA SAN. VE TİC. LTD. ŞTİ.", "1234567890")
    save("fatura.xml", signed)
    save("oynanmis.xml", signed.replace(IBAN, OTHER))
    wrong = invoice(
        "ORN2026000000002", "e1f7a2b8-6c3d-4e59-8a70-b94d15c6f283", "2026-12-29", "Örnek belgedir, mali değeri yoktur.",
        seller + buyer.replace("10000000146", "10000000147"),
        [("Zeytinyağı, 5 litre", 6, "C62", 1450, 1), ("Cam şişe, 1 litre", 24, "C62", 38, 20)],
        IBAN.replace("7864", "7846"),
    )
    wrong = wrong.replace('unitCode="C62">6<', 'unitCode="C62">5<').replace("<cbc:Percent>20<", "<cbc:Percent>18<")
    save("hatali.xml", declaration + wrong)


if __name__ == "__main__":
    main()
