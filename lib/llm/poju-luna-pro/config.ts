/**
 * Shared production GPT-6 Luna Pro model + provider allowlist.
 * Q&A and report pages share this; LAB stays off this path unless opted in.
 */

export const POJU_LUNA_PRO_MODEL = "openai/gpt-6-luna-pro" as const;

export const POJU_LUNA_PRO_REASONING_SUMMARY = "auto" as const;

export const POJU_LUNA_PRO_POLICY_VERSION = "luna-pro-routing-1" as const;

export const POJU_LUNA_PRO_PROVIDER_ORDER = ["azure", "openai"] as const;

export type PojuLunaProProviderSlug = (typeof POJU_LUNA_PRO_PROVIDER_ORDER)[number];

export type PojuLunaProReasoningEffort = "high" | "xhigh";

/** Env override must stay exactly openai/gpt-6-luna-pro. */
export function resolvePojuLunaProModel(): string {
  const env =
    process.env.POJU_CHAT_OPENROUTER_MODEL?.trim() ||
    process.env.POJU_LUNA_PRO_OPENROUTER_MODEL?.trim();
  if (env && env === POJU_LUNA_PRO_MODEL) return env;
  if (env && env !== POJU_LUNA_PRO_MODEL) {
    console.warn(
      `[poju-luna-pro] ignoring model override=${env}; forcing ${POJU_LUNA_PRO_MODEL}`,
    );
  }
  return POJU_LUNA_PRO_MODEL;
}

export function isPojuLunaProProviderSlug(
  value: string | null | undefined,
): value is PojuLunaProProviderSlug {
  if (!value?.trim()) return false;
  const v = value.trim().toLowerCase();
  return (POJU_LUNA_PRO_PROVIDER_ORDER as readonly string[]).includes(v);
}
