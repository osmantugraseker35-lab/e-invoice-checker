import { AUTHORITIES } from './kokler.ts';
import { type Certificate, type List, certificate, list, same, signedBy } from './sertifika.ts';
import { locale, t, tx } from './dil.ts';

export interface Authority {
  certificate: Certificate;
  /** Güven buradan başlar, imzasına bakılmaz. */
  root: boolean;
  /** İptal listesinin Kamu SM deposundaki yeri. Süresi dolmuş sağlayıcıların listesi boştur, yazılmaz. */
  list: string;
}

export interface Options {
  /** İptal listesini getirir. Verilmezse iptale bakılmaz. */
  list?: (path: string) => Promise<Uint8Array<ArrayBuffer> | undefined>;
  /** Listedekilere ek olarak güvenilecek sağlayıcılar. */
  extra?: Authority[];
}

export interface Judgement {
  /** Sertifika bilinen bir köke bağlanıyor. */
  trusted: boolean;
  problems: string[];
  /** Sorun sayılmayan ama imzaya geçerli demeyi engelleyen nedenler. */
  doubts: string[];
  notes: string[];
}

export const authority = (path: string, root: boolean, text: string): Authority => ({ certificate: certificate(Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0))), root, list: path });

let known: Authority[] | undefined;
/** Kamu SM'nin yayımladığı depodaki sağlayıcılar. */
export const authorities = (): Authority[] => (known ??= AUTHORITIES.map(([path, root, text]) => authority(path, root === 1, text)));

const CERTIFY = 0x04;
const SIGN = 0x80 | 0x40;
const STOLEN = new Set([1, 2]);
const HOLD = 6;
const DAY = 86_400_000;
/** Belge imzalamaya yaramayan amaçlar. Yanında aşağıdakilerden biri de varsa sertifika kabul edilir. */
const FOREIGN: Record<string, string> = { '1.3.6.1.5.5.7.3.1': 'sunucu', '1.3.6.1.5.5.7.3.3': 'yazılım imzalama', '1.3.6.1.5.5.7.3.8': 'zaman damgası', '1.3.6.1.5.5.7.3.9': 'iptal sorgusu yanıtlama' };
const DOCUMENT = new Set(['1.3.6.1.5.5.7.3.4', '1.3.6.1.5.5.7.3.36', '1.3.6.1.4.1.311.10.3.12', '2.5.29.37.0']);

const day = { format: (date: Date | number) => new Intl.DateTimeFormat(locale(), { dateStyle: 'long', timeZone: 'Europe/Istanbul' }).format(date) };
const title = ({ name, organization }: Certificate['subject']) => name || organization || tx('adsız');

interface Link extends Authority {
  /** Sertifikayı belge getirdi, biz tanımıyoruz. */
  given: boolean;
}

/** Listeyi okur, bu sağlayıcı imzalamamışsa hata verir. */
export async function readList(bytes: Uint8Array<ArrayBuffer>, issuer: Certificate): Promise<List> {
  const found = list(bytes);
  if (!same(found.issuerBytes, issuer.subjectBytes) || !(await signedBy(found.signed, issuer))) throw new Error(t`iptal listesinin imzası tutmuyor`);
  return found;
}

export class Trust {
  readonly #authorities: Authority[];
  readonly #fetch: Options['list'];
  readonly #lists = new Map<string, Promise<List | undefined>>();

  constructor({ list, extra = [] }: Options = {}) {
    this.#authorities = [...extra, ...authorities()];
    this.#fetch = list;
  }

  /** `others`, belgenin yanında getirdiği sertifikalar. `time` yoksa şimdiye bakılır. */
  async judge(leaf: Certificate, others: Certificate[] = [], time?: Date): Promise<Judgement> {
    const out: Judgement = { trusted: false, problems: [], doubts: [], notes: [] };
    if (leaf.usage !== undefined && !(leaf.usage & SIGN)) out.problems.push(t`sertifika imza atmak için verilmemiş`);
    const foreign = leaf.purposes.find((purpose) => FOREIGN[purpose]);
    if (foreign && !leaf.purposes.some((purpose) => DOCUMENT.has(purpose))) out.problems.push(t`sertifika belge imzalamak için değil, ${tx(FOREIGN[foreign]!)} için verilmiş`);
    if (!time && leaf.to < new Date()) out.doubts.push(t`imza zamanı yok ve sertifikanın süresi ${day.format(leaf.to)} günü dolmuş, geçerliyken imzalandığı kanıtlanamaz`);
    if (!time && leaf.from > new Date()) out.problems.push(t`sertifikanın geçerliliği ${day.format(leaf.from)} günü başlayacak`);
    if (leaf.own && !this.#authorities.some(({ certificate }) => same(certificate.bytes, leaf.bytes))) {
      out.notes.push(t`sertifika kendi kendini imzalamış, böylesini herkes üretebilir, kimin imzaladığı bilinemez`);
      return out;
    }
    const given = others.filter((other) => other !== leaf).map((certificate): Link => ({ certificate, root: false, list: '', given: true }));
    const pool = [...this.#authorities.map((one): Link => ({ ...one, given: false })), ...given];
    // Zaman yoksa ve sertifikanın süresi dolmuşsa zincire sertifikanın son gününde bakılır, kuşku ayrıca yazılır.
    const at = time ?? new Date(Math.min(Date.now(), leaf.to.getTime()));
    const chain: Link[] = [];
    for (let below = leaf; ; ) {
      const link = await this.#issuer(below, pool, chain.length, at);
      if (typeof link === 'string') {
        if (link) out.problems.push(link);
        else out.notes.push(t`sertifikayı veren tanınmıyor (${title(below.issuer)}), kimin imzaladığı kanıtlanamadı`);
        return out;
      }
      chain.push(link);
      if (link.root) break;
      below = link.certificate;
    }
    out.trusted = true;
    out.notes.push(t`sertifikayı ${title(leaf.issuer)} vermiş, güvenilir`);
    await this.#revocation(leaf, chain, time, out);
    return out;
  }

  /** Üstteki sağlayıcı. Tanınmıyorsa boş, sahteyse nedeni döner. */
  async #issuer(below: Certificate, pool: Link[], depth: number, at: Date): Promise<Link | string> {
    const named = pool.filter(({ certificate: { subjectBytes, subjectKey } }) => same(subjectBytes, below.issuerBytes) && (!subjectKey || !below.authorityKey || subjectKey === below.authorityKey));
    let problem = '';
    for (const link of named) {
      const { certificate, given } = link;
      if (depth > 4) return t`sertifika zinciri fazla uzun`;
      if (!(await signedBy(below.signed, certificate))) {
        if (!given) problem ||= t`sertifika sahte, ${title(below.issuer)} adını taşıyor ama onun imzası tutmuyor`;
        continue;
      }
      if (given && (!certificate.authority || certificate.depth < depth || (certificate.usage !== undefined && !(certificate.usage & CERTIFY)))) {
        problem = t`sertifikayı veren ${title(certificate.subject)}, sertifika vermeye yetkili değil`;
        continue;
      }
      if (at < certificate.from || at > certificate.to) {
        problem = t`imza atıldığında sertifikayı veren ${title(certificate.subject)} geçerli değilmiş`;
        continue;
      }
      return link;
    }
    return problem;
  }

  async #revocation(leaf: Certificate, chain: Link[], time: Date | undefined, out: Judgement): Promise<void> {
    const lists = await Promise.all(chain.map((link) => this.#list(link)));
    for (const [at, found] of lists.entries()) {
      const below = at ? chain[at - 1]!.certificate : leaf;
      const gone = found?.find(below.serial);
      if (gone) {
        const what = at ? t`sertifikayı veren ${title(below.subject)}` : t`sertifika`;
        const why = STOLEN.has(gone.reason) ? t`, anahtarı çalınmış` : '';
        const done = gone.reason === HOLD ? t`askıya alınmış` : t`iptal edilmiş`;
        const early = time && time < gone.at;
        // Anahtarı ele geçiren imza zamanını geriye yazabilir, zaman damgası da denetlenmiyor.
        if (early && why) out.doubts.push(t`${what} ${day.format(gone.at)} günü ${done}${why}, imzanın bundan önce atıldığı kanıtlanamaz: imza zamanını imzalayan kendisi yazar, güvenilir zaman damgası yok`);
        else if (early) out.notes.push(t`${what} imzadan sonra ${day.format(gone.at)} günü ${done}, imza zamanını imzalayan kendisi yazar`);
        else out.problems.push(t`${what} ${time ? t`imzadan önce ` : ''}${day.format(gone.at)} günü ${done}${why}`);
        if (!at) return;
      } else if (at && !found) {
        out.notes.push(t`${title(below.subject)} için iptal listesine ulaşılamadı, bu sağlayıcının sertifikasının iptal edilip edilmediğine bakılamadı`);
      } else if (!at) {
        if (leaf.to < new Date()) out.notes.push(t`sertifikanın süresi ${day.format(leaf.to)} günü dolmuş, süresi dolanlar iptal listesinde tutulmadığı için iptaline bakılamadı`);
        else if (!found) out.notes.push(t`iptal listesine ulaşılamadı, sertifikanın iptal edilip edilmediğine bakılamadı`);
        else if (found.next && Date.now() - found.next.getTime() > DAY) out.notes.push(t`sertifika ${day.format(found.from)} günkü iptal listesinde yok, daha yeni liste alınamadı`);
        else out.notes.push(t`sertifika iptal edilmemiş, bakılan liste ${day.format(found.from)} tarihli`);
      }
    }
  }

  #list({ list: path, certificate: issuer }: Link): Promise<List | undefined> {
    const load = async () => {
      try {
        const bytes = path && (await this.#fetch?.(path));
        return bytes ? await readList(bytes, issuer) : undefined;
      } catch {
        return undefined;
      }
    };
    let found = this.#lists.get(path);
    if (!found) this.#lists.set(path, (found = load()));
    return found;
  }
}
