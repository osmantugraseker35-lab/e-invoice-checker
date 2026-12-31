/** Arşivden okunacak toplam boyut. Birkaç kilobaytlık bir zip açılınca gigabaytlar tutabilir. */
const LIMIT = 256 * 1024 * 1024;

export class ZipError extends Error {
  override name = 'ZipError';
}

export interface Entry {
  name: string;
  bytes: Uint8Array<ArrayBuffer>;
}

export const isZip = (bytes: Uint8Array): boolean => bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5);

async function inflate(packed: Uint8Array<ArrayBuffer>, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new ZipError('arşiv açılınca çok büyük');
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

/** Adı `wanted`'a uyan dosyalar. Klasör, bağlantı ve uymayanlar açılmadan geçilir. */
export async function unzip(bytes: Uint8Array<ArrayBuffer>, wanted: (name: string) => boolean): Promise<Entry[]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new ZipError('arşivin sonu yok, dosya yarım kalmış olabilir');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new ZipError('ZIP64 arşivler desteklenmiyor');
  const out: Entry[] = [];
  let left = LIMIT;
  try {
    for (let index = 0; index < count; index++) {
      if (view.getUint32(at, true) !== 0x02014b50) throw new ZipError('arşivin dizini bozuk');
      const flags = view.getUint16(at + 8, true);
      const method = view.getUint16(at + 10, true);
      const packed = view.getUint32(at + 20, true);
      const nameSize = view.getUint16(at + 28, true);
      const start = view.getUint32(at + 42, true);
      const raw = bytes.subarray(at + 46, at + 46 + nameSize);
      // 11. bit yoksa ad UTF-8 olmayabilir, Türkçe Windows'un eski arşivleyicileri 857 yazar.
      const name = new TextDecoder(flags & 0x800 ? 'utf-8' : 'windows-1254').decode(raw);
      at += 46 + nameSize + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
      if (name.endsWith('/') || !wanted(name)) continue;
      if (flags & 1) throw new ZipError(`${name} parolalı`);
      const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
      if (from + packed > bytes.length) throw new ZipError(`${name} yarım`);
      const data = bytes.slice(from, from + packed);
      if (method !== 0 && method !== 8) throw new ZipError(`${name} bilinmeyen bir yöntemle sıkıştırılmış`);
      const whole = method ? await inflate(data, left) : data;
      left -= whole.length;
      if (left < 0) throw new ZipError('arşiv açılınca çok büyük');
      out.push({ name, bytes: whole });
    }
  } catch (error) {
    if (error instanceof ZipError) throw error;
    throw new ZipError('arşiv bozuk');
  }
  return out;
}
