import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const path = (name: string) => fileURLToPath(new URL(`../${name}`, import.meta.url));
const run = (...args: string[]) => spawnSync(process.execPath, [path('src/komut.ts'), '--offline', ...args], { encoding: 'utf8' });
const sample = path('ornek/hatali.xml');

test('komut satırı varsayılan İngilizce yazar', () => {
  const { status, stdout } = run(sample);
  assert.equal(status, 1);
  assert.match(stdout, /\n  signature  unsigned\n/);
  assert.match(stdout, /\n  error   Buyer: /);
  assert.match(stdout, /\n  warning VAT 18%: /);
  assert.match(stdout, /VAT rate list dated .*\ndocuments: 1, with problems: 1\n$/);
  assert.match(run('--help').stdout, /^suret <file or folder>\.\.\./);
  assert.match(run('yok.xml').stderr, /^suret: /);
});

test('--lang tr Türkçe yazar, eski seçenek adları çalışır', () => {
  const { status, stdout } = run(sample, '--lang', 'tr');
  assert.equal(status, 1);
  assert.match(stdout, /\n  imza   imzasız\n/);
  assert.match(stdout, /\n  hata   Alıcı: /);
  assert.match(stdout, /\n1 belge, 1 sorunlu\n$/);
  assert.match(run('--yardim', '--lang=tr').stdout, /^suret <dosya ya da klasör>\.\.\./);
  const old = spawnSync(process.execPath, [path('src/komut.ts'), '--cevrimdisi', sample], { encoding: 'utf8' });
  assert.equal(old.status, 1);
  assert.equal(run(sample, '--lang', 'de').status, 2);
});

test('--json anahtarları ve düzey adları dile göre değişmez', () => {
  const [en, tr] = ['en', 'tr'].map((lang) => JSON.parse(run('--json', '--lang', lang, sample).stdout).documents[0]);
  assert.deepEqual(Object.keys(en), Object.keys(tr));
  assert.equal(en.signature, 'imzasız');
  assert.deepEqual(en.findings.map(({ level }: { level: string }) => level), tr.findings.map(({ level }: { level: string }) => level));
});
