import { type Attachment, type Finding, LIST_DATE, inert, rateClashes, repeats, signedByOther, verdict } from '../src/index.ts';
import type { Result } from './guven-tip.ts';
import { Frame } from './cerceve.ts';
import type { Row } from './isci.ts';
import { Helper, Helpers } from './yardimci.ts';
import { type Lang, language, locale, setLanguage, shortDate as day, t, tx } from '../src/dil.ts';

const find = <Kind extends HTMLElement>(id: string) => document.getElementById(id) as Kind;
const picker = find<HTMLInputElement>('dosya');
const status = find('durum');
const list = find('liste');
const sheet = find('belge');
const samples = [...document.querySelectorAll<HTMLButtonElement>('[data-ornek]')];
const frame = new Frame(find('kagit'));

const money = { format: (value: number) => new Intl.NumberFormat(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value) };
const moment = { format: (date: Date) => new Intl.DateTimeFormat(locale(), { dateStyle: 'long', timeStyle: 'short' }).format(date) };
// Seçimi sayfanın başındaki betik yapar ve <html lang> ile bildirir.
setLanguage(document.documentElement.lang === 'tr' ? 'tr' : 'en');
const capital = (text: string) => `${text[0]?.toLocaleUpperCase(language())}${text.slice(1)}.`;

const STAMP = { geçerli: 'İMZA GEÇERLİ', belirsiz: 'İMZALAYAN BELİRSİZ', geçersiz: 'İMZA GEÇERSİZ', imzasız: 'İMZASIZ' };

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
  const doubts = row.signatures.flatMap(({ doubts }) => doubts.map((text) => ({ level: 'uyarı' as const, place: t`Sertifika`, text })));
  const extra = reviews.get(row) ?? (row.signatures.some(({ valid, trusted }) => valid && !trusted) ? [
    {level: 'uyarı' as const, place: t`Sertifika`, text: t`Sertifikayı veren tanınmıyor, kimin imzaladığı kanıtlanamadı.`},
  ] : []);
  return [...findings(row), ...doubts, ...extra];
};
const findings = (row: Row): Finding[] => {
  const again = repeated.get(row);
  return [...row.invoice.findings, ...(clashes.get(row) ?? []), ...(again ? [again] : [])];
};

function summary(row: Row): string {
  const count = (wanted: string) => reportFindings(row).filter(({ level }) => level === wanted).length;
  const parts = (['hata', 'uyarı'] as const).map((level) => [count(level), tx(level)] as const).filter(([number]) => number)
    .map(([number, word]) => `${number} ${word}${language() === 'en' && number > 1 ? 's' : ''}`);
  return parts.join(', ') || t`sorun yok`;
}

function show(row: Row): void {
  shown = row;
  const { invoice, signatures } = row;
  sheet.hidden = false;
  find('belge-adi').textContent = [invoice.kind || t`Belge`, invoice.id].filter(Boolean).join(' ');
  const gap = find('kdv');
  gap.hidden = !invoice.vat;
  gap.textContent = invoice.vat ? (rows.length > 1 ? `${invoice.id || row.name}: ` : '') + invoice.vat.text : '';

  const result = verdict(row);
  const stamp = find('kase');
  stamp.textContent = tx(STAMP[result]);
  stamp.dataset.sonuc = result;

  const about = find('imza');
  about.replaceChildren();
  if (result === 'imzasız') about.append(make('p', t`Belgede elektronik imza yok. Değiştirilip değiştirilmediği anlaşılamaz.`));
  if (result === 'geçerli' || result === 'belirsiz') about.append(make('p', t`İmza belgeyle tutuyor, imzalandıktan sonra hiçbir yeri değişmemiş.`));
  for (const { problems, doubts, notes, certificate, time } of signatures) {
    for (const problem of [...problems, ...doubts]) about.append(make('p', capital(problem), 'hata'));
    if (certificate) {
      const { name, organization, number } = certificate.subject;
      about.append(make('p', t`İmzalayan ${name || organization}${number ? ` (${number})` : ''}${time ? `, ${moment.format(time)}` : ''}`));
    }
    const other = signedByOther(row);
    if (other) about.append(make('p', t`Satıcının kendisi değil. Fatura özel entegratörle kesildiyse olağandır.`, 'not'));
    for (const note of notes) about.append(make('p', capital(note), 'not'));
  }
  void review(row);

  const found = findings(row);
  find('bulgular').replaceChildren(
    ...found.map(({ level, place, text }) => {
      const item = make('li');
      const where = place.charAt(0).toLocaleUpperCase(language()) + place.slice(1);
      item.append(make('b', level === 'bilgi' ? where : `${where}, ${tx(level)}`, level === 'hata' ? 'hata' : ''), text);
      return item;
    }),
  );
  if (!found.length) find('bulgular').append(make('li', t`Denetlenebilen kalemlerde tutarsızlık bulunmadı.`));

  find('oran-tarihi').textContent = t`KDV oran listesinin tarihi ${day(LIST_DATE)}. Oran uyarıları bağlayıcı değildir.`;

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
    const label = name || `ek ${index + 1}`;
    const button = make('button', label);
    button.type = 'button';
    button.addEventListener('click', () => save(label, bytes, mime));
    const item = make('li');
    item.append(button);
    names.append(item);
  });
  find('ekler').replaceChildren(make('h3', t`İçindeki dosyalar`), names);
}

function draw(row: Row, own = true, problem = ''): void {
  const say = (text: string) => {
    find('gorunum').textContent = text;
    find('gorunum').hidden = !text;
  };
  clearTimeout(slow);
  slow = setTimeout(say, 700, t`Çiziliyor`);
  helper.ask({ lang: language(), source: row.source, part: row.part, own }, (answer) => {
    clearTimeout(slow);
    if (!answer) {
      if (own) draw(row, false, t`çok uzun sürdü`);
      else say(t`Fatura çizilemedi.`);
      return;
    }
    if (!('page' in answer)) return;
    page = answer.page.html;
    const trouble = problem || answer.page.problem;
    if (!trouble && answer.page.own) say('');
    if (trouble) say(t`Faturanın kendi görünüm şablonu çalışmadı (${trouble}). Suret'in görünümü kullanıldı.`);
    else if (!answer.page.own) say(t`Faturada görünüm şablonu yok. Suret'in görünümü kullanıldı.`);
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
  const all = [...sums].map(([currency, sum]) => `${money.format(sum)} ${currency}`).join(' + ') || t`yok`;
  return visible.length === rows.length ? t`Ödenecek toplam ${all}` : t`${visible.length} belge, ödenecek toplam ${all}`;
}

function fill(): void {
  list.hidden = rows.length < 2;
  find('liste-adi').textContent = t`${rows.length} belge`;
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
        make('td', tx(signed), signed === 'geçersiz' ? 'hata' : ''),
        make('td', [invoice.vat?.short, revoked ? t`Sertifika iptali` : summary(row)].filter(Boolean).join(', '), invoice.vat || revoked || findings(row).some(({ level }) => level === 'hata') ? 'hata' : ''),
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

let loaded: { sources: Source[]; sample: string } | undefined;

/** `keep`: aynı dosyalar yeniden okunuyorsa arama ve süzgeç olduğu gibi kalır. */
async function load(sources: Source[], sample = '', open = 0, keep = false): Promise<void> {
  const mine = ++turn;
  loaded = { sources, sample };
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
      failed.push(t`${source.name} okunamadı`);
    }
  }
  if (mine !== turn) return;
  const finish = () => {
    report(failed, failed.length > 0);
    if (!next.length) return;
    rows = next;
    if (!keep) {
      search.value = '';
      onlyBad.checked = false;
    }
    repeated = repeats(rows);
    clashes = rateClashes(rows);
    fill();
    show(rows[open] ?? rows[0]!);
  };
  report([t`Açılıyor`], false);
  helper.ask({ lang: language(), files, sample: sample !== '' }, (answer) => {
    if (!answer) {
      failed.push(next.length ? t`${next.at(-1)?.name} dosyasından sonrası çok uzun sürdü, bırakıldı` : t`Dosya çok uzun sürdü, bırakıldı`);
      finish();
    } else if ('rows' in answer) {
      next.push(...answer.rows);
      failed.push(...answer.failed.map(({ name, error }) => t`${name} açılamadı: ${error}`));
      if (answer.done) finish();
      else report([t`${next.length} belge açıldı`], false);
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
  const name = `${shown.invoice.id || tx('belge')}.html`;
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
  button.textContent = t`Hazırlanıyor`;
  writer.ask({ lang: language(), excel: wanted.map((row) => ({ row, found: reportFindings(row).map(({ level, place, text }) => `${tx(level)}: ${place}, ${text}`).join('; ') })) }, (answer) => {
    button.textContent = answer ? label : t`Yazılamadı`;
    if (answer && 'excel' in answer) save(name, answer.excel, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  });
}
find('excel').addEventListener('click', () => saveExcel(find('excel'), filtered(), `${tx('faturalar')}.xlsx`));
find('tek-excel').addEventListener('click', () => shown && saveExcel(find('tek-excel'), [shown], `${shown.invoice.id || t`fatura`}.xlsx`));
find('csv').addEventListener('click', () => {
  // Excel, = ile başlayan hücreyi formül sayar.
  const cell = (text: string) => `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
  const [decimal, separator] = language() === 'en' ? ['.', ','] : [',', ';'];
  const lines = filtered().map((row) => {
    const { invoice, name } = row;
    const { supplier, customer } = invoice;
    return [name, invoice.kind, invoice.id, invoice.uuid, day(invoice.date), supplier.name, supplier.id, customer.name, customer.id, invoice.payable === undefined ? '' : String(invoice.payable).replace('.', decimal), invoice.currency, tx(verdict(row)), reportFindings(row).map(({ level, place, text }) => `${tx(level)}: ${place}, ${text}`).join('; ')];
  });
  const heads = [t`Dosya`, t`Tür`, t`No`, 'ETTN', t`Tarih`, t`Satıcı`, t`Satıcı VKN`, t`Alıcı`, t`Alıcı VKN`, t`Ödenecek`, t`Para birimi`, t`İmza`, t`Bulgular`];
  save(`${tx('faturalar')}.csv`, `\ufeff${[heads, ...lines].map((line) => line.map(cell).join(separator)).join('\r\n')}`, 'text/csv');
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

// Sayfadaki sabit yazılar Türkçedir, karşılıkları en.ts'te. Faturadan gelen içerik yazılmadan önce toplanır.
const written: [Node, string][] = [];
const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
for (let node = walker.nextNode(); node; node = walker.nextNode()) {
  if (node.textContent!.trim() && !node.parentElement!.closest('script, #dil, #tema')) written.push([node, node.textContent!]);
}
const labelled = ['aria-label', 'title', 'placeholder'].flatMap((name) =>
  [...document.querySelectorAll(`[${name}]`)].map((element) => [element, name, element.getAttribute(name)!] as const));

const themeButton = find('tema');
const langButton = find('dil');
const system = matchMedia('(prefers-color-scheme: dark)');
const dark = () => (document.documentElement.dataset.tema ? document.documentElement.dataset.tema === 'koyu' : system.matches);

function themed(): void {
  themeButton.textContent = dark() ? t`Açık tema` : t`Koyu tema`;
  if (!document.documentElement.dataset.tema) return;
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]')) meta.content = dark() ? '#1a1936' : '#f7dde1';
}

function translate(): void {
  for (const [node, text] of written) node.textContent = text.replace(text.trim(), () => tx(text.trim()));
  for (const [element, name, text] of labelled) element.setAttribute(name, tx(text));
  for (const element of document.querySelectorAll<HTMLElement>('[data-tr]')) {
    if (element instanceof HTMLMetaElement) element.content = tx(element.dataset.tr!);
    else element.textContent = tx(element.dataset.tr!);
  }
  langButton.textContent = language() === 'en' ? 'Türkçe' : 'English';
  langButton.lang = language() === 'en' ? 'tr' : 'en';
  themed();
  document.documentElement.dataset.hazir = '';
}

themeButton.addEventListener('click', () => {
  document.documentElement.dataset.tema = dark() ? 'acik' : 'koyu';
  try { localStorage.setItem('suret-tema', document.documentElement.dataset.tema); } catch {}
  themed();
});
system.addEventListener('change', themed);
// Bulgular açılışta yazıldığı için dil değişince dosyalar yeniden okunur.
langButton.addEventListener('click', () => {
  const next: Lang = language() === 'en' ? 'tr' : 'en';
  document.documentElement.lang = next;
  try { localStorage.setItem('e-invoice-checker:language', next); } catch {}
  const url = new URL(location.href);
  url.searchParams.set('lang', next);
  history.replaceState(null, '', url);
  setLanguage(next);
  translate();
  if (loaded) void load(loaded.sources, loaded.sample, shown ? Math.max(0, rows.indexOf(shown)) : 0, true);
});
themeButton.hidden = false;
langButton.hidden = false;
translate();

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
    output.textContent = t`Güven doğrulanamadı. İmza geçersiz, sertifika eksik veya kendi imzalı. İptal durumu bilinmiyor.`;
    return;
  }
  const selected = (name: string) => Array.from(find<HTMLInputElement>(name).files ?? []);
  const roots = selected('kok'), chain = selected('ara-sertifika'), lists = selected('sil');
  if (!roots.length) {
    output.textContent = t`Bu sağlayıcı listemizde yok. Kök sertifikasını ve iptal listesini sağlayıcının kendi sitesinden alıp seçerseniz burada denetlenir.`;
    return;
  }
  const all = [...roots,...chain,...lists];
  if (all.length > 38 || all.reduce((n,f) => n + f.size,0) > 32 * 1024 * 1024) {
    output.textContent = t`Denetlenemedi. En çok 38 dosya ve toplam 32 MB seçin.`;
    return;
  }
  const load = (files: File[]) => Promise.all(files.map(async f => new Uint8Array(await f.arrayBuffer())));
  output.textContent = t`Sertifikalar denetleniyor…`;
  try {
    const [anchors, extra, crls] = await Promise.all([load(roots), load(chain), load(lists)]);
    if (id !== generation) return;
    output.replaceChildren();
    const results: Finding[] = [];
    for (const [index, sig] of row.signatures.entries()) {
      const line = make('span');
      const prefix = row.signatures.length > 1 ? t`${index + 1}. imza · ` : '';
      output.append(line);
      if (!sig.certificate || !sig.valid || sig.certificate.own) {
        line.textContent = prefix + t`Güven doğrulanamadı. İmza eksik, geçersiz veya sertifika kendi imzalı. İptal durumu bilinmiyor.`;
        results.push({level:'uyarı',place:t`Sertifika`,text:line.textContent});
        continue;
      }
      line.textContent = prefix + t`Denetleniyor…`;
      const worker = new Worker(new URL('./guven-isci.js',import.meta.url), {type:'module'});
      const result = await new Promise<Result | undefined>(resolve => {
        const finish = (value?: Result) => { clearTimeout(timer); worker.terminate(); resolve(value); };
        const timer = setTimeout(() => finish(), 30000);
        cancelReview = () => finish();
        worker.onmessage = (event: MessageEvent<Result>) => finish(event.data);
        worker.onerror = () => finish();
        worker.postMessage({lang:language(),leaf:sig.certificate!.bytes,chain:[...extra,...sig.intermediates ?? []],roots:anchors,lists:crls});
      });
      if (id !== generation) return;
      cancelReview = undefined;
      if (!result) {
        line.textContent = prefix + t`Denetim tamamlanamadı. Güven ve iptal durumu bilinmiyor.`;
        results.push({level:'uyarı',place:t`Sertifika`,text:line.textContent});
        continue;
      }
      const trust = result.trusted ? t`Zincir seçilen köke bağlandı.` : t`Zincir doğrulanamadı.`;
      const status = {clear:'', revoked:t`İPTAL`, unknown:t`İptal durumu bilinmiyor.`}[result.revocation];
      line.textContent = [prefix,trust,status,result.reason].filter(Boolean).join(' ');
      results.push({level:result.revocation === 'revoked' ? 'hata' : result.revocation === 'clear' ? 'bilgi' : 'uyarı',place:t`Sertifika`,text:line.textContent});
      if (result.revocation === 'revoked') {
        reviews.set(row,[...results,{level:'uyarı',place:t`Sertifika`,text:t`Denetim henüz tamamlanmadı.`}]);
        line.className = 'hata';
        find('kase').textContent = t`SERTİFİKA İPTALİ`;
        find('kase').dataset.sonuc = 'geçersiz';
      }
    }
    reviews.set(row,results);
    fill();
  } catch {
    if (id === generation) output.textContent = t`Denetim yapılamadı. Dosyaları kontrol edin.`;
  }
}
for (const key of ['kok','ara-sertifika','sil']) {
  find(key).addEventListener('change', () => { reviews = new WeakMap(); fill(); if (shown) show(shown); });
}
