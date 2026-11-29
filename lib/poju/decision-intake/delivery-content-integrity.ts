import { sha256Hex } from "@/lib/sha256";

/**
 * Cross-runtime content integrity digest for local persist + server ACK matching.
 */
export function computeDeliveryContentIntegrity(input: {
  report_job_id: string;
  full_text: string;
  committed_at: string;
}): string {
  const payload = `poju-delivery-integrity|${input.report_job_id}|${input.committed_at}|${input.full_text}`;
  return sha256Hex(new TextEncoder().encode(payload));
}
