import { t } from './dil.ts';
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
  if (tag === undefined || length === undefined || (tag & 31) === 31 || length === 0x80) throw new Error(t`sertifika bozuk`);
  if (length > 0x80) {
    const size = length & 0x7f;
    if (size > 4) throw new Error(t`sertifika bozuk`);
    length = 0;
    for (const byte of bytes.subarray(from, from + size)) length = length * 256 + byte;
    from += size;
  }
  if (from + length > bytes.length) throw new Error(t`sertifika bozuk`);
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

/** Sağlayıcının imzaladığı parça ve imzası. Sertifika ile iptal listesi aynı biçimdedir. */
export interface Signed {
  data: Uint8Array<ArrayBuffer>;
  algorithm: string;
  value: Uint8Array<ArrayBuffer>;
}

export interface Certificate {
  subject: Name;
  issuer: Name;
  /** Adların sertifikadaki baytları, karşılaştırmak için. */
  subjectBytes: Uint8Array<ArrayBuffer>;
  issuerBytes: Uint8Array<ArrayBuffer>;
  signed: Signed;
  /** Başka sertifika imzalayabilir mi, altında kaç kademe olabilir. */
  authority: boolean;
  depth: number;
  /** keyUsage, yoksa her işe yarar. */
  usage: number | undefined;
  /** extendedKeyUsage, hangi işler için verildiği. */
  purposes: string[];
  subjectKey: string;
  authorityKey: string;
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

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
export const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, at) => byte === b[at]);

function signature(whole: Part): Signed {
  const [body, method, value] = parts(whole);
  const [algorithm] = method ? parts(method) : [];
  if (!body || !algorithm || value?.tag !== 3) throw new Error(t`sertifika bozuk`);
  return { data: body.all, algorithm: oid(algorithm), value: value.body.subarray(1) };
}

interface Extension {
  critical: boolean;
  value: Uint8Array<ArrayBuffer>;
}

function extensions(whole: Part | undefined): Map<string, Extension> {
  const out = new Map<string, Extension>();
  const [list] = whole ? parts(whole) : [];
  for (const one of list ? parts(list) : []) {
    const inner = parts(one);
    const value = inner.at(-1);
    if (inner[0] && value) out.set(oid(inner[0]), { critical: inner.length > 2 && inner[1]?.body[0] !== 0, value: value.body });
  }
  return out;
}

/** X.509 sertifikasının imza denetimine yarayan alanları. */
export function certificate(bytes: Uint8Array<ArrayBuffer>): Certificate {
  const [whole] = part(bytes, 0);
  const [body] = parts(whole);
  if (!body) throw new Error(t`sertifika bozuk`);
  const fields = parts(body);
  if (fields[0]?.tag === 0xa0) fields.shift();
  const [serial, , issuer, dates, subject, key] = fields;
  if (!serial || !issuer || !dates || !subject || !key) throw new Error(t`sertifika bozuk`);
  const [from, to] = parts(dates);
  if (!from || !to) throw new Error(t`sertifika bozuk`);
  const [algorithm] = parts(key);
  const parameters = algorithm && parts(algorithm)[1];
  const extra = extensions(fields.find(({ tag }) => tag === 0xa3));
  const inside = (id: string) => {
    const found = extra.get(id);
    return found && part(found.value, 0)[0];
  };
  const constraints = inside('2.5.29.19');
  const [ca, depth] = constraints ? parts(constraints) : [];
  const issuerKey = inside('2.5.29.35');
  const purposes = inside('2.5.29.37');
  return {
    subject: name(subject),
    issuer: name(issuer),
    subjectBytes: subject.all,
    issuerBytes: issuer.all,
    signed: signature(whole),
    authority: ca?.tag === 1 && ca.body[0] !== 0,
    depth: depth ? Number(`0x${hex(depth.body)}`) : Infinity,
    usage: inside('2.5.29.15')?.body[1],
    purposes: purposes ? parts(purposes).map(oid) : [],
    subjectKey: hex(inside('2.5.29.14')?.body ?? new Uint8Array()),
    authorityKey: hex((issuerKey && parts(issuerKey).find(({ tag }) => tag === 0x80)?.body) ?? new Uint8Array()),
    own: same(subject.all, issuer.all),
    serial: BigInt(`0x${hex(serial.body) || '0'}`),
    from: time(from),
    to: time(to),
    key: key.all.slice(),
    curve: parameters?.tag === 6 ? CURVES[oid(parameters)] : undefined,
    bytes: whole.all.slice(),
  };
}

const METHODS: Record<string, ['RSASSA-PKCS1-v1_5' | 'ECDSA', string]> = {
  '1.2.840.113549.1.1.5': ['RSASSA-PKCS1-v1_5', 'SHA-1'],
  '1.2.840.113549.1.1.11': ['RSASSA-PKCS1-v1_5', 'SHA-256'],
  '1.2.840.113549.1.1.12': ['RSASSA-PKCS1-v1_5', 'SHA-384'],
  '1.2.840.113549.1.1.13': ['RSASSA-PKCS1-v1_5', 'SHA-512'],
  '1.2.840.10045.4.3.2': ['ECDSA', 'SHA-256'],
  '1.2.840.10045.4.3.3': ['ECDSA', 'SHA-384'],
  '1.2.840.10045.4.3.4': ['ECDSA', 'SHA-512'],
};

/** Sertifikayı ya da listeyi bu sağlayıcı mı imzalamış. */
export async function signedBy({ data, algorithm, value }: Signed, issuer: Certificate): Promise<boolean> {
  const [name, hash] = METHODS[algorithm] ?? [];
  if (!name || !hash) throw new Error(t`desteklenmeyen sertifika imzası: ${algorithm}`);
  if (name !== 'ECDSA') {
    const key = await crypto.subtle.importKey('spki', issuer.key, { name, hash }, false, ['verify']);
    return crypto.subtle.verify(name, key, value, data);
  }
  if (!issuer.curve) return false;
  // Sertifikada r ve s ayrı birer DER sayısıdır, tarayıcı ikisini uç uca bekler.
  const size = { 'P-256': 32, 'P-384': 48, 'P-521': 66 }[issuer.curve];
  const raw = new Uint8Array(size * 2);
  parts(part(value, 0)[0]).forEach(({ body }, at) => {
    const number = body.subarray(body.findIndex(Boolean));
    if (at < 2 && number.length <= size) raw.set(number, size * (at + 1) - number.length);
  });
  const key = await crypto.subtle.importKey('spki', issuer.key, { name, namedCurve: issuer.curve }, false, ['verify']);
  return crypto.subtle.verify({ name, hash }, key, raw, data);
}

export interface Revoked {
  at: Date;
  /** RFC 5280 neden kodu, yazılmamışsa 0. */
  reason: number;
}

export interface List {
  issuerBytes: Uint8Array<ArrayBuffer>;
  signed: Signed;
  from: Date;
  next: Date | undefined;
  find(serial: bigint): Revoked | undefined;
}

/** İptal listesi (CRL). */
export function list(bytes: Uint8Array<ArrayBuffer>): List {
  const [whole] = part(bytes, 0);
  const [body] = parts(whole);
  if (!body) throw new Error(t`iptal listesi bozuk`);
  const fields = parts(body);
  if (fields[0]?.tag === 2) fields.shift();
  const [, issuer, from, ...rest] = fields;
  if (!issuer || !from) throw new Error(t`iptal listesi bozuk`);
  const next = rest[0]?.tag === 0x17 || rest[0]?.tag === 0x18 ? rest.shift() : undefined;
  // Bölünmüş ya da yalnızca değişenleri taşıyan listede adın olmaması bir şey göstermez.
  if ([...extensions(rest.find(({ tag }) => tag === 0xa0)).values()].some(({ critical }) => critical)) throw new Error(t`iptal listesi eksik parça`);
  const entries = new Map<string, Part[]>();
  const revoked = rest.find(({ tag }) => tag === 0x30);
  for (const entry of revoked ? parts(revoked) : []) {
    const inner = parts(entry);
    if (inner[0]) entries.set(BigInt(`0x${hex(inner[0].body) || '0'}`).toString(), inner);
  }
  return {
    issuerBytes: issuer.all,
    signed: signature(whole),
    from: time(from),
    next: next && time(next),
    find(serial) {
      const [, at, extra] = entries.get(serial.toString()) ?? [];
      if (!at) return undefined;
      const wrapped = extra && extensions({ tag: 0xa0, all: extra.all, body: extra.all }).get('2.5.29.21')?.value;
      return { at: time(at), reason: (wrapped && part(wrapped, 0)[0].body[0]) ?? 0 };
    },
  };
}
