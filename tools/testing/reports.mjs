// @ts-check
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** @param {string} value */
const xml = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
/**
 * @param {string | undefined} destination
 * @param {{format: number, runner: string, total: number, passed: number, failed: number, skipped: number, errors: number}} summary
 * @param {{name: string, passed: boolean}[]} cases
 */
export function writeReport(destination, summary, cases) {
  if (!destination) return;
  mkdirSync(path.dirname(destination), { recursive: true });
  writeFileSync(destination, JSON.stringify(summary));
  // Deliberately omit stdout, exception bodies, HTTP payloads and attachments.
  const body = cases
    .map(
      (test) =>
        `<testcase name="${xml(test.name)}">${test.passed ? '' : '<failure message="Test did not pass; inspect local runner output."/>'}</testcase>`,
    )
    .join('');
  writeFileSync(
    path.join(path.dirname(destination), 'junit.xml'),
    `<?xml version="1.0" encoding="UTF-8"?><testsuite name="${xml(summary.runner)}" tests="${summary.total}" failures="${summary.failed}" errors="${summary.errors}">${body}</testsuite>`,
  );
}
