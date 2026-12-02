/**
 * Q&A facade over shared Luna Pro production config.
 * Model is openai/gpt-6-luna-pro (Pro mode alias); effort is separate.
 */

export {
  POJU_LUNA_PRO_MODEL as POJU_QA_GPT_LUNA_MODEL,
  POJU_LUNA_PRO_PROVIDER_ORDER as POJU_QA_PROVIDER_ORDER,
  POJU_LUNA_PRO_REASONING_SUMMARY as POJU_QA_REASONING_SUMMARY,
  resolvePojuLunaProModel as resolvePojuQaGptLunaModel,
  isPojuLunaProProviderSlug as isPojuQaProviderSlug,
  type PojuLunaProProviderSlug as PojuQaProviderSlug,
} from "@/lib/llm/poju-luna-pro/config";

/** Production Q&A interview effort (Xhigh is comparison-only). */
export const POJU_QA_REASONING_EFFORT = "high" as const;
