import type { Node } from './dugum.ts';
import { type Attachment, type Finding, type Invoice, attachments, inspect, unwrap } from './fatura.ts';
import { VIEW, viewEn } from './gorunum.ts';
import { Trust } from './guven.ts';
import { comparable } from './oran.ts';
import { type Signature, signatures } from './imza.ts';
import { parse } from './xml.ts';
import { Stylesheet, XSL } from './xslt.ts';
import { serialize } from './yaz.ts';
import { isZip, unzip } from './zip.ts';
import { language, shortDate, t } from './dil.ts';

export interface Opened {
  /** Dosyanın adı, arşivden çıktıysa arşivin adıyla birlikte. */
  name: string;
  /** Belgenin içinden çıktığı XML ve zarfta kaçıncı belge olduğu. */
  source: Uint8Array<ArrayBuffer>;
  part: number;
  root: Node;
  invoice: Invoice;
  signatures: Signature[];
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

export const looksLikeStylesheet = ({ name, mime, bytes }: Attachment) => /\.xslt?$/i.test(name) || (/xml/i.test(mime) && new TextDecoder().decode(bytes.subarray(0, 4096)).includes(XSL));

/** Dosyadaki belgeler. Zip ve zarf içinde birden çok belge olabilir, biri bozuksa ötekiler yine açılır. */
export async function* open(name: string, source: Uint8Array<ArrayBuffer>, trust = new Trust(), depth = 0): AsyncGenerator<Opened | Failed> {
  try {
    if (isZip(source)) {
      if (depth > 2) throw new Error(t`arşiv içinde arşiv fazla derin`);
      let empty = true;
      for await (const entry of unzip(source, (inner) => /\.(?:xml|zip)$/i.test(inner) && !/(?:^|\/)(?:__MACOSX|\._)/.test(inner))) {
        empty = false;
        const inner = `${name}/${entry.name}`;
        if (entry.bytes instanceof Error) yield { name: inner, error: entry.bytes.message };
        else yield* open(inner, entry.bytes, trust, depth + 1);
      }
      if (empty) throw new Error(t`arşivde XML yok`);
      return;
    }
    const roots = unwrap(parse(source));
    if (!roots.length) throw new Error(t`zarfın içinde belge yok`);
    for (const [part, root] of roots.entries()) yield { name, source, part, root, invoice: inspect(root), signatures: await signatures(root, trust) };
  } catch (error) {
    yield { name, error: reason(error) };
  }
}

function run(root: Node, stylesheet: string | Uint8Array): string {
  const { root: result, output } = new Stylesheet(stylesheet).transform(root);
  return serialize(result, { ...output, method: 'html' });
}

/** Belgenin yazdırılacak hâli. `template` yanlışsa belgenin şablonuna bakılmaz. */
export function render(root: Node, template = true): Page {
  const own = template ? attachments(root).find(looksLikeStylesheet) : undefined;
  const view = language() === 'en' ? viewEn() : VIEW;
  if (!own) return { html: run(root, view), own: false };
  try {
    return { html: run(root, own.bytes), own: true };
  } catch (error) {
    return { html: run(root, view), own: false, problem: reason(error) };
  }
}

/**
 * Saklanacak ya da başkasına verilecek görünüm: betik çalışmaz, dışarıya istek çıkmaz.
 * Sayfa yenileme etiketi ve ön bağlantı bu kuralın dışında kaldığı için adları değiştirilir.
 */
export function inert(html: string): string {
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? '<!DOCTYPE html>';
  const rest = html
    .replace(/^\s*<!doctype[^>]*>/i, '')
    .replace(/http-equiv/gi, 'data-http-equiv')
    .replace(/<(?=(?:link|base)\b)/gi, '<data-');
  return `${doctype}<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; form-action 'none'">${rest}`;
}

/** `belirsiz`: imza belgeyle tutuyor ama imzalayanın kimliğine kefil olan bilinen bir sağlayıcı yok ya da sertifikanın o gün geçerli olduğu kanıtlanamıyor. */
export type Verdict = 'geçerli' | 'belirsiz' | 'geçersiz' | 'imzasız';

export function verdict({ signatures }: { signatures: (Pick<Signature, 'valid' | 'trusted'> & { doubts?: string[] })[] }): Verdict {
  if (!signatures.length) return 'imzasız';
  if (!signatures.every(({ valid }) => valid)) return 'geçersiz';
  return signatures.every(({ trusted, doubts }) => trusted && !doubts?.length) ? 'geçerli' : 'belirsiz';
}

/** İmzalayanın satıcı olup olmadığı. Özel entegratör kendi mührüyle imzalar, bu yüzden hata değildir. */
export function signedByOther({ invoice, signatures }: Pick<Opened, 'invoice'> & { signatures: Pick<Signature, 'certificate'>[] }): string | undefined {
  const holder = signatures[0]?.certificate?.subject;
  if (!holder?.number || !invoice.supplier.id || holder.number === invoice.supplier.id) return undefined;
  return t`imza satıcının değil, ${holder.name || holder.organization} (${holder.number}) adına`;
}

/** Birden çok belgede yinelenen ETTN ve fatura numaraları. */
export function repeats<Kind extends Pick<Opened, 'name' | 'invoice'>>(list: Kind[]): Map<Kind, Finding> {
  const out = new Map<Kind, Finding>();
  const check = (what: string, key: (opened: Kind) => string) => {
    for (const [value, same] of Map.groupBy(list, key)) {
      if (!value || same.length < 2) continue;
      for (const opened of same) {
        if (out.has(opened)) continue;
        const others = same.filter((other) => other !== opened).map(({ name }) => name);
        out.set(opened, { level: 'uyarı', place: t`Yineleme`, text: t`aynı ${what} başka dosyada da var: ${others.join(', ')}` });
      }
    }
  };
  check('ETTN', ({ invoice }) => invoice.uuid.toLowerCase());
  check(t`fatura numarası`, ({ invoice }) => (invoice.id && invoice.supplier.id ? `${invoice.kind} ${invoice.supplier.id} ${invoice.id}` : ''));
  return out;
}


/**
 * Aynı satıcının aynı ürünü farklı oranla sattığı yerler, tek faturanın satırları arasında da.
 * Hangisinin doğru olduğu buradan bilinemez.
 */
export function rateClashes<Kind extends Pick<Opened, 'invoice'>>(list: Kind[]): Map<Kind, Finding[]> {
  const out = new Map<Kind, Finding[]>();
  const all = list.flatMap((opened) => {
    const { id } = opened.invoice.supplier;
    return !id || /^(?:1{11}|2{10})$/.test(id) ? [] : opened.invoice.sold.map((sold) => ({ opened, sold, key: `${id} ${sold.key}` }));
  });
  for (const same of Map.groupBy(all, ({ key }) => key).values()) {
    if (new Set(same.map(({ sold }) => sold.rate)).size < 2) continue;
    const said = new Set<Kind>();
    for (const { opened, sold } of same) {
      if (said.has(opened)) continue;
      const own = same.find((other) => other.opened === opened && other.sold.rate !== sold.rate);
      const other = own ?? same.find((one) => one.opened !== opened && one.sold.rate !== sold.rate && comparable(one.opened.invoice.date, opened.invoice.date));
      if (!other) continue;
      said.add(opened);
      const text = own
        ? t`Aynı ürün bu faturada ${sold.line}. satırda %${sold.rate}, ${own.sold.line}. satırda %${own.sold.rate}.`
        : t`Aynı ürün ${shortDate(other.opened.invoice.date)} tarihli faturada %${other.sold.rate}, burada %${sold.rate}.`;
      out.set(opened, [...(out.get(opened) ?? []), { level: 'uyarı', place: sold.name || t`Ürün`, text }]);
    }
  }
  return out;
}
