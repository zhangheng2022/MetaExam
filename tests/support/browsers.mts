import { chromium, _electron as electron } from 'playwright';
import { acquireResource } from './resources.mts';

export async function launchBrowser(options: Parameters<typeof chromium.launch>[0]) {
  return acquireResource(
    async () => {
      const browser = await chromium.launch(options);
      const newPage = browser.newPage.bind(browser);
      browser.newPage = async (...args) => {
        const page = await newPage(...args);
        page.setDefaultTimeout(10_000);
        page.setDefaultNavigationTimeout(30_000);
        return page;
      };
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (...args) => {
        const context = await newContext(...args);
        context.setDefaultTimeout(10_000);
        context.setDefaultNavigationTimeout(30_000);
        return context;
      };
      return browser;
    },
    async (browser) => {
      if (browser.isConnected()) await browser.close();
    },
  );
}

export async function launchElectron(options: Parameters<typeof electron.launch>[0]) {
  return acquireResource(
    async () => {
      const app = await electron.launch(options);
      const process = app.process();
      const close = app.close.bind(app);
      let closing: ReturnType<typeof close> | undefined;
      app.close = () => (process.exitCode !== null ? Promise.resolve() : (closing ??= close()));
      return app;
    },
    (app) => app.close(),
  );
}
