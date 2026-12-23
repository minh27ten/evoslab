import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function stripAnsi(text) {
  return String(text ?? '')
    .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r\n/g, '\n');
}

function collectNonBenignBuildWarnings(stdout, stderr) {
  const combined = `${stripAnsi(stdout)}\n${stripAnsi(stderr)}`;
  const warnings = [];
  const benignLinePatterns = [
    /^vite v\S+ building /i,
    /^transforming\.\.\.$/i,
    /^(?:✓\s*)?\d+\s+modules? transformed\.$/i,
    /^rendering chunks\.\.\.$/i,
    /^\[plugin vite:singlefile\]/i,
    /^computing gzip size\.\.\.$/i,
    /\.html\s+[\d,.]+\s+(?:kB|MB)\s+[|│]\s+gzip:/i,
    /^(?:✓\s*)?built in\s+\d+(?:\.\d+)?(?:ms|s)$/i,
    /500\s*kB/i,
    /chunkSizeWarningLimit/i,
    /manualChunks/i,
    /dynamic import\(\)/i,
    /^Consider:\s*$/i,
    /^-\s*(?:Using dynamic import|Use build\.|Adjust chunk size)/i,
    /^\(!\)\s*Some chunks are larger/i,
  ];
  for (const rawLine of combined.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    if (benignLinePatterns.some((pattern) => pattern.test(line))) continue;
    warnings.push(line);
  }
  return warnings;
}

const verbose = process.argv.includes('--verbose') || process.argv.includes('-v');
const rootDir = path.resolve(import.meta.dirname, '..');
const appConfig = JSON.parse(fs.readFileSync(path.join(rootDir, 'app.config.json'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const appVersion = String(pkg.version ?? '0.1.0').trim().replace(/\.0$/, '');
const versionTag = `v${appVersion}`;
const outDir = path.resolve(rootDir, appConfig.outDir);
const targetFilename = appConfig.filename;
const viteCli = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js');

const startMs = performance.now();
const result = verbose
  ? spawnSync(process.execPath, [viteCli, 'build'], {
      cwd: rootDir,
      stdio: 'inherit',
      env: { ...process.env, VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true' },
    })
  : spawnSync(process.execPath, [viteCli, 'build'], {
      cwd: rootDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true', NO_COLOR: '1' },
    });
const elapsedSec = ((performance.now() - startMs) / 1000).toFixed(2);

if (result.error) console.error(`Vite build failed to start: ${result.error.message}`);
if (result.status !== 0) {
  if (!verbose) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
  }
  process.exit(result.status ?? 1);
}

if (!verbose) {
  for (const warnLine of collectNonBenignBuildWarnings(result.stdout ?? '', result.stderr ?? '')) {
    console.warn(`WARN: ${warnLine}`);
  }
}

const targetPath = path.join(outDir, targetFilename);
if (!fs.existsSync(targetPath)) {
  console.error(`Expected build output not found: ${targetPath}`);
  process.exit(1);
}

const outEntries = fs.readdirSync(outDir);
if (outEntries.length !== 1 || outEntries[0] !== targetFilename) {
  console.error(`Single-file assertion failed: unexpected files in ${outDir}: ${outEntries.join(', ')}`);
  process.exit(1);
}

const html = fs.readFileSync(targetPath, 'utf8');
if (
  /(?:src|href)=["'](?:\.?\/)?[^"']+\.(?:js|mjs|css|woff2?|ttf|otf|png|jpe?g|gif|svg|webp|avif|ico)(?:[?#][^"']*)?["']/i.test(html) ||
  /url\(\s*["']?(?:\.?\/)[^)"']+["']?\s*\)/i.test(html)
) {
  console.error('Single-file assertion failed: found un-inlined local asset reference.');
  process.exit(1);
}

{
  const styleBlockRegex = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let styleMatch;
  while ((styleMatch = styleBlockRegex.exec(html)) !== null) {
    if (/url\(\s*["']?(?!data:|#|blob:)[^)"']+["']?\s*\)/i.test(styleMatch[1])) {
      console.error('Single-file assertion failed: found un-inlined local CSS url(...) reference.');
      process.exit(1);
    }
  }
}

if (
  /<(?:script|link|img|iframe|video|audio|source|object|embed|image)\b[^>]*(?:src|href|data|xlink:href)=["'](?:https?:)?\/\//i.test(html) ||
  /\bsrcset=["'][^"']*(?:https?:)?\/\//i.test(html) ||
  /url\(\s*["']?(?:https?:)?\/\//i.test(html) ||
  /@import\s+(?:url\s*\(\s*)?["']?(?:https?:)?\/\//i.test(html)
) {
  console.error('Offline asset assertion failed: found external or protocol-relative network URL in bundle.');
  process.exit(1);
}

if (
  /data:(?:font|application)\/(?:x-font-)?woff;/i.test(html) ||
  /url\(\s*["']?[^)"']+\.woff(?:[?#][^)"']*)?["']?\s*\)/i.test(html)
) {
  console.error('Bundle optimization assertion failed: legacy .woff font data leaked into output.');
  process.exit(1);
}

if (
  html.includes('__vitePreload') ||
  html.includes('vite:preloadError') ||
  /<link\b[^>]*\brel=["']modulepreload["']/i.test(html)
) {
  console.error('Single-file assertion failed: Vite modulepreload polyfill or link leaked into output.');
  process.exit(1);
}

const escapedAppName = String(appConfig.appName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const escapedTag = versionTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const versionTagRegex = new RegExp(`${escapedAppName} ${escapedTag}(?![0-9.])`);
const titleMatch = html.match(/<title>([^<]*)<\/title>/i);
const ogMatch =
  html.match(/<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']*)["'][^>]*>/i) ??
  html.match(/<meta\b[^>]*content=["']([^"']*)["'][^>]*property=["']og:title["'][^>]*>/i);
const descMatch =
  html.match(/<meta\b[^>]*name=["']description["'][^>]*content=["']([^"']*)["'][^>]*>/i) ??
  html.match(/<meta\b[^>]*content=["']([^"']*)["'][^>]*name=["']description["'][^>]*>/i);
if (!titleMatch || !versionTagRegex.test(titleMatch[1]) || !ogMatch || !versionTagRegex.test(ogMatch[1]) || !descMatch || !versionTagRegex.test(descMatch[1])) {
  console.error(`Version assertion failed: expected "${appConfig.appName} ${versionTag}" across <title>, og:title, and meta description in ${targetFilename}.`);
  process.exit(1);
}

const sizeKb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
console.log(`Built ${path.relative(rootDir, targetPath)} (${sizeKb} kB, ${versionTag}, ${elapsedSec}s, single-file verified)`);
