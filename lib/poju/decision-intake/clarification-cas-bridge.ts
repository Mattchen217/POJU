/**
 * Leaf binder so server chat can load clarification CAS once (bundled `@/` import)
 * and agent can reuse it without a second `import("@/lib/...")` that would either:
 * - use webpackIgnore (breaks Vercel Node), or
 * - be followed by client webpack into lifecycle → node:crypto (breaks the build).
 *
 * Type-only reference to CAS — no runtime import of server modules here.
 */

import type * as ClarificationCas from "@/lib/poju/decision-intake/clarification-claim-cas";

export type ClarificationCasApi = {
  reserveClarificationClaimCas: typeof ClarificationCas.reserveClarificationClaimCas;
  releaseClarificationClaimCas: typeof ClarificationCas.releaseClarificationClaimCas;
};

let bound: ClarificationCasApi | null = null;

export function bindClarificationCasApi(api: ClarificationCasApi): void {
  bound = api;
}

export function getClarificationCasApi(): ClarificationCasApi {
  if (!bound) {
    throw new Error(
      "clarification_cas_unbound: authoritative chat must bindClarificationCasApi before handleUserMessage",
    );
  }
  return bound;
}

export function clearClarificationCasApiForTests(): void {
  bound = null;
}
