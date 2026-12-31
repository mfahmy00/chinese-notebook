// What runs on Cloudflare. The rest of the site is plain files.
import { accounts, type AccountsEnv } from "./accounts.ts";
import { popular, tidyPopular } from "./popular.ts";
import { reminders, sendReminders } from "./remind.ts";
import { speak } from "./speak.ts";
import { translate } from "./translate.ts";

type Env = AccountsEnv & { GOOGLE_TRANSLATE_KEY?: string; ASSETS: { fetch(request: Request): Promise<Response> } };

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/translate") return translate(request, env);
    if (pathname === "/api/speak") return speak(request, env);
    if (pathname === "/api/popular") return popular(request, env);
    if (pathname === "/api/reminder" || pathname.startsWith("/api/reminder/")) return reminders(request, env, pathname.slice("/api/reminder".length));
    if (pathname === "/api/account" || pathname.startsWith("/api/account/")) return accounts(request, env, pathname.slice("/api/account".length));
    return env.ASSETS.fetch(request);
  },
  /** Run by Cloudflare every five minutes, as wrangler.jsonc asks. */
  async scheduled(_: unknown, env: Env): Promise<void> {
    await sendReminders(env);
    await tidyPopular(env);
  },
};
