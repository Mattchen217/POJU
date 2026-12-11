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
      language_review?: string;
    }>;
    total_cases?: number;
    harness_ok?: number;
    semantic_failed?: number;
    transport_blocked?: number;
    not_run?: number;
  };
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    entries?: LanguageReviewEntry[];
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
    }
  > = {};
  for (const c of cases) evidence_by_id[c.case_id] = c;

  const entries = (manifest.entries ?? []).filter(
    (e) => e.language_review === "pending" || e.language_review === "pass" || e.language_review === "fail",
  ) as LanguageReviewEntry[];

  // Manifest may include n/a rows for transport/not_run — exclude from pass set,
  // but finalize still requires manifest coverage of every evidence case_id.
  const allManifest = (manifest.entries ?? []) as Array<
    LanguageReviewEntry & { language_review: string }
  >;
  const result = finalizeLanguageReview({
    evidence_case_ids,
    evidence_by_id,
    manifest_entries: allManifest.map((e) => ({
      case_id: e.case_id,
      language_review:
        e.language_review === "pass" || e.language_review === "fail"
          ? e.language_review
          : "pending",
      notes: e.notes,
      checks: e.checks,
    })),
  });

  // transport / not_run must not be counted as language pass eligibility.
  const executable = cases.filter(
    (c) =>
      c.outcome !== "transport_blocked" &&
      c.outcome !== "not_run" &&
      c.outcome !== "blocked_missing_key",
  );
  const executablePass = entries.filter(
    (e) =>
      e.language_review === "pass" &&
      executable.some((c) => c.case_id === e.case_id),
  ).length;

  const harnessComplete =
    (summary.harness_ok ?? 0) === (summary.total_cases ?? -1) &&
    (summary.semantic_failed ?? 1) === 0 &&
    (summary.transport_blocked ?? 1) === 0 &&
    (summary.not_run ?? 1) === 0;

  const verdict =
    result.verdict === "PASS" &&
    harnessComplete &&
    executablePass === executable.length &&
    executable.length === (summary.total_cases ?? 0)
      ? "PASS"
      : "NOT PASS";

  const out = {
    schema: "di21-h-h5-r4-language-review-verdict/v1",
    finished_at: new Date().toISOString(),
    verdict,
    harness_complete: harnessComplete,
    language_finalize: result,
    executable_cases: executable.length,
    executable_language_pass: executablePass,
    note:
      verdict === "PASS"
        ? "All 57 harness + language reviews passed."
        : "H5-R4 remains NOT PASS until Live completes and every executable case has language_review=pass.",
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
