// Passes secrets saved under Settings, Builds in the Cloudflare dashboard on to the running site. Those are normally seen only while
// publishing. Runs before each publication, and only on Cloudflare. Nothing secret is ever printed or written to a file.
import { spawnSync } from "node:child_process";

const NAMES = ["GOOGLE_TRANSLATE_KEY", "INVITE_CODE"];
const found = Object.fromEntries(NAMES.flatMap((name) => { const value = process.env[name]?.trim(); return value ? [[name, value]] : []; }));

if (process.env.WORKERS_CI === "1") {
  const names = Object.keys(found);
  if (!names.length) console.log("No secrets to pass on.");
  else {
    const { status } = spawnSync("npx", ["wrangler", "secret", "bulk"], { input: JSON.stringify(found), stdio: ["pipe", "ignore", "ignore"], timeout: 60_000 });
    // The site still works without them, so a problem here never stops an update.
    console.log(status === 0 ? `Passed on: ${names.join(", ")}` : `Could not pass on: ${names.join(", ")}`);
  }
}
