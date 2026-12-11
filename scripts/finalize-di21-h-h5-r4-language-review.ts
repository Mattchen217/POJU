/**
 * DI21-H H5-R4 — Language review finalize (no Live / no model calls).
 *
 * Reads existing evidence + human language-review-manifest.json and writes
 * language-review-verdict.json. Does not mutate sessions or re-run Live.
 * Requires the canonical 57-case inventory and per-case evidence files.
 *
 *   pnpm exec tsx scripts/finalize-di21-h-h5-r4-language-review.ts
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  finalizeLanguageReview,
  H5R4_CANONICAL_CASE_IDS,
  H5R4_TOTAL_CASES,
  type LanguageReviewEntry,
} from "./h5-r4-live/harness-integrity";

const EVIDENCE_DIR = join(
  process.cwd(),
  "docs/evidence/di21-h-h5-r4-multilingual-live-e2e",
);

type EvidenceRow = {
  case_id: string;
  outcome: string;
  generation_completed?: boolean;
  response_text?: string | null;
  harness_ok?: boolean;
  http_request_verified?: boolean | "not_verified";
  served_model?: string | null;
  served_provider?: string | null;
  evidence_file_ok?: boolean;
};

function coreFields(row: EvidenceRow): string {
  return JSON.stringify({
    case_id: row.case_id,
    outcome: row.outcome,
    generation_completed: row.generation_completed === true,
    harness_ok: row.harness_ok === true,
    http_request_verified: row.http_request_verified === true,
    served_model: row.served_model ?? null,
    served_provider: row.served_provider ?? null,
    response_nonempty: Boolean((row.response_text ?? "").trim()),
  });
}

function main() {
  const summaryPath = join(EVIDENCE_DIR, "summary.json");
  const manifestPath = join(EVIDENCE_DIR, "language-review-manifest.json");
  const preNotes: string[] = [];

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
    cases?: EvidenceRow[];
    total_cases?: number;
    harness_ok?: number;
    semantic_failed?: number;
    transport_blocked?: number;
    not_run?: number;
  };
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    entries?: Array<LanguageReviewEntry & { language_review: string }>;
  };

  const summaryCases = summary.cases ?? [];
  const summaryById = new Map(summaryCases.map((c) => [c.case_id, c]));
  const evidence_case_ids: string[] = [];
  const evidence_by_id: Record<string, EvidenceRow> = {};

  for (const id of H5R4_CANONICAL_CASE_IDS) {
    evidence_case_ids.push(id);
    const casePath = join(EVIDENCE_DIR, `${id}.json`);
    if (!existsSync(casePath)) {
      preNotes.push(`missing_case_file:${id}`);
      evidence_by_id[id] = {
        case_id: id,
        outcome: "not_run",
        evidence_file_ok: false,
      };
      continue;
    }
    const full = JSON.parse(readFileSync(casePath, "utf8")) as EvidenceRow;
    if (full.case_id !== id) {
      preNotes.push(`case_file_id_mismatch:${id}:got=${String(full.case_id)}`);
      evidence_by_id[id] = { ...full, case_id: id, evidence_file_ok: false };
      continue;
    }
    const summaryRow = summaryById.get(id);
    if (!summaryRow) {
      preNotes.push(`summary_missing_case:${id}`);
      evidence_by_id[id] = { ...full, evidence_file_ok: false };
      continue;
    }
    if (coreFields(summaryRow) !== coreFields(full)) {
      preNotes.push(`summary_case_file_mismatch:${id}`);
      evidence_by_id[id] = { ...full, evidence_file_ok: false };
      continue;
    }
    evidence_by_id[id] = { ...full, evidence_file_ok: true };
  }

  for (const c of summaryCases) {
    if (!(H5R4_CANONICAL_CASE_IDS as readonly string[]).includes(c.case_id)) {
      preNotes.push(`summary_extra_case:${c.case_id}`);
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

  const mergedNotes = [...preNotes, ...result.notes];
  const verdict =
    result.verdict === "PASS" && preNotes.length === 0 ? "PASS" : "NOT PASS";

  const out = {
    schema: "di21-h-h5-r4-language-review-verdict/v1",
    finished_at: new Date().toISOString(),
    verdict,
    canonical_total_cases: H5R4_TOTAL_CASES,
    language_finalize: {
      ...result,
      notes: mergedNotes,
      ok: verdict === "PASS",
      verdict,
    },
    reviewed_pass: result.reviewed_pass,
    reviewed_fail: result.reviewed_fail,
    reviewed_pending: result.reviewed_pending,
    ineligible_marked_pass: result.ineligible_marked_pass,
    failure_notes: mergedNotes,
    note:
      verdict === "PASS"
        ? "All 57 harness + language reviews passed against canonical inventory."
        : "H5-R4 remains NOT PASS until Live completes the canonical 57 cases with harness_ok + language_review=pass (reviewer, ISO-8601 TZ reviewed_at, six checks).",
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
