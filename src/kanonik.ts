import { type Node, XML } from './dugum.ts';

export interface Canonical {
  exclusive?: boolean;
  comments?: boolean;
  /** Canonical XML 1.1: parçaya yalnızca xml:lang ve xml:space geçer. */
  narrow?: boolean;
  /** Dışlayan biçimde yine de taşınacak ön ekler (`InclusiveNamespaces`). */
  prefixes?: ReadonlySet<string>;
  /** Yalnızca `true` dönen düğümler yazılır. */
  visible?: (node: Node) => boolean;
}

const TEXT: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '\r': '&#xD;' };
const VALUE: Record<string, string> = { '&': '&amp;', '<': '&lt;', '"': '&quot;', '\t': '&#x9;', '\n': '&#xA;', '\r': '&#xD;' };

/** Kod noktası sırası. UTF-16 sırası, temel düzlemin dışındaki harflerde farklıdır. */
function order(a: string, b: string): number {
  const [x, y] = [[...a], [...b]];
  for (let at = 0; at < x.length && at < y.length; at++) {
    const difference = (x[at]?.codePointAt(0) ?? 0) - (y[at]?.codePointAt(0) ?? 0);
    if (difference) return difference;
  }
  return x.length - y.length;
}

/** Belgenin ya da bir parçasının Canonical XML 1.0 (dışlayan ya da olağan) biçimi. */
export function canonical(top: Node, options: Canonical = {}): string {
  const { exclusive = false, comments = false, narrow = false, prefixes, visible = () => true } = options;
  const out: string[] = [];

  const element = (node: Node, written: ReadonlyMap<string, string>) => {
    if (!visible(node)) {
      for (const child of node.children) visit(child, written);
      return;
    }
    const attributes = node.attributes.filter(visible);
    if (!exclusive && node.parent && (node === top || !visible(node.parent))) {
      // Parçanın dışında kalan üst öğelerin xml:lang gibi öznitelikleri içeri geçer.
      const own = new Set(node.attributes.filter(({ uri }) => uri === XML).map(({ local }) => local));
      for (let up: Node | undefined = node.parent; up; up = up.parent) {
        for (const attribute of up.attributes) {
          if (attribute.uri !== XML || own.has(attribute.local) || (narrow && !/^(?:lang|space)$/.test(attribute.local))) continue;
          own.add(attribute.local);
          attributes.push(attribute);
        }
      }
    }
    const spaces = node.scope();
    const used = new Set([node.prefix, ...attributes.map(({ prefix }) => prefix).filter(Boolean)]);
    const fresh: [string, string][] = [];
    for (const prefix of new Set(['', ...spaces.keys()])) {
      if (prefix === 'xml' || (exclusive && !used.has(prefix) && !prefixes?.has(prefix || '#default'))) continue;
      const uri = spaces.get(prefix) ?? '';
      if ((written.get(prefix) ?? '') !== uri) fresh.push([prefix, uri]);
    }
    fresh.sort(([a], [b]) => order(a, b));
    attributes.sort((a, b) => order(a.uri, b.uri) || order(a.local, b.local));
    out.push('<', node.name);
    for (const [prefix, uri] of fresh) out.push(prefix ? ` xmlns:${prefix}="` : ' xmlns="', uri.replace(/[&<"\t\n\r]/g, (letter) => VALUE[letter] as string), '"');
    for (const { name, value } of attributes) out.push(` ${name}="`, value.replace(/[&<"\t\n\r]/g, (letter) => VALUE[letter] as string), '"');
    out.push('>');
    const below = fresh.length ? new Map([...written, ...fresh]) : written;
    for (const child of node.children) visit(child, below);
    out.push('</', node.name, '>');
  };

  const visit = (node: Node, written: ReadonlyMap<string, string>) => {
    if (node.kind === 'root') for (const child of node.children) visit(child, written);
    else if (node.kind === 'element') element(node, written);
    else if (!visible(node)) return;
    else if (node.kind === 'text') out.push(node.value.replace(/[&<>\r]/g, (letter) => TEXT[letter] as string));
    else if (node.kind === 'instruction' || (node.kind === 'comment' && comments)) {
      const text = node.kind === 'comment' ? `<!--${node.value.replaceAll('\r', '&#xD;')}-->` : `<?${node.name}${node.value ? ` ${node.value.replaceAll('\r', '&#xD;')}` : ''}?>`;
      const { parent } = node;
      if (parent?.kind !== 'root') out.push(text);
      else {
        // Kökün dışındakiler satır sonuyla ayrılır.
        const main = parent.children.findIndex((child) => child.kind === 'element');
        out.push(...(node.index < main ? [text, '\n'] : ['\n', text]));
      }
    }
  };

  visit(top, new Map());
  return out.join('');
}
