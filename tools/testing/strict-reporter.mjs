// @ts-check
import { writeReport } from './reports.mjs';

export default class StrictReporter {
  /** @param {import('vitest/node').TestModule[]} modules @param {unknown[]} errors */
  onTestRunEnd(modules, errors) {
    const tests = modules.flatMap((module) => [...module.children.allTests()]);
    const skipped = tests.filter((test) => ['skipped', 'pending'].includes(test.result().state));
    const failed = tests.filter((test) => test.result().state !== 'passed');
    if (!tests.length || skipped.length || failed.length || errors.length) process.exitCode = 1;
    const destination = process.env.METAEXAM_TEST_RESULT;
    if (destination) {
      writeReport(
        destination,
        {
          format: 1,
          runner: 'vitest',
          total: tests.length,
          passed: tests.length - failed.length,
          failed: failed.length,
          skipped: skipped.length,
          errors: errors.length,
        },
        tests.map((test) => ({ name: test.fullName, passed: test.result().state === 'passed' })),
      );
    }
  }
}
