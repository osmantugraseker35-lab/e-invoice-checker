# E-Invoice Checker

**[Open in the browser](https://osmantugraseker35-lab.github.io/e-invoice-checker/)** · [Türkçe](#suret) · [Turkish page](https://osmantugraseker35-lab.github.io/e-invoice-checker/?lang=tr)

Windows: [download e-invoice-checker.exe](https://github.com/osmantugraseker35-lab/e-invoice-checker/releases/latest/download/e-invoice-checker.exe). No installer, works offline, needs WebView2. The file is unsigned, so Windows warns on first run. It checks GitHub for a new version at startup and updates itself.

**Still on `suret.exe` (1.2.0 or older)?** Download `e-invoice-checker.exe` once by hand. Those versions cannot update themselves after the rename. Your settings are kept.

Opens Turkish e-invoice files (UBL-TR XML) in the browser, renders them with their embedded XSLT, and checks totals, tax numbers, IBAN and the XAdES signature, including the certificate chain and the revocation lists of the Turkish authorities. Several invoices can be exported to Excel. Nothing is uploaded. The XSLT 1.0 engine is written from scratch because Chrome dropped its own.

It also warns, without calling the invoice faulty, when a well-known product (bread, milk, diapers and a few others) carries a rate other than the one in the official lists, and when one seller charges the same product at two different rates. The list is in `src/oranlar.ts` with its source and date. It only reads the product name, stays quiet when unsure, and is not tax advice.

The page and the app open in English; the button next to the theme switch changes to Turkish. The command line tool speaks Turkish.

---

# suret

e-Fatura, e-Arşiv ve e-İrsaliye XML'ini tarayıcıda açar. Tutarları, VKN ve TCKN'yi, IBAN'ı ve elektronik imzayı denetler. Dosya bilgisayardan çıkmaz. Tarayıcıdaki sertifika denetimi OpenSSL WebAssembly kullanır.

**[Tarayıcıda aç](https://osmantugraseker35-lab.github.io/e-invoice-checker/?lang=tr)**

![IBAN'ı imzadan sonra değiştirilmiş örnek fatura](docs/sayfa.png)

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
suret ocak/ --cevrimdisi      iptal listelerini indirmez
```

```
$ suret hatali.xml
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
