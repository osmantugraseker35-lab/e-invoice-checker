/**
 * Ürün adından beklenen KDV oranı. Yalnızca resmî listede açıkça yeri olan ve adı karışmayan ürünler.
 * Yenilerken `LIST_DATE` alanını da değiştirin.
 *
 * Kaynak: 2007/13033 sayılı Kararın eki listeler, Gelir İdaresi'nin yayımladığı güncel metin
 * https://cdn.gib.gov.tr/api/gibportal-file/file/getFileResources?objectKey=arsiv%2Fyardim-merkezi%2Fyararli-bilgiler%2Fkdv-oranlari.pdf
 */

export interface Group {
  /** Uyarının başındaki ad. */
  label: string;
  rate: number;
  /** Bu tarihten önceki faturada susulur. */
  from: string;
  source: string;
  /** Uyarı vermeyen öteki oranlar. */
  accepts?: number[];
  /** Ürün adı bunlardan biri olmalı. */
  names: string[];
  /** Adın yanında durabilen sözcükler. Başka bir sözcük varsa ürün tanınmaz. */
  words?: string[];
}

export const LIST_DATE = '2026-12-31';

/** Genel ya da indirimli oranların değiştiği günler. Arasında biri bulunan iki fatura karşılaştırılmaz. */
export const CHANGES = ['2023-07-10', '2024-11-15'];

// Lokanta ve benzeri yerlerin yemek hizmeti %10 (10 Temmuz 2023 öncesinde %8), bu yüzden gıdada o oranlara ses çıkmaz.
const food = (label: string, chapter: string, names: string[], words: string[] = []): Group => ({
  label,
  rate: 1,
  from: '2022-02-14',
  source: `(I) sayılı liste, gıda maddeleri, ${chapter}. fasıl`,
  accepts: [8, 10],
  names,
  words: ['taze', ...words],
});

const goods = (label: string, row: string, names: string[], words: string[] = []): Group => ({ label, rate: 10, from: '2023-07-10', source: `(II) sayılı liste, ${row}. sıra`, names, words });

const FAT = ['tam', 'yağlı', 'yarım', 'az', 'yağsız', 'laktozsuz'];

export const GROUPS: Group[] = [
  food('Ekmek', '19', ['ekmek', 'ekmeği'], ['tam', 'buğday', 'çavdar', 'kepekli', 'beyaz', 'köy', 'dilimli', 'somun', 'ekşi', 'mayalı', 'yulaf']),
  food('Un', '11', ['un', 'buğday unu'], ['tam', 'beyaz', 'ekmeklik', 'baklavalık', 'böreklik', 'kepekli']),
  food('Süt', '4', ['süt', 'inek sütü', 'keçi sütü'], [...FAT, 'günlük', 'pastörize', 'uht']),
  food('Yoğurt', '4', ['yoğurt', 'yoğurdu'], [...FAT, 'süzme', 'kaymaklı', 'köy', 'inek', 'manda']),
  food('Peynir', '4', ['peynir', 'beyaz peynir', 'kaşar peyniri', 'tulum peyniri', 'lor peyniri'], [...FAT, 'eski', 'inek', 'koyun', 'keçi', 'dilimli']),
  food('Tereyağı', '4', ['tereyağı', 'tereyağ'], ['köy', 'tuzlu', 'tuzsuz']),
  food('Yumurta', '4', ['yumurta', 'tavuk yumurtası'], ['köy', 'gezen', 'büyük', 'orta', 'boy', 'l', 'm']),
  food('Sıvı yağ', '15', ['zeytinyağı', 'ayçiçek yağı', 'mısırözü yağı'], ['sızma', 'naturel', 'riviera', 'rafine', 'soğuk', 'sıkım']),
  food('Sebze', '7', ['domates', 'patates', 'soğan', 'salatalık', 'patlıcan'], ['kuru', 'yemeklik', 'salkım', 'sofralık']),
  food('Meyve', '8', ['elma', 'muz', 'portakal', 'mandalina', 'armut', 'limon', 'çilek'], ['yerli', 'ithal']),
  food('Bakliyat', '7', ['mercimek', 'kırmızı mercimek', 'yeşil mercimek', 'nohut', 'kuru fasulye'], ['yerli', 'ithal']),
  food('Pirinç ve bulgur', '10 ve 11', ['baldo pirinç', 'osmancık pirinç', 'pilavlık pirinç', 'bulgur', 'pilavlık bulgur'], ['yerli', 'ithal']),
  food('Şeker', '17', ['toz şeker', 'küp şeker', 'kesme şeker']),
  food('Makarna', '19', ['makarna', 'spagetti makarna', 'burgu makarna'], ['tam', 'buğday', 'fiyonk', 'boncuk']),
  goods('Diş macunu ve fırçası', '37', ['diş macunu', 'diş fırçası'], ['çocuk', 'beyazlatıcı', 'florürlü', 'yumuşak', 'orta', 'sert']),
  goods('Bebek bezi ve hijyenik ped', '38', ['bebek bezi', 'çocuk bezi', 'hijyenik ped'], ['numara', 'no', 'beden', 'mini', 'midi', 'maxi', 'junior', 'jumbo', 'gece', 'ultra']),
  goods('Kalem ve okul defteri', '14', ['kurşun kalem', 'okul defteri'], ['yaprak', 'yapraklı', 'çizgili', 'kareli']),
];
