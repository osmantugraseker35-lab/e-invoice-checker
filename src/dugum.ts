export type Kind = 'root' | 'element' | 'attribute' | 'text' | 'comment' | 'instruction' | 'namespace';

export const XML = 'http://www.w3.org/XML/1998/namespace';
const NONE: readonly never[] = [];

let trees = 0;

/** Ağacın bütün düğümleri tek türdendir: öznitelikler ve ad alanları da düğümdür, XPath onları böyle görür. */
export class Node {
  readonly kind: Kind;
  parent: Node | undefined;
  /** Yazıldığı hâliyle ad (`cbc:ID`). */
  name: string;
  local: string;
  uri: string;
  /** Metin, öznitelik değeri, yorum. */
  value: string;
  children: Node[];
  attributes: Node[];
  /** Bu öğede bildirilen ad alanları. */
  declared: Map<string, string> | undefined;
  /** Belgedeki sırası, belgeler arasında `tree` öne geçer. */
  order = 0;
  tree = 0;
  /** Kardeşleri arasındaki yeri. */
  index = 0;
  /** `disable-output-escaping` ile yazılmış metin. */
  raw = false;

  constructor(kind: Kind, name = '', uri = '', value = '') {
    this.kind = kind;
    this.name = name;
    this.uri = uri;
    this.local = name.slice(name.indexOf(':') + 1);
    this.value = value;
    const inner = kind === 'root' || kind === 'element';
    this.children = inner ? [] : (NONE as unknown as Node[]);
    this.attributes = kind === 'element' ? [] : (NONE as unknown as Node[]);
  }

  get prefix(): string {
    const at = this.name.indexOf(':');
    return at < 0 ? '' : this.name.slice(0, at);
  }

  /** XPath'in string() değeri. */
  get text(): string {
    if (this.kind !== 'root' && this.kind !== 'element') return this.value;
    const only = this.children[0];
    if (this.children.length === 1 && only?.kind === 'text') return only.value;
    let out = '';
    const visit = (node: Node) => {
      for (const child of node.children) {
        if (child.kind === 'text') out += child.value;
        else if (child.kind === 'element') visit(child);
      }
    };
    visit(this);
    return out;
  }

  attribute(local: string, uri = ''): string | undefined {
    return this.attributes.find((node) => node.local === local && node.uri === uri)?.value;
  }

  append(child: Node): Node {
    child.parent = this;
    child.index = this.children.length;
    this.children.push(child);
    return child;
  }

  root(): Node {
    let node: Node = this;
    while (node.parent) node = node.parent;
    return node;
  }

  /** Ön ekin bu düğümde gösterdiği ad alanı. */
  resolve(prefix: string): string | undefined {
    if (prefix === 'xml') return XML;
    for (let node: Node | undefined = this; node; node = node.parent) {
      const uri = node.declared?.get(prefix);
      if (uri !== undefined) return uri || undefined;
    }
    return undefined;
  }

  /** Geçerli bütün ad alanları, içte bildirilen dıştakini örter. */
  scope(): Map<string, string> {
    const out = new Map<string, string>();
    for (let node: Node | undefined = this; node; node = node.parent) {
      for (const [prefix, uri] of node.declared ?? []) if (!out.has(prefix)) out.set(prefix, uri);
    }
    for (const [prefix, uri] of out) if (!uri) out.delete(prefix);
    out.set('xml', XML);
    return out;
  }
}

/** Belge sırasını numaralar. Ağaç değiştikten sonra yeniden çağrılmalıdır. */
export function number(root: Node): Node {
  const tree = ++trees;
  let order = 0;
  const visit = (node: Node) => {
    node.tree = tree;
    node.order = order++;
    for (const attribute of node.attributes) {
      attribute.tree = tree;
      attribute.order = order++;
    }
    for (const child of node.children) visit(child);
  };
  visit(root);
  return root;
}

export const compare = (a: Node, b: Node): number => a.tree - b.tree || a.order - b.order;
