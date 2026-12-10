/**
 * DI21-H H5-R4-FU1 — Live E2E harness integrity helpers (offline-testable).
 * No production imports required. No keyword lexicons for semantics.
 */

export const H5R4_REQUESTED_MODEL = "openai/gpt-6-luna-pro" as const;
export const H5R4_ALLOWED_PROVIDERS = ["azure", "openai"] as const;
export const H5R4_OPENROUTER_RESPONSES_URL =
  "https://openrouter.ai/api/v1/responses" as const;
export const H5R4_STATUS_QUO_ROLE =
  "v1/dir/DIR-STATUS-QUO/role/status_quo" as const;
export const H5R4_OPTION_ROLE =
  "v1/dir/DIR-OPT-ON-TABLE/role/option" as const;

export type StrictModelCheck = {
  ok: boolean;
  reason: string;
};

/** Metadata missing ⇒ fail. Exact model match only. Provider must be azure|openai. */
export function assertStrictModelIdentity(input: {
  served_model: string | null | undefined;
  served_provider: string | null | undefined;
  requested_model?: string;
  allowed_providers?: readonly string[];
}): StrictModelCheck {
  const requested = input.requested_model ?? H5R4_REQUESTED_MODEL;
  const allowed = input.allowed_providers ?? H5R4_ALLOWED_PROVIDERS;
  const model = (input.served_model ?? "").trim();
  const providerRaw = (input.served_provider ?? "").trim().toLowerCase();
  if (!model) {
    return { ok: false, reason: "served_model_missing" };
  }
  if (model !== requested) {
    return { ok: false, reason: `served_model_mismatch:${model}` };
  }
  if (!providerRaw) {
    return { ok: false, reason: "served_provider_missing" };
  }
  const provider =
    providerRaw.includes("azure")
      ? "azure"
      : providerRaw.includes("openai")
        ? "openai"
        : providerRaw;
  if (!allowed.includes(provider)) {
    return { ok: false, reason: `served_provider_not_allowed:${providerRaw}` };
  }
  return { ok: true, reason: "ok" };
}

export type HttpRequestObservation = {
  endpoint: string;
  model: string | null;
  provider_order: string[] | null;
  provider_only: string[] | null;
  allow_fallbacks: boolean | null;
  reasoning_effort: string | null;
  store: boolean | null;
  stream: boolean | null;
  verified: boolean;
  missing_fields: string[];
};

export function inspectOpenRouterResponsesBody(
  endpoint: string,
  bodyText: string,
): HttpRequestObservation {
  const missing: string[] = [];
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(bodyText) as Record<string, unknown>;
  } catch {
    return {
      endpoint,
      model: null,
      provider_order: null,
      provider_only: null,
      allow_fallbacks: null,
      reasoning_effort: null,
      store: null,
      stream: null,
      verified: false,
      missing_fields: ["body_json"],
    };
  }
  const model = typeof parsed.model === "string" ? parsed.model : null;
  const provider =
    parsed.provider && typeof parsed.provider === "object"
      ? (parsed.provider as Record<string, unknown>)
      : null;
  const order = Array.isArray(provider?.order)
    ? (provider!.order as unknown[]).map(String)
    : null;
  const only = Array.isArray(provider?.only)
    ? (provider!.only as unknown[]).map(String)
    : null;
  const allow_fallbacks =
    typeof provider?.allow_fallbacks === "boolean"
      ? (provider!.allow_fallbacks as boolean)
      : null;
  const reasoning =
    parsed.reasoning && typeof parsed.reasoning === "object"
      ? (parsed.reasoning as Record<string, unknown>)
      : null;
  const reasoning_effort =
    typeof reasoning?.effort === "string" ? reasoning.effort : null;
  const store = typeof parsed.store === "boolean" ? parsed.store : null;
  const stream = typeof parsed.stream === "boolean" ? parsed.stream : null;

  if (endpoint !== H5R4_OPENROUTER_RESPONSES_URL) missing.push("endpoint");
  if (model !== H5R4_REQUESTED_MODEL) missing.push("model");
  if (
    !order ||
    order.length !== 2 ||
    order[0] !== "azure" ||
    order[1] !== "openai"
  ) {
    missing.push("provider.order");
  }
  if (
    !only ||
    only.length !== 2 ||
    only[0] !== "azure" ||
    only[1] !== "openai"
  ) {
    missing.push("provider.only");
  }
  if (allow_fallbacks !== false) missing.push("provider.allow_fallbacks");
  if (reasoning_effort !== "high") missing.push("reasoning.effort");
  if (store !== false) missing.push("store");
  if (stream !== true) missing.push("stream");

  return {
    endpoint,
    model,
    provider_order: order,
    provider_only: only,
    allow_fallbacks,
    reasoning_effort,
    store,
    stream,
    verified: missing.length === 0,
    missing_fields: missing,
  };
}

export type ScriptSanity = {
  script_sanity: "pass" | "warn" | "fail";
  notes: string[];
};

/** Script sanity only — never language-identity PASS for en/es/fr. */
export function languageScriptSanity(input: {
  locale: "en" | "es" | "fr" | "zh";
  response_text?: string | null;
  question_text?: string | null;
}): ScriptSanity {
  const notes: string[] = [];
  const body = `${input.response_text ?? ""} ${input.question_text ?? ""}`.trim();
  if (!body) {
    notes.push("empty_user_facing_text");
    return { script_sanity: "fail", notes };
  }
  const leak =
    /\b(pending_control_resolution|intake_protection_resolution|conflict_clarification_resolution|primary_topic_code|pending_answer_resolution)\b/.test(
      body,
    ) || /```/.test(body);
  if (leak) {
    notes.push("internal_field_or_fence_leak");
    return { script_sanity: "fail", notes };
  }
  const cjk = /[\u4e00-\u9fff]/.test(body);
  const latin = /[A-Za-zÀ-ÿ]/.test(body);
  if (input.locale === "zh") {
    if (!cjk) {
      notes.push("zh_missing_cjk_script_signal");
      return { script_sanity: "warn", notes };
    }
  } else if (!latin) {
    notes.push(`${input.locale}_missing_latin_script_signal`);
    return { script_sanity: "warn", notes };
  }
  return { script_sanity: "pass", notes };
}

export type CaseBucket =
  | "completed"
  | "semantic_failed"
  | "transport_blocked"
  | "not_run";

export function isTransportBlockError(message: string): boolean {
  return /not available in your region|openrouter_http_403|Geo Restrictions/i.test(
    message,
  );
}

/** Automated harness checks only — language identity is never auto-PASS. */
export function evaluateAutomatedHarnessOk(input: {
  semantic_ok: boolean;
  model_identity_ok: boolean;
  http_request_verified: boolean;
  primary_call_count: number;
  generation_completed: boolean;
  script_sanity: "pass" | "warn" | "fail";
}): { ok: boolean; notes: string[] } {
  const notes: string[] = [];
  if (!input.generation_completed) notes.push("generation_not_completed");
  if (!input.semantic_ok) notes.push("semantic_not_ok");
  if (!input.model_identity_ok) notes.push("model_identity_failed");
  if (!input.http_request_verified) notes.push("http_request_not_verified");
  if (input.primary_call_count !== 1) {
    notes.push(`primary_call_count=${input.primary_call_count}`);
  }
  if (input.script_sanity === "fail") notes.push("script_sanity_fail");
  // warn stays warning — does not auto-fail harness completion, does not make PASS.
  if (input.script_sanity === "warn") notes.push("script_sanity_warn");
  const hard = notes.filter((n) => n !== "script_sanity_warn");
  return { ok: hard.length === 0, notes };
}

/** Final Live PASS requires automated ok + human language_review=pass. */
export function evaluateLiveCasePass(input: {
  semantic_ok: boolean;
  model_identity_ok: boolean;
  http_request_verified: boolean;
  primary_call_count: number;
  generation_completed: boolean;
  script_sanity: "pass" | "warn" | "fail";
  language_review: "pending" | "pass" | "fail";
}): { passed: boolean; notes: string[] } {
  const auto = evaluateAutomatedHarnessOk(input);
  const notes = [...auto.notes];
  if (input.script_sanity === "warn") {
    // warn never counts as final PASS.
    if (!notes.includes("script_sanity_warn")) notes.push("script_sanity_warn");
  }
  if (input.language_review !== "pass") {
    notes.push(`language_review_${input.language_review}`);
  }
  return { passed: notes.length === 0, notes };
}

export function expectedSelectRoleCodeForStatusQuoFixture(): string {
  return H5R4_STATUS_QUO_ROLE;
}

export type TopicExpectation =
  | {
      mode: "high_confidence";
      primary_topic_code: string;
      stakeholder_relevance: "material" | "not_material" | "uncertain";
    }
  | {
      mode: "core_only_or_low";
      stakeholder_relevance?: "material" | "not_material" | "uncertain";
    };

export function evaluateTopicHypothesisResult(input: {
  expectation: TopicExpectation;
  legal_topic_codes: readonly string[];
  primary_topic_code: string | null | undefined;
  secondary_topic_codes: readonly string[] | null | undefined;
  confidence: string | null | undefined;
  stakeholder_relevance: string | null | undefined;
}): { ok: boolean; notes: string[] } {
  const notes: string[] = [];
  const legal = new Set(input.legal_topic_codes);
  const primary = input.primary_topic_code ?? null;
  const secondary = input.secondary_topic_codes ?? [];
  for (const code of secondary) {
    if (!legal.has(code)) notes.push(`illegal_secondary:${code}`);
  }
  if (primary != null && !legal.has(primary)) {
    notes.push(`illegal_primary:${primary}`);
  }
  if (input.expectation.mode === "high_confidence") {
    if (primary !== input.expectation.primary_topic_code) {
      notes.push(
        `expected_primary_${input.expectation.primary_topic_code}_got_${primary}`,
      );
    }
    if (input.confidence !== "high") {
      notes.push(`expected_confidence_high_got_${input.confidence}`);
    }
    if (
      input.stakeholder_relevance !== input.expectation.stakeholder_relevance
    ) {
      notes.push(
        `expected_stakeholder_${input.expectation.stakeholder_relevance}_got_${input.stakeholder_relevance}`,
      );
    }
  } else {
    if (primary != null && input.confidence === "high") {
      // low/core-only fixture must not claim high catalog classification unless expected.
      notes.push("core_only_fixture_claimed_high_primary");
    }
    if (
      input.expectation.stakeholder_relevance &&
      input.stakeholder_relevance !== input.expectation.stakeholder_relevance
    ) {
      notes.push(
        `expected_stakeholder_${input.expectation.stakeholder_relevance}_got_${input.stakeholder_relevance}`,
      );
    }
  }
  return { ok: notes.length === 0, notes };
}

export function redactUserFacingText(
  text: string | null | undefined,
  max = 4000,
): string {
  const t = (text ?? "").trim();
  if (!t) return "";
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

export type SummaryBuckets = {
  total_cases: number;
  completed: number;
  semantic_failed: number;
  transport_blocked: number;
  not_run: number;
  transport_blocked_cases: Array<{ case_id: string; reason: string }>;
  semantic_failures: Array<{ case_id: string; notes: string[] }>;
  not_run_cases: Array<{ case_id: string; reason: string }>;
  generation_completed: number;
  primary_invocation_count: number;
  http_request_count: number;
  successful_response_count: number;
};

export function emptySummaryBuckets(total: number): SummaryBuckets {
  return {
    total_cases: total,
    completed: 0,
    semantic_failed: 0,
    transport_blocked: 0,
    not_run: 0,
    transport_blocked_cases: [],
    semantic_failures: [],
    not_run_cases: [],
    generation_completed: 0,
    primary_invocation_count: 0,
    http_request_count: 0,
    successful_response_count: 0,
  };
}

export function recordCaseBucket(
  summary: SummaryBuckets,
  bucket: CaseBucket,
  case_id: string,
  detail: { reason?: string; notes?: string[] },
): void {
  if (bucket === "completed") {
    summary.completed += 1;
    summary.generation_completed += 1;
    return;
  }
  if (bucket === "transport_blocked") {
    summary.transport_blocked += 1;
    summary.transport_blocked_cases.push({
      case_id,
      reason: detail.reason ?? "transport_blocked",
    });
    return;
  }
  if (bucket === "not_run") {
    summary.not_run += 1;
    summary.not_run_cases.push({
      case_id,
      reason: detail.reason ?? "not_run",
    });
    return;
  }
  summary.semantic_failed += 1;
  summary.semantic_failures.push({
    case_id,
    notes: detail.notes ?? [],
  });
}
