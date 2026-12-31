const WORDS: [string, number][] = [
  ['bir', 1],
  ['iki', 2],
  ['üç', 3],
  ['dört', 4],
  ['beş', 5],
  ['altı', 6],
  ['yedi', 7],
  ['sekiz', 8],
  ['dokuz', 9],
  ['on', 10],
  ['yirmi', 20],
  ['otuz', 30],
  ['kırk', 40],
  ['elli', 50],
  ['altmış', 60],
  ['yetmiş', 70],
  ['seksen', 80],
  ['doksan', 90],
  ['yüz', 100],
  ['bin', 1e3],
  ['milyon', 1e6],
  ['milyar', 1e9],
  ['sıfır', 0],
];

/** Büyük harf, aksan ve boşluk farklarını siler. İngilizce klavyeyle yazılan `UC`, `KIRK` ve `kirk` da tanınır. */
const plain = (text: string) =>
  text
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/[^a-z0-9ı]/g, '')
    .replaceAll('ı', 'i');

const NUMBERS = WORDS.map(([word, value]) => [plain(word), value] as const).sort(([a], [b]) => b.length - a.length);

/** Baştaki yazıyla sayı ve arkasında kalan. Yazı sayıyla başlamıyorsa `undefined`. */
function take(text: string): [value: number, rest: string] | undefined {
  let rest = text;
  let total = 0;
  let group = 0;
  let any = false;
  for (;;) {
    const found = NUMBERS.find(([word]) => rest.startsWith(word));
    if (!found) return any ? [total + group, rest] : undefined;
    const [word, value] = found;
    any = true;
    rest = rest.slice(word.length);
    if (value === 100) group = (group || 1) * 100;
    else if (value >= 1000) {
      total += (group || 1) * value;
      group = 0;
    } else group += value;
  }
}

/** "Yalnız İkiBinBeşYüz TL Elli Kuruş" gibi yazıyla tutar. Okunamayan ya da tutar olmayan yazıda `undefined`. */
export function amountInWords(note: string): number | undefined {
  const start = /yaln[ıi]z/i.exec(note.replaceAll('I', 'ı'));
  if (!start) return undefined;
  const text = plain(note.slice(start.index + start[0].length)).replace(/^ca/, '');
  const whole = take(text);
  if (!whole) return undefined;
  const unit = /^(?:turklirasi(?:dir)?|lira|tl|try|usd|eur|euro|avro|dolar|abddolari|amerikandolari|sterlin|gbp)/.exec(whole[1]);
  if (!unit) return undefined;
  const rest = whole[1].slice(unit[0].length);
  // Kuruş rakamla da yazılıyor: "Yüz TL 50 Kr."
  const digits = /^(\d{1,2})(?:kurus|krs|kr|cent|sent|penny|peni)/.exec(rest);
  if (digits) return whole[0] + Number(digits[1]) / 100;
  const part = take(rest);
  if (!part) return whole[0];
  return /^(?:kurus|krs|kr|cent|sent|penny|peni)/.test(part[1]) && part[0] < 100 ? whole[0] + part[0] / 100 : undefined;
}
