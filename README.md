# E-Invoice Checker

Opens Turkish e-invoice XML files and checks their totals, tax numbers, IBAN and signature.

**[Open in the browser](https://osmantugraseker35-lab.github.io/e-invoice-checker/?lang=en)** · **[Download for Windows](https://github.com/osmantugraseker35-lab/e-invoice-checker/releases/latest/download/e-invoice-checker.exe)**

English · [Türkçe](#suret)

![E-Invoice Checker](docs/screenshot-en.webp)

e-Fatura, e-Arşiv and e-İrsaliye are Turkey's electronic invoice and waybill formats. An invoice is an XML file whose printed form is drawn by an XSLT template embedded in it. The checker opens it in the browser and checks amounts, tax numbers (VKN and TCKN), IBAN and the electronic signature. The file does not leave the computer. The certificate check in the browser uses OpenSSL WebAssembly.

Opening the XML in a browser used to be enough. [Chrome removed XSLT support](https://developer.chrome.com/docs/web-platform/deprecating-xslt) and Chrome 159 has no `XSLTProcessor`. The checker contains an XSLT 1.0 engine written for this and shows the invoice with its own template. If there is no template, or it fails, a built-in view is used.

The page and the app open in English; the button next to the theme switch changes to Turkish. The command line tool writes English too, and `--lang tr` switches it to Turkish.

## Download

For Windows: [e-invoice-checker.exe](https://github.com/osmantugraseker35-lab/e-invoice-checker/releases/latest/download/e-invoice-checker.exe). Download and double-click; no installation, works offline. The file is unsigned, so Windows warns on first run: choose "More info", then "Run anyway". It needs Microsoft Edge WebView2, which Windows 11 includes. It checks GitHub for a new version at startup and updates itself.

**Still on `suret.exe` (1.2.0 or older)?** Download `e-invoice-checker.exe` once by hand. Those versions cannot update themselves after the rename. Your settings are kept.

## What it checks

- **Arithmetic.** Quantity × price, discount, tax, withholding, the sum of the lines, the payable amount, the amount written in words in the note. Some sample invoices from the Revenue Administration (GİB) build the same total in different ways (such as entering the undiscounted amount as the goods total); these are not counted as errors.
- **Identity.** Check digits of VKN, TCKN and IBAN, invoice number, ETTN (the invoice's unique ID), VAT rate by date. With several files open, repeated ETTNs and numbers.
- **Signature.** The document digest, the signature value, whether the certificate was valid at signing time. Changing one digit of the IBAN after signing is visible. Elements left outside the signature, or added into it later, are reported.
- **Signer.** Whether the certificate chains to the root of one of the providers in Turkey and whether it is on the revocation list of Kamu SM, the public certification authority. An invoice signed with a self-made certificate comes out "uncertain", a signature made with a revoked seal "invalid".

Zip files and GİB envelopes are opened too. With many files you get a list; search by seller, buyer, number or date, and download the invoices and their lines as an Excel file. 1,000 invoices in an 80 MB zip are listed in 3 seconds.

## Command line

Needs Node 24 or newer.

```
npm install -g github:osmantugraseker35-lab/e-invoice-checker

suret fatura.xml              print the problems
suret ocak/ subat.zip         folders and zip files
suret ocak/ --html cikti/     write the views as HTML
suret ocak/ --json
suret ocak/ --offline         do not download revocation lists
suret fatura.xml --lang tr    the same in Turkish
```

```
$ suret hatali.xml
hatali.xml
  Invoice ORN2026000000002, ÖRNEK DEĞİRMEN GIDA SAN. VE TİC. LTD. ŞTİ., 9,881.40 TRY
  signature  unsigned
  error   Buyer: TCKN 10000000147 is not valid, the check digit is wrong
  error   IBAN: TR330006100519784657841326 is not valid, ask the seller before paying
  error   line 1: amount is written as 8,700.00, the calculation gives 7,250.00
  ...
```

Here the file is unsigned, the buyer's TCKN and the IBAN are invalid, and line 1 states 8,700.00 where the arithmetic gives 7,250.00. The exit code is 0 with no problems, 1 if there is an error or the signature is invalid, 2 if a file could not be opened. In `--json` output the `kind`, `level` and `signature` values stay Turkish (`Fatura`, `hata`, `geçersiz`) in both languages; only the text meant for reading is translated.

As a library:

```ts
import { inspect, parse, render, signatures, transform } from 'suret';

const root = parse(await readFile('fatura.xml'));
inspect(root).findings; // [{ level: 'hata', place: 'IBAN', text: '...' }]
(await signatures(root)).every(({ valid, trusted }) => valid && trusted);
render(root).html;

transform(xslt, xml).text; // any XSLT 1.0 template
```

## Measurements

The XSLT engine is compared with libxslt and the canonical form (C14N) with libxml2. The engine Chrome removed was libxslt too.

| | compared | different |
|---|---|---|
| GİB sample invoices, 12 distinct templates | 91 | 0 |
| 15 templates from open source repositories, two invoices each | 30 | 0 |
| Random XPath expressions | 34,500 | 0 |
| Random template and document | 34,500 | 1 |
| Canonical form of random documents | 25,500 | 0 |

The template that differed asked for the length of a very large number: libxslt writes it in exponent form, the specification says it must not. The generator now avoids such numbers. There are a few more places where libxml2 and libxslt depart from the specification, and these are not generated either:

- `format-number(1.005, '0.00')` gives 1.00 in libxslt and 1.01 here. This engine looks at the number as written, so rounding of cents does not trip on the binary representation.
- The `*//x` pattern also matches the document element in libxslt.
- `//..` and `following` starting from an attribute skip some nodes in libxml2.

Signature verification was tested with RSA and ECDSA signatures made with [signxml](https://github.com/XML-Security/signxml): all 1,419 signed documents were found valid and all 2,838 copies broken in a single place were caught.

In most of the signed samples GİB publishes the document digest does not match, and it does not match when computed with libxml2 either. Those samples appear to have been edited by hand after signing.

## Certificates

Roots come from [Kamu SM's certificate store](http://depo.kamusm.gov.tr/) and are refreshed with `kokler.py`. The store has the roots of all providers and Kamu SM's subordinate roots.

Kamu SM's store does not allow downloads from a browser. Revocation lists are copied next to the page twice a day, and the browser downloads the whole list and searches it. Which certificate was looked up is told to no one. Kamu SM signs the list, and that signature is checked in the browser too. The command line fetches the list from Kamu SM directly.

All entries in the 11 lists Kamu SM publishes match what Python's cryptography library reads from them.

## Security

The invoice's template and the script inside it are someone else's code. The script is not disabled, so that the one drawing the QR code can run, but it runs in a frame on a separate origin with the network off: it cannot reach the page, other invoices or the internet. The page itself can only load its own files, by Content-Security-Policy.

In the saved view (Download HTML, `--html`) scripts do not run and no requests go out. In the page the QR code drawn by the script is saved as an image; the command line does not run scripts, so it cannot draw it.

Reading, checking and rendering run in a separate worker with a time limit. A template that never ends, or a heavy XPath put into a signature, does not freeze the page; it is dropped after 15 seconds.

## Written and applied rates

If the amount charged does not match the VAT rate written, one sentence at the top of the page says so, for example that 20% VAT is written but 21% was charged, 10.00 TL too much. The difference appears in the list.

Line and document level taxes, withholdings, discounts and surcharges are checked. For example, if 20% is written on a base of 1,000 TL and 210 TL is calculated, it is shown as 21% actual, 200 TL expected and 10 TL too much. The difference belongs to that item. Do not add line and document warnings together.

A discount or surcharge multiplier of 0.05 is read as 5%. For a fixed per-unit tax the quantity is multiplied by the unit amount. A tolerance of 0.011 is used for rounding. If the base is missing, simple cases get an estimate from the net amount. Compound taxes, special bases and withholding refunds need a separate look. This check shows arithmetic consistency within the XML.

## Doubtful rate warnings

Two more warnings are given. Both are only warnings: the document is not counted as faulty because of them and they are not binding.

- **Rate by product name.** "Bread usually has 1% VAT, this says 20%. Check it." Recognised products: bread, flour, milk, yoghurt, cheese, butter, eggs, olive and sunflower oil, the main vegetables and fruit, pulses, rice, bulgur, sugar, pasta (1%); toothpaste and toothbrush, nappies, sanitary pads, pencils, school notebooks (10%). The list is in [`src/oranlar.ts`](src/oranlar.ts) with its source and date. Invoices before 14 February 2022 for food and 10 July 2023 for the rest are not checked.
- **Same product, different rate.** If one seller charges the same product code (or else the same name) at two different rates, it is shown, across invoices opened together or across lines of one invoice. Two invoices with a general rate change between them, or reaching back before 10 July 2023, are not compared.

Only invoices of type `SATIS` (sale) are looked at; exemption, withholding, return, export, special base and 0% lines are left alone.

What it cannot know: what the product really is (it reads only the name, and stays quiet if the name has one word it does not recognise), whether the sale was in a restaurant or wholesale (which is why 8% and 10% on food raise nothing), rates changed later. Your accountant decides which rate is right.

## Providers not on the list

If the certificate issuer is not recognised, a **Certificate check** section opens under the document. There you choose a trusted root certificate that you have verified yourself, intermediates if needed, and current revocation lists (CRL) for the chain. DER and PEM files are accepted. Certificates from the invoice are only candidates for intermediates. The chosen root and lists are also used for documents you open later in the same tab.

The check runs for the document on screen. The findings column of CSV and Excel reports marks checks that were not completed. OpenSSL verifies the chain against the chosen root at today's date and checks the signed revocation lists along the chain. Missing, broken or expired lists show the status as unknown. Check with the provider that the lists are the latest ones. Online OCSP, historical revocation, qualified provider status and timestamp verification are not done.

## Limits

- Expired certificates are dropped from revocation lists. Revocation cannot be checked on old invoices, and this is stated.
- New subordinate roots of providers other than Kamu SM are not in the store. A document signed with an e-signature from e-Güven, TÜRKTRUST and the like that does not carry its subordinate root comes out "uncertain" and revocation is not checked. Financial seals do not have this problem.
- The signing time is written by the signer; timestamps are not checked. If the certificate was revoked after signing, the document counts as valid but you are told. If the reason was a stolen key, or no signing time is written and the certificate has expired, the result is "uncertain".
- A signature made with a certificate issued for a server, code signing, timestamping or revocation queries counts as invalid.
- Whether the VKN really belongs to that company, or whether the invoice reached GİB, cannot be known.
- Not all of GİB's schema and schematron rules are checked, only those listed above.
- XSLT 2.0 templates do not run. External DTDs and files pulled from the network with `xsl:import` are not loaded.

## Development

```
npm install
npm test
npm run sayfa -- --izle                      demo page, localhost:5210

uv run karsilastir/rastgele.py 3000 1        against libxslt, starting from seed 1
uv run karsilastir/kanonik.py 3000 1
uv run karsilastir/imza.py 300 1
uv run karsilastir/dosyalar.py sablonlar/ fatura.xml
```

The invoices under `ornek/` are made up; `ornek/uret.py` generates them.

MIT license.

## Disclaimer

Software, models and documents may contain errors. Verify results and back up your data before important operations. To the extent permitted by applicable law, I accept no liability for wrong calculations, incomplete or incorrect results, data loss, user mistakes or other damage that may arise from using this material.

---

# suret

e-Fatura XML dosyalarını açıp tutarlarını, vergi numaralarını, IBAN ve imzalarını denetler.

**[Tarayıcıda aç](https://osmantugraseker35-lab.github.io/e-invoice-checker/?lang=tr)** · **[Windows için indir](https://github.com/osmantugraseker35-lab/e-invoice-checker/releases/latest/download/e-invoice-checker.exe)**

[English](#e-invoice-checker) · Türkçe

![E-Invoice Checker, Türkçe arayüz](docs/screenshot-tr.webp)

e-Fatura, e-Arşiv ve e-İrsaliye XML'ini tarayıcıda açar. Tutarları, VKN ve TCKN'yi, IBAN'ı ve elektronik imzayı denetler. Dosya bilgisayardan çıkmaz. Tarayıcıdaki sertifika denetimi OpenSSL WebAssembly kullanır.

e-Fatura bir XML dosyasıdır, kâğıt hâli içine gömülü bir XSLT şablonuyla çizilir. Eskiden XML'i tarayıcıda açmak yetiyordu. [Chrome XSLT desteğini kaldırdı](https://developer.chrome.com/docs/web-platform/deprecating-xslt), Chrome 159'da `XSLTProcessor` yok. suret'in içinde bu iş için yazılmış bir XSLT 1.0 motoru var, faturayı kendi şablonuyla gösterir. Şablon yoksa ya da çalışmazsa kendi görünümünü kullanır.

## İndir

Windows için [e-invoice-checker.exe](https://github.com/osmantugraseker35-lab/e-invoice-checker/releases/latest/download/e-invoice-checker.exe): indirip çift tıkla, kurulum istemez, internetsiz çalışır. Dosya imzalı olmadığı için Windows ilk açılışta uyarır; "Ek bilgi", sonra "Yine de çalıştır" de. Microsoft Edge WebView2 gerekir, Windows 11'de hazır gelir. Program her açılışta yeni sürüm var mı diye GitHub'a bakar ve kendini günceller.

**Hâlâ `suret.exe` (1.2.0 ya da eskisi) kullanıyorsanız** `e-invoice-checker.exe` dosyasını bir kez elle indirin. O sürümler ad değişikliğinden sonra kendini güncelleyemiyor. Ayarlarınız kalır.

## Neye bakıyor

- **Hesap.** Miktar × fiyat, iskonto, vergi, tevkifat, satırların toplamı, ödenecek tutar, nottaki yazıyla tutar. GİB'in örneklerinde aynı toplamı ayrı yollardan kuran faturalar var (mal hizmet toplamına iskontosuz tutarı yazmak gibi), bunlar hata sayılmaz.
- **Kimlik.** VKN, TCKN ve IBAN'ın sağlama haneleri, fatura numarası, ETTN, tarihe göre KDV oranı. Birden çok dosya açılınca yinelenen ETTN ve numaralar.
- **İmza.** Belgenin özeti, imza değeri, sertifikanın imza anında geçerli olup olmadığı. İmzadan sonra IBAN'ın tek hanesi değişse görünür. İmzanın dışında bırakılmış ya da içine sonradan konmuş öğe varsa söylenir.
- **İmzalayan.** Sertifikanın Türkiye'deki sağlayıcılardan birinin köküne bağlanıp bağlanmadığı ve Kamu SM'nin iptal listesinde olup olmadığı. Kendi ürettiği sertifikayla imzalayanın faturası "belirsiz", iptal edilmiş mühürle atılan imza "geçersiz" çıkar.

Zip ve GİB zarfı içindekiler de açılır. Çok dosyada liste çıkar; satıcı, alıcı, numara ya da tarihle aranır, faturalar ve kalemleri Excel dosyası olarak iner. 80 MB'lık bir zip'teki 1.000 fatura 3 saniyede listeleniyor.

## Komut satırı

Node 24 ya da yenisi gerekir.

```
npm install -g github:osmantugraseker35-lab/e-invoice-checker

suret fatura.xml              sorunları yazar
suret ocak/ subat.zip         klasör ve zip
suret ocak/ --html cikti/     görünümleri HTML olarak yazar
suret ocak/ --json
suret ocak/ --offline         iptal listelerini indirmez
suret fatura.xml --lang tr    Türkçe yazar
```

Komut satırı İngilizce yazar, `--lang tr` ile Türkçeye geçer:

```
$ suret hatali.xml --lang tr
hatali.xml
  Fatura ORN2026000000002, ÖRNEK DEĞİRMEN GIDA SAN. VE TİC. LTD. ŞTİ., 9.881,40 TRY
  imza   imzasız
  hata   Alıcı: TCKN 10000000147 geçerli değil, son hanesi tutmuyor
  hata   IBAN: TR330006100519784657841326 geçerli değil, ödeme yapmadan önce satıcıya sorun
  hata   1. satır: tutar 8.700,00 yazılmış, hesaba göre 7.250,00
  ...
```

Çıkış kodu sorun yoksa 0, hata varsa ya da imza geçersizse 1, açılamayan dosya varsa 2.

Kütüphane olarak:

```ts
import { inspect, parse, render, signatures, transform } from 'suret';

const root = parse(await readFile('fatura.xml'));
inspect(root).findings; // [{ level: 'hata', place: 'IBAN', text: '...' }]
(await signatures(root)).every(({ valid, trusted }) => valid && trusted);
render(root).html;

transform(xslt, xml).text; // herhangi bir XSLT 1.0 şablonu
```

## Ölçümler

XSLT motoru libxslt ile, kanonik biçim (C14N) libxml2 ile karşılaştırılıyor. Chrome'un kaldırdığı motor da libxslt'ydi.

| | karşılaştırılan | farklı |
|---|---|---|
| GİB'in örnek faturaları, 12 ayrı şablon | 91 | 0 |
| Açık kaynak depolardan 15 şablon, ikişer faturayla | 30 | 0 |
| Rastgele XPath ifadesi | 34.500 | 0 |
| Rastgele şablon ve belge | 34.500 | 1 |
| Rastgele belgenin kanonik biçimi | 25.500 | 0 |

Farklı çıkan şablon çok büyük bir sayının uzunluğunu soruyordu: libxslt onu üslü yazıyor, belirtim üslü yazılmaz diyor. Üretici artık böyle sayılardan kaçınıyor. libxml2 ve libxslt'nin belirtimden ayrıldığı birkaç yer daha var, onlar da üretilmiyor:

- `format-number(1.005, '0.00')` libxslt'de 1.00, suret'te 1.01. suret sayının yazılan hâline bakar, kuruş yuvarlaması ikili gösterime takılmaz.
- `*//x` örüntüsü libxslt'de belgenin kök öğesiyle de eşleşir.
- `//..` ve öznitelikten başlayan `following` libxml2'de bazı düğümleri atlar.

İmza doğrulaması [signxml](https://github.com/XML-Security/signxml) ile atılmış RSA ve ECDSA imzalarla sınandı: 1.419 imzalı belgenin hepsi geçerli bulundu, tek yeri bozulmuş 2.838 kopyanın hepsi yakalandı.

GİB'in yayımladığı imzalı örneklerin çoğunda belge özeti tutmuyor, libxml2 ile hesaplayınca da tutmuyor. O örnekler imzalandıktan sonra elle düzeltilmiş görünüyor.

## Sertifikalar

Kökler [Kamu SM'nin sertifika deposundan](http://depo.kamusm.gov.tr/) alındı, `kokler.py` ile yenilenir. Depoda bütün sağlayıcıların kökleri, Kamu SM'nin alt kökleri var.

Kamu SM'nin deposu tarayıcıdan indirmeye izin vermiyor. İptal listeleri günde iki kez sayfanın yanına kopyalanır, tarayıcı listenin tamamını indirip içinde arar. Hangi sertifikaya bakıldığı kimseye gitmez. Listeyi Kamu SM imzalar, imzası tarayıcıda da denetlenir. Komut satırı listeyi doğrudan Kamu SM'den alır.

Kamu SM'nin yayımladığı 11 listedeki bütün kayıtlar, Python'un cryptography kitaplığıyla okununca çıkanlarla aynı.

## Güvenlik

Faturanın şablonu ve içindeki betik başkasının kodudur. Karekodu çizen betik çalışsın diye kapatılmaz, ama ayrı bir kökende, ağ bağlantısı kapalı bir çerçevede çalışır: sayfaya, öteki faturalara ve internete erişemez. Sayfanın kendisi de Content-Security-Policy ile yalnızca kendi dosyalarını yükleyebilir.

Saklanan görünümde (HTML indir, `--html`) betik çalışmaz, dışarıya istek çıkmaz. Sayfada betiğin çizdiği karekod resim olarak kaydedilir; komut satırı betik çalıştırmadığı için onu çizemez.

Okuma, denetim ve çizim süre sınırıyla ayrı bir iş parçacığında yapılır. Bitmeyen bir şablon ya da imzaya konmuş ağır bir XPath sayfayı kilitlemez, 15 saniye sonra bırakılır.

## Yazılan ve uygulanan oranlar

Yazılan KDV oranıyla kesilen tutar tutmuyorsa sayfanın üstünde tek cümleyle söylenir: "%20 KDV yazıyor ama %21 kesilmiş: 10,00 TL fazla". Listede fark tutarı görünür.

Suret satır ve belge düzeyindeki vergileri, tevkifatları, iskontoları ve ek ücretleri denetler. Örneğin 1.000 TL matrahta %20 yazıp 210 TL hesaplanmışsa karşılığı %21, beklenen 200 TL ve fark 10 TL fazla olarak gösterilir. Fark o kaleme aittir. Satır ve belge uyarılarını birbirine eklemeyin.

İskonto ve ek ücret çarpanı 0,05 ise oran %5 kabul edilir. Birim başına sabit vergi için miktar ile birim tutar çarpılır. Kuruş yuvarlamaları için 0,011 tolerans kullanılır. Matrah eksikse basit işlemlerde net tutar üzerinden tahmin belirtilir. Birleşik vergiler, özel matrah ve tevkifat iadesi ayrıca incelenmelidir. Bu kontrol XML içindeki aritmetik uyumu gösterir.

## Şüpheli oran uyarıları

İki uyarı daha verilir. İkisi de "uyarı"dır, belge bunlar yüzünden sorunlu sayılmaz ve bağlayıcı değildir.

- **Ürün adına göre oran.** "Ekmek genelde %1 KDV'li, burada %20 yazıyor. Kontrol et." Tanınan ürünler: ekmek, un, süt, yoğurt, peynir, tereyağı, yumurta, zeytinyağı ve ayçiçek yağı, başlıca sebze ve meyveler, bakliyat, pirinç, bulgur, şeker, makarna (%1); diş macunu ve fırçası, bebek bezi, hijyenik ped, kurşun kalem, okul defteri (%10). Liste [`src/oranlar.ts`](src/oranlar.ts) dosyasında, kaynağı ve tarihiyle. Gıdada 14 Şubat 2022, öbürlerinde 10 Temmuz 2023 öncesi faturaya bakılmaz.
- **Aynı ürün, farklı oran.** Aynı satıcının aynı ürün kodu (yoksa aynı adı) iki ayrı oranla kesilmişse, birlikte açılan faturalarda ya da tek faturanın satırlarında gösterilir. Arada genel bir oran değişikliği olan ya da 10 Temmuz 2023 öncesine uzanan iki fatura karşılaştırılmaz.

Yalnızca `SATIS` tipi faturalara bakılır; istisna, tevkifat, iade, ihracat, özel matrah ve %0 satırlarda susulur.

Bilemedikleri: ürünün gerçekte ne olduğunu (yalnızca adı okur, adda tanımadığı tek bir sözcük varsa susar), satışın lokantada ya da toptan yapıldığını (gıdada %8 ve %10'a bu yüzden ses çıkmaz), sonradan değişen oranları. Hangi oranın doğru olduğuna mali müşaviriniz karar verir.

## Listede olmayan sağlayıcı

Sertifikayı veren tanınmıyorsa belgenin altında **Sertifika denetimi** bölümü açılır. Burada bağımsız olarak doğruladığınız güvenilir kök sertifikayı, gerekirse ara sertifikaları ve zincirin güncel iptal listelerini (SİL / CRL) seçin. DER ve PEM dosyaları kabul edilir. Faturadan gelen sertifikalar yalnızca ara sertifika adayıdır. Kök ve liste seçimi aynı sekmede açtığınız sonraki belgeler için de kullanılır.

Denetim o anda görüntülediğiniz belge için çalışır. CSV ve Excel raporlarının Bulgular sütununda tamamlanmayan denetimler işaretlenir. OpenSSL zinciri bugünün tarihinde seçilen köke göre doğrular ve imzalı iptal listelerini zincir boyunca denetler. Eksik, bozuk veya süresi dolmuş listelerde durum bilinmiyor olarak gösterilir. Listelerin en son yayımlanan sürüm olup olmadığını sağlayıcıdan kontrol edin. Çevrimiçi OCSP, tarihsel iptal kontrolü, yetkili hizmet sağlayıcı statüsü ve zaman damgası doğrulaması yapılmaz.

## Sınırlar

- Süresi dolan sertifikalar iptal listelerinden çıkarılır. Eski faturalarda iptale bakılamaz, bu ayrıca yazılır.
- Kamu SM dışındaki sağlayıcıların yeni alt kökleri depoda yok. e-Güven, TÜRKTRUST gibi bir e-imzayla imzalanan belge alt kökü yanında getirmiyorsa "belirsiz" çıkar, iptaline bakılmaz. Mali mühürde bu sorun yok.
- İmza zamanını imzalayan kendisi yazar, zaman damgası denetlenmez. Sertifika imzadan sonra iptal edilmişse belge geçerli sayılır ama söylenir. İptal nedeni anahtarın çalınmasıysa, ya da imza zamanı yazılmamışken sertifikanın süresi dolmuşsa sonuç "belirsiz" olur.
- Sunucu, yazılım imzalama, zaman damgası ya da iptal sorgusu için verilmiş sertifikayla atılan imza geçersiz sayılır.
- VKN'nin gerçekten o firmaya ait olduğu, faturanın GİB'e ulaşıp ulaşmadığı bilinemez.
- GİB'in şema ve schematron kurallarının tamamı değil, yukarıda sayılanlar denetlenir.
- XSLT 2.0 şablonları çalışmaz. Dış DTD ve `xsl:import` ile ağdan çağrılan dosyalar yüklenmez.

## Geliştirme

```
npm install
npm test
npm run sayfa -- --izle                      deneme sayfası, localhost:5210

uv run karsilastir/rastgele.py 3000 1        libxslt ile, 1. tohumdan başlayarak
uv run karsilastir/kanonik.py 3000 1
uv run karsilastir/imza.py 300 1
uv run karsilastir/dosyalar.py sablonlar/ fatura.xml
```

`ornek/` altındaki faturalar uydurmadır, `ornek/uret.py` üretir.

MIT lisanslı.

## Sorumluluk reddi

Yazılımlar, maketler ve belgeler hata içerebilir. Önemli işlemlerden önce sonuçları doğrulayın ve verilerinizi yedekleyin. Hatalı hesaplama, eksik veya yanlış sonuç, veri kaybı, kullanım hatası ya da bu içeriklerin kullanımından doğabilecek diğer zararlar için yürürlükteki hukukun izin verdiği ölçüde hiçbir sorumluluk kabul etmiyorum.
