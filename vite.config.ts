import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

function stripLegacyWoffPlugin(): Plugin {
  return {
    name: 'strip-legacy-woff',
    enforce: 'pre',
    transform(code, id) {
      if (!/@fontsource[\\/].*\.css(?:\?.*)?$/i.test(id)) {
        return null;
      }
      const next = code.replace(/,\s*url\([^)]+\.woff\)\s*format\(['"]woff['"]\)/gi, '');
      if (next === code) {
        return null;
      }
      return { code: next, map: null };
    },
  };
}

interface AppConfig {
  appName: string;
  slug: string;
  edition: string;
  outDir: string;
  filename: string;
  titleTemplate: string;
}

function readAppConfig(): AppConfig {
  const cfgPath = path.resolve(import.meta.dirname, 'app.config.json');
  return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as AppConfig;
}

function readAppVersionFromPackageJson(): string {
  const pkgPath = path.resolve(import.meta.dirname, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
  const raw = (pkg.version ?? '0.1.0').trim();
  return raw.replace(/\.0$/, '');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function htmlTitlePlugin(appName: string, titleTemplate: string, appVersion: string): Plugin {
  const titleText = titleTemplate.replace(/\{\{version\}\}/g, appVersion);
  const descRegex = new RegExp(
    `(<meta\\s+name=["']description["']\\s+content=["']${escapeRegExp(appName)} )v[\\d.]+(?:-[0-9A-Za-z.-]+)?`,
    'i',
  );

  return {
    name: 'single-html-title',
    transformIndexHtml(html) {
      return html
        .replace(/<title>.*?<\/title>/i, `<title>${titleText}</title>`)
        .replace(
          /(<meta\s+property=["']og:title["']\s+content=["']).*?(["'])/i,
          `$1${titleText}$2`,
        )
        .replace(descRegex, `$1v${appVersion}`);
    },
  };
}

export default defineConfig(() => {
  const appConfig = readAppConfig();
  const appVersion = readAppVersionFromPackageJson();
  const targetFilename = appConfig.filename;
  const outDir = path.resolve(import.meta.dirname, appConfig.outDir);

  return {
    base: './',
    plugins: [
      stripLegacyWoffPlugin(),
      htmlTitlePlugin(appConfig.appName, appConfig.titleTemplate, appVersion),
      react(),
      tailwindcss(),
      viteSingleFile({
        removeViteModuleLoader: true,
        outputFileName: targetFilename,
      }),
    ],
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
    },
    build: {
      outDir,
      emptyOutDir: true,
      assetsInlineLimit: 100_000_000,
      cssCodeSplit: false,
      modulePreload: false,
    },
  };
});
