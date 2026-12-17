/**
 * Production transcript → PojuChat message props.
 *
 * SSOT for the filter/map that POJUChatUI previously inlined in useMemo.
 * Tests must call this same helper — do not re-implement a parallel mirror.
 */

import { isCenterChatReportDump } from "@/lib/poju/center-chat-transcript";
import {
  dedupeWelcomeMessages,
  isWelcomeHeroMessage,
} from "@/lib/poju/chat-bootstrap";
import { isDecisionIntakeV2Session } from "@/lib/poju/decision-intake/decision-report-client";
import {
  dedupePreviewMatrixMessages,
  isEnergyMatrixMessage,
} from "@/lib/poju/preview-unlock";
import type { POJUMessage, POJUSessionState } from "@/lib/poju/types";

export type PojuChatTranscriptMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  editable: boolean;
  suppressScrollAnchor: boolean;
};

export type PaintPendingUser = {
  id: string;
  content: string;
};

/**
 * Filter session messages to the center-chat transcript (pre–PojuChat props).
 * Matches POJUChatUI `visibleMessages` rules.
 */
export function filterVisibleChatMessages(
  session: POJUSessionState,
): POJUMessage[] {
  const displaySession = dedupeWelcomeMessages(
    dedupePreviewMatrixMessages(session),
  );
  const di2SessionActive = isDecisionIntakeV2Session(displaySession);
  return displaySession.messages.filter(
    (m) =>
      m.role !== "system" &&
      !m.content.trim().startsWith("[SYSTEM:") &&
      m.meta?.kind !== "paywall" &&
      !isCenterChatReportDump(m) &&
      !(
        di2SessionActive &&
        (m.meta?.segment2_analysis ||
          m.meta?.segment2_bridge_question ||
          m.meta?.segment2_agenda_bridge_failed)
      ),
  );
}

/**
 * Map authoritative session messages to the exact props shape passed to PojuChat.
 *
 * @param deliveryPageActive When true, center transcript is empty (book owns UI).
 * @param paintPendingUser Optimistic user bubble while the turn is in flight.
 */
export function sessionToPojuChatMessages(input: {
  session: POJUSessionState;
  deliveryPageActive?: boolean;
  paintPendingUser?: PaintPendingUser | null;
}): PojuChatTranscriptMessage[] {
  if (input.deliveryPageActive) return [];

  const visible = filterVisibleChatMessages(input.session);
  const list: PojuChatTranscriptMessage[] = visible
    .filter((m) => !isEnergyMatrixMessage(m))
    .filter((m) => !isWelcomeHeroMessage(m))
    .map((m) => ({
      id: m.client_id ?? m.timestamp,
      role: m.role as "user" | "assistant",
      content: m.content,
      editable: m.role === "user" && !m.is_rejected,
      suppressScrollAnchor: Boolean(m.meta?.segment2_bridge_question),
    }));

  const pending = input.paintPendingUser;
  if (pending) {
    const already = list.some(
      (m) =>
        m.id === pending.id ||
        (m.role === "user" && m.content.trim() === pending.content.trim()),
    );
    if (!already) {
      list.push({
        id: pending.id,
        role: "user",
        content: pending.content,
        editable: false,
        suppressScrollAnchor: false,
      });
    }
  }
  return list;
}
