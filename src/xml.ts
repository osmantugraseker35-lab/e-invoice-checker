import { Node, number, XML } from './dugum.ts';
import { t } from './dil.ts';

export class XmlError extends Error {
  readonly line: number;
  readonly column: number;

  constructor(message: string, line: number, column: number) {
    super(t`${line}. satır ${column}. sütun: ${message}`);
    this.name = 'XmlError';
    this.line = line;
    this.column = column;
  }
}

const START = String.raw`:A-Z_a-z\xc0-\xd6\xd8-\xf6\xf8-\u02ff\u0370-\u037d\u037f-\u1fff\u200c\u200d\u2070-\u218f\u2c00-\u2fef\u3001-\ud7ff\uf900-\ufdcf\ufdf0-\ufffd\u{10000}-\u{effff}`;
const NAME = new RegExp(`[${START}][${START}\\-.0-9\\xb7\\u0300-\\u036f\\u203f\\u2040]*`, 'uy');
const SPACE = /[ \t\n]*/y;
// biome-ignore lint/suspicious/noControlCharactersInRegex: XML'de geçemeyecek karakterler aranıyor
const FORBIDDEN = /[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/;
const KNOWN: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
/** Varlık açılımının toplam boyu. İç içe tanımla şişirilen dosyalar burada durur. */
const EXPANSION = 1_000_000;
/** İç içe öğe sınırı. */
const DEPTH = 2000;

/** Baytları, BOM'a ya da XML bildirimindeki kodlamaya göre metne çevirir. */
export function decode(bytes: Uint8Array): string {
  const [a, b] = bytes;
  let label = 'utf-8';
  if (a === 0xff && b === 0xfe) label = 'utf-16le';
  else if (a === 0xfe && b === 0xff) label = 'utf-16be';
  else if (a === 0x3c && b === 0) label = 'utf-16le';
  else if (a === 0 && b === 0x3c) label = 'utf-16be';
  else if (!(a === 0xef && b === 0xbb)) {
    const head = String.fromCharCode(...bytes.subarray(0, 200));
    const named = /^\s*<\?xml[^>]*?\sencoding\s*=\s*["']([\w.:-]+)["']/.exec(head)?.[1]?.toLowerCase();
    // Bayt bayt okunabildiyse gerçekten UTF-16 değildir.
    if (named && !named.startsWith('utf-16')) label = named;
  }
  try {
    return new TextDecoder(label, { fatal: true }).decode(bytes);
  } catch (error) {
    if (error instanceof RangeError) throw new XmlError(t`tanınmayan kodlama: ${label}`, 1, 1);
    throw new XmlError(t`dosya ${label} kodlamasında değil`, 1, 1);
  }
}


class Parser {
  source: string;
  at = 0;
  entities = new Map<string, string>();
  spent = 0;
  /** Açılmakta olan varlıklar, kendini içeren varlık hata verir. */
  open: string[] = [];
  depth = 0;

  constructor(source: string) {
    this.source = source;
  }

  fail(message: string, at = this.at): never {
    const before = this.source.slice(0, at);
    const line = before.split('\n').length;
    throw new XmlError(this.open.length ? t`${message} (&${this.open[0]}; içinde)` : message, line, at - before.lastIndexOf('\n'));
  }

  eat(text: string): boolean {
    if (!this.source.startsWith(text, this.at)) return false;
    this.at += text.length;
    return true;
  }

  need(text: string) {
    if (!this.eat(text)) this.fail(t`\`${text}\` bekleniyordu`);
  }

  space(required = false): boolean {
    SPACE.lastIndex = this.at;
    SPACE.exec(this.source);
    const found = SPACE.lastIndex > this.at;
    this.at = SPACE.lastIndex;
    if (required && !found) this.fail(t`boşluk bekleniyordu`);
    return found;
  }

  name(): string {
    NAME.lastIndex = this.at;
    const found = NAME.exec(this.source)?.[0];
    if (!found) this.fail(t`ad bekleniyordu`);
    this.at += found.length;
    return found;
  }

  until(end: string, what: string): string {
    const to = this.source.indexOf(end, this.at);
    if (to < 0) this.fail(t`${what} kapanmamış`);
    const text = this.source.slice(this.at, to);
    this.at = to + end.length;
    return text;
  }

  quoted(): string {
    const quote = this.source[this.at];
    if (quote !== '"' && quote !== "'") this.fail(t`tırnak bekleniyordu`);
    this.at++;
    return this.until(quote, t`tırnak`);
  }

  document(): Node {
    const root = new Node('root');
    if (/^<\?xml[ \t\n]/.test(this.source)) this.until('?>', t`XML bildirimi`);
    let element = false;
    let doctype = false;
    while (this.space(), this.at < this.source.length) {
      if (this.eat('<!--')) this.comment(root);
      else if (this.eat('<?')) this.instruction(root);
      else if (this.source.startsWith('<!DOCTYPE', this.at) && !element && !doctype) {
        this.doctype();
        doctype = true;
      } else if (this.source[this.at] === '<' && !element) {
        this.content(root, true);
        element = true;
      } else this.fail(element ? t`kök öğeden sonra içerik var` : t`\`<\` bekleniyordu`);
    }
    if (!element) this.fail(t`belge boş`);
    return root;
  }

  comment(parent: Node) {
    const from = this.at;
    const text = this.until('--', 'yorum');
    if (!this.eat('>')) this.fail(t`yorumda \`--\` geçemez`, from + text.length);
    parent.append(new Node('comment', '', '', this.checked(text, from)));
  }

  instruction(parent: Node) {
    const name = this.name();
    if (name.toLowerCase() === 'xml') this.fail(t`XML bildirimi yalnızca dosyanın başında olabilir`);
    if (!this.source.startsWith('?>', this.at)) this.space(true);
    parent.append(new Node('instruction', name, '', this.until('?>', t`işleme yönergesi`)));
  }

  /** İç alt kümeden yalnızca varlık tanımları alınır. Dış varlık hiç okunmaz. */
  doctype() {
    this.need('<!DOCTYPE');
    this.space(true);
    this.name();
    this.space();
    if (this.eat('PUBLIC')) {
      this.space(true);
      this.quoted();
      this.space(true);
      this.quoted();
    } else if (this.eat('SYSTEM')) {
      this.space(true);
      this.quoted();
    }
    this.space();
    if (this.eat('[')) {
      while (this.space(), !this.eat(']')) {
        if (this.eat('<!--')) this.until('-->', 'yorum');
        else if (this.eat('<?')) this.until('?>', t`işleme yönergesi`);
        else if (this.eat('<!ENTITY')) this.entity();
        else if (this.eat('<!')) {
          while (!this.eat('>')) {
            const next = this.source[this.at];
            if (next === undefined) this.fail(t`bildirim kapanmamış`);
            if (next === '"' || next === "'") this.quoted();
            else this.at++;
          }
        } else if (this.eat('%')) this.until(';', t`parametre varlığı`);
        else this.fail(t`bildirim bekleniyordu`);
      }
    }
    this.space();
    this.need('>');
  }

  entity() {
    this.space(true);
    const parameter = this.eat('%');
    if (parameter) this.space(true);
    const name = this.name();
    this.space(true);
    const next = this.source[this.at];
    if (next === '"' || next === "'") {
      const text = this.quoted().replace(/&#(x[\da-fA-F]+|\d+);/g, (_, code: string) => this.character(code));
      if (!parameter && !this.entities.has(name)) this.entities.set(name, text);
    }
    this.until('>', t`varlık tanımı`);
  }

  character(code: string): string {
    const point = code[0] === 'x' ? Number.parseInt(code.slice(1), 16) : Number.parseInt(code, 10);
    if (!(point <= 0x10ffff) || (point >= 0xd800 && point < 0xe000)) this.fail(t`geçersiz karakter: &#${code};`);
    const text = String.fromCodePoint(point);
    if (FORBIDDEN.test(text)) this.fail(t`geçersiz karakter: &#${code};`);
    return text;
  }

  /** `&` okunduktan sonra. Tanımlı varlığın metni açılmadan döner. */
  reference(): { text: string; name?: string } {
    const from = this.at - 1;
    if (this.eat('#')) {
      const code = this.until(';', t`karakter başvurusu`);
      if (!/^(x[\da-fA-F]+|\d+)$/.test(code)) this.fail(t`geçersiz karakter başvurusu`, from);
      return { text: this.character(code) };
    }
    const name = this.name();
    this.need(';');
    const known = KNOWN[name];
    if (known) return { text: known };
    const text = this.entities.get(name);
    if (text === undefined) this.fail(t`tanımsız varlık: &${name};`, from);
    if (this.open.includes(name)) this.fail(t`&${name}; kendini içeriyor`, from);
    this.spent += text.length;
    if (this.spent > EXPANSION || this.open.length > 20) this.fail(t`varlıklar çok büyüyor`, from);
    return { text, name };
  }

  /** Varlığın metnini yerine konmuş gibi okur. */
  inside(name: string, text: string, work: () => void) {
    const { source, at } = this;
    this.open.push(name);
    this.source = text;
    this.at = 0;
    work();
    this.open.pop();
    this.source = source;
    this.at = at;
  }

  checked(text: string, from: number): string {
    const bad = FORBIDDEN.exec(text);
    if (bad) this.fail(t`geçersiz karakter: U+${text.charCodeAt(bad.index).toString(16).padStart(4, '0')}`, from + bad.index);
    return text;
  }

  value(): string {
    const quote = this.source[this.at];
    if (quote !== '"' && quote !== "'") this.fail(t`öznitelik değeri tırnak içinde olmalı`);
    this.at++;
    let out = '';
    const read = (end: string | undefined) => {
      for (;;) {
        const from = this.at;
        while (this.at < this.source.length && this.source[this.at] !== end && this.source[this.at] !== '&' && this.source[this.at] !== '<') this.at++;
        out += this.checked(this.source.slice(from, this.at), from).replace(/[\t\n]/g, ' ');
        const next = this.source[this.at];
        if (next === undefined) {
          if (end) this.fail(t`tırnak kapanmamış`, from);
          return;
        }
        if (next === '<') this.fail(t`öznitelik değerinde \`<\` olamaz`);
        this.at++;
        if (next === end) return;
        const { text, name } = this.reference();
        if (name) this.inside(name, text, () => read(undefined));
        else out += text;
      }
    };
    read(quote);
    return out;
  }

  /** Tek öğeyi (`single`) ya da metnin sonuna kadar içeriği okur. */
  content(top: Node, single: boolean) {
    let node = top;
    let text = '';
    const flush = () => {
      if (text) node.append(new Node('text', '', '', text));
      text = '';
    };
    for (;;) {
      const from = this.at;
      while (this.at < this.source.length && this.source[this.at] !== '<' && this.source[this.at] !== '&') this.at++;
      if (this.at > from) {
        const piece = this.checked(this.source.slice(from, this.at), from);
        if (piece.includes(']]>')) this.fail(t`metinde \`]]>\` olamaz`, from + piece.indexOf(']]>'));
        text += piece;
      }
      if (this.at >= this.source.length) {
        if (node !== top || single) this.fail(t`<${node.name}> kapanmamış`);
        flush();
        return;
      }
      if (this.eat('&')) {
        const { text: found, name } = this.reference();
        if (!name) text += found;
        else if (!/[<&]/.test(found)) text += found;
        else {
          flush();
          this.inside(name, found, () => this.content(node, false));
        }
      } else if (this.eat('<![CDATA[')) {
        const begin = this.at;
        text += this.checked(this.until(']]>', 'CDATA'), begin);
      } else {
        flush();
        if (this.eat('<!--')) this.comment(node);
        else if (this.eat('<?')) this.instruction(node);
        else if (this.eat('</')) {
          if (node === top) this.fail(t`açılmamış öğe kapanıyor`, this.at - 2);
          const begin = this.at;
          const name = this.name();
          if (name !== node.name) this.fail(t`</${name}> yerine </${node.name}> bekleniyordu`, begin);
          this.space();
          this.need('>');
          node = node.parent as Node;
          this.depth--;
          if (node === top && single) return;
        } else {
          const { element, empty } = this.tag(node);
          if (!empty) {
            node = element;
            if (++this.depth > DEPTH) this.fail(t`öğeler ${DEPTH} kattan derin`);
          } else if (node === top && single) return;
        }
      }
    }
  }

  tag(parent: Node): { element: Node; empty: boolean } {
    const from = this.at;
    this.need('<');
    const element = new Node('element', this.name());
    parent.append(element);
    const found: [string, string, number][] = [];
    for (;;) {
      const gap = this.space();
      if (this.eat('/>')) {
        this.names(element, found, from);
        return { element, empty: true };
      }
      if (this.eat('>')) {
        this.names(element, found, from);
        return { element, empty: false };
      }
      if (!gap) this.fail(this.at >= this.source.length ? t`<${element.name}> etiketi kapanmamış` : t`boşluk bekleniyordu`);
      const begin = this.at;
      const name = this.name();
      this.space();
      this.need('=');
      this.space();
      found.push([name, this.value(), begin]);
    }
  }

  names(element: Node, found: [string, string, number][], from: number) {
    for (const [name, value, at] of found) {
      const prefix = name === 'xmlns' ? '' : name.startsWith('xmlns:') ? name.slice(6) : undefined;
      if (prefix === undefined) continue;
      if (prefix === 'xmlns' || (prefix === 'xml') !== (value === XML)) this.fail(t`\`xml\` ön eki yeniden tanımlanamaz`, at);
      if (prefix && !value) this.fail(t`${prefix} ön ekinin ad alanı boş`, at);
      element.declared ??= new Map();
      if (element.declared.has(prefix)) this.fail(t`${name} iki kez yazılmış`, at);
      element.declared.set(prefix, value);
    }
    const uri = (name: string, at: number, bare: string) => {
      const colon = name.indexOf(':');
      if (colon < 0) return bare;
      if (colon === 0 || colon === name.length - 1 || name.includes(':', colon + 1)) this.fail(t`geçersiz ad: ${name}`, at);
      return element.resolve(name.slice(0, colon)) ?? this.fail(t`${name.slice(0, colon)} ön eki tanımlı değil`, at);
    };
    element.uri = uri(element.name, from + 1, element.resolve('') ?? '');
    for (const [name, value, at] of found) {
      if (name === 'xmlns' || name.startsWith('xmlns:')) continue;
      const attribute = new Node('attribute', name, uri(name, at, ''), value);
      if (element.attributes.some((other) => other.local === attribute.local && other.uri === attribute.uri)) {
        this.fail(t`${name} iki kez yazılmış`, at);
      }
      attribute.parent = element;
      element.attributes.push(attribute);
    }
  }
}

export function parse(source: string | Uint8Array): Node {
  const text = typeof source === 'string' ? source : decode(source);
  return number(new Parser(text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')).document());
}
