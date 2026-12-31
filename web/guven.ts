import openssl from 'openssl-wasm';
import type { Check, Result } from './guven-tip.ts';
import { t } from '../src/dil.ts';

function pem(data: Uint8Array, label: string): string {
  if (!data.length) throw new Error('empty');
  if (data[0] !== 0x30) {
    const text = new TextDecoder().decode(data).trim();
    const block = new RegExp('^('+ '-----BEGIN ' + label + '-----[A-Za-z0-9+/=\\s]+-----END ' + label + '-----\\s*)+$');
    if (!block.test(text)) throw new Error('format');
    return text + '\n';
  }
  let bytes = '';
  for (let i = 0; i < data.length; i += 16384) bytes += String.fromCharCode(...data.subarray(i,i+16384));
  return '-----BEGIN ' + label + '-----\n' + btoa(bytes).replace(/.{64}/g, '$&\n') + '\n-----END ' + label + '-----\n';
}

async function verify(data: Check, crl: boolean) {
  const lines: string[] = [];
  const log = (text: string) => lines.push(text);
  const lib = await openssl({ print: log, printErr: log });
  const write = (name: string, files: Uint8Array[], label = 'CERTIFICATE') =>
    lib.FS.writeFile(name, files.map(file => pem(file,label)).join(''));
  write('leaf.pem',[data.leaf]);
  write('roots.pem',data.roots);
  const args = ['verify','-trusted','roots.pem','-check_ss_sig','-auth_level','2','-verify_depth','10'];
  if (data.chain.length) {
    write('chain.pem',data.chain);
    args.push('-untrusted','chain.pem');
  }
  if (crl) {
    write('list.pem',data.lists,'X509 CRL');
    args.push('-CRLfile','list.pem','-crl_check','-crl_check_all');
  }
  const status = lib.callMain([...args,'leaf.pem']);
  return { ok: status === 0 && lines.includes('leaf.pem: OK'), log: lines.join('\n') };
}

export async function check(data: Check): Promise<Result> {
  const unknown = (reason: string, trusted = false): Result => ({ trusted, revocation: 'unknown', reason });
  if (!data.roots.length) return unknown(t`Bağımsız kaynaktan aldığınız güvenilir kökü seçin.`);
  if (data.leaf.length === 0 || data.leaf[0] !== 0x30 || data.roots.length + data.chain.length + data.lists.length > 40)
    return unknown(t`Sertifika biçimini ve dosya sayısını kontrol edin.`);
  try {
    const chain = await verify(data,false);
    if (!chain.ok) {
      if (/error 10 at /.test(chain.log)) return unknown(t`Zincirdeki bir sertifikanın süresi geçmiş.`);
      if (/error 9 at /.test(chain.log)) return unknown(t`Sertifika henüz geçerli değil.`);
      return unknown(t`Kök, ara sertifika, imza veya geçerlilik tarihleri doğrulanamadı.`);
    }
  } catch { return unknown(t`Sertifika dosyası okunamadı veya denetim çalıştırılamadı.`); }
  if (!data.lists.length) return unknown(t`Güncel sertifika iptal listelerini ekleyin.`,true);
  try {
    const result = await verify(data,true);
    if (result.ok) return {trusted:true,revocation:'clear',reason:t`Sunulan geçerli listelerde iptal kaydı bulunmadı.`};
    if (/^error 23 at \d+ depth lookup: certificate revoked$/m.test(result.log))
      return {trusted:true,revocation:'revoked',reason:t`Zincirde iptal edilmiş sertifika var. Bu imzaya güvenmeyin.`};
    if (/error 12 at /.test(result.log)) return unknown(t`İptal listesinin süresi geçmiş.`,true);
  } catch { return unknown(t`İptal listesi okunamadı.`,true); }
  return unknown(t`Zincir için geçerli ve imzalı listeler eksik veya doğrulanamadı.`,true);
}
