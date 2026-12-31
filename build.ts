import { copyFileSync, cpSync, mkdirSync } from 'node:fs';
import { type BuildOptions, build, context } from 'esbuild';

const options: BuildOptions = {
  entryPoints: ['web/sayfa.ts', 'web/isci.ts', 'web/guven-isci.ts', 'web/sayfa.css'],
  outdir: 'dist-sayfa',
  bundle: true,
  external: ['fs', 'path', 'module', 'crypto', 'ws'],
  minify: true,
  format: 'esm',
  target: 'es2023',
  loader: { '.woff2': 'file' },
};

const watch = process.argv.includes('--izle');
await build(watch ? { ...options, minify: false } : options);
copyFileSync('node_modules/openssl-wasm/bin/openssl-3.5.10/openssl.wasm', 'dist-sayfa/openssl.wasm');
for (const file of ['LICENSE', 'LICENSE-OpenSSL']) copyFileSync('node_modules/openssl-wasm/' + file, 'dist-sayfa/openssl-' + file + '.txt');
copyFileSync('web/index.html', 'dist-sayfa/index.html');
cpSync('ornek', 'dist-sayfa/ornek', { recursive: true, filter: (path) => !/\.(?:py|ts|crl)$/.test(path) });
mkdirSync('dist-sayfa/iptal', { recursive: true });
copyFileSync('ornek/ornek.crl', 'dist-sayfa/iptal/ornek.crl');
if (watch) {
  const { serve } = await context({ ...options, minify: false });
  const { port } = await serve({ servedir: 'dist-sayfa', port: 5210, host: '127.0.0.1' });
  console.log(`http://localhost:${port}`);
}
