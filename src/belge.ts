import type { Node } from './dugum.ts';
import { type Attachment, type Finding, type Invoice, attachments, inspect, unwrap } from './fatura.ts';
import { VIEW } from './gorunum.ts';
import { type Signature, signatures } from './imza.ts';
import { parse } from './xml.ts';
import { Stylesheet, XSL } from './xslt.ts';
import { serialize } from './yaz.ts';
import { isZip, unzip } from './zip.ts';

export interface Opened {
  /** Dosyanın adı, arşivden çıktıysa arşivin adıyla birlikte. */
  name: string;
  root: Node;
  invoice: Invoice;
  signatures: Signature[];
  attachments: Attachment[];
}

export interface Failed {
  name: string;
  error: string;
}

export interface Page {
  html: string;
  /** Belgenin kendi şablonu mu, suret'inki mi kullanıldı. */
  own: boolean;
  /** Belgenin şablonu varken çalışmadıysa nedeni. */
  problem?: string;
}

export const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const looksLikeStylesheet = ({ name, mime, bytes }: Attachment) => /\.xslt?$/i.test(name) || (/xml/i.test(mime) && new TextDecoder().decode(bytes.subarray(0, 4096)).includes(XSL));

/** Dosyadaki belgeler. Zip ve zarf içinde birden çok belge olabilir, biri bozuksa ötekiler yine açılır. */
export async function open(name: string, bytes: Uint8Array<ArrayBuffer>, depth = 0): Promise<(Opened | Failed)[]> {
  try {
    if (isZip(bytes)) {
      if (depth > 2) throw new Error('arşiv içinde arşiv fazla derin');
      const entries = await unzip(bytes, (inner) => /\.(?:xml|zip)$/i.test(inner) && !/(?:^|\/)(?:__MACOSX|\._)/.test(inner));
      if (!entries.length) throw new Error('arşivde XML yok');
      const out: (Opened | Failed)[] = [];
      for (const entry of entries) out.push(...(await open(`${name}/${entry.name}`, entry.bytes, depth + 1)));
      return out;
    }
    const roots = unwrap(parse(bytes));
    if (!roots.length) throw new Error('zarfın içinde belge yok');
    return await Promise.all(roots.map(async (root) => {
      const invoice = inspect(root);
      const found = await signatures(root);
      return { name, root, invoice, signatures: found, attachments: attachments(root) };
    }));
  } catch (error) {
    return [{ name, error: reason(error) }];
  }
}

function run(root: Node, stylesheet: string | Uint8Array): string {
  const { root: result, output } = new Stylesheet(stylesheet).transform(root);
  return serialize(result, { ...output, method: 'html' });
}

/** Belgenin yazdırılacak hâli. */
export function render(opened: Pick<Opened, 'root' | 'attachments'>): Page {
  const own = opened.attachments.find(looksLikeStylesheet);
  if (!own) return { html: run(opened.root, VIEW), own: false };
  try {
    return { html: run(opened.root, own.bytes), own: true };
  } catch (error) {
    return { html: run(opened.root, VIEW), own: false, problem: reason(error) };
  }
}

export type Verdict = 'geçerli' | 'geçersiz' | 'imzasız';

export const verdict = ({ signatures }: Pick<Opened, 'signatures'>): Verdict => (!signatures.length ? 'imzasız' : signatures.every(({ valid }) => valid) ? 'geçerli' : 'geçersiz');

/** İmzalayanın satıcı olup olmadığı. Özel entegratör kendi mührüyle imzalar, bu yüzden hata değildir. */
export function signedByOther({ invoice, signatures }: Pick<Opened, 'invoice' | 'signatures'>): string | undefined {
  const holder = signatures[0]?.certificate?.subject;
  if (!holder?.number || !invoice.supplier.id || holder.number === invoice.supplier.id) return undefined;
  return `imza satıcının değil, ${holder.name || holder.organization} (${holder.number}) adına`;
}

/** Birden çok belgede yinelenen ETTN ve fatura numaraları. */
export function repeats(list: Opened[]): Map<Opened, Finding> {
  const out = new Map<Opened, Finding>();
  const check = (what: string, key: (opened: Opened) => string) => {
    for (const [value, same] of Map.groupBy(list, key)) {
      if (!value || same.length < 2) continue;
      for (const opened of same) {
        if (out.has(opened)) continue;
        const others = same.filter((other) => other !== opened).map(({ name }) => name);
        out.set(opened, { level: 'uyarı', place: 'Yineleme', text: `aynı ${what} başka dosyada da var: ${others.join(', ')}` });
      }
    }
  };
  check('ETTN', ({ invoice }) => invoice.uuid.toLowerCase());
  check('fatura numarası', ({ invoice }) => (invoice.id && invoice.supplier.id ? `${invoice.kind} ${invoice.supplier.id} ${invoice.id}` : ''));
  return out;
}
