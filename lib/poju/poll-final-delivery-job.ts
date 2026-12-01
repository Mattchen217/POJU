import type { LLMCallDebug } from "@/lib/llm/llm-debug";
import { buildCoverAndToc } from "@/lib/llm/pro/delivery/merge-delivery-markdown";
import { deliveryEvidenceLeadLabel } from "@/lib/llm/pro/delivery/delivery-locale";
import {
  DELIVERY_BOOTSTRAP_SEGMENT,
  DELIVERY_CLOSING_SEGMENT,
  DELIVERY_TRANSITION_KEYS,
  type DeliverySegmentKey,
} from "@/lib/llm/pro/delivery/delivery-schema";
import {
  isDeliveryBudgetExhaustedReason,
  PRODUCTION_V3_POLL_MAX_MS,
} from "@/lib/llm/pro/delivery/delivery-retry-policy";
import { isProductionV3ClosedFailure } from "@/lib/llm/pro/delivery/pipeline-v3/flag";
import type { PojuXhighJob, PojuXhighJobFailureReason } from "@/lib/poju/xhigh-job-types";
import { XHIGH_JOB_POLL_INTERVAL_MS } from "@/lib/poju/poll-segment2-xhigh-job";

/**
 * Stay open through the shelf-tail grace. The server still stops a mid-book
 * job at 120m; this only keeps the tab attached while assemble/finalize runs.
 */
export const FINAL_DELIVERY_POLL_MAX_MS = PRODUCTION_V3_POLL_MAX_MS;

/**
 * Client auto-resume for soft interrupts only (lease blips).
 * Budget / quality stops must NOT auto-hammer Continue — user taps once.
 */
export const FINAL_DELIVERY_AUTO_RESUME_MAX = 2;

export async function resumeInterruptedFinalDeliveryJob(
  job_id: string,
  opts?: { session_id?: string; browser_task_credential?: string },
): Promise<boolean> {
  try {
    const { taskCredentialHeaders } = await import("@/lib/poju/final-delivery-task-credential-header");
    let credential = opts?.browser_task_credential?.trim() || "";
    if (!credential && opts?.session_id) {
      const { loadReportTaskCredential } = await import(
        "@/lib/poju/decision-intake/browser-task-credential-client"
      );
      credential = (await loadReportTaskCredential(opts.session_id, job_id)) ?? "";
    }
    if (!credential) return false;
    const res = await fetch("/api/poju/final-delivery", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...taskCredentialHeaders(credential),
      },
      credentials: "same-origin",
      body: JSON.stringify({ continue_interrupted: true, job_id }),
    });
    if (res.status === 409) return false;
    if (!res.ok) return false;
    const data = (await res.json()) as {
      ok?: boolean;
      job_id?: string;
      already_running?: boolean;
    };
    // already_running counts as success — do not re-arm again.
    return Boolean(data.ok && data.job_id);
  } catch {
    return false;
  }
}

export type FinalDeliveryJobPollResult =
  | {
      ok: true;
      job_id: string;
      full_text: string;
      actions: unknown[];
      model: string;
      tokens_used: number;
      llm_debug?: LLMCallDebug;
      timings?: Record<string, number | undefined>;
    }
  | {
      ok: false;
      job_id: string;
      retryable: boolean;
      reason:
        | PojuXhighJobFailureReason
        | "poll_timeout"
        | "completed_without_result"
        | "job_not_found"
        | "kv_unavailable";
      error: string;
      /** Soft pause — keep streamed UI; user may Continue. */
      interrupted?: boolean;
      streamed_markdown?: string;
    };

export type StreamedDeliverySegment = {
  key: string;
  heading: string;
  body: string;
  evidence: string;
  /** Per-argument interleaved body/evidence (preferred). */
  interleaved?: string;
  evidence_ready: boolean;
  /** Structured page slots when fill path succeeded. */
  page_schema?: unknown;
};

type StatusPayload = {
  ok?: boolean;
  job_id?: string | null;
  status?: PojuXhighJob["status"] | "none";
  current_stage?: string;
  progress_label?: string;
  accumulated_content?: string;
  full_text?: string;
  actions?: unknown[];
  model?: string;
  tokens_used?: number;
  llm_debug?: LLMCallDebug;
  timings?: Record<string, number | undefined>;
  retryable?: boolean;
  interrupted?: boolean;
  reason?: FinalDeliveryJobPollResult extends { ok: false; reason: infer R } ? R : never;
  error?: string;
  error_detail?: string | null;
  streamed_segments?: StreamedDeliverySegment[];
};

/** Segment is displayable only when body (+ evidence if required) are present. */
export function isStreamedSegmentComplete(s: StreamedDeliverySegment): boolean {
  const interleaved = (s.interleaved ?? "").trim();
  if (interleaved) return true;
  const body = s.body.trim();
  if (!body) return false;
  const key = s.key as DeliverySegmentKey;
  if (DELIVERY_TRANSITION_KEYS.has(key) || !s.evidence_ready) return true;
  return Boolean(s.evidence.trim());
}

function sectionBodyMarkdown(s: StreamedDeliverySegment, locale: string): string {
  const interleaved = (s.interleaved ?? "").trim();
  if (interleaved) return interleaved;
  const lead = deliveryEvidenceLeadLabel(locale);
  const parts: string[] = [];
  if (s.body.trim()) parts.push(s.body.trim());
  if (s.evidence_ready && s.evidence.trim()) {
    parts.push(`${lead}\n${s.evidence.trim()}`);
  }
  return parts.join("\n\n");
}

export type BuildStreamedMarkdownOptions = {
  /** When set, prepend deterministic cover + TOC (before first section). */
  original_question?: string;
  /**
   * Gate: return "" until preface is complete so UI can keep the Spline ritual up.
   * Default true.
   */
  require_preface?: boolean;
};

/**
 * Build progressive markdown from streamed_segments (overwritten by full_text on complete).
 * Only includes complete segments; empty until bootstrap page (direct_answer) is ready.
 */
export function buildStreamedDeliveryMarkdown(
  segments: StreamedDeliverySegment[],
  locale: string,
  opts?: BuildStreamedMarkdownOptions,
): string {
  const requirePreface = opts?.require_preface !== false;
  const complete = segments.filter(isStreamedSegmentComplete);
  if (!complete.length) return "";

  const bootstrapReady = complete.some(
    (s) => s.key === DELIVERY_BOOTSTRAP_SEGMENT || s.key === "preface",
  );
  if (requirePreface && !bootstrapReady) return "";

  const parts: string[] = [];
  const q = opts?.original_question?.trim();
  if (q) {
    parts.push(
      buildCoverAndToc({
        original_question: q,
        locale,
      }),
    );
  }

  for (const s of complete) {
    parts.push(`## ${s.heading}`);
    const body = sectionBodyMarkdown(s, locale);
    if (body) parts.push(body);
  }
  return parts.join("\n\n") + "\n";
}

/** True when more delivery sections may still arrive. */
export function deliveryStreamHasMorePending(
  segments: StreamedDeliverySegment[],
  jobStatus: string,
): boolean {
  if (jobStatus === "completed" || jobStatus === "failed") return false;
  const doneKeys = new Set(segments.filter(isStreamedSegmentComplete).map((s) => s.key));
  // direct_answer…signals_close — if closing page not in, still pending
  return !doneKeys.has(DELIVERY_CLOSING_SEGMENT) && !doneKeys.has("epilogue");
}

export async function fetchFinalDeliveryJobStatus(
  job_id: string,
  opts?: { session_id?: string; browser_task_credential?: string },
): Promise<StatusPayload> {
  const { taskCredentialHeaders } = await import("@/lib/poju/final-delivery-task-credential-header");
  let credential = opts?.browser_task_credential?.trim() || "";
  if (!credential && opts?.session_id) {
    const { loadReportTaskCredential } = await import(
      "@/lib/poju/decision-intake/browser-task-credential-client"
    );
    credential = (await loadReportTaskCredential(opts.session_id, job_id)) ?? "";
  }
  if (!credential) {
    throw new Error("final-delivery status requires browser task credential header");
  }
  const res = await fetch(
    `/api/poju/final-delivery/status?job_id=${encodeURIComponent(job_id)}`,
    {
      credentials: "same-origin",
      headers: {
        ...taskCredentialHeaders(credential),
      },
    },
  );
  // 404 = KV miss (TTL expired / never existed) — not a transient network blip.
  if (res.status === 404) {
    const err = new Error(`final-delivery status poll failed (404)`);
    (err as Error & { code?: string }).code = "job_not_found";
    throw err;
  }
  if (!res.ok) {
    throw new Error(`final-delivery status poll failed (${res.status})`);
  }
  return (await res.json()) as StatusPayload;
}

/** Resume lookup — latest job for session (completed or in-flight). */
export async function fetchLatestFinalDeliveryJob(
  session_id: string,
  opts?: { browser_task_credential?: string },
): Promise<StatusPayload | null> {
  const { taskCredentialHeaders } = await import("@/lib/poju/final-delivery-task-credential-header");
  let credential = opts?.browser_task_credential?.trim() || "";
  if (!credential) {
    // resume_latest may not know job_id yet — use pending credential if present.
    const { loadReportTaskCredential, PENDING_REPORT_JOB_ID } = await import(
      "@/lib/poju/decision-intake/browser-task-credential-client"
    );
    credential =
      (await loadReportTaskCredential(session_id, PENDING_REPORT_JOB_ID)) ??
      "";
  }
  // Without a credential header the server fail-closes; treat as no resumeable job.
  if (!credential) return null;
  const res = await fetch("/api/poju/final-delivery", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...taskCredentialHeaders(credential),
    },
    credentials: "same-origin",
    body: JSON.stringify({ session_id, resume_latest: true }),
  });
  // Legacy: older deploys answered empty resume with 404.
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`final-delivery resume_latest failed (${res.status})`);
  }
  const data = (await res.json()) as StatusPayload;
  if (!data?.job_id || data.status === "none") return null;
  return data;
}

export async function pollFinalDeliveryJobUntilDone(input: {
  job_id: string;
  session_id?: string;
  browser_task_credential?: string;
  signal?: AbortSignal;
  onProgress?: (
    status: PojuXhighJob["status"],
    hint: string,
    streamed?: {
      segments: StreamedDeliverySegment[];
      markdown: string;
      waiting_next: boolean;
      preface_ready: boolean;
    },
  ) => void;
  /** Client connectivity to the status API — server job may still be running. */
  onNetworkIssue?: (offline: boolean) => void;
  /** Locale for streamed markdown assembly (default zh). */
  locale?: string;
  /** Used for progressive cover + TOC shell. */
  original_question?: string;
}): Promise<FinalDeliveryJobPollResult> {
  const startedAt = Date.now();
  console.info("[final-delivery] polling", { job_id: input.job_id });
  let networkIssue = false;
  let consecutiveNetworkFails = 0;
  let lastStreamedMd = "";
  let autoResumeCount = 0;

  while (true) {
    if (input.signal?.aborted) throw new Error("AbortError");
    if (Date.now() - startedAt > FINAL_DELIVERY_POLL_MAX_MS) {
      // Keep Continuity — never clear pending just because the tab waited a long time.
      return {
        ok: false,
        job_id: input.job_id,
        retryable: true,
        reason: "interrupted",
        error: "FINAL_DELIVERY_JOB_POLL_TIMEOUT",
        interrupted: true,
        streamed_markdown: lastStreamedMd.trim() || undefined,
      };
    }

    let data: StatusPayload;
    try {
      data = await fetchFinalDeliveryJobStatus(input.job_id, {
        session_id: input.session_id,
        browser_task_credential: input.browser_task_credential,
      });
      consecutiveNetworkFails = 0;
      if (networkIssue) {
        networkIssue = false;
        input.onNetworkIssue?.(false);
      }
    } catch (e) {
      if (input.signal?.aborted) throw e;
      const msg = e instanceof Error ? e.message : String(e);
      const code = e instanceof Error ? (e as Error & { code?: string }).code : undefined;
      // Expired / missing job in KV — stop polling; local pending_delivery_job_id is stale.
      if (code === "job_not_found" || /\(404\)/.test(msg)) {
        console.warn("[final-delivery] job missing in KV (404) — stop poll", {
          job_id: input.job_id,
        });
        return {
          ok: false,
          job_id: input.job_id,
          retryable: false,
          reason: "job_not_found",
          error: "FINAL_DELIVERY_JOB_NOT_FOUND",
          streamed_markdown: lastStreamedMd.trim() || undefined,
        };
      }
      consecutiveNetworkFails += 1;
      if (!networkIssue) {
        networkIssue = true;
        input.onNetworkIssue?.(true);
      }
      console.warn("[final-delivery] status poll network blip", {
        job_id: input.job_id,
        fails: consecutiveNetworkFails,
        error: msg,
      });
      // Keep polling — server-side stage hops continue independently of the client.
      const backoff = Math.min(15_000, XHIGH_JOB_POLL_INTERVAL_MS * Math.max(1, consecutiveNetworkFails));
      await new Promise((r) => setTimeout(r, backoff));
      continue;
    }

    const rawStatus = data.status;
    const status: PojuXhighJob["status"] =
      rawStatus && rawStatus !== "none" ? rawStatus : "pending";
    const hint =
      (typeof data.progress_label === "string" && data.progress_label.trim()) ||
      (typeof data.current_stage === "string" && data.current_stage.trim()) ||
      String(data.accumulated_content ?? "");
    const segs = Array.isArray(data.streamed_segments) ? data.streamed_segments : [];
    const locale = input.locale ?? "zh";
    const streamedMd = buildStreamedDeliveryMarkdown(segs, locale, {
      original_question: input.original_question,
      require_preface: true,
    });
    if (streamedMd.trim()) lastStreamedMd = streamedMd;
    const preface_ready = segs.some(
      (s) =>
        (s.key === DELIVERY_BOOTSTRAP_SEGMENT || s.key === "preface") &&
        isStreamedSegmentComplete(s),
    );    const waiting_next = deliveryStreamHasMorePending(segs, status);
    input.onProgress?.(status, hint, {
      segments: segs,
      markdown: streamedMd,
      waiting_next,
      preface_ready,
    });

    if (status === "completed") {
      if (typeof data.full_text === "string" && data.full_text.trim()) {
        return {
          ok: true,
          job_id: input.job_id,
          full_text: data.full_text.trim(),
          actions: Array.isArray(data.actions) ? data.actions : [],
          model: String(data.model ?? ""),
          tokens_used: typeof data.tokens_used === "number" ? data.tokens_used : 0,
          llm_debug: data.llm_debug,
          timings: data.timings,
        };
      }
      return {
        ok: false,
        job_id: input.job_id,
        retryable: true,
        reason: "completed_without_result",
        error: "FINAL_DELIVERY_COMPLETED_WITHOUT_TEXT",
      };
    }

    if (status === "failed") {
      if (data.reason === "kv_unavailable") {
        return {
          ok: false,
          job_id: input.job_id,
          retryable: true,
          reason: "kv_unavailable",
          error:
            (typeof data.error === "string" && data.error.trim()) ||
            "delivery status store unavailable — retry the book",
          interrupted: false,
        };
      }
      const detail =
        typeof data.error_detail === "string" && data.error_detail.trim()
          ? data.error_detail.trim()
          : "";
      const base = (typeof data.error === "string" && data.error.trim()) || "final delivery failed";
      const stageHint =
        typeof data.current_stage === "string" && data.current_stage.trim()
          ? ` [stage=${data.current_stage}]`
          : "";
      const failReasonEarly = String(data.reason ?? "");
      if (
        failReasonEarly === "user_cancelled" ||
        /user.?cancel/i.test(base) ||
        /user.?cancel/i.test(detail)
      ) {
        return {
          ok: false,
          job_id: input.job_id,
          retryable: false,
          reason: "user_cancelled",
          error: detail ? `${base}${stageHint} | ${detail}` : `${base}${stageHint}`,
          interrupted: false,
          streamed_markdown: streamedMd.trim() ? streamedMd : undefined,
        };
      }
      const hasPages = Boolean(streamedMd.trim());
      const interrupted =
        data.interrupted === true ||
        data.reason === "interrupted" ||
        hasPages ||
        (data.retryable === true && String(data.reason ?? "").includes("interrupted"));
      console.error("[final-delivery] job failed", {
        job_id: input.job_id,
        stage: data.current_stage,
        error: base,
        error_detail: detail || null,
        interrupted,
        ready_pages: segs.length,
        accumulated_content: data.accumulated_content ?? null,
      });
      if (
        interrupted &&
        (data.retryable === true || hasPages) &&
        autoResumeCount < FINAL_DELIVERY_AUTO_RESUME_MAX
      ) {
        const failReason = String(data.reason ?? "");
        const errText = detail ? `${base}${stageHint} | ${detail}` : `${base}${stageHint}`;
        // Budget / wall / quality stops — surface Continue to user; never auto-resume thrash.
        const hardClose =
          failReason === "superseded_by_deploy" || isProductionV3ClosedFailure(failReason);
        if (
          failReason === "job_abandoned" ||
          hardClose ||
          isDeliveryBudgetExhaustedReason(failReason) ||
          isDeliveryBudgetExhaustedReason(errText)
        ) {
          return {
            ok: false,
            job_id: input.job_id,
            retryable: hardClose ? false : interrupted ? true : (data.retryable ?? true),
            reason: (failReason || "interrupted") as PojuXhighJobFailureReason,
            error: errText,
            interrupted: hardClose ? false : interrupted || undefined,
            streamed_markdown: streamedMd.trim() ? streamedMd : undefined,
          };
        }
        autoResumeCount += 1;
        console.info("[final-delivery] auto-resume interrupted job", {
          job_id: input.job_id,
          attempt: autoResumeCount,
          stage: data.current_stage,
          reason: failReason || null,
        });
        const resumed = await resumeInterruptedFinalDeliveryJob(input.job_id, {
          session_id: input.session_id,
          browser_task_credential: input.browser_task_credential,
        });
        if (resumed) {
          await new Promise((r) => setTimeout(r, XHIGH_JOB_POLL_INTERVAL_MS));
          continue;
        }
        // Lease busy / not resumable — back off harder before next attempt.
        await new Promise((r) =>
          setTimeout(r, Math.min(15_000, XHIGH_JOB_POLL_INTERVAL_MS * autoResumeCount)),
        );
        continue;
      }
      return {
        ok: false,
        job_id: input.job_id,
        retryable: interrupted ? true : (data.retryable ?? true),
        reason: (data.reason as PojuXhighJobFailureReason | undefined) ?? "transport_error",
        error: detail ? `${base}${stageHint} | ${detail}` : `${base}${stageHint}`,
        // Any checkpointed pages ⇒ Continue pause (never wipe the book).
        interrupted: interrupted || undefined,
        streamed_markdown: streamedMd.trim() ? streamedMd : undefined,
      };
    }

    await new Promise((r) => setTimeout(r, XHIGH_JOB_POLL_INTERVAL_MS));
  }
}
