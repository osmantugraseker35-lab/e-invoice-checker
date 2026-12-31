import { type Attachment, type Opened, type Page, attachments, open, parse, render, unwrap } from '../src/index.ts';

/** Belgenin ağacı işçide kalmaz, XML'i saklanıp görünümü istenince yeniden okunur. Binlerce fatura belleğe böyle sığar. */
export type Row = Pick<Opened, 'name' | 'source' | 'part' | 'invoice'> & { signatures: Omit<Opened['signatures'][number], 'node'>[] };

export type Question = { files: { name: string; bytes: Uint8Array<ArrayBuffer> }[] } | { source: Uint8Array<ArrayBuffer>; part: number; own: boolean };

export type Answer = { rows: Row[]; failed: { name: string; error: string }[]; done: boolean } | { page: Page; attachments: Attachment[] };

const answer = (value: Answer) => postMessage(value);

addEventListener('message', async ({ data }: MessageEvent<Question>) => {
  if ('source' in data) {
    const root = unwrap(parse(data.source))[data.part]!;
    answer({ page: render(root, data.own), attachments: attachments(root) });
    return;
  }
  let batch: Exclude<Answer, { page: Page }> = { rows: [], failed: [], done: false };
  let sent = performance.now();
  for (const { name, bytes } of data.files) {
    for await (const found of open(name, bytes)) {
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
