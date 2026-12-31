import { Node } from './dugum.ts';

/** Sonuç ağacını kurar. */
export class Builder {
  readonly root = new Node('root');
  #node = this.root;

  get empty(): boolean {
    return this.root.children.length === 0;
  }

  open(name: string, uri: string): Node {
    const node = new Node('element', name, uri);
    this.#node.append(node);
    this.#node = node;
    this.declare(node.prefix, uri);
    return node;
  }

  close() {
    this.#node = this.#node.parent as Node;
  }

  /** Ön ek burada zaten bu ad alanını göstermiyorsa bildirir. */
  declare(prefix: string, uri: string) {
    if (prefix === 'xml' || this.#node.kind !== 'element' || (this.#node.resolve(prefix) ?? '') === uri) return;
    if (!prefix && !this.#node.uri && uri) return;
    this.#node.declared ??= new Map();
    this.#node.declared.set(prefix, uri);
  }

  /** Öğenin içi başladıktan sonra gelen öznitelik atlanır, XSLT 1.0 buna izin verir. */
  attribute(name: string, uri: string, value: string) {
    const node = this.#node;
    if (node.kind !== 'element' || node.children.length) return;
    let full = name;
    if (uri) {
      let prefix = name.includes(':') ? name.slice(0, name.indexOf(':')) : '';
      const local = name.slice(name.indexOf(':') + 1);
      if (!prefix || (prefix !== 'xml' && (node.declared?.get(prefix) ?? uri) !== uri)) {
        prefix = [...node.scope()].find(([known, target]) => known && target === uri)?.[0] ?? '';
        for (let at = 0; !prefix; at++) if (!node.resolve(`ns${at}`)) prefix = `ns${at}`;
      }
      this.declare(prefix, uri);
      full = `${prefix}:${local}`;
    }
    const made = new Node('attribute', full, uri, value);
    made.parent = node;
    const at = node.attributes.findIndex((other) => other.local === made.local && other.uri === uri);
    if (at < 0) node.attributes.push(made);
    else node.attributes[at] = made;
  }

  text(value: string, raw = false) {
    if (!value) return;
    const last = this.#node.children.at(-1);
    if (last?.kind === 'text' && last.raw === raw) last.value += value;
    else this.#node.append(new Node('text', '', '', value)).raw = raw;
  }

  comment(value: string) {
    this.#node.append(new Node('comment', '', '', value.replace(/--/g, '- -').replace(/-$/, '- ').replace(/--/g, '- -')));
  }

  instruction(name: string, value: string) {
    this.#node.append(new Node('instruction', name, '', value.replaceAll('?>', '? >')));
  }

  /** Düğümü altındakilerle kopyalar. */
  copy(node: Node, top = true) {
    switch (node.kind) {
      case 'root':
        for (const child of node.children) this.copy(child);
        break;
      case 'text':
        this.text(node.value, node.raw);
        break;
      case 'comment':
        this.#node.append(new Node('comment', '', '', node.value));
        break;
      case 'instruction':
        this.#node.append(new Node('instruction', node.name, '', node.value));
        break;
      case 'attribute':
        this.attribute(node.name, node.uri, node.value);
        break;
      case 'namespace':
        this.declare(node.name, node.value);
        break;
      case 'element':
        this.open(node.name, node.uri);
        for (const [prefix, uri] of top ? node.scope() : (node.declared ?? [])) this.declare(prefix, uri);
        for (const { name, uri, value } of node.attributes) this.attribute(name, uri, value);
        for (const child of node.children) this.copy(child, false);
        this.close();
    }
  }
}
