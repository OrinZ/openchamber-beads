import { access, readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseManifestJson } from '@openchamber/sdk/schemas';

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const exists = (filePath) => access(filePath).then(() => true, () => false);

const pagesIn = (manifestText) => [
  ...new Set(
    [...manifestText.matchAll(/"entry":"([^"]+\.html)"/g)].flatMap(([, page]) =>
      page ? [page] : [],
    ),
  ),
];

export async function checkPackage(root = defaultRoot) {
  const problems = [];
  const manifestPath = join(root, 'package.json');

  if (!(await exists(manifestPath))) {
    return { ok: false, problems: [`No package.json in ${root}.`] };
  }

  const parsed = parseManifestJson(await readFile(manifestPath, 'utf8'));
  if (!parsed.ok) {
    return {
      ok: false,
      problems: [`package.json: ${parsed.code}: ${parsed.message}`],
    };
  }

  const { contributes } = parsed.manifest;

  const icon = contributes.panel?.icon;
  if (typeof icon === 'string' && icon.endsWith('.svg')) {
    const iconPath = join(root, icon);
    if (!(await exists(iconPath))) {
      problems.push(`${icon} is missing.`);
    } else {
      const info = await stat(iconPath);
      if (info.size === 0) {
        problems.push(`${icon} is empty.`);
      }
    }
  }

  for (const page of pagesIn(JSON.stringify(contributes))) {
    const pagePath = join(root, page);
    if (!(await exists(pagePath))) {
      problems.push(`${page} is missing.`);
      continue;
    }
    const html = await readFile(pagePath, 'utf8');
    for (const [, source] of html.matchAll(/<script[^>]*\ssrc=["']([^"']+)["']/g)) {
      if (!source || /^[a-z]+:/i.test(source)) continue;
      const scriptPath = join(dirname(pagePath), source);
      if (source.endsWith('.ts')) {
        problems.push(`${page} loads ${source}. Load the bundled .js file.`);
      } else if (!(await exists(scriptPath))) {
        problems.push(`${page} loads ${source}, which is not built yet. Run npm run build.`);
      } else {
        const scriptCode = await readFile(scriptPath, 'utf8');
        if (/^\s*(?:import|export)\s/m.test(scriptCode)) {
          problems.push(`${source} appears to contain ESM import/export; panel scripts must be classic IIFE bundles.`);
        }
      }
    }
  }

  if (contributes.service) {
    const entry = contributes.service.entry;
    const servicePath = join(root, entry);
    if (!(await exists(servicePath))) {
      problems.push(`${entry} is missing. Run npm run build.`);
    } else {
      const code = await readFile(servicePath, 'utf8');
      if (/from\s+["']@openchamber\/sdk/.test(code)) {
        problems.push(`${entry} still imports @openchamber/sdk. Bundle it into a self-contained Node bundle.`);
      }
      if (!code.includes('OPENCHAMBER_SERVICE_PORT')) {
        problems.push(`${entry} never reads OPENCHAMBER_SERVICE_PORT, so the host cannot reach it.`);
      }
    }
  }

  return { ok: problems.length === 0, problems, manifest: parsed.manifest };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const targetRoot = resolve(process.argv[2] ?? defaultRoot);
  const result = await checkPackage(targetRoot);
  if (!result.ok) {
    for (const problem of result.problems) {
      console.error(problem);
    }
    process.exit(1);
  }
  console.log('Package is ready to add in Settings → Extensions.');
}
