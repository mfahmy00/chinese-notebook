// Shared by the screen tests: serves the built app and opens a fresh browser page for each test.
import { after, before, beforeEach } from "node:test";
import { type Browser, chromium, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";

export function openApp(port: number) {
  let server: PreviewServer;
  const app = {} as { browser: Browser; page: Page; url: string; errors: string[] };
  before(async () => {
    server = await preview({ preview: { port, strictPort: true }, logLevel: "error" });
    app.url = server.resolvedUrls!.local[0];
    app.browser = await chromium.launch();
  });
  after(async () => {
    await app.browser.close();
    await server.close();
  });
  beforeEach(async (t) => {
    // Offline storage would answer requests before a test could interfere with them. It has its own tests.
    const context = await app.browser.newContext({ serviceWorkers: "block" });
    (t as { after(fn: () => unknown): void }).after(() => context.close());
    // Word pages look for a picture by themselves. Tests about something else shouldn't depend on the photo library.
    await context.route("https://*.wikimedia.org/**", (route) => route.abort());
    app.page = await context.newPage();
    app.page.setDefaultTimeout(10_000);
    app.errors = [];
    app.page.on("pageerror", (e) => app.errors.push(e.message));
    await app.page.goto(app.url);
  });
  return app;
}
