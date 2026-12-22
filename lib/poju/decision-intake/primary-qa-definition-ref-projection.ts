/**
 * DI21 Primary USER — lossless definition-snapshot reference projection.
 *
 * Pure post-compaction transform. Replaces only exact duplicate
 * `decision_blueprint.definition_snapshot` strings with fixed refs to the
 * unchanged `decision_context.definition` strings.
 *
 * This module is offline-only in R2-A: it must not be imported by production
 * request construction, barrels, or existing compactors.
 */

const CONCRETE_EVENT_KEY = "concrete_event";
const DECISION_QUESTION_KEY = "decision_question";
const CONCRETE_EVENT_REF_PATH = "decision_context.definition.concrete_event";
const DECISION_QUESTION_REF_PATH =
  "decision_context.definition.decision_question";
const MIN_SHARE_UTF16_LENGTH = 80;

const PENDING_CONTEXT_KEYS = [
  "pending_control_context",
  "pending_answer_context",
  "conflict_clarification_context",
] as const;

const SHARE_FIELDS = [
  {
    key: CONCRETE_EVENT_KEY,
    refPath: CONCRETE_EVENT_REF_PATH,
  },
  {
    key: DECISION_QUESTION_KEY,
    refPath: DECISION_QUESTION_REF_PATH,
  },
] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isNonNegativeSafeInteger(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isPrimitiveShareString(value: unknown): value is string {
  return typeof value === "string";
}

function isNonBlankShareString(value: string): boolean {
  return /[^\s]/.test(value);
}

function pendingContextBlocksProjection(
  baseline: Readonly<Record<string, unknown>>,
): boolean {
  for (const key of PENDING_CONTEXT_KEYS) {
    if (hasOwn(baseline, key) && baseline[key] != null) {
      return true;
    }
  }
  return false;
}

function textEncoderAvailable(): boolean {
  return typeof TextEncoder === "function";
}

function isProjectionEligible(
  baseline: Readonly<Record<string, unknown>>,
): boolean {
  if (typeof baseline.init_only !== "boolean") return false;
  if (!textEncoderAvailable()) return false;
  if (pendingContextBlocksProjection(baseline)) return false;

  const dc = baseline.decision_context;
  const blueprint = baseline.decision_blueprint;
  const understanding = baseline.understanding_state;
  if (!isPlainObject(dc) || !isPlainObject(blueprint) || !isPlainObject(understanding)) {
    return false;
  }
  if (!isPlainObject(dc.definition) || !isPlainObject(blueprint.definition_snapshot)) {
    return false;
  }

  if (
    !isNonEmptyString(dc.context_id) ||
    !isNonEmptyString(blueprint.context_id) ||
    !isNonEmptyString(understanding.context_id)
  ) {
    return false;
  }
  if (
    dc.context_id !== blueprint.context_id ||
    dc.context_id !== understanding.context_id
  ) {
    return false;
  }

  if (
    !isNonNegativeSafeInteger(dc.version) ||
    !isNonNegativeSafeInteger(blueprint.blueprint_version) ||
    !isNonNegativeSafeInteger(understanding.context_version) ||
    !isNonNegativeSafeInteger(understanding.blueprint_version)
  ) {
    return false;
  }
  if (understanding.context_version !== dc.version) return false;
  if (understanding.blueprint_version !== blueprint.blueprint_version) {
    return false;
  }

  return true;
}

function candidateFieldEligible(
  current: Record<string, unknown>,
  fieldKey: typeof CONCRETE_EVENT_KEY | typeof DECISION_QUESTION_KEY,
): boolean {
  const dc = current.decision_context;
  const blueprint = current.decision_blueprint;
  if (!isPlainObject(dc) || !isPlainObject(blueprint)) return false;
  const definition = dc.definition;
  const snapshot = blueprint.definition_snapshot;
  if (!isPlainObject(definition) || !isPlainObject(snapshot)) return false;
  if (!hasOwn(definition, fieldKey) || !hasOwn(snapshot, fieldKey)) return false;

  const source = snapshot[fieldKey];
  const target = definition[fieldKey];
  if (!isPrimitiveShareString(source) || !isPrimitiveShareString(target)) {
    return false;
  }
  if (source.length < MIN_SHARE_UTF16_LENGTH || target.length < MIN_SHARE_UTF16_LENGTH) {
    return false;
  }
  if (!isNonBlankShareString(source) || !isNonBlankShareString(target)) {
    return false;
  }
  return source === target;
}

function copyOnWriteReplace(
  current: Record<string, unknown>,
  fieldKey: typeof CONCRETE_EVENT_KEY | typeof DECISION_QUESTION_KEY,
  refPath: string,
): Record<string, unknown> {
  const blueprint = current.decision_blueprint as Record<string, unknown>;
  const snapshot = blueprint.definition_snapshot as Record<string, unknown>;
  const nextSnapshot: Record<string, unknown> = {
    ...snapshot,
    [fieldKey]: { ref: refPath },
  };
  const nextBlueprint: Record<string, unknown> = {
    ...blueprint,
    definition_snapshot: nextSnapshot,
  };
  return {
    ...current,
    decision_blueprint: nextBlueprint,
  };
}

function utf8ByteLength(text: string, encoder: TextEncoder): number {
  return encoder.encode(text).length;
}

function candidateHasNetGain(
  current: Record<string, unknown>,
  candidate: Record<string, unknown>,
  encoder: TextEncoder,
): boolean {
  const currentJson = JSON.stringify(current);
  const candidateJson = JSON.stringify(candidate);
  const currentBytes = utf8ByteLength(currentJson, encoder);
  const candidateBytes = utf8ByteLength(candidateJson, encoder);
  return candidateBytes < currentBytes && candidateJson.length <= currentJson.length;
}

/**
 * Project exact definition-snapshot duplicates onto fixed DC definition refs.
 * Returns the original `baseline` reference when no candidate is accepted.
 */
export function projectPrimaryDefinitionRefs(
  baseline: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  if (!isPlainObject(baseline) || !isProjectionEligible(baseline)) {
    return baseline as Record<string, unknown>;
  }

  let encoder: TextEncoder;
  try {
    encoder = new TextEncoder();
  } catch {
    return baseline as Record<string, unknown>;
  }

  let current: Record<string, unknown> = baseline as Record<string, unknown>;
  let accepted = false;

  for (const field of SHARE_FIELDS) {
    if (!candidateFieldEligible(current, field.key)) continue;
    const candidate = copyOnWriteReplace(current, field.key, field.refPath);
    if (!candidateHasNetGain(current, candidate, encoder)) continue;
    current = candidate;
    accepted = true;
  }

  return accepted ? current : (baseline as Record<string, unknown>);
}
