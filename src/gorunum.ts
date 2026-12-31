/** Belgenin kendi görünüm şablonu yoksa kullanılır. */
export const VIEW = `<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="1.0"
    xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
    xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"
    exclude-result-prefixes="cac cbc">
  <xsl:output method="html" encoding="UTF-8" doctype-system="about:legacy-compat"/>
  <xsl:decimal-format name="tr" decimal-separator="," grouping-separator="." NaN=""/>

  <xsl:variable name="para" select="/*/cbc:DocumentCurrencyCode"/>
  <xsl:variable name="satirlar" select="/*/cac:InvoiceLine | /*/cac:CreditNoteLine | /*/cac:DespatchLine"/>

  <xsl:template match="/">
    <html lang="tr">
      <head>
        <title><xsl:value-of select="/*/cbc:ID"/></title>
        <style>
          body { max-width: 760px; margin: 0 auto; padding: 44px 40px; color: #1c1c1a; font: 13px/1.5 "Segoe UI", "Helvetica Neue", Arial, sans-serif; }
          h1 { margin: 0; font-size: 21px; font-weight: 600; }
          h2 { margin: 0 0 4px; font-size: 13px; font-weight: 600; }
          p { margin: 0; }
          header, .taraflar { display: flex; justify-content: space-between; gap: 40px; }
          .taraflar { margin: 34px 0 30px; }
          .taraflar > div { flex: 1; }
          header table { border-spacing: 0; }
          header td { padding: 0 0 0 18px; vertical-align: top; }
          header td + td { overflow-wrap: anywhere; max-width: 250px; }
          .ad { font-size: 15px; }
          .satirlar { width: 100%; border-collapse: collapse; }
          .satirlar th { padding: 6px 8px; border-bottom: 2px solid; text-align: left; font-weight: 600; }
          .satirlar td { padding: 7px 8px; border-bottom: 1px solid #d8d6cf; vertical-align: top; }
          .satirlar th:first-child, .satirlar td:first-child { padding-left: 0; }
          .satirlar th:last-child, .satirlar td:last-child { padding-right: 0; }
          .satirlar .sayi, .toplam td + td { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
          .aciklama { color: #5d5b54; }
          .toplam { margin: 14px 0 0 auto; border-spacing: 0; }
          .toplam td { padding: 3px 0; }
          .toplam td + td { padding-left: 34px; }
          .toplam .odenecek td { padding-top: 9px; font-size: 16px; font-weight: 600; }
          .notlar { margin-top: 32px; }
          .notlar p + p { margin-top: 5px; }
          @media print { body { padding: 0; } }
        </style>
      </head>
      <body>
        <header>
          <h1>
            <xsl:choose>
              <xsl:when test="local-name(/*) = 'DespatchAdvice'">e-İrsaliye</xsl:when>
              <xsl:when test="local-name(/*) = 'ReceiptAdvice'">e-İrsaliye yanıtı</xsl:when>
              <xsl:when test="local-name(/*) = 'ApplicationResponse'">Uygulama yanıtı</xsl:when>
              <xsl:when test="local-name(/*) = 'CreditNote'">e-Müstahsil makbuzu</xsl:when>
              <xsl:when test="/*/cbc:ProfileID = 'EARSIVFATURA'">e-Arşiv fatura</xsl:when>
              <xsl:otherwise>e-Fatura</xsl:otherwise>
            </xsl:choose>
          </h1>
          <table>
            <xsl:call-template name="bilgi"><xsl:with-param name="ad" select="'No'"/><xsl:with-param name="deger" select="/*/cbc:ID"/></xsl:call-template>
            <xsl:call-template name="bilgi">
              <xsl:with-param name="ad" select="'Tarih'"/>
              <xsl:with-param name="deger"><xsl:call-template name="tarih"><xsl:with-param name="tarih" select="/*/cbc:IssueDate"/></xsl:call-template><xsl:value-of select="concat(' ', substring(/*/cbc:IssueTime, 1, 5))"/></xsl:with-param>
            </xsl:call-template>
            <xsl:call-template name="bilgi"><xsl:with-param name="ad" select="'Tip'"/><xsl:with-param name="deger" select="/*/cbc:InvoiceTypeCode | /*/cbc:CreditNoteTypeCode | /*/cbc:DespatchAdviceTypeCode"/></xsl:call-template>
            <xsl:call-template name="bilgi"><xsl:with-param name="ad" select="'Senaryo'"/><xsl:with-param name="deger" select="/*/cbc:ProfileID"/></xsl:call-template>
            <xsl:call-template name="bilgi"><xsl:with-param name="ad" select="'ETTN'"/><xsl:with-param name="deger" select="/*/cbc:UUID"/></xsl:call-template>
            <xsl:call-template name="bilgi"><xsl:with-param name="ad" select="'Sipariş'"/><xsl:with-param name="deger" select="/*/cac:OrderReference/cbc:ID"/></xsl:call-template>
          </table>
        </header>

        <div class="taraflar">
          <xsl:apply-templates select="/*/cac:AccountingSupplierParty/cac:Party | /*/cac:DespatchSupplierParty/cac:Party | /*/cac:SenderParty"><xsl:with-param name="baslik" select="'Satıcı'"/></xsl:apply-templates>
          <xsl:apply-templates select="/*/cac:AccountingCustomerParty/cac:Party | /*/cac:DeliveryCustomerParty/cac:Party | /*/cac:ReceiverParty"><xsl:with-param name="baslik" select="'Alıcı'"/></xsl:apply-templates>
        </div>

        <xsl:if test="$satirlar">
          <table class="satirlar">
            <thead>
              <tr>
                <th>Mal ya da hizmet</th>
                <th class="sayi">Miktar</th>
                <xsl:if test="$satirlar/cac:Price">
                  <th class="sayi">Birim fiyat</th>
                  <xsl:if test="$satirlar/cac:AllowanceCharge/cbc:Amount != 0"><th class="sayi">İskonto</th></xsl:if>
                  <th class="sayi">KDV</th>
                  <th class="sayi">Tutar</th>
                </xsl:if>
              </tr>
            </thead>
            <tbody><xsl:apply-templates select="$satirlar"/></tbody>
          </table>
        </xsl:if>

        <xsl:apply-templates select="/*/cac:LegalMonetaryTotal"/>
        <xsl:apply-templates select="/*/cac:DocumentResponse"/>

        <xsl:if test="/*/cbc:Note[normalize-space()] | /*/cac:PaymentMeans/cac:PayeeFinancialAccount/cbc:ID">
          <div class="notlar">
            <xsl:for-each select="/*/cbc:Note[normalize-space()]"><p><xsl:value-of select="."/></p></xsl:for-each>
            <xsl:for-each select="/*/cac:PaymentMeans/cac:PayeeFinancialAccount">
              <p>IBAN: <xsl:value-of select="cbc:ID"/><xsl:if test="cbc:PaymentNote"> (<xsl:value-of select="cbc:PaymentNote"/>)</xsl:if></p>
            </xsl:for-each>
          </div>
        </xsl:if>
      </body>
    </html>
  </xsl:template>

  <xsl:template name="bilgi">
    <xsl:param name="ad"/>
    <xsl:param name="deger"/>
    <xsl:if test="normalize-space($deger)"><tr><td><xsl:value-of select="$ad"/></td><td><xsl:value-of select="$deger"/></td></tr></xsl:if>
  </xsl:template>

  <xsl:template name="tarih">
    <xsl:param name="tarih"/>
    <xsl:if test="$tarih != ''"><xsl:value-of select="concat(substring($tarih, 9, 2), '.', substring($tarih, 6, 2), '.', substring($tarih, 1, 4))"/></xsl:if>
  </xsl:template>

  <xsl:template name="tutar">
    <xsl:param name="tutar"/>
    <xsl:value-of select="format-number($tutar, '###.##0,00', 'tr')"/>
    <xsl:choose>
      <xsl:when test="$para = 'TRY' or $para = 'TRL'"> TL</xsl:when>
      <xsl:otherwise><xsl:value-of select="concat(' ', $para)"/></xsl:otherwise>
    </xsl:choose>
  </xsl:template>

  <xsl:template match="cac:Party | cac:SenderParty | cac:ReceiverParty">
    <xsl:param name="baslik"/>
    <div>
      <h2><xsl:value-of select="$baslik"/></h2>
      <p class="ad">
        <xsl:choose>
          <xsl:when test="normalize-space(cac:PartyName/cbc:Name)"><xsl:value-of select="cac:PartyName/cbc:Name"/></xsl:when>
          <xsl:otherwise><xsl:value-of select="concat(cac:Person/cbc:FirstName, ' ', cac:Person/cbc:FamilyName)"/></xsl:otherwise>
        </xsl:choose>
      </p>
      <xsl:for-each select="cac:PostalAddress">
        <p><xsl:value-of select="normalize-space(concat(cbc:StreetName, ' ', cbc:BuildingNumber, ' ', cbc:Room))"/></p>
        <p><xsl:value-of select="normalize-space(concat(cbc:PostalZone, ' ', cbc:CitySubdivisionName, ' ', cbc:CityName))"/></p>
      </xsl:for-each>
      <xsl:for-each select="cac:PartyIdentification/cbc:ID">
        <p><xsl:value-of select="concat(@schemeID, ' ', .)"/><xsl:if test="@schemeID = 'VKN' and ../../cac:PartyTaxScheme"><xsl:value-of select="concat(', ', ../../cac:PartyTaxScheme/cac:TaxScheme/cbc:Name, ' V.D.')"/></xsl:if></p>
      </xsl:for-each>
      <xsl:for-each select="cac:Contact/cbc:Telephone | cac:Contact/cbc:ElectronicMail"><p><xsl:value-of select="."/></p></xsl:for-each>
    </div>
  </xsl:template>

  <xsl:template match="cac:InvoiceLine | cac:CreditNoteLine | cac:DespatchLine">
    <tr>
      <td>
        <xsl:value-of select="cac:Item/cbc:Name"/>
        <xsl:for-each select="cac:Item/cbc:Description | cbc:Note"><div class="aciklama"><xsl:value-of select="."/></div></xsl:for-each>
      </td>
      <td class="sayi"><xsl:apply-templates select="cbc:InvoicedQuantity | cbc:CreditedQuantity | cbc:DeliveredQuantity"/></td>
      <xsl:if test="$satirlar/cac:Price">
        <td class="sayi"><xsl:value-of select="format-number(cac:Price/cbc:PriceAmount, '###.##0,00######', 'tr')"/></td>
        <xsl:if test="$satirlar/cac:AllowanceCharge/cbc:Amount != 0">
          <td class="sayi"><xsl:if test="cac:AllowanceCharge[cbc:ChargeIndicator = 'false']/cbc:Amount != 0"><xsl:value-of select="format-number(sum(cac:AllowanceCharge[cbc:ChargeIndicator = 'false']/cbc:Amount), '###.##0,00', 'tr')"/></xsl:if></td>
        </xsl:if>
        <td class="sayi"><xsl:for-each select="cac:TaxTotal/cac:TaxSubtotal[cac:TaxCategory/cac:TaxScheme/cbc:TaxTypeCode = '0015']">%<xsl:value-of select="format-number(cbc:Percent, '0,##', 'tr')"/></xsl:for-each></td>
        <td class="sayi"><xsl:call-template name="tutar"><xsl:with-param name="tutar" select="cbc:LineExtensionAmount"/></xsl:call-template></td>
      </xsl:if>
    </tr>
  </xsl:template>

  <xsl:template match="cbc:InvoicedQuantity | cbc:CreditedQuantity | cbc:DeliveredQuantity">
    <xsl:value-of select="format-number(., '###.##0,########', 'tr')"/>
    <xsl:text> </xsl:text>
    <xsl:choose>
      <xsl:when test="@unitCode = 'C62' or @unitCode = 'NIU'">adet</xsl:when>
      <xsl:when test="@unitCode = 'KGM'">kg</xsl:when>
      <xsl:when test="@unitCode = 'GRM'">g</xsl:when>
      <xsl:when test="@unitCode = 'TNE'">ton</xsl:when>
      <xsl:when test="@unitCode = 'LTR'">litre</xsl:when>
      <xsl:when test="@unitCode = 'MTR'">m</xsl:when>
      <xsl:when test="@unitCode = 'MTK'">m²</xsl:when>
      <xsl:when test="@unitCode = 'MTQ'">m³</xsl:when>
      <xsl:when test="@unitCode = 'KWH'">kWh</xsl:when>
      <xsl:when test="@unitCode = 'HUR'">saat</xsl:when>
      <xsl:when test="@unitCode = 'DAY'">gün</xsl:when>
      <xsl:when test="@unitCode = 'MON'">ay</xsl:when>
      <xsl:when test="@unitCode = 'BX'">kutu</xsl:when>
      <xsl:when test="@unitCode = 'PA'">paket</xsl:when>
      <xsl:when test="@unitCode = 'SET'">set</xsl:when>
      <xsl:otherwise><xsl:value-of select="@unitCode"/></xsl:otherwise>
    </xsl:choose>
  </xsl:template>

  <xsl:template match="cac:LegalMonetaryTotal">
    <table class="toplam">
      <tr><td>Mal hizmet toplamı</td><td><xsl:call-template name="tutar"><xsl:with-param name="tutar" select="cbc:LineExtensionAmount"/></xsl:call-template></td></tr>
      <xsl:if test="cbc:AllowanceTotalAmount != 0"><tr><td>İskonto</td><td><xsl:call-template name="tutar"><xsl:with-param name="tutar" select="cbc:AllowanceTotalAmount"/></xsl:call-template></td></tr></xsl:if>
      <xsl:for-each select="../cac:TaxTotal/cac:TaxSubtotal">
        <tr>
          <td>
            <xsl:choose>
              <xsl:when test="cac:TaxCategory/cac:TaxScheme/cbc:TaxTypeCode = '0015'">KDV</xsl:when>
              <xsl:otherwise><xsl:value-of select="cac:TaxCategory/cac:TaxScheme/cbc:Name"/></xsl:otherwise>
            </xsl:choose>
            <xsl:if test="cbc:Percent"> %<xsl:value-of select="format-number(cbc:Percent, '0,##', 'tr')"/></xsl:if>
          </td>
          <td><xsl:call-template name="tutar"><xsl:with-param name="tutar" select="cbc:TaxAmount"/></xsl:call-template></td>
        </tr>
      </xsl:for-each>
      <tr><td>Vergiler dahil</td><td><xsl:call-template name="tutar"><xsl:with-param name="tutar" select="cbc:TaxInclusiveAmount"/></xsl:call-template></td></tr>
      <xsl:for-each select="../cac:WithholdingTaxTotal/cac:TaxSubtotal">
        <tr><td>Tevkifat %<xsl:value-of select="format-number(cbc:Percent, '0,##', 'tr')"/></td><td>-<xsl:call-template name="tutar"><xsl:with-param name="tutar" select="cbc:TaxAmount"/></xsl:call-template></td></tr>
      </xsl:for-each>
      <tr class="odenecek"><td>Ödenecek</td><td><xsl:call-template name="tutar"><xsl:with-param name="tutar" select="cbc:PayableAmount"/></xsl:call-template></td></tr>
    </table>
  </xsl:template>

  <xsl:template match="cac:DocumentResponse">
    <p><xsl:value-of select="concat(cac:DocumentReference/cbc:ID, ': ', cac:Response/cbc:ResponseCode, ' ', cac:Response/cbc:Description)"/></p>
  </xsl:template>
</xsl:stylesheet>
`;

const ENGLISH: [string, string][] = [
  ['<html lang="tr">', '<html lang="en">'],
  ["concat(substring($tarih, 9, 2), '.', substring($tarih, 6, 2), '.', substring($tarih, 1, 4))", '$tarih'],
  ['name="tr" decimal-separator="," grouping-separator="."', 'name="tr" decimal-separator="." grouping-separator=","'],
  ["'###.##0,00######'", "'###,##0.00######'"],
  ["'###.##0,00'", "'###,##0.00'"],
  ["'###.##0,########'", "'###,##0.########'"],
  ["'0,##'", "'0.##'"],
  ['>e-İrsaliye yanıtı<', '>e-Despatch response<'],
  ['>e-İrsaliye<', '>e-Despatch note<'],
  ['>Uygulama yanıtı<', '>Application response<'],
  ['>e-Müstahsil makbuzu<', '>e-Producer receipt<'],
  ['>e-Arşiv fatura<', '>e-Archive invoice<'],
  ['>e-Fatura<', '>e-Invoice<'],
  [`select="'Tarih'"`, `select="'Date'"`],
  [`select="'Tip'"`, `select="'Type'"`],
  [`select="'Senaryo'"`, `select="'Scenario'"`],
  [`select="'Sipariş'"`, `select="'Order'"`],
  [`select="'Satıcı'"`, `select="'Seller'"`],
  [`select="'Alıcı'"`, `select="'Buyer'"`],
  ['>Mal ya da hizmet<', '>Goods or service<'],
  ['>Miktar<', '>Quantity<'],
  ['>Birim fiyat<', '>Unit price<'],
  ['>İskonto<', '>Discount<'],
  ['>KDV<', '>VAT<'],
  ['>Tutar<', '>Amount<'],
  ['>%<xsl:value-of select="format-number(cbc:Percent, \'0.##\', \'tr\')"/></xsl:for-each>', '><xsl:value-of select="format-number(cbc:Percent, \'0.##\', \'tr\')"/>%</xsl:for-each>'],
  [' TL</xsl:when>', ' TRY</xsl:when>'],
  ["' V.D.'", "' tax office'"],
  ['>adet<', '>pcs<'],
  ['>saat<', '>hours<'],
  ['>gün<', '>days<'],
  ['>ay<', '>months<'],
  ['>kutu<', '>boxes<'],
  ['>paket<', '>packs<'],
  ['>Mal hizmet toplamı<', '>Goods and services<'],
  ['>Vergiler dahil<', '>Including tax<'],
  [' %<xsl:value-of select="format-number(cbc:Percent, \'0.##\', \'tr\')"/></xsl:if>', ' <xsl:value-of select="format-number(cbc:Percent, \'0.##\', \'tr\')"/>%</xsl:if>'],
  ['>Tevkifat %<xsl:value-of select="format-number(cbc:Percent, \'0.##\', \'tr\')"/><', '>Withholding <xsl:value-of select="format-number(cbc:Percent, \'0.##\', \'tr\')"/>%<'],
  ['>Ödenecek<', '>Payable<'],
];

/** Aynı görünüm, başlıkları İngilizce ve sayıları İngilizce biçimde. */
export function viewEn(): string {
  return ENGLISH.reduce((view, [from, to]) => view.replaceAll(from, to), VIEW);
}
