import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { authorities, readList } from './src/guven.ts';

/** Sayfa Kamu SM'den doğrudan indiremez, depo tarayıcıya izin vermiyor. Listeler sayfanın yanına konur, imzalarına tarayıcı ayrıca bakar. */
const SOURCES = ['http://depo.kamusm.gov.tr/', 'https://osmantugraseker35-lab.github.io/suret/iptal/'];

async function newest(path: string, issuer: Parameters<typeof readList>[1]): Promise<void> {
  for (const source of SOURCES) {
    try {
      const answer = await fetch(source + path, { signal: AbortSignal.timeout(30_000) });
      if (!answer.ok) throw new Error(String(answer.status));
      const bytes = new Uint8Array(await answer.arrayBuffer());
      const { from } = await readList(bytes, issuer);
      const file = join('dist-sayfa/iptal', path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes);
      console.log(`${path}  ${from.toISOString()}  ${bytes.length}  ${new URL(source).host}`);
      return;
    } catch (error) {
      console.error(`::warning::${source}${path}: ${error instanceof Error ? error.message : error}`);
    }
  }
}

await Promise.all(authorities().filter(({ list }) => list).map(({ list, certificate }) => newest(list, certificate)));
