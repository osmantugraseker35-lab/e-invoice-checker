import { compare, Node } from './dugum.ts';
import { numeral } from './sayi.ts';
import { t } from './dil.ts';

export type Value = Node[] | string | number | boolean;

export class XPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XPathError';
  }
}

export interface Context {
  node: Node;
  position: number;
  size: number;
  /** İfadenin başladığı düğüm, `current()` bunu verir. */
  current: Node;
  scope: Scope;
}

export interface Scope {
  find(name: string): Value | undefined;
}

export type Expression = (context: Context) => Value;
export type Library = Map<string, (context: Context, args: Value[]) => Value>;

type Axis =
  | 'ancestor'
  | 'ancestor-or-self'
  | 'attribute'
  | 'child'
  | 'descendant'
  | 'descendant-or-self'
  | 'following'
  | 'following-sibling'
  | 'namespace'
  | 'parent'
  | 'preceding'
  | 'preceding-sibling'
  | 'self';

type Test = { any: true } | { uri: string; local?: string } | { type: 'node' | 'text' | 'comment' | 'instruction'; target?: string };

export interface Step {
  axis: Axis;
  test: Test;
  predicates: Tree[];
}

export type Tree =
  | { op: 'number'; value: number }
  | { op: 'string'; value: string }
  | { op: 'variable'; name: string }
  | { op: 'call'; name: string; args: Tree[] }
  | { op: 'or' | 'and' | '=' | '!=' | '<' | '<=' | '>' | '>=' | '+' | '-' | '*' | 'div' | 'mod' | '|'; left: Tree; right: Tree }
  | { op: 'negate'; of: Tree }
  | { op: 'filter'; of: Tree; predicates: Tree[] }
  | { op: 'path'; from: Tree | 'root' | 'here'; steps: Step[] };

export type Resolve = (prefix: string) => string | undefined;

/** Ad alanlı adın tek metin hâli. */
export const expanded = (uri: string, local: string) => (uri ? `{${uri}}${local}` : local);

const AXES = new Set<string>([
  'ancestor',
  'ancestor-or-self',
  'attribute',
  'child',
  'descendant',
  'descendant-or-self',
  'following',
  'following-sibling',
  'namespace',
  'parent',
  'preceding',
  'preceding-sibling',
  'self',
]);
const TYPES: Record<string, 'node' | 'text' | 'comment' | 'instruction'> = {
  node: 'node',
  text: 'text',
  comment: 'comment',
  'processing-instruction': 'instruction',
};
const EVERYTHING: Step = { axis: 'descendant-or-self', test: { type: 'node' }, predicates: [] };

const NC = String.raw`[\p{L}_][\p{L}\p{N}\p{M}_.\-·]*`;
const TOKEN = new RegExp(
  String.raw`\s*(?:(?<number>\d+(?:\.\d*)?|\.\d+)|(?<string>"[^"]*"|'[^']*')|\$(?<variable>${NC}(?::${NC})?)|(?<name>${NC}(?::(?!:)(?:${NC}|\*))?)|(?<mark>\.\.|::|\/\/|!=|<=|>=|[()[\].@,/|+\-=<>*]))`,
  'uy',
);

interface Token {
  kind: 'number' | 'string' | 'variable' | 'name' | 'mark' | 'operator' | 'end';
  text: string;
}

function scan(source: string): Token[] {
  const out: Token[] = [];
  TOKEN.lastIndex = 0;
  let at = 0;
  while (source.slice(at).trim()) {
    TOKEN.lastIndex = at;
    const groups = TOKEN.exec(source)?.groups;
    if (!groups) throw new XPathError(t`\`${source}\`: ${source.slice(at).trim()[0]} beklenmiyordu`);
    at = TOKEN.lastIndex;
    const [kind, text] = Object.entries(groups).find(([, text]) => text !== undefined) as [Token['kind'], string];
    const last = out.at(-1);
    // Bir değerin ardından gelen `*` çarpma, `div` gibi adlar işleçtir.
    const value = last && last.kind !== 'operator' && !(last.kind === 'mark' && /^(?:@|::|[([,/|+\-=<>]|\/\/|!=|<=|>=)$/.test(last.text));
    if (value && (text === '*' || (kind === 'name' && /^(?:and|or|div|mod)$/.test(text)))) out.push({ kind: 'operator', text });
    else out.push({ kind, text: kind === 'string' ? text.slice(1, -1) : text });
  }
  out.push({ kind: 'end', text: '' });
  return out;
}

const LEVELS = [['or'], ['and'], ['=', '!='], ['<', '<=', '>', '>='], ['+', '-'], ['*', 'div', 'mod']] as const;

class Reader {
  tokens: Token[];
  source: string;
  resolve: Resolve;
  at = 0;

  constructor(source: string, resolve: Resolve) {
    this.source = source;
    this.resolve = resolve;
    this.tokens = scan(source);
  }

  get now(): Token {
    return this.tokens[this.at] as Token;
  }

  get next(): Token {
    return this.tokens[Math.min(this.at + 1, this.tokens.length - 1)] as Token;
  }

  fail(): never {
    const { text, kind } = this.now;
    throw new XPathError(`\`${this.source}\`: ${kind === 'end' ? t`ifade yarım kalmış` : t`\`${text}\` beklenmiyordu`}`);
  }

  is(text: string): boolean {
    return (this.now.kind === 'mark' || this.now.kind === 'operator') && this.now.text === text;
  }

  eat(text: string): boolean {
    const found = this.is(text);
    if (found) this.at++;
    return found;
  }

  need(text: string) {
    if (!this.eat(text)) this.fail();
  }

  uri(prefix: string): string {
    return this.resolve(prefix) ?? raise(t`\`${this.source}\`: ${prefix} ön eki tanımlı değil`);
  }

  name(text: string): string {
    const at = text.indexOf(':');
    return at < 0 ? text : expanded(this.uri(text.slice(0, at)), text.slice(at + 1));
  }

  whole(): Tree {
    const tree = this.binary(0);
    if (this.now.kind !== 'end') this.fail();
    return tree;
  }

  binary(level: number): Tree {
    const operators = LEVELS[level];
    if (!operators) return this.unary();
    let left = this.binary(level + 1);
    for (;;) {
      const op = operators.find((text) => this.is(text));
      if (!op) return left;
      this.at++;
      left = { op, left, right: this.binary(level + 1) };
    }
  }

  unary(): Tree {
    if (this.eat('-')) return { op: 'negate', of: this.unary() };
    let left = this.path();
    while (this.eat('|')) left = { op: '|', left, right: this.path() };
    return left;
  }

  path(): Tree {
    const { now, next } = this;
    const call = now.kind === 'name' && next.kind === 'mark' && next.text === '(' && !Object.hasOwn(TYPES, now.text);
    if (call || now.kind === 'number' || now.kind === 'string' || now.kind === 'variable' || this.is('(')) {
      const primary = this.primary();
      const predicates = this.predicates();
      const from: Tree = predicates.length ? { op: 'filter', of: primary, predicates } : primary;
      if (this.eat('//')) return { op: 'path', from, steps: [EVERYTHING, ...this.steps()] };
      if (this.eat('/')) return { op: 'path', from, steps: this.steps() };
      return from;
    }
    if (this.eat('//')) return { op: 'path', from: 'root', steps: [EVERYTHING, ...this.steps()] };
    if (this.eat('/')) {
      const more = this.now.kind === 'name' || ['.', '..', '@', '*'].some((text) => this.is(text));
      return { op: 'path', from: 'root', steps: more ? this.steps() : [] };
    }
    return { op: 'path', from: 'here', steps: this.steps() };
  }

  primary(): Tree {
    const { kind, text } = this.now;
    this.at++;
    if (kind === 'number') return { op: 'number', value: Number(text) };
    if (kind === 'string') return { op: 'string', value: text };
    if (kind === 'variable') return { op: 'variable', name: this.name(text) };
    if (kind === 'mark') {
      const inner = this.binary(0);
      this.need(')');
      return inner;
    }
    this.need('(');
    const args: Tree[] = [];
    if (!this.eat(')')) {
      do args.push(this.binary(0));
      while (this.eat(','));
      this.need(')');
    }
    return { op: 'call', name: this.name(text), args };
  }

  predicates(): Tree[] {
    const out: Tree[] = [];
    while (this.eat('[')) {
      out.push(this.binary(0));
      this.need(']');
    }
    return out;
  }

  steps(): Step[] {
    const out = [this.step()];
    for (;;) {
      if (this.eat('//')) out.push(EVERYTHING, this.step());
      else if (this.eat('/')) out.push(this.step());
      else return out;
    }
  }

  step(): Step {
    if (this.eat('.')) return { axis: 'self', test: { type: 'node' }, predicates: [] };
    if (this.eat('..')) return { axis: 'parent', test: { type: 'node' }, predicates: [] };
    let axis: Axis = 'child';
    if (this.eat('@')) axis = 'attribute';
    else if (this.now.kind === 'name' && this.next.kind === 'mark' && this.next.text === '::') {
      if (!AXES.has(this.now.text)) this.fail();
      axis = this.now.text as Axis;
      this.at += 2;
    }
    return { axis, test: this.test(), predicates: this.predicates() };
  }

  test(): Test {
    if (this.eat('*')) return { any: true };
    const { kind, text } = this.now;
    if (kind !== 'name') this.fail();
    this.at++;
    if (this.is('(')) {
      const type = TYPES[text];
      if (!type) this.fail();
      this.at++;
      const target = type === 'instruction' && this.now.kind === 'string' ? this.now.text : undefined;
      if (target !== undefined) this.at++;
      this.need(')');
      return target === undefined ? { type } : { type, target };
    }
    const at = text.indexOf(':');
    if (at < 0) return { uri: '', local: text };
    const uri = this.uri(text.slice(0, at));
    return text.endsWith(':*') ? { uri } : { uri, local: text.slice(at + 1) };
  }
}

function raise(message: string): never {
  throw new XPathError(message);
}

export const read = (source: string, resolve: Resolve): Tree => new Reader(source, resolve).whole();

// Dönüşümler

export function toText(value: Value): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') {
    // libxml2, tam kısmı tek ve sıfır olmayan basamaksa noktadan sonra 15 basamak yazar.
    if (Math.abs(value) >= 1 && Math.abs(value) < 10) return value.toFixed(15).replace(/\.?0+$/, '');
    return numeral(value);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return value[0]?.text ?? '';
}

const parsed = (text: string) => (/^[ \t\r\n]*-?(?:\d+(?:\.\d*)?|\.\d+)[ \t\r\n]*$/.test(text) ? Number(text) : Number.NaN);

export function toNumber(value: Value): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return parsed(toText(value));
}

export function toBoolean(value: Value): boolean {
  if (typeof value === 'object') return value.length > 0;
  return typeof value === 'number' ? value !== 0 && !Number.isNaN(value) : Boolean(value);
}

export function toNodes(value: Value, what = t`ifade`): Node[] {
  return typeof value === 'object' ? value : raise(t`${what} düğüm kümesi değil`);
}

/** Belge sırasına dizer, yinelenenleri atar. */
export function arrange(nodes: Node[]): Node[] {
  let sorted = true;
  for (let i = 1; i < nodes.length && sorted; i++) sorted = compare(nodes[i - 1] as Node, nodes[i] as Node) < 0;
  if (sorted) return nodes;
  return [...new Set(nodes)].sort(compare);
}

// Eksenler

const names = new WeakMap<Node, Node[]>();

/** Ad alanı düğümleri istenince üretilir, aynı öğe için hep aynıdır. */
export function namespaces(element: Node): Node[] {
  if (element.kind !== 'element') return [];
  const known = names.get(element);
  if (known) return known;
  const out = [...element.scope()].map(([prefix, uri], at, all) => {
    const node = new Node('namespace', prefix, '', uri);
    node.parent = element;
    node.tree = element.tree;
    node.order = element.order + (at + 1) / (all.length + 1);
    return node;
  });
  names.set(element, out);
  return out;
}

type Check = (node: Node) => boolean;

function check(axis: Axis, test: Test): Check {
  const kind = axis === 'attribute' ? 'attribute' : axis === 'namespace' ? 'namespace' : 'element';
  if ('any' in test) return (node) => node.kind === kind;
  if ('type' in test) {
    const { type, target } = test;
    if (type === 'node') return () => true;
    return target === undefined ? (node) => node.kind === type : (node) => node.kind === type && node.name === target;
  }
  const { uri, local } = test;
  if (local === undefined) return (node) => node.kind === kind && node.uri === uri;
  return (node) => node.local === local && node.kind === kind && node.uri === uri;
}

function below(node: Node, fits: Check, out: Node[]) {
  for (const child of node.children) {
    if (fits(child)) out.push(child);
    if (child.children.length) below(child, fits, out);
  }
}

function belowBackwards(node: Node, fits: Check, out: Node[]) {
  for (let i = node.children.length - 1; i >= 0; i--) {
    const child = node.children[i] as Node;
    if (child.children.length) belowBackwards(child, fits, out);
    if (fits(child)) out.push(child);
  }
}

const inTree = (node: Node) => node.kind !== 'attribute' && node.kind !== 'namespace';

/** Eksendeki düğümler, eksenin kendi yönünde. */
function along(axis: Axis, node: Node, fits: Check): Node[] {
  const out: Node[] = [];
  const add = (other: Node) => {
    if (fits(other)) out.push(other);
  };
  switch (axis) {
    case 'child':
      return node.children.filter(fits);
    case 'attribute':
      return node.attributes.filter(fits);
    case 'namespace':
      return namespaces(node).filter(fits);
    case 'self':
      add(node);
      break;
    case 'parent':
      if (node.parent) add(node.parent);
      break;
    case 'ancestor-or-self':
    case 'ancestor':
      for (let up = axis === 'ancestor' ? node.parent : node; up; up = up.parent) add(up);
      break;
    case 'descendant-or-self':
      add(node);
      below(node, fits, out);
      break;
    case 'descendant':
      below(node, fits, out);
      break;
    case 'following-sibling':
      if (inTree(node) && node.parent) for (let i = node.index + 1; i < node.parent.children.length; i++) add(node.parent.children[i] as Node);
      break;
    case 'preceding-sibling':
      if (inTree(node) && node.parent) for (let i = node.index - 1; i >= 0; i--) add(node.parent.children[i] as Node);
      break;
    case 'following':
      // Özniteliğin ardından öğesinin içi gelir.
      if (!inTree(node) && node.parent) below(node.parent, fits, out);
      for (let up = inTree(node) ? node : (node.parent as Node); up.parent; up = up.parent) {
        for (let i = up.index + 1; i < up.parent.children.length; i++) {
          const next = up.parent.children[i] as Node;
          add(next);
          below(next, fits, out);
        }
      }
      break;
    case 'preceding':
      for (let up = inTree(node) ? node : (node.parent as Node); up.parent; up = up.parent) {
        for (let i = up.index - 1; i >= 0; i--) {
          const before = up.parent.children[i] as Node;
          belowBackwards(before, fits, out);
          add(before);
        }
      }
      break;
  }
  return out;
}

const BACKWARDS = new Set<Axis>(['ancestor', 'ancestor-or-self', 'preceding', 'preceding-sibling']);

// Derleme

/** Koşul düğümün sırasına bakıyor olabilir mi? */
function positional(tree: Tree): boolean {
  switch (tree.op) {
    case 'string':
    case 'path':
      return false;
    case 'call':
      return !/^(?:not|true|false|boolean|contains|starts-with|lang|string|name|local-name|namespace-uri|concat|normalize-space|translate|substring|substring-before|substring-after|key|id|current)$/.test(tree.name) || tree.args.some(counts);
    case 'or':
    case 'and':
    case '=':
    case '!=':
    case '<':
    case '<=':
    case '>':
    case '>=':
      return counts(tree.left) || counts(tree.right);
    case '|':
      return false;
    default:
      return true;
  }
}

/** İçinde, aynı bağlamda çalışan `position()` ya da `last()` var mı? */
function counts(tree: Tree): boolean {
  switch (tree.op) {
    case 'number':
    case 'string':
    case 'variable':
      return false;
    case 'call':
      return tree.name === 'position' || tree.name === 'last' || tree.args.some(counts);
    case 'negate':
    case 'filter':
      return counts(tree.of);
    case 'path':
      return typeof tree.from === 'object' && counts(tree.from);
    default:
      return counts(tree.left) || counts(tree.right);
  }
}

type Filter = (nodes: Node[], context: Context) => Node[];

function filter(tree: Tree, library: Library): Filter {
  if (tree.op === 'number') {
    const at = tree.value;
    return (nodes) => (Number.isInteger(at) && at >= 1 && at <= nodes.length ? [nodes[at - 1] as Node] : []);
  }
  const work = compile(tree, library);
  return (nodes, context) => {
    const { current, scope } = context;
    const inner: Context = { node: context.node, position: 1, size: nodes.length, current, scope };
    return nodes.filter((node, at) => {
      inner.node = node;
      inner.position = at + 1;
      const value = work(inner);
      return typeof value === 'number' ? value === at + 1 : toBoolean(value);
    });
  };
}

/** `//x` her düğümün çocuklarına tek tek bakmak yerine torunlara bakar, sıra soran koşul yoksa ikisi aynıdır. */
function shorten(steps: Step[]): Step[] {
  const out: Step[] = [];
  for (const step of steps) {
    if (out.at(-1) === EVERYTHING && step.axis === 'child' && !step.predicates.some(positional)) out[out.length - 1] = { ...step, axis: 'descendant' };
    else out.push(step);
  }
  return out;
}

function walk(step: Step, library: Library): (nodes: Node[], context: Context) => Node[] {
  const { axis } = step;
  const fits = check(axis, step.test);
  const filters = step.predicates.map((tree) => filter(tree, library));
  const backwards = BACKWARDS.has(axis);
  const one = (node: Node, context: Context) => {
    let found = along(axis, node, fits);
    for (const keep of filters) found = keep(found, context);
    return backwards ? found.reverse() : found;
  };
  return (nodes, context) => {
    if (nodes.length === 1) return one(nodes[0] as Node, context);
    const out: Node[] = [];
    for (const node of nodes) for (const found of one(node, context)) out.push(found);
    return arrange(out);
  };
}

function equal(left: Value, right: Value): boolean {
  if (typeof left === 'object' && typeof right === 'object') {
    const [few, many] = left.length < right.length ? [left, right] : [right, left];
    const texts = new Set(few.map((node) => node.text));
    return many.some((node) => texts.has(node.text));
  }
  if (typeof right === 'object') return equal(right, left);
  if (typeof left === 'object') {
    if (typeof right === 'boolean') return left.length > 0 === right;
    if (typeof right === 'number') return left.some((node) => parsed(node.text) === right);
    return left.some((node) => node.text === right);
  }
  if (typeof left === 'boolean' || typeof right === 'boolean') return toBoolean(left) === toBoolean(right);
  if (typeof left === 'number' || typeof right === 'number') return toNumber(left) === toNumber(right);
  return left === right;
}

function different(left: Value, right: Value): boolean {
  if (typeof left === 'object' && typeof right === 'object') return left.some((a) => right.some((b) => a.text !== b.text));
  if (typeof right === 'object') return different(right, left);
  if (typeof left === 'object' && typeof right !== 'boolean') {
    if (typeof right === 'number') return left.some((node) => parsed(node.text) !== right);
    return left.some((node) => node.text !== right);
  }
  return !equal(left, right);
}

const LESS: Record<string, (a: number, b: number) => boolean> = {
  '<': (a, b) => a < b,
  '<=': (a, b) => a <= b,
  '>': (a, b) => a > b,
  '>=': (a, b) => a >= b,
};

function ordered(left: Value, right: Value, test: (a: number, b: number) => boolean): boolean {
  // Mantıksal değerle karşılaştırılan küme önce mantıksala çevrilir.
  if (typeof left === 'object' && typeof right !== 'boolean') return left.some((node) => ordered(parsed(node.text), right, test));
  if (typeof right === 'object' && typeof left !== 'boolean') return right.some((node) => ordered(left, parsed(node.text), test));
  return test(typeof left === 'object' ? Number(left.length > 0) : toNumber(left), typeof right === 'object' ? Number(right.length > 0) : toNumber(right));
}

export function compile(tree: Tree, library: Library): Expression {
  switch (tree.op) {
    case 'number':
    case 'string': {
      const { value } = tree;
      return () => value;
    }
    case 'variable': {
      const { name } = tree;
      return (context) => context.scope.find(name) ?? raise(t`$${name} tanımlı değil`);
    }
    case 'call': {
      const { name } = tree;
      const args = tree.args.map((arg) => compile(arg, library));
      const work = library.get(name);
      // Bilinmeyen işlev ancak çağrılırsa hatadır, şablonlar bunu `function-available` ile dener.
      if (!work) return () => raise(t`${name}() işlevi yok`);
      return (context) => work(context, args.map((arg) => arg(context)));
    }
    case 'negate': {
      const of = compile(tree.of, library);
      return (context) => -toNumber(of(context));
    }
    case 'filter': {
      const of = compile(tree.of, library);
      const filters = tree.predicates.map((predicate) => filter(predicate, library));
      return (context) => filters.reduce((nodes, keep) => keep(nodes, context), toNodes(of(context)));
    }
    case 'path': {
      const { from } = tree;
      const steps = shorten(tree.steps).map((step) => walk(step, library));
      const start: (context: Context) => Node[] =
        from === 'here' ? (context) => [context.node] : from === 'root' ? (context) => [context.node.root()] : ((of) => (context: Context) => toNodes(of(context)))(compile(from, library));
      return (context) => {
        let nodes = start(context);
        for (const step of steps) nodes = step(nodes, context);
        return nodes;
      };
    }
  }
  const left = compile(tree.left, library);
  const right = compile(tree.right, library);
  switch (tree.op) {
    case 'or':
      return (context) => toBoolean(left(context)) || toBoolean(right(context));
    case 'and':
      return (context) => toBoolean(left(context)) && toBoolean(right(context));
    case '=':
      return (context) => equal(left(context), right(context));
    case '!=':
      return (context) => different(left(context), right(context));
    case '+':
      return (context) => toNumber(left(context)) + toNumber(right(context));
    case '-':
      return (context) => toNumber(left(context)) - toNumber(right(context));
    case '*':
      return (context) => toNumber(left(context)) * toNumber(right(context));
    case 'div':
      return (context) => toNumber(left(context)) / toNumber(right(context));
    case 'mod':
      return (context) => toNumber(left(context)) % toNumber(right(context));
    case '|':
      return (context) => arrange([...toNodes(left(context), '`|` solu'), ...toNodes(right(context), t`\`|\` sağı`)]);
    default: {
      const test = LESS[tree.op] as (a: number, b: number) => boolean;
      return (context) => ordered(left(context), right(context), test);
    }
  }
}

// Kalıplar

export interface Pattern {
  matches(node: Node, context: Context): boolean;
  priority: number;
  /** Eşleşebileceği tek öğe adı, şablonlar bununla dizinlenir. */
  name: string | undefined;
}

type Match = (node: Node, context: Context) => boolean;

/** `a/b[1]//c` kalıbı sağdan sola, düğümden köke doğru denenir. */
export function patterns(tree: Tree, library: Library): Pattern[] {
  if (tree.op === '|') return [...patterns(tree.left, library), ...patterns(tree.right, library)];
  const path = tree.op === 'call' ? { from: tree, steps: [] } : tree.op === 'path' ? tree : raise(t`geçersiz kalıp`);
  const { from, steps } = path;
  let match: Match;
  if (from === 'here') match = () => true;
  else if (from === 'root') match = (node) => node.kind === 'root';
  else {
    if (from.op !== 'call' || !/^(?:id|key)$/.test(from.name)) raise(t`kalıp yalnızca id() ya da key() ile başlayabilir`);
    const set = compile(from, library);
    match = (node, context) => toNodes(set({ ...context, node, current: node })).includes(node);
  }
  let free = from === 'here';
  for (const step of steps) {
    const before = match;
    if (step === EVERYTHING) {
      free = true;
      match = (node, context) => {
        for (let up: Node | undefined = node; up; up = up.parent) if (before(up, context)) return true;
        return false;
      };
      continue;
    }
    if (step.axis !== 'child' && step.axis !== 'attribute') raise(t`kalıpta ${step.axis} ekseni olamaz`);
    const own = single(step, library);
    const any = free && before === match && step === steps[0];
    match = any ? own : (node, context) => own(node, context) && node.parent !== undefined && before(node.parent, context);
    free = false;
  }
  const last = steps.at(-1);
  const alone = steps.length === 1 && from === 'here' && last && !last.predicates.length;
  const name = last && last.axis === 'child' && 'uri' in last.test && last.test.local !== undefined ? expanded(last.test.uri, last.test.local) : undefined;
  let priority = 0.5;
  if (alone && 'uri' in last.test) priority = last.test.local === undefined ? -0.25 : 0;
  else if (alone) priority = 'target' in last.test ? 0 : -0.5;
  return [{ matches: match, priority, name }];
}

function single(step: Step, library: Library): Match {
  const fits = check(step.axis, step.test);
  const side = (node: Node) => (step.axis === 'attribute' ? node.kind === 'attribute' : node.kind !== 'attribute' && node.kind !== 'namespace' && node.kind !== 'root');
  if (!step.predicates.length) return (node) => fits(node) && side(node);
  const filters = step.predicates.map((tree) => filter(tree, library));
  const plain = !step.predicates.some(positional);
  return (node, context) => {
    if (!fits(node) || !side(node)) return false;
    let nodes = [node];
    if (!plain && node.parent) nodes = (step.axis === 'attribute' ? node.parent.attributes : node.parent.children).filter(fits);
    for (const keep of filters) nodes = keep(nodes, context);
    return nodes.includes(node);
  };
}

// Çekirdek işlevler

const points = (text: string) => (/[\ud800-\udfff]/.test(text) ? [...text] : undefined);
const round = (value: number) => (Number.isFinite(value) ? Math.floor(value + 0.5) : value);

function arity(name: string, low: number, high: number, work: (context: Context, args: Value[]) => Value): [string, (context: Context, args: Value[]) => Value] {
  return [name, (context, args) => (args.length < low || args.length > high ? raise(t`${name}() ${args.length} değişken alamaz`) : work(context, args))];
}

const text = (args: Value[], at: number) => toText(args[at] as Value);
/** Değişken verilmezse bağlam düğümü. */
const subject = ({ node }: Context, args: Value[], name: string) => (args.length ? toNodes(args[0] as Value, t`${name}() değişkeni`)[0] : node);

export const core: Library = new Map([
  arity('last', 0, 0, ({ size }) => size),
  arity('position', 0, 0, ({ position }) => position),
  arity('count', 1, 1, (_, [nodes]) => toNodes(nodes as Value, t`count() değişkeni`).length),
  arity('id', 1, 1, () => []),
  arity('local-name', 0, 1, (context, args) => subject(context, args, 'local-name')?.local ?? ''),
  arity('namespace-uri', 0, 1, (context, args) => subject(context, args, 'namespace-uri')?.uri ?? ''),
  arity('name', 0, 1, (context, args) => subject(context, args, 'name')?.name ?? ''),
  arity('string', 0, 1, ({ node }, args) => (args.length ? text(args, 0) : node.text)),
  arity('concat', 2, Number.POSITIVE_INFINITY, (_, args) => args.map(toText).join('')),
  arity('starts-with', 2, 2, (_, args) => text(args, 0).startsWith(text(args, 1))),
  arity('contains', 2, 2, (_, args) => text(args, 0).includes(text(args, 1))),
  arity('substring-before', 2, 2, (_, args) => {
    const at = text(args, 0).indexOf(text(args, 1));
    return at < 0 ? '' : text(args, 0).slice(0, at);
  }),
  arity('substring-after', 2, 2, (_, args) => {
    const at = text(args, 0).indexOf(text(args, 1));
    return at < 0 ? '' : text(args, 0).slice(at + text(args, 1).length);
  }),
  arity('substring', 2, 3, (_, args) => {
    const whole = text(args, 0);
    const from = round(toNumber(args[1] as Value));
    const to = args.length > 2 ? from + round(toNumber(args[2] as Value)) : Number.POSITIVE_INFINITY;
    if (Number.isNaN(from) || Number.isNaN(to)) return '';
    const [begin, end] = [Math.max(from - 1, 0), Math.max(to - 1, 0)];
    return points(whole)?.slice(begin, end).join('') ?? whole.slice(begin, end);
  }),
  arity('string-length', 0, 1, ({ node }, args) => {
    const whole = args.length ? text(args, 0) : node.text;
    return points(whole)?.length ?? whole.length;
  }),
  arity('normalize-space', 0, 1, ({ node }, args) =>
    (args.length ? text(args, 0) : node.text).replace(/[ \t\r\n]+/g, ' ').replace(/^ | $/g, ''),
  ),
  arity('translate', 3, 3, (_, args) => {
    const to = [...text(args, 2)];
    const map = new Map<string, string>();
    [...text(args, 1)].forEach((letter, at) => {
      if (!map.has(letter)) map.set(letter, to[at] ?? '');
    });
    return [...text(args, 0)].map((letter) => map.get(letter) ?? letter).join('');
  }),
  arity('boolean', 1, 1, (_, [value]) => toBoolean(value as Value)),
  arity('not', 1, 1, (_, [value]) => !toBoolean(value as Value)),
  arity('true', 0, 0, () => true),
  arity('false', 0, 0, () => false),
  arity('lang', 1, 1, ({ node }, args) => {
    const wanted = text(args, 0).toLowerCase();
    for (let up: Node | undefined = node; up; up = up.parent) {
      const found = up.attributes.find(({ name }) => name === 'xml:lang')?.value.toLowerCase();
      if (found !== undefined) return found === wanted || found.startsWith(`${wanted}-`);
    }
    return false;
  }),
  arity('number', 0, 1, ({ node }, args) => (args.length ? toNumber(args[0] as Value) : parsed(node.text))),
  arity('sum', 1, 1, (_, [nodes]) => toNodes(nodes as Value, t`sum() değişkeni`).reduce((sum, node) => sum + parsed(node.text), 0)),
  arity('floor', 1, 1, (_, [value]) => Math.floor(toNumber(value as Value))),
  arity('ceiling', 1, 1, (_, [value]) => Math.ceil(toNumber(value as Value))),
  arity('round', 1, 1, (_, [value]) => round(toNumber(value as Value))),
]);

/** Tek başına XPath, şablon dışında. */
export function select(source: string, node: Node, namespaces: Record<string, string> = {}): Value {
  const tree = read(source, (prefix) => namespaces[prefix]);
  return compile(tree, core)({ node, position: 1, size: 1, current: node, scope: { find: () => undefined } });
}
