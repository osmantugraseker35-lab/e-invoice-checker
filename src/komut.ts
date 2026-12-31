#!/usr/bin/env node
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { type Failed, type Opened, inert, open, rateClashes, reason, render, repeats, signedByOther, verdict } from './belge.ts';
import { Trust } from './guven.ts';
import { LIST_DATE } from './oranlar.ts';

const HELP = `suret <dosya ya da klasör>...

e-Fatura, e-Arşiv, e-İrsaliye XML'lerinin hesabını, kimlik numaralarını ve imzasını denetler.
Zip ve zarf içindekiler de açılır.

  --html <klasör>   belgelerin görünümünü bu klasöre HTML olarak yazar
  --json            sonucu JSON olarak yazar
  --cevrimdisi      iptal listelerini Kamu SM'den indirmez
  --yardim          bunu yazar

Çıkış kodu: sorun yoksa 0, hata bulunduysa ya da imza geçersizse 1, açılamayan dosya varsa 2.
`;

const HALF_DAY = 43_200_000;

/** Kamu SM'nin iptal listesi. Büyük olduğu için yarım gün saklanır, imzasına her okunuşta bakılır. */
async function list(path: string): Promise<Uint8Array<ArrayBuffer>> {
  const folder = join(tmpdir(), 'suret-iptal');
  const file = join(folder, basename(path));
  if (Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) < HALF_DAY) return new Uint8Array(readFileSync(file));
  const answer = await fetch(`http://depo.kamusm.gov.tr/${path}`, { signal: AbortSignal.timeout(15_000) });
  if (!answer.ok) throw new Error(`${path}: ${answer.status}`);
  const bytes = new Uint8Array(await answer.arrayBuffer());
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, bytes);
  return bytes;
}

function* files(path: string, given = true): Generator<string> {
  if (!statSync(path).isDirectory()) {
    if (given || /\.(?:xml|zip)$/i.test(path)) yield path;
    return;
  }
  for (const name of readdirSync(path).sort()) if (!name.startsWith('.') && name !== 'node_modules') yield* files(join(path, name), false);
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { html: { type: 'string' }, json: { type: 'boolean' }, cevrimdisi: { type: 'boolean' }, yardim: { type: 'boolean', short: 'h' } },
  });
  if (values.yardim || !positionals.length) {
    console.log(HELP);
    return values.yardim ? 0 : 2;
  }
  const trust = new Trust(values.cevrimdisi ? {} : { list });
  const good: Opened[] = [];
  const bad: Failed[] = [];
  for (const path of positionals.flatMap((given) => [...files(given)])) {
    for await (const found of open(path, new Uint8Array(readFileSync(path)), trust)) 'error' in found ? bad.push(found) : good.push(found);
  }
  const again = repeats(good);
  const clashes = rateClashes(good);
  const report = good.map((opened) => {
    const { name, invoice, signatures } = opened;
    const other = signedByOther(opened);
    const repeated = again.get(opened);
    return {
      name,
      ...invoice,
      findings: [...invoice.findings, ...(clashes.get(opened) ?? []), ...(repeated ? [repeated] : [])],
      signature: verdict(opened),
      signatures: signatures.map(({ valid, trusted, problems, doubts, notes, certificate, time, algorithm }) => ({
        valid,
        trusted,
        problems,
        doubts,
        notes: other ? [...notes, other] : notes,
        holder: certificate?.subject,
        issuer: certificate?.issuer,
        time,
        algorithm,
      })),
    };
  });

  if (values.html !== undefined) {
    mkdirSync(values.html, { recursive: true });
    const taken = new Set<string>();
    for (const opened of good) {
      const wanted = (opened.invoice.id || basename(opened.name)).replace(/[^\p{L}\p{N}._-]+/gu, '_');
      let file = wanted;
      for (let count = 2; taken.has(file.toLowerCase()); count++) file = `${wanted}-${count}`;
      taken.add(file.toLowerCase());
      const { html, problem } = render(opened.root);
      if (problem) console.error(`${opened.name}: belgenin görünüm şablonu çalışmadı (${problem}), suret'in görünümü kullanıldı`);
      writeFileSync(join(values.html, `${file}.html`), inert(html));
    }
  }

  if (values.json) console.log(JSON.stringify({ documents: report, unreadable: bad }, undefined, 2));
  else {
    const money = new Intl.NumberFormat('tr', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    for (const { name, kind, id, supplier, payable, currency, vat, findings, signature, signatures } of report) {
      const amount = payable === undefined ? '' : `, ${money.format(payable)} ${currency}`;
      console.log(`${name}\n  ${[kind, id].filter(Boolean).join(' ')}${supplier.name ? `, ${supplier.name}` : ''}${amount}`);
      if (vat) console.log(`  ${vat.text}`);
      console.log(`  imza   ${signature}${signatures[0]?.holder ? `, ${signatures[0].holder.name}` : ''}`);
      for (const { problems, doubts, notes } of signatures) for (const text of [...problems, ...doubts, ...notes]) console.log(`         ${text}`);
      for (const { level, place, text } of findings) console.log(`  ${level.padEnd(6)} ${place}: ${text}`);
      console.log();
    }
    if (good.some(({ invoice }) => invoice.sold.length)) console.log(`KDV oran listesinin tarihi ${LIST_DATE.split('-').reverse().join('.')}, uyarıları bağlayıcı değildir.`);
    for (const { name, error } of bad) console.log(`${name}\n  açılamadı: ${error}\n`);
    const wrong = report.filter(({ findings, signature }) => signature === 'geçersiz' || findings.some(({ level }) => level === 'hata')).length;
    console.log(`${report.length} belge, ${wrong} sorunlu${bad.length ? `, ${bad.length} dosya açılamadı` : ''}`);
  }
  if (bad.length) return 2;
  return report.some(({ findings, signature }) => signature === 'geçersiz' || findings.some(({ level }) => level === 'hata')) ? 1 : 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(`suret: ${reason(error)}`);
  process.exitCode = 2;
}
