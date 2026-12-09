/**
 * H4-R1 — Primary Topic Hypothesis validation + non-authoritative reassessment proposal.
 *
 * Model topic suggestions are never Blueprint authority. DIR/DDR come only from
 * Topic Applicability Catalog. Fail-soft: invalid / missing hypothesis must not
 * fail Primary natural reply or formal-ask parse.
 */

import {
  ACTIVE_TOPIC_APPLICABILITY_VERSION,
  loadTopicApplicability,
  type TopicApplicabilityLoadResult,
  type TopicApplicabilityRuleDefinition,
} from "@/lib/poju/decision-context/catalog";
import type { DecisionBlueprint } from "./types";

export type ValidateTopicHypothesisOptions = {
  /** Test-only / inject override. Production omits — uses ACTIVE Catalog load. */
  catalogLoad?: TopicApplicabilityLoadResult;
};

/** Catalog topic-pack codes only (not timing / strategic_choice / other). */
export const CATALOG_TOPIC_PACK_CODES = [
  "career",
  "entrepreneurship",
  "relationship",
  "relocation",
  "education",
] as const;

export type CatalogTopicPackCode = (typeof CATALOG_TOPIC_PACK_CODES)[number];

export type TopicHypothesisConfidence = "high" | "medium" | "low";

export type TopicHypothesisStatus =
  | "valid"
  | "empty"
  | "invalid"
  | "catalog_unavailable";

/**
 * Code-validated, non-authoritative topic hypothesis stored on Investigation Path.
 * Never writes DecisionBlueprint / page_07_emit / legal_candidates.
 */
export type ValidatedTopicHypothesis = {
  primary_topic_code: CatalogTopicPackCode | null;
  secondary_topic_codes: CatalogTopicPackCode[];
  confidence: TopicHypothesisConfidence;
  evidence_summary: string;
  /** Primary first (if any), then secondaries — stable, deduped pack codes. */
  validated_topic_codes: CatalogTopicPackCode[];
  /** Catalog DIR union for validated_topic_codes (deduped, stable rule order). */
  topic_proposal_dir_ids: string[];
  rejected_topic_codes: string[];
  catalog_ok: boolean;
  status: TopicHypothesisStatus;
};

export type TopicReassessmentProposal = {
  /** True only when code conditions for a non-authoritative reassessment are met. */
  is_effective_proposal: boolean;
  reason: string;
  validated_topic_codes: CatalogTopicPackCode[];
  topic_proposal_dir_ids: string[];
  blueprint_pack_topic_codes: CatalogTopicPackCode[];
};

export function isCatalogTopicPackCode(
  value: string | null | undefined,
): value is CatalogTopicPackCode {
  return (
    typeof value === "string" &&
    (CATALOG_TOPIC_PACK_CODES as readonly string[]).includes(value)
  );
}

function asTrimmedString(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  return raw.trim().slice(0, max);
}

function normalizeConfidence(raw: unknown): TopicHypothesisConfidence {
  if (raw === "high" || raw === "medium" || raw === "low") return raw;
  return "low";
}

function legalCodesFromRules(
  rules: readonly TopicApplicabilityRuleDefinition[],
): Set<CatalogTopicPackCode> {
  const out = new Set<CatalogTopicPackCode>();
  for (const rule of rules) {
    if (isCatalogTopicPackCode(rule.topic_code)) out.add(rule.topic_code);
  }
  return out;
}

/**
 * Map pack codes → Catalog target DIR ids (union, deduped, stable by rule order).
 */
export function topicPackDirUnion(
  codes: readonly CatalogTopicPackCode[],
  rules: readonly TopicApplicabilityRuleDefinition[],
): string[] {
  const want = new Set(codes);
  const dirs: string[] = [];
  const seen = new Set<string>();
  for (const rule of rules) {
    if (!want.has(rule.topic_code as CatalogTopicPackCode)) continue;
    if (!isCatalogTopicPackCode(rule.topic_code)) continue;
    if (seen.has(rule.target_dir_id)) continue;
    seen.add(rule.target_dir_id);
    dirs.push(rule.target_dir_id);
  }
  return dirs;
}

function emptyHypothesis(
  status: TopicHypothesisStatus,
  extras?: Partial<ValidatedTopicHypothesis>,
): ValidatedTopicHypothesis {
  return {
    primary_topic_code: null,
    secondary_topic_codes: [],
    confidence: "low",
    evidence_summary: "",
    validated_topic_codes: [],
    topic_proposal_dir_ids: [],
    rejected_topic_codes: [],
    catalog_ok: status !== "catalog_unavailable",
    status,
    ...extras,
  };
}

/**
 * Validate raw model topic_hypothesis. Never throws; never invents pack codes.
 */
export function validateTopicHypothesis(
  raw: unknown,
  opts?: ValidateTopicHypothesisOptions,
): ValidatedTopicHypothesis {
  if (raw == null) return emptyHypothesis("empty");
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return emptyHypothesis("invalid", {
      rejected_topic_codes: ["__malformed_topic_hypothesis__"],
    });
  }
  const o = raw as Record<string, unknown>;

  // Model-supplied DIR/DDR are never accepted as authority (diagnostic only).
  const rejected: string[] = [];
  if (o.proposed_dir_ids != null || o.proposed_ddr_ids != null) {
    rejected.push("__model_proposed_dir_ddr_ignored__");
  }

  const load =
    opts?.catalogLoad ??
    loadTopicApplicability(ACTIVE_TOPIC_APPLICABILITY_VERSION);
  if (!load.ok) {
    return emptyHypothesis("catalog_unavailable", {
      catalog_ok: false,
      rejected_topic_codes: rejected,
      evidence_summary: asTrimmedString(o.evidence_summary, 400),
      confidence: normalizeConfidence(o.confidence),
    });
  }

  const legal = legalCodesFromRules(load.rules);
  const maxSecondary = legal.size;

  let primary: CatalogTopicPackCode | null = null;
  const primaryRaw = o.primary_topic_code;
  if (primaryRaw === null || primaryRaw === undefined || primaryRaw === "") {
    primary = null;
  } else if (typeof primaryRaw === "string") {
    const p = primaryRaw.trim();
    if (isCatalogTopicPackCode(p) && legal.has(p)) primary = p;
    else if (p) rejected.push(p);
  } else {
    rejected.push("__invalid_primary_type__");
  }

  const secondaryRaw = Array.isArray(o.secondary_topic_codes)
    ? o.secondary_topic_codes
    : [];
  const secondary: CatalogTopicPackCode[] = [];
  const seenSecondary = new Set<string>();
  for (const item of secondaryRaw) {
    if (secondary.length >= maxSecondary) break;
    if (typeof item !== "string") {
      rejected.push("__invalid_secondary_type__");
      continue;
    }
    const code = item.trim();
    if (!code) continue;
    if (seenSecondary.has(code)) continue;
    seenSecondary.add(code);
    if (primary && code === primary) continue; // drop primary/secondary dup
    if (isCatalogTopicPackCode(code) && legal.has(code)) {
      secondary.push(code);
    } else {
      rejected.push(code);
    }
  }

  const validated: CatalogTopicPackCode[] = [];
  if (primary) validated.push(primary);
  for (const s of secondary) {
    if (!validated.includes(s)) validated.push(s);
  }

  const confidence = normalizeConfidence(o.confidence);
  const evidence_summary = asTrimmedString(o.evidence_summary, 400);
  const topic_proposal_dir_ids = topicPackDirUnion(validated, load.rules);

  const onlyIgnorableRejects =
    rejected.length > 0 &&
    rejected.every((r) => r === "__model_proposed_dir_ddr_ignored__");

  let status: TopicHypothesisStatus;
  if (validated.length > 0) {
    status = "valid";
  } else if (
    primary === null &&
    secondary.length === 0 &&
    (rejected.length === 0 || onlyIgnorableRejects)
  ) {
    status = "empty";
  } else {
    status = "invalid";
  }

  return {
    primary_topic_code: primary,
    secondary_topic_codes: secondary,
    confidence,
    evidence_summary,
    validated_topic_codes: validated,
    topic_proposal_dir_ids,
    rejected_topic_codes: rejected,
    catalog_ok: true,
    status,
  };
}

/** Pack codes currently on formal Blueprint (filters non-pack tags). */
export function blueprintPackTopicCodes(
  blueprint: DecisionBlueprint | null | undefined,
): CatalogTopicPackCode[] {
  const tags = blueprint?.topic_tags ?? [];
  const out: CatalogTopicPackCode[] = [];
  for (const t of tags) {
    if (isCatalogTopicPackCode(t) && !out.includes(t)) out.push(t);
  }
  return out;
}

function sameCodeSet(
  a: readonly CatalogTopicPackCode[],
  b: readonly CatalogTopicPackCode[],
): boolean {
  if (a.length !== b.length) return false;
  const sb = new Set(b);
  return a.every((c) => sb.has(c));
}

/**
 * Effective Topic Reassessment Proposal (non-authoritative).
 * Does not mutate Blueprint. Model flag alone is insufficient.
 */
export function evaluateTopicReassessmentProposal(input: {
  topic_reassessment_required: boolean;
  hypothesis: ValidatedTopicHypothesis;
  blueprint: DecisionBlueprint | null | undefined;
}): TopicReassessmentProposal {
  const blueprint_pack_topic_codes = blueprintPackTopicCodes(input.blueprint);
  const base = {
    validated_topic_codes: [...input.hypothesis.validated_topic_codes],
    topic_proposal_dir_ids: [...input.hypothesis.topic_proposal_dir_ids],
    blueprint_pack_topic_codes,
  };

  if (!input.topic_reassessment_required) {
    return {
      ...base,
      is_effective_proposal: false,
      reason: "topic_reassessment_not_requested",
    };
  }
  if (input.hypothesis.confidence !== "high") {
    return {
      ...base,
      is_effective_proposal: false,
      reason: `confidence_not_high:${input.hypothesis.confidence}`,
    };
  }
  if (!input.hypothesis.catalog_ok) {
    return {
      ...base,
      is_effective_proposal: false,
      reason: "topic_catalog_unavailable",
    };
  }
  if (input.hypothesis.status === "catalog_unavailable") {
    return {
      ...base,
      is_effective_proposal: false,
      reason: "topic_catalog_unavailable",
    };
  }
  if (!input.hypothesis.primary_topic_code) {
    return {
      ...base,
      is_effective_proposal: false,
      reason: "primary_topic_missing_or_illegal",
    };
  }
  if (input.hypothesis.status !== "valid") {
    return {
      ...base,
      is_effective_proposal: false,
      reason: `hypothesis_status:${input.hypothesis.status}`,
    };
  }
  if (
    sameCodeSet(
      input.hypothesis.validated_topic_codes,
      blueprint_pack_topic_codes,
    )
  ) {
    return {
      ...base,
      is_effective_proposal: false,
      reason: "topic_set_unchanged",
    };
  }
  return {
    ...base,
    is_effective_proposal: true,
    reason: "effective_topic_reassessment_proposal",
  };
}

/**
 * Fail-soft attach for parseInvestigationPath: never returns a hard parse failure.
 */
export function attachTopicHypothesisToPathFields(input: {
  rawHypothesis: unknown;
  topic_reassessment_required: boolean;
  blueprint: DecisionBlueprint | null | undefined;
  catalogLoad?: TopicApplicabilityLoadResult;
}): {
  topic_hypothesis: ValidatedTopicHypothesis | null;
  topic_reassessment_proposal: TopicReassessmentProposal | null;
} {
  const hypothesis = validateTopicHypothesis(input.rawHypothesis, {
    catalogLoad: input.catalogLoad,
  });
  if (hypothesis.status === "empty" && hypothesis.rejected_topic_codes.length === 0) {
    // Absent / empty hypothesis: no proposal object noise.
    return {
      topic_hypothesis: null,
      topic_reassessment_proposal: input.topic_reassessment_required
        ? evaluateTopicReassessmentProposal({
            topic_reassessment_required: true,
            hypothesis,
            blueprint: input.blueprint,
          })
        : null,
    };
  }
  const proposal = evaluateTopicReassessmentProposal({
    topic_reassessment_required: input.topic_reassessment_required,
    hypothesis,
    blueprint: input.blueprint,
  });
  return {
    topic_hypothesis: hypothesis,
    topic_reassessment_proposal: proposal,
  };
}
