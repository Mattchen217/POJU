/**
 * DI21-E — retry-only Personal Feature Analysis (no Primary Q&A, no Session CAS write).
 * Artifact is returned to the originating browser; never persisted to cloud Session.
 */
import { NextResponse } from "next/server";
import { generateQaPersonalFeatureAnalysis } from "@/lib/poju/decision-intake/qa-personal-feature-analysis";
import { artifactToPersonalFeatureSseEvents } from "@/lib/poju/decision-intake/personal-feature-analysis-bridge";
import { stripPersonalFeatureAnalysisFromSession } from "@/lib/poju/decision-intake/personal-feature-analysis-local-store";
import type { POJUSessionState } from "@/lib/poju/types";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, reason: "invalid_json" }, { status: 400 });
  }

  const sessionRaw = body.session;
  if (!sessionRaw || typeof sessionRaw !== "object" || Array.isArray(sessionRaw)) {
    return NextResponse.json({ ok: false, reason: "session_required" }, { status: 400 });
  }
  const session = stripPersonalFeatureAnalysisFromSession(
    sessionRaw as POJUSessionState,
  );
  const assistantMessageId =
    typeof body.assistant_message_id === "string" ? body.assistant_message_id.trim() : "";
  if (!assistantMessageId) {
    return NextResponse.json(
      { ok: false, reason: "assistant_message_id_required" },
      { status: 400 },
    );
  }
  const locale =
    typeof body.locale === "string" && body.locale.trim()
      ? body.locale.trim()
      : "en";
  const sourceTurnId =
    typeof body.source_turn_id === "string" ? body.source_turn_id : null;

  try {
    const result = await generateQaPersonalFeatureAnalysis({
      session,
      source_turn_id: sourceTurnId,
      locale,
    });
    const events = artifactToPersonalFeatureSseEvents({
      artifact: result.artifact,
      assistant_message_id: assistantMessageId,
    });
    const terminal = events[events.length - 1]!;
    return NextResponse.json({
      ok: true,
      type: terminal.type,
      status: terminal.status,
      analysis_id: terminal.analysis_id,
      attempt_id: terminal.attempt_id,
      source_turn_id: terminal.source_turn_id,
      assistant_message_id: assistantMessageId,
      artifact: terminal.artifact ?? result.artifact,
      reason: terminal.reason ?? null,
    });
  } catch (e) {
    return NextResponse.json(
      {
        ok: false,
        type: "personal_analysis_failed",
        status: "failed",
        analysis_id: null,
        attempt_id: null,
        assistant_message_id: assistantMessageId,
        reason: e instanceof Error ? e.message : "retry_failed",
      },
      { status: 500 },
    );
  }
}
