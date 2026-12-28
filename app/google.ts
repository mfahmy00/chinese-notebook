// The free translator. The site's owner supplies the Google key on the server, so nobody using the app needs one.
import { AiProblem } from "./ai.ts";

const ADDRESS = "api/translate";
let available = false;

/** Asks once whether this site offers it. A copy of the app hosted without it simply doesn't. */
export async function findGoogle(): Promise<boolean> {
  try {
    const response = await fetch(ADDRESS);
    available = response.ok && (await response.json()).google === true;
  } catch {
    available = false;
  }
  return available;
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
