// Talks to Claude straight from the browser with the user's own key. The key is never put in a backup. If they have an account, it is kept there encrypted.
import type Anthropic from "@anthropic-ai/sdk";
import type { Prompt } from "../src/prompts.ts";

const KEY = "chinese-notebook-ai";

export const MODELS = {
  "claude-opus-5-6": "Best answers",
  "claude-haiku-5-5": "Cheapest",
} as const;
export type Model = keyof typeof MODELS;
export type Settings = { key: string; model: Model };
/** As stored, with when it was set. An empty key means AI was turned off, which another device needs to hear about too. */
export type AiRecord = Settings & { at: string };

export function aiRecord(): AiRecord | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return typeof saved?.key === "string" && saved.model in MODELS ? { key: saved.key, model: saved.model, at: saved.at ?? "" } : null;
  } catch {
    return null;
  }
}
export const aiSettings = (): Settings | null => {
  const saved = aiRecord();
  return saved?.key ? saved : null;
};
/** Takes the settings from the account if there are none here, or if they were set later. */
export function takeAiRecord(theirs: AiRecord | null): void {
  const mine = aiRecord();
  if (theirs && theirs.model in MODELS && (!mine || theirs.at > mine.at)) localStorage.setItem(KEY, JSON.stringify(theirs));
}
export const forgetAi = () => localStorage.removeItem(KEY);
export function saveAiSettings(settings: Settings | null): void {
  const record: AiRecord = { key: settings?.key ?? "", model: settings?.model ?? "claude-opus-5-6", at: new Date().toISOString() };
  localStorage.setItem(KEY, JSON.stringify(record));
}

/** A problem the user can read and act on. */
export class AiProblem extends Error {}

/** Loaded only when first needed, so the app opens as fast without AI as before. */
async function connect({ key }: Settings) {
  const sdk = await import("@anthropic-ai/sdk");
  // The key belongs to the person using this device, which is the case this option exists for.
  return { sdk, client: new sdk.default({ apiKey: key, dangerouslyAllowBrowser: true, timeout: 60_000, maxRetries: 1 }) };
}

function explain(sdk: typeof import("@anthropic-ai/sdk"), error: unknown): AiProblem {
  if (error instanceof AiProblem) return error;
  if (error instanceof sdk.AuthenticationError) return new AiProblem("Your AI key wasn't accepted. Check it in AI settings.");
  if (error instanceof sdk.PermissionDeniedError) return new AiProblem("Your AI key isn't allowed to do this. Check it in the Claude Console.");
  if (error instanceof sdk.NotFoundError) return new AiProblem("Your account can't use this AI model. Try the other one in AI settings.");
  if (error instanceof sdk.RateLimitError) return new AiProblem("The AI is busy, or your spending limit is reached. Try again in a minute.");
  // Checked before the general connection error, which it is a kind of.
  if (error instanceof sdk.APIConnectionTimeoutError) return new AiProblem("The AI took too long to answer. Try again.");
  if (error instanceof sdk.APIConnectionError) return new AiProblem("The AI can't be reached. Check your connection.");
  if (error instanceof sdk.APIError) {
    if (error.status === 402) return new AiProblem("Your AI account is out of credit. Add some in the Claude Console.");
    if ((error.status ?? 0) >= 500) return new AiProblem("The AI service is having trouble. Try again in a minute.");
    return new AiProblem(`The AI service refused the request: ${error.message}`);
  }
  return new AiProblem("Something went wrong while asking the AI. Try again.");
}

/** Sends one prompt and returns the reply's text, which still has to be checked. */
export async function askClaude(prompt: Prompt): Promise<string> {
  const settings = aiSettings();
  if (!settings) throw new AiProblem("AI isn't set up yet.");
  const { sdk, client } = await connect(settings);
  try {
    const request: Anthropic.Beta.MessageCreateParamsNonStreaming = {
      model: settings.model,
      max_tokens: 16_000,
      system: prompt.system,
      messages: [{ role: "user", content: prompt.user }],
      output_config: { effort: prompt.effort, format: { type: "json_schema", schema: prompt.schema } },
      // If a safety check wrongly stops a harmless phrase, another model answers it instead. Haiku has no such stand-in.
      ...(settings.model === "claude-opus-5-6" ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    };
    const response = await client.beta.messages.create(request);
    if (response.stop_reason === "refusal") throw new AiProblem("The AI declined to answer that. Try wording it differently.");
    if (response.stop_reason !== "end_turn") throw new AiProblem("The AI's answer was incomplete. Try again.");
    const block = response.content.findLast((b) => b.type === "text");
    if (!block) throw new AiProblem("The AI sent an empty answer. Try again.");
    return block.text;
  } catch (error) {
    throw explain(sdk, error);
  }
}

/** Checks a key by looking up the chosen model, which costs nothing. */
export async function testSettings(settings: Settings): Promise<void> {
  const { sdk, client } = await connect(settings);
  try {
    await client.models.retrieve(settings.model);
  } catch (error) {
    throw explain(sdk, error);
  }
}
