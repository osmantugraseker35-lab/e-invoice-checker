import { t } from './dil.ts';
/** Açılınca kabul edilecek en büyük dosya. Birkaç kilobaytlık bir zip gigabaytlar tutabilir. */
const LIMIT = 64 * 1024 * 1024;
const WHOLE = 32 * LIMIT;

export class ZipError extends Error {
  override name = 'ZipError';
}

export interface Entry {
  name: string;
  /** Dosya açılamadıysa içeriği yerine nedeni. Ötekiler yine açılır. */
  bytes: Uint8Array<ArrayBuffer> | ZipError;
}

export const isZip = (bytes: Uint8Array): boolean => bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5);

async function inflate(packed: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > LIMIT) {
      await reader.cancel();
      throw new ZipError(t`açılınca çok büyük`);
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Arşivde adın kodlamasını söyleyen bayrağa her program uymaz, okunuyorsa UTF-8'dir. */
function title(raw: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    return new TextDecoder('windows-1254').decode(raw);
  }
}

/** Adı `wanted`'a uyan dosyalar, sırası geldikçe açılır. */
export async function* unzip(bytes: Uint8Array<ArrayBuffer>, wanted: (name: string) => boolean): AsyncGenerator<Entry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new ZipError(t`arşivin sonu yok, dosya yarım kalmış olabilir`);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new ZipError(t`ZIP64 arşivler desteklenmiyor`);
  let left = WHOLE;
  for (let index = 0; index < count; index++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new ZipError(t`arşivin dizini bozuk`);
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const packed = view.getUint32(at + 20, true);
    const nameSize = view.getUint16(at + 28, true);
    const start = view.getUint32(at + 42, true);
    const raw = bytes.subarray(at + 46, at + 46 + nameSize);
    const name = title(raw);
    at += 46 + nameSize + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (name.endsWith('/') || !wanted(name)) continue;
    let whole: Entry['bytes'];
    try {
      if (flags & 1) throw new ZipError(t`parolalı`);
      if (method !== 0 && method !== 8) throw new ZipError(t`bilinmeyen bir yöntemle sıkıştırılmış`);
      if (start + 30 > bytes.length) throw new ZipError(t`arşivdeki yeri yanlış`);
      const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
      if (from + packed > bytes.length) throw new ZipError(t`yarım kalmış`);
      const data = bytes.slice(from, from + packed);
      whole = method ? await inflate(data) : data;
    } catch (error) {
      yield { name, bytes: error instanceof ZipError ? error : new ZipError(t`arşivde bozulmuş`) };
      continue;
    }
    left -= whole.length;
    if (left < 0) throw new ZipError(t`arşiv açılınca çok büyük`);
    yield { name, bytes: whole };
  }
}
