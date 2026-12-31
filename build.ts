import { copyFileSync, cpSync } from 'node:fs';
import { type BuildOptions, build, context } from 'esbuild';

const options: BuildOptions = {
  entryPoints: ['web/sayfa.ts', 'web/isci.ts', 'web/sayfa.css'],
  outdir: 'dist-sayfa',
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2023',
  loader: { '.woff2': 'file' },
};

const watch = process.argv.includes('--izle');
await build(watch ? { ...options, minify: false } : options);
copyFileSync('web/index.html', 'dist-sayfa/index.html');
cpSync('ornek', 'dist-sayfa/ornek', { recursive: true, filter: (path) => !path.endsWith('.py') });
if (watch) {
  const { serve } = await context({ ...options, minify: false });
  const { port } = await serve({ servedir: 'dist-sayfa', port: 5210, host: '127.0.0.1' });
  console.log(`http://localhost:${port}`);
}
