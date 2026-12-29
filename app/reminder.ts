// A daily study reminder on this device. The server only knows when to wake it. What the reminder says comes from a note left here.
import type { Notebook } from "../src/notebook.ts";
import { type Child, h, notify } from "./parts.ts";
import { onApplePhone, onHomeScreen } from "./phone.ts";
import { NO_LIMIT, prefs } from "./prefs.ts";

const ADDRESS = "api/reminder";
const KEY = "chinese-notebook-reminder";
/** Where the service worker looks for the note. */
const NOTE = "chinese-notebook-reminder";
const USUAL_TIME = "19:00";

/** `told` is the last day the server heard that something was studied, and `sent` the last day it was given this device's details. */
type Reminder = { time: string; endpoint: string; told?: string; sent?: string };
const reminder = (): Reminder | null => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return typeof saved?.time === "string" && typeof saved?.endpoint === "string" ? saved : null;
  } catch {
    return null;
  }
};
const keep = (change: Partial<Reminder>) => localStorage.setItem(KEY, JSON.stringify({ ...reminder(), ...change }));

const possible = import.meta.env.PROD && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
/** The site's key. Null until it answers, or when this copy of the app is hosted without reminders. */
let siteKey: string | null = null;
export const remindersOff = () => Boolean(siteKey) && (possible || needsHomeScreen()) && !reminder();
const needsHomeScreen = () => onApplePhone && !onHomeScreen && !possible;

class ReminderProblem extends Error {}
const BLOCKED = () => new ReminderProblem(onApplePhone ? "Notifications are turned off for this app. Turn them on in the Settings app, under Notifications, 生字簿."
  : "Notifications are blocked for this site. Allow them in your browser's settings for this site, then try again.");

async function call(method: string, path: string, body: object): Promise<void> {
  let response: Response;
  try {
    response = await fetch(ADDRESS + path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new ReminderProblem("The site can't be reached. Check your connection and try again.");
  }
  if (response.ok) return;
  const { problem, code, reason } = await response.json().catch(() => ({}));
  if (problem === "push") throw new ReminderProblem(`Your device's notification service didn't take it (${reason ?? `code ${code}`}). Try again in a minute.`);
  throw new ReminderProblem(response.status === 429 ? "That's a lot of tries. Wait a while, then try again."
    : response.status === 410 ? "This device stopped taking reminders. Turn them off and on again." : "The reminder couldn't be set. Try again in a minute.");
}

/** Signs this device up with its own push service. */
async function subscribe(): Promise<string> {
  const ready = await Promise.race([navigator.serviceWorker.ready, new Promise<null>((done) => setTimeout(done, 10_000, null))]);
  if (!ready) throw new ReminderProblem("The app is still being stored on this device. Try again in a minute.");
  const wanted = Uint8Array.from(atob(siteKey!.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
  let found = await ready.pushManager.getSubscription();
  const theirs = found?.options.applicationServerKey;
  if (found && theirs && String(new Uint8Array(theirs)) !== String(wanted)) {
    await found.unsubscribe();
    found = null;
  }
  try {
    found ??= await ready.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted });
  } catch {
    throw new ReminderProblem("This browser couldn't turn on notifications. Try another browser, such as Chrome, Edge, Firefox or Safari.");
  }
  return found.endpoint;
}

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const today = () => new Date().toDateString();

async function set(time: string): Promise<void> {
  const endpoint = await subscribe();
  await call("PUT", "", { endpoint, time, zone: zone() });
  keep({ time, endpoint, sent: today() });
}

/** Also when signing out, so no one is reminded of words that are no longer here. */
export async function stopReminders(): Promise<void> {
  const mine = reminder();
  localStorage.removeItem(KEY);
  if ("caches" in window) await caches.delete(NOTE).catch(() => {});
  if (!mine) return;
  // Offline, the server isn't told, but it finds out from the push service the next time.
  await call("DELETE", "", { endpoint: mine.endpoint }).catch(() => {});
  await navigator.serviceWorker?.getRegistration().then((r) => r?.pushManager.getSubscription()).then((s) => s?.unsubscribe()).catch(() => {});
}

/** Asks whether the site has reminders, and once a day makes sure this device is still signed up, in the place where it is now. */
export async function findReminders(): Promise<boolean> {
  const before = siteKey;
  try {
    const response = await fetch(ADDRESS);
    const { key } = await response.json();
    if (response.ok && typeof key === "string") siteKey = key;
  } catch { /* Offline, or hosted without them. */ }
  const mine = reminder();
  if (siteKey && mine && possible && mine.sent !== today() && Notification.permission === "granted") await set(mine.time).catch(() => {});
  return siteKey !== before;
}

let waiting = 0;
/** Leaves the note for the next reminder, and lets the server know once a day that something was studied. */
export function noteForReminder(notebook: () => Notebook): void {
  if (!reminder()) return;
  clearTimeout(waiting);
  waiting = window.setTimeout(() => void leaveNote(notebook()).catch(() => {}), 1000);
}
async function leaveNote(notebook: Notebook): Promise<void> {
  const mine = reminder();
  if (!mine) return;
  const { due, mostlyMine } = notebook.upcoming();
  const { reviews } = prefs().study;
  const note = { due, page: mostlyMine ? "today" : "flashcards", ...(reviews === NO_LIMIT ? {} : { most: reviews }) };
  await (await caches.open(NOTE)).put("note", new Response(JSON.stringify(note), { headers: { "content-type": "application/json" } }));
  const now = new Date();
  // Before 4 a.m. it is still the evening before, so that evening doesn't cancel the coming day's reminder.
  if (mine.told === today() || now.getHours() < 4) return;
  const done = (["cards", "quizzes"] as const).map((where) => notebook.doneToday(where, now));
  if (!done.some(({ fresh, reviews }) => fresh + reviews > 0)) return;
  try {
    await call("POST", "/studied", { endpoint: mine.endpoint });
  } catch (error) {
    // If the server no longer knows this device, it is signed up again the next time the app is opened.
    keep({ sent: "" });
    throw error;
  }
  keep({ told: today() });
}

/** "7:00 PM", or "19:00" where that is usual. */
const clock = (time: string) => new Date(`2026-01-01T${time}`).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** The reminder's part of the study options. */
export function reminderOptions(notebook: () => Notebook, redraw: () => void): Child[] {
  if (!siteKey) return [];
  const title = h("h2", {}, "Reminder");
  if (needsHomeScreen()) {
    return [h("section", {}, title, h("p", {}, "On an iPhone or iPad, reminders work only in the Home Screen app:"),
      h("ol", { class: "steps" },
        h("li", {}, "In Safari, tap Share, then Add to Home Screen. In newer versions of iOS, Share is behind the ••• button."),
        h("li", {}, "Open 生字簿 from your Home Screen, and come back to this page there.")))];
  }
  if (!possible) return [h("section", {}, title, h("p", { class: "quiet" }, "This browser can't show reminders. Try Chrome, Edge, Firefox or Safari."))];

  const mine = reminder();
  const time = h("input", { type: "time", id: "option-reminder", value: mine?.time ?? USUAL_TIME, required: true }) as HTMLInputElement;
  /** Runs one step with the buttons resting, and says what went wrong, if anything. */
  const doing = (step: () => Promise<string>) => async (event: Event) => {
    const buttons = (event.currentTarget as HTMLElement).closest("section")!.querySelectorAll("button");
    for (const b of buttons) b.disabled = true;
    try {
      notify(await step());
    } catch (error) {
      notify(error instanceof ReminderProblem ? error.message : "Something went wrong. Try again.");
    }
    redraw();
  };
  const button = (label: string, step: () => Promise<string>, kind = "action") => h("button", { type: "button", class: kind, click: (e) => void doing(step)(e) }, label);
  const save = async () => {
    // Asked first, straight from the tap: phones refuse the question otherwise.
    if ((await Notification.requestPermission()) !== "granted") throw BLOCKED();
    await set(time.value || USUAL_TIME);
    noteForReminder(notebook);
    return `You'll be reminded around ${clock(reminder()!.time)}.`;
  };
  const field = h("div", { class: "field" }, h("label", { for: "option-reminder" }, "Time"), time);
  if (!mine) return [h("section", {}, title, h("p", {}, "Get a notification on this device when it's time to study."), field, h("div", { class: "play" }, button("Turn on the reminder", save)))];
  if (Notification.permission === "denied") return [h("section", {}, title, h("p", {}, BLOCKED().message), button("Turn off the reminder", async () => { await stopReminders(); return "The reminder is off."; }, "link"))];
  return [h("section", {}, title,
    h("p", {}, `On: every day around ${clock(mine.time)}, on this device. If you've already studied that day, it stays quiet.`), field,
    h("div", { class: "play" }, button("Change the time", save, "action quiet-action")),
    h("div", { class: "row" },
      button("Send a test now", async () => {
        await leaveNote(notebook()).catch(() => {});
        await call("POST", "/test", { endpoint: mine.endpoint });
        return "Sent. It should appear within a few seconds.";
      }, "link"),
      button("Turn off the reminder", async () => { await stopReminders(); return "The reminder is off."; }, "link")))];
}
