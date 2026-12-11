/**
 * DI21-H H5-R4 — Language review finalize (no Live / no model calls).
 *
 * Reads existing evidence + human language-review-manifest.json and writes
 * language-review-verdict.json. Does not mutate sessions or re-run Live.
 *
 *   pnpm exec tsx scripts/finalize-di21-h-h5-r4-language-review.ts
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  finalizeLanguageReview,
  type LanguageReviewEntry,
} from "./h5-r4-live/harness-integrity";

const EVIDENCE_DIR = join(
  process.cwd(),
  "docs/evidence/di21-h-h5-r4-multilingual-live-e2e",
);

function main() {
  const summaryPath = join(EVIDENCE_DIR, "summary.json");
  const manifestPath = join(EVIDENCE_DIR, "language-review-manifest.json");
  if (!existsSync(summaryPath)) {
    console.error("NOT RUN — missing summary.json (Live evidence required)");
    process.exit(2);
  }
  if (!existsSync(manifestPath)) {
    console.error(
      "NOT RUN — missing language-review-manifest.json (seed from Live runner)",
    );
    process.exit(2);
  }

  const summary = JSON.parse(readFileSync(summaryPath, "utf8")) as {
    cases?: Array<{
      case_id: string;
      outcome: string;
      generation_completed?: boolean;
      response_text?: string | null;
      harness_ok?: boolean;
      http_request_verified?: boolean | "not_verified";
      model_identity_ok?: boolean;
      served_model?: string | null;
      served_provider?: string | null;
      language_review?: string;
    }>;
    total_cases?: number;
    harness_ok?: number;
    semantic_failed?: number;
    transport_blocked?: number;
    not_run?: number;
  };
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    entries?: Array<LanguageReviewEntry & { language_review: string }>;
  };

  const cases = summary.cases ?? [];
  const evidence_case_ids = cases.map((c) => c.case_id);
  const evidence_by_id: Record<
    string,
    {
      outcome: string;
      generation_completed?: boolean;
      response_text?: string | null;
      harness_ok?: boolean;
      http_request_verified?: boolean | "not_verified";
      model_identity_ok?: boolean;
      served_model?: string | null;
      served_provider?: string | null;
    }
  > = {};
  for (const c of cases) {
    // Prefer per-case evidence file when present (full HTTP / model fields).
    const casePath = join(EVIDENCE_DIR, `${c.case_id}.json`);
    if (existsSync(casePath)) {
      const full = JSON.parse(readFileSync(casePath, "utf8")) as typeof c & {
        http_request_verified?: boolean | "not_verified";
        served_model?: string | null;
        served_provider?: string | null;
        harness_ok?: boolean;
      };
      evidence_by_id[c.case_id] = {
        outcome: full.outcome,
        generation_completed: full.generation_completed,
        response_text: full.response_text,
        harness_ok: full.harness_ok,
        http_request_verified: full.http_request_verified,
        served_model: full.served_model,
        served_provider: full.served_provider,
      };
    } else {
      evidence_by_id[c.case_id] = c;
    }
  }

  const allManifest = (manifest.entries ?? []) as Array<
    LanguageReviewEntry & { language_review: string }
  >;
  const result = finalizeLanguageReview({
    evidence_case_ids,
    evidence_by_id,
    summary: {
      total_cases: summary.total_cases,
      harness_ok: summary.harness_ok,
      semantic_failed: summary.semantic_failed,
      transport_blocked: summary.transport_blocked,
      not_run: summary.not_run,
    },
    manifest_entries: allManifest.map((e) => ({
      case_id: e.case_id,
      language_review:
        e.language_review === "pass" || e.language_review === "fail"
          ? e.language_review
          : "pending",
      reviewer: e.reviewer,
      reviewed_at: e.reviewed_at,
      notes: e.notes,
      checks: e.checks,
    })),
  });

  const executable = cases.filter(
    (c) =>
      c.outcome !== "transport_blocked" &&
      c.outcome !== "not_run" &&
      c.outcome !== "blocked_missing_key",
  );

  const harnessComplete =
    (summary.harness_ok ?? 0) === (summary.total_cases ?? -1) &&
    (summary.semantic_failed ?? 1) === 0 &&
    (summary.transport_blocked ?? 1) === 0 &&
    (summary.not_run ?? 1) === 0 &&
    (summary.total_cases ?? 0) === evidence_case_ids.length;

  const verdict =
    result.verdict === "PASS" && harnessComplete ? "PASS" : "NOT PASS";

  const out = {
    schema: "di21-h-h5-r4-language-review-verdict/v1",
    finished_at: new Date().toISOString(),
    verdict,
    harness_complete: harnessComplete,
    language_finalize: result,
    executable_cases: executable.length,
    reviewed_pass: result.reviewed_pass,
    reviewed_fail: result.reviewed_fail,
    reviewed_pending: result.reviewed_pending,
    ineligible_marked_pass: result.ineligible_marked_pass,
    failure_notes: result.notes,
    note:
      verdict === "PASS"
        ? "All 57 harness + language reviews passed."
        : "H5-R4 remains NOT PASS until Live completes and every executable case has language_review=pass with reviewer, reviewed_at, and all six checks true.",
  };

  writeFileSync(
    join(EVIDENCE_DIR, "language-review-verdict.json"),
    JSON.stringify(out, null, 2),
  );
  console.log(
    `\nH5-R4 language finalize: verdict=${verdict} pass=${result.reviewed_pass} fail=${result.reviewed_fail} pending=${result.reviewed_pending}\n`,
  );
  if (verdict !== "PASS") process.exit(1);
}

main();
