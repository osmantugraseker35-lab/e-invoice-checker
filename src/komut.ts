#!/usr/bin/env node
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { type Failed, type Opened, open, reason, render, repeats, signedByOther, verdict } from './belge.ts';

const HELP = `suret <dosya ya da klasör>...

e-Fatura, e-Arşiv, e-İrsaliye XML'lerinin hesabını, kimlik numaralarını ve imzasını denetler.
Zip ve zarf içindekiler de açılır.

  --html <klasör>   belgelerin görünümünü bu klasöre HTML olarak yazar
  --json            sonucu JSON olarak yazar
  --yardim          bunu yazar

Çıkış kodu: sorun yoksa 0, hata bulunduysa ya da imza geçersizse 1, açılamayan dosya varsa 2.
`;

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
    options: { html: { type: 'string' }, json: { type: 'boolean' }, yardim: { type: 'boolean', short: 'h' } },
  });
  if (values.yardim || !positionals.length) {
    console.log(HELP);
    return values.yardim ? 0 : 2;
  }
  const good: Opened[] = [];
  const bad: Failed[] = [];
  for (const path of positionals.flatMap((given) => [...files(given)])) {
    for await (const found of open(path, new Uint8Array(readFileSync(path)))) 'error' in found ? bad.push(found) : good.push(found);
  }
  const again = repeats(good);
  const report = good.map((opened) => {
    const { name, invoice, signatures } = opened;
    const other = signedByOther(opened);
    const repeated = again.get(opened);
    return {
      name,
      ...invoice,
      findings: repeated ? [...invoice.findings, repeated] : invoice.findings,
      signature: verdict(opened),
      signatures: signatures.map(({ valid, problems, notes, certificate, time, algorithm }) => ({
        valid,
        problems,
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
      writeFileSync(join(values.html, `${file}.html`), html);
    }
  }

  if (values.json) console.log(JSON.stringify({ documents: report, unreadable: bad }, undefined, 2));
  else {
    const money = new Intl.NumberFormat('tr', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    for (const { name, kind, id, supplier, payable, currency, findings, signature, signatures } of report) {
      const amount = payable === undefined ? '' : `, ${money.format(payable)} ${currency}`;
      console.log(`${name}\n  ${[kind, id].filter(Boolean).join(' ')}${supplier.name ? `, ${supplier.name}` : ''}${amount}`);
      console.log(`  imza   ${signature}${signatures[0]?.holder ? `, ${signatures[0].holder.name}` : ''}`);
      for (const { problems, notes } of signatures) for (const text of [...problems, ...notes]) console.log(`         ${text}`);
      for (const { level, place, text } of findings) console.log(`  ${level.padEnd(6)} ${place}: ${text}`);
      console.log();
    }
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
