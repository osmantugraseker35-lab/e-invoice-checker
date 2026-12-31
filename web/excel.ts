import { zip } from './zipla.ts';

export type Cell = string | number | Date | undefined;
export interface Sheet {
  name: string;
  heads: [name: string, width: number][];
  rows: Cell[][];
}

const escape = (text: string) =>
  // XML'de yeri olmayan denetim karakterleri Excel'e dosyayı bozuk sayar.
  text.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '').replace(/[&<>"]/g, (letter) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[letter]!);

function letters(column: number): string {
  let out = '';
  for (let left = column + 1; left > 0; left = Math.floor((left - 1) / 26)) out = String.fromCharCode(65 + ((left - 1) % 26)) + out;
  return out;
}

const DAY = 86_400_000;

function cell(value: Cell, place: string, style = 0): string {
  if (value === undefined || value === '') return '';
  if (value instanceof Date) return `<c r="${place}" s="2"><v>${(value.getTime() - Date.UTC(1899, 11, 30)) / DAY}</v></c>`;
  if (typeof value === 'number') return `<c r="${place}" s="3"><v>${value}</v></c>`;
  return `<c r="${place}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escape(value)}</t></is></c>`;
}

function sheetXml({ heads, rows }: Sheet): string {
  const line = (cells: Cell[], at: number, style = 0) => `<row r="${at}">${cells.map((value, i) => cell(value, `${letters(i)}${at}`, style)).join('')}</row>`;
  const last = `${letters(heads.length - 1)}${rows.length + 1}`;
  return `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${heads
    .map(([, width], i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`)
    .join('')}</cols><sheetData>${line(heads.map(([name]) => name), 1, 1)}${rows.map((row, i) => line(row, i + 2)).join('')}</sheetData><autoFilter ref="A1:${last}"/></worksheet>`;
}

const STYLES = `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/><xf xfId="0" numFmtId="164" applyNumberFormat="1"/><xf xfId="0" numFmtId="4" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

const RELATIONS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const relations = (list: [kind: string, target: string][]) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([kind, target], i) => `<Relationship Id="r${i + 1}" Type="${RELATIONS}/${kind}" Target="${target}"/>`).join('')}</Relationships>`;

export function workbook(sheets: Sheet[], dates = 'dd\\.mm\\.yyyy'): Uint8Array<ArrayBuffer> {
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const files: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/sayfa${i + 1}.xml" ContentType="${type}.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': relations([['officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml': `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${RELATIONS}"><sheets>${sheets.map(({ name }, i) => `<sheet name="${escape(name)}" sheetId="${i + 1}" r:id="r${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relations([...sheets.map((_, i): [string, string] => ['worksheet', `sayfa${i + 1}.xml`]), ['styles', 'styles.xml']]),
    'xl/styles.xml': STYLES.replace('dd\\.mm\\.yyyy', dates),
  };
  sheets.forEach((sheet, i) => (files[`xl/sayfa${i + 1}.xml`] = sheetXml(sheet)));
  const encoder = new TextEncoder();
  return zip(Object.entries(files).map(([name, text]) => ({ name, data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${text}`) })));
}
