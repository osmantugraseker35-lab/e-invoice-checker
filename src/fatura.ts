import { Node } from './dugum.ts';
import { DS } from './imza.ts';
import { type Sold, plainName, unusualRates } from './oran.ts';
import { amountInWords } from './yazi.ts';
import { number as formatted, t, tx } from './dil.ts';

export type Level = 'hata' | 'uyarı' | 'bilgi';

export interface Finding {
  level: Level;
  /** Neresi: "3. satır", "KDV %20", "Toplamlar". */
  place: string;
  text: string;
}

export interface Party {
  name: string;
  /** VKN ya da TCKN. */
  id: string;
  scheme: string;
}

export interface Invoice {
  kind: string;
  id: string;
  uuid: string;
  date: string;
  profile: string;
  type: string;
  currency: string;
  supplier: Party;
  customer: Party;
  payable: number | undefined;
  lines: number;
  findings: Finding[];
  /** Yazılan KDV oranıyla kesilen tutar tutmuyorsa tek cümlelik özeti. */
  vat: VatGap | undefined;
  /** Oranı başka faturalarla karşılaştırılabilen satırlar. */
  sold: Sold[];
}

export interface VatGap {
  text: string;
  /** Listede gösterilen kısa hâli. */
  short: string;
}

/** Yazılan orana uymayan bir KDV kalemi: `basis` üzerinden %`percent` yerine `amount` alınmış. */
interface Charged {
  percent: number;
  basis: number;
  amount: number;
  line: string;
}

export const KINDS: Record<string, string> = {
  Invoice: 'Fatura',
  CreditNote: 'Müstahsil makbuzu',
  DespatchAdvice: 'İrsaliye',
  ReceiptAdvice: 'İrsaliye yanıtı',
  ApplicationResponse: 'Uygulama yanıtı',
};

/** Yolun gösterdiği ilk öğe. Ad alanı ön eki belgeden belgeye değiştiği için yalnızca yerel ada bakılır. */
const at = (node: Node | undefined, path: string): Node | undefined => path.split('/').reduce<Node | undefined>((from, name) => from?.children.find(({ local }) => local === name), node);
const all = (node: Node | undefined, name: string): Node[] => node?.children.filter(({ local }) => local === name) ?? [];
const text = (node: Node | undefined, path: string): string => at(node, path)?.text.trim() ?? '';
const number = (node: Node | undefined, path: string): number | undefined => {
  const value = text(node, path);
  return /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(value) ? Number(value) : undefined;
};

const near = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= tolerance + 1e-6 * Math.max(1, Math.abs(a) * 1e-6);
const sum = (list: (number | undefined)[]) => list.reduce<number>((total, value) => total + (value ?? 0), 0);
const rate = { format: (value: number) => formatted(value, { maximumFractionDigits: 8, useGrouping: false }) };
const isCharge = (node: Node) => ['true', '1'].includes(text(node, 'ChargeIndicator'));
const money = { format: (value: number) => formatted(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) };

export function validVkn(id: string): boolean {
  if (!/^\d{10}$/.test(id)) return false;
  let total = 0;
  for (let place = 0; place < 9; place++) {
    const digit = (Number(id[place]) + 9 - place) % 10;
    if (digit) total += (digit * 2 ** (9 - place)) % 9 || 9;
  }
  return (10 - (total % 10)) % 10 === Number(id[9]);
}

export function validTckn(id: string): boolean {
  if (!/^[1-9]\d{10}$/.test(id)) return false;
  const digits = [...id].map(Number);
  const odd = sum([0, 2, 4, 6, 8].map((place) => digits[place]));
  const even = sum([1, 3, 5, 7].map((place) => digits[place]));
  return (odd * 7 - even + 100) % 10 === digits[9] && sum(digits.slice(0, 10)) % 10 === digits[10];
}

export function validIban(iban: string): boolean {
  const all = iban.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(all) || (all.startsWith('TR') && !/^TR\d{24}$/.test(all))) return false;
  const digits = [...all.slice(4), ...all.slice(0, 4)].map((letter) => Number.parseInt(letter, 36)).join('');
  return BigInt(digits) % 97n === 1n;
}

const LIRA = /^TR[YL]$/;

/** Kimliği bilinmeyen alıcı için kullanılan numaralar. */
const ANYONE = new Set(['11111111111', '2222222222']);

function party(node: Node | undefined): Party {
  const ids = all(at(node, 'Party'), 'PartyIdentification').map((found) => at(found, 'ID'));
  const id = ids.find((found) => /^(?:VKN|TCKN)$/i.test(found?.attribute('schemeID') ?? '')) ?? ids[0];
  const person = [text(node, 'Party/Person/FirstName'), text(node, 'Party/Person/FamilyName')].filter(Boolean).join(' ');
  return { name: text(node, 'Party/PartyName/Name') || person, id: id?.text.trim() ?? '', scheme: id?.attribute('schemeID')?.toUpperCase() ?? '' };
}

interface Tax {
  name: string;
  code: string;
  base: number | undefined;
  amount: number | undefined;
  percent: number | undefined;
  /** Hesaplanan ama toplama eklenmeyen vergi: stopaj düşülür, teşvikli yatırımın KDV'si hiç alınmaz. */
  minus: boolean;
  node: Node;
}

function taxes(total: Node): Tax[] {
  return all(total, 'TaxSubtotal').map((node) => {
    const code = text(node, 'TaxCategory/TaxScheme/TaxTypeCode');
    return {
      name: code === '0015' ? t`KDV` : text(node, 'TaxCategory/TaxScheme/Name') || code,
      code,
      base: number(node, 'TaxableAmount'),
      amount: number(node, 'TaxAmount'),
      percent: number(node, 'Percent') ?? number(node, 'TaxCategory/Percent'),
      minus: number(node, 'CalculationSequenceNumeric') === -1,
      node,
    };
  });
}

const signed = (list: Tax[]) => sum(list.map(({ amount, minus }) => (minus ? -(amount ?? 0) : amount)));
const collected = (list: Tax[]) => sum(list.map(({ amount, minus }) => (minus ? 0 : amount)));

/** Belgeden okunanlar ve hesapta, kimliklerde bulunan sorunlar. */
export function inspect(root: Node, now = new Date()): Invoice {
  const body = root.children.find(({ kind }) => kind === 'element');
  const findings: Finding[] = [];
  const say = (level: Level, place: string, text: string) => findings.push({ level, place, text });
  const kind = tx(KINDS[body?.local ?? ''] ?? '');
  const date = text(body, 'IssueDate');
  const currency = text(body, 'DocumentCurrencyCode');
  const totals = at(body, 'LegalMonetaryTotal');
  const lines = [...all(body, 'InvoiceLine'), ...all(body, 'CreditNoteLine')];
  const invoice: Invoice = {
    kind,
    id: text(body, 'ID'),
    uuid: text(body, 'UUID'),
    date,
    profile: text(body, 'ProfileID'),
    type: text(body, 'InvoiceTypeCode') || text(body, 'CreditNoteTypeCode'),
    currency,
    supplier: party(at(body, 'AccountingSupplierParty') ?? at(body, 'DespatchSupplierParty') ?? at(body, 'SenderParty')),
    customer: party(at(body, 'AccountingCustomerParty') ?? at(body, 'DeliveryCustomerParty') ?? at(body, 'ReceiverParty')),
    payable: number(totals, 'PayableAmount'),
    lines: lines.length || all(body, 'DespatchLine').length,
    findings,
    vat: undefined,
    sold: [],
  };
  if (!kind) {
    say('hata', t`Belge`, body ? t`<${body.name}> bilinen bir e-belge değil` : t`belge boş`);
    return invoice;
  }

  const show = (value: number | undefined) => (value === undefined ? t`yok` : `${money.format(value)}${currency && !LIRA.test(currency) ? ` ${currency}` : ''}`);
  /** `others`: hesabı başka kuran ama doğru sayılan faturalarda çıkabilecek değerler. */
  const equal = (place: string, what: string, written: number | undefined, wanted: number, tolerance: number, others: number[] = []) => {
    if (written === undefined || [wanted, ...others].some((value) => near(written, value, tolerance))) return;
    say('hata', place, t`${what} ${show(written)} yazılmış, hesaba göre ${show(wanted)}`);
  };

  // Kimlik
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(invoice.uuid)) say('hata', 'ETTN', invoice.uuid ? t`${invoice.uuid} geçerli bir ETTN değil` : t`ETTN yok`);
  if (body?.local === 'Invoice') {
    const year = /^[A-Z0-9]{3}(20\d\d)\d{9}$/.exec(invoice.id)?.[1];
    if (!year) say('hata', t`Fatura no`, t`${invoice.id || t`boş`}: üç harf, yıl ve dokuz rakamdan oluşmalı`);
    else if (date && !date.startsWith(year)) say('hata', t`Fatura no`, t`numaradaki yıl ${year}, fatura tarihi ${date}`);
  }
  if (!/^\d{4}-\d\d-\d\d/.test(date) || Number.isNaN(Date.parse(date.slice(0, 10)))) say('hata', t`Tarih`, t`${date || t`boş`}: okunamıyor`);
  else if (Date.parse(date.slice(0, 10)) > now.getTime() + 864e5) say('uyarı', t`Tarih`, t`${date} ileri bir tarih`);
  for (const [place, { id, scheme }] of [[t`Satıcı`, invoice.supplier], [t`Alıcı`, invoice.customer]] as const) {
    if (!id && lines.length) say('uyarı', place, t`VKN ya da TCKN yok`);
    else if (!id) continue;
    else if (ANYONE.has(id)) say('bilgi', place, t`${id}, kimliği belirtilmeyen alıcılar için kullanılan numara`);
    else if (scheme === 'VKN' ? !validVkn(id) : scheme === 'TCKN' ? !validTckn(id) : false) {
      const size = scheme === 'VKN' ? 10 : 11;
      say('hata', place, t`${scheme} ${id} geçerli değil, ${id.length === size ? t`son hanesi tutmuyor` : t`${size} haneli olmalı`}`);
    }
  }
  for (const means of all(body, 'PaymentMeans')) {
    const iban = text(means, 'PayeeFinancialAccount/ID');
    if (/^\s*TR/i.test(iban) && !validIban(iban)) say('hata', t`IBAN`, t`${iban} geçerli değil, ödeme yapmadan önce satıcıya sorun`);
  }

  const offRate: Charged[] = [];
  const offBase: Charged[] = [];

  function percentage(place: string, base: number | undefined, percent: number, amount: number | undefined, estimate?: number, vat?: Charged[], slack = 0.011) {
    const basis = base ?? estimate;
    if (amount === undefined || basis === undefined || ![amount, basis, percent].every(Number.isFinite)) {
      say('uyarı', place, t`oran denetlenemedi, matrah veya tutar eksik ya da okunamıyor`);
      return;
    }
    const expected = basis * percent / 100;
    if (near(amount, expected, slack)) {
      if (base === undefined) say('bilgi', place, t`matrah yazılmamış, tutar üzerinden yaklaşık kontrol edildi`);
      return;
    }
    vat?.push({ percent, basis, amount, line: '' });
    const effective = basis === 0 ? t`sıfır matrahta oran hesaplanamaz` : t`tutarın karşılığı %${rate.format(amount / basis * 100)}`;
    const diff = amount - expected;
    const prefix = base === undefined ? t`matrah yok, ${show(basis)} esas alınırsa ` : '';
    say(base === undefined ? 'uyarı' : 'hata', place,
      prefix + t`yazılı oran %${rate.format(percent)}, ${effective}. Beklenen ${show(expected)}, yazılan ${show(amount)}, fark ${show(Math.abs(diff))} ${diff > 0 ? t`fazla` : t`eksik`}`);
  }

  function adjustments(parent: Node | undefined, place: string, estimate?: number) {
    const entries = all(parent,'AllowanceCharge');
    for (const [index, entry] of entries.entries()) {
      const label = place + ', ' + (index+1) + '. ' + (isCharge(entry) ? t`ek ücret` : t`iskonto`);
      const factor = number(entry,'MultiplierFactorNumeric');
      const amount = number(entry,'Amount');
      const base = number(entry,'BaseAmount');
      if (factor !== undefined) percentage(label, base, factor * 100, amount, entries.length === 1 ? estimate : undefined);
      else if (at(entry,'MultiplierFactorNumeric')) say('uyarı',label,t`oran okunamıyor`);
      else if (amount === undefined) say('uyarı',label,t`tutar eksik veya okunamıyor`);
      for (const tax of all(entry,'TaxTotal')) taxed(label,tax,0,'',amount);
    }
  }

  // Satırlar
  const strange = new Set<number>();
  lines.forEach((line, index) => {
    const place = t`${text(line, 'ID') || index + 1}. satır`;
    const net = number(line, 'LineExtensionAmount');
    const quantity = number(line, 'InvoicedQuantity') ?? number(line, 'CreditedQuantity');
    const price = number(line, 'Price/PriceAmount');
    const unit = number(line, 'Price/BaseQuantity') ?? 1;
    if (!unit) say('hata',place,t`fiyatın esas alındığı miktar sıfır`);
    const gross = quantity !== undefined && price !== undefined && unit ? quantity * price / unit : undefined;
    adjustments(line,place,gross);
    adjustments(at(line,'Price'),place + t`, birim fiyat`);
    if (gross !== undefined) {
      equal(place, t`tutar`, net, gross + changes(line), 0.011);
    }
    const taxesHere = all(line, 'TaxTotal');
    for (const total of taxesHere) taxed(place, total, withheld(line), '', taxesHere.length === 1 ? net : undefined, place);
    for (const total of all(line, 'WithholdingTaxTotal')) taxed(place, total, 0, t`Tevkifat`);
  });
  const count = number(body, 'LineCountNumeric');
  if (count !== undefined && lines.length && count !== lines.length) say('uyarı', t`Satırlar`, t`${count} satır yazılmış, ${lines.length} satır var`);

  // Vergiler
  function withheld(node: Node | undefined): number {
    return sum(all(node, 'WithholdingTaxTotal').map((total) => number(total, 'TaxAmount')));
  }
  function taxed(place: string, total: Node, held: number, kind = '', estimate?: number, line = '') {
    const list = taxes(total);
    for (const { name, base, amount, percent, code, node } of list) {
      const label = [place, kind, name || (kind ? '' : t`Vergi`)].filter(Boolean).join(', ');
      // Tevkifat iadesinde matrah ve vergi, iade edilen tevkifatın payıdır.
      const category = number(node,'TaxCategory/Percent');
      if (category !== undefined && percent !== category) say('hata',label,t`vergi ve kategori oranları farklı`);
      const unitPrice = number(node,'PerUnitAmount');
      const units = number(node,'BaseUnitMeasure');
      if (unitPrice !== undefined || units !== undefined) {
        if (units === undefined || unitPrice === undefined || amount === undefined) say('uyarı',label,t`birim başına vergi hesabı eksik`);
        else if (!percent) equal(label,t`birim başına vergi toplamı`, amount, units * unitPrice, 0.011);
        else say('uyarı',label,t`birim başına vergi ve yüzde birlikte, hesap ayrıca kontrol edilmeli`);
      } else if (percent !== undefined && !/TEVKIFATIADE/.test(invoice.type)) {
        const simple = list.length === 1 && !/OZELMATRAH/.test(invoice.type);
        const found: Charged[] = [];
        // Belge toplamı satırların ayrı ayrı yuvarlanmış vergilerinden kurulabilir.
        const parts = place || kind ? [] : lines.flatMap((one) => all(one,'TaxTotal').flatMap(taxes)).filter((one) => one.code === code && one.percent === percent);
        const rounded = parts.length && amount !== undefined && base !== undefined && near(amount, sum(parts.map((one) => one.amount)), 0.006) && near(base, sum(parts.map((one) => one.base)), 0.006 * parts.length);
        const slack = rounded ? 0.011 + 0.005 * parts.length : 0.011;
        percentage(label,base,percent,amount,simple ? estimate : undefined, found, slack);
        if (code === '0015' && !kind) offRate.push(...found.map((one) => ({ ...one, line })));
        if (simple && base !== undefined && estimate !== undefined && !near(base,estimate,0.011) && amount !== undefined && estimate && near(amount,base * percent / 100,slack)) {
          say('uyarı',label,t`matrah ${show(base)}, net tutar ${show(estimate)}. Net tutara göre oran %${rate.format(amount / estimate * 100)}. Matrah farkını kontrol edin`);
          if (code === '0015' && !kind && !near(amount, estimate * percent / 100, slack)) offBase.push({ percent, basis: estimate, amount, line });
        }
      } else if (percent === undefined && (at(node,'Percent') || at(node,'TaxCategory/Percent'))) say('uyarı',label,t`vergi oranı okunamıyor`);
      if (code !== '0015' || kind || percent === undefined) continue;
      const old = date < '2023-07-10';
      if (!(old ? [0, 1, 8, 18] : [0, 1, 10, 20]).includes(percent) && !/IADE/.test(invoice.type) && !strange.has(percent)) {
        strange.add(percent);
        say('uyarı', t`KDV %${percent}`, old ? t`10 Temmuz 2023 öncesinde KDV oranları %1, %8 ve %18 idi` : t`10 Temmuz 2023'ten beri KDV oranları %1, %10 ve %20`);
      }
      if (percent === 0 && !place && !/IADE/.test(invoice.type) && !text(node, 'TaxCategory/TaxExemptionReasonCode') && !text(node, 'TaxCategory/TaxExemptionReason')) say('uyarı', label, t`KDV alınmamış ama istisna sebebi yazılmamış`);
    }
    if (list.length) equal(place || kind || t`Vergiler`, kind ? t`tevkifat toplamı` : t`vergi toplamı`, number(total, 'TaxAmount'), signed(list), 0.011 * list.length, [collected(list), signed(list) - held]);
  }
  /** İskontolar eksi, artırımlar artı. */
  function changes(node: Node | undefined): number {
    return sum(all(node, 'AllowanceCharge').map((found) => (isCharge(found) ? 1 : -1) * (number(found, 'Amount') ?? 0)));
  }
  /** İhracatta mal bedeline eklenen navlun ve sigorta. */
  function freight(node: Node | undefined): number {
    return sum((node?.children ?? []).map((child) => (/^(?:InsuranceValueAmount|DeclaredForCarriageValueAmount)$/.test(child.local) ? Number(child.text) || 0 : freight(child))));
  }
  const totalsOf = all(body, 'TaxTotal');
  adjustments(body,t`Belge`,number(totals,'LineExtensionAmount'));
  for (const total of totalsOf) taxed('', total, withheld(body), '', totalsOf.length === 1 ? number(totals,'TaxExclusiveAmount') : undefined);
  const held = all(body, 'WithholdingTaxTotal');
  for (const total of held) taxed('', total, 0, t`Tevkifat`);

  const own = totalsOf.flatMap(taxes);
  const inner = lines.flatMap((line) => all(line, 'TaxTotal').flatMap(taxes));
  // Satırlarda yazılan vergi, belge toplamında oran oran aynı çıkmalı.
  if (inner.length && lines.every((line) => all(line, 'TaxTotal').length)) {
    // Kimi fatura belge toplamına oranı yazmaz, o zaman yalnızca verginin türüne bakılır.
    const rated = [...own, ...inner].every(({ percent }) => percent !== undefined);
    const group = (list: Tax[]) => Map.groupBy(list, ({ code, percent }) => (rated ? `${code} ${percent}` : code));
    const [outer, below] = [group(own), group(inner)];
    for (const [key, list] of below) {
      const label = `${list[0]?.name}${rated ? ` ${t`%${list[0]?.percent}`}` : ''}`;
      const found = outer.get(key);
      if (!found) say('hata', label, t`satırlarda ${show(signed(list))} var, belge toplamında yok`);
      else {
        const [a, b] = [signed(found), signed(list)];
        if (!near(a, b, 0.006 * list.length + 0.005)) say('hata', label, t`belge toplamında ${show(a)}, satırların toplamı ${show(b)}`);
      }
    }
  }

  const lineHolds = lines.flatMap(line => all(line,'WithholdingTaxTotal'));
  if (lineHolds.length && lineHolds.every(item => number(item,'TaxAmount') !== undefined)) {
    const subtotal = sum(lineHolds.map(item => number(item,'TaxAmount')));
    if (!near(subtotal,withheld(body),0.006 * lineHolds.length + 0.005)) {
      say('hata',t`Tevkifat`,t`belge toplamında ${show(withheld(body))}, satırların toplamı ${show(subtotal)}`);
    }
  }

  // Toplamlar
  if (totals && lines.length) {
    const nets = sum(lines.map((line) => number(line, 'LineExtensionAmount')));
    const cuts = sum(lines.map(changes));
    const slack = 0.006 * lines.length + 0.005;
    const lineTotal = number(totals, 'LineExtensionAmount');
    const place = t`Toplamlar`;
    // Mal hizmet toplamına kimi program iskontolu, kimi iskontosuz tutarı yazıyor.
    if (lineTotal !== undefined && !near(lineTotal, nets, slack) && !near(lineTotal, nets - cuts, slack)) {
      say('hata', place, t`mal hizmet toplamı ${show(lineTotal)} yazılmış, satırların toplamı ${show(nets)}`);
    }
    // Belge iskontosu vergiden önce düşülür, komisyoncu faturasındaki masraflar ise ödenecek tutardan.
    const extra = changes(body);
    const entries = all(body,'AllowanceCharge');
    for (const charge of [false,true]) {
      const group = entries.filter(item => isCharge(item) === charge);
      if (!group.length) continue;
      const own = sum(group.map(entry => number(entry,'Amount')));
      // Kimi program bu toplama satırlardakileri de katıyor.
      const inLines = lines.flatMap(line => all(line,'AllowanceCharge')).filter(item => isCharge(item) === charge);
      equal(place,charge ? t`ek ücret toplamı` : t`iskonto toplamı`, number(totals,charge ? 'ChargeTotalAmount' : 'AllowanceTotalAmount'),
        own, 0.006 * (group.length + inLines.length) + 0.005, [own + sum(inLines.map(entry => number(entry,'Amount')))]);
    }
    const before = number(totals, 'TaxExclusiveAmount');
    equal(place, t`vergisiz tutar`, before, nets + extra, slack, [nets, nets + extra + freight(body)]);
    const net = before ?? nets + extra;
    const inclusive = number(totals, 'TaxInclusiveAmount');
    const special = /OZELMATRAH/.test(invoice.type) ? [net] : [];
    equal(place, t`vergiler dahil tutar`, inclusive, net + signed(own), 0.011 * Math.max(1, own.length), [net + collected(own), ...special]);
    const cut = withheld(body);
    const due = (inclusive ?? net + collected(own)) - cut + (number(totals, 'PayableRoundingAmount') ?? 0) - (number(totals, 'PrepaidAmount') ?? 0);
    const { payable } = invoice;
    if (payable === undefined) say('hata', place, t`ödenecek tutar yok`);
    // Tevkifatı vergiler dahil tutardan baştan düşenler de var.
    else equal(place, t`ödenecek tutar`, payable, due, 0.011, [due + cut, ...(extra && before !== undefined && near(before, nets, slack) ? [due + extra] : [])]);
    if (cut && !/TEVKIFAT|IADE|SGK/.test(invoice.type)) say('uyarı', t`Tevkifat`, t`tevkifat var ama fatura tipi ${invoice.type || t`boş`}`);
    if (!cut && invoice.type === 'TEVKIFAT') say('uyarı', t`Tevkifat`, t`fatura tipi TEVKIFAT ama tevkifat tutarı yok`);
    for (const note of all(body, 'Note')) {
      const words = amountInWords(note.text);
      if (words !== undefined && payable !== undefined && !near(words, payable, 0.001)) say('uyarı', t`Yazıyla tutar`, t`notta ${show(words)} yazıyor, ödenecek tutar ${show(payable)}`);
    }
  }

  invoice.vat = vatGap();
  invoice.sold = sold();
  for (const { place, text } of unusualRates(invoice.sold, date)) say('uyarı', place, text);

  /** İstisna, tevkifat, özel matrah, ihracat ve iadede oran başka kurallara bağlıdır, o satırlar alınmaz. */
  function sold(): Sold[] {
    if (invoice.type !== 'SATIS' || /IHRACAT|YOLCU/.test(invoice.profile) || all(body, 'WithholdingTaxTotal').length) return [];
    return lines.flatMap((line, index) => {
      const vats = all(line, 'TaxTotal').flatMap(taxes).filter(({ code }) => code === '0015');
      const [vat] = vats;
      if (vats.length !== 1 || !vat?.percent || all(line, 'WithholdingTaxTotal').length) return [];
      if (text(vat.node, 'TaxCategory/TaxExemptionReasonCode') || text(vat.node, 'TaxCategory/TaxExemptionReason')) return [];
      const name = text(line, 'Item/Name');
      const code = ['SellersItemIdentification', 'ManufacturersItemIdentification'].map((path) => text(line, `Item/${path}/ID`)).find(Boolean);
      const key = code ? `kod ${code}` : plainName(name) && `ad ${plainName(name)}`;
      return key ? [{ key, name, rate: vat.percent, line: index + 1 }] : [];
    });
  }

  function vatGap(): VatGap | undefined {
    const unit = !currency || LIRA.test(currency) ? t`TL` : currency;
    const short = (value: number) => formatted(value, { maximumFractionDigits: 2, useGrouping: false });
    const gap = (difference: number) => `${money.format(Math.abs(difference))} ${unit} ${difference > 0 ? t`fazla` : t`eksik`}`;
    const made = (text: string, difference: number): VatGap => ({ text, short: t`KDV ${gap(difference)}` });

    function describe(list: Charged[]): VatGap {
      const places = [...new Set(list.map(({ line }) => line).filter(Boolean))];
      const where = places.length === 1 ? t`${places[0]}da ` : places.length ? t`${places.length} satırda ` : '';
      const verb = places.length ? t`hesaplanmış` : t`kesilmiş`;
      const difference = sum(list.map(({ amount, basis, percent }) => amount - (basis * percent) / 100));
      const rates = [...Map.groupBy(list, ({ percent }) => percent)].map(([percent, same]) => {
        const basis = sum(same.map((one) => one.basis));
        const applied = basis ? short((sum(same.map((one) => one.amount)) / basis) * 100) : '';
        return { written: short(percent), applied };
      });
      const [first] = rates;
      if (rates.length > 1) {
        const which = rates.map(({ written, applied }) => (applied && applied !== written ? t`%${written} yerine %${applied}` : t`%${written}`)).join(', ');
        const total = near(difference, 0, 0.011) ? t`tutarlar oranlar arasında yanlış dağıtılmış` : t`toplam ${gap(difference)}`;
        return made(t`${where}KDV yazılı oranlara göre ${verb} değil (${which}): ${total}`, difference);
      }
      const applied = first!.applied && first!.applied !== first!.written ? t`%${first!.applied} ${verb}` : t`tutar bu orana göre ${verb} değil`;
      return made(t`${where}%${first!.written} KDV yazıyor ama ${applied}: ${gap(difference)}`, difference);
    }

    // Önce belge toplamında, sonra satırlarda yazılan orana uymayan kalemler, sonra oynanmış matrah.
    for (const list of [offRate, offBase]) {
      const document = list.filter(({ line }) => !line);
      if (list.length) return describe(document.length ? document : list);
    }

    // Kalemlerin hepsi kendi içinde tutarlı olsa da toplamda kesilen KDV satırlardaki orandan çıkmalı.
    const own = totalsOf.flatMap(taxes);
    const nets = lines.map((line) => number(line, 'LineExtensionAmount'));
    if (!totals || !lines.length || nets.includes(undefined) || /OZELMATRAH|TEVKIFATIADE|IHRACKAYITLI/.test(invoice.type)) return;
    if (!own.length || own.some(({ code, percent, minus }) => code !== '0015' || percent === undefined || minus)) return;
    const inLines = lines.map((line) => all(line, 'TaxTotal').flatMap(taxes));
    const rated = inLines.every((list) => list.length === 1 && list[0]!.code === '0015' && list[0]!.percent !== undefined);
    const percents = [...new Set(rated ? inLines.map((list) => list[0]!.percent!) : own.map(({ percent }) => percent!))];
    const single = percents.length === 1 ? percents[0] : undefined;
    const extra = changes(body);
    if (single === undefined && (!rated || extra)) return;
    const goods = sum(nets);
    const cuts = sum(lines.map(changes));
    // Satırlar belgenin mal hizmet toplamını tutmuyorsa hangi mala ne kadar vergi kesildiği bilinemez.
    const stated = number(totals, 'LineExtensionAmount');
    if (stated !== undefined && !near(stated, goods, 0.006 * lines.length + 0.005) && !near(stated, goods - cuts, 0.006 * lines.length + 0.005)) return;
    const tolerance = 0.011 + 0.006 * lines.length;
    const expected = single === undefined ? sum(nets.map((net, i) => (net! * inLines[i]![0]!.percent!) / 100)) : ((goods + extra) * single) / 100;
    const cut = withheld(body);
    // Mal hizmet tutarını kimi program iskontosuz yazıyor, ihracatta navlun ve sigorta da eklenir.
    const bases = single === undefined ? [goods] : [goods + extra, goods, goods + cuts + extra, goods + extra + freight(body)];
    const fits = (paid: number) => bases.some((base) => {
      const vat = single === undefined ? expected : (base * single) / 100;
      return [vat, vat - cut].some((value) => near(paid - base, value, tolerance));
    });
    const inclusive = number(totals, 'TaxInclusiveAmount');
    const label = single === undefined ? t`Satırlardaki KDV oranları` : t`%${short(single)} KDV`;
    if (inclusive !== undefined && inclusive >= goods + extra - cut && !fits(inclusive)) {
      const paid = inclusive - goods - extra;
      const difference = paid - expected;
      if (single === undefined) return made(t`Kesilen KDV satırlarda yazan oranlarla tutmuyor: ${gap(difference)}`, difference);
      const applied = goods + extra ? short((paid / (goods + extra)) * 100) : '';
      return made(t`${label} yazıyor ama ${applied && applied !== short(single) ? t`%${applied} kesilmiş` : t`kesilen tutar buna göre değil`}: ${gap(difference)}`, difference);
    }
    const { payable } = invoice;
    if (inclusive === undefined || payable === undefined || cut || extra || number(totals, 'PrepaidAmount')) return;
    const over = payable - inclusive - (number(totals, 'PayableRoundingAmount') ?? 0);
    if (over > tolerance) return made(t`${label} yazıyor ama ödenecek tutar buna göre hesaplanmamış: ${gap(over)}`, over);
    return;
  }

  // Para birimi
  if (currency) {
    const seen = new Set<string>();
    const visit = (node: Node) => {
      const found = node.attribute('currencyID');
      if (found) seen.add(found);
      node.children.forEach(visit);
    };
    for (const node of [...totalsOf, ...held, ...(totals ? [totals] : []), ...lines]) visit(node);
    seen.delete(currency);
    if (seen.size) say('hata', t`Para birimi`, t`fatura ${currency}, içinde ${[...seen].join(', ')} tutar da var`);
    if (!LIRA.test(currency) && !at(body, 'PricingExchangeRate/CalculationRate')) say('uyarı', t`Para birimi`, t`${currency} fatura, kur yazılmamış`);
  }
  for (const node of embedded(root)) if (!decode(node)) say('uyarı', 'Ekler', t`${node.attribute('filename') || t`adsız ek`} bozuk, açılamadı`);
  const weight: Record<Level, number> = { hata: 0, uyarı: 1, bilgi: 2 };
  findings.sort((a, b) => weight[a.level] - weight[b.level]);
  return invoice;
}

/** Faturanın bir satırı. */
export interface Item {
  code: string;
  name: string;
  quantity: number | undefined;
  unit: string;
  price: number | undefined;
  discount: number | undefined;
  net: number | undefined;
  vatPercent: number | undefined;
  vat: number | undefined;
}

export function items(root: Node): Item[] {
  const body = root.children.find(({ kind }) => kind === 'element');
  return ['InvoiceLine', 'CreditNoteLine', 'DespatchLine'].flatMap((name) => all(body, name)).map((line) => {
    const amount = ['InvoicedQuantity', 'CreditedQuantity', 'DeliveredQuantity'].find((path) => at(line, path)) ?? 'InvoicedQuantity';
    const vats = all(line, 'TaxTotal').flatMap(taxes).filter(({ code }) => code === '0015');
    const cuts = all(line, 'AllowanceCharge').filter((node) => !isCharge(node));
    return {
      code: ['SellersItemIdentification', 'BuyersItemIdentification', 'ManufacturersItemIdentification'].map((path) => text(line, `Item/${path}/ID`)).find(Boolean) ?? '',
      name: text(line, 'Item/Name'),
      quantity: number(line, amount),
      unit: at(line, amount)?.attribute('unitCode') ?? '',
      price: number(line, 'Price/PriceAmount'),
      discount: cuts.length ? sum(cuts.map((node) => number(node, 'Amount'))) : undefined,
      net: number(line, 'LineExtensionAmount'),
      vatPercent: vats.length === 1 ? vats[0]!.percent : undefined,
      vat: vats.length ? sum(vats.map(({ amount: value }) => value)) : undefined,
    };
  });
}

/** Belgenin toplamları, faturada yazdığı gibi. */
export function amounts(root: Node): { net: number | undefined; vat: number | undefined; otherTaxes: number | undefined; inclusive: number | undefined } {
  const body = root.children.find(({ kind }) => kind === 'element');
  const own = all(body, 'TaxTotal').flatMap(taxes);
  const add = (list: Tax[]) => (list.length ? signed(list) : undefined);
  return {
    net: number(body, 'LegalMonetaryTotal/TaxExclusiveAmount'),
    vat: add(own.filter(({ code }) => code === '0015')),
    otherTaxes: add(own.filter(({ code }) => code !== '0015')),
    inclusive: number(body, 'LegalMonetaryTotal/TaxInclusiveAmount'),
  };
}

export interface Attachment {
  name: string;
  mime: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/**
 * Belgeye gömülü dosyalar: görünüm şablonu, PDF, resim.
 * İmza öğesinin içine bakılmaz. Orası imzanın kapsamadığı yerdir, sonradan konan bir şablon faturayı başka gösterebilir.
 */
export function attachments(root: Node): Attachment[] {
  return embedded(root).flatMap((node) => {
    const bytes = decode(node);
    return bytes ? [{ name: node.attribute('filename') ?? '', mime: node.attribute('mimeCode') ?? '', bytes }] : [];
  });
}

function embedded(node: Node): Node[] {
  if (node.local === 'Signature' && node.uri === DS) return [];
  const found = node.local === 'EmbeddedDocumentBinaryObject' && node.text.trim() ? [node] : [];
  return [...found, ...node.children.flatMap(embedded)];
}

/** Bozuk base64 faturanın kalanını durdurmasın, o ek atlanır. */
function decode(node: Node): Uint8Array<ArrayBuffer> | undefined {
  const letters = node.text.replace(/\s+/g, '');
  if (!/^[A-Za-z\d+/]+=*$/.test(letters)) return undefined;
  try {
    return Uint8Array.from(atob(letters), (letter) => letter.charCodeAt(0));
  } catch {
    return undefined;
  }
}

/** Zarf içindeki belgeler, her biri kendi başına belge olarak. Zarf değilse belgenin kendisi. */
export function unwrap(root: Node): Node[] {
  const body = root.children.find(({ kind }) => kind === 'element');
  if (body?.local !== 'StandardBusinessDocument') return [root];
  const out: Node[] = [];
  const visit = (node: Node) => {
    if (KINDS[node.local] && node.children.length) {
      const alone = new Node('root');
      alone.append(node);
      out.push(alone);
    } else [...node.children].forEach(visit);
  };
  visit(body);
  return out;
}
