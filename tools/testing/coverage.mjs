// @ts-check
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const metrics = /** @type {const} */ (['lines', 'statements', 'functions', 'branches']);
/** @typedef {typeof metrics[number]} Metric */
/** @typedef {Record<Metric, {total: number, covered: number}>} Counts */
/** @typedef {Record<string, Record<Metric, number>>} Scores */
/** @param {Record<string, Counts>} summary @returns {Scores} */
export function summarizeCoverage(summary) {
  /** @type {Record<string, Counts>} */
  const groups = {};
  for (const [file, coverage] of Object.entries(summary)) {
    if (file === 'total') continue;
    const relative = path.relative(process.cwd(), file).replaceAll('\\', '/');
    const match = /^(apps|packages)\/([^/]+)\/(src|renderer)\//.exec(relative);
    if (!match) throw new Error('COVERAGE_UNEXPECTED_SOURCE: ' + relative);
    const group = match[1] + '/' + match[2];
    groups[group] ??= /** @type {Counts} */ (
      Object.fromEntries(metrics.map((m) => [m, { total: 0, covered: 0 }]))
    );
    for (const metric of metrics) {
      const value = coverage[metric];
      if (
        !value ||
        !Number.isInteger(value.total) ||
        !Number.isInteger(value.covered) ||
        value.covered < 0 ||
        value.covered > value.total
      )
        throw new Error('COVERAGE_INVALID_METRIC');
      groups[group][metric].total += value.total;
      groups[group][metric].covered += value.covered;
    }
  }
  return /** @type {Scores} */ (
    Object.fromEntries(
      Object.entries(groups)
        .sort()
        .map(([group, values]) => [
          group,
          Object.fromEntries(
            metrics.map((metric) => {
              const { total, covered } = values[metric];
              return [metric, total ? Math.floor((covered / total) * 10000) / 100 : 100];
            }),
          ),
        ]),
    )
  );
}

/** @param {Scores} actual @param {{format: number, packages: Scores}} baseline @param {boolean} allowNewPackages */
export function validateCoverage(actual, baseline, allowNewPackages = false) {
  for (const values of Object.values(actual)) {
    if (
      !values ||
      metrics.some(
        (metric) => !Number.isFinite(values[metric]) || values[metric] < 0 || values[metric] > 100,
      )
    )
      throw new Error('COVERAGE_INVALID_METRIC');
  }
  for (const group of ['packages/domain', 'packages/contracts']) {
    if (!actual[group]) throw new Error('COVERAGE_MISSING_CRITICAL_PACKAGE');
    for (const metric of metrics)
      if (actual[group][metric] < (metric === 'branches' ? 80 : 90))
        throw new Error(`COVERAGE_THRESHOLD: ${group} ${metric} ${actual[group][metric]}`);
  }
  if (!baseline || baseline.format !== 1 || !baseline.packages)
    throw new Error('COVERAGE_BASELINE_INVALID');
  if (
    !allowNewPackages &&
    Object.keys(actual).some((group) => !Object.hasOwn(baseline.packages, group))
  )
    throw new Error('COVERAGE_BASELINE_MISSING_PACKAGE');
  for (const [group, values] of Object.entries(baseline.packages))
    for (const metric of metrics) {
      if (
        !actual[group] ||
        !Number.isFinite(values[metric]) ||
        actual[group][metric] < values[metric]
      )
        throw new Error(`COVERAGE_REGRESSION: ${group} ${metric}`);
    }
}

/** @param {Record<string, Counts>} summary @param {string} root */
export function validateSourceInventory(summary, root = process.cwd()) {
  /** @param {string} directory @returns {string[]} */
  const walk = (directory) =>
    readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const file = path.join(directory, entry.name);
      return entry.isDirectory() ? walk(file) : [file];
    });
  const expected = ['apps', 'packages'].flatMap((kind) =>
    readdirSync(path.join(root, kind)).flatMap((name) =>
      ['src', 'renderer'].flatMap((folder) => {
        const directory = path.join(root, kind, name, folder);
        return existsSync(directory)
          ? walk(directory).filter((file) => /\.tsx?$/.test(file) && !file.endsWith('.d.ts'))
          : [];
      }),
    ),
  );
  for (const file of expected)
    if (!Object.hasOwn(summary, file))
      throw new Error('COVERAGE_SOURCE_MISSING: ' + path.relative(root, file));
  return expected.length;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const summary = JSON.parse(readFileSync('artifacts/coverage/coverage-summary.json', 'utf8'));
  const sourceCount = validateSourceInventory(summary);
  const actual = summarizeCoverage(summary);
  const file = 'tests/coverage-baseline.json';
  if (process.argv.includes('--initialize') && existsSync(file))
    throw new Error('COVERAGE_BASELINE_EXISTS: use --update');
  const baseline = process.argv.includes('--initialize')
    ? { format: 1, packages: {} }
    : JSON.parse(readFileSync(file, 'utf8'));
  validateCoverage(
    actual,
    baseline,
    process.argv.includes('--initialize') || process.argv.includes('--update'),
  );
  if (process.argv.includes('--update') || process.argv.includes('--initialize')) {
    if (process.env.CI) throw new Error('COVERAGE_BASELINE_WRITE_FORBIDDEN_IN_CI');
    writeFileSync(file, JSON.stringify({ format: 1, packages: actual }, null, 2) + '\n');
  }
  console.log('PASS critical coverage thresholds and non-decreasing package baselines');
  console.log('Covered source inventory: ' + sourceCount);
  console.log(JSON.stringify(actual, null, 2));
}
