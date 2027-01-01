#!/usr/bin/env node
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { type Failed, type Opened, inert, open, rateClashes, reason, render, repeats, signedByOther, verdict } from './belge.ts';
import { KINDS } from './fatura.ts';
import { Trust } from './guven.ts';
import { LIST_DATE } from './oranlar.ts';
import { language, locale, setLanguage, shortDate, t, tx } from './dil.ts';

const HELP = {
  tr: `suret <dosya ya da klasör>...

e-Fatura, e-Arşiv, e-İrsaliye XML'lerinin hesabını, kimlik numaralarını ve imzasını denetler.
Zip ve zarf içindekiler de açılır.

  --html <klasör>   belgelerin görünümünü bu klasöre HTML olarak yazar
  --json            sonucu JSON olarak yazar
  --offline         iptal listelerini Kamu SM'den indirmez
  --lang <tr|en>    yazıların dili (varsayılan: en)
  --help            bunu yazar

Çıkış kodu: sorun yoksa 0, hata bulunduysa ya da imza geçersizse 1, açılamayan dosya varsa 2.
`,
  en: `suret <file or folder>...

Checks the arithmetic, ID numbers and signature of Turkish e-Fatura, e-Arşiv and e-İrsaliye XML files.
Zip files and envelopes are opened too.

  --html <folder>   write the views of the documents to this folder as HTML
  --json            print the result as JSON
  --offline         do not download revocation lists from Kamu SM
  --lang <tr|en>    language of the output (default: en)
  --help            show this

Exit code: 0 with no problems, 1 if there is an error or a signature is invalid, 2 if a file cannot be opened.
`,
};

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
    options: {
      html: { type: 'string' },
      json: { type: 'boolean' },
      offline: { type: 'boolean' },
      cevrimdisi: { type: 'boolean' },
      lang: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
      yardim: { type: 'boolean' },
    },
  });
  if (values.lang !== undefined && values.lang !== 'tr' && values.lang !== 'en') throw new Error(`${values.lang}: tr, en`);
  const help = values.help || values.yardim;
  if (help || !positionals.length) {
    console.log(HELP[language()]);
    return help ? 0 : 2;
  }
  const trust = new Trust(values.offline || values.cevrimdisi ? {} : { list });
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
      if (problem) console.error(t`${opened.name}: belgenin görünüm şablonu çalışmadı (${problem}), suret'in görünümü kullanıldı`);
      writeFileSync(join(values.html, `${file}.html`), inert(html));
    }
  }

  // JSON'u programlar okur: belge türü her dilde Türkçe adıyla kalır.
  const documents = report.map((entry, at) => ({ ...entry, kind: KINDS[good[at]!.root.children.find(({ kind }) => kind === 'element')?.local ?? ''] ?? '' }));
  if (values.json) console.log(JSON.stringify({ documents, unreadable: bad }, undefined, 2));
  else {
    const money = new Intl.NumberFormat(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const label = language() === 'en' ? 'signature  ' : 'imza   ';
    const width = language() === 'en' ? 7 : 6;
    for (const { name, kind, id, supplier, payable, currency, vat, findings, signature, signatures } of report) {
      const amount = payable === undefined ? '' : `, ${money.format(payable)} ${currency}`;
      console.log(`${name}\n  ${[kind, id].filter(Boolean).join(' ')}${supplier.name ? `, ${supplier.name}` : ''}${amount}`);
      if (vat) console.log(`  ${vat.text}`);
      console.log(`  ${label}${tx(signature)}${signatures[0]?.holder ? `, ${signatures[0].holder.name}` : ''}`);
      for (const { problems, doubts, notes } of signatures) for (const text of [...problems, ...doubts, ...notes]) console.log(`  ${' '.repeat(label.length)}${text}`);
      for (const { level, place, text } of findings) console.log(`  ${tx(level).padEnd(width)} ${place}: ${text}`);
      console.log();
    }
    if (good.some(({ invoice }) => invoice.sold.length)) console.log(t`KDV oran listesinin tarihi ${shortDate(LIST_DATE)}, uyarıları bağlayıcı değildir.`);
    for (const { name, error } of bad) console.log(`${name}\n  ${t`açılamadı: ${error}`}\n`);
    const wrong = report.filter(({ findings, signature }) => signature === 'geçersiz' || findings.some(({ level }) => level === 'hata')).length;
    console.log(`${t`${report.length} belge, ${wrong} sorunlu`}${bad.length ? t`, ${bad.length} dosya açılamadı` : ''}`);
  }
  if (bad.length) return 2;
  return report.some(({ findings, signature }) => signature === 'geçersiz' || findings.some(({ level }) => level === 'hata')) ? 1 : 0;
}

setLanguage(parseArgs({ strict: false, options: { lang: { type: 'string' } } }).values.lang === 'tr' ? 'tr' : 'en');

try {
  process.exitCode = await main();
} catch (error) {
  console.error(`suret: ${reason(error)}`);
  process.exitCode = 2;
}
