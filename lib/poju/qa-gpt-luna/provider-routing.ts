/**
 * Q&A-only OpenRouter provider routing for GPT-6 Luna.
 * Preferred provider may lead `order`, but the other two always remain
 * fallible alternatives (`allow_fallbacks: true`). Never hard-lock.
 */

import {
  isPojuQaProviderSlug,
  POJU_QA_PROVIDER_ORDER,
  type PojuQaProviderSlug,
} from "@/lib/poju/qa-gpt-luna/config";

function normalizePreferred(preferred?: string | null): PojuQaProviderSlug | null {
  if (!preferred?.trim()) return null;
  const raw = preferred.trim().toLowerCase();
  // Accept display names / aliases from prior OpenRouter responses.
  if (raw === "google" || raw === "vertex" || raw.includes("vertex")) return "google-vertex";
  if (raw === "amazon" || raw.includes("bedrock")) return "amazon-bedrock";
  if (raw === "openai" || raw.includes("openai")) return "openai";
  return isPojuQaProviderSlug(raw) ? raw : null;
}

/** Build provider body: order (preferred first) + only + allow_fallbacks. */
export function openRouterQaProviderExtras(opts?: {
  preferredProvider?: string | null;
}): {
  order: PojuQaProviderSlug[];
  only: PojuQaProviderSlug[];
  allow_fallbacks: true;
} {
  const preferred = normalizePreferred(opts?.preferredProvider);
  const rest = POJU_QA_PROVIDER_ORDER.filter((p) => p !== preferred);
  const order: PojuQaProviderSlug[] = preferred ? [preferred, ...rest] : [...POJU_QA_PROVIDER_ORDER];
  return {
    order,
    only: [...POJU_QA_PROVIDER_ORDER],
    allow_fallbacks: true,
  };
}

/** Map a served OpenRouter provider label onto our Q&A slug allowlist. */
export function normalizeQaServedProvider(
  served: string | null | undefined,
): PojuQaProviderSlug | null {
  return normalizePreferred(served);
}
