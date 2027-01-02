"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { clsx } from "clsx";

import {
  GLOSS_TOKEN_PATTERN,
  plainByTermId,
  stripBrokenMarkers,
  TERM_MARKER_PATTERN,
  uiTermById,
  unescapeGlossPart,
  unescapeMarkerPart,
  prepareTextForGlossaryRender,
  prepareBodyTextForGlossaryRender,
  type MarkLayer,
} from "@/lib/llm/sanitize/compliance-terms";
import { glossOf, termOf } from "@/lib/glossary/pojulife-terms";
import { termPolarityById, type TermPolarity } from "@/lib/glossary/term-polarity";
import { toGlossaryLocale } from "@/lib/glossary/term-glossary";
import {
  isPeelClusterGap,
  joinPeelGlosses,
  joinPeelSoftLabels,
  MAX_PEEL_CLUSTER_ATOMS,
  mergePeelPolarities,
} from "@/lib/poju/peel-term-cluster";
import { MatrixElementLabel } from "@/components/poju/MatrixElementLabel";

import "@/styles/glossary.css";

const WUXING_SLUGS = new Set(["wood", "fire", "earth", "metal", "water"]);

type Props = { text: string; locale: string };

/** Glossary pipeline assumes string; objects (e.g. raw RiskItem) must not reach `.includes`. */
function asGlossaryInput(text: unknown): string {
  if (typeof text === "string") return text;
  if (text == null) return "";
  if (typeof text === "number" || typeof text === "boolean") return String(text);
  return "";
}

const GLOSSARY_POP_WIDTH = 280;
const GLOSSARY_POP_GAP = 8;
const GLOSSARY_POP_Z = 10000;

type PopPlacement = "below" | "above";

function computeGlossaryPopPosition(anchor: DOMRect): {
  top: number;
  left: number;
  placement: PopPlacement;
  width: number;
} {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(GLOSSARY_POP_WIDTH, vw * 0.78);

  let left = anchor.left;
  if (left + width > vw - 12) left = Math.max(12, vw - width - 12);
  if (left < 12) left = 12;

  const belowTop = anchor.bottom + GLOSSARY_POP_GAP;
  const spaceBelow = vh - belowTop;
  const spaceAbove = anchor.top - GLOSSARY_POP_GAP;
  const placement: PopPlacement = spaceBelow < 96 && spaceAbove > spaceBelow ? "above" : "below";
  const top = placement === "below" ? belowTop : anchor.top - GLOSSARY_POP_GAP;

  return { top, left, placement, width };
}

function TermMark({
  visible,
  plain,
  polarity = "neutral",
  /** hover = matrix/zodiac full soft; default = delivery soft (may truncate long labels). */
  mode = "ellipsis",
  /** evidence layer: wrap soft as [软译] + dashed underline for adjacent-term readability. */
  bracketSoft = false,
}: {
  visible: string;
  plain: string;
  polarity?: TermPolarity;
  mode?: "ellipsis" | "hover";
  bracketSoft?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [popStyle, setPopStyle] = useState<{
    top: number;
    left: number;
    width: number;
    placement: PopPlacement;
  } | null>(null);
  const id = useId();
  const anchorRef = useRef<HTMLSpanElement>(null);
  const popRef = useRef<HTMLSpanElement>(null);
  const hoverCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelHoverClose = () => {
    if (hoverCloseTimer.current) {
      clearTimeout(hoverCloseTimer.current);
      hoverCloseTimer.current = null;
    }
  };

  const scheduleHoverClose = () => {
    cancelHoverClose();
    hoverCloseTimer.current = setTimeout(() => setOpen(false), 140);
  };

  const openFromHover = () => {
    cancelHoverClose();
    setOpen(true);
  };

  const updatePopPosition = () => {
    const el = anchorRef.current;
    if (!el) return;
    setPopStyle(computeGlossaryPopPosition(el.getBoundingClientRect()));
  };

  useLayoutEffect(() => {
    if (!open) {
      setPopStyle(null);
      return;
    }
    updatePopPosition();
    window.addEventListener("resize", updatePopPosition);
    window.addEventListener("scroll", updatePopPosition, true);
    return () => {
      window.removeEventListener("resize", updatePopPosition);
      window.removeEventListener("scroll", updatePopPosition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (ev: Event) => {
      const target = ev.target as Node;
      if (anchorRef.current?.contains(target)) return;
      if (popRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const toggle = () => setOpen((o) => !o);

  const fullLabel = (visible.trim() || plain.trim());
  const softLabel = mode === "hover" ? fullLabel : fullLabel.slice(0, 12);
  const displayLabel = bracketSoft ? `[${softLabel}]` : softLabel;
  const detail = plain.trim();

  const popNode =
    open && detail && popStyle ? (
      <span
        ref={popRef}
        id={id}
        role="tooltip"
        className={`glossary-pop glossary-pop--portal glossary-pop--${polarity}${
          popStyle.placement === "above" ? " glossary-pop--above" : ""
        }`}
        style={{
          top: popStyle.top,
          left: popStyle.left,
          width: popStyle.width,
          maxWidth: popStyle.width,
          zIndex: GLOSSARY_POP_Z,
        }}
        onMouseEnter={cancelHoverClose}
        onMouseLeave={scheduleHoverClose}
      >
        <span className="glossary-pop__title">{softLabel}</span>
        <span className="glossary-pop__body">{detail}</span>
      </span>
    ) : null;

  const portal =
    typeof document !== "undefined" && popNode
      ? createPortal(popNode, anchorRef.current?.closest("dialog.eos-reading") ?? document.body)
      : null;

  // Soft golden word + underline carries interaction (desktop hover / tap / keyboard).
  // Evidence layer uses [软译] brackets so adjacent marks stay readable.
  const onWordKeyDown = (e: ReactKeyboardEvent<HTMLSpanElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggle();
    }
  };

  const wordClass = clsx(
    "term-mark__word",
    detail && "term-mark__word--interactive",
    bracketSoft && "term-mark__word--bracket",
  );

  return (
    <span
      ref={anchorRef}
      className={`term-mark term-mark--${polarity}${mode === "hover" ? " term-mark--hover" : ""}${
        bracketSoft ? " term-mark--bracket" : ""
      }`}
    >
      {detail ? (
        <span
          className={wordClass}
          role="button"
          tabIndex={0}
          aria-label="Explain term"
          aria-describedby={open ? id : undefined}
          onMouseEnter={openFromHover}
          onMouseLeave={scheduleHoverClose}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onClick={toggle}
          onKeyDown={onWordKeyDown}
        >
          {displayLabel}
        </span>
      ) : (
        <span className={wordClass}>{displayLabel}</span>
      )}
      {portal}
    </span>
  );
}

/** SSOT soft label + hover/tap gloss — dotted underline; word itself is the opener. */
export function SoftTermHover({
  slug,
  locale,
  fallback,
  className,
}: {
  slug: string;
  locale: string;
  fallback?: string;
  className?: string;
}) {
  // Matrix façade: classic 金木水火土 / Wood (木) — not soft Growth/Radiance.
  if (WUXING_SLUGS.has(slug)) {
    return (
      <MatrixElementLabel element={slug} locale={locale} className={className} />
    );
  }
  const soft = termOf(slug, locale) ?? fallback ?? "";
  const plain = glossOf(slug, locale) ?? "";
  if (!soft) return fallback ? <>{fallback}</> : null;
  return (
    <span className={className}>
      <TermMark
        visible={soft}
        plain={plain}
        polarity={termPolarityById(slug)}
        mode="hover"
      />
    </span>
  );
}

/** Legacy ⟦g|display|plain⟧ — still rendered for older cached deliveries. */
function LegacyGlossMark({ display, plain }: { display: string; plain: string }) {
  return <TermMark visible={display} plain={plain} />;
}

function renderPlainSegment(segment: string, keyPrefix: number): ReactNode[] {
  if (!segment) return [];
  const clean = stripBrokenMarkers(segment);
  if (!clean) return [];

  const parts: ReactNode[] = [];
  const boldRe = /\*\*([^*]+)\*\*/g;
  let last = 0;
  let ki = 0;
  let m: RegExpExecArray | null;

  boldRe.lastIndex = 0;
  while ((m = boldRe.exec(clean)) !== null) {
    if (m.index > last) {
      parts.push(
        <span key={`plain-${keyPrefix}-${ki++}`}>{clean.slice(last, m.index)}</span>,
      );
    }
    parts.push(
      <strong key={`bold-${keyPrefix}-${ki++}`} className="reading-strong">
        {m[1]}
      </strong>,
    );
    last = m.index + m[0].length;
  }

  if (last < clean.length) {
    parts.push(<span key={`plain-${keyPrefix}-${ki++}`}>{clean.slice(last)}</span>);
  }

  return parts.length ? parts : [<span key={`plain-${keyPrefix}`}>{clean}</span>];
}

function findNextMarker(
  text: string,
  from: number,
): { index: number; raw: string; kind: "t" | "g"; groups: string[] } | null {
  TERM_MARKER_PATTERN.lastIndex = from;
  GLOSS_TOKEN_PATTERN.lastIndex = from;
  const tMatch = TERM_MARKER_PATTERN.exec(text);
  const gMatch = GLOSS_TOKEN_PATTERN.exec(text);
  if (!tMatch && !gMatch) return null;
  if (tMatch && (!gMatch || tMatch.index <= gMatch.index)) {
    return {
      index: tMatch.index,
      raw: tMatch[0],
      kind: "t",
      groups: [tMatch[1], tMatch[2], tMatch[3] ?? ""],
    };
  }
  return {
    index: gMatch!.index,
    raw: gMatch![0],
    kind: "g",
    groups: [gMatch![1], gMatch![2]],
  };
}

/** Max paren term marks rendered per paragraph (density cap). */
const MAX_PAREN_MARKS_PER_PARAGRAPH = 2;
/**
 * 依据层：金字全显、默认折叠、允许"不好读"。
 * 【不封顶】—— 必须与门禁 auditTermMarkerDensity 的依据上限一致（那边已取消上限）。
 * 若这里留一个有限值，门禁放行 7 个、渲染只显 N 个 → 第 N+1 个起有金字无下划线、点不开
 * （就是反复出现过的"金字点不开"）。个数由内容侧「只留承重锚点」控，不在渲染层砍。
 */
const MAX_PAREN_MARKS_EVIDENCE = Number.POSITIVE_INFINITY;

function parseMarkedText(
  text: string,
  locale: string,
  keyBase: number,
  dedupeScope?: Set<string>,
  maxParenMarks = MAX_PAREN_MARKS_PER_PARAGRAPH,
  /** evidence: tooltip always SSOT glossOf (ignore model situational slot). */
  tooltipMode: "contextual" | "gloss" = "contextual",
  bracketSoft = false,
  /**
   * DI21-G-R1: evidence allows the same term id to stay interactive on every
   * occurrence; legacy/body keep first-occurrence-only density dedupe.
   */
  suppressRepeatMarks = true,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  const glossaryLocale = toGlossaryLocale(locale);
  const seenInParagraph = dedupeScope ?? new Set<string>();
  let parenMarks = 0;
  let cursor = 0;
  let keyIdx = 0;

  while (cursor < text.length) {
    const next = findNextMarker(text, cursor);
    if (!next) {
      nodes.push(...renderPlainSegment(text.slice(cursor), keyBase + keyIdx++));
      break;
    }
    if (next.index > cursor) {
      nodes.push(...renderPlainSegment(text.slice(cursor, next.index), keyBase + keyIdx++));
    }
    if (next.kind === "t") {
      type PeelAtom = {
        termId: string;
        soft: string;
        plain: string;
        polarity: TermPolarity;
        slot2: string;
        end: number;
      };
      const resolveAtom = (
        hit: { raw: string; groups: string[] },
        hitIndex: number,
      ): PeelAtom | null => {
        const termId = hit.groups[0] ?? "";
        const slot2 = unescapeMarkerPart(hit.groups[1] ?? "").trim();
        const isThreeSlot = (hit.raw.match(/\|/g) || []).length >= 2;
        const slot3 = isThreeSlot
          ? unescapeMarkerPart(hit.groups[2] ?? "").trim()
          : "";
        const ui = uiTermById(termId, glossaryLocale);
        const soft = termOf(termId, glossaryLocale) || ui?.soft || "";
        const plain =
          tooltipMode === "gloss"
            ? glossOf(termId, glossaryLocale) ||
              ui?.plain ||
              plainByTermId(termId, glossaryLocale) ||
              ""
            : (isThreeSlot ? slot3 : slot2) ||
              glossOf(termId, glossaryLocale) ||
              ui?.plain ||
              plainByTermId(termId, glossaryLocale) ||
              "";
        if (!soft) return null;
        return {
          termId,
          soft,
          plain,
          polarity: ui?.polarity ?? termPolarityById(termId),
          slot2,
          end: hitIndex + hit.raw.length,
        };
      };

      const first = resolveAtom(next, next.index);
      if (!first) {
        const termId = next.groups[0] ?? "";
        const slot2 = unescapeMarkerPart(next.groups[1] ?? "").trim();
        const ui = uiTermById(termId, glossaryLocale);
        const plain =
          glossOf(termId, glossaryLocale) ||
          ui?.plain ||
          plainByTermId(termId, glossaryLocale) ||
          slot2 ||
          termId;
        nodes.push(
          <span key={`t-unk-${keyBase}-${keyIdx++}`}>{plain}</span>,
        );
        cursor = next.index + next.raw.length;
        continue;
      }

      const atoms: PeelAtom[] = [first];
      let clusterEnd = first.end;
      while (atoms.length < MAX_PEEL_CLUSTER_ATOMS) {
        const peek = findNextMarker(text, clusterEnd);
        if (!peek || peek.kind !== "t") break;
        if (!isPeelClusterGap(text.slice(clusterEnd, peek.index))) break;
        const atom = resolveAtom(peek, peek.index);
        if (!atom) break;
        atoms.push(atom);
        clusterEnd = atom.end;
      }

      const softOnly = joinPeelSoftLabels(atoms.map((a) => a.soft));
      const plain = joinPeelGlosses(atoms.map((a) => a.plain));
      const polarity = mergePeelPolarities(atoms.map((a) => a.polarity));
      const anySeen = atoms.some((a) => seenInParagraph.has(a.termId));
      for (const a of atoms) seenInParagraph.add(a.termId);

      const repeatBlocked = suppressRepeatMarks && anySeen;
      if (repeatBlocked || parenMarks >= maxParenMarks) {
        nodes.push(
          <span key={`t-dup-${keyBase}-${keyIdx++}`}>{softOnly}</span>,
        );
      } else {
        parenMarks += 1;
        nodes.push(
          <TermMark
            key={`t-${keyBase}-${keyIdx++}`}
            visible={softOnly}
            plain={plain}
            polarity={polarity}
            bracketSoft={bracketSoft}
            mode={atoms.length > 1 ? "hover" : "ellipsis"}
          />,
        );
      }
      cursor = clusterEnd;
      continue;
    } else {
      const display = unescapeGlossPart(next.groups[0]);
      const plain = unescapeGlossPart(next.groups[1]);
      nodes.push(
        <LegacyGlossMark key={`g-${keyBase}-${keyIdx++}`} display={display} plain={plain} />,
      );
    }
    cursor = next.index + next.raw.length;
  }

  return nodes;
}

/** Inline marked text — optional shared dedupeScope for section-level golden-term density. */
export function MarkedInline({
  text,
  locale,
  dedupeScope,
  keyBase = 0,
  layer = "legacy",
  bracketSoft,
}: {
  text: string;
  locale: string;
  dedupeScope?: Set<string>;
  keyBase?: number;
  /**
   * body=正文剥离标记 / evidence|legacy=自动打标软译 /
   * passthrough=诊断：不剥离、不软译、不自动打标（仅解析已有 ⟦t:⟧）。
   */
  layer?: MarkLayer | "passthrough";
  /**
   * Evidence layer normally wraps soft as [软译]. Set false for cleaner book UI
   * (gold underline only, no literal brackets).
   */
  bracketSoft?: boolean;
}) {
  const input = asGlossaryInput(text);
  // Block 62/63 — UI compliance net: autoMarkBareTerms inside prepareTextForGlossaryRender (before parse).
  // body 层不走这条 —— 正文零金字，裸词改走「替换成白话」的 prepareBodyTextForGlossaryRender。
  const prepared =
    layer === "passthrough"
      ? input
      : layer === "body"
        ? prepareBodyTextForGlossaryRender(input, locale)
        : prepareTextForGlossaryRender(input, locale);
  const maxParenMarks =
    layer === "evidence" ? MAX_PAREN_MARKS_EVIDENCE : MAX_PAREN_MARKS_PER_PARAGRAPH;
  const tooltipMode = layer === "evidence" ? "gloss" : "contextual";
  const useBracketSoft =
    typeof bracketSoft === "boolean" ? bracketSoft : layer === "evidence";
  const hasMarkers = prepared.includes("⟦t:") || prepared.includes("⟦g|");

  // Paragraph-scoped density: ≤2 paren marks / paragraph for legacy/body.
  // Evidence: unlimited marks; repeats stay interactive (DI21-G-R1).
  const paragraphs = prepared.split(/(\n\n+)/);
  const globalSeen = dedupeScope ?? new Set<string>();
  const suppressRepeatMarks = layer !== "evidence";
  const nodes: ReactNode[] = [];
  let kb = keyBase;
  for (let i = 0; i < paragraphs.length; i++) {
    const chunk = paragraphs[i]!;
    if (/^\n\n+$/.test(chunk)) {
      nodes.push(<span key={`para-sep-${kb++}`}>{chunk}</span>);
      continue;
    }
    // Evidence: fresh per-paragraph set so cross-paragraph repeats stay interactive.
    // Legacy/body: inherit globalSeen for first-occurrence density.
    const paraSeen = suppressRepeatMarks
      ? new Set<string>(globalSeen)
      : new Set<string>();
    nodes.push(
      ...parseMarkedText(
        chunk,
        locale,
        kb++,
        paraSeen,
        maxParenMarks,
        tooltipMode,
        useBracketSoft,
        suppressRepeatMarks,
      ),
    );
    if (suppressRepeatMarks) {
      for (const id of paraSeen) globalSeen.add(id);
    }
  }

  if (!hasMarkers) {
    const clean = stripBrokenMarkers(prepared);
    return <>{nodes.length ? nodes : clean}</>;
  }

  return <>{nodes.length ? nodes : stripBrokenMarkers(prepared)}</>;
}

export function GlossaryText({
  text,
  locale,
  layer = "legacy",
  bracketSoft,
}: Props & {
  layer?: MarkLayer | "passthrough";
  bracketSoft?: boolean;
}) {
  return (
    <MarkedInline text={text} locale={locale} layer={layer} bracketSoft={bracketSoft} />
  );
}
