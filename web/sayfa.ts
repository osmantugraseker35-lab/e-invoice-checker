const uiEnglish = typeof document !== 'undefined' && document.documentElement.lang === 'en';
import { type Attachment, type Finding, LIST_DATE, inert, rateClashes, repeats, signedByOther, verdict } from '../src/index.ts';
import type { Result } from './guven-tip.ts';
import { Frame } from './cerceve.ts';
import type { Row } from './isci.ts';
import { Helper, Helpers } from './yardimci.ts';

const find = <Kind extends HTMLElement>(id: string) => document.getElementById(id) as Kind;
const picker = find<HTMLInputElement>('dosya');
const status = find('durum');
const list = find('liste');
const sheet = find('belge');
const samples = [...document.querySelectorAll<HTMLButtonElement>('[data-ornek]')];
const frame = new Frame(find('kagit'));

const money = new Intl.NumberFormat(uiEnglish ? 'en' : 'tr', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const moment = new Intl.DateTimeFormat(uiEnglish ? 'en' : 'tr', { dateStyle: 'long', timeStyle: 'short' });
const day = (date: string) => date.slice(0, 10).split('-').reverse().join('.');

const reasonLabels: Record<string, string> = {
  "Bağımsız kaynaktan aldığınız güvenilir kökü seçin.": "Select a trusted root certificate obtained from an independent source.",
  "Sertifika biçimini ve dosya sayısını kontrol edin.": "Check the certificate format and number of files.",
  "Zincirdeki bir sertifikanın süresi geçmiş.": "A certificate in the chain has expired.",
  "Sertifika henüz geçerli değil.": "The certificate is not yet valid.",
  "Kök, ara sertifika, imza veya geçerlilik tarihleri doğrulanamadı.": "Could not verify the root, intermediate certificate, signature or validity dates.",
  "Sertifika dosyası okunamadı veya denetim çalıştırılamadı.": "Could not read the certificate file or run the check.",
  "Güncel sertifika iptal listelerini ekleyin.": "Add current certificate revocation lists.",
  "Sunulan geçerli listelerde iptal kaydı bulunmadı.": "No revocation was found in the valid lists provided.",
  "Zincirde iptal edilmiş sertifika var. Bu imzaya güvenmeyin.": "A certificate in the chain has been revoked. Do not trust this signature.",
  "İptal listesinin süresi geçmiş.": "The revocation list has expired.",
  "İptal listesi okunamadı.": "Could not read the revocation list.",
  "Zincir için geçerli ve imzalı listeler eksik veya doğrulanamadı.": "Valid signed lists for the chain are missing or could not be verified."
};
const STAMP = { geçerli: (document.documentElement.lang === "en" ? "VALID SIGNATURE" : 'İMZA GEÇERLİ'), belirsiz: (document.documentElement.lang === "en" ? "UNKNOWN SIGNER" : 'İMZALAYAN BELİRSİZ'), geçersiz: (document.documentElement.lang === "en" ? "INVALID SIGNATURE" : 'İMZA GEÇERSİZ'), imzasız: (uiEnglish ? "UNSIGNED" : 'İMZASIZ') };

const helper = new Helpers();
let rows: Row[] = [];
let repeated = new Map<Row, Finding>();
let clashes = new Map<Row, Finding[]>();
let shown: Row | undefined;
let page = '';
let turn = 0;
let slow: ReturnType<typeof setTimeout> | undefined;

function make<Name extends keyof HTMLElementTagNameMap>(name: Name, text = '', kind = ''): HTMLElementTagNameMap[Name] {
  const element = document.createElement(name);
  element.textContent = text;
  if (kind) element.className = kind;
  return element;
}

function save(name: string, data: BlobPart, type: string): void {
  const link = make('a');
  link.href = URL.createObjectURL(new Blob([data], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

let reviews = new WeakMap<Row, Finding[]>();
const reportFindings = (row: Row): Finding[] => {
  const doubts = row.signatures.flatMap(({ doubts }) => doubts.map((text) => ({ level: 'uyarı' as const, place: (uiEnglish ? "Certificate" : 'Sertifika'), text })));
  const extra = reviews.get(row) ?? (row.signatures.some(({ valid, trusted }) => valid && !trusted) ? [
    {level: 'uyarı' as const, place: (uiEnglish ? "Certificate" : 'Sertifika'), text: (uiEnglish ? "Unknown certificate issuer. The identity of the signer could not be verified." : 'Sertifikayı veren tanınmıyor, kimin imzaladığı kanıtlanamadı.')},
  ] : []);
  return [...findings(row), ...doubts, ...extra];
};
const findings = (row: Row): Finding[] => {
  const again = repeated.get(row);
  return [...row.invoice.findings, ...(clashes.get(row) ?? []), ...(again ? [again] : [])];
};

function summary(row: Row): string {
  const count = (wanted: string) => reportFindings(row).filter(({ level }) => level === wanted).length;
  if (uiEnglish) {
    const errors = count('hata'), warnings = count('uyarı');
    return [errors && `${errors} error${errors === 1 ? '' : 's'}`, warnings && `${warnings} warning${warnings === 1 ? '' : 's'}`].filter(Boolean).join(', ') || 'No issues';
  }
  const parts = [[count('hata'), 'hata'], [count('uyarı'), 'uyarı']].filter(([number]) => number).map((part) => part.join(' '));
  return parts.join(', ') || (uiEnglish ? "No issues" : 'sorun yok');
}

function show(row: Row): void {
  shown = row;
  const { invoice, signatures } = row;
  sheet.hidden = false;
  find('belge-adi').textContent = [invoice.kind || 'Belge', invoice.id].filter(Boolean).join(' ');
  const gap = find('kdv');
  gap.hidden = !invoice.vat;
  gap.textContent = invoice.vat ? (rows.length > 1 ? `${invoice.id || row.name}: ` : '') + invoice.vat.text : '';

  const result = verdict(row);
  const stamp = find('kase');
  stamp.textContent = STAMP[result];
  stamp.dataset.sonuc = result;

  const about = find('imza');
  about.replaceChildren();
  if (result === 'imzasız') about.append(make('p', (uiEnglish ? "This document has no electronic signature. Changes cannot be verified." : 'Belgede elektronik imza yok. Değiştirilip değiştirilmediği anlaşılamaz.')));
  if (result === 'geçerli' || result === 'belirsiz') about.append(make('p', (uiEnglish ? "The signature matches the document. The signed content has not changed." : 'İmza belgeyle tutuyor, imzalandıktan sonra hiçbir yeri değişmemiş.')));
  for (const { problems, doubts, notes, certificate, time } of signatures) {
    for (const problem of [...problems, ...doubts]) about.append(make('p', `${problem[0]?.toLocaleUpperCase('tr')}${problem.slice(1)}.`, 'hata'));
    if (certificate) {
      const { name, organization, number } = certificate.subject;
      about.append(make('p', `${uiEnglish ? "Signed by" : "İmzalayan"} ${name || organization}${number ? ` (${number})` : ''}${time ? `, ${moment.format(time)}` : ''}`));
    }
    const other = signedByOther(row);
    if (other) about.append(make('p', (uiEnglish ? "The signer is not the seller. This is common when a service provider issues the invoice." : 'Satıcının kendisi değil. Fatura özel entegratörle kesildiyse olağandır.'), 'not'));
    for (const note of notes) about.append(make('p', `${note[0]?.toLocaleUpperCase('tr')}${note.slice(1)}.`, 'not'));
  }
  void review(row);

  const found = findings(row);
  find('bulgular').replaceChildren(
    ...found.map(({ level, place, text }) => {
      const item = make('li');
      item.append(make('b', level === 'bilgi' ? place : `${place}, ${uiEnglish ? (level === "hata" ? "error" : "warning") : level}`, level === 'hata' ? 'hata' : ''), text);
      return item;
    }),
  );
  if (!found.length) find('bulgular').append(make('li', (document.documentElement.lang === "en" ? "No discrepancies found in the items checked." : 'Denetlenebilen kalemlerde tutarsızlık bulunmadı.')));

  find('oran-tarihi').textContent = (uiEnglish ? `VAT rates as of ${day(LIST_DATE)}. Rate warnings are for reference only.` : `KDV oran listesinin tarihi ${day(LIST_DATE)}. Oran uyarıları bağlayıcı değildir.`);

  find('ekler').replaceChildren();
  find('gorunum').hidden = true;
  frame.clear();
  draw(row);
  list.querySelectorAll('tbody tr').forEach((line, index) => line.toggleAttribute('aria-current', filtered()[index] === row));
}

function files(inner: Attachment[]): void {
  if (!inner.length) return;
  const names = make('ul');
  inner.forEach(({ name, mime, bytes }, index) => {
    const label = name || (uiEnglish ? `attachment ${index + 1}` : `ek ${index + 1}`);
    const button = make('button', label);
    button.type = 'button';
    button.addEventListener('click', () => save(label, bytes, mime));
    const item = make('li');
    item.append(button);
    names.append(item);
  });
  find('ekler').replaceChildren(make('h3', (document.documentElement.lang === "en" ? "Attachments" : 'İçindeki dosyalar')), names);
}

function draw(row: Row, own = true, problem = ''): void {
  const say = (text: string) => {
    find('gorunum').textContent = text;
    find('gorunum').hidden = !text;
  };
  clearTimeout(slow);
  slow = setTimeout(say, 700, (uiEnglish ? "Rendering…" : 'Çiziliyor'));
  helper.ask({ source: row.source, part: row.part, own }, (answer) => {
    clearTimeout(slow);
    if (!answer) {
      if (own) draw(row, false, (uiEnglish ? "timed out" : 'çok uzun sürdü'));
      else say((document.documentElement.lang === "en" ? "Could not render invoice." : 'Fatura çizilemedi.'));
      return;
    }
    if (!('page' in answer)) return;
    page = answer.page.html;
    const trouble = problem || answer.page.problem;
    if (!trouble && answer.page.own) say('');
    if (trouble) say(uiEnglish ? `The invoice template failed (${trouble}). Using the default layout.` : `Faturanın kendi görünüm şablonu çalışmadı (${trouble}). Suret'in görünümü kullanıldı.`);
    else if (!answer.page.own) say(uiEnglish ? "No invoice template found. Using the default layout." : "Faturada görünüm şablonu yok. Suret'in görünümü kullanıldı.");
    files(answer.attachments);
    frame.show(page);
  });
}

const search = find<HTMLInputElement>('ara');
const onlyBad = find<HTMLInputElement>('sorunlu');
const plain = (text: string) => text.toLocaleLowerCase('tr').normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ı', 'i');
const bad = (row: Row) => row.invoice.vat !== undefined || reviews.get(row)?.some(f => f.level === 'hata') || verdict(row) === 'geçersiz' || findings(row).some(({ level }) => level === 'hata');

/** Listede görünenler: arama kutusundaki sözcüklerin hepsi geçmeli. */
function filtered(): Row[] {
  const words = plain(search.value).split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (onlyBad.checked && !bad(row)) return false;
    const { invoice, name } = row;
    const all = plain([invoice.id, invoice.supplier.name, invoice.supplier.id, invoice.customer.name, invoice.customer.id, day(invoice.date), name].join(' '));
    return words.every((word) => all.includes(word));
  });
}

function total(visible: Row[]): string {
  const sums = new Map<string, number>();
  for (const { invoice } of visible) if (invoice.payable !== undefined) sums.set(invoice.currency, (sums.get(invoice.currency) ?? 0) + invoice.payable);
  if (uiEnglish) return `Total payable (${visible.length} shown): ${[...sums].map(([currency, sum]) => `${money.format(sum)} ${currency}`).join(" + ") || "—"}`;
  const start = visible.length === rows.length ? 'Ö' : `${visible.length} belge, ö`;
  return `${start}denecek toplam ${[...sums].map(([currency, sum]) => `${money.format(sum)} ${currency}`).join(' + ') || 'yok'}`;
}

function fill(): void {
  list.hidden = rows.length < 2;
  find('liste-adi').textContent = (uiEnglish ? `${rows.length} ${rows.length === 1 ? "document" : "documents"}` : `${rows.length} belge`);
  const visible = filtered();
  find('toplam').textContent = total(visible);
  list.querySelector('tbody')!.replaceChildren(
    ...(list.hidden ? [] : visible).map((row) => {
      const { invoice } = row;
      const line = make('tr');
      const name = make('td');
      const button = make('button', invoice.id || row.name);
      button.type = 'button';
      name.append(button);
      const signed = verdict(row);
      const revoked = reviews.get(row)?.some(f => f.level === 'hata');
      line.append(
        name,
        make('td', invoice.supplier.name),
        make('td', day(invoice.date)),
        make('td', invoice.payable === undefined ? '' : `${money.format(invoice.payable)} ${invoice.currency}`, 'sayi'),
        make('td', uiEnglish ? STAMP[signed] : signed, signed === 'geçersiz' ? 'hata' : ''),
        make('td', [invoice.vat?.short, revoked ? (uiEnglish ? "Certificate revoked" : 'Sertifika iptali') : summary(row)].filter(Boolean).join(', '), invoice.vat || revoked || findings(row).some(({ level }) => level === 'hata') ? 'hata' : ''),
      );
      line.toggleAttribute('aria-current', row === shown);
      line.addEventListener('click', () => show(row));
      return line;
    }),
  );
}

interface Source {
  name: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

function report(lines: string[], wrong: boolean): void {
  status.className = wrong ? 'hata' : '';
  status.textContent = lines.join('\n');
}

async function load(sources: Source[], sample = ''): Promise<void> {
  const mine = ++turn;
  clearTimeout(slow);
  report([], false);
  for (const button of samples) button.setAttribute('aria-pressed', String(button.dataset.ornek === sample));
  const next: Row[] = [];
  const failed: string[] = [];
  const files: { name: string; bytes: Uint8Array<ArrayBuffer> }[] = [];
  for (const source of sources) {
    try {
      files.push({ name: source.name, bytes: new Uint8Array(await source.arrayBuffer()) });
    } catch {
      failed.push((uiEnglish ? `Could not read ${source.name}` : `${source.name} okunamadı`));
    }
  }
  if (mine !== turn) return;
  const finish = () => {
    report(failed, failed.length > 0);
    if (!next.length) return;
    rows = next;
    search.value = '';
    onlyBad.checked = false;
    repeated = repeats(rows);
    clashes = rateClashes(rows);
    fill();
    show(rows[0]!);
  };
  report([(uiEnglish ? "Opening…" : 'Açılıyor')], false);
  helper.ask({ files, sample: sample !== '' }, (answer) => {
    if (!answer) {
      failed.push(next.length ? (uiEnglish ? `Timed out after ${next.at(-1)?.name}. Processing stopped.` : `${next.at(-1)?.name} dosyasından sonrası çok uzun sürdü, bırakıldı`) : (uiEnglish ? "File processing timed out." : 'Dosya çok uzun sürdü, bırakıldı'));
      finish();
    } else if ('rows' in answer) {
      next.push(...answer.rows);
      failed.push(...answer.failed.map(({ name, error }) => (uiEnglish ? `Could not open ${name}: ${error}` : `${name} açılamadı: ${error}`)));
      if (answer.done) finish();
      else report([(uiEnglish ? `Opened ${next.length} ${next.length === 1 ? "document" : "documents"}` : `${next.length} belge açıldı`)], false);
    }
  });
}

async function example(names: string): Promise<void> {
  await load(names.split(' ').map((name) => ({ name: `${name}.xml`, arrayBuffer: async () => (await fetch(`ornek/${name}.xml`)).arrayBuffer() })), names);
}

find('sec').addEventListener('click', () => picker.click());
picker.addEventListener('change', () => {
  if (picker.files?.length) void load([...picker.files]);
  picker.value = '';
});
for (const button of samples) button.addEventListener('click', () => void example(button.dataset.ornek!));
find('yazdir').addEventListener('click', () => frame.print());
find('html').addEventListener('click', async () => {
  if (!shown) return;
  const name = `${shown.invoice.id || 'belge'}.html`;
  const drawn = page;
  const snapshot = await frame.snapshot();
  const doctype = /^\s*<!doctype[^>]*>/i.exec(drawn)?.[0] ?? '';
  save(name, inert(snapshot === undefined ? drawn : doctype + snapshot), 'text/html');
});
search.addEventListener('input', fill);
onlyBad.addEventListener('change', fill);

const writer = new Helper();
function saveExcel(button: HTMLElement, wanted: Row[], name: string): void {
  const label = button.textContent;
  button.textContent = (uiEnglish ? "Preparing…" : 'Hazırlanıyor');
  writer.ask({ excel: wanted.map((row) => ({ row, found: reportFindings(row).map(({ level, place, text }) => `${level}: ${place}, ${text}`).join('; ') })) }, (answer) => {
    button.textContent = answer ? label : (uiEnglish ? "Could not write file" : 'Yazılamadı');
    if (answer && 'excel' in answer) save(name, answer.excel, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  });
}
find('excel').addEventListener('click', () => saveExcel(find('excel'), filtered(), 'faturalar.xlsx'));
find('tek-excel').addEventListener('click', () => shown && saveExcel(find('tek-excel'), [shown], `${shown.invoice.id || 'fatura'}.xlsx`));
find('csv').addEventListener('click', () => {
  // Excel, = ile başlayan hücreyi formül sayar.
  const cell = (text: string) => `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
  const lines = filtered().map((row) => {
    const { invoice, name } = row;
    const { supplier, customer } = invoice;
    return [name, invoice.kind, invoice.id, invoice.uuid, day(invoice.date), supplier.name, supplier.id, customer.name, customer.id, invoice.payable === undefined ? '' : String(invoice.payable).replace('.', ','), invoice.currency, verdict(row), reportFindings(row).map(({ level, place, text }) => `${level}: ${place}, ${text}`).join('; ')];
  });
  const heads = ['Dosya', 'Tür', 'No', 'ETTN', 'Tarih', 'Satıcı', 'Satıcı VKN', 'Alıcı', 'Alıcı VKN', 'Ödenecek', 'Para birimi', 'İmza', 'Bulgular'];
  save('faturalar.csv', `\ufeff${[heads, ...lines].map((line) => line.map(cell).join(';')).join('\r\n')}`, 'text/csv');
});

let over = 0;
addEventListener('dragenter', (event) => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  over++;
  document.body.classList.add('surukle');
});
addEventListener('dragleave', () => {
  over = Math.max(0, over - 1);
  if (!over) document.body.classList.remove('surukle');
});
addEventListener('dragover', (event) => event.preventDefault());
addEventListener('drop', (event) => {
  event.preventDefault();
  over = 0;
  document.body.classList.remove('surukle');
  if (event.dataTransfer?.files.length) void load([...event.dataTransfer.files]);
});

void example('oynanmis');

let generation = 0;
let cancelReview: (() => void) | undefined;
async function review(row: Row): Promise<void> {
  const id = ++generation;
  cancelReview?.();
  const panel = find('guven');
  // Sağlayıcı tanınıyorsa zincire ve iptale belge açılırken bakıldı.
  panel.hidden = verdict(row) !== 'belirsiz' || row.signatures.every(({ certificate, trusted }) => trusted || !certificate || certificate.own);
  const output = find('guven-sonuc');
  output.replaceChildren();
  if (panel.hidden) return;
  if (row.signatures.every(s => !s.valid || !s.certificate || s.certificate.own)) {
    output.textContent = (uiEnglish ? "Trust could not be established. The signature is invalid or the certificate is missing or self-signed. Revocation status unknown." : 'Güven doğrulanamadı. İmza geçersiz, sertifika eksik veya kendi imzalı. İptal durumu bilinmiyor.');
    return;
  }
  const selected = (name: string) => Array.from(find<HTMLInputElement>(name).files ?? []);
  const roots = selected('kok'), chain = selected('ara-sertifika'), lists = selected('sil');
  if (!roots.length) {
    output.textContent = (uiEnglish ? "This provider is not listed. Select the root certificate and revocation list from the provider’s official site to check them here." : 'Bu sağlayıcı listemizde yok. Kök sertifikasını ve iptal listesini sağlayıcının kendi sitesinden alıp seçerseniz burada denetlenir.');
    return;
  }
  const all = [...roots,...chain,...lists];
  if (all.length > 38 || all.reduce((n,f) => n + f.size,0) > 32 * 1024 * 1024) {
    output.textContent = (uiEnglish ? "Select up to 38 files totaling no more than 32 MB." : 'Denetlenemedi. En çok 38 dosya ve toplam 32 MB seçin.');
    return;
  }
  const load = (files: File[]) => Promise.all(files.map(async f => new Uint8Array(await f.arrayBuffer())));
  output.textContent = (uiEnglish ? "Checking certificates…" : 'Sertifikalar denetleniyor…');
  try {
    const [anchors, extra, crls] = await Promise.all([load(roots), load(chain), load(lists)]);
    if (id !== generation) return;
    output.replaceChildren();
    const results: Finding[] = [];
    for (const [index, sig] of row.signatures.entries()) {
      const line = make('span');
      const prefix = row.signatures.length > 1 ? uiEnglish ? `Signature ${index + 1} · ` : (index + 1) + '. imza · ' : '';
      output.append(line);
      if (!sig.certificate || !sig.valid || sig.certificate.own) {
        line.textContent = prefix + (uiEnglish ? "Trust could not be established. The signature is missing or invalid, or the certificate is self-signed. Revocation status unknown." : 'Güven doğrulanamadı. İmza eksik, geçersiz veya sertifika kendi imzalı. İptal durumu bilinmiyor.');
        results.push({level:'uyarı',place:(uiEnglish ? "Certificate" : 'Sertifika'),text:line.textContent});
        continue;
      }
      line.textContent = prefix + 'Denetleniyor…';
      const worker = new Worker(new URL('./guven-isci.js',import.meta.url), {type:'module'});
      const result = await new Promise<Result | undefined>(resolve => {
        const finish = (value?: Result) => { clearTimeout(timer); worker.terminate(); resolve(value); };
        const timer = setTimeout(() => finish(), 30000);
        cancelReview = () => finish();
        worker.onmessage = (event: MessageEvent<Result>) => finish(event.data);
        worker.onerror = () => finish();
        worker.postMessage({leaf:sig.certificate!.bytes,chain:[...extra,...sig.intermediates ?? []],roots:anchors,lists:crls});
      });
      if (id !== generation) return;
      cancelReview = undefined;
      if (!result) {
        line.textContent = prefix + (uiEnglish ? "Check incomplete. Trust and revocation status are unknown." : 'Denetim tamamlanamadı. Güven ve iptal durumu bilinmiyor.');
        results.push({level:'uyarı',place:(uiEnglish ? "Certificate" : 'Sertifika'),text:line.textContent});
        continue;
      }
      const trust = result.trusted ? (uiEnglish ? "The certificate chain leads to the selected root." : 'Zincir seçilen köke bağlandı.') : (uiEnglish ? "Could not verify the certificate chain." : 'Zincir doğrulanamadı.');
      const status = {clear:'', revoked:(uiEnglish ? "REVOKED" : 'İPTAL'), unknown:(uiEnglish ? "Revocation status unknown." : 'İptal durumu bilinmiyor.')}[result.revocation];
      line.textContent = [prefix,trust,status,uiEnglish ? (reasonLabels[result.reason] ?? result.reason) : result.reason].filter(Boolean).join(' ');
      results.push({level:result.revocation === 'revoked' ? 'hata' : result.revocation === 'clear' ? 'bilgi' : 'uyarı',place:(uiEnglish ? "Certificate" : 'Sertifika'),text:line.textContent});
      if (result.revocation === 'revoked') {
        reviews.set(row,[...results,{level:'uyarı',place:(uiEnglish ? "Certificate" : 'Sertifika'),text:(uiEnglish ? "Verification is still in progress." : 'Denetim henüz tamamlanmadı.')}]);
        line.className = 'hata';
        find('kase').textContent = (uiEnglish ? "CERTIFICATE REVOKED" : 'SERTİFİKA İPTALİ');
        find('kase').dataset.sonuc = 'geçersiz';
      }
    }
    reviews.set(row,results);
    fill();
  } catch {
    if (id === generation) output.textContent = (uiEnglish ? "Verification failed. Check the selected files." : 'Denetim yapılamadı. Dosyaları kontrol edin.');
  }
}
for (const key of ['kok','ara-sertifika','sil']) {
  find(key).addEventListener('change', () => { reviews = new WeakMap(); fill(); if (shown) show(shown); });
}
