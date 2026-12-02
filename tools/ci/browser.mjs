import assert from 'node:assert/strict';
import { chromium } from 'playwright';
// Every current Web suite uses this exact channel; do not download an unused Chromium build.
const browser = await chromium.launch({ channel: 'msedge', headless: true, timeout: 30000 });
try {
  const page = await browser.newPage();
  await page.setContent('<title>MetaExam CI browser</title>');
  assert.equal(await page.title(), 'MetaExam CI browser');
  console.log('CI_BROWSER_READY: msedge');
} finally {
  await browser.close();
}
