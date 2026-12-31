import type { Node } from './dugum.ts';
import { type Canonical, canonical } from './kanonik.ts';
import { Trust } from './guven.ts';
import { type Certificate, certificate, same } from './sertifika.ts';
import { compile, core, read, toBoolean } from './xpath.ts';

export const DS = 'http://www.w3.org/2000/09/xmldsig#';
const XADES = 'http://uri.etsi.org/01903/v1.3.2#';
const SIGNED = 'http://uri.etsi.org/01903#SignedProperties';
const EXCLUSIVE = 'http://www.w3.org/2001/10/xml-exc-c14n#';

const HASH: Record<string, string> = {
  [`${DS}sha1`]: 'SHA-1',
  'http://www.w3.org/2001/04/xmlenc#sha256': 'SHA-256',
  'http://www.w3.org/2001/04/xmldsig-more#sha384': 'SHA-384',
  'http://www.w3.org/2001/04/xmlenc#sha512': 'SHA-512',
};

const CANONICAL: Record<string, Canonical> = {
  'http://www.w3.org/TR/2001/REC-xml-c14n-20010315': {},
  'http://www.w3.org/TR/2001/REC-xml-c14n-20010315#WithComments': { comments: true },
  'http://www.w3.org/2006/12/xml-c14n11': { narrow: true },
  'http://www.w3.org/2006/12/xml-c14n11#WithComments': { narrow: true, comments: true },
  [EXCLUSIVE]: { exclusive: true },
  [`${EXCLUSIVE}WithComments`]: { exclusive: true, comments: true },
};

export interface Signature {
  node: Node;
  /** İmza değeri ve bütün özetler tutuyor, belgenin dışarıda kalan yeri yok. */
  valid: boolean;
  /** Sertifikayı bilinen bir sağlayıcı vermiş. */
  trusted: boolean;
  problems: string[];
  notes: string[];
  certificate: Certificate | undefined;
  intermediates?: Uint8Array<ArrayBuffer>[];
  time: Date | undefined;
  algorithm: string;
}

const child = (node: Node | undefined, local: string, uri = DS) => node?.children.find((child) => child.local === local && child.uri === uri);
const children = (node: Node | undefined, local: string, uri = DS) => node?.children.filter((child) => child.local === local && child.uri === uri) ?? [];

function* elements(node: Node): Generator<Node> {
  if (node.kind === 'element') yield node;
  for (const child of node.children) yield* elements(child);
}

function within(node: Node, top: Node): boolean {
  for (let at: Node | undefined = node; at; at = at.parent) if (at === top) return true;
  return false;
}

const base64 = (text: string) => Uint8Array.from(atob(text.replace(/\s+/g, '')), (letter) => letter.charCodeAt(0));
const bytes = (text: string) => new TextEncoder().encode(text);

async function digest(method: Node | undefined, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const algorithm = method?.attribute('Algorithm') ?? '';
  const name = HASH[algorithm];
  if (!name) throw new Error(`desteklenmeyen özet: ${algorithm || 'yok'}`);
  return new Uint8Array(await crypto.subtle.digest(name, data));
}

function form(method: Node | undefined): Canonical {
  const algorithm = method?.attribute('Algorithm') ?? '';
  const found = CANONICAL[algorithm];
  if (!found) throw new Error(`desteklenmeyen kanonik biçim: ${algorithm || 'yok'}`);
  const list = child(method, 'InclusiveNamespaces', EXCLUSIVE)?.attribute('PrefixList');
  return list ? { ...found, prefixes: new Set(list.split(/\s+/).filter(Boolean)) } : found;
}

interface Target {
  data: Uint8Array<ArrayBuffer>;
  /** Özeti alınan parça ve ondan süzülmeyen düğümler. */
  top: Node;
  visible: (node: Node) => boolean;
}

function target(reference: Node, signature: Node, root: Node): Target {
  const uri = reference.attribute('URI');
  const id = /^#(?:xpointer\(id\((['"])(.*)\1\)\)|([^(]*))$/.exec(uri ?? '');
  let top = root;
  if (id) {
    const wanted = id[2] ?? id[3] ?? '';
    const found = [...elements(root)].filter((node) => node.attributes.some(({ name, value }) => /^(?:xml:)?id$/i.test(name) && value === wanted));
    if (found.length > 1) throw new Error(`#${wanted} kimliği belgede ${found.length} kez geçiyor`);
    if (!found[0]) throw new Error(`#${wanted} belgede yok`);
    top = found[0];
  } else if (uri !== '' && uri !== '#xpointer(/)') throw new Error(`belge dışını gösteriyor: ${uri ?? 'adres yok'}`);

  const hidden = new Set<Node>();
  const filters: ((node: Node) => boolean)[] = [];
  const visible = (node: Node) => !hidden.has(node) && filters.every((filter) => filter(node));
  // Belgenin kendisini gösteren adreslerde yorumlar baştan dışarıdadır.
  const comments = /xpointer/.test(uri ?? '');
  let data: Uint8Array<ArrayBuffer> | undefined;
  for (const transform of children(child(reference, 'Transforms'), 'Transform')) {
    const algorithm = transform.attribute('Algorithm') ?? '';
    if (data) throw new Error(`kanonik biçimden sonra gelen dönüşüm: ${algorithm}`);
    if (algorithm === `${DS}enveloped-signature`) {
      hidden.add(signature);
      for (const node of elements(signature)) for (const inner of [node, ...node.attributes, ...node.children]) hidden.add(inner);
    } else if (algorithm === 'http://www.w3.org/TR/1999/REC-xpath-19991116') {
      const expression = child(transform, 'XPath');
      const test = compile(read(expression?.text ?? '', (prefix) => expression?.resolve(prefix)), core);
      filters.push((node) => toBoolean(test({ node, position: 1, size: 1, current: node, scope: { find: () => undefined } })));
    } else if (algorithm === `${DS}base64`) data = base64(top.text);
    else {
      const options = form(transform);
      data = bytes(canonical(top, { ...options, comments: comments && options.comments === true, visible }));
    }
  }
  return { data: data ?? bytes(canonical(top, { visible })), top, visible };
}

const METHOD = /^http:\/\/www\.w3\.org\/(?:2000\/09\/xmldsig#|2001\/04\/xmldsig-more#|2007\/05\/xmldsig-more#)(rsa|ecdsa|sha\d+-rsa-MGF1)(?:-(sha\d+))?$/;

async function signed(algorithm: string, holder: Certificate | Node, value: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>): Promise<boolean> {
  const [, kind = '', tail] = METHOD.exec(algorithm) ?? [];
  const pss = kind.endsWith('MGF1');
  const hash = (pss ? kind.split('-')[0] : tail)?.replace('sha', 'SHA-');
  if (!hash) throw new Error(`desteklenmeyen imza: ${algorithm || 'yok'}`);
  if (kind === 'ecdsa') {
    if (!('key' in holder) || !holder.curve) throw new Error('desteklenmeyen eğri');
    const key = await crypto.subtle.importKey('spki', holder.key, { name: 'ECDSA', namedCurve: holder.curve }, false, ['verify']);
    return crypto.subtle.verify({ name: 'ECDSA', hash }, key, value, data);
  }
  const name = pss ? 'RSA-PSS' : 'RSASSA-PKCS1-v1_5';
  const url = (local: string) => {
    const number = base64(('children' in holder && child(holder, local)?.text) || '');
    const from = number.findIndex(Boolean);
    return btoa(String.fromCharCode(...number.subarray(from))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  };
  const key =
    'key' in holder
      ? await crypto.subtle.importKey('spki', holder.key, { name, hash }, false, ['verify'])
      : await crypto.subtle.importKey('jwk', { kty: 'RSA', n: url('Modulus'), e: url('Exponent') }, { name, hash }, false, ['verify']);
  return crypto.subtle.verify(pss ? { name, saltLength: hash === 'SHA-1' ? 20 : Number(hash.slice(4)) / 8 } : name, key, value, data);
}

async function check(node: Node, root: Node, trust: Trust): Promise<Signature> {
  const problems: string[] = [];
  const notes: string[] = [];
  const info = child(node, 'SignedInfo');
  const algorithm = child(info, 'SignatureMethod')?.attribute('Algorithm') ?? '';
  const out: Signature = { node, valid: false, trusted: false, problems, notes, certificate: undefined, time: undefined, algorithm };
  /** Hatayı imzanın sorunu olarak yazar, kalan denetimler sürer. */
  const attempt = async (what: string, work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      problems.push(`${what}: ${(error as Error).message || 'denetlenemedi'}`);
    }
  };
  if (!info) {
    problems.push('SignedInfo yok');
    return out;
  }

  const references = children(info, 'Reference');
  if (!references.length) problems.push('imza hiçbir şeyi göstermiyor');
  const covered: Target[] = [];
  for (const reference of references) {
    const uri = reference.attribute('URI');
    await attempt(uri ? `${uri} parçası` : 'belge özeti', async () => {
      const found = target(reference, node, root);
      const wanted = base64(child(reference, 'DigestValue')?.text ?? '');
      const method = child(reference, 'DigestMethod');
      if (HASH[method?.attribute('Algorithm') ?? ''] === 'SHA-1') notes.push('SHA-1 özeti artık güvenli sayılmıyor');
      if (same(await digest(method, found.data), wanted)) covered.push(found);
      else problems.push(uri ? `${uri} parçası imzalandıktan sonra değişmiş` : 'belge imzalandıktan sonra değişmiş');
    });
  }

  await attempt('kapsam', async () => {
    const body = root.children.find(({ kind }) => kind === 'element');
    const whole = covered.filter(({ top }) => top === root || top === body);
    const inside = new Set(elements(node));
    if (!whole.length) {
      if (!problems.length) problems.push('imza belgenin bütününü kapsamıyor');
      return;
    }
    const out = [...elements(root)].filter((element) => !inside.has(element) && !whole.some(({ visible }) => [element, ...element.attributes, ...element.children.filter(({ kind }) => kind === 'text')].every(visible)));
    // Zaman damgası gibi imzasız eklere yer vardır, faturaya ait bir öğe orada görünümü yanıltmak için olabilir.
    const planted = [...inside].filter(({ uri }) => uri !== DS && !uri.startsWith('http://uri.etsi.org/01903/')).find((element) => !covered.some(({ top, visible }) => within(element, top) && visible(element)));
    if (planted) problems.push(`imzanın içine sonradan konmuş öğe var: <${planted.name}>`);
    if (out.length) problems.push(`imzanın dışında bırakılmış öğe var: <${out[0]?.name}>${out.length > 1 ? ` ve ${out.length - 1} öğe daha` : ''}`);
  });

  const holders: (Certificate | Node)[] = [];
  const keys = child(node, 'KeyInfo');
  for (const data of children(keys, 'X509Data')) {
    for (const text of children(data, 'X509Certificate')) {
      await attempt('sertifika', async () => {
        holders.push(certificate(base64(text.text)));
      });
    }
  }
  const bare = child(child(keys, 'KeyValue'), 'RSAKeyValue');
  if (!holders.length && bare) {
    holders.push(bare);
    notes.push('imzada sertifika yok, kimin imzaladığı bilinemez');
  }
  await attempt('imza değeri', async () => {
    const data = bytes(canonical(info, form(child(info, 'CanonicalizationMethod'))));
    const value = base64(child(node, 'SignatureValue')?.text ?? '');
    if (!holders.length) throw new Error('imzada anahtar yok');
    for (const holder of holders) {
      if (!(await signed(algorithm, holder, value, data))) continue;
      if ('key' in holder) out.certificate = holder;
      return;
    }
    out.certificate = holders.find((holder) => 'key' in holder);
    problems.push('imza değeri sertifikadaki anahtarla tutmuyor');
  });

  const properties = children(node, 'Object').flatMap((object) => [...elements(object)]).find(({ local, uri }) => local === 'SignedProperties' && uri === XADES);
  const about = child(properties, 'SignedSignatureProperties', XADES);
  const time = new Date(child(about, 'SigningTime', XADES)?.text.trim() ?? '');
  if (!Number.isNaN(time.getTime())) out.time = time;
  if (properties && !covered.some(({ top, visible }) => top === properties && visible(top))) {
    const reference = references.find((reference) => reference.attribute('Type') === SIGNED);
    if (!reference) problems.push('imza zamanı ve sertifika bilgisi imzaya dahil değil');
  }
  const holder = out.certificate;
  if (holder) out.intermediates = holders.flatMap(item => 'key' in item && item !== holder ? [item.bytes] : []);
  const claim = child(child(about, 'SigningCertificate', XADES) ?? child(about, 'SigningCertificateV2', XADES), 'Cert', XADES);
  if (holder && claim) {
    await attempt('sertifika özeti', async () => {
      const wanted = child(claim, 'CertDigest', XADES);
      if (!same(await digest(child(wanted, 'DigestMethod'), holder.bytes), base64(child(wanted, 'DigestValue')?.text ?? ''))) problems.push('imzada adı geçen sertifika belgeye konandan başka');
    });
  }
  if (holder) {
    if (out.time && (out.time < holder.from || out.time > holder.to)) problems.push('imza atıldığında sertifika geçerli değilmiş');
    await attempt('sertifikayı veren', async () => {
      const judged = await trust.judge(holder, holders.filter((other) => 'key' in other), out.time);
      out.trusted = judged.trusted;
      problems.push(...judged.problems);
      notes.push(...judged.notes);
    });
  }
  if (!out.time) notes.push('imza zamanı yazılmamış');
  out.valid = problems.length === 0;
  return out;
}

/** Belgedeki bütün imzalar. İptal listelerine bakılması için `trust` onları getirebilmeli. */
export async function signatures(root: Node, trust = new Trust()): Promise<Signature[]> {
  const found = [...elements(root)].filter(({ local, uri }) => local === 'Signature' && uri === DS);
  const out: Signature[] = [];
  for (const node of found) out.push(await check(node, root, trust));
  return out;
}
