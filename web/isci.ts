import { SAMPLE } from '../ornek/kok.ts';
import { type Attachment, type Opened, type Page, Trust, amounts, attachments, authority, items, open, parse, render, unwrap, verdict } from '../src/index.ts';
import { type Cell, workbook } from './excel.ts';

/** Belgenin ağacı işçide kalmaz, XML'i saklanıp görünümü istenince yeniden okunur. Binlerce fatura belleğe böyle sığar. */
export type Row = Pick<Opened, 'name' | 'source' | 'part' | 'invoice'> & { signatures: Omit<Opened['signatures'][number], 'node'>[] };

export type Question = { files: { name: string; bytes: Uint8Array<ArrayBuffer> }[]; sample: boolean } | { source: Uint8Array<ArrayBuffer>; part: number; own: boolean }
  /** `found`, belgenin bulguları, düz yazı. */
  | { excel: { row: Row; found: string }[] };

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
      net, vat, otherTaxes, inclusive, invoice.payable, invoice.currency, verdict(row), found, invoice.uuid, row.name,
    ]);
    items(root).forEach((item, i) => lines.push([
      date(invoice.date), invoice.id, invoice.supplier.name, i + 1, item.code, item.name, item.quantity, UNITS[item.unit] ?? item.unit, item.price, item.discount, item.net, item.vatPercent, item.vat, invoice.currency,
    ]));
  }
  return workbook([
    {
      name: 'Faturalar',
      heads: [['Tarih', 11], ['No', 19], ['Tür', 12], ['Tip', 12], ['Satıcı', 34], ['Satıcı VKN', 13], ['Alıcı', 34], ['Alıcı VKN', 13], ['Vergisiz tutar', 14], ['KDV', 12], ['Diğer vergiler', 13], ['Vergiler dahil', 14], ['Ödenecek', 14], ['Para birimi', 11], ['İmza', 10], ['Bulgular', 50], ['ETTN', 38], ['Dosya', 30]],
      rows: invoices,
    },
    {
      name: 'Kalemler',
      heads: [['Tarih', 11], ['Fatura no', 19], ['Satıcı', 34], ['Sıra', 7], ['Kod', 14], ['Mal ya da hizmet', 40], ['Miktar', 10], ['Birim', 8], ['Birim fiyat', 12], ['İskonto', 12], ['Tutar', 14], ['KDV %', 8], ['KDV', 12], ['Para birimi', 11]],
      rows: lines,
    },
  ]);
}

async function list(path: string): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const answer = await fetch(`iptal/${path}`, { signal: AbortSignal.timeout(8000) });
  return answer.ok ? new Uint8Array(await answer.arrayBuffer()) : undefined;
}

addEventListener('message', async ({ data }: MessageEvent<Question>) => {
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
