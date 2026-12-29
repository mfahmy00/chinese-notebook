import { LONGEST_FEEDBACK } from "../src/prompts.ts";
import { h } from "./parts.ts";
import { addWish } from "./prefs.ts";

/** Common complaints, written so they also make sense as a lasting wish. Tapping one fills the box, to be sent or changed. */
const STARTERS = {
  "Sounds stiff": "Say it the way people really talk. It sounded stiff or translated.",
  "Not what I meant": "That isn't what I meant. I meant: ",
  "Too formal": "Use casual, everyday Chinese.",
  "Too hard": "Use simpler words. I'm still learning.",
  "Taiwan usage": "Use the words people use in Taiwan.",
  "Explain more": "Explain the grammar in more detail: ",
};

/** Under every AI answer: say what's wrong, get a better one, and if you like, have it remembered. */
export function feedbackBox(send: (feedback: string) => void, remembered: () => void): HTMLElement {
  const text = h("textarea", { rows: "3", maxlength: String(LONGEST_FEEDBACK), "aria-label": "What should be different?", placeholder: "What should be different? You can also ask a question." }) as HTMLTextAreaElement;
  const keep = h("input", { type: "checkbox" }) as HTMLInputElement;
  const submit = (event: Event) => {
    event.preventDefault();
    const said = text.value.trim();
    if (!said) return text.focus();
    if (keep.checked) {
      addWish(said);
      remembered();
    }
    send(said);
  };
  return h("details", { class: "feedback" },
    h("summary", {}, "Not happy with this answer?"),
    h("form", { submit },
      h("div", { class: "chips" }, ...Object.entries(STARTERS).map(([label, full]) =>
        h("button", { type: "button", class: "chip", click: () => { text.value = full; text.focus(); } }, label))),
      text,
      h("label", { class: "choice" }, keep, h("span", {}, "Remember this for future answers")),
      h("button", { type: "submit", class: "action" }, "Get a better answer"),
      h("small", {}, "This asks the AI again, so it uses a little credit.")));
}
