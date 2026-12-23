import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function stripAnsi(text) {
  return String(text ?? '')
    .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r\n/g, '\n');
}

export function filterBenignStderr(rawStderr) {
  const lines = stripAnsi(rawStderr).split('\n');
  const kept = [];
  let skipTraceHint = false;

  for (const line of lines) {
    if (
      /^\(node:\d+\) ExperimentalWarning: `?(?:localStorage|WebStorage)`? is not available because --localstorage-file was not provided\.\s*$/.test(
        line
      )
    ) {
      skipTraceHint = true;
      continue;
    }
    if (
      skipTraceHint &&
      /^\(Use `node --trace-warnings \.\.\.` to show where the warning was created\)\s*$/.test(line)
    ) {
      skipTraceHint = false;
      continue;
    }
    skipTraceHint = false;
    kept.push(line);
  }

  return kept.join('\n').trim();
}

export function parseSpecOutput(rawStdout) {
  const clean = stripAnsi(rawStdout);
  const lines = clean.split('\n');
  const stats = {
    tests: null,
    suites: null,
    pass: null,
    fail: null,
    cancelled: null,
    skipped: null,
    todo: null,
    durationMs: null,
    failingSection: null,
  };

  let failHeadingIndex = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const metricMatch = line.match(
      /^(?:ℹ|i)\s+(tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)\s+([0-9.]+)\s*$/
    );
    if (metricMatch) {
      const key = metricMatch[1] === 'duration_ms' ? 'durationMs' : metricMatch[1];
      stats[key] = Number(metricMatch[2]);
      continue;
    }
    if (failHeadingIndex === -1 && /^✖\s+failing tests:\s*$/i.test(line.trim())) {
      failHeadingIndex = i;
    }
  }

  if (failHeadingIndex !== -1) {
    stats.failingSection = lines.slice(failHeadingIndex).join('\n').trim();
  }

  return stats;
}

function capLines(text, maxLines) {
  const lines = text.split('\n');
  if (lines.length <= maxLines) return text;
  const headCount = Math.ceil(maxLines * 0.7);
  const tailCount = maxLines - headCount;
  const omitted = lines.length - headCount - tailCount;
  return [
    ...lines.slice(0, headCount),
    `... (${omitted} lines omitted) ...`,
    ...lines.slice(lines.length - tailCount),
  ].join('\n');
}

export function formatCompactTestReport({
  status,
  stdout,
  stderr,
  selectedCount,
  totalCount,
  elapsedMs,
}) {
  const cleanStdout = stripAnsi(stdout).trim();
  const cleanStderr = filterBenignStderr(stderr);
  const parsed = parseSpecOutput(cleanStdout);
  const ms = parsed.durationMs ?? elapsedMs ?? 0;
  const dur = `${(ms / 1000).toFixed(2)}s`;
  const fileLabel =
    selectedCount === totalCount ? `${totalCount} files` : `${selectedCount}/${totalCount} files`;

  if (status === 0 && parsed.tests !== null && (parsed.fail ?? 0) === 0) {
    const lines = [
      `PASS: ${parsed.pass}/${parsed.tests} tests (${fileLabel}, 0 fail, ${parsed.skipped ?? 0} skipped, ${dur})`,
    ];
    if (cleanStderr) {
      lines.push(`STDERR:\n${capLines(cleanStderr, 40)}`);
    }
    return lines.join('\n');
  }

  const lines = [];
  if (parsed.tests !== null) {
    lines.push(
      `FAIL: ${parsed.pass ?? 0}/${parsed.tests} tests (${fileLabel}, ${parsed.fail ?? 0} fail, ${parsed.skipped ?? 0} skipped, ${dur})`
    );
  } else {
    lines.push(`FAIL: test runner exited with status ${status ?? 1} (${fileLabel}, ${dur})`);
  }

  if (parsed.failingSection) {
    lines.push('', parsed.failingSection);
  } else if (cleanStdout) {
    lines.push('', capLines(cleanStdout, 120));
  }

  if (cleanStderr) {
    lines.push('', `STDERR:\n${cleanStderr}`);
  }

  return lines.join('\n');
}

export function selectTestFiles(testFiles, filters) {
  if (!filters || filters.length === 0) {
    return testFiles;
  }
  const lowered = filters.map((f) => f.toLowerCase());
  return testFiles.filter((filePath) => {
    const norm = filePath.replace(/\\/g, '/').toLowerCase();
    return lowered.some((needle) => norm.includes(needle));
  });
}

function collectTestFiles(dir, rootDir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTestFiles(fullPath, rootDir));
    } else if (entry.isFile() && /\.test\.tsx?$/.test(entry.name)) {
      results.push(path.relative(rootDir, fullPath).replace(/\\/g, '/'));
    }
  }
  return results;
}

function printUsage(stream = process.stdout) {
  stream.write('Usage: node scripts/run-tests.mjs [<file-filter> ...] [--verbose] [--help]\n');
}

function parseCliArgs(argv) {
  let verbose = false;
  let help = false;
  const filters = [];

  for (const token of argv) {
    if (token === '--verbose' || token === '-v') {
      verbose = true;
    } else if (token === '--help' || token === '-h') {
      help = true;
    } else if (token.startsWith('-')) {
      console.error(`Unknown option: ${token}`);
      printUsage(process.stderr);
      process.exit(1);
    } else {
      filters.push(token);
    }
  }

  return { verbose, help, filters };
}

function runCli() {
  const { verbose, help, filters } = parseCliArgs(process.argv.slice(2));
  if (help) {
    printUsage(process.stdout);
    process.exit(0);
  }

  const rootDir = path.resolve(import.meta.dirname, '..');
  const srcDir = path.join(rootDir, 'src');
  const testFiles = collectTestFiles(srcDir, rootDir).sort((a, b) => a.localeCompare(b));
  if (testFiles.length === 0) {
    console.error('No *.test.ts or *.test.tsx files found under src/.');
    process.exit(1);
  }

  const selected = selectTestFiles(testFiles, filters);
  if (selected.length === 0) {
    console.error(
      `No test files matched filter(s): ${filters.join(', ')}\nAvailable test files:\n  - ${testFiles.join('\n  - ')}`
    );
    process.exit(1);
  }

  const tsxCli = path.join(rootDir, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  if (!fs.existsSync(tsxCli)) {
    console.error(`tsx CLI not found at ${tsxCli}`);
    process.exit(1);
  }

  if (verbose) {
    const result = spawnSync(process.execPath, [tsxCli, '--test', ...selected], {
      cwd: rootDir,
      stdio: 'inherit',
    });
    if (result.error) {
      console.error(`Test runner failed to start: ${result.error.message}`);
    }
    process.exit(result.status ?? 1);
  }

  const startMs = performance.now();
  const result = spawnSync(process.execPath, [tsxCli, '--test', '--test-reporter=spec', ...selected], {
    cwd: rootDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: {
      ...process.env,
      NO_COLOR: '1',
    },
  });
  const elapsedMs = performance.now() - startMs;

  if (result.error) {
    console.error(`Test runner failed to start: ${result.error.message}`);
    process.exit(1);
  }

  const report = formatCompactTestReport({
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    selectedCount: selected.length,
    totalCount: testFiles.length,
    elapsedMs,
  });

  if (result.status === 0) {
    console.log(report);
  } else {
    console.error(report);
  }
  process.exit(result.status ?? 1);
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(import.meta.filename).toLowerCase();

if (isDirectExecution) {
  runCli();
}
