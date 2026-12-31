import type { Node } from './dugum.ts';

export interface Output {
  method: 'xml' | 'html' | 'text';
  declaration: boolean;
  encoding: string;
  standalone: string | undefined;
  publicId: string | undefined;
  systemId: string | undefined;
  /** CDATA olarak yazılacak öğeler, `{uri}ad` biçiminde. */
  cdata: Set<string>;
}

const XHTML = 'http://www.w3.org/1999/xhtml';
const EMPTY = new Set('area base basefont br col embed frame hr img input isindex link meta param source track wbr'.split(' '));
const FLAGS = new Set(
  'checked compact declare defer disabled ismap multiple nohref noresize noshade nowrap readonly selected'.split(' '),
);
const LINKS = new Set(['href', 'src', 'action', 'cite', 'longdesc', 'usemap', 'background']);

const ENTITY: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\n': '&#10;', '\t': '&#9;', '\r': '&#13;' };
const escape = (text: string, letters: RegExp) => text.replace(letters, (letter) => ENTITY[letter] ?? letter);

function xml(node: Node, output: Output): string {
  switch (node.kind) {
    case 'root':
      return node.children.map((child) => xml(child, output)).join('');
    case 'comment':
      return `<!--${node.value}-->`;
    case 'instruction':
      return `<?${node.name}${node.value ? ` ${node.value}` : ''}?>`;
    case 'text': {
      if (node.raw) return node.value;
      const { parent } = node;
      if (parent && output.cdata.has(parent.uri ? `{${parent.uri}}${parent.local}` : parent.local)) {
        return `<![CDATA[${node.value.replaceAll(']]>', ']]]]><![CDATA[>')}]]>`;
      }
      return escape(node.value, /[&<>\r]/g);
    }
  }
  const spaces = [...(node.declared ?? [])].map(([prefix, uri]) => ` xmlns${prefix && `:${prefix}`}="${escape(uri, /[&<"]/g)}"`);
  const attributes = node.attributes.map(({ name, value }) => ` ${name}="${escape(value, /[&<"\n\t\r]/g)}"`);
  const open = `<${node.name}${spaces.join('')}${attributes.join('')}`;
  if (!node.children.length) return `${open}/>`;
  return `${open}>${node.children.map((child) => xml(child, output)).join('')}</${node.name}>`;
}

function html(node: Node, output: Output): string {
  if (node.kind === 'root') return node.children.map((child) => html(child, output)).join('');
  if (node.kind === 'instruction') return `<?${node.name} ${node.value}>`;
  if (node.kind === 'text') {
    const code = node.parent && (!node.parent.uri || node.parent.uri === XHTML) && /^(?:script|style)$/i.test(node.parent.name);
    return node.raw || code ? node.value : escape(node.value, /[&<>]/g).replaceAll('\u00a0', '&nbsp;');
  }
  // Ad alanındaki öğeler (svg gibi) XML kurallarıyla yazılır.
  if (node.kind !== 'element' || (node.uri && node.uri !== XHTML)) return xml(node, output);
  const name = node.name.toLowerCase();
  const attributes = node.attributes.map(({ name, value }) => {
    const plain = name.toLowerCase();
    if (FLAGS.has(plain) && value.toLowerCase() === plain) return ` ${name}`;
    // HTML'de öznitelik içindeki `<` olduğu gibi durur.
    const link = LINKS.has(plain) && !/^\s*(?:javascript|data):/i.test(value);
    return ` ${name}="${escape(link ? value.replace(/[^\x21-\x7e]/gu, encodeURIComponent) : value, /["]|&(?!\{)/g)}"`;
  });
  const spaces = [...(node.declared ?? [])].map(([prefix, uri]) => ` xmlns${prefix && `:${prefix}`}="${escape(uri, /[&"]/g)}"`);
  const open = `<${node.name}${spaces.join('')}${attributes.join('')}>`;
  if (EMPTY.has(name)) return open;
  const told = node.children.some((child) => child.name.toLowerCase() === 'meta' && child.attributes.some(({ name, value }) => /^charset$/i.test(name) || /^content-type$/i.test(value)));
  const meta = name === 'head' && !told ? `<meta charset="${output.encoding}">` : '';
  return `${open}${meta}${node.children.map((child) => html(child, output)).join('')}</${node.name}>`;
}

export function serialize(root: Node, output: Output): string {
  if (output.method === 'text') return root.text;
  const { publicId, systemId, standalone } = output;
  const top = root.children.find((child) => child.kind === 'element')?.name ?? 'html';
  const ids = publicId === undefined ? (systemId === undefined ? '' : ` SYSTEM "${systemId}"`) : ` PUBLIC "${publicId}"${systemId === undefined ? '' : ` "${systemId}"`}`;
  if (output.method === 'html') return (ids ? `<!DOCTYPE ${top}${ids}>\n` : '') + html(root, output);
  const declaration = `<?xml version="1.0" encoding="${output.encoding}"${standalone === undefined ? '' : ` standalone="${standalone}"`}?>\n`;
  return (output.declaration ? declaration : '') + (systemId === undefined ? '' : `<!DOCTYPE ${top}${ids}>\n`) + xml(root, output);
}
