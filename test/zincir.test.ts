import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { type Judgement, Trust, authorities, authority } from '../src/guven.ts';
import { verdict } from '../src/belge.ts';
import { certificate, signedBy } from '../src/sertifika.ts';

const data = JSON.parse(readFileSync(new URL('sertifikalar.json', import.meta.url), 'utf8')) as Record<string, string>;
const bytes = (name: string) => Uint8Array.from(Buffer.from(data[name]!, 'base64'));
const time = new Date(data.time!);

function judge(name: string, { list = 'list', others = [] as string[], at = time, timeless = false } = {}): Promise<Judgement> {
  const trust = new Trust({ extra: [authority('ornek.crl', true, data.root!)], list: async () => (list ? bytes(list) : undefined) });
  return trust.judge(certificate(bytes(name)), others.map((other) => certificate(bytes(other))), timeless ? undefined : at);
}
const said = ({ problems, notes }: Judgement) => [...problems, ...notes].join('; ');

test('bilinen sağlayıcının sertifikası', async () => {
  const found = await judge('good');
  assert.deepEqual([found.trusted, found.problems], [true, []]);
  assert.match(said(found), /Örnek Sertifika Sağlayıcısı vermiş, güvenilir; sertifika iptal edilmemiş/);
});

test('kendi kendini imzalamış, sahte, tanınmayan', async () => {
  const own = await judge('own');
  assert.deepEqual([own.trusted, own.problems], [false, []]);
  assert.match(said(own), /kendi kendini imzalamış/);
  const forged = await judge('forged');
  assert.equal(forged.trusted, false);
  assert.match(forged.problems.join(), /sertifika sahte, Örnek Sertifika Sağlayıcısı adını taşıyor/);
  const stranger = await new Trust().judge(certificate(bytes('good')), [], time);
  assert.deepEqual([stranger.trusted, stranger.problems], [false, []]);
  assert.match(said(stranger), /tanınmıyor/);
});

test('belgenin getirdiği ara sağlayıcı', async () => {
  assert.equal((await judge('below')).trusted, false);
  assert.equal((await judge('below', { others: ['middle'] })).trusted, true);
  // Mührü olan herkes başkası adına sertifika üretebilirdi.
  const posing = await judge('posing', { others: ['good'] });
  assert.equal(posing.trusted, false);
  assert.match(posing.problems.join(), /sertifika vermeye yetkili değil/);
});

test('iptal', async () => {
  assert.match((await judge('gone')).problems.join(), /imzadan önce .* iptal edilmiş, anahtarı çalınmış/);
  const later = await judge('good', { list: 'later' });
  assert.deepEqual(later.problems, []);
  assert.match(said(later), /imzadan sonra .* iptal edilmiş/);
  assert.match((await judge('good', { list: 'later', timeless: true })).problems.join(), /iptal edilmiş/);
});

test('liste yoksa, eskiyse, sahteyse iptal edilmemiş denmez', async () => {
  for (const list of ['', 'fakeList', 'root']) assert.match(said(await judge('good', { list })), /ulaşılamadı/);
  assert.match(said(await judge('good', { list: 'stale' })), /daha yeni liste alınamadı/);
  const half = new Trust({ extra: [authority('ornek.crl', true, data.root!)], list: async () => bytes('list').slice(0, bytes('list').length >> 1) });
  const found = said(await half.judge(certificate(bytes('good')), [], time));
  assert.match(found, /ulaşılamadı/);
  assert.doesNotMatch(found, /iptal edilmemiş/);
  assert.match(said(await judge('old', { at: new Date(time.getTime() - 5 * 86_400_000) })), /süresi .* dolmuş/);
});

test('gömülü alt köklerin hepsi gömülü bir köke bağlanıyor', async () => {
  const all = authorities();
  assert.ok(all.length > 55);
  for (const { certificate: one, root } of all) {
    if (root) continue;
    const signers = await Promise.all(all.filter(({ certificate }) => certificate !== one).map(({ certificate }) => signedBy(one.signed, certificate).catch(() => false)));
    assert.ok(signers.includes(true), one.subject.name);
  }
});

test('anahtarı çalınmışsa imzalayanın yazdığı erken zamana güvenilmez', async () => {
  const found = await judge('gone', { at: new Date(time.getTime() - 15 * 86_400_000) });
  assert.deepEqual(found.problems, []);
  assert.match(found.doubts.join(), /anahtarı çalınmış, imzanın bundan önce atıldığı kanıtlanamaz/);
  assert.equal(verdict({ signatures: [{ valid: true, ...found }] }), 'belirsiz');
});

test('imza zamanı yoksa süresi dolmuş sertifika geçerli sayılmaz', async () => {
  const found = await judge('old', { timeless: true });
  assert.match(found.doubts.join(), /imza zamanı yok ve sertifikanın süresi .* dolmuş/);
  assert.equal(verdict({ signatures: [{ valid: true, ...found }] }), 'belirsiz');
  assert.deepEqual((await judge('good', { timeless: true })).doubts, []);
});

test('sunucu sertifikasıyla belge imzalanmaz', async () => {
  const trust = new Trust({ extra: [authority('amac.crl', true, data.purposeRoot!)] });
  const server = await trust.judge(certificate(bytes('server')));
  assert.match(server.problems.join(), /sunucu için verilmiş/);
  const mail = await trust.judge(certificate(bytes('mail')));
  assert.deepEqual([mail.trusted, mail.problems], [true, []]);
});

test('ara sağlayıcının listesi alınamazsa yazılır', async () => {
  const trust = new Trust({ extra: [authority('ornek.crl', true, data.root!), authority('ara.crl', false, data.middle!)], list: async () => undefined });
  const found = await trust.judge(certificate(bytes('below')), [], time);
  assert.equal(found.trusted, true);
  assert.match(found.notes.join(), /Ara Sağlayıcı için iptal listesine ulaşılamadı/);
});
