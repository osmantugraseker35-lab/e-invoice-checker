interface Part {
  tag: number;
  /** Başlığıyla birlikte. */
  all: Uint8Array<ArrayBuffer>;
  body: Uint8Array<ArrayBuffer>;
}

function part(bytes: Uint8Array<ArrayBuffer>, at: number): [Part, next: number] {
  const tag = bytes[at];
  let length = bytes[at + 1];
  let from = at + 2;
  if (tag === undefined || length === undefined || (tag & 31) === 31 || length === 0x80) throw new Error('sertifika bozuk');
  if (length > 0x80) {
    const size = length & 0x7f;
    if (size > 4) throw new Error('sertifika bozuk');
    length = 0;
    for (const byte of bytes.subarray(from, from + size)) length = length * 256 + byte;
    from += size;
  }
  if (from + length > bytes.length) throw new Error('sertifika bozuk');
  return [{ tag, all: bytes.subarray(at, from + length), body: bytes.subarray(from, from + length) }, from + length];
}

function parts({ body }: Part): Part[] {
  const out: Part[] = [];
  for (let at = 0; at < body.length; ) {
    const [found, next] = part(body, at);
    out.push(found);
    at = next;
  }
  return out;
}

function oid({ body }: Part): string {
  const out: number[] = [];
  let value = 0;
  for (const byte of body) {
    value = value * 128 + (byte & 127);
    if (byte & 128) continue;
    if (out.length) out.push(value);
    else out.push(Math.min(Math.floor(value / 40), 2), value - Math.min(Math.floor(value / 40), 2) * 40);
    value = 0;
  }
  return out.join('.');
}

const ENCODING: Record<number, string> = { 0x14: 'latin1', 0x1e: 'utf-16be' };

function time({ tag, body }: Part): Date {
  let text = new TextDecoder().decode(body);
  if (tag === 0x17) text = (Number(text.slice(0, 2)) < 50 ? '20' : '19') + text;
  const [, year, month, day, hour, minute, second = '00'] = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?/.exec(text) ?? [];
  return new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);
}

export interface Name {
  /** CN */
  name: string;
  /** Mali mühürde VKN, nitelikli imzada TCKN. */
  number: string;
  organization: string;
}

function name(whole: Part): Name {
  const found = new Map<string, string>();
  for (const set of parts(whole)) {
    for (const pair of parts(set)) {
      const [type, value] = parts(pair);
      if (type && value) found.set(oid(type), new TextDecoder(ENCODING[value.tag] ?? 'utf-8').decode(value.body));
    }
  }
  return { name: found.get('2.5.4.3') ?? '', number: found.get('2.5.4.5') ?? '', organization: found.get('2.5.4.10') ?? '' };
}

export interface Certificate {
  subject: Name;
  issuer: Name;
  /** Kendi kendini imzalamış görünüyor. */
  own: boolean;
  serial: bigint;
  from: Date;
  to: Date;
  /** SubjectPublicKeyInfo */
  key: Uint8Array<ArrayBuffer>;
  curve: 'P-256' | 'P-384' | 'P-521' | undefined;
  bytes: Uint8Array<ArrayBuffer>;
}

const CURVES: Record<string, Certificate['curve']> = { '1.2.840.10045.3.1.7': 'P-256', '1.3.132.0.34': 'P-384', '1.3.132.0.35': 'P-521' };

/** X.509 sertifikasının imza denetimine yarayan alanları. */
export function certificate(bytes: Uint8Array<ArrayBuffer>): Certificate {
  const [whole] = part(bytes, 0);
  const [body] = parts(whole);
  if (!body) throw new Error('sertifika bozuk');
  const fields = parts(body);
  if (fields[0]?.tag === 0xa0) fields.shift();
  const [serial, , issuer, dates, subject, key] = fields;
  if (!serial || !issuer || !dates || !subject || !key) throw new Error('sertifika bozuk');
  const [from, to] = parts(dates);
  if (!from || !to) throw new Error('sertifika bozuk');
  const [algorithm] = parts(key);
  const parameters = algorithm && parts(algorithm)[1];
  return {
    subject: name(subject),
    issuer: name(issuer),
    own: subject.all.length === issuer.all.length && subject.all.every((byte, at) => byte === issuer.all[at]),
    serial: BigInt(`0x${Array.from(serial.body, (byte) => byte.toString(16).padStart(2, '0')).join('') || '0'}`),
    from: time(from),
    to: time(to),
    key: key.all.slice(),
    curve: parameters?.tag === 6 ? CURVES[oid(parameters)] : undefined,
    bytes: whole.all.slice(),
  };
}
