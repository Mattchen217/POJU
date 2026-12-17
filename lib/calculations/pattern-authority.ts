/**
 * Pure pattern authority selection for ProfileStructured (PFA Phase-1-FU2).
 * Single source used by buildProfileStructured — tested without full chart build.
 */

import type { PatternHeuristic } from "@/lib/calculations/pattern-heuristic";
import type {
  ProfilePatternAuthority,
  ProfilePatternStructure,
} from "@/lib/calculations/build-profile-structured";

export function isGenericDiagnosisPattern(diagnosisPattern: string): boolean {
  const t = diagnosisPattern.trim();
  return !t || /^日主/.test(t) || t.length < 4 || /四柱/.test(t);
}

export type ResolvedProfilePattern = {
  pattern: string;
  pattern_authority: ProfilePatternAuthority;
  pattern_structure?: ProfilePatternStructure;
};

/**
 * Decide authoritative pattern label + optional structured concepts.
 * Never attach a heuristic structure that conflicts with non-generic diagnosis prose.
 */
export function resolveProfilePatternSelection(input: {
  diagnosisPattern: string;
  patternHeuristic: PatternHeuristic | null;
}): ResolvedProfilePattern {
  const diagnosisPattern = String(input.diagnosisPattern ?? "").trim();
  const heuristic = input.patternHeuristic;
  const generic = isGenericDiagnosisPattern(diagnosisPattern);

  const heuristicStructure = (h: PatternHeuristic): ProfilePatternStructure => ({
    id: h.id,
    concepts: [...h.concepts],
    relation: h.relation,
    qualification: h.qualification,
    // Precise concept-array provenance — not the whole pattern_structure object.
    source_fields: [
      "structured.pattern",
      "structured.pattern_structure.concepts",
      "structured.strength",
    ],
  });

  if (generic) {
    if (heuristic) {
      return {
        pattern: heuristic.han,
        pattern_authority: "heuristic",
        pattern_structure: heuristicStructure(heuristic),
      };
    }
    if (diagnosisPattern) {
      return {
        pattern: diagnosisPattern,
        pattern_authority: "diagnosis",
      };
    }
    return {
      pattern: "扶抑正格",
      pattern_authority: "fallback_default",
    };
  }

  // Non-generic diagnosis is authoritative prose.
  if (heuristic && heuristic.han === diagnosisPattern) {
    return {
      pattern: diagnosisPattern,
      pattern_authority: "diagnosis",
      pattern_structure: heuristicStructure(heuristic),
    };
  }
  return {
    pattern: diagnosisPattern,
    pattern_authority: "diagnosis",
  };
}
