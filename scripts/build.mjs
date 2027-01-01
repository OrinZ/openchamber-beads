import { mkdir, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const targets = [
  {
    name: 'panel',
    entry: resolve(root, 'src/panel/main.ts'),
    outfile: resolve(root, 'panel/main.js'),
    options: {
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: 'es2022',
      legalComments: 'none',
    },
  },
  {
    name: 'service',
    entry: resolve(root, 'src/service/main.ts'),
    outfile: resolve(root, 'service/main.js'),
    options: {
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node22',
      legalComments: 'none',
    },
  },
];

for (const target of targets) {
  await mkdir(dirname(target.outfile), { recursive: true });
  await esbuild.build({
    entryPoints: [target.entry],
    outfile: target.outfile,
    ...target.options,
  });
  const info = await stat(target.outfile);
  const kb = (info.size / 1024).toFixed(1);
  console.log(`Built ${target.name}: ${target.outfile} (${kb} KiB)`);
}
