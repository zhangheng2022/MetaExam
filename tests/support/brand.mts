import assert from 'node:assert/strict';
import type { Page } from 'playwright';

export async function assertProductBrand(page: Page) {
  const brand = page.locator('.product-brand').first();
  await brand.waitFor();
  assert.ok(await brand.getByText('元考', { exact: true }).isVisible());
  await page
    .locator('.product-brand img')
    .first()
    .evaluate(async (image: HTMLImageElement) => {
      await image.decode();
      if (!image.naturalWidth) throw new Error('Brand image failed to load');
    });
}
