/**
 * OpenRouter Responses API (streaming) — production Luna Pro path
 * (Q&A + report pages when opted in). Emits reasoning_summary_text deltas;
 * never surfaces raw reasoning_text / encrypted_content to UI hooks.
 */

import {
  OpenRouterHttpError,
  isProviderRoutingFiltered404,
  isTransientNoEndpoints404,
  retryAfterMsFromHeaders,
} from "@/lib/llm/openrouter-retry";
import {
  logOpenRouterProviderServed,
  OPENROUTER_DEFAULT_TIMEOUT_MS,
  type OpenRouterChatMessage,
} from "@/lib/llm/openrouter-shared";
import { parseGenerationTimeMs, parseReasoningTokens } from "@/lib/llm/llm-debug";
import { isProviderEscapeHttpStatus } from "@/lib/llm/openrouter-provider-routing";

const OPENROUTER_RESPONSES_URL = "https://openrouter.ai/api/v1/responses";

export type OpenRouterResponsesReasoning = {
  effort: "high" | "xhigh" | "medium" | "low" | "minimal" | "none";
  summary?: "auto" | "concise" | "detailed" | null;
};

export type OpenRouterReasoningSummaryHookEvent = {
  delta: string;
  item_id?: string | null;
  summary_index?: number | null;
  /** append = live chunk; replace = sealed absolute fragment (part.done / fallback). */
  mode?: "append" | "replace";
};

export type OpenRouterResponsesStreamHooks = {
  /** Only reasoning_summary_text — never raw reasoning_text. */
  onReasoningSummaryDelta?: (event: OpenRouterReasoningSummaryHookEvent) => void;
  onReasoningSummaryDone?: () => void;
  /**
   * First (and subsequent) Responses `output_text.delta` chunks.
   * Callers may treat the first non-empty delta as real final-output start.
   * Never invent this event when the provider only returns a completed blob.
   */
  onOutputTextDelta?: (event: { delta: string }) => void;
};

export type OpenRouterResponsesOptions = {
  model: string;
  messages: OpenRouterChatMessage[];
  max_output_tokens?: number;
  temperature?: number;
  json_mode?: boolean;
  reasoning: OpenRouterResponsesReasoning;
  provider?: Record<string, unknown>;
  session_id?: string;
  call_type?: string;
  phase_name?: string;
  timeout_ms?: number;
  signal?: AbortSignal;
  stream_hooks?: OpenRouterResponsesStreamHooks;
  /** Explicit store:false — never persist on OpenAI side. */
  store?: false;
};

export type OpenRouterResponsesResult = {
  text: string;
  model: string;
  tokens_used: number;
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  reasoning_tokens: number;
  finish_reason: string | null;
  provider: string | null;
  generation_id: string | null;
  generation_time_ms: number | null;
  /** Accumulated reasoning summary (for observability — not for model history). */
  reasoning_summary: string;
  status: "completed" | "failed" | "incomplete";
  time_to_first_event_ms: number | null;
  time_to_first_text_ms: number | null;
  /** True only when the response included a real usage object with token fields. */
  usage_written: boolean;
  /**
   * Always null. POJU does not ledger OpenRouter bills here —
   * upstream_inference_cost / top-level cost are never treated as user spend.
   * Operational billing = OpenRouter dashboard only.
   */
  usage_cost_usd: number | null;
};

type SseFrame = { event: string | null; data: string };

function splitSystemAndInput(messages: OpenRouterChatMessage[]): {
  instructions: string | undefined;
  input: Array<{ role: "user" | "assistant" | "system"; content: string }>;
} {
  const instructionsParts: string[] = [];
  const input: Array<{ role: "user" | "assistant" | "system"; content: string }> = [];
  for (const m of messages) {
    const content =
      typeof m.content === "string"
        ? m.content
        : m.content
            .map((part) => ("text" in part ? part.text : ""))
            .filter(Boolean)
            .join("\n");
    if (m.role === "system") {
      instructionsParts.push(content);
      continue;
    }
    input.push({ role: m.role, content });
  }
  const instructions = instructionsParts.length
    ? instructionsParts.join("\n\n")
    : undefined;
  return { instructions, input };
}

/**
 * OpenAI / Azure Responses reject `text.format=json_object` unless the word
 * "json" appears in `input` (instructions alone do not count). System prompts
 * that say "只输出一个 JSON 对象" are moved into `instructions` by
 * splitSystemAndInput — so DI2 JSON calls 400 unless we seed input.
 */
function ensureJsonWordInInput(
  input: Array<{ role: "user" | "assistant" | "system"; content: string }>,
): Array<{ role: "user" | "assistant" | "system"; content: string }> {
  const hasJson = input.some((m) => /json/i.test(m.content));
  if (hasJson) return input;
  return [
    { role: "system", content: "Respond with a JSON object only." },
    ...input,
  ];
}

/** Build the Responses request body (exported for unit tests). */
export function buildOpenRouterResponsesBody(
  options: Pick<
    OpenRouterResponsesOptions,
    | "model"
    | "messages"
    | "max_output_tokens"
    | "temperature"
    | "json_mode"
    | "reasoning"
    | "provider"
    | "session_id"
  >,
): Record<string, unknown> {
  const model = options.model.trim();
  const { instructions, input: rawInput } = splitSystemAndInput(options.messages);
  const input = options.json_mode ? ensureJsonWordInInput(rawInput) : rawInput;
  const body: Record<string, unknown> = {
    model,
    stream: true,
    store: false,
    input,
    reasoning: {
      effort: options.reasoning.effort,
      ...(options.reasoning.summary
        ? { summary: options.reasoning.summary }
        : {}),
    },
    max_output_tokens: options.max_output_tokens ?? 20_000,
  };
  if (typeof options.temperature === "number") {
    body.temperature = options.temperature;
  }
  if (instructions) body.instructions = instructions;
  if (options.json_mode) {
    body.text = { format: { type: "json_object" } };
  }
  if (options.provider) body.provider = options.provider;
  if (options.session_id?.trim()) body.session_id = options.session_id.trim();
  return body;
}

function parseSseChunkBuffer(buffer: string): { frames: SseFrame[]; rest: string } {
  const frames: SseFrame[] = [];
  let rest = buffer;
  // Normalize CRLF
  rest = rest.replace(/\r\n/g, "\n");
  while (true) {
    const sep = rest.indexOf("\n\n");
    if (sep < 0) break;
    const block = rest.slice(0, sep);
    rest = rest.slice(sep + 2);
    if (!block.trim() || block.startsWith(":")) continue;
    let event: string | null = null;
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) {
        event = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) continue;
    frames.push({ event, data: dataLines.join("\n") });
  }
  return { frames, rest };
}

function extractOutputTextFromResponse(response: Record<string, unknown>): string {
  const output = response.output;
  if (!Array.isArray(output)) return "";
  const parts: string[] = [];
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const content = rec.content;
    if (!Array.isArray(content)) {
      if (typeof rec.text === "string") parts.push(rec.text);
      continue;
    }
    for (const c of content) {
      if (!c || typeof c !== "object") continue;
      const cr = c as Record<string, unknown>;
      if (cr.type === "output_text" && typeof cr.text === "string") {
        parts.push(cr.text);
      } else if (typeof cr.text === "string" && cr.type !== "reasoning_text") {
        parts.push(cr.text);
      }
    }
  }
  return parts.join("");
}

/** Stable key for one summary fragment (item_id + summary_index). */
function reasoningSummaryPartKey(
  payload: Record<string, unknown>,
  summaryIndexFallback = 0,
): string {
  const itemId =
    typeof payload.item_id === "string" && payload.item_id.trim()
      ? payload.item_id.trim()
      : "_";
  const idx =
    typeof payload.summary_index === "number" && Number.isFinite(payload.summary_index)
      ? payload.summary_index
      : summaryIndexFallback;
  return `${itemId}:${idx}`;
}

/** Event-level text on text.done / part.done (never reasoning_text). */
function extractSummaryTextFromDoneEvent(payload: Record<string, unknown>): string {
  if (typeof payload.text === "string" && payload.text.trim()) return payload.text;
  const part = payload.part;
  if (part && typeof part === "object") {
    const t = (part as { text?: unknown }).text;
    if (typeof t === "string" && t.trim()) return t;
  }
  return "";
}

/**
 * Enumerate reasoning.summary[] fragments from a final response object.
 * Never reads reasoning_text / encrypted_content.
 */
function listReasoningSummaryPartsFromResponse(
  response: Record<string, unknown>,
): Array<{ key: string; text: string }> {
  const out: Array<{ key: string; text: string }> = [];
  const output = response.output;
  if (!Array.isArray(output)) return out;
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (rec.type !== "reasoning") continue;
    const itemId =
      typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : "_";
    const summary = rec.summary;
    if (!Array.isArray(summary)) continue;
    summary.forEach((s, index) => {
      if (!s || typeof s !== "object") return;
      const sr = s as Record<string, unknown>;
      if (sr.type === "reasoning_text") return;
      if (
        sr.type === "summary_text" ||
        sr.type === "reasoning_summary_text" ||
        !sr.type
      ) {
        if (typeof sr.text === "string" && sr.text.trim()) {
          out.push({ key: `${itemId}:${index}`, text: sr.text });
        }
      }
    });
  }
  return out;
}

function composeSealedSummary(sealed: Map<string, string>): string {
  return [...sealed.entries()]
    .sort((a, b) => {
      const ai = Number(a[0].split(":")[1] ?? 0);
      const bi = Number(b[0].split(":")[1] ?? 0);
      if (ai !== bi) return ai - bi;
      return a[0].localeCompare(b[0]);
    })
    .map(([, text]) => text.trim())
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Pull allowed reasoning *summary* text from a Responses payload / final response.
 * Never reads reasoning_text / encrypted_content.
 */
function extractReasoningSummaryText(payload: Record<string, unknown>): string {
  const fromEvent = extractSummaryTextFromDoneEvent(payload);
  const response =
    payload.response && typeof payload.response === "object"
      ? (payload.response as Record<string, unknown>)
      : payload;
  const fromOutput = listReasoningSummaryPartsFromResponse(response)
    .map((p) => p.text)
    .join("\n\n");
  if (fromEvent && fromOutput) return `${fromEvent}\n\n${fromOutput}`;
  return fromEvent || fromOutput;
}

function extractProvider(payload: Record<string, unknown>): string | null {
  if (typeof payload.provider === "string" && payload.provider.trim()) {
    return payload.provider.trim();
  }
  const response = payload.response;
  if (response && typeof response === "object") {
    const p = (response as Record<string, unknown>).provider;
    if (typeof p === "string" && p.trim()) return p.trim();
  }
  return null;
}

function usageFromResponse(response: Record<string, unknown> | undefined): {
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  reasoning_tokens: number;
  tokens_used: number;
  usage_written: boolean;
  usage_cost_usd: number | null;
} {
  const u = response?.usage;
  if (!u || typeof u !== "object") {
    return {
      prompt_tokens: 0,
      completion_tokens: 0,
      cached_tokens: 0,
      reasoning_tokens: 0,
      tokens_used: 0,
      usage_written: false,
      // Never promote response.cost / upstream_inference_cost into a POJU ledger.
      usage_cost_usd: null,
    };
  }
  const usage = u as Record<string, unknown>;
  const hasInput =
    typeof usage.input_tokens === "number" || typeof usage.prompt_tokens === "number";
  const hasOutput =
    typeof usage.output_tokens === "number" || typeof usage.completion_tokens === "number";
  const prompt_tokens =
    typeof usage.input_tokens === "number"
      ? usage.input_tokens
      : typeof usage.prompt_tokens === "number"
        ? usage.prompt_tokens
        : 0;
  const completion_tokens =
    typeof usage.output_tokens === "number"
      ? usage.output_tokens
      : typeof usage.completion_tokens === "number"
        ? usage.completion_tokens
        : 0;
  let cached_tokens = 0;
  const details = usage.input_tokens_details;
  if (details && typeof details === "object" && !Array.isArray(details)) {
    const c = (details as Record<string, unknown>).cached_tokens;
    if (typeof c === "number") cached_tokens = c;
  }
  const reasoning_tokens = parseReasoningTokens(usage);
  const tokens_used =
    typeof usage.total_tokens === "number"
      ? usage.total_tokens
      : prompt_tokens + completion_tokens;
  // Billing SSOT = OpenRouter dashboard. Do not map usage.cost,
  // cost_details.upstream_inference_cost, or top-level response.cost
  // into usage_cost_usd (would mislabel upstream vs account spend).
  void usage.cost;
  void usage.cost_details;
  void response?.cost;
  return {
    prompt_tokens,
    completion_tokens,
    cached_tokens,
    reasoning_tokens,
    tokens_used,
    usage_written: hasInput || hasOutput || typeof usage.total_tokens === "number",
    usage_cost_usd: null,
  };
}

/**
 * Stream one OpenRouter Responses API call. Model is fixed by the caller
 * (must pass openai/gpt-6-luna-pro — no model-level fallback here).
 */
export async function openRouterResponsesCompletionStream(
  options: OpenRouterResponsesOptions,
): Promise<OpenRouterResponsesResult> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("missing_openrouter_api_key");
  }

  const model = options.model.trim();
  if (!model) throw new Error("openrouter_responses_missing_model");

  const body = buildOpenRouterResponsesBody(options);

  console.info(
    "[openrouter-responses] request",
    JSON.stringify({
      model,
      call_type: options.call_type ?? null,
      phase_name: options.phase_name ?? null,
      reasoning_effort: options.reasoning.effort,
      reasoning_summary: options.reasoning.summary ?? null,
      store: false,
      stream: true,
      provider_order: (options.provider as { order?: string[] } | undefined)?.order ?? null,
      max_output_tokens: body.max_output_tokens,
    }),
  );

  const timeoutMs = options.timeout_ms ?? OPENROUTER_DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onOuterAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener("abort", onOuterAbort, { once: true });
  }

  let response: Response;
  try {
    response = await fetch(OPENROUTER_RESPONSES_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        ...(process.env.OPENROUTER_HTTP_REFERER?.trim()
          ? { "HTTP-Referer": process.env.OPENROUTER_HTTP_REFERER.trim() }
          : {}),
        ...(process.env.OPENROUTER_APP_TITLE?.trim()
          ? { "X-Title": process.env.OPENROUTER_APP_TITLE.trim() }
          : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (options.signal) options.signal.removeEventListener("abort", onOuterAbort);
    if (err instanceof Error && err.name === "AbortError") {
      throw err;
    }
    throw err;
  }

  if (!response.ok) {
    clearTimeout(timer);
    if (options.signal) options.signal.removeEventListener("abort", onOuterAbort);
    const errBody = await response.text().catch(() => "");
    const status = response.status;
    if (status === 404 && (isTransientNoEndpoints404(errBody) || isProviderRoutingFiltered404(errBody))) {
      throw new OpenRouterHttpError("http", status, errBody);
    }
    if (isProviderEscapeHttpStatus(status) || status === 429) {
      const retryAfter = retryAfterMsFromHeaders(response.headers);
      if (status === 429 || status >= 500) {
        throw new OpenRouterHttpError("http", status, errBody, {
          retryAfterMs: retryAfter,
        });
      }
    }
    throw new OpenRouterHttpError("http", status, errBody);
  }

  if (!response.body) {
    clearTimeout(timer);
    if (options.signal) options.signal.removeEventListener("abort", onOuterAbort);
    throw new Error("openrouter_responses_empty_body");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let outputText = "";
  let reasoningSummary = "";
  let streamedSummary = "";
  let summaryDone = false;
  let summaryDeltaCount = 0;
  let summaryFallbackUsed = false;
  /** Sealed fragments keyed by item_id:summary_index (first wins; multi-part OK). */
  const sealedSummaryParts = new Map<string, string>();
  let status: OpenRouterResponsesResult["status"] = "incomplete";
  let finish_reason: string | null = null;
  let provider: string | null = null;
  let generation_id: string | null = null;
  let modelOut = model;
  let usage = {
    prompt_tokens: 0,
    completion_tokens: 0,
    cached_tokens: 0,
    reasoning_tokens: 0,
    tokens_used: 0,
    usage_written: false,
    usage_cost_usd: null as number | null,
  };
  let generation_time_ms: number | null = null;
  let finalResponse: Record<string, unknown> | undefined;
  let failedMessage: string | null = null;
  const wallStarted = Date.now();
  let time_to_first_event_ms: number | null = null;
  let time_to_first_text_ms: number | null = null;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { frames, rest } = parseSseChunkBuffer(buffer);
      buffer = rest;

      for (const frame of frames) {
        if (frame.data === "[DONE]") continue;
        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(frame.data) as Record<string, unknown>;
        } catch {
          continue;
        }
        if (time_to_first_event_ms == null) {
          time_to_first_event_ms = Date.now() - wallStarted;
        }
        const type =
          (typeof payload.type === "string" ? payload.type : null) ||
          frame.event ||
          "";

        // Never forward raw reasoning_text / encrypted_content.
        if (
          type === "response.reasoning_text.delta" ||
          type === "response.reasoning_text.done" ||
          type.includes("encrypted")
        ) {
          continue;
        }

        if (type === "response.reasoning_summary_text.delta") {
          const delta =
            typeof payload.delta === "string"
              ? payload.delta
              : typeof (payload as { text?: unknown }).text === "string"
                ? String((payload as { text: string }).text)
                : "";
          if (delta) {
            streamedSummary += delta;
            summaryDeltaCount += 1;
            const itemId =
              typeof payload.item_id === "string" ? payload.item_id : null;
            const summaryIndex =
              typeof payload.summary_index === "number"
                ? payload.summary_index
                : null;
            // Prefer sealed multi-part composition when present; else live stream.
            reasoningSummary =
              sealedSummaryParts.size > 0
                ? composeSealedSummary(sealedSummaryParts)
                : streamedSummary;
            options.stream_hooks?.onReasoningSummaryDelta?.({
              delta,
              item_id: itemId,
              summary_index: summaryIndex,
              mode: "append",
            });
          }
          continue;
        }

        if (
          type === "response.reasoning_summary_text.done" ||
          type === "response.reasoning_summary_part.done"
        ) {
          const key = reasoningSummaryPartKey(payload);
          const itemId =
            typeof payload.item_id === "string" ? payload.item_id : null;
          const summaryIndex =
            typeof payload.summary_index === "number"
              ? payload.summary_index
              : null;
          // Same fragment via text.done + part.done → first wins, no duplicate emit.
          if (!sealedSummaryParts.has(key)) {
            const partText = extractSummaryTextFromDoneEvent(payload);
            if (partText.trim()) {
              sealedSummaryParts.set(key, partText);
              summaryFallbackUsed = summaryDeltaCount === 0;
              // Emit only when this fragment was not already covered by live deltas.
              if (summaryDeltaCount === 0) {
                options.stream_hooks?.onReasoningSummaryDelta?.({
                  delta: partText,
                  item_id: itemId,
                  summary_index: summaryIndex,
                  mode: "replace",
                });
              } else if (!streamedSummary.includes(partText)) {
                options.stream_hooks?.onReasoningSummaryDelta?.({
                  delta: partText,
                  item_id: itemId,
                  summary_index: summaryIndex,
                  mode: "replace",
                });
              }
            }
          }
          reasoningSummary =
            sealedSummaryParts.size > 0
              ? composeSealedSummary(sealedSummaryParts)
              : streamedSummary || reasoningSummary;
          // Do not fire onReasoningSummaryDone here — wait for response.completed
          // so multi-part summaries can finish sealing first.
          continue;
        }

        if (type === "response.output_text.delta") {
          const delta =
            typeof payload.delta === "string"
              ? payload.delta
              : typeof (payload as { text?: unknown }).text === "string"
                ? String((payload as { text: string }).text)
                : "";
          if (delta) {
            if (time_to_first_text_ms == null) {
              time_to_first_text_ms = Date.now() - wallStarted;
            }
            outputText += delta;
            options.stream_hooks?.onOutputTextDelta?.({ delta });
          }
          continue;
        }

        if (type === "response.completed") {
          status = "completed";
          const resp =
            payload.response && typeof payload.response === "object"
              ? (payload.response as Record<string, unknown>)
              : payload;
          finalResponse = resp;
          const extracted = extractOutputTextFromResponse(resp);
          if (extracted.trim()) outputText = extracted;
          usage = usageFromResponse(resp);
          provider = extractProvider(payload) ?? provider;
          if (typeof resp.id === "string") generation_id = resp.id;
          if (typeof resp.model === "string") modelOut = resp.model;
          const s = resp.status;
          if (s === "failed") status = "failed";
          if (s === "incomplete") status = "incomplete";
          finish_reason =
            typeof resp.status === "string" ? resp.status : finish_reason;
          generation_time_ms = parseGenerationTimeMs(resp);
          // Merge any summary[] fragments not already sealed (multi-part safe).
          for (const frag of listReasoningSummaryPartsFromResponse(resp)) {
            if (sealedSummaryParts.has(frag.key)) continue;
            sealedSummaryParts.set(frag.key, frag.text);
            summaryFallbackUsed = true;
            if (summaryDeltaCount === 0 || !streamedSummary.includes(frag.text)) {
              const [itemId, idxRaw] = frag.key.split(":");
              const summaryIndex = Number(idxRaw);
              options.stream_hooks?.onReasoningSummaryDelta?.({
                delta: frag.text,
                item_id: itemId === "_" ? null : itemId,
                summary_index: Number.isFinite(summaryIndex) ? summaryIndex : 0,
                mode: "replace",
              });
            }
          }
          if (sealedSummaryParts.size > 0) {
            reasoningSummary = composeSealedSummary(sealedSummaryParts);
          } else if (!reasoningSummary.trim() && streamedSummary.trim()) {
            reasoningSummary = streamedSummary;
          } else if (!reasoningSummary.trim()) {
            const fallback = extractReasoningSummaryText(resp);
            if (fallback.trim()) {
              reasoningSummary = fallback;
              summaryFallbackUsed = true;
              options.stream_hooks?.onReasoningSummaryDelta?.({
                delta: fallback,
                mode: "replace",
              });
            }
          }
          if (!summaryDone) {
            summaryDone = true;
            options.stream_hooks?.onReasoningSummaryDone?.();
          }
          continue;
        }

        if (type === "response.failed") {
          status = "failed";
          const resp =
            payload.response && typeof payload.response === "object"
              ? (payload.response as Record<string, unknown>)
              : payload;
          finalResponse = resp;
          provider = extractProvider(payload) ?? provider;
          const errObj = resp.error;
          if (errObj && typeof errObj === "object") {
            const msg = (errObj as { message?: unknown }).message;
            if (typeof msg === "string") failedMessage = msg;
          } else if (typeof payload.message === "string") {
            failedMessage = payload.message;
          }
          continue;
        }

        if (type === "response.incomplete") {
          status = "incomplete";
          const resp =
            payload.response && typeof payload.response === "object"
              ? (payload.response as Record<string, unknown>)
              : payload;
          finalResponse = resp;
          const extracted = extractOutputTextFromResponse(resp);
          if (extracted.trim()) outputText = extracted;
          usage = usageFromResponse(resp);
          provider = extractProvider(payload) ?? provider;
          finish_reason = "incomplete";
          continue;
        }

        // Capture provider from early response.created if present.
        const maybeProvider = extractProvider(payload);
        if (maybeProvider) provider = maybeProvider;
      }
    }
  } finally {
    clearTimeout(timer);
    if (options.signal) options.signal.removeEventListener("abort", onOuterAbort);
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }

  if (status === "failed") {
    throw new Error(
      failedMessage
        ? `openrouter_responses_failed: ${failedMessage}`
        : "openrouter_responses_failed",
    );
  }

  const text = outputText.trim();
  if (!text && status === "incomplete") {
    console.warn(
      "[openrouter-responses] incomplete with empty output",
      JSON.stringify({
        phase: options.phase_name ?? null,
        provider,
        has_summary: reasoningSummary.length > 0,
      }),
    );
  }

  logOpenRouterProviderServed({
    provider,
    finish_reason,
    cached_tokens: usage.cached_tokens,
    prompt_tokens: usage.prompt_tokens,
    completion_tokens: usage.completion_tokens,
    session_id: options.session_id,
    call_type: options.call_type,
    phase_name: options.phase_name,
    reasoning: "on",
    path: "chat",
    locked: null,
    attempt: 1,
  });

  // Low-sensitivity summary observability — never log summary body / prompts / PII.
  console.info(
    JSON.stringify({
      event: "poju_reasoning_summary_obs",
      call_type: options.call_type ?? null,
      phase_name: options.phase_name ?? null,
      received_delta: summaryDeltaCount > 0,
      delta_count: summaryDeltaCount,
      summary_chars: reasoningSummary.length,
      received_done: summaryDone,
      used_final_fallback: summaryFallbackUsed,
    }),
  );

  void finalResponse;

  return {
    text,
    model: modelOut,
    tokens_used: usage.tokens_used,
    prompt_tokens: usage.prompt_tokens,
    completion_tokens: usage.completion_tokens,
    cached_tokens: usage.cached_tokens,
    reasoning_tokens: usage.reasoning_tokens,
    finish_reason,
    provider,
    generation_id,
    generation_time_ms,
    reasoning_summary: reasoningSummary,
    status: status === "completed" ? "completed" : status,
    time_to_first_event_ms,
    time_to_first_text_ms,
    usage_written: usage.usage_written,
    usage_cost_usd: usage.usage_cost_usd,
  };
}

/** Pure helpers exported for unit tests. */
export const __openRouterResponsesTest = {
  parseSseChunkBuffer,
  extractOutputTextFromResponse,
  extractReasoningSummaryText,
  listReasoningSummaryPartsFromResponse,
  reasoningSummaryPartKey,
  composeSealedSummary,
  splitSystemAndInput,
  ensureJsonWordInInput,
  buildOpenRouterResponsesBody,
};
