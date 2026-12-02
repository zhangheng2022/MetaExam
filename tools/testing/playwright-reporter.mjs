// @ts-check
import { writeReport } from './reports.mjs';

export default class StrictPlaywrightReporter {
  /** @type {import('@playwright/test/reporter').Suite | undefined} */
  suite;
  /** @param {import('@playwright/test/reporter').FullConfig} config @param {import('@playwright/test/reporter').Suite} suite */
  onBegin(config, suite) {
    this.suite = suite;
    this.listOnly = 'listOnly' in config && config.listOnly === true;
  }
  /** @param {import('@playwright/test/reporter').FullResult} result @returns {{status: 'passed' | 'failed'} | undefined} */
  onEnd(result) {
    if (this.listOnly) return;
    const tests = this.suite?.allTests() ?? [];
    const skipped = tests.filter((test) => test.results.some((r) => r.status === 'skipped'));
    const passed = tests.filter(
      (test) => test.results.length === 1 && test.results[0]?.status === 'passed',
    );
    const success =
      result.status === 'passed' &&
      tests.length > 0 &&
      passed.length === tests.length &&
      skipped.length === 0;
    const destination = process.env.METAEXAM_TEST_RESULT;
    if (destination) {
      writeReport(
        destination,
        {
          format: 1,
          runner: 'playwright',
          total: tests.length,
          passed: passed.length,
          skipped: skipped.length,
          failed: tests.length - passed.length,
          errors: success ? 0 : 1,
        },
        tests.map((test) => ({
          name: test.titlePath().join(' > '),
          passed: passed.includes(test),
        })),
      );
    }
    return { status: success ? 'passed' : 'failed' };
  }
}
