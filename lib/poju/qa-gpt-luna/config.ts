/**
 * Production POJU Q&A (chat) model — GPT-6 Luna only.
 * Do not reuse for LAB, delivery pages, or Inngest batches.
 */

export const POJU_QA_GPT_LUNA_MODEL = "openai/gpt-6-luna" as const;

/** Env override must still be GPT-6 Luna (not -pro / not other families). */
export function resolvePojuQaGptLunaModel(): string {
  const env = process.env.POJU_CHAT_OPENROUTER_MODEL?.trim();
  if (env && env === POJU_QA_GPT_LUNA_MODEL) return env;
  if (env && env !== POJU_QA_GPT_LUNA_MODEL) {
    console.warn(
      `[poju-qa-gpt-luna] ignoring POJU_CHAT_OPENROUTER_MODEL=${env}; forcing ${POJU_QA_GPT_LUNA_MODEL}`,
    );
  }
  return POJU_QA_GPT_LUNA_MODEL;
}

export const POJU_QA_PROVIDER_ORDER = [
  "google-vertex",
  "openai",
  "amazon-bedrock",
] as const;

export type PojuQaProviderSlug = (typeof POJU_QA_PROVIDER_ORDER)[number];

export const POJU_QA_REASONING_EFFORT = "high" as const;
export const POJU_QA_REASONING_SUMMARY = "auto" as const;

export function isPojuQaProviderSlug(value: string | null | undefined): value is PojuQaProviderSlug {
  if (!value?.trim()) return false;
  const v = value.trim().toLowerCase();
  return (POJU_QA_PROVIDER_ORDER as readonly string[]).includes(v);
}
