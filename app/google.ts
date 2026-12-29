// The free translator. The site's owner supplies the Google key on the server, so nobody using the app needs one.
import { AiProblem } from "./ai.ts";

const ADDRESS = "api/translate";
const KNOWN = "chinese-notebook-google";
let available = localStorage.getItem(KNOWN) === "yes";

/**
 * Asks whether this site offers it, and tells whether that has changed. The last answer is kept, so the app knows at once when it
 * opens, and a check that fails changes nothing: a phone just waking up often has no connection for a moment.
 */
export async function findGoogle(): Promise<boolean> {
  const before = available;
  try {
    const response = await fetch(ADDRESS);
    const answer = await response.json();
    if (response.ok && typeof answer.google === "boolean") available = answer.google;
  } catch (error) {
    // A page instead of an answer means this copy of the app is hosted without it.
    if (error instanceof SyntaxError) available = false;
  }
  localStorage.setItem(KNOWN, available ? "yes" : "no");
  return available !== before;
}
export const googleReady = () => available;

const PROBLEMS: Record<string, string> = {
  limit: "The free translator has reached its limit for now. Try again tomorrow, or use your own AI key.",
  setup: "The free translator isn't set up correctly on this site.",
  input: "That is too long for the free translator. Try a shorter phrase.",
};

export async function askGoogle(text: string, to: "zh-TW" | "en"): Promise<string> {
  let response: Response;
  try {
    response = await fetch(ADDRESS, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, to }) });
  } catch {
    throw new AiProblem("The translator can't be reached. Check your connection.");
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok || typeof body.text !== "string") throw new AiProblem(PROBLEMS[body.problem] ?? "The free translator is having trouble. Try again in a minute.");
  return body.text;
}
