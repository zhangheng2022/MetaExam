import type { Page } from '@playwright/test';

/** Record even transitions that finish between two Playwright actions. */
export function observePageEntries(page: Page) {
  return page.evaluateHandle(() => {
    const entries: string[] = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      if (animation.id === 'metaexam-page-enter') entries.push(this.id + ':' + location.pathname);
      return animation;
    };
    return entries;
  });
}
