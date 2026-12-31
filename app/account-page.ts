import { cleanName, isName, passwordProblem } from "../src/vault.ts";
import { account, AccountProblem, type Settle, accountsOffered, accountStatus, allSaved, changePassword, create, deleteAccount, recover, signIn, signOut, type Status } from "./account.ts";
import { giveFile } from "./phone.ts";
import { type Child, h, notify } from "./parts.ts";

const PAGE = "#account";
export const onAccountPage = () => location.hash === PAGE;

/** What is already on this device, before signing in. */
type Local = { words: number; aiKey: boolean; clear: () => Promise<void>; redraw: () => void };

let view: "in" | "new" | "forgot" = "in";
/** Shown once after it is made, until the person says it is written down. */
let code: string | null = null;
let unsaved = false;

const PROBLEMS: Record<string, string> = {
  wrong: "That name and password don't match.",
  taken: "Someone already has that name. Try another.",
  invite: "That invite code isn't right. Ask the person who runs this site.",
  tries: "Too many tries. Wait 15 minutes, then try again.",
  offline: "The server can't be reached. Check your connection.",
  input: "Something in the form isn't right. Check it and try again.",
  setup: "Accounts aren't set up on this site yet.",
};
const explain = (error: unknown) => (error instanceof AccountProblem && PROBLEMS[error.message]) || "Something went wrong. Try again in a minute.";

const STATUS: Record<Status, string> = {
  saved: "Everything is saved to your account.",
  saving: "Saving…",
  offline: "Not saved to your account yet. It will be when the server can be reached.",
  expired: "Sign in again to keep saving to your account.",
  full: "Your account is full, so new changes stay on this device only.",
};

type Field = { id: string; label: string; type?: string; autocomplete: string; value?: string; help?: string };
let fields = 0;
const field = ({ id: name, label, type = "password", autocomplete, value, help }: Field) => {
  // Several forms share a page, so each box needs an id of its own for its label to find it.
  const id = `${name}-${++fields}`;
  return h("div", { class: "field" }, h("label", { for: id }, label),
    h("input", { id, name, type, autocomplete, value, required: true, autocapitalize: "none", spellcheck: "false" }), help && h("small", {}, help));
};

/** A form that can't be sent twice, and says what went wrong. */
function form(boxes: Child[], action: string, send: (value: (id: string) => string) => Promise<void>, danger = false): HTMLElement {
  const message = h("p", { class: "verdict bad", role: "alert" });
  const button = h("button", { type: "submit", class: danger ? "action danger" : "action" }, action) as HTMLButtonElement;
  return h("form", { class: "account-form", submit: async (event) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget as HTMLFormElement);
    button.disabled = true;
    button.textContent = "Working…";
    message.textContent = "";
    try {
      await send((id) => String(values.get(id) ?? ""));
    } catch (error) {
      message.textContent = error instanceof FormProblem ? error.message : explain(error);
    }
    button.disabled = false;
    button.textContent = action;
  } }, ...boxes, message, button);
}
class FormProblem extends Error {}

const nameField = (value = "") => field({ id: "username", label: "Name", type: "text", autocomplete: "username", value });
function checkNew(name: string, password: string, again: string): void {
  if (!isName(cleanName(name))) throw new FormProblem("Use 3 to 30 letters, numbers, dots or dashes for your name.");
  const problem = passwordProblem(password, name);
  if (problem) throw new FormProblem(problem);
  if (password !== again) throw new FormProblem("The two passwords aren't the same.");
}

function codeView(redraw: () => void): Child[] {
  const text = code!;
  return [h("article", { class: "word-page account" },
    h("h1", {}, "Keep this recovery code"),
    h("p", {}, "It is the only way back in if you forget your password. Nobody can reset it for you, because nobody else can open your data."),
    h("p", { class: "code" }, text),
    h("div", { class: "row" },
      h("button", { type: "button", class: "link", click: () => navigator.clipboard.writeText(text).then(() => notify("Copied."), () => notify("Copying didn't work. Write it down instead.")) }, "Copy"),
      h("button", { type: "button", class: "link", click: () => void giveFile("chinese-notebook-recovery-code.txt", `Chinese notebook recovery code for ${account()?.name}: ${text}\n`, "text/plain") }, "Save as a file")),
    h("div", { class: "play" }, h("button", { type: "button", class: "action", click: () => { code = null; redraw(); } }, "I've kept it safe")))];
}

/** Words found on this device: into the account, or gone. Never silently either way, since the device may be someone else's. */
function localChoice(local: Local): { box: Child; settle: Settle } {
  const things = [local.words && `${local.words} saved ${local.words === 1 ? "word" : "words"}`, local.aiKey && "an AI key"].filter(Boolean).join(" and ");
  if (!things) return { box: null, settle: async () => {} };
  const check = h("input", { type: "checkbox", checked: true }) as HTMLInputElement;
  return {
    box: h("label", { class: "choice" }, check, h("span", {}, `Add what's on this device to the account: ${things}`,
      h("small", {}, "Untick this if they belong to someone else. They will be removed from this device, so save a backup first."))),
    settle: async () => {
      if (!check.checked) await local.clear();
    },
  };
}

function signedOutView(local: Local): Child[] {
  const choice = localChoice(local);
  const name = account()?.name ?? "";
  const expired = Boolean(name);
  const go = (next: typeof view, label: string) => h("button", { type: "button", class: "link", click: () => { view = next; local.redraw(); } }, label);
  /** After a session runs out, this device still holds that person's words. They must not end up in someone else's account. */
  const onlyFor = (typed: string) => {
    if (expired && cleanName(typed) !== name) throw new FormProblem(`This device still holds ${name}'s words. Sign in as ${name}, or take them off this device first.`);
  };
  const newPassword = [
    field({ id: "password", label: "Password", autocomplete: "new-password", help: "At least 10 characters. A few unrelated words work well." }),
    field({ id: "again", label: "Password again", autocomplete: "new-password" }),
  ];
  const done = (message: string) => { view = "in"; notify(message); local.redraw(); };
  const views = {
    in: () => [h("h1", {}, "Sign in"),
      expired && h("p", {}, STATUS.expired),
      form([nameField(name), field({ id: "password", label: "Password", autocomplete: "current-password" }), expired ? null : choice.box], "Sign in", async (value) => {
        const same = cleanName(value("username")) === name;
        onlyFor(value("username"));
        await signIn(value("username"), value("password"), same ? async () => {} : choice.settle);
        done("You're signed in.");
      }),
      h("div", { class: "row" }, go("new", expired ? "My account was removed. Make a new one" : "Create an account"), go("forgot", "I forgot my password"),
        expired && h("button", { type: "button", class: "link", click: async () => { await signOut(); await local.clear(); notify(`${name}'s words are off this device.`); local.redraw(); } }, `Take ${name}'s words off this device`))],
    new: () => [h("h1", {}, "Create an account"),
      h("p", {}, "Your words follow you to every device. They are locked with your password before they leave this one, so nobody else can read them, including whoever runs this site. World Search only counts look-ups, without names, and you can leave yours out."),
      form([nameField(name), ...newPassword,
        accountsOffered().invite && field({ id: "invite", label: "Invite code", type: "text", autocomplete: "off" }), choice.box], "Create account", async (value) => {
        checkNew(value("username"), value("password"), value("again"));
        code = await create(value("username"), value("password"), value("invite"), choice.settle);
        done("Your account is ready.");
      }),
      h("div", { class: "row" }, go("in", "I already have an account"))],
    forgot: () => [h("h1", {}, "Use your recovery code"),
      form([nameField(name), field({ id: "code", label: "Recovery code", type: "text", autocomplete: "off" }), ...newPassword, expired ? null : choice.box], "Set new password", async (value) => {
        onlyFor(value("username"));
        checkNew(value("username"), value("password"), value("again"));
        try {
          code = await recover(value("username"), value("code"), value("password"), choice.settle);
        } catch (error) {
          throw error instanceof AccountProblem && error.message === "wrong" ? new FormProblem("That name and recovery code don't match.") : error;
        }
        done("Your password is changed.");
      }),
      h("div", { class: "row" }, go("in", "Back to sign in"))],
  };
  return [h("article", { class: "word-page account" }, ...views[view]())];
}
function signedInView(local: Local): Child[] {
  const { name } = account()!;
  const line = h("p", { role: "status" }, STATUS[accountStatus()]);
  document.addEventListener("account", function refresh() {
    if (!line.isConnected) return document.removeEventListener("account", refresh);
    if (accountStatus() === "expired" || !account()) return local.redraw();
    line.textContent = STATUS[accountStatus()];
  });
  const leave = async () => {
    if (!unsaved && !(await allSaved())) {
      unsaved = true;
      return local.redraw();
    }
    unsaved = false;
    await signOut();
    await local.clear();
    notify("You're signed out, and your words are off this device.");
    local.redraw();
  };
  return [h("article", { class: "word-page account" },
    h("h1", {}, name), line,
    unsaved && h("p", { class: "verdict bad" }, "Some changes haven't reached your account. If you sign out now, they are lost."),
    h("div", { class: "play" }, h("button", { type: "button", class: "action", click: (event) => { (event.currentTarget as HTMLButtonElement).disabled = true; void leave(); } }, unsaved ? "Sign out anyway" : "Sign out")),
    h("details", {}, h("summary", {}, h("strong", {}, "Change password")),
      form([field({ id: "current", label: "Current password", autocomplete: "current-password" }),
        field({ id: "password", label: "New password", autocomplete: "new-password", help: "Other devices will have to sign in again." }),
        field({ id: "again", label: "New password again", autocomplete: "new-password" })], "Change password", async (value) => {
        checkNew(name, value("password"), value("again"));
        code = await changePassword(value("current"), value("password"));
        local.redraw();
      })),
    h("details", {}, h("summary", {}, h("strong", {}, "Get a new recovery code")),
      form([field({ id: "current", label: "Password", autocomplete: "current-password", help: "The old code stops working, and other devices will have to sign in again." })], "Get a new code", async (value) => {
        code = await changePassword(value("current"), value("current"));
        local.redraw();
      })),
    h("details", {}, h("summary", {}, h("strong", {}, "Delete account")),
      h("p", {}, "This erases your account and everything saved in it, for good. What is on this device stays here."),
      form([field({ id: "current", label: "Password", autocomplete: "current-password" })], "Delete my account", async (value) => {
        await deleteAccount(value("current"));
        notify("Your account is deleted.");
        local.redraw();
      }, true)))];
}

export function accountView(local: Local): Child[] {
  if (code) return codeView(local.redraw);
  if (!accountsOffered().accounts) return [h("article", { class: "word-page account" }, h("h1", {}, "Accounts"), h("p", {}, "This site doesn't have accounts yet. Your words are kept on this device."))];
  return account() && accountStatus() !== "expired" ? signedInView(local) : signedOutView(local);
}
