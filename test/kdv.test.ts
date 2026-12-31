import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { inspect } from '../src/fatura.ts';
import { parse } from '../src/xml.ts';

interface Row {
  net: number;
  rate?: number;
  vat?: number;
  base?: number;
}
interface Options {
  total?: Row[] | undefined;
  inclusive?: number;
  payable?: number;
  extra?: string;
  currency?: string;
  discount?: number;
}

const money = (name: string, value: number) => `<${name} currencyID="TRY">${value.toFixed(2)}</${name}>`;
const round = (value: number) => Math.round(value * 100) / 100;
const tax = (rows: Row[]) =>
  `<TaxTotal>${money('TaxAmount', round(rows.reduce((sum, row) => sum + row.vat!, 0)))}${rows
    .map((row) => `<TaxSubtotal>${money('TaxableAmount', row.base ?? row.net)}${money('TaxAmount', row.vat!)}<Percent>${row.rate}</Percent><TaxCategory><TaxScheme><TaxTypeCode>0015</TaxTypeCode></TaxScheme></TaxCategory></TaxSubtotal>`)
    .join('')}</TaxTotal>`;

/** Satırları `rows` olan fatura, belge toplamı söylenmezse satırlardan kurulur. */
function invoice(rows: Row[], { total, inclusive, payable, extra = '', currency = 'TRY', discount = 0 }: Options = {}) {
  const full = rows.map((row) => ({ ...row, rate: row.rate ?? 20, vat: row.vat ?? round((row.net * (row.rate ?? 20)) / 100) }));
  const sum = total ?? [...Map.groupBy(full, ({ rate }) => rate)].map(([rate, same]) => ({
    rate,
    net: round(same.reduce((all, row) => all + row.net, 0) - discount),
    base: round(same.reduce((all, row) => all + (row.base ?? row.net), 0) - discount),
    vat: round(same.reduce((all, row) => all + row.vat, 0) - (discount * rate) / 100),
  }));
  const goods = full.reduce((all, row) => all + row.net, 0);
  const due = inclusive ?? round(goods - discount + sum.reduce((all, row) => all + row.vat!, 0));
  const allowance = discount ? `<AllowanceCharge><ChargeIndicator>false</ChargeIndicator>${money('Amount', discount)}</AllowanceCharge>` : '';
  const xml = `<Invoice><DocumentCurrencyCode>${currency}</DocumentCurrencyCode>${allowance}${tax(sum)}${extra}
    <LegalMonetaryTotal>${money('LineExtensionAmount', goods)}${money('TaxExclusiveAmount', goods - discount)}${money('TaxInclusiveAmount', due)}${money('PayableAmount', payable ?? due)}${discount ? money('AllowanceTotalAmount', discount) : ''}</LegalMonetaryTotal>
    ${full.map((row, at) => `<InvoiceLine><ID>${at + 1}</ID>${money('LineExtensionAmount', row.net)}${tax([row])}</InvoiceLine>`).join('')}</Invoice>`;
  return inspect(parse(xml.replaceAll('currencyID="TRY"', `currencyID="${currency}"`))).vat?.text;
}

const HIGH = '%20 KDV yazıyor ama %21 kesilmiş: 10,00 TL fazla';

test('doğru faturada uyarı yok', () => {
  for (const rows of [[{ net: 1000 }], [{ net: 1000 }, { net: 500, rate: 10 }], [{ net: 33.33 }, { net: 33.33 }, { net: 33.33 }], [{ net: 0.05, rate: 1 }]]) assert.equal(invoice(rows), undefined);
  assert.equal(invoice([{ net: 1000 }], { discount: 100 }), undefined);
  assert.equal(invoice([{ net: 1000 }], { currency: 'USD' }), undefined);
  assert.equal(invoice([{ net: 33.33 }, { net: 33.33 }, { net: 33.33 }], { total: [{ net: 99.99, rate: 20, vat: 20 }] }), undefined);
});

test('satırda ve toplamda %20 yazıp %21 kesmek, fazla ya da eksik', () => {
  assert.equal(invoice([{ net: 1000, vat: 210 }]), HIGH);
  assert.equal(invoice([{ net: 1000, vat: 190 }]), '%20 KDV yazıyor ama %19 kesilmiş: 10,00 TL eksik');
  assert.equal(invoice([{ net: 1000, vat: 205 }]), '%20 KDV yazıyor ama %20,5 kesilmiş: 5,00 TL fazla');
  assert.equal(invoice([{ net: 1000000, vat: 200001 }]), '%20 KDV yazıyor ama tutar bu orana göre kesilmiş değil: 1,00 TL fazla');
});

test('yalnız belge toplamında ya da yalnız satırda', () => {
  assert.equal(invoice([{ net: 1000 }], { total: [{ net: 1000, rate: 20, vat: 210 }] }), HIGH);
  assert.equal(invoice([{ net: 1000, vat: 210 }], { total: [{ net: 1000, rate: 20, vat: 200 }] }), '1. satırda %20 KDV yazıyor ama %21 hesaplanmış: 10,00 TL fazla');
});

test('birden çok oran, döviz, iskonto', () => {
  assert.equal(invoice([{ net: 1000, vat: 210 }, { net: 500, rate: 10 }]), HIGH);
  assert.equal(invoice([{ net: 1000, vat: 210 }, { net: 500, rate: 10, vat: 55 }]), 'KDV yazılı oranlara göre kesilmiş değil (%20 yerine %21, %10 yerine %11): toplam 15,00 TL fazla');
  assert.equal(invoice([{ net: 1000, vat: 210 }], { currency: 'USD' }), '%20 KDV yazıyor ama %21 kesilmiş: 10,00 USD fazla');
  assert.equal(invoice([{ net: 1000 }], { discount: 100, total: [{ net: 900, rate: 20, vat: 189 }] }), '%20 KDV yazıyor ama %21 kesilmiş: 9,00 TL fazla');
  // iskonto düşülmeden hesaplanan KDV
  assert.equal(invoice([{ net: 1000 }], { discount: 100, total: [{ net: 900, rate: 20, vat: 200 }] }), '%20 KDV yazıyor ama %22,22 kesilmiş: 20,00 TL fazla');
});

test('KDV dahil tutardan yanlış hesap ve oynanmış matrah', () => {
  // 1.000 TL KDV dahil satışta vergi 166,67 yerine 200 ayrılmış
  assert.equal(invoice([{ net: 800, vat: 200 }]), '%20 KDV yazıyor ama %25 kesilmiş: 40,00 TL fazla');
  assert.equal(invoice([{ net: 1000, vat: 210, base: 1050 }]), HIGH);
  assert.equal(invoice([{ net: 1000 }], { total: [{ net: 1000, base: 1050, rate: 20, vat: 210 }] }), HIGH);
});

test('oranlar tutarlı yazılıp yalnız toplamlar şişirilmişse', () => {
  assert.equal(invoice([{ net: 1000 }], { inclusive: 1210 }), HIGH);
  assert.equal(invoice([{ net: 1000 }], { payable: 1210 }), '%20 KDV yazıyor ama ödenecek tutar buna göre hesaplanmamış: 10,00 TL fazla');
  assert.equal(invoice([{ net: 1000 }], { total: [{ net: 1000, rate: 21, vat: 210 }] }), HIGH);
  assert.equal(invoice([{ net: 1000 }, { net: 500, rate: 10 }], { inclusive: 1765 }), 'Kesilen KDV satırlarda yazan oranlarla tutmuyor: 15,00 TL fazla');
});

test('tevkifatlı faturada KDV ayrıca bakılır', () => {
  const held = `<WithholdingTaxTotal>${money('TaxAmount', 100)}<TaxSubtotal>${money('TaxableAmount', 200)}${money('TaxAmount', 100)}<Percent>50</Percent><TaxCategory><TaxScheme><TaxTypeCode>624</TaxTypeCode></TaxScheme></TaxCategory></TaxSubtotal></WithholdingTaxTotal>`;
  assert.equal(invoice([{ net: 1000 }], { extra: held, payable: 1100 }), undefined);
  assert.equal(invoice([{ net: 1000, vat: 210 }], { extra: held, payable: 1110 }), HIGH);
});

test('örneklerde yanlış uyarı yok', () => {
  for (const name of readdirSync(new URL('../ornek/', import.meta.url))) {
    if (!name.endsWith('.xml') || name === 'kdv.xml') continue;
    const found = inspect(parse(readFileSync(new URL(`../ornek/${name}`, import.meta.url), 'utf8')), new Date('2026-12-31')).vat;
    if (name !== 'hatali.xml') assert.equal(found, undefined, name);
    else assert.equal(found?.text, '%18 KDV yazıyor ama %20 kesilmiş: 18,24 TL fazla');
  }
});
