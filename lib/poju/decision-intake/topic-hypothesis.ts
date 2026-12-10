/**
 * H4-R1 / H4-R1-FU1 — Primary Topic Hypothesis validation + non-authoritative
 * reassessment proposal.
 *
 * Model topic suggestions are never Blueprint authority. DIR/DDR and legal
 * Topic Codes come only from the Active Topic Applicability Catalog (runtime).
 * Fail-soft: invalid / missing hypothesis must not fail Primary natural reply
 * or formal-ask parse.
 *
 * FU1: formal Blueprint topic packs are reverse-mapped from Blueprint.dir_ids
 * via Catalog — never from topic_tags alone (tags ≠ formal scope).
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

/**
 * Known production pack codes (documentation / static typing aid only).
 * MUST NOT participate in runtime legality checks — Active Catalog rules are SSOT.
 */
export const CATALOG_TOPIC_PACK_CODES = [
  "career",
  "entrepreneurship",
  "relationship",
  "relocation",
  "education",
] as const;

/** Runtime topic pack code = Catalog rule.topic_code (string; Catalog is SSOT). */
export type CatalogTopicPackCode = string;

export type TopicHypothesisConfidence = "high" | "medium" | "low";

/** H5-R3: Primary stakeholder materiality. Missing / unknown → uncertain. */
export const STAKEHOLDER_RELEVANCE_VALUES = [
  "material",
  "not_material",
  "uncertain",
] as const;

export type StakeholderRelevance = (typeof STAKEHOLDER_RELEVANCE_VALUES)[number];

export function normalizeStakeholderRelevance(raw: unknown): StakeholderRelevance {
  if (raw === "material" || raw === "not_material" || raw === "uncertain") return raw;
  return "uncertain";
}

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
  /**
   * H5-R3: whether other parties materially change this decision.
   * Missing or unrecognized values are uncertain (does not add DIR-STAKEHOLDERS).
   */
  stakeholder_relevance: StakeholderRelevance;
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
  /** Formal packs reverse-mapped from Blueprint.dir_ids ∩ Catalog (not topic_tags). */
  blueprint_pack_topic_codes: CatalogTopicPackCode[];
};

export type FormalBlueprintTopicPacksResult =
  | { ok: true; codes: CatalogTopicPackCode[] }
  | { ok: false; reason: string };

/**
 * @deprecated Do not use for runtime legality. Catalog rules are the only SSOT.
 * Kept as a static-type helper for known production pack names in docs/tests.
 */
export function isCatalogTopicPackCode(
  value: string | null | undefined,
): value is (typeof CATALOG_TOPIC_PACK_CODES)[number] {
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

/** Legal Topic Codes = distinct topic_code values from loaded Catalog rules. */
function legalCodesFromRules(
  rules: readonly TopicApplicabilityRuleDefinition[],
): Set<string> {
  const out = new Set<string>();
  for (const rule of rules) {
    const code = typeof rule.topic_code === "string" ? rule.topic_code.trim() : "";
    if (code) out.add(code);
  }
  return out;
}

function resolveCatalogLoad(
  override?: TopicApplicabilityLoadResult,
): TopicApplicabilityLoadResult {
  return (
    override ?? loadTopicApplicability(ACTIVE_TOPIC_APPLICABILITY_VERSION)
  );
}

/**
 * Map pack codes → Catalog target DIR ids (union, deduped, stable by rule order).
 * Matching uses Catalog rule.topic_code only — no hardcoded allowlist.
 */
export function topicPackDirUnion(
  codes: readonly string[],
  rules: readonly TopicApplicabilityRuleDefinition[],
): string[] {
  const want = new Set(codes.filter((c) => typeof c === "string" && c.trim()));
  const dirs: string[] = [];
  const seen = new Set<string>();
  for (const rule of rules) {
    if (!want.has(rule.topic_code)) continue;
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
    stakeholder_relevance: "uncertain",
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
 * Runtime legality comes solely from Active Catalog rules.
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

  const load = resolveCatalogLoad(opts?.catalogLoad);
  if (!load.ok) {
    return emptyHypothesis("catalog_unavailable", {
      catalog_ok: false,
      rejected_topic_codes: rejected,
      evidence_summary: asTrimmedString(o.evidence_summary, 400),
      confidence: normalizeConfidence(o.confidence),
      stakeholder_relevance: normalizeStakeholderRelevance(o.stakeholder_relevance),
    });
  }

  const legal = legalCodesFromRules(load.rules);
  const maxSecondary = Math.max(legal.size, 1);

  let primary: CatalogTopicPackCode | null = null;
  const primaryRaw = o.primary_topic_code;
  if (primaryRaw === null || primaryRaw === undefined || primaryRaw === "") {
    primary = null;
  } else if (typeof primaryRaw === "string") {
    const p = primaryRaw.trim();
    if (p && legal.has(p)) primary = p;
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
    if (legal.has(code)) {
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
  const stakeholder_relevance = normalizeStakeholderRelevance(o.stakeholder_relevance);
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
    stakeholder_relevance,
    validated_topic_codes: validated,
    topic_proposal_dir_ids,
    rejected_topic_codes: rejected,
    catalog_ok: true,
    status,
  };
}

/**
 * Formal Topic Packs currently in Blueprint scope.
 *
 * Authority: Blueprint.dir_ids ∩ Active Catalog target_dir_id → topic_code.
 * NOT Blueprint.topic_tags (tags are classifier notes; PRIMARY_ORDER may have
 * seeded only one pack into formal DIR scope).
 *
 * Fail-closed when Blueprint is missing or Catalog cannot load.
 * Empty codes (ok:true) when page_07 off, starter_fallback scope, or no
 * Catalog Topic DIRs present in dir_ids — never treat missing Blueprint as [].
 */
export function formalBlueprintTopicPackCodes(
  blueprint: DecisionBlueprint | null | undefined,
  opts?: { catalogLoad?: TopicApplicabilityLoadResult },
): FormalBlueprintTopicPacksResult {
  // Missing Blueprint ≠ empty formal packs — cannot compare for reassessment.
  if (blueprint === null || blueprint === undefined) {
    return { ok: false, reason: "blueprint_unavailable" };
  }

  const load = resolveCatalogLoad(opts?.catalogLoad);
  if (!load.ok) {
    return { ok: false, reason: "topic_catalog_unavailable" };
  }

  // No page-07 topic activation → no formal Topic Packs (tags alone insufficient).
  if (blueprint.page_07_emit !== true) {
    return { ok: true, codes: [] };
  }

  // Starter fallback is not Catalog-authorized formal topic scope.
  if (blueprint.scope_source === "starter_fallback") {
    return { ok: true, codes: [] };
  }

  const formalDirs = new Set(
    (blueprint.dir_ids ?? []).filter(
      (id): id is string => typeof id === "string" && id.trim().length > 0,
    ),
  );

  const codes: CatalogTopicPackCode[] = [];
  const seen = new Set<string>();
  for (const rule of load.rules) {
    if (!formalDirs.has(rule.target_dir_id)) continue;
    const code =
      typeof rule.topic_code === "string" ? rule.topic_code.trim() : "";
    if (!code || seen.has(code)) continue;
    seen.add(code);
    codes.push(code);
  }
  return { ok: true, codes };
}

/**
 * @deprecated Use formalBlueprintTopicPackCodes. Returns [] on catalog failure
 * (callers that need fail-closed must use formalBlueprintTopicPackCodes).
 */
export function blueprintPackTopicCodes(
  blueprint: DecisionBlueprint | null | undefined,
  opts?: { catalogLoad?: TopicApplicabilityLoadResult },
): CatalogTopicPackCode[] {
  const r = formalBlueprintTopicPackCodes(blueprint, opts);
  return r.ok ? r.codes : [];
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
 * Compares hypothesis packs vs formal DIR-derived packs (not topic_tags).
 */
export function evaluateTopicReassessmentProposal(input: {
  topic_reassessment_required: boolean;
  hypothesis: ValidatedTopicHypothesis;
  blueprint: DecisionBlueprint | null | undefined;
  catalogLoad?: TopicApplicabilityLoadResult;
}): TopicReassessmentProposal {
  const formal = formalBlueprintTopicPackCodes(input.blueprint, {
    catalogLoad: input.catalogLoad,
  });
  const blueprint_pack_topic_codes = formal.ok ? formal.codes : [];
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
  if (!formal.ok) {
    return {
      ...base,
      is_effective_proposal: false,
      reason: formal.reason,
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
    sameCodeSet(input.hypothesis.validated_topic_codes, blueprint_pack_topic_codes)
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
            catalogLoad: input.catalogLoad,
          })
        : null,
    };
  }
  const proposal = evaluateTopicReassessmentProposal({
    topic_reassessment_required: input.topic_reassessment_required,
    hypothesis,
    blueprint: input.blueprint,
    catalogLoad: input.catalogLoad,
  });
  return {
    topic_hypothesis: hypothesis,
    topic_reassessment_proposal: proposal,
  };
}
