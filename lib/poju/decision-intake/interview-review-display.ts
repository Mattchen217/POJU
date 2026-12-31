import type { FinalReviewProjection } from "./light-interview-final-review";
import type { POJUSessionState } from "@/lib/poju/types";

export const areaLabels: Record<string, readonly string[]> = {
  "DIR-DEF-QUESTION": ["The decision to make","Decisión que tomar","Décision à prendre","Anstehende Entscheidung"],
  "DIR-DEF-OUTCOME": ["Desired outcome","Resultado deseado","Résultat souhaité","Gewünschtes Ergebnis"],
  "DIR-DEF-STAKES": ["What you could lose","Qué podrías perder","Ce que vous pourriez perdre","Was auf dem Spiel steht"],
  "DIR-DEF-PRIORITIES": ["Your priorities","Tus prioridades","Vos priorités","Deine Prioritäten"],
  "DIR-DEF-UNACCEPTABLE": ["Unacceptable outcomes","Resultados inaceptables","Résultats inacceptables","Inakzeptable Ergebnisse"],
  "DIR-OPT-ON-TABLE": ["Available options","Opciones disponibles","Options possibles","Verfügbare Möglichkeiten"],
  "DIR-STATUS-QUO": ["Your current situation","Situación actual","Situation actuelle","Aktuelle Situation"],
  "DIR-OPT-CONSTRAINTS": ["Limits on time, money and responsibilities","Límites de tiempo, dinero y obligaciones","Limites de temps, de budget et de disponibilité","Grenzen bei Zeit, Geld und Verpflichtungen"],
  "DIR-OPT-IRREV": ["What would be hard to reverse","Qué sería difícil de revertir","Ce qui serait difficile à annuler","Schwer umkehrbare Folgen"],
  "DIR-PAST-ATTEMPTS": ["Past attempts and lessons","Intentos anteriores y aprendizajes","Essais passés et enseignements","Bisherige Versuche und Erkenntnisse"],
  "DIR-TIMING-WINDOW": ["Decision deadline","Plazo para decidir","Délai de décision","Entscheidungsfrist"],
  "DIR-RISK-TOLERANCE": ["Worst outcome you could tolerate","Peor resultado tolerable","Pire résultat acceptable","Schlimmster tragbarer Ausgang"],
  "DIR-EXIT-CRITERIA": ["When to stop or change course","Cuándo parar o cambiar de rumbo","Quand arrêter ou changer de cap","Wann ein Wechsel oder Ausstieg nötig ist"],
  "DIR-VALIDATION-CAPACITY": ["What you can check at low cost","Qué puedes comprobar a bajo coste","Ce que vous pouvez vérifier à peu de frais","Was sich günstig prüfen lässt"],
  "DIR-STAKEHOLDERS": ["People affected","Personas afectadas","Personnes concernées","Betroffene Personen"],
  "DIR-REL-DYNAMICS": ["Relationship dynamics","Dinámica de las relaciones","Dynamique des relations","Beziehungsdynamik"],
  "DIR-JOB-OFFER": ["Job offer details","Detalles de la oferta laboral","Détails de l’offre d’emploi","Details zum Stellenangebot"],
  "DIR-BIZ-MODEL": ["Business model","Modelo de negocio","Modèle économique","Geschäftsmodell"],
  "DIR-LOCALE-MOVE": ["Relocation details","Detalles de la mudanza","Détails du déménagement","Umzugsdetails"],
  "DIR-EDU-PATH": ["Education options","Opciones educativas","Parcours possibles","Bildungswege"],
};


export function hasCompleteReview(session: POJUSessionState) {
  const state = session.decision_understanding;
  const progress = state?.readiness_progress;
  return !!state?.review_decision && state.current_intake_layer === "final_understanding_review" &&
    !state.last_sent_question && progress?.complete === true && progress.percent === 100 &&
    !!progress.total_count && progress.collected_count === progress.total_count;
}

const zh: Record<string,string> = {
  "DIR-DEF-QUESTION": "决策问题",
  "DIR-DEF-OUTCOME": "期望结果",
  "DIR-DEF-STAKES": "可能的损失",
  "DIR-DEF-PRIORITIES": "优先顺序",
  "DIR-DEF-UNACCEPTABLE": "不可接受的结果",
  "DIR-OPT-ON-TABLE": "可选方案",
  "DIR-STATUS-QUO": "当前情况",
  "DIR-OPT-CONSTRAINTS": "现实限制",
  "DIR-OPT-IRREV": "难以逆转的事项",
  "DIR-PAST-ATTEMPTS": "以往尝试",
  "DIR-TIMING-WINDOW": "时间安排",
  "DIR-RISK-TOLERANCE": "风险承受范围",
  "DIR-EXIT-CRITERIA": "退出或调整条件",
  "DIR-VALIDATION-CAPACITY": "可低成本验证的事项",
  "DIR-STAKEHOLDERS": "相关人员",
  "DIR-REL-DYNAMICS": "关系与互动",
  "DIR-JOB-OFFER": "岗位详情",
  "DIR-BIZ-MODEL": "经营模式",
  "DIR-LOCALE-MOVE": "搬迁条件",
  "DIR-EDU-PATH": "教育选择",
};
const copy = {
  title:["请核对这份决策清单","Review your decision details","Revisa los datos de tu decisión","Vérifiez les éléments de votre décision","Prüfe deine Entscheidungsgrundlagen"],
  other:["其他现实信息","Other details","Otros datos","Autres éléments","Weitere Angaben"],
  source:["最初的描述（供核对）","Original description for reference","Descripción original","Description initiale","Ursprüngliche Beschreibung"],
  boundary:["信息边界","Information limits","Límites de la información","Limites des informations","Aussagegrenzen"],
  user_estimate:["估计，未经核实","Estimate, unverified","Estimación sin verificar","Estimation non vérifiée","Ungeprüfte Schätzung"],
  unknown:["未知","Unknown","Desconocido","Inconnu","Unbekannt"],
  declined:["未提供","Not disclosed","No revelado","Non communiqué","Nicht angegeben"],
  not_applicable:["不适用","Not applicable","No aplicable","Sans objet","Nicht zutreffend"],
  unverified:["未核实","Unverified","Sin verificar","Non vérifié","Ungeprüft"],
  confirm:["确认并生成报告","Confirm and generate report","Confirmar y generar informe","Confirmer et générer le rapport","Bestätigen und Bericht erstellen"],
  hint:["如果这份总结还不完整，请输入需要补充或更正的内容…","If this summary is incomplete, add or correct details here…","Si falta algo, añade o corrige los datos aquí…","Si ce résumé est incomplet, ajoutez ou corrigez des éléments ici…","Falls etwas fehlt, ergänze oder korrigiere es hier…"],
  test:["开发测试仅核对交接，不生成报告。","Development test only. This checks the handoff without generating a report.","Prueba de entrega sin generar informe.","Test de transmission sans génération de rapport.","Übergabetest ohne Berichtserstellung."],
  busy:["正在确认…","Confirming…","Confirmando…","Confirmation…","Bestätigung läuft…"],
  failed:["无法核实确认状态，请勿重复提交。","Could not verify confirmation. Please do not submit again.","No se pudo verificar. No vuelvas a enviar.","Confirmation non vérifiée. Ne renvoyez pas.","Bestätigung nicht überprüfbar. Bitte nicht erneut senden."],
  done:["已确认。开发测试已完成交接，未生成报告。","Confirmed. Test handoff complete. No report was generated.","Confirmado. Prueba realizada sin generar informe.","Confirmation reçue. Test terminé sans rapport.","Bestätigt. Übergabe getestet, kein Bericht erstellt."],
};

export function reviewCopy(locale?: string | null) {
  const i = ["zh","en","es","fr","de"].indexOf((locale ?? "en").toLowerCase().split("-")[0]);
  const n = i < 0 ? 1 : i;
  const label = (key: keyof typeof copy) => copy[key][n]!;
  const area = (id: string) => (n === 0 ? zh[id] :
    areaLabels[id]?.[n-1]) || label("other");
  return {label,area};
}

// Only the decision framing comes from the model. Every confirmable detail
// remains visible in the same order-independent projection checked on receipt.
export function renderReview(review: FinalReviewProjection, session?: POJUSessionState) {
  const {label,area} = reviewCopy(session?.locked_output_locale);
  const groups = new Map<string, Set<string>>();
  const clean = (text: string) => text.trim().replace(/\s+/gu," ");
  const add = (heading:string,text:string) => {
    if (!clean(text)) return;
    if (!groups.has(heading)) groups.set(heading,new Set());
    groups.get(heading)!.add(clean(text));
  };
  const framing = session?.decision_understanding?.review_decision?.decision;
  const original = review.decision_question?.trim();
  const goal = review.desired_outcome?.trim();
  const question = framing || original;
  if (question) add(area("DIR-DEF-QUESTION"),question);
  const refs = new Map(review.evidence_refs.map(r => [r.id,r]));
  const byDir = new Map<string,string[]>();
  const source = new Set<string>();
  for (const detail of review.key_details) {
    const text = detail.display_text.trim();
    if (!text) continue;
    const active = detail.evidence_ids.map(id=>refs.get(id)).filter(r=>r?.current);
    if (active.every(r=>r?.roles.includes("opening_user_statement")) && original?.startsWith(text)) continue;
    const grades = [...new Set(detail.classifications.flatMap(c =>
      c === "user_estimate" || c === "unknown" || c === "declined" || c === "not_applicable" || c === "unverified" ? [label(c)] : []))];
    const item = grades.length ? "["+grades.join(", ")+"] "+text : text;
    const seed = active.find(ref => ref?.id === "fact_dq_"+session?.decision_context?.context_id &&
      ref.roles.includes("decision_question"));
    if (text === original || seed) {
      const full = seed && session?.messages.find(m => m.role === "user" && m.client_id === seed.source_turn_id)?.content;
      const truncated = full && full.trim().startsWith(text) && full.trim().length > text.length;
      if (text !== question || grades.length) source.add(truncated ? item+"…" : item);
      continue;
    }
    const dir = active.flatMap(r=>r?.related_dir_ids ?? []).find(id=>areaLabels[id]) ??
      (active.some(r=>r?.kind==="constraint") ? "DIR-OPT-CONSTRAINTS" : "");
    const list = byDir.get(dir) ?? [];
    list.push(item);
    byDir.set(dir,list);
  }
  if (goal && !review.key_details.some(d=>d.display_text.trim()===goal)) add(area("DIR-DEF-OUTCOME"),goal);
  for (const id of [...Object.keys(areaLabels),""]) {
    for (const item of byDir.get(id) ?? []) add(area(id),item);
  }
  for (const text of review.information_boundaries) {
    if (!/^(unknown:|declined:|desired_outcome_unspecified|decision_question_unspecified)/.test(text) &&
        !review.key_details.some(d=>d.display_text.trim()===text.trim())) add(label("boundary"),text);
  }
  // The decision seed may itself be a required confirmation target.
  for (const item of source) add(label("source"),item);
  // Use the existing reading renderer's heading and list blocks. Each
  // statement is one line, even when the original answer spans paragraphs.
  return ["## "+label("title"), ...Array.from(groups, ([heading,items]) =>
    "### "+heading+"\n\n"+Array.from(items,item=>"- "+item).join("\n"))].join("\n\n");
}
