/**
 * Pure extraction of composer reply chips from visible chat messages.
 * Used by POJUChatUI — keep logic identical so offline tests exercise production.
 */

export type ComposerOptionMessage = {
  role: string;
  is_rejected?: boolean;
  options?: string[] | null;
  meta?: {
    options_consumed?: boolean;
    conversation_provenance?: { kind?: string } | string | null;
    [key: string]: unknown;
  } | null;
};

export type DeriveActiveComposerOptionsInput = {
  visibleMessages: readonly ComposerOptionMessage[];
  composerLocked: boolean;
  sending: boolean;
  understandingGatePending: boolean;
  deliveryConfirmPending: boolean;
  understandingGateLabel?: string;
  deliveryConfirmLabel?: string;
  /** When true, filter options matching dyadGateMatch. */
  dyadGateLocked?: boolean;
  dyadGateMatch?: (option: string) => boolean;
  isWelcomeHeroMessage?: (m: ComposerOptionMessage) => boolean;
};

export type ComposerOptionsDiag = {
  stage:
    | "composer_locked"
    | "understanding_gate"
    | "delivery_confirm"
    | "no_window_options"
    | "options_consumed"
    | "too_few_after_clean"
    | "active";
  raw_options_count: number;
  cleaned_options_count: number;
  /** First stage where count became 0 / suppressed (privacy-safe). */
  first_zero_reason: string | null;
};

function provenanceKind(
  meta: ComposerOptionMessage["meta"],
): string | null {
  const p = meta?.conversation_provenance;
  if (!p) return null;
  if (typeof p === "string") return p;
  if (typeof p === "object" && typeof p.kind === "string") return p.kind;
  return null;
}

function cleanedOptions(
  options: readonly string[] | null | undefined,
): string[] {
  if (!Array.isArray(options)) return [];
  return options
    .map((s) => (typeof s === "string" ? s.trim() : ""))
    .filter((s) => s.length > 0 && s !== "[object Object]");
}

/**
 * Current unfinished user-reply window = messages after the last user bubble.
 * A later system_status / option-less assistant must NOT hide still-valid chips
 * from an earlier assistant in the same window. Options before the last user
 * message are outside the window (next turn / consumeReplyOptionsOnSession).
 */
function findWindowOptionSource(
  visible: readonly ComposerOptionMessage[],
  isWelcome: (m: ComposerOptionMessage) => boolean,
): ComposerOptionMessage | undefined {
  let lastUserIdx = -1;
  for (let i = visible.length - 1; i >= 0; i -= 1) {
    if (visible[i]!.role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  const windowStart = lastUserIdx + 1;
  let found: ComposerOptionMessage | undefined;
  for (let i = windowStart; i < visible.length; i += 1) {
    const m = visible[i]!;
    if (m.role !== "assistant" || m.is_rejected || isWelcome(m)) continue;
    if (m.meta?.options_consumed) continue;
    if (!Array.isArray(m.options) || m.options.length < 2) continue;
    // Skip pure system_status shells that somehow carry stale options.
    if (provenanceKind(m.meta) === "system_status") continue;
    const cleaned = cleanedOptions(m.options);
    if (cleaned.length >= 2) found = m;
  }
  return found;
}

/**
 * Derive active composer options from the current user-reply window.
 * Formal-ask authorization is NOT required for chips — validated Primary
 * suggested_replies may display even when formal_question was rejected.
 */
export function deriveActiveComposerOptions(
  input: DeriveActiveComposerOptionsInput,
): string[] | undefined {
  return deriveActiveComposerOptionsWithDiag(input).options;
}

/** Same as deriveActiveComposerOptions plus privacy-safe stage diagnostics. */
export function deriveActiveComposerOptionsWithDiag(
  input: DeriveActiveComposerOptionsInput,
): { options: string[] | undefined; diag: ComposerOptionsDiag } {
  const empty = (
    stage: ComposerOptionsDiag["stage"],
    reason: string,
  ): { options: undefined; diag: ComposerOptionsDiag } => ({
    options: undefined,
    diag: {
      stage,
      raw_options_count: 0,
      cleaned_options_count: 0,
      first_zero_reason: reason,
    },
  });

  if (input.composerLocked || input.sending) {
    return empty("composer_locked", "composer_locked_or_sending");
  }
  if (input.understandingGatePending) {
    const label = input.understandingGateLabel?.trim();
    return {
      options: label ? [label] : undefined,
      diag: {
        stage: "understanding_gate",
        raw_options_count: label ? 1 : 0,
        cleaned_options_count: label ? 1 : 0,
        first_zero_reason: label ? null : "understanding_gate_no_label",
      },
    };
  }
  if (input.deliveryConfirmPending) {
    const label = input.deliveryConfirmLabel?.trim();
    return {
      options: label ? [label] : undefined,
      diag: {
        stage: "delivery_confirm",
        raw_options_count: label ? 1 : 0,
        cleaned_options_count: label ? 1 : 0,
        first_zero_reason: label ? null : "delivery_confirm_no_label",
      },
    };
  }

  const isWelcome = input.isWelcomeHeroMessage ?? (() => false);
  const source = findWindowOptionSource(input.visibleMessages, isWelcome);
  if (!source) {
    return empty("no_window_options", "no_unconsumed_options_in_reply_window");
  }
  if (source.meta?.options_consumed) {
    return empty("options_consumed", "options_consumed");
  }
  const rawCount = Array.isArray(source.options) ? source.options.length : 0;
  const cleaned = cleanedOptions(source.options);
  const withoutDyad =
    input.dyadGateLocked && input.dyadGateMatch
      ? cleaned.filter((o) => !input.dyadGateMatch!(o))
      : cleaned;
  if (withoutDyad.length < 2) {
    return {
      options: undefined,
      diag: {
        stage: "too_few_after_clean",
        raw_options_count: rawCount,
        cleaned_options_count: withoutDyad.length,
        first_zero_reason: "fewer_than_2_after_clean_or_dyad_filter",
      },
    };
  }
  const sliced = withoutDyad.slice(0, 3);
  return {
    options: sliced,
    diag: {
      stage: "active",
      raw_options_count: rawCount,
      cleaned_options_count: sliced.length,
      first_zero_reason: null,
    },
  };
}
