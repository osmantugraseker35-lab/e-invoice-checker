/**
 * Arayüzün dili. Kütüphane ve komut satırı Türkçedir; sayfa isterse İngilizceye çevirir.
 * Kaynakta Türkçe metin t`...` ile yazılır, karşılığı en.ts'te `{0}`, `{1}` yer tutucularıyla durur.
 */
import { EN } from './en.ts';

export type Lang = 'tr' | 'en';

let current: Lang = 'tr';
export const language = (): Lang => current;
export function setLanguage(lang: Lang): void {
  current = lang;
}

const fill = (text: string, values: unknown[]) => text.replace(/\{(\d)\}/g, (_, at: string) => String(values[Number(at)]));

export function t(parts: TemplateStringsArray, ...values: unknown[]): string {
  const key = parts.reduce((all, part, at) => `${all}{${at - 1}}${part}`);
  return fill((current === 'en' ? EN[key] : undefined) ?? key, values);
}

/** Modül yüklenirken yazılmış sabit metinler için. */
export const tx = (text: string): string => (current === 'en' ? EN[text] ?? text : text);

export const locale = () => (current === 'en' ? 'en-GB' : 'tr');

export const number = (value: number, options: Intl.NumberFormatOptions) => new Intl.NumberFormat(locale(), options).format(value);

/** 2026-03-12: Türkçede 12.03.2026, İngilizcede ay adıyla, gün ve ay karışmasın. */
export function shortDate(date: string): string {
  const [year, month, day] = date.slice(0, 10).split('-');
  if (current === 'tr' || !/^\d{4}-\d\d-\d\d/.test(date)) return date.slice(0, 10).split('-').reverse().join('.');
  return `${Number(day)} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(month) - 1]} ${year}`;
}
