import { NextResponse } from "next/server";
import { z } from "zod";

import { getServerUser } from "@/lib/auth/supabase-server";
import {
  createSupabaseAdminClient,
  isSupabaseAdminConfigured,
} from "@/lib/auth/supabase";
import { isPassEnforceEnabled } from "@/lib/passes/consume-pass";
import {
  isAdminUnconfiguredPassResult,
  isAuthoritativePassDebit,
} from "@/lib/passes/authoritative-pass-debit";
import { consumePassSmart } from "@/lib/passes/consume-pass-smart";
import { recordPivotUnlockDebitReceipt } from "@/lib/passes/pivot-unlock-debit-receipt";
import { recoverPivotUnlockStamp } from "@/lib/passes/recover-pivot-unlock-stamp";
import { isPassProduct, type PassProduct } from "@/lib/passes/types";

export const runtime = "nodejs";

const BodySchema = z.object({
  product: z.enum(["atmos", "pivot", "match", "syncro", "glyph"]),
  ref_id: z.string().min(1).max(200),
  description: z.string().max(500).optional(),
  /** Atmos only: which profile/record this 30-day window binds to */
  atmos_record_key: z.string().min(1).max(200).optional(),
  /**
   * DI21-E-FU3/FU4 — idempotent recovery after PASS was consumed but durable
   * shell stamp failed. Never charges again. Requires durable debit proof —
   * the client boolean alone is not evidence of payment.
   */
  recover_unlock_stamp: z.boolean().optional(),
});

async function stampPivotOrFail(refId: string): Promise<
  | { ok: true }
  | { ok: false; reason: "session_not_found" | "stamp_failed" }
> {
  const { ensurePivotUnlockStamp } = await import(
    "@/lib/poju/session-authority/lifecycle"
  );
  const stamp = await ensurePivotUnlockStamp(refId);
  if (!stamp.ok) return { ok: false, reason: stamp.reason };
  return { ok: true };
}

/**
 * Unlock a product delivery by consuming 1 Pass.
 * Atmos also grants a 30-day entitlement for the given record.
 * Pivot: durable Session shell must be stamped unlocked before ok:true.
 */
export async function POST(req: Request) {
  try {
    const user = await getServerUser();
    if (!user?.id) {
      return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
    }

    const json = await req.json().catch(() => null);
    const parsed = BodySchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "invalid_body" }, { status: 400 });
    }

    const product = parsed.data.product as PassProduct;
    if (!isPassProduct(product)) {
      return NextResponse.json({ ok: false, error: "invalid_product" }, { status: 400 });
    }

    // FU4 recovery: stamp-only, but only after durable PASS debit proof.
    if (parsed.data.recover_unlock_stamp === true) {
      if (product !== "pivot") {
        return NextResponse.json(
          { ok: false, error: "recover_stamp_pivot_only" },
          { status: 400 },
        );
      }
      const recovered = await recoverPivotUnlockStamp({
        userId: user.id,
        refId: parsed.data.ref_id,
      });
      if (!recovered.ok) {
        return NextResponse.json(
          {
            ok: false,
            error: recovered.error,
            reason: recovered.reason,
            stamp_recovery: true,
            pass_already_consumed: recovered.pass_already_consumed,
          },
          { status: recovered.status },
        );
      }
      return NextResponse.json({
        ok: true,
        enforced: isPassEnforceEnabled(product),
        reason: recovered.reason,
        stamp_recovery: true,
        already_entitled: true,
        debit_source: recovered.debit_source,
      });
    }

    if (!isPassEnforceEnabled(product)) {
      if (product === "pivot") {
        const stamp = await stampPivotOrFail(parsed.data.ref_id);
        if (!stamp.ok) {
          return NextResponse.json(
            {
              ok: false,
              error: "unlock_stamp_failed",
              reason: stamp.reason,
              stamp_recovery: true,
              pass_already_consumed: false,
            },
            { status: 503 },
          );
        }
      }
      return NextResponse.json({
        ok: true,
        enforced: false,
        reason: "enforce_off",
      });
    }

    const atmosRecordKey = parsed.data.atmos_record_key?.trim() ?? "";
    if (product === "atmos" && !atmosRecordKey) {
      return NextResponse.json({ ok: false, error: "atmos_record_required" }, { status: 400 });
    }

    // Atmos: active 30-day window for this account+record → no second Pass charge
    if (product === "atmos" && isSupabaseAdminConfigured()) {
      const admin = createSupabaseAdminClient();
      const { data: ent } = await admin
        .from("atmos_entitlements")
        .select("ends_at")
        .eq("user_id", user.id)
        .eq("record_key", atmosRecordKey)
        .maybeSingle();
      const endsAt = ent?.ends_at ? String(ent.ends_at) : null;
      if (endsAt && new Date(endsAt).getTime() > Date.now()) {
        return NextResponse.json({
          ok: true,
          enforced: true,
          already_entitled: true,
          reason: "atmos_entitled",
          atmos_ends_at: endsAt,
        });
      }
    }

    // Pivot: if shell already unlocked, do not charge again.
    if (product === "pivot") {
      const { readAuthoritativeSession } = await import(
        "@/lib/poju/session-authority/lifecycle"
      );
      const existing = await readAuthoritativeSession(parsed.data.ref_id);
      if (existing?.session_snapshot.unlock_status === "unlocked") {
        return NextResponse.json({
          ok: true,
          enforced: true,
          already_entitled: true,
          reason: "shell_already_unlocked",
        });
      }
    }

    const consumed = await consumePassSmart({
      userId: user.id,
      product,
      refId: parsed.data.ref_id,
      description: parsed.data.description,
    });

    // FU5: ok:true alone is not a debit — admin_unconfigured must fail closed.
    if (!consumed.ok || !isAuthoritativePassDebit(consumed)) {
      if (isAdminUnconfiguredPassResult(consumed)) {
        return NextResponse.json(
          {
            ok: false,
            error: "debit_service_unavailable",
            reason: "admin_unconfigured",
          },
          { status: 503 },
        );
      }
      const status = consumed.reason === "insufficient_balance" ? 402 : 500;
      return NextResponse.json(
        {
          ok: false,
          error: consumed.reason ?? "consume_failed",
          flex_balance: consumed.flexAfter,
          sub_balance: consumed.subAfter,
          pass_balance: consumed.balanceAfter,
        },
        { status },
      );
    }

    if (product === "pivot") {
      // Only after authoritative debit. Shared-pool → via household (+ required household_id).
      const shared =
        consumed.debitPool === "household_shared" &&
        typeof consumed.householdId === "string" &&
        Boolean(consumed.householdId.trim());
      await recordPivotUnlockDebitReceipt({
        userId: user.id,
        refId: parsed.data.ref_id,
        via: shared ? "household" : "user",
        householdId: shared ? consumed.householdId!.trim() : null,
      });
    }

    let atmosEndsAt: string | null = null;
    if (product === "atmos" && isSupabaseAdminConfigured()) {
      const admin = createSupabaseAdminClient();
      const { data, error } = await admin.rpc("grant_atmos_entitlement", {
        target_user_id: user.id,
        target_record_key: atmosRecordKey,
        target_ref_id: parsed.data.ref_id,
        days_valid: 30,
      });
      if (error) {
        console.error("[passes/unlock] atmos entitlement", error.code ?? error.message);
      } else {
        const row = Array.isArray(data) ? data[0] : data;
        if (row?.ends_at) atmosEndsAt = String(row.ends_at);
      }
    }

    if (product === "pivot") {
      const stamp = await stampPivotOrFail(parsed.data.ref_id);
      if (!stamp.ok) {
        // PASS already deducted — do not claim success; client recovers with debit proof.
        return NextResponse.json(
          {
            ok: false,
            error: "unlock_stamp_failed",
            reason: stamp.reason,
            stamp_recovery: true,
            pass_already_consumed: true,
            flex_balance: consumed.flexAfter,
            sub_balance: consumed.subAfter,
            pass_balance: consumed.balanceAfter,
          },
          { status: 503 },
        );
      }
    }

    return NextResponse.json({
      ok: true,
      enforced: true,
      reason: consumed.reason,
      pass_source: consumed.passSource,
      flex_balance: consumed.flexAfter,
      sub_balance: consumed.subAfter,
      pass_balance: consumed.balanceAfter,
      atmos_ends_at: atmosEndsAt,
      already_entitled: false,
    });
  } catch (error) {
    console.error("[passes/unlock]", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ ok: false, error: "unlock_failed" }, { status: 500 });
  }
}
