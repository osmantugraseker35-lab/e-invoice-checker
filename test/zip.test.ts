import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { open, repeats } from '../src/belge.ts';
import { unzip } from '../src/zip.ts';

const text = (value: string) => new TextEncoder().encode(value);

function zip(files: [name: string, data: Uint8Array, flags?: number][]): Uint8Array<ArrayBuffer> {
  const parts: Buffer[] = [];
  const index: Buffer[] = [];
  let at = 0;
  for (const [name, data, flags = 0x800] of files) {
    const packed = deflateRawSync(data);
    const label = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(label.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(flags, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(label.length, 28);
    entry.writeUInt32LE(at, 42);
    parts.push(local, label, packed);
    index.push(entry, label);
    at += 30 + label.length + packed.length;
  }
  const directory = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, directory, end]));
}

const all = (bytes: Uint8Array<ArrayBuffer>) => Array.fromAsync(unzip(bytes, () => true));
const SOUND = new Uint8Array(readFileSync(new URL('../ornek/fatura.xml', import.meta.url)));

test('arşivdeki belgeler, iç arşiv, bozuk dosya', async () => {
  const inner = zip([['iç.xml', SOUND]]);
  const found = await Array.fromAsync(open('ocak.zip', zip([['klasör/', text('')], ['ş/fatura.xml', SOUND], ['oku.txt', text('x')], ['iç.zip', inner], ['bozuk.xml', text('<a>')], ['__MACOSX/._fatura.xml', text('x')]])));
  assert.deepEqual(found.map((one) => [one.name, 'error' in one ? one.error : one.invoice.id]), [
    ['ocak.zip/ş/fatura.xml', 'ORN2026000000001'],
    ['ocak.zip/iç.zip/iç.xml', 'ORN2026000000001'],
    ['ocak.zip/bozuk.xml', '1. satır 4. sütun: <a> kapanmamış'],
  ]);
  const good = found.flatMap((one) => ('error' in one ? [] : [one]));
  assert.equal(repeats(good).get(good[0]!)?.text, 'aynı ETTN başka dosyada da var: ocak.zip/iç.zip/iç.xml');
});

test('açılınca devleşen, parolalı ve bozuk dosya ötekileri durdurmaz', async () => {
  const bomb = zip([['a.xml', Buffer.alloc(80 * 1024 * 1024)], ['b.xml', text('<b/>'), 1], ['c.xml', text('<c/>')]]);
  assert.ok(bomb.length < 100_000);
  const [big, locked, good] = await all(bomb);
  assert.match(String(big?.bytes), /açılınca çok büyük/);
  assert.match(String(locked?.bytes), /parolalı/);
  assert.deepEqual(good, { name: 'c.xml', bytes: text('<c/>') });

  const broken = zip([['a.xml', text('<a/>'.repeat(50))]]);
  broken.fill(0xff, 36, 44);
  assert.match(String((await all(broken))[0]?.bytes), /arşivde bozulmuş/);
});

test('yarım arşiv', async () => {
  await assert.rejects(all(zip([['a.xml', text('<a/>')]]).slice(0, -10)), /arşivin sonu yok/);
});
