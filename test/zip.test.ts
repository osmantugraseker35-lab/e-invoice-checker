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

const SOUND = new Uint8Array(readFileSync(new URL('../ornek/fatura.xml', import.meta.url)));

test('arşivdeki belgeler, iç arşiv, bozuk dosya', async () => {
  const inner = zip([['iç.xml', SOUND]]);
  const found = await open('ocak.zip', zip([['klasör/', text('')], ['ş/fatura.xml', SOUND], ['oku.txt', text('x')], ['iç.zip', inner], ['bozuk.xml', text('<a>')], ['__MACOSX/._fatura.xml', text('x')]]));
  assert.deepEqual(found.map((one) => [one.name, 'error' in one ? one.error : one.invoice.id]), [
    ['ocak.zip/ş/fatura.xml', 'ORN2026000000001'],
    ['ocak.zip/iç.zip/iç.xml', 'ORN2026000000001'],
    ['ocak.zip/bozuk.xml', '1. satır 4. sütun: <a> kapanmamış'],
  ]);
  const good = found.flatMap((one) => ('error' in one ? [] : [one]));
  assert.equal(repeats(good).get(good[0]!)?.text, 'aynı ETTN başka dosyada da var: ocak.zip/iç.zip/iç.xml');
});

test('açılınca devleşen arşiv yarıda kesilir', async () => {
  const bomb = zip([['a.xml', Buffer.alloc(300 * 1024 * 1024)]]);
  assert.ok(bomb.length < 400_000);
  await assert.rejects(unzip(bomb, () => true), /açılınca çok büyük/);
});

test('parolalı, yarım ve bozuk arşiv', async () => {
  await assert.rejects(unzip(zip([['a.xml', text('<a/>'), 1]]), () => true), /a\.xml parolalı/);
  const whole = zip([['a.xml', text('<a/>'.repeat(50))]]);
  await assert.rejects(unzip(whole.slice(0, -10), () => true), /arşivin sonu yok/);
  const broken = whole.slice();
  broken.fill(0xff, 36, 44);
  await assert.rejects(unzip(broken, () => true), /arşiv bozuk/);
});
