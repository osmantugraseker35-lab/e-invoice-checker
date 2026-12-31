import { type Failed, type Finding, type Opened, attachments, open, parse, render, repeats, signedByOther, unwrap, verdict } from '../src/index.ts';
import { Frame } from './cerceve.ts';

/** Açılan belgelerin ağacı değil XML'i saklanır, binlerce fatura belleğe sığsın diye. */
type Row = Omit<Opened, 'root'> & { repeated?: Finding };

const find = <Kind extends HTMLElement>(id: string) => document.getElementById(id) as Kind;
const picker = find<HTMLInputElement>('dosya');
const status = find('durum');
const list = find('liste');
const sheet = find('belge');
const samples = [...document.querySelectorAll<HTMLButtonElement>('[data-ornek]')];
const frame = new Frame(find('kagit'));

const money = new Intl.NumberFormat('tr', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const moment = new Intl.DateTimeFormat('tr', { dateStyle: 'long', timeStyle: 'short' });
const day = (date: string) => date.slice(0, 10).split('-').reverse().join('.');

const STAMP = { geçerli: 'ASLI GİBİDİR', geçersiz: 'ASLI GİBİ DEĞİL', imzasız: 'İMZASIZ' };

let rows: Row[] = [];
let shown: Row | undefined;
let page = '';
let turn = 0;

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

const findings = ({ invoice, repeated }: Row): Finding[] => (repeated ? [...invoice.findings, repeated] : invoice.findings);

function summary(row: Row): string {
  const count = (wanted: string) => findings(row).filter(({ level }) => level === wanted).length;
  const parts = [[count('hata'), 'hata'], [count('uyarı'), 'uyarı']].filter(([number]) => number).map((part) => part.join(' '));
  return parts.join(', ') || 'sorun yok';
}

function show(row: Row): void {
  shown = row;
  const { invoice, signatures } = row;
  const root = unwrap(parse(row.source))[row.part]!;
  sheet.hidden = false;
  find('belge-adi').textContent = [invoice.kind || 'Belge', invoice.id].filter(Boolean).join(' ');

  const result = verdict(row);
  const stamp = find('kase');
  stamp.textContent = STAMP[result];
  stamp.dataset.sonuc = result;

  const about = find('imza');
  about.replaceChildren();
  if (result === 'imzasız') about.append(make('p', 'Belgede elektronik imza yok. Değiştirilip değiştirilmediği anlaşılamaz.'));
  if (result === 'geçerli') about.append(make('p', 'İmza belgeyle tutuyor, imzalandıktan sonra hiçbir yeri değişmemiş.'));
  for (const { problems, notes, certificate, time } of signatures) {
    for (const problem of problems) about.append(make('p', `${problem[0]?.toLocaleUpperCase('tr')}${problem.slice(1)}.`, 'hata'));
    if (certificate) {
      const { name, organization, number } = certificate.subject;
      about.append(make('p', `İmzalayan ${name || organization}${number ? ` (${number})` : ''}${time ? `, ${moment.format(time)}` : ''}`));
    }
    const other = signedByOther(row);
    if (other) about.append(make('p', 'Satıcının kendisi değil. Fatura özel entegratörle kesildiyse olağandır.', 'not'));
    for (const note of notes) about.append(make('p', `${note[0]?.toLocaleUpperCase('tr')}${note.slice(1)}.`, 'not'));
  }
  if (signatures.length) about.append(make('p', 'Sertifikayı verenin güvenilirliğine ve sertifikanın iptal edilip edilmediğine bakılmadı.', 'not'));

  const found = findings(row);
  find('bulgular').replaceChildren(
    ...found.map(({ level, place, text }) => {
      const item = make('li');
      item.append(make('b', level === 'bilgi' ? place : `${place}, ${level}`, level === 'hata' ? 'hata' : ''), text);
      return item;
    }),
  );
  if (!found.length) find('bulgular').append(make('li', 'Satırlar, vergiler, toplamlar ve kimlik numaraları tutuyor.'));

  const inner = attachments(root);
  find('ekler').replaceChildren();
  if (inner.length) {
    const names = make('ul');
    inner.forEach(({ name, mime, bytes }, index) => {
      const button = make('button', name || `ek ${index + 1}`);
      button.type = 'button';
      button.addEventListener('click', () => save(name || `ek-${index + 1}`, bytes, mime));
      const item = make('li');
      item.append(button);
      names.append(item);
    });
    find('ekler').append(make('h3', 'İçindeki dosyalar'), names);
  }

  const view = render(root);
  page = view.html;
  const remark = find('gorunum');
  remark.hidden = view.own;
  remark.textContent = view.problem ? `Faturanın kendi görünüm şablonu çalışmadı (${view.problem}). Suret'in görünümü kullanıldı.` : 'Faturada görünüm şablonu yok. Suret\'in görünümü kullanıldı.';
  frame.show(page);

  list.querySelectorAll('tbody tr').forEach((line, index) => line.toggleAttribute('aria-current', rows[index] === row));
}

function fill(): void {
  list.hidden = rows.length < 2;
  find('liste-adi').textContent = `${rows.length} belge`;
  list.querySelector('tbody')!.replaceChildren(
    ...(list.hidden ? [] : rows).map((row) => {
      const { invoice } = row;
      const line = make('tr');
      const name = make('td');
      const button = make('button', invoice.id || row.name);
      button.type = 'button';
      name.append(button);
      const signed = verdict(row);
      line.append(
        name,
        make('td', invoice.supplier.name),
        make('td', day(invoice.date)),
        make('td', invoice.payable === undefined ? '' : `${money.format(invoice.payable)} ${invoice.currency}`, 'sayi'),
        make('td', signed, signed === 'geçersiz' ? 'hata' : ''),
        make('td', summary(row), findings(row).some(({ level }) => level === 'hata') ? 'hata' : ''),
      );
      line.addEventListener('click', () => show(row));
      return line;
    }),
  );
}

interface Source {
  name: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

async function load(files: Source[], sample = ''): Promise<void> {
  const mine = ++turn;
  const next: Row[] = [];
  const failed: Failed[] = [];
  status.className = '';
  status.textContent = '';
  for (const button of samples) button.setAttribute('aria-pressed', String(button.dataset.ornek === sample));
  let drawn = performance.now();
  for (const file of files) {
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      failed.push({ name: file.name, error: 'okunamadı' });
      continue;
    }
    for await (const found of open(file.name, bytes)) {
      if (mine !== turn) return;
      if ('error' in found) failed.push(found);
      else {
        const { root: _, ...row } = found;
        next.push(row);
      }
      if (performance.now() - drawn > 100) {
        status.textContent = `${next.length} belge açıldı`;
        await new Promise((done) => setTimeout(done));
        drawn = performance.now();
      }
    }
  }
  if (mine !== turn) return;
  status.className = failed.length ? 'hata' : '';
  status.textContent = failed.map(({ name, error }) => `${name} açılamadı: ${error}`).join('\n');
  if (!next.length) return;
  rows = next;
  for (const [row, repeated] of repeats(rows)) row.repeated = repeated;
  fill();
  show(rows[0]!);
}

async function example(name: string): Promise<void> {
  await load([{ name: `${name}.xml`, arrayBuffer: async () => (await fetch(`ornek/${name}.xml`)).arrayBuffer() }], name);
}

find('sec').addEventListener('click', () => picker.click());
picker.addEventListener('change', () => {
  if (picker.files?.length) void load([...picker.files]);
  picker.value = '';
});
for (const button of samples) button.addEventListener('click', () => void example(button.dataset.ornek!));
find('yazdir').addEventListener('click', () => frame.print());
find('html').addEventListener('click', () => shown && save(`${shown.invoice.id || 'belge'}.html`, page, 'text/html'));
find('csv').addEventListener('click', () => {
  // Excel, = ile başlayan hücreyi formül sayar.
  const cell = (text: string) => `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
  const lines = rows.map((row) => {
    const { invoice, name } = row;
    const { supplier, customer } = invoice;
    return [name, invoice.kind, invoice.id, invoice.uuid, day(invoice.date), supplier.name, supplier.id, customer.name, customer.id, invoice.payable === undefined ? '' : String(invoice.payable).replace('.', ','), invoice.currency, verdict(row), findings(row).map(({ level, place, text }) => `${level}: ${place}, ${text}`).join('; ')];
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
