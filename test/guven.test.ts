import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check as verify } from '../web/guven.ts';

// Node altında Emscripten başarısız verify komutunda process.exitCode değiştirir.
async function check(data: Parameters<typeof verify>[0]) {
  const previous = process.exitCode;
  try { return await verify(data); }
  finally { process.exitCode = previous; }
}
const read = (name: string) => readFileSync(new URL('pki/' + name,import.meta.url));
const base = { leaf: read('leaf.der'), chain: [], roots: [read('root.pem')], lists: [read('valid.crl')] };
test('seçilen kök ve imzalı SİL', async () => {
  assert.equal((await check(base)).revocation, 'clear');
  assert.equal((await check({...base,lists:[read('revoked.crl')]})).revocation, 'revoked');
});
test('eksik, bozuk ve eski liste olumlu sonuç vermez', async () => {
  const broken = Buffer.from(read('valid.crl'));
  broken[broken.length-1] = broken[broken.length-1]! ^ 1;
  for (const lists of [[],[read('expired.crl')],[broken]]) {
    const result = await check({...base,lists});
    assert.equal(result.trusted,true);
    assert.equal(result.revocation,'unknown');
  }
});
test('belgenin içindeki köke kendiliğinden güvenilmez', async () => {
  const result = await check({...base,chain:base.roots,roots:[]});
  assert.equal(result.trusted,false);
  assert.equal(result.revocation,'unknown');
});

test('başka bir kök veya hatalı sertifika zinciri doğrulanamaz', async () => {
  const wrong = Buffer.from(base.leaf);
  wrong[wrong.length-1] = wrong[wrong.length-1]! ^ 1;
  for (const data of [{...base,leaf:wrong},{...base,roots:[Buffer.from('geçersiz')]}]) {
    const result = await check(data);
    assert.equal(result.trusted,false);
    assert.equal(result.revocation,'unknown');
  }
});
