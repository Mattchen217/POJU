/**
 * Production Luna Pro provider routing: Azure → OpenAI only.
 * Preferred provider may lead order; never expand beyond the two slugs.
 */

import {
  isPojuLunaProProviderSlug,
  POJU_LUNA_PRO_PROVIDER_ORDER,
  type PojuLunaProProviderSlug,
} from "@/lib/llm/poju-luna-pro/config";

function normalizePreferred(
  preferred?: string | null,
): PojuLunaProProviderSlug | null {
  if (!preferred?.trim()) return null;
  const raw = preferred.trim().toLowerCase();
  if (raw === "azure" || raw.includes("azure")) return "azure";
  if (raw === "openai" || raw.includes("openai")) return "openai";
  // Reject Vertex / Bedrock / others — do not map them into allowlist.
  if (raw.includes("vertex") || raw.includes("bedrock") || raw.includes("google")) {
    return null;
  }
  return isPojuLunaProProviderSlug(raw) ? raw : null;
}

/**
 * OpenRouter provider body.
 * `only` + fixed order keeps Azure/OpenAI exclusive.
 * `allow_fallbacks: false` matches product lock (no third-party spill).
 * Preferred merely reorders within the two.
 */
export function openRouterLunaProProviderExtras(opts?: {
  preferredProvider?: string | null;
}): {
  order: PojuLunaProProviderSlug[];
  only: PojuLunaProProviderSlug[];
  allow_fallbacks: false;
} {
  const preferred = normalizePreferred(opts?.preferredProvider);
  const rest = POJU_LUNA_PRO_PROVIDER_ORDER.filter((p) => p !== preferred);
  const order: PojuLunaProProviderSlug[] = preferred
    ? [preferred, ...rest]
    : [...POJU_LUNA_PRO_PROVIDER_ORDER];
  return {
    order,
    only: [...POJU_LUNA_PRO_PROVIDER_ORDER],
    allow_fallbacks: false,
  };
}

/** Map served label → allowlist slug, else null (caller logs provider_unknown). */
export function normalizeLunaProServedProvider(
  served: string | null | undefined,
): PojuLunaProProviderSlug | null {
  return normalizePreferred(served);
}

export function resolveLunaProProviderActual(
  served: string | null | undefined,
): PojuLunaProProviderSlug | "provider_unknown" {
  return normalizeLunaProServedProvider(served) ?? "provider_unknown";
}
