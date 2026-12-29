import { AiProblem, aiSettings, type Model, MODELS, saveAiSettings, testSettings } from "./ai.ts";
import { account } from "./account.ts";
import { googleReady } from "./google.ts";
import { type Child, h } from "./parts.ts";
import { prefs, type Prefs, setPrefs } from "./prefs.ts";

const PAGE = "#settings";
export const onSettingsPage = () => location.hash === PAGE;

const COSTS: Record<Model, string> = {
  "claude-opus-5-6": "Claude Opus. Roughly 1 to 3 cents a translation.",
  "claude-haiku-5-5": "Claude Haiku. Well under a cent, but its Chinese may be less natural.",
};

export function settingsView(changed: () => void): Child[] {
  const current = aiSettings();
  const message = h("p", { class: "verdict", role: "status" });
  const say = (text: string, good: boolean) => {
    message.textContent = text;
    message.className = `verdict ${good ? "good" : "bad"}`;
  };
  const key = h("input", { type: "password", id: "ai-key", autocomplete: "off", autocapitalize: "none", spellcheck: "false", placeholder: "sk-ant-…", value: current?.key }) as HTMLInputElement;
  const models = (Object.keys(MODELS) as Model[]).map((model) =>
    h("label", { class: "choice" },
      h("input", { type: "radio", name: "model", value: model, checked: model === (current?.model ?? "claude-opus-5-6") }),
      h("span", {}, h("strong", {}, MODELS[model]), h("small", {}, COSTS[model]))));
  const submit = async (event: Event) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const button = form.querySelector<HTMLButtonElement>("button")!;
    const settings = { key: key.value.trim(), model: new FormData(form).get("model") as Model };
    if (!settings.key) return say("Paste your key first.", false);
    button.disabled = true;
    say("Checking your key…", true);
    try {
      await testSettings(settings);
      saveAiSettings(settings);
      say("AI is on. Unsorted words are being sorted now.", true);
      changed();
    } catch (error) {
      say(error instanceof AiProblem ? error.message : "Something went wrong. Try again.", false);
    }
    button.disabled = false;
  };
  const external = (href: string, text: string) => h("a", { href, target: "_blank", rel: "noopener" }, text);
  return [h("article", { class: "word-page settings" },
    h("h1", {}, "AI settings"),
    googleReady() && !current && h("p", {}, "You already have free translation from Google, with nothing to set up. AI is an optional extra, for when you want to go deeper."),
    h("p", {}, "AI translates phrases, explains grammar, writes example sentences and sorts your words. It runs on your own Claude Console account, which is separate from a claude.ai subscription, and you pay for what you use."),
    h("ol", { class: "steps" },
      h("li", {}, "Sign in at ", external("https://platform.claude.com", "platform.claude.com"), " and add a small amount of credit, such as $5."),
      h("li", {}, "Set a monthly spending limit, so a mistake can't cost much."),
      h("li", {}, "Under API keys, create a key and paste it here.")),
    h("form", { submit: (e) => void submit(e) },
      h("label", { for: "ai-key" }, h("strong", {}, "Your key")), key,
      ...models,
      h("div", { class: "play" }, h("button", { type: "submit", class: "action" }, current ? "Save" : "Turn on AI"))),
    message,
    current && h("button", { type: "button", class: "remove", click: () => { saveAiSettings(null); key.value = ""; say("AI is off, and the key is gone from this device.", true); changed(); } }, "Turn off AI and remove the key"),
    h("small", {}, account() ? "The key is kept in your account, encrypted so only you can use it, and is left out of backups. " : "The key stays on this device and is left out of backups. ", "What you translate, and the words being sorted, are sent to Anthropic, which keeps requests for 30 days.", googleReady() ? " Without AI, what you translate is sent to Google." : "")),
    wishSettings(changed), pictureSettings(changed)].filter(Boolean);
}

/** What the AI has been asked to remember. Each can be taken back. */
function wishSettings(changed: () => void): HTMLElement | null {
  if (!prefs().wishes.length) return null;
  const list = h("ul", { class: "wishes" });
  const draw = () => list.replaceChildren(...prefs().wishes.map((wish) => h("li", {}, h("span", {}, wish),
    h("button", { type: "button", class: "link", "aria-label": `Forget: ${wish}`, click: () => { setPrefs({ wishes: prefs().wishes.filter((w) => w !== wish) }); changed(); draw(); } }, "Forget"))));
  draw();
  return h("article", { class: "word-page settings" }, h("h1", {}, "What the AI remembers"), h("p", {}, "Your feedback that it follows in every answer."), list);
}

function pictureSettings(changed: () => void): HTMLElement {
  const choice = (name: keyof Pick<Prefs, "pictures" | "ownPhotos">, title: string, about: string) => {
    const box = h("input", { type: "checkbox", checked: prefs()[name], change: () => { setPrefs({ [name]: (box as HTMLInputElement).checked }); changed(); } });
    return h("label", { class: "choice" }, box, h("span", {}, h("strong", {}, title), h("small", {}, about)));
  };
  return h("article", { class: "word-page settings", id: "pictures" }, h("h1", {}, "Pictures"),
    choice("pictures", "Show pictures", "Turn this off to use less space and data. Library photos are cleared from this device, and come back if you turn it on again."),
    account() && choice("ownPhotos", "Save my own photos in my account", "So they show on all your devices. Turn this off and they stay only on the device where you added them. Photos from the library take almost no space either way."));
}
