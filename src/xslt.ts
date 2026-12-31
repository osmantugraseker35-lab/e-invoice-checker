import { Builder } from './cikti.ts';
import { Node, number } from './dugum.ts';
import { formatList, formatNumber, SYMBOLS, type Symbols } from './sayi.ts';
import { parse } from './xml.ts';
import {
  arrange,
  type Context,
  compile,
  core,
  type Expression,
  expanded,
  type Library,
  type Pattern,
  patterns,
  read,
  type Scope,
  toBoolean,
  toNodes,
  toNumber,
  toText,
  type Value,
} from './xpath.ts';
import { type Output, serialize } from './yaz.ts';
import { t } from './dil.ts';

export const XSL = 'http://www.w3.org/1999/XSL/Transform';
const NODE_SETS = ['http://exslt.org/common', 'urn:schemas-microsoft-com:xslt'];

export class XsltError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XsltError';
  }
}

export interface Options {
  parameters?: Record<string, string | number | boolean>;
  /**
   * `xsl:import`, `xsl:include` ve `document()` için, adres ana şablona göredir. Verilmezse dışarıdan hiçbir şey okunmaz.
   */
  load?: (address: string) => string | Uint8Array | undefined;
}

export interface Result {
  root: Node;
  output: Output;
  text: string;
  /** `xsl:message` ile yazılanlar. */
  messages: string[];
}

interface Frame extends Context {
  out: Builder;
  mode: string;
  /** Çalışan şablon kuralı, `apply-imports` bir altındakini arar. */
  rule: Rule | undefined;
  given: Map<string, Value>;
  run: Run;
}

/** Bir dönüşümde en çok bu kadar şablon çalışır. Büyük bir fatura birkaç bin şablonda biter. */
const LIMIT = 5_000_000;

interface Run {
  messages: string[];
  calls: number;
  globals: Scope;
}

/** Şablonun son işi başka bir şablonu çağırmaksa çağrı yığını büyütmeden yapılır. */
interface Tail {
  body: Work;
  given: Map<string, Value>;
}

type Work = (frame: Frame) => Tail | undefined;

interface Rule {
  pattern: Pattern;
  priority: number;
  precedence: number;
  order: number;
  body: Work;
}

class Local implements Scope {
  constructor(outer: Scope, name: string, value: Value) {
    this.outer = outer;
    this.name = name;
    this.value = value;
  }
  outer: Scope;
  name: string;
  value: Value;
  find(name: string): Value | undefined {
    let scope: Scope = this;
    while (scope instanceof Local) {
      if (scope.name === name) return scope.value;
      scope = scope.outer;
    }
    return scope.find(name);
  }
}

const NOTHING: Map<string, Value> = new Map();

function count(run: Run) {
  if (++run.calls > LIMIT) throw new XsltError(t`şablon bitmiyor, durduruldu`);
}

function finish(tail: Tail | undefined, frame: Frame) {
  let next = tail;
  while (next) {
    count(frame.run);
    const { scope, given } = frame;
    frame.scope = frame.run.globals;
    frame.given = next.given;
    next = next.body(frame);
    frame.scope = scope;
    frame.given = given;
  }
}

function sequence(works: Work[]): Work {
  if (!works.length) return () => undefined;
  const last = works.at(-1) as Work;
  const rest = works.slice(0, -1);
  return (frame) => {
    const { scope } = frame;
    for (const work of rest) finish(work(frame), frame);
    const tail = last(frame);
    frame.scope = scope;
    return tail;
  };
}

/** Çıktısı metin olan içerik (`xsl:attribute`, `xsl:comment`). */
function written(body: Work, frame: Frame): string {
  return built(body, frame).text;
}

function built(body: Work, frame: Frame): Node {
  const { out } = frame;
  frame.out = new Builder();
  finish(body(frame), frame);
  const { root } = frame.out;
  frame.out = out;
  return root;
}

const blank = (text: string) => !/[^ \t\r\n]/.test(text);

interface Global {
  precedence: number;
  parameter: boolean;
  value: (frame: Frame) => Value;
}

interface Space {
  test: string;
  strip: boolean;
  precedence: number;
}

export class Stylesheet {
  #load: Options['load'];
  #library: Library;
  #rules = new Map<string, Rule[]>();
  #found = new Map<string, Rule[]>();
  #named = new Map<string, { body: Work; precedence: number }>();
  #globals = new Map<string, Global>();
  #keys = new Map<string, { match: Pattern[]; use: Expression }[]>();
  #indexes = new WeakMap<Node, Map<string, Map<string, Node[]>>>();
  #sets = new Map<string, Work[]>();
  #symbols = new Map<string, Symbols>();
  #aliases = new Map<string, [prefix: string, uri: string]>();
  #output = new Map<string, string>();
  #cdata = new Set<string>();
  #spaces: Space[] = [];
  #documents = new Map<string, Node | undefined>();
  #addresses = new WeakMap<Node, string>();
  #precedence = 0;
  #order = 0;
  #loading: Node[] = [];

  constructor(source: string | Uint8Array | Node, options: Pick<Options, 'load'> = {}) {
    this.#load = options.load;
    const root = source instanceof Node ? source : parse(source);
    this.#library = this.#functions(root);
    this.#module(root);
  }

  // Yükleme

  #module(root: Node) {
    const top = root.children.find((node) => node.kind === 'element') as Node;
    if (top.uri !== XSL) {
      if (top.attribute('version', XSL) === undefined) throw new XsltError(t`<${top.name}> bir XSLT dosyası değil`);
      // Kök öğesi doğrudan sonuç olan kısa yazım, tek bir `/` şablonu demektir.
      const [pattern] = patterns(read('/', () => undefined), this.#library) as [Pattern];
      this.#rule('', { pattern, priority: 0.5, precedence: ++this.#precedence, order: this.#order++, body: this.#node(top) });
      return;
    }
    if (top.local !== 'stylesheet' && top.local !== 'transform') throw new XsltError(t`<${top.name}> bir XSLT dosyası değil`);
    this.#aliased(top);
    this.#imports(top);
    this.#declarations(top, ++this.#precedence);
  }

  #aliased(top: Node) {
    for (const node of top.children) {
      if (node.uri !== XSL || node.local !== 'namespace-alias') continue;
      const [from, to] = ['stylesheet-prefix', 'result-prefix'].map((name) => this.#needed(node, name)).map((name) => (name === '#default' ? '' : name)) as [string, string];
      this.#aliases.set(node.resolve(from) ?? '', [to, node.resolve(to) ?? '']);
    }
  }

  #imports(top: Node) {
    for (const node of top.children) {
      if (node.uri !== XSL) continue;
      if (node.local === 'import') this.#fetch(node, (root) => this.#module(root));
      else if (node.local === 'include') this.#fetch(node, (root) => {
          const inner = root.children.find(({ kind }) => kind === 'element') as Node;
          this.#aliased(inner);
          this.#imports(inner);
        });
    }
  }

  #fetch(node: Node, work: (root: Node) => void) {
    const href = this.#needed(node, 'href');
    const root = this.#document(href, node.root());
    if (!root) throw new XsltError(t`${href} okunamadı`);
    if (this.#loading.includes(root)) throw new XsltError(t`${href} kendini içeri alıyor`);
    const library = this.#library;
    this.#library = this.#functions(root);
    this.#loading.push(root);
    work(root);
    this.#loading.pop();
    this.#library = library;
  }

  /** `href`, `from` belgesinin yerine göre çözülür. */
  #document(href: string, from: Node): Node | undefined {
    const address = new URL(href, new URL(this.#addresses.get(from) ?? '', 'file:///')).href.replace(/^file:\/\/\//, '').replace(/#.*/, '');
    if (!this.#documents.has(address)) {
      const text = this.#load?.(decodeURI(address));
      const root = text === undefined ? undefined : parse(text);
      if (root) this.#addresses.set(root, address);
      this.#documents.set(address, root);
    }
    return this.#documents.get(address);
  }

  #declarations(top: Node, precedence: number) {
    for (const node of top.children) {
      if (node.kind !== 'element' || node.uri !== XSL) continue;
      switch (node.local) {
        case 'include':
          this.#fetch(node, (root) => this.#declarations(root.children.find(({ kind }) => kind === 'element') as Node, precedence));
          break;
        case 'template':
          this.#template(node, precedence);
          break;
        case 'variable':
        case 'param': {
          const name = this.#name(node, this.#needed(node, 'name'));
          if ((this.#globals.get(name)?.precedence ?? 0) <= precedence) this.#globals.set(name, { precedence, parameter: node.local === 'param', value: this.#value(node) });
          break;
        }
        case 'key': {
          const name = this.#name(node, this.#needed(node, 'name'));
          const key = { match: this.#pattern(node, this.#needed(node, 'match')), use: this.#expression(node, this.#needed(node, 'use')) };
          this.#keys.set(name, [...(this.#keys.get(name) ?? []), key]);
          break;
        }
        case 'output':
          for (const { name, value } of node.attributes) {
            if (name !== 'cdata-section-elements') this.#output.set(name, value.trim());
            else for (const element of value.split(/\s+/).filter(Boolean)) this.#cdata.add(this.#name(node, element, true));
          }
          break;
        case 'decimal-format': {
          const name = node.attribute('name');
          const at = (key: string, other: string) => node.attribute(key) ?? other;
          this.#symbols.set(name === undefined ? '' : this.#name(node, name), {
            decimal: at('decimal-separator', SYMBOLS.decimal),
            grouping: at('grouping-separator', SYMBOLS.grouping),
            infinity: at('infinity', SYMBOLS.infinity),
            minus: at('minus-sign', SYMBOLS.minus),
            nan: at('NaN', SYMBOLS.nan),
            percent: at('percent', SYMBOLS.percent),
            perMille: at('per-mille', SYMBOLS.perMille),
            zero: at('zero-digit', SYMBOLS.zero),
            digit: at('digit', SYMBOLS.digit),
            separator: at('pattern-separator', SYMBOLS.separator),
          });
          break;
        }
        case 'attribute-set': {
          const name = this.#name(node, this.#needed(node, 'name'));
          this.#sets.set(name, [...(this.#sets.get(name) ?? []), sequence([this.#attributeSets(node, node.attribute('use-attribute-sets')), this.#body(node)])]);
          break;
        }
        case 'strip-space':
        case 'preserve-space':
          for (const name of this.#needed(node, 'elements').split(/\s+/).filter(Boolean)) {
            const test = name === '*' ? '*' : name.endsWith(':*') ? `{${node.resolve(name.slice(0, -2)) ?? ''}}*` : this.#name(node, name);
            this.#spaces.push({ test, strip: node.local === 'strip-space', precedence });
          }
          break;
        case 'import':
        case 'namespace-alias':
          break;
        default:
          if (!this.#forward(node)) throw new XsltError(t`tanınmayan bildirim: <${node.name}>`);
      }
    }
  }

  #template(node: Node, precedence: number) {
    const body = this.#body(node);
    const name = node.attribute('name');
    const match = node.attribute('match');
    if (name !== undefined) {
      const key = this.#name(node, name);
      if ((this.#named.get(key)?.precedence ?? 0) <= precedence) this.#named.set(key, { body, precedence });
    }
    if (match === undefined) return;
    const given = node.attribute('priority');
    const mode = node.attribute('mode');
    const order = this.#order++;
    for (const pattern of this.#pattern(node, match)) {
      const priority = given === undefined ? pattern.priority : Number(given);
      this.#rule(mode === undefined ? '' : this.#name(node, mode), { pattern, priority, precedence, order, body });
    }
  }

  #rule(mode: string, rule: Rule) {
    const rules = this.#rules.get(mode) ?? [];
    rules.push(rule);
    rules.sort((a, b) => b.precedence - a.precedence || b.priority - a.priority || b.order - a.order);
    this.#rules.set(mode, rules);
  }

  // İfadeler

  #needed(node: Node, name: string): string {
    const value = node.attribute(name);
    if (value === undefined) throw new XsltError(t`<${node.name}> öğesinde ${name} yok`);
    return value;
  }

  #forward(node: Node): boolean {
    for (let up: Node | undefined = node; up; up = up.parent) {
      const version = up.uri === XSL ? (up.parent?.kind === 'root' ? up.attribute('version') : undefined) : up.attribute('version', XSL);
      if (version !== undefined) return Number(version) !== 1;
    }
    return false;
  }

  #name(node: Node, name: string, element = false): string {
    const at = name.indexOf(':');
    if (at < 0) return expanded(element ? (node.resolve('') ?? '') : '', name.trim());
    const uri = node.resolve(name.slice(0, at).trim());
    if (uri === undefined) throw new XsltError(t`${name}: ön ek tanımlı değil`);
    return expanded(uri, name.slice(at + 1).trim());
  }

  #expression(node: Node, source: string): Expression {
    try {
      return compile(
        read(source, (prefix) => node.resolve(prefix)),
        this.#library,
      );
    } catch (error) {
      if (!this.#forward(node)) throw error;
      // Yeni sürüm sözdizimi, ancak çalıştırılırsa hatadır.
      return () => {
        throw error;
      };
    }
  }

  #pattern(node: Node, source: string): Pattern[] {
    return patterns(
      read(source, (prefix) => node.resolve(prefix)),
      this.#library,
    );
  }

  /** `{...}` içeren öznitelik değeri. */
  #avt(node: Node, source: string): (frame: Frame) => string {
    if (!/[{}]/.test(source)) return () => source;
    const parts: (string | Expression)[] = [];
    let text = '';
    for (let at = 0; at < source.length; at++) {
      const letter = source[at] as string;
      if ((letter === '{' || letter === '}') && source[at + 1] === letter) {
        text += letter;
        at++;
      } else if (letter === '{') {
        const found = /^(?:[^}"']|"[^"]*"|'[^']*')*\}/.exec(source.slice(at + 1))?.[0];
        if (found === undefined) throw new XsltError(t`\`${source}\`: \`}\` eksik`);
        parts.push(text, this.#expression(node, found.slice(0, -1)));
        text = '';
        at += found.length;
      } else if (letter === '}') throw new XsltError(t`\`${source}\`: eşi olmayan \`}\``);
      else text += letter;
    }
    parts.push(text);
    return (frame) => parts.map((part) => (typeof part === 'string' ? part : toText(part(frame)))).join('');
  }

  #optional(node: Node, name: string): ((frame: Frame) => string) | undefined {
    const source = node.attribute(name);
    return source === undefined ? undefined : this.#avt(node, source);
  }

  /** `select` ya da içerik: değişken, parametre, `with-param`. */
  #value(node: Node): (frame: Frame) => Value {
    const select = node.attribute('select');
    if (select !== undefined) return this.#expression(node, select) as (frame: Frame) => Value;
    if (!node.children.length) return () => '';
    const body = this.#body(node);
    return (frame) => [number(built(body, frame))];
  }

  // Yönergeler

  #body(node: Node, skip?: (child: Node) => boolean): Work {
    const works: Work[] = [];
    for (const child of node.children) {
      if (child.kind === 'text') {
        const { value } = child;
        if (blank(value) && !this.#preserved(child)) continue;
        works.push(({ out }) => void out.text(value));
      } else if (child.kind === 'element' && !skip?.(child)) works.push(this.#node(child));
    }
    return sequence(works);
  }

  #preserved(text: Node): boolean {
    if (text.parent?.uri === XSL && text.parent.local === 'text') return true;
    for (let up = text.parent; up; up = up.parent) {
      const space = up.attributes.find(({ name }) => name === 'xml:space')?.value;
      if (space !== undefined) return space === 'preserve';
    }
    return false;
  }

  #node(node: Node): Work {
    return node.uri === XSL ? this.#instruction(node) : this.#literal(node);
  }

  #literal(node: Node): Work {
    const excluded = new Set<string>([XSL]);
    for (let up: Node | undefined = node; up?.kind === 'element'; up = up.parent) {
      for (const name of ['exclude-result-prefixes', 'extension-element-prefixes']) {
        const list = up.uri === XSL ? up.attribute(name) : up.attribute(name, XSL);
        for (const prefix of list?.split(/\s+/).filter(Boolean) ?? []) {
          const uri = up.resolve(prefix === '#default' ? '' : prefix) ?? '';
          if (uri && uri === node.uri && name.startsWith('extension')) return this.#unknown(node, true);
          excluded.add(uri);
        }
      }
    }
    const change = (name: string, uri: string): [string, string] => {
      const alias = this.#aliases.get(uri);
      if (!alias) return [name, uri];
      const local = name.slice(name.indexOf(':') + 1);
      return [alias[0] ? `${alias[0]}:${local}` : local, alias[1]];
    };
    const [name, uri] = change(node.name, node.uri);
    const spaces = [...node.scope()].filter(([prefix, target]) => prefix !== 'xml' && !excluded.has(target) && !this.#aliases.has(target));
    const attributes = node.attributes
      .filter((attribute) => attribute.uri !== XSL)
      .map((attribute) => ({ name: change(attribute.name, attribute.uri), value: this.#avt(node, attribute.value) }));
    const sets = this.#attributeSets(node, node.attribute('use-attribute-sets', XSL));
    const body = this.#body(node);
    return (frame) => {
      const { out } = frame;
      out.open(name, uri);
      for (const [prefix, target] of spaces) out.declare(prefix, target);
      sets(frame);
      for (const { name, value } of attributes) out.attribute(...name, value(frame));
      finish(body(frame), frame);
      out.close();
      return undefined;
    };
  }

  #attributeSets(node: Node, names: string | undefined): Work {
    const list = names?.split(/\s+/).filter(Boolean).map((name) => this.#name(node, name)) ?? [];
    if (!list.length) return () => undefined;
    return (frame) => {
      const { scope } = frame;
      frame.scope = frame.run.globals;
      for (const name of list) for (const work of this.#sets.get(name) ?? []) finish(work(frame), frame);
      frame.scope = scope;
      return undefined;
    };
  }

  #given(node: Node): (frame: Frame) => Map<string, Value> {
    const list = node.children
      .filter((child) => child.uri === XSL && child.local === 'with-param')
      .map((child) => [this.#name(child, this.#needed(child, 'name')), this.#value(child)] as const);
    if (!list.length) return () => NOTHING;
    return (frame) => new Map(list.map(([name, value]) => [name, value(frame)]));
  }

  #instruction(node: Node): Work {
    switch (node.local) {
      case 'value-of': {
        const select = this.#expression(node, this.#needed(node, 'select'));
        const raw = node.attribute('disable-output-escaping') === 'yes';
        return (frame) => void frame.out.text(toText(select(frame)), raw);
      }
      case 'text': {
        const raw = node.attribute('disable-output-escaping') === 'yes';
        const { text } = node;
        return ({ out }) => void out.text(text, raw);
      }
      case 'variable': {
        const name = this.#name(node, this.#needed(node, 'name'));
        const value = this.#value(node);
        return (frame) => {
          frame.scope = new Local(frame.scope, name, value(frame));
          return undefined;
        };
      }
      case 'param': {
        const name = this.#name(node, this.#needed(node, 'name'));
        const value = this.#value(node);
        return (frame) => {
          frame.scope = new Local(frame.scope, name, frame.given.get(name) ?? value(frame));
          return undefined;
        };
      }
      case 'if': {
        const test = this.#expression(node, this.#needed(node, 'test'));
        const body = this.#body(node);
        return (frame) => (toBoolean(test(frame)) ? body(frame) : undefined);
      }
      case 'choose': {
        const list = node.children
          .filter((child) => child.uri === XSL)
          .map((child) => ({ test: child.local === 'when' ? this.#expression(child, this.#needed(child, 'test')) : undefined, body: this.#body(child) }));
        return (frame) => list.find(({ test }) => !test || toBoolean(test(frame)))?.body(frame);
      }
      case 'for-each': {
        const select = this.#expression(node, this.#needed(node, 'select'));
        const sort = this.#sorted(node);
        const body = this.#body(node, (child) => child.uri === XSL && child.local === 'sort');
        return (frame) => {
          this.#each(frame, sort(toNodes(select(frame), t`for-each seçimi`), frame), (inner) => finish(body(inner), inner));
          return undefined;
        };
      }
      case 'apply-templates': {
        const select = this.#expression(node, node.attribute('select') ?? 'node()');
        const sort = this.#sorted(node);
        const given = this.#given(node);
        const name = node.attribute('mode');
        const mode = name === undefined ? '' : this.#name(node, name);
        return (frame) => {
          const nodes = sort(toNodes(select(frame), t`apply-templates seçimi`), frame);
          const values = given(frame);
          this.#apply(frame, nodes, mode, values);
          return undefined;
        };
      }
      case 'call-template': {
        const name = this.#name(node, this.#needed(node, 'name'));
        const given = this.#given(node);
        return (frame) => {
          const template = this.#named.get(name);
          if (!template) throw new XsltError(t`${name} adlı şablon yok`);
          return { body: template.body, given: given(frame) };
        };
      }
      case 'apply-imports':
        return (frame) => {
          const { rule } = frame;
          if (!rule) throw new XsltError(t`apply-imports yalnızca şablon kuralında kullanılır`);
          this.#one(frame, NOTHING, rule.precedence);
          return undefined;
        };
      case 'element':
      case 'attribute': {
        const name = this.#avt(node, this.#needed(node, 'name'));
        const space = this.#optional(node, 'namespace');
        const element = node.local === 'element';
        const sets = this.#attributeSets(node, node.attribute('use-attribute-sets'));
        const body = this.#body(node);
        return (frame) => {
          const full = name(frame).trim();
          const at = full.indexOf(':');
          if (!/^[^\s:<>&"'=/]+(?::[^\s:<>&"'=/]+)?$/.test(full)) throw new XsltError(t`geçersiz ad: \`${full}\``);
          const uri = space?.(frame) ?? (at < 0 ? (element ? (node.resolve('') ?? '') : '') : node.resolve(full.slice(0, at)));
          if (uri === undefined) throw new XsltError(t`${full}: ön ek tanımlı değil`);
          const plain = uri ? full : full.slice(at + 1);
          if (!element) {
            frame.out.attribute(plain, uri, written(body, frame));
            return undefined;
          }
          frame.out.open(plain, uri);
          sets(frame);
          finish(body(frame), frame);
          frame.out.close();
          return undefined;
        };
      }
      case 'comment': {
        const body = this.#body(node);
        return (frame) => void frame.out.comment(written(body, frame));
      }
      case 'processing-instruction': {
        const name = this.#avt(node, this.#needed(node, 'name'));
        const body = this.#body(node);
        return (frame) => void frame.out.instruction(name(frame), written(body, frame).trimStart());
      }
      case 'copy': {
        const sets = this.#attributeSets(node, node.attribute('use-attribute-sets'));
        const body = this.#body(node);
        return (frame) => {
          const { node, out } = frame;
          if (node.kind === 'root') return body(frame);
          if (node.kind !== 'element') {
            out.copy(node);
            return undefined;
          }
          out.open(node.name, node.uri);
          for (const [prefix, uri] of node.scope()) out.declare(prefix, uri);
          sets(frame);
          finish(body(frame), frame);
          out.close();
          return undefined;
        };
      }
      case 'copy-of': {
        const select = this.#expression(node, this.#needed(node, 'select'));
        return (frame) => {
          const value = select(frame);
          if (typeof value === 'object') for (const found of value) frame.out.copy(found);
          else frame.out.text(toText(value));
          return undefined;
        };
      }
      case 'number':
        return this.#number(node);
      case 'message': {
        const body = this.#body(node);
        const stop = node.attribute('terminate') === 'yes';
        return (frame) => {
          const text = written(body, frame);
          frame.run.messages.push(text);
          if (stop) throw new XsltError(t`şablon durdurdu: ${text}`);
          return undefined;
        };
      }
      case 'fallback':
        return () => undefined;
    }
    return this.#unknown(node, this.#forward(node));
  }

  /** Tanınmayan yönerge ancak çalıştırılırsa ve `xsl:fallback` yoksa hatadır. */
  #unknown(node: Node, forward: boolean): Work {
    if (!forward) throw new XsltError(t`tanınmayan yönerge: <${node.name}>`);
    const fallback = node.children.filter((child) => child.uri === XSL && child.local === 'fallback').map((child) => this.#body(child));
    if (fallback.length) return sequence(fallback);
    return () => {
      throw new XsltError(t`<${node.name}> desteklenmiyor`);
    };
  }

  #each(frame: Frame, nodes: Node[], work: (inner: Frame) => void) {
    const inner: Frame = { ...frame, size: nodes.length, rule: undefined };
    nodes.forEach((node, at) => {
      inner.node = node;
      inner.current = node;
      inner.position = at + 1;
      work(inner);
    });
  }

  #apply(frame: Frame, nodes: Node[], mode: string, given: Map<string, Value>) {
    const inner: Frame = { ...frame, size: nodes.length, mode, scope: frame.run.globals };
    nodes.forEach((node, at) => {
      inner.node = node;
      inner.current = node;
      inner.position = at + 1;
      this.#one(inner, given, Number.POSITIVE_INFINITY);
    });
  }

  /** Düğüme uyan en öncelikli kuralı çalıştırır, `below` içeri almadaki sıranın üst sınırıdır. */
  #one(frame: Frame, given: Map<string, Value>, below: number) {
    const { node, mode } = frame;
    const rule = this.#candidates(mode, node).find(({ precedence, pattern }) => precedence < below && pattern.matches(node, frame));
    if (rule) {
      const { rule: before } = frame;
      frame.rule = rule;
      finish({ body: rule.body, given }, frame);
      frame.rule = before;
      // Yerleşik kural parametreleri aşağı geçirir, tarayıcılardaki gibi.
    } else if (node.kind === 'root' || node.kind === 'element') this.#apply(frame, node.children, mode, given);
    else if (node.kind === 'text' || node.kind === 'attribute') frame.out.text(node.value);
  }

  #candidates(mode: string, node: Node): Rule[] {
    const name = expanded(node.uri, node.local);
    const key = `${mode} ${node.kind} ${name}`;
    let found = this.#found.get(key);
    if (!found) {
      found = (this.#rules.get(mode) ?? []).filter(({ pattern }) => pattern.name === undefined || (node.kind === 'element' && pattern.name === name));
      this.#found.set(key, found);
    }
    return found;
  }

  #sorted(node: Node): (nodes: Node[], frame: Frame) => Node[] {
    const keys = node.children
      .filter((child) => child.uri === XSL && child.local === 'sort')
      .map((child) => ({
        select: this.#expression(child, child.attribute('select') ?? '.'),
        order: this.#optional(child, 'order'),
        type: this.#optional(child, 'data-type'),
        lang: this.#optional(child, 'lang'),
        first: this.#optional(child, 'case-order'),
      }));
    if (!keys.length) return (nodes) => nodes;
    return (nodes, frame) => {
      const orders = keys.map(({ select, order, type, lang, first }) => {
        const values: Value[] = [];
        const numeric = type?.(frame) === 'number';
        this.#each(frame, nodes, (inner) => {
          const value = select(inner);
          values.push(numeric ? toNumber(typeof value === 'object' ? toText(value) : value) : toText(value));
        });
        const down = order?.(frame) === 'descending' ? -1 : 1;
        const locale = lang?.(frame);
        const upper = first?.(frame);
        if (numeric) {
          // Sayı olmayanlar başa gelir.
          const rank = (value: Value) => (Number.isNaN(value) ? Number.NEGATIVE_INFINITY : (value as number));
          return (a: number, b: number) => down * (Math.sign(rank(values[a] as Value) - rank(values[b] as Value)) || 0);
        }
        if (locale || upper) {
          const collator = new Intl.Collator(locale || 'tr', upper ? { caseFirst: upper === 'upper-first' ? 'upper' : 'lower' } : {});
          return (a: number, b: number) => down * collator.compare(values[a] as string, values[b] as string);
        }
        return (a: number, b: number) => {
          const [x, y] = [values[a] as string, values[b] as string];
          return x === y ? 0 : x < y ? -down : down;
        };
      });
      const places = nodes.map((_, at) => at).sort((a, b) => {
        for (const order of orders) {
          const found = order(a, b);
          if (found) return found;
        }
        return a - b;
      });
      return places.map((at) => nodes[at] as Node);
    };
  }

  #number(node: Node): Work {
    const value = node.attribute('value');
    const given = value === undefined ? undefined : this.#expression(node, value);
    const format = this.#optional(node, 'format') ?? (() => '1');
    const separator = this.#optional(node, 'grouping-separator');
    const size = this.#optional(node, 'grouping-size');
    const count = node.attribute('count');
    const from = node.attribute('from');
    const counted = count === undefined ? undefined : this.#pattern(node, count);
    const stops = from === undefined ? undefined : this.#pattern(node, from);
    const level = node.attribute('level') ?? 'single';
    const list = (frame: Frame): number[] => {
      const { node: start } = frame;
      const some = (all: Pattern[], node: Node) => all.some((pattern) => pattern.matches(node, frame));
      const fits = (node: Node) => (counted ? some(counted, node) : node.kind === start.kind && node.local === start.local && node.uri === start.uri);
      const stop = (node: Node) => stops !== undefined && some(stops, node);
      if (level === 'any') {
        let total = 0;
        let node: Node | undefined = start;
        while (node) {
          if (fits(node)) total++;
          if (stop(node)) break;
          if (node.kind === 'attribute' || node.kind === 'namespace' || node.index === 0) node = node.parent;
          else {
            node = node.parent?.children[node.index - 1];
            while (node?.children.length) node = node.children.at(-1);
          }
        }
        return [total];
      }
      const out: number[] = [];
      for (let up: Node | undefined = start; up; up = up.parent) {
        if (stop(up)) break;
        if (up.kind === 'root' || !fits(up)) continue;
        out.unshift(1 + (up.parent?.children.slice(0, up.index).filter(fits).length ?? 0));
        if (level === 'single') break;
      }
      return out;
    };
    return (frame) => {
      const number = given ? toNumber(given(frame)) : 0;
      if (given && !(Number.isFinite(number) && number >= 0.5)) return void frame.out.text(toText(number));
      const values = given ? [Math.round(number)] : list(frame);
      if (values.length) frame.out.text(formatList(values, format(frame), separator?.(frame), Number(size?.(frame) ?? 0)));
      return undefined;
    };
  }

  // İşlevler

  #functions(sheet: Node): Library {
    const library: Library = new Map(core);
    library.set('current', ({ current }) => [current]);
    library.set('generate-id', ({ node }, args) => {
      const found = args.length ? toNodes(args[0] as Value)[0] : node;
      return found ? `d${found.tree}n${String(found.order).replace('.', '_')}` : '';
    });
    library.set('format-number', (_, [value, pattern, name]) => {
      const symbols = this.#symbols.get(name === undefined ? '' : toText(name));
      if (!symbols && name !== undefined) throw new XsltError(t`${toText(name)} adlı decimal-format yok`);
      return formatNumber(toNumber(value as Value), toText(pattern as Value), symbols);
    });
    library.set('key', ({ node }, [name, value]) => {
      const keys = toText(name as Value);
      const wanted = typeof value === 'object' ? value.map((found) => found.text) : [toText(value as Value)];
      const index = this.#index(node.root(), keys);
      return arrange([...new Set(wanted)].flatMap((text) => index.get(text) ?? []));
    });
    library.set('document', (_, [value, base]) => {
      const from = base === undefined ? undefined : toNodes(base, t`document() ikinci değeri`)[0]?.root();
      const list: [string, Node][] = typeof value === 'object' ? value.map((node) => [node.text, from ?? node.root()]) : [[toText(value as Value), from ?? sheet]];
      return arrange(list.flatMap(([href, from]) => (href || from !== sheet ? (this.#document(href, from) ?? []) : sheet)));
    });
    library.set('system-property', (_, [name]) => {
      const key = toText(name as Value);
      return { 'xsl:version': 1, 'xsl:vendor': 'suret', 'xsl:vendor-url': 'https://github.com/osmantugraseker35-lab/suret' }[key] ?? '';
    });
    library.set('unparsed-entity-uri', () => '');
    library.set('element-available', (_, [name]) => INSTRUCTIONS.has(toText(name as Value).replace(/^.*:/, '')));
    library.set('function-available', (_, [name]) => library.has(toText(name as Value)));
    for (const uri of NODE_SETS) library.set(expanded(uri, 'node-set'), (_, [value]) => {
      if (typeof value === 'object') return value;
      const root = new Node('root');
      root.append(new Node('text', '', '', toText(value as Value)));
      return [number(root)];
    });
    return library;
  }

  #index(root: Node, name: string): Map<string, Node[]> {
    const keys = this.#keys.get(name);
    if (!keys) throw new XsltError(t`${name} adlı anahtar yok`);
    let indexes = this.#indexes.get(root);
    if (!indexes) this.#indexes.set(root, (indexes = new Map()));
    const known = indexes.get(name);
    if (known) return known;
    const index = new Map<string, Node[]>();
    indexes.set(name, index);
    const visit = (node: Node) => {
      const context: Context = { node, position: 1, size: 1, current: node, scope: { find: () => undefined } };
      for (const { match, use } of keys) {
        if (!match.some((pattern) => pattern.matches(node, context))) continue;
        const value = use(context);
        for (const text of new Set(typeof value === 'object' ? value.map((found) => found.text) : [toText(value)])) {
          const list = index.get(text);
          if (!list) index.set(text, [node]);
          else if (list.at(-1) !== node) list.push(node);
        }
      }
      for (const attribute of node.attributes) visit(attribute);
      for (const child of node.children) visit(child);
    };
    visit(root);
    return index;
  }

  // Çalıştırma

  /** `strip-space` ile atılacak boşluklar atılmış kopya, atılacak yoksa belgenin kendisi. */
  #stripped(root: Node): Node {
    if (!this.#spaces.some(({ strip }) => strip)) return root;
    const weight = ({ test }: Space) => (test === '*' ? 0 : test.endsWith('}*') ? 1 : 2);
    const rules = this.#spaces.toSorted((a, b) => b.precedence - a.precedence || weight(b) - weight(a));
    const strips = (node: Node) => {
      const names = ['*', `{${node.uri}}*`, expanded(node.uri, node.local)];
      return rules.find(({ test }) => names.includes(test))?.strip ?? false;
    };
    const copy = (node: Node, keep: boolean): Node => {
      const made = new Node(node.kind, node.name, node.uri, node.value);
      made.declared = node.declared;
      made.attributes = node.attributes.map((attribute) => {
        const twin = new Node('attribute', attribute.name, attribute.uri, attribute.value);
        twin.parent = made;
        return twin;
      });
      const space = node.attributes.find(({ name }) => name === 'xml:space')?.value;
      const kept = space === undefined ? keep : space === 'preserve';
      const strip = node.kind === 'element' && !kept && strips(node);
      for (const child of node.children) if (!(strip && child.kind === 'text' && blank(child.value))) made.append(copy(child, kept));
      return made;
    };
    return number(copy(root, false));
  }

  transform(source: string | Uint8Array | Node, options: Pick<Options, 'parameters'> = {}): Result {
    const root = this.#stripped(source instanceof Node ? source : parse(source));
    const messages: string[] = [];
    const values = new Map<string, Value>();
    const open = new Set<string>();
    const run: Run = {
      messages,
      calls: 0,
      globals: {
        find: (name) => {
          const known = values.get(name);
          if (known !== undefined) return known;
          const global = this.#globals.get(name);
          if (!global) return undefined;
          if (open.has(name)) throw new XsltError(t`$${name} kendine bağlı`);
          open.add(name);
          const given = global.parameter ? options.parameters?.[name] : undefined;
          const value = given ?? global.value(start());
          open.delete(name);
          values.set(name, value);
          return value;
        },
      },
    };
    const start = (): Frame => ({
      node: root,
      position: 1,
      size: 1,
      current: root,
      scope: run.globals,
      out: new Builder(),
      mode: '',
      rule: undefined,
      given: NOTHING,
      run,
    });
    const frame = start();
    try {
      this.#one(frame, NOTHING, Number.POSITIVE_INFINITY);
    } catch (error) {
      // Firefox bunu RangeError olarak vermez.
      if (error instanceof Error && /call stack|too much recursion/i.test(error.message)) throw new XsltError(t`şablonlar birbirini çok derin çağırıyor`);
      throw error;
    }
    const output = this.#writes(frame.out.root);
    return { root: number(frame.out.root), output, text: serialize(frame.out.root, output), messages };
  }

  #writes(root: Node): Output {
    const told = (name: string) => this.#output.get(name);
    const first = root.children.find((node) => node.kind === 'element' || (node.kind === 'text' && !blank(node.value)));
    const page = first?.kind === 'element' && !first.uri && first.name.toLowerCase() === 'html';
    const method = told('method') ?? (page ? 'html' : 'xml');
    return {
      method: method === 'html' || method === 'text' ? method : 'xml',
      declaration: told('omit-xml-declaration') !== 'yes',
      encoding: told('encoding') ?? 'UTF-8',
      standalone: told('standalone'),
      publicId: told('doctype-public'),
      systemId: told('doctype-system'),
      cdata: this.#cdata,
    };
  }
}

const INSTRUCTIONS = new Set(
  'apply-imports apply-templates attribute call-template choose comment copy copy-of element fallback for-each if message number processing-instruction text value-of variable'.split(' '),
);

export const transform = (stylesheet: string | Uint8Array, source: string | Uint8Array, options: Options = {}): Result =>
  new Stylesheet(stylesheet, options).transform(source, options);
