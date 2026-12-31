import { SAMPLE } from '../ornek/kok.ts';
import { type Attachment, type Opened, type Page, Trust, amounts, attachments, authority, items, open, parse, render, unwrap, verdict } from '../src/index.ts';
import { type Cell, workbook } from './excel.ts';
import { type Lang, language, setLanguage, t, tx } from '../src/dil.ts';

/** Belgenin ağacı işçide kalmaz, XML'i saklanıp görünümü istenince yeniden okunur. Binlerce fatura belleğe böyle sığar. */
export type Row = Pick<Opened, 'name' | 'source' | 'part' | 'invoice'> & { signatures: Omit<Opened['signatures'][number], 'node'>[] };

export type Question = { lang?: Lang } & ({ files: { name: string; bytes: Uint8Array<ArrayBuffer> }[]; sample: boolean } | { source: Uint8Array<ArrayBuffer>; part: number; own: boolean }
  /** `found`, belgenin bulguları, düz yazı. */
  | { excel: { row: Row; found: string }[] });

export type Answer = { rows: Row[]; failed: { name: string; error: string }[]; done: boolean } | { page: Page; attachments: Attachment[] } | { excel: Uint8Array<ArrayBuffer> };

const answer = (value: Answer) => postMessage(value);

/** Görünümdeki birim adlarıyla aynı. */
const UNITS: Record<string, string> = { C62: 'adet', NIU: 'adet', KGM: 'kg', GRM: 'g', TNE: 'ton', LTR: 'litre', MTR: 'm', MTK: 'm²', MTQ: 'm³', KWH: 'kWh', HUR: 'saat', DAY: 'gün', MON: 'ay', BX: 'kutu', PA: 'paket', SET: 'set' };

const date = (text: string): Cell => (/^\d{4}-\d{2}-\d{2}/.test(text) ? new Date(`${text.slice(0, 10)}T00:00:00Z`) : text);

function excel(rows: { row: Row; found: string }[]): Uint8Array<ArrayBuffer> {
  const invoices: Cell[][] = [];
  const lines: Cell[][] = [];
  for (const { row, found } of rows) {
    const { invoice } = row;
    const root = unwrap(parse(row.source))[row.part]!;
    const { net, vat, otherTaxes, inclusive } = amounts(root);
    invoices.push([
      date(invoice.date), invoice.id, invoice.kind, invoice.type, invoice.supplier.name, invoice.supplier.id, invoice.customer.name, invoice.customer.id,
      net, vat, otherTaxes, inclusive, invoice.payable, invoice.currency, tx(verdict(row)), found, invoice.uuid, row.name,
    ]);
    items(root).forEach((item, i) => lines.push([
      date(invoice.date), invoice.id, invoice.supplier.name, i + 1, item.code, item.name, item.quantity, tx(UNITS[item.unit] ?? item.unit), item.price, item.discount, item.net, item.vatPercent, item.vat, invoice.currency,
    ]));
  }
  return workbook([
    {
      name: tx('Faturalar'),
      heads: [[t`Tarih`, 11], [t`No`, 19], [t`Tür`, 12], [t`Tip`, 12], [t`Satıcı`, 34], [t`Satıcı VKN`, 13], [t`Alıcı`, 34], [t`Alıcı VKN`, 13], [t`Vergisiz tutar`, 14], [t`KDV`, 12], [t`Diğer vergiler`, 13], [t`Vergiler dahil`, 14], [t`Ödenecek`, 14], [t`Para birimi`, 11], [t`İmza`, 10], [t`Bulgular`, 50], ['ETTN', 38], [t`Dosya`, 30]],
      rows: invoices,
    },
    {
      name: tx('Kalemler'),
      heads: [[t`Tarih`, 11], [t`Fatura no`, 19], [t`Satıcı`, 34], [t`Sıra`, 7], [tx('Kod'), 14], [t`Mal ya da hizmet`, 40], [t`Miktar`, 10], [t`Birim`, 8], [t`Birim fiyat`, 12], [t`İskonto`, 12], [t`Tutar`, 14], [t`KDV %`, 8], [t`KDV`, 12], [t`Para birimi`, 11]],
      rows: lines,
    },
  ], language() === 'en' ? 'd mmm yyyy' : undefined);
}

async function list(path: string): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const answer = await fetch(`iptal/${path}`, { signal: AbortSignal.timeout(8000) });
  return answer.ok ? new Uint8Array(await answer.arrayBuffer()) : undefined;
}

addEventListener('message', async ({ data }: MessageEvent<Question>) => {
  setLanguage(data.lang ?? 'tr');
  if ('excel' in data) return answer({ excel: excel(data.excel) });
  if ('source' in data) {
    const root = unwrap(parse(data.source))[data.part]!;
    answer({ page: render(root, data.own), attachments: attachments(root) });
    return;
  }
  let batch: Extract<Answer, { rows: Row[] }> = { rows: [], failed: [], done: false };
  let sent = performance.now();
  // Uydurma sağlayıcıya yalnızca sayfadaki örnekler açılırken güvenilir.
  const trust = new Trust({ list, extra: data.sample ? [authority('ornek.crl', true, SAMPLE)] : [] });
  for (const { name, bytes } of data.files) {
    for await (const found of open(name, bytes, trust)) {
      if ('error' in found) batch.failed.push(found);
      else {
        const { source, part, invoice, signatures } = found;
        batch.rows.push({ name: found.name, source, part, invoice, signatures: signatures.map(({ node: _, ...rest }) => rest) });
      }
      if (performance.now() - sent < 100) continue;
      answer(batch);
      batch = { rows: [], failed: [], done: false };
      sent = performance.now();
    }
  }
  answer({ ...batch, done: true });
});
