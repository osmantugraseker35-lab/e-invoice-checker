/** Tarayıcılardaki libxslt gibi 15 anlamlı basamak: `0.1 + 0.2` faturada `0.3` görünmelidir. */
export function numeral(value: number): string {
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value + 0 || 0);
  if (!Number.isFinite(value)) return Number.isNaN(value) ? 'NaN' : value > 0 ? 'Infinity' : '-Infinity';
  const [digits = '', power = '0'] = value.toExponential(14).split('e');
  const sign = value < 0 ? '-' : '';
  const all = digits.replace(/[-.]/g, '').replace(/0+$/, '') || '0';
  const point = Number(power) + 1;
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${all}`;
  if (point >= all.length) return sign + all.padEnd(point, '0');
  return `${sign}${all.slice(0, point)}.${all.slice(point)}`;
}

/** `xsl:decimal-format` */
export interface Symbols {
  decimal: string;
  grouping: string;
  infinity: string;
  minus: string;
  nan: string;
  percent: string;
  perMille: string;
  zero: string;
  digit: string;
  separator: string;
}

export const SYMBOLS: Symbols = {
  decimal: '.',
  grouping: ',',
  infinity: 'Infinity',
  minus: '-',
  nan: 'NaN',
  percent: '%',
  perMille: '\u2030',
  zero: '0',
  digit: '#',
  separator: ';',
};

interface Shape {
  prefix: string;
  suffix: string;
  whole: number;
  least: number;
  most: number;
  group: number;
  /** Kalıp ondalık ayırıcıyla bitiyorsa kesir olmasa da ayırıcı yazılır. */
  bare: boolean;
  scale: number;
}

function shape(pattern: string, symbols: Symbols): Shape {
  const active = [symbols.digit, symbols.zero, symbols.decimal, symbols.grouping];
  const letters = [...pattern];
  let begin = letters.findIndex((letter) => active.includes(letter));
  if (begin < 0) begin = letters.length;
  let end = begin;
  while (end < letters.length && active.includes(letters[end] as string)) end++;
  const [prefix, body, suffix] = [letters.slice(0, begin), letters.slice(begin, end), letters.slice(end)];
  const point = body.indexOf(symbols.decimal);
  const whole = point < 0 ? body : body.slice(0, point);
  const fraction = point < 0 ? [] : body.slice(point + 1);
  const comma = whole.lastIndexOf(symbols.grouping);
  const zeros = (list: string[]) => list.filter((letter) => letter === symbols.zero).length;
  const around = [...prefix, ...suffix];
  return {
    prefix: prefix.join(''),
    suffix: suffix.join(''),
    whole: zeros(whole),
    least: zeros(fraction),
    most: fraction.filter((letter) => letter !== symbols.grouping).length,
    group: comma < 0 ? 0 : whole.length - comma - 1,
    bare: point >= 0 && !fraction.length,
    scale: around.includes(symbols.percent) ? 100 : around.includes(symbols.perMille) ? 1000 : 1,
  };
}

/**
 * Yazıldığı ondalık hâliyle, yarımlar hep yukarı. İkili gösterimin payı karışmaz: 1.005 kuruşa yuvarlanınca 1.01'dir,
 * libxslt'de 1.00 çıkar.
 */
function digits(value: number, most: number): [string, string] {
  const [whole = '0', fraction = ''] = numeral(value).split('.');
  if (fraction.length <= most) return [whole, fraction];
  const up = (fraction[most] as string) >= '5' ? 1n : 0n;
  const all = (BigInt(whole + fraction.slice(0, most)) + up).toString().padStart(most + 1, '0');
  return [all.slice(0, all.length - most), all.slice(all.length - most)];
}

export function formatNumber(value: number, pattern: string, symbols: Symbols = SYMBOLS): string {
  if (Number.isNaN(value)) return symbols.nan;
  const [first = '', second] = pattern.split(symbols.separator);
  const positive = shape(first, symbols);
  let { prefix, suffix } = positive;
  if (value < 0) {
    if (second === undefined) prefix = symbols.minus + prefix;
    else ({ prefix, suffix } = shape(second, symbols));
  }
  const size = Math.abs(value) * positive.scale;
  if (size === Number.POSITIVE_INFINITY) return prefix + symbols.infinity + suffix;
  let [whole, fraction] = digits(size, positive.most);
  while (fraction.length > positive.least && fraction.endsWith('0')) fraction = fraction.slice(0, -1);
  fraction = fraction.padEnd(positive.least, '0');
  whole = whole.replace(/^0+/, '').padStart(positive.whole, '0');
  whole ||= '0';
  if (positive.group) {
    const parts: string[] = [];
    for (let end = whole.length; end > 0; end -= positive.group) parts.unshift(whole.slice(Math.max(end - positive.group, 0), end));
    whole = parts.join('\0');
  }
  const base = symbols.zero.codePointAt(0) as number;
  const local = (text: string) =>
    text.replace(/[\d\0]/g, (letter) => (letter === '\0' ? symbols.grouping : base === 48 ? letter : String.fromCodePoint(base + Number(letter))));
  return prefix + local(whole) + (fraction || positive.bare ? symbols.decimal : '') + local(fraction) + suffix;
}

const ROMAN: [number, string][] = [
  [1000, 'm'],
  [900, 'cm'],
  [500, 'd'],
  [400, 'cd'],
  [100, 'c'],
  [90, 'xc'],
  [50, 'l'],
  [40, 'xl'],
  [10, 'x'],
  [9, 'ix'],
  [5, 'v'],
  [4, 'iv'],
  [1, 'i'],
];

function counted(value: number, token: string, separator: string, size: number): string {
  if (/^[aA]$/.test(token) && value > 0) {
    let out = '';
    for (let rest = value; rest > 0; rest = Math.floor((rest - 1) / 26)) out = String.fromCharCode(97 + ((rest - 1) % 26)) + out;
    return token === 'A' ? out.toUpperCase() : out;
  }
  if (/^[iI]$/.test(token) && value > 0 && value <= 5000) {
    let out = '';
    let rest = value;
    for (const [amount, letters] of ROMAN) for (; rest >= amount; rest -= amount) out += letters;
    return token === 'I' ? out.toUpperCase() : out;
  }
  const plain = String(value).padStart(/^0*1$/.test(token) ? token.length : 1, '0');
  return separator && size > 0 ? plain.replace(new RegExp(`\\B(?=(?:\\d{${size}})+$)`, 'g'), () => separator) : plain;
}

/** `xsl:number` biçimi: `1.1`, `(a)`, `I`. */
export function formatList(values: number[], format: string, separator = '', size = 0): string {
  const parts: string[] = format.match(/[\p{L}\p{N}]+|[^\p{L}\p{N}]+/gu) ?? [];
  const word = (part: string | undefined) => part !== undefined && /^[\p{L}\p{N}]/u.test(part);
  const before = parts.length && !word(parts[0]) ? (parts.shift() as string) : '';
  const after = parts.length && !word(parts.at(-1)) ? (parts.pop() as string) : '';
  if (!parts.length) parts.push('1');
  let out = '';
  values.forEach((value, at) => {
    const token = parts[Math.min(at * 2, parts.length - 1)] as string;
    if (at) out += parts.length > 1 ? parts[Math.min(at * 2 - 1, parts.length - 2)] : '.';
    out += counted(value, token, separator, size);
  });
  return before + out + after;
}
