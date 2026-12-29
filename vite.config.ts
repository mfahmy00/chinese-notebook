import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build, defineConfig, type Plugin } from "vite";

/** Adds the piece that runs on Cloudflare. The routes file keeps it out of the way of every other request. */
const server = (): Plugin => ({
  name: "server",
  apply: "build",
  async closeBundle() {
    // Cloudflare takes one file, so the server's parts are joined into it.
    await build({
      configFile: false, logLevel: "error", publicDir: false,
      build: { outDir: "dist", emptyOutDir: false, minify: false, target: "es2022", lib: { entry: "server/worker.ts", formats: ["es"], fileName: () => "_worker.js" } },
    });
    writeFileSync(new URL("./dist/_routes.json", import.meta.url), JSON.stringify({ version: 1, include: ["/api/*"], exclude: [] }));
  },
});

/** Writes sw.js once the site is built, listing every file and a version made from its contents. */
function offline(): Plugin {
  let out = "";
  return {
    name: "offline",
    apply: "build",
    configResolved(config) { out = join(config.root, config.build.outDir); },
    closeBundle() {
      const version = (file: string) => createHash("sha256").update(readFileSync(join(out, file))).digest("hex").slice(0, 12);
      const files = readdirSync(out, { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile())
        .map((f) => join(f.parentPath, f.name).slice(out.length + 1).replaceAll("\\", "/"))
        .filter((f) => f !== "sw.js" && !f.startsWith("_"))
        .sort();
      const fonts = files.filter((f) => f.endsWith(".woff2"));
      const core = files.filter((f) => /\.(js|css|webmanifest|png)$/.test(f) || ["dictionary.txt", "hsk.json", "examples.tsv"].includes(f));
      const list = [["./", version("index.html")], ...core.map((f) => [f, version(f)])];
      const source = readFileSync(new URL("./app/service-worker.js", import.meta.url), "utf8");
      writeFileSync(join(out, "sw.js"), source.replace("__CORE__", JSON.stringify(list)).replace("__FONTS__", JSON.stringify(fonts)));
    },
  };
}

/**
 * Limits what the page may load and contact. The AI key is kept in this app, so nothing else may run here or receive it.
 */
const POLICY = [
  "default-src 'self'", "img-src 'self' data: blob: https://*.wikimedia.org", "font-src 'self' data:",
  "connect-src 'self' https://api.anthropic.com https://*.wikimedia.org", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
].join("; ");
const policy = (): Plugin => ({
  name: "policy",
  apply: "build",
  transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: POLICY }, injectTo: "head-prepend" }],
});

// Relative paths, so the built app works at any address, including a subfolder.
export default defineConfig({ base: "./", define: { __BUILT__: JSON.stringify(new Date().toISOString()) }, worker: { format: "es" }, plugins: [server(), offline(), policy()] });
