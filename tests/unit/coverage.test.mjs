import { test, expect } from 'vitest';
import { summarizeCoverage, validateCoverage } from '../../tools/testing/coverage.mjs';

const critical = { lines: 90, statements: 90, functions: 90, branches: 80 };
test('关键模块逐指标验收，普通包不得缺失或低于基线', () => {
  const actual = {
    'packages/domain': critical,
    'packages/contracts': critical,
    'apps/api': { ...critical, branches: 60 },
  };
  const baseline = { format: 1, packages: actual };
  expect(() => validateCoverage(actual, baseline)).not.toThrow();
  expect(() => validateCoverage({ ...actual, 'apps/new': critical }, baseline)).toThrow(
    'COVERAGE_BASELINE_MISSING_PACKAGE',
  );
  expect(() =>
    validateCoverage({ ...actual, 'apps/api': { ...critical, lines: NaN } }, baseline),
  ).toThrow('COVERAGE_INVALID_METRIC');
  for (const group of ['packages/domain', 'packages/contracts'])
    for (const metric of Object.keys(critical)) {
      expect(() =>
        validateCoverage(
          { ...actual, [group]: { ...critical, [metric]: critical[metric] - 0.01 } },
          baseline,
        ),
      ).toThrow('COVERAGE_THRESHOLD');
    }
  const missing = { ...actual };
  delete missing['apps/api'];
  expect(() => validateCoverage(missing, baseline)).toThrow('COVERAGE_REGRESSION');
  expect(() =>
    validateCoverage({ ...actual, 'apps/api': { ...critical, branches: 59.99 } }, baseline),
  ).toThrow('COVERAGE_REGRESSION');
});

test('覆盖率按语句数量加权汇总，拒绝非法计数', () => {
  const value = (total, covered) =>
    Object.fromEntries(
      ['lines', 'statements', 'functions', 'branches'].map((m) => [m, { total, covered }]),
    );
  const data = {
    [process.cwd() + '/apps/api/src/a.ts']: value(1, 1),
    [process.cwd() + '/apps/api/src/b.ts']: value(9, 1),
  };
  expect(summarizeCoverage(data)['apps/api'].lines).toBe(20);
  expect(() => summarizeCoverage({ [process.cwd() + '/apps/api/src/a.ts']: value(1, 2) })).toThrow(
    'COVERAGE_INVALID_METRIC',
  );
});
