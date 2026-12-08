/**
 * DI21-E / FU1 — retry-only Personal Feature Analysis.
 * Authorization + rate limit run in-route (middleware excludes /api).
 * Artifact returned to originating browser only — never Session CAS write.
 */
import { handlePersonalFeatureRetryPost } from "@/lib/poju/decision-intake/personal-feature-analysis-retry-gate";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(req: Request) {
  return handlePersonalFeatureRetryPost(req);
}
