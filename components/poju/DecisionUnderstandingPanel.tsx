"use client";

import { useEffect, useRef, useState } from "react";
import type { POJUSessionState } from "@/lib/poju/types";
import {
  projectDecisionUnderstandingBox,
  type DecisionUnderstandingBoxView,
} from "@/lib/poju/decision-intake/ui-projection";

/** Unified Decision Understanding box — Session SoT or a per-turn snapshot. */
export function DecisionUnderstandingPanel({
  session,
  locale,
  box: boxProp,
  defaultExpanded = false,
}: {
  session?: POJUSessionState | null;
  locale: string;
  /** Frozen per-turn projection; when set, session is not required. */
  box?: DecisionUnderstandingBoxView | null;
  defaultExpanded?: boolean;
}) {
  const rootRef = useRef<HTMLElement | null>(null);
  const [expanded, setExpanded] = useState(defaultExpanded);
  const box =
    boxProp ??
    (session?.decision_understanding ? projectDecisionUnderstandingBox(session) : null);

  useEffect(() => {
    if (!expanded || !box) return;
    const onPointerDown = (event: PointerEvent) => {
      const root = rootRef.current;
      if (!root) return;
      const target = event.target;
      if (target instanceof Node && root.contains(target)) return;
      setExpanded(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [expanded, box]);

  if (!box) return null;

  const isZh = locale.toLowerCase().startsWith("zh");
  const title = isZh ? "\u51b3\u7b56\u7406\u89e3" : "DECISION UNDERSTANDING";
  const readinessTitle = isZh
    ? "\u51b3\u7b56\u4fe1\u606f\u6536\u96c6\u8fdb\u5ea6"
    : "Decision information collection";
  const currentTitle = isZh ? "\u5f53\u524d\u7406\u89e3" : "Current understanding";
  const understoodTitle = isZh
    ? "\u5df2\u7ecf\u660e\u786e\u7684\u51b3\u7b56\u4fe1\u606f"
    : "Decision information already clear";
  const needTitle = isZh
    ? "\u5f85\u4e86\u89e3\u7684\u4fe1\u606f\u9886\u57df"
    : "Information areas to understand";
  const formalQuestionTitle = isZh
    ? "\u672c\u8f6e\u5df2\u53d1\u9001\u7684\u6b63\u5f0f\u95ee\u9898"
    : "Formal question sent";
  const focusTitle = isZh ? "\u5f53\u524d\u7126\u70b9" : "Current focus";
  const conflictTitle = isZh ? "\u5c1a\u5f85\u6f84\u6e05\u7684\u77db\u76fe" : "Open conflicts";
  const naMarker = isZh ? "\u5df2\u786e\u8ba4\u4e0d\u9002\u7528" : "Not applicable";
  const progressHint = isZh
    ? "\u6309\u5f53\u524d\u9002\u7528\u5fc5\u8981\u4fe1\u606f\u9879\u7684\u5b9e\u9645\u6536\u96c6/\u660e\u786e\u5904\u7f6e\u6bd4\u4f8b\u8ba1\u7b97\uff1b100%\u4ec5\u8868\u793a\u5f53\u524d\u5fc5\u8981\u9879\u5df2\u6709\u56de\u5e94\u6216\u5904\u7f6e\uff0c\u4e0d\u4ee3\u8868\u62a5\u544a\u5df2\u53ef\u4ea4\u4ed8\u3002"
    : "Share of currently applicable required information items that have a response or explicit disposition. 100% means collection coverage only — not report delivery readiness.";
  const expandLabel = isZh ? "\u5c55\u5f00\u8be6\u60c5" : "Show details";
  const collapseLabel = isZh ? "\u6536\u8d77\u8be6\u60c5" : "Hide details";
  const formalQuestionSent = box.formal_question_sent?.length
    ? box.formal_question_sent
    : null;
  const focusLabel =
    formalQuestionSent && box.current_focus_label?.trim()
      ? !isZh && /[\u3400-\u9fff]/.test(box.current_focus_label)
        ? formalQuestionSent
        : box.current_focus_label.trim()
      : null;
  const focusHint = focusLabel ? `${focusTitle}\uff1a${focusLabel}` : null;
  const confirmHint =
    session?.agent_v2?.current_phase === "awaiting_confirmation" &&
    session.decision_understanding?.readiness.can_ask === false
      ? isZh
        ? "\u82e5\u5f53\u524d\u7406\u89e3\u51c6\u786e\uff0c\u8bf7\u5728\u4e0b\u65b9\u8f93\u5165\u6846\u5185\u9009\u62e9\u786e\u8ba4\uff1b\u82e5\u6709\u9057\u6f0f\u6216\u9700\u8981\u8865\u5145\uff0c\u8bf7\u76f4\u63a5\u5728\u8f93\u5165\u6846\u91cc\u8bf4\u660e\u3002"
        : "If this understanding is accurate, choose confirm in the input box below. To point out a gap or add something, type it directly in the input box."
      : null;
  // Coverage meter is separate from the understanding narrative.
  // Use the stamped percentage, including zero after a failed opening.
  const percent = box.progress_percent;
  const needGroups =
    box.still_need_groups?.length > 0
      ? box.still_need_groups
      : box.still_need.length > 0
        ? [{ id: "face" as const, title: needTitle, items: box.still_need }]
        : [];
  const formatUnderstood = (item: DecisionUnderstandingBoxView["already_understood"][number]) => {
    const kind = item.kind;
    if (kind === "decision_theme") {
      return isZh ? `\u51b3\u7b56\u4e3b\u9898\uff1a${item.label}` : `Decision theme: ${item.label}`;
    }
    if (kind === "subjective") {
      return isZh
        ? `\u7528\u6237\u8868\u8fbe\u7684\u4e3b\u89c2\u72b6\u6001\uff1a${item.label}`
        : `User-stated feeling: ${item.label}`;
    }
    if (kind === "desired_outcome") {
      return isZh
        ? `\u7528\u6237\u5e0c\u671b\u8fbe\u6210\u7684\u7ed3\u679c\uff1a${item.label}`
        : `Desired outcome: ${item.label}`;
    }
    if (kind === "user_asserted") {
      return isZh
        ? `\u7528\u6237\u9648\u8ff0\u7684\u73b0\u5b9e\u4fe1\u606f\uff1a${item.label}`
        : `User-stated reality (unverified): ${item.label}`;
    }
    if (kind === "reality") {
      return isZh
        ? `\u5df2\u786e\u8ba4\u7684\u73b0\u5b9e\u4fe1\u606f\uff1a${item.label}`
        : `Confirmed reality: ${item.label}`;
    }
    return item.label;
  };

  return (
    <section
      ref={rootRef}
      className="pchat__understanding-box"
      aria-label={title}
      data-expanded={expanded ? "true" : "false"}
    >
      <div className="pchat__understanding-box__summary">
        <div className="pchat__understanding-box__title">{title}</div>
        {box.current_intake_layer && (
          <div className="pchat__understanding-box__hint">
            {({
              problem_understanding: isZh ? "了解决策问题" : "Understanding the decision",
              desired_outcome: isZh ? "了解期望" : "Identifying your goal",
              report_details: isZh ? "收集决策细节" : "Gathering decision details",
              final_understanding_review: isZh ? "核对总结" : "Reviewing your summary",
            } as Record<string, string>)[box.current_intake_layer]}
          </div>
        )}
        {percent != null ? (
          <div className="pchat__understanding-box__readiness">
            <div className="pchat__understanding-box__title pchat__understanding-box__title--readiness">
              {readinessTitle}
              <span className="pchat__understanding-box__pct">{percent}%</span>
            </div>
            <div className="pchat__understanding-box__meter">
              <div className="pchat__understanding-box__bar">
                <div
                  className="pchat__understanding-box__bar-fill"
                  style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}
                />
              </div>
            </div>
            <div className="pchat__understanding-box__hint">{progressHint}</div>
          </div>
        ) : null}
        {focusHint ? <div className="pchat__understanding-box__hint">{focusHint}</div> : null}
        <button
          type="button"
          className="pchat__understanding-box__details-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? collapseLabel : expandLabel}
        </button>
      </div>
      {expanded ? (
        <div className="pchat__understanding-box__body">
          <div>
            <div className="pchat__understanding-box__label">{currentTitle}</div>
            <div className="pchat__understanding-box__text">{box.current_understanding ?? "\u2014"}</div>
          </div>
          <div>
            <div className="pchat__understanding-box__label">{understoodTitle}</div>
            {box.already_understood.length > 0 ? (
              <ul>
                {box.already_understood.map((item) => (
                  <li key={`${item.status}:${item.label}`}>
                    {formatUnderstood(item)}
                    {item.status === "n_a" ? (
                      <span className="pchat__understanding-box__hint"> {naMarker}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="pchat__understanding-box__text">{"\u2014"}</div>
            )}
          </div>
          {formalQuestionSent ? (
            <div>
              <div className="pchat__understanding-box__label">{formalQuestionTitle}</div>
              <div className="pchat__understanding-box__text">{formalQuestionSent}</div>
            </div>
          ) : null}
          {needGroups.length > 0 || box.conflicts.length > 0 || focusLabel ? (
            <div>
              <div className="pchat__understanding-box__label">{needTitle}</div>
              {focusLabel ? (
                <div className="pchat__understanding-box__text">
                  <strong>{focusTitle}</strong>
                  {"\uff1a"}
                  {focusLabel}
                </div>
              ) : null}
              {needGroups.map((group) => (
                <div key={group.id} className="pchat__understanding-box__need-group">
                  <div className="pchat__understanding-box__hint">{group.title}</div>
                  <ul>
                    {group.items.map((item) => (
                      <li key={`${group.id}:${item}`}>{item}</li>
                    ))}
                  </ul>
                </div>
              ))}
              {box.conflicts.length > 0 ? (
                <ul>
                  {box.conflicts.map((item) => (
                    <li key={`conflict:${item}`}>
                      {conflictTitle}: {item}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          {/* DI21-E: live personal-pattern / PPI removed — MessageBubble corner owns DI2.1 analysis. */}
          {/* Formal question also remains in the assistant chat bubble; labelled field is status only. */}
          {confirmHint ? <div className="pchat__understanding-box__hint">{confirmHint}</div> : null}
        </div>
      ) : null}
    </section>
  );
}
