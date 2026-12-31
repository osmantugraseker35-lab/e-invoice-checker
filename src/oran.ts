import { CHANGES, GROUPS, type Group } from './oranlar.ts';
import { t, tx } from './dil.ts';

const UNITS = 'kg|gr|g|gram|lt|litre|l|ml|cl';
/** Miktar yazıldıysa yanında durabilen ambalaj sözcükleri. Miktarsız "süt şişe" boş şişe de olabilir. */
const PACKS = ['paket', 'çuval', 'şişe', 'koli', 'kutu', 'teneke', 'kavanoz', 'demet'];
const ALWAYS = ['kg', 'adet', 'lt', 'litre'];
const AMOUNT = new RegExp(`%?\\d+(?:[.,]\\d+)?\\s*(?:(?:['’]?(?:lu|lü|li|lı)|${UNITS})(?![\\p{L}]))?`, 'gu');

export function plainName(name: string): string {
  return name.toLocaleLowerCase('tr').replace(/[^\p{L}\p{N}%]+/gu, ' ').trim();
}

/** Ad tek bir gruba açıkça uyuyorsa o grup. Tanınmayan tek bir sözcük bile varsa ürün tanınmaz. */
export function groupOf(name: string): Group | undefined {
  const lower = name.toLocaleLowerCase('tr');
  const counted = /\d/.test(lower);
  const words = plainName(lower.replace(AMOUNT, ' '))
    .split(' ')
    .filter((word) => word && word !== 'x' && !ALWAYS.includes(word) && !(counted && PACKS.includes(word)));
  const found = GROUPS.filter((group) =>
    group.names.some((head) => {
      const parts = head.split(' ');
      const at = words.findIndex((_, start) => parts.every((part, i) => words[start + i] === part));
      return at >= 0 && words.toSpliced(at, parts.length).every((word) => group.words?.includes(word));
    }),
  );
  return found.length === 1 ? found[0] : undefined;
}

/** Faturanın, oranı karşılaştırılabilen bir satırı. */
export interface Sold {
  /** Ürün kodu, yoksa sadeleştirilmiş ad. */
  key: string;
  name: string;
  rate: number;
  line: number;
}

/** Ürünün adına göre beklenen orandan farklı yazılan satırlar, grup ve oran başına tek cümle. */
export function unusualRates(sold: Sold[], date: string): { place: string; text: string }[] {
  const odd = sold.flatMap((one) => {
    const group = groupOf(one.name);
    if (!group || date.slice(0, 10) < group.from || one.rate === group.rate || group.accepts?.includes(one.rate)) return [];
    return [{ ...one, group }];
  });
  return [...Map.groupBy(odd, ({ group, rate }) => `${group.label} ${rate}`).values()].map((same) => {
    const { group, rate, line } = same[0]!;
    return {
      place: same.length === 1 ? t`${line}. satır` : t`${same.length} satır`,
      text: t`${tx(group.label)} genelde %${group.rate} KDV'li, burada %${rate} yazıyor. Kontrol et.`,
    };
  });
}

/** İki tarih arasında resmî bir oran değişikliği olabilir mi. İlk değişiklikten öncesi karşılaştırılmaz. */
export function comparable(a: string, b: string): boolean {
  const era = (date: string) => CHANGES.filter((change) => change <= date.slice(0, 10)).length;
  return era(a) > 0 && era(a) === era(b);
}
