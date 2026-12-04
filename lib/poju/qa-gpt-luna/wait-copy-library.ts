/**
 * Fixed Q&A wait-copy library (zh / en / es / fr).
 * Chinese is the semantic baseline; other locales use natural local phrasing.
 * Durations are locale-invariant.
 */

import type { AppLocale } from "@/lib/prompts/language-directive";
import {
  QA_WAIT_COPY_COMPLEX_LINE_MS,
  QA_WAIT_COPY_INITIAL_LINE_MS,
  QA_WAIT_COPY_RECORD_MS,
  QA_WAIT_COPY_SIMPLE_LINE_MS,
  QA_WAIT_COPY_STANDARD_LINE_MS,
  QA_WAIT_COPY_TOTAL_MS,
  type WaitCopyComplexity,
  type WaitCopyGroupId,
  type WaitCopyLine,
  type WaitCopyScript,
} from "@/lib/poju/qa-gpt-luna/wait-copy-types";

type GroupTexts = readonly string[];

const RECORD_BY_LOCALE: Record<AppLocale, string> = {
  zh: "正在更新你的决策记录……",
  en: "Updating your Decision Record…",
  es: "Actualizando tu Registro de Decisiones…",
  fr: "Mise à jour de votre Dossier de Décision…",
};

const INITIAL: Record<AppLocale, GroupTexts> = {
  zh: [
    "正在梳理你首次提出的核心决策问题……",
    "正在识别这项决定涉及的目标、背景与现实条件……",
    "正在读取根据你的出生信息生成的个人基础画像……",
    "正在提取个人基础画像中与当前决策相关的特征信息……",
    "正在结合个人基础画像与你当前的现实处境进行综合分析……",
    "正在区分已明确的事实、个人判断与仍待确认的信息……",
    "正在梳理影响当前决定的关键因素与现实约束……",
    "正在复核本轮分析依据，并起草回应……",
  ],
  en: [
    "Organizing the core decision you just raised…",
    "Identifying the goals, background, and real-world conditions involved…",
    "Reading the Personal Profile generated from your birth information…",
    "Extracting Personal Profile signals most relevant to this decision…",
    "Combining your Personal Profile with your current real-world situation…",
    "Separating confirmed facts, personal judgments, and still-open questions…",
    "Mapping the key factors and real constraints shaping this decision…",
    "Rechecking this turn’s analytical basis and drafting a response…",
  ],
  es: [
    "Organizando la decisión central que acabas de plantear…",
    "Identificando objetivos, contexto y condiciones reales involucradas…",
    "Leyendo el Perfil Personal generado a partir de tu información de nacimiento…",
    "Extrayendo del Perfil Personal las señales más relevantes para esta decisión…",
    "Combinando tu Perfil Personal con tu situación real actual…",
    "Separando hechos confirmados, juicios personales y puntos aún por aclarar…",
    "Ordenando los factores clave y las restricciones reales de esta decisión…",
    "Revisando la base del análisis de este turno y preparando la respuesta…",
  ],
  fr: [
    "Organisation de la décision centrale que vous venez de poser…",
    "Identification des objectifs, du contexte et des conditions réelles en jeu…",
    "Lecture du Profil Personnel généré à partir de vos informations de naissance…",
    "Extraction des éléments du Profil Personnel les plus liés à cette décision…",
    "Croisement de votre Profil Personnel avec votre situation réelle actuelle…",
    "Distinction entre faits confirmés, jugements personnels et points encore ouverts…",
    "Cartographie des facteurs clés et des contraintes réelles de cette décision…",
    "Vérification des bases d’analyse de ce tour et rédaction de la réponse…",
  ],
};

const A_CHOICE: Record<AppLocale, GroupTexts> = {
  zh: [
    "正在识别你选择的方向及其对应含义……",
    "正在将这项选择纳入当前决策上下文……",
    "正在关联个人基础画像中与该方向相关的特征信息……",
    "正在结合个人基础画像与此前明确的现实条件进行综合分析……",
    "正在复核本轮分析依据，并起草回应……",
  ],
  en: [
    "Recognizing the direction you chose and what it implies…",
    "Folding this choice into the current Decision Context…",
    "Linking Personal Profile traits related to this direction…",
    "Combining your Personal Profile with previously confirmed real-world conditions…",
    "Rechecking this turn’s analytical basis and drafting a response…",
  ],
  es: [
    "Reconociendo la dirección que elegiste y lo que implica…",
    "Incorporando esta elección al Contexto de Decisión actual…",
    "Vinculando rasgos del Perfil Personal relacionados con esta dirección…",
    "Combinando tu Perfil Personal con las condiciones reales ya confirmadas…",
    "Revisando la base del análisis de este turno y preparando la respuesta…",
  ],
  fr: [
    "Reconnaissance de la direction choisie et de ce qu’elle implique…",
    "Intégration de ce choix dans le Contexte Décisionnel actuel…",
    "Association des traits du Profil Personnel liés à cette direction…",
    "Croisement de votre Profil Personnel avec les conditions réelles déjà confirmées…",
    "Vérification des bases d’analyse de ce tour et rédaction de la réponse…",
  ],
};

const B_CLARIFY: Record<AppLocale, GroupTexts> = {
  zh: [
    "正在解析你对上一轮关键问题的回答……",
    "正在将你的回答与此前待确认的信息进行关联……",
    "正在更新本轮相关的现实条件与决策上下文……",
    "正在结合个人基础画像，重新评估当前问题的分析方向……",
    "正在复核更新后的分析依据，并起草回应……",
  ],
  en: [
    "Parsing your answer to the key question from the previous turn…",
    "Connecting your answer with information that was still open…",
    "Updating this turn’s real-world conditions and Decision Context…",
    "Reassessing the analysis direction with your Personal Profile…",
    "Rechecking the updated analytical basis and drafting a response…",
  ],
  es: [
    "Analizando tu respuesta a la pregunta clave del turno anterior…",
    "Vinculando tu respuesta con la información que aún faltaba confirmar…",
    "Actualizando las condiciones reales y el Contexto de Decisión de este turno…",
    "Reevaluando la dirección del análisis con tu Perfil Personal…",
    "Revisando la base actualizada del análisis y preparando la respuesta…",
  ],
  fr: [
    "Analyse de votre réponse à la question clé du tour précédent…",
    "Mise en lien de votre réponse avec les informations encore à confirmer…",
    "Mise à jour des conditions réelles et du Contexte Décisionnel de ce tour…",
    "Réévaluation de la direction d’analyse avec votre Profil Personnel…",
    "Vérification de la base d’analyse mise à jour et rédaction de la réponse…",
  ],
};

const C_FREE: Record<AppLocale, GroupTexts> = {
  zh: [
    "正在整理你本轮补充的决策信息……",
    "正在识别新增的事实、想法与现实限制……",
    "正在判断这些信息对当前决策目标的影响……",
    "正在关联个人基础画像中与本轮问题相关的特征信息……",
    "正在结合个人基础画像与新增现实信息进行综合分析……",
    "正在对照此前的决策记录，梳理本轮出现的变化……",
    "正在整理本轮需要进一步考虑的关键因素……",
    "正在复核本轮分析依据，并起草回应……",
  ],
  en: [
    "Organizing the decision details you added this turn…",
    "Identifying new facts, ideas, and real-world limits…",
    "Judging how this information affects the current decision goal…",
    "Linking Personal Profile traits related to this turn’s question…",
    "Combining your Personal Profile with the newly added real-world details…",
    "Comparing against your Decision Record to spot what changed this turn…",
    "Organizing the key factors that still need attention this turn…",
    "Rechecking this turn’s analytical basis and drafting a response…",
  ],
  es: [
    "Organizando la información de decisión que añadiste en este turno…",
    "Identificando hechos, ideas y límites reales nuevos…",
    "Evaluando cómo esta información afecta el objetivo de decisión actual…",
    "Vinculando rasgos del Perfil Personal relacionados con esta pregunta…",
    "Combinando tu Perfil Personal con los nuevos detalles de la realidad…",
    "Contrastando con tu Registro de Decisiones para ver qué cambió en este turno…",
    "Ordenando los factores clave que aún requieren atención…",
    "Revisando la base del análisis de este turno y preparando la respuesta…",
  ],
  fr: [
    "Organisation des informations décisionnelles ajoutées à ce tour…",
    "Identification des nouveaux faits, idées et limites réelles…",
    "Évaluation de l’impact de ces informations sur l’objectif décisionnel…",
    "Association des traits du Profil Personnel liés à la question de ce tour…",
    "Croisement de votre Profil Personnel avec les nouveaux éléments réels…",
    "Comparaison avec votre Dossier de Décision pour repérer ce qui a changé…",
    "Organisation des facteurs clés qui méritent encore attention…",
    "Vérification des bases d’analyse de ce tour et rédaction de la réponse…",
  ],
};

const D_CONSTRAINT: Record<AppLocale, GroupTexts> = {
  zh: [
    "正在识别你本轮增加的关键限制条件……",
    "正在判断这些限制对当前决策目标的影响……",
    "正在对照此前已经明确的现实条件……",
    "正在更新当前决策的约束与分析边界……",
    "正在提取个人基础画像中与本轮决策相关的分析信息……",
    "正在结合个人基础画像与新增现实限制进行综合分析……",
    "正在评估新增条件对原有分析方向的影响……",
    "正在梳理不同条件之间的关联与潜在冲突……",
    "正在整理本轮需要重点考虑的判断依据……",
    "正在复核更新后的分析基础，并起草回应……",
  ],
  en: [
    "Identifying the key constraints you added this turn…",
    "Judging how these limits affect the current decision goal…",
    "Comparing them with real-world conditions already confirmed…",
    "Updating the constraints and analysis boundaries for this decision…",
    "Extracting Personal Profile analysis relevant to this turn…",
    "Combining your Personal Profile with the newly added real-world limits…",
    "Assessing how the new conditions affect the prior analysis direction…",
    "Mapping links and potential conflicts among different conditions…",
    "Organizing the judgment bases that matter most this turn…",
    "Rechecking the updated analytical foundation and drafting a response…",
  ],
  es: [
    "Identificando las restricciones clave que añadiste en este turno…",
    "Evaluando cómo estos límites afectan el objetivo de decisión actual…",
    "Contrastándolos con las condiciones reales ya confirmadas…",
    "Actualizando las restricciones y los límites de análisis de esta decisión…",
    "Extrayendo del Perfil Personal la información analítica relevante…",
    "Combinando tu Perfil Personal con las nuevas restricciones reales…",
    "Evaluando cómo las nuevas condiciones afectan la dirección previa del análisis…",
    "Ordenando vínculos y posibles conflictos entre distintas condiciones…",
    "Organizando las bases de juicio más importantes de este turno…",
    "Revisando la base analítica actualizada y preparando la respuesta…",
  ],
  fr: [
    "Identification des contraintes clés ajoutées à ce tour…",
    "Évaluation de l’impact de ces limites sur l’objectif décisionnel…",
    "Comparaison avec les conditions réelles déjà confirmées…",
    "Mise à jour des contraintes et des bornes d’analyse de cette décision…",
    "Extraction des éléments d’analyse du Profil Personnel liés à ce tour…",
    "Croisement de votre Profil Personnel avec les nouvelles limites réelles…",
    "Évaluation de l’effet des nouvelles conditions sur la direction d’analyse antérieure…",
    "Cartographie des liens et des conflits potentiels entre conditions…",
    "Organisation des bases de jugement prioritaires pour ce tour…",
    "Vérification de la base d’analyse mise à jour et rédaction de la réponse…",
  ],
};

const E_CORRECT: Record<AppLocale, GroupTexts> = {
  zh: [
    "正在识别你对先前信息作出的修正……",
    "正在比对修正前后的信息差异……",
    "正在判断哪些现实条件和限制需要同步更新……",
    "正在检查新信息与此前决策记录之间的关联……",
    "正在重新筛选个人基础画像中与当前问题相关的分析信息……",
    "正在结合更新后的现实条件与个人基础画像重新分析……",
    "正在评估此前的分析方向是否仍然适用……",
    "正在区分已经明确的信息与仍待核实的部分……",
    "正在整理此次信息修正影响到的关键判断依据……",
    "正在复核更新后的分析基础，并起草回应……",
  ],
  en: [
    "Identifying the corrections you made to earlier information…",
    "Comparing what changed before and after the correction…",
    "Judging which real-world conditions and limits need updating…",
    "Checking how the new details relate to your prior Decision Record…",
    "Reselecting Personal Profile analysis relevant to the current question…",
    "Reanalyzing with the updated real-world conditions and Personal Profile…",
    "Assessing whether the prior analysis direction still holds…",
    "Separating confirmed information from what still needs verification…",
    "Organizing the key judgment bases affected by this correction…",
    "Rechecking the updated analytical foundation and drafting a response…",
  ],
  es: [
    "Identificando las correcciones que hiciste a información anterior…",
    "Comparando las diferencias antes y después de la corrección…",
    "Evaluando qué condiciones y límites reales deben actualizarse…",
    "Revisando cómo los nuevos detalles se relacionan con tu Registro de Decisiones…",
    "Reseleccionando del Perfil Personal la información analítica relevante…",
    "Reanalizando con las condiciones reales actualizadas y tu Perfil Personal…",
    "Evaluando si la dirección previa del análisis sigue siendo válida…",
    "Separando lo ya confirmado de lo que aún requiere verificación…",
    "Organizando las bases de juicio afectadas por esta corrección…",
    "Revisando la base analítica actualizada y preparando la respuesta…",
  ],
  fr: [
    "Identification des corrections apportées aux informations antérieures…",
    "Comparaison des écarts avant et après la correction…",
    "Évaluation des conditions et limites réelles à mettre à jour…",
    "Vérification du lien entre les nouveaux détails et votre Dossier de Décision…",
    "Resélection des éléments d’analyse du Profil Personnel liés à la question…",
    "Nouvelle analyse avec les conditions réelles mises à jour et le Profil Personnel…",
    "Évaluation de la pertinence de la direction d’analyse antérieure…",
    "Distinction entre informations confirmées et points encore à vérifier…",
    "Organisation des bases de jugement affectées par cette correction…",
    "Vérification de la base d’analyse mise à jour et rédaction de la réponse…",
  ],
};

const F_GOAL: Record<AppLocale, GroupTexts> = {
  zh: [
    "正在识别你本轮调整后的决策目标……",
    "正在确认新目标与此前决策方向的差异……",
    "正在更新当前决策上下文中的目标与边界……",
    "正在重新关联个人基础画像中与新目标相关的分析信息……",
    "正在结合个人基础画像与新的现实目标进行综合分析……",
    "正在检查此前已经明确的信息中哪些仍然适用……",
    "正在整理新方向下需要重点评估的因素……",
    "正在复核新的分析方向，并起草回应……",
  ],
  en: [
    "Identifying the adjusted decision goal for this turn…",
    "Confirming how the new goal differs from the prior direction…",
    "Updating goals and boundaries in the current Decision Context…",
    "Relinking Personal Profile analysis related to the new goal…",
    "Combining your Personal Profile with the new real-world goal…",
    "Checking which previously confirmed details still apply…",
    "Organizing the factors that need priority review under the new direction…",
    "Rechecking the new analysis direction and drafting a response…",
  ],
  es: [
    "Identificando el objetivo de decisión ajustado en este turno…",
    "Confirmando en qué se diferencia el nuevo objetivo de la dirección anterior…",
    "Actualizando objetivos y límites en el Contexto de Decisión actual…",
    "Revinculando del Perfil Personal la información analítica del nuevo objetivo…",
    "Combinando tu Perfil Personal con el nuevo objetivo real…",
    "Revisando qué información previamente confirmada sigue aplicando…",
    "Ordenando los factores prioritarios bajo la nueva dirección…",
    "Revisando la nueva dirección de análisis y preparando la respuesta…",
  ],
  fr: [
    "Identification de l’objectif décisionnel ajusté pour ce tour…",
    "Confirmation des écarts entre le nouvel objectif et la direction antérieure…",
    "Mise à jour des objectifs et des bornes dans le Contexte Décisionnel…",
    "Réassociation des éléments du Profil Personnel liés au nouvel objectif…",
    "Croisement de votre Profil Personnel avec le nouvel objectif réel…",
    "Vérification des informations déjà confirmées qui restent applicables…",
    "Organisation des facteurs prioritaires sous la nouvelle direction…",
    "Vérification de la nouvelle direction d’analyse et rédaction de la réponse…",
  ],
};

const G_COMPARE: Record<AppLocale, GroupTexts> = {
  zh: [
    "正在整合此前各轮已经明确的决策信息……",
    "正在梳理当前需要比较的选项与判断标准……",
    "正在提取与当前决策阶段相关的个人基础画像数据……",
    "正在分析个人基础画像与不同选择所涉及现实条件之间的关联……",
    "正在综合考虑资源、时间、责任与其他现实约束……",
    "正在对照前几轮信息，检查各个选项的关键差异……",
    "正在识别不同选择中仍然存在的不确定因素……",
    "正在梳理个人基础画像分析与现实条件之间的关联和差异……",
    "正在形成当前阶段的综合分析依据……",
    "正在复核各项分析依据，并起草回应……",
  ],
  en: [
    "Integrating decision details already clarified across prior turns…",
    "Organizing the options and judgment criteria to compare now…",
    "Extracting Personal Profile Data relevant to this decision stage…",
    "Analyzing links between your Personal Profile and each option’s real-world conditions…",
    "Weighing resources, timing, responsibilities, and other real constraints together…",
    "Checking key differences among options against earlier-turn information…",
    "Identifying uncertainties that remain across the different choices…",
    "Mapping alignments and gaps between Personal Profile analysis and real conditions…",
    "Forming the integrated analytical basis for this stage…",
    "Rechecking each analytical basis and drafting a response…",
  ],
  es: [
    "Integrando la información de decisión ya aclarada en turnos anteriores…",
    "Ordenando las opciones y criterios de juicio a comparar ahora…",
    "Extrayendo Datos del Perfil Personal relevantes para esta etapa…",
    "Analizando vínculos entre tu Perfil Personal y las condiciones reales de cada opción…",
    "Sopesando juntos recursos, tiempo, responsabilidades y otras restricciones…",
    "Contrastando diferencias clave entre opciones con la información de turnos previos…",
    "Identificando incertidumbres que persisten entre las distintas opciones…",
    "Ordenando alineaciones y diferencias entre el análisis del Perfil Personal y la realidad…",
    "Formando la base analítica integrada de esta etapa…",
    "Revisando cada base de análisis y preparando la respuesta…",
  ],
  fr: [
    "Intégration des informations décisionnelles déjà clarifiées aux tours précédents…",
    "Organisation des options et critères de jugement à comparer maintenant…",
    "Extraction des Données du Profil Personnel liées à cette étape…",
    "Analyse des liens entre votre Profil Personnel et les conditions réelles de chaque option…",
    "Prise en compte conjointe des ressources, du temps, des responsabilités et autres contraintes…",
    "Comparaison des écarts clés entre options à la lumière des tours précédents…",
    "Identification des incertitudes qui demeurent selon les choix…",
    "Cartographie des convergences et écarts entre analyse du Profil Personnel et conditions réelles…",
    "Formation de la base d’analyse intégrée pour cette étape…",
    "Vérification de chaque base d’analyse et rédaction de la réponse…",
  ],
};

const H_CONFLICT: Record<AppLocale, GroupTexts> = {
  zh: [
    "正在梳理目前已经提供的现实信息……",
    "正在检查不同信息之间是否存在矛盾或缺口……",
    "正在区分已确认事实、个人估计与尚未核实的内容……",
    "正在提取个人基础画像中与当前决策相关的分析信息……",
    "正在评估个人基础画像与当前决策问题的相关程度……",
    "正在分别整理个人数据与现实决策条件……",
    "正在判断哪些分析结论具有足够依据……",
    "正在梳理影响当前决策的关键未知因素……",
    "正在确定本轮回应能够支持的判断范围……",
    "正在复核分析边界，并起草回应……",
  ],
  en: [
    "Organizing the real-world information provided so far…",
    "Checking for contradictions or gaps across different details…",
    "Separating confirmed facts, personal estimates, and unverified points…",
    "Extracting Personal Profile analysis relevant to the current decision…",
    "Assessing how closely your Personal Profile relates to this decision question…",
    "Organizing personal data and real decision conditions separately…",
    "Judging which analytical conclusions have enough supporting basis…",
    "Mapping the key unknowns that still affect this decision…",
    "Defining the judgment range this turn’s response can responsibly support…",
    "Rechecking the analysis boundaries and drafting a response…",
  ],
  es: [
    "Organizando la información real proporcionada hasta ahora…",
    "Revisando si hay contradicciones o vacíos entre distintos detalles…",
    "Separando hechos confirmados, estimaciones personales y puntos no verificados…",
    "Extrayendo del Perfil Personal la información analítica relevante…",
    "Evaluando qué tan relacionado está tu Perfil Personal con esta decisión…",
    "Organizando por separado los datos personales y las condiciones reales…",
    "Evaluando qué conclusiones analíticas tienen base suficiente…",
    "Ordenando los desconocidos clave que aún afectan esta decisión…",
    "Definiendo el alcance de juicio que esta respuesta puede sostener…",
    "Revisando los límites del análisis y preparando la respuesta…",
  ],
  fr: [
    "Organisation des informations réelles fournies jusqu’ici…",
    "Vérification des contradictions ou lacunes entre les différents éléments…",
    "Distinction entre faits confirmés, estimations personnelles et points non vérifiés…",
    "Extraction des éléments d’analyse du Profil Personnel liés à la décision…",
    "Évaluation du degré de pertinence du Profil Personnel pour cette question…",
    "Organisation séparée des données personnelles et des conditions décisionnelles réelles…",
    "Évaluation des conclusions d’analyse qui reposent sur une base suffisante…",
    "Cartographie des inconnues clés qui influencent encore cette décision…",
    "Définition de la portée de jugement que cette réponse peut soutenir…",
    "Vérification des bornes d’analyse et rédaction de la réponse…",
  ],
};

const I_CHALLENGE: Record<AppLocale, GroupTexts> = {
  zh: [
    "正在梳理你对上一轮分析提出的不同意见……",
    "正在识别你认为不准确或不充分的判断依据……",
    "正在对照此前各轮已经明确的现实信息……",
    "正在重新关联个人基础画像中与当前争议问题相关的信息……",
    "正在结合个人基础画像与现实条件重新评估原有分析……",
    "正在检查此前推理中是否存在遗漏或不恰当的假设……",
    "正在区分有充分依据的判断与仍需进一步确认的部分……",
    "正在整理不同观点之间的关键差异……",
    "正在形成修正后的综合分析依据……",
    "正在复核修正后的分析，并起草回应……",
  ],
  en: [
    "Organizing the disagreements you raised about the previous analysis…",
    "Identifying the judgment bases you see as inaccurate or incomplete…",
    "Comparing them with real-world details confirmed in earlier turns…",
    "Relinking Personal Profile information related to the disputed point…",
    "Reassessing the prior analysis with Personal Profile and real conditions…",
    "Checking earlier reasoning for gaps or unfit assumptions…",
    "Separating well-supported judgments from points that still need confirmation…",
    "Organizing the key differences among the competing views…",
    "Forming the revised integrated analytical basis…",
    "Rechecking the revised analysis and drafting a response…",
  ],
  es: [
    "Organizando las discrepancias que planteaste sobre el análisis anterior…",
    "Identificando las bases de juicio que consideras inexactas o incompletas…",
    "Contrastándolas con la información real confirmada en turnos previos…",
    "Revinculando del Perfil Personal la información relacionada con el punto en disputa…",
    "Reevaluando el análisis previo con tu Perfil Personal y las condiciones reales…",
    "Revisando el razonamiento anterior en busca de omisiones o supuestos inadecuados…",
    "Separando juicios bien fundamentados de puntos que aún requieren confirmación…",
    "Ordenando las diferencias clave entre las distintas posturas…",
    "Formando la base analítica integrada revisada…",
    "Revisando el análisis corregido y preparando la respuesta…",
  ],
  fr: [
    "Organisation des désaccords soulevés sur l’analyse précédente…",
    "Identification des bases de jugement jugées inexactes ou insuffisantes…",
    "Comparaison avec les informations réelles confirmées aux tours précédents…",
    "Réassociation des éléments du Profil Personnel liés au point contesté…",
    "Réévaluation de l’analyse antérieure avec Profil Personnel et conditions réelles…",
    "Vérification des raisonnement antérieurs pour omissions ou hypothèses inadaptées…",
    "Distinction entre jugements bien fondés et points encore à confirmer…",
    "Organisation des écarts clés entre les points de vue…",
    "Formation de la base d’analyse intégrée révisée…",
    "Vérification de l’analyse corrigée et rédaction de la réponse…",
  ],
};

const J_EXPAND: Record<AppLocale, GroupTexts> = {
  zh: [
    "正在识别你希望进一步了解的分析内容……",
    "正在关联此前相关的决策信息与分析依据……",
    "正在提取个人基础画像中与这一问题相关的信息……",
    "正在进一步梳理个人基础画像与现实条件之间的关联……",
    "正在检查原有分析中需要补充解释的部分……",
    "正在组织更完整、清晰的分析说明……",
    "正在整理这部分内容与当前决策方向的联系……",
    "正在复核分析依据，并起草回应……",
  ],
  en: [
    "Identifying the part of the analysis you want explained further…",
    "Connecting related decision details and analytical bases from earlier turns…",
    "Extracting Personal Profile information related to this question…",
    "Further mapping links between your Personal Profile and real conditions…",
    "Checking which parts of the prior analysis need added explanation…",
    "Organizing a clearer, more complete analytical explanation…",
    "Connecting this explanation back to the current decision direction…",
    "Rechecking the analytical basis and drafting a response…",
  ],
  es: [
    "Identificando la parte del análisis que quieres entender mejor…",
    "Vinculando información de decisión e bases analíticas de turnos previos…",
    "Extrayendo del Perfil Personal la información relacionada con esta pregunta…",
    "Profundizando los vínculos entre tu Perfil Personal y las condiciones reales…",
    "Revisando qué partes del análisis previo necesitan más explicación…",
    "Organizando una explicación analítica más clara y completa…",
    "Conectando esta explicación con la dirección de decisión actual…",
    "Revisando la base del análisis y preparando la respuesta…",
  ],
  fr: [
    "Identification de la partie d’analyse que vous souhaitez approfondir…",
    "Mise en lien des informations décisionnelles et bases d’analyse antérieures…",
    "Extraction des éléments du Profil Personnel liés à cette question…",
    "Approfondissement des liens entre Profil Personnel et conditions réelles…",
    "Vérification des parties de l’analyse antérieure qui demandent plus d’explication…",
    "Organisation d’une explication analytique plus claire et complète…",
    "Rattachement de cette explication à la direction décisionnelle actuelle…",
    "Vérification des bases d’analyse et rédaction de la réponse…",
  ],
};

const K_DEEP: Record<AppLocale, GroupTexts> = {
  zh: [
    "正在汇总此前各轮已经形成的决策上下文……",
    "正在回顾关键事实、现实限制与尚未解决的问题……",
    "正在整理与你当前决策相关的个人基础画像数据……",
    "正在分析个人基础画像与当前决策目标之间的关联……",
    "正在将个人基础画像、现实条件与此前的选择放在一起综合研判……",
    "正在检查此前各轮分析依据是否发生变化……",
    "正在梳理不同因素对当前决策方向的影响……",
    "正在识别目前仍然缺少的关键信息……",
    "正在形成当前阶段更完整的综合分析依据……",
    "正在复核整体分析，并起草本轮回应……",
  ],
  en: [
    "Summarizing the Decision Context built across prior turns…",
    "Reviewing key facts, real constraints, and still-open questions…",
    "Organizing Personal Profile Data related to your current decision…",
    "Analyzing links between your Personal Profile and the current decision goal…",
    "Judging Personal Profile, real conditions, and earlier choices together…",
    "Checking whether analytical bases from earlier turns have shifted…",
    "Mapping how different factors affect the current decision direction…",
    "Identifying critical information that is still missing…",
    "Forming a fuller integrated analytical basis for this stage…",
    "Rechecking the overall analysis and drafting this turn’s response…",
  ],
  es: [
    "Resumiendo el Contexto de Decisión construido en turnos anteriores…",
    "Revisando hechos clave, restricciones reales y preguntas aún abiertas…",
    "Organizando Datos del Perfil Personal relacionados con tu decisión actual…",
    "Analizando vínculos entre tu Perfil Personal y el objetivo de decisión actual…",
    "Evaluando juntos Perfil Personal, condiciones reales y elecciones previas…",
    "Revisando si las bases analíticas de turnos anteriores han cambiado…",
    "Ordenando cómo distintos factores afectan la dirección de decisión actual…",
    "Identificando información crítica que aún falta…",
    "Formando una base analítica integrada más completa para esta etapa…",
    "Revisando el análisis general y preparando la respuesta de este turno…",
  ],
  fr: [
    "Synthèse du Contexte Décisionnel construit aux tours précédents…",
    "Revue des faits clés, contraintes réelles et questions encore ouvertes…",
    "Organisation des Données du Profil Personnel liées à votre décision actuelle…",
    "Analyse des liens entre votre Profil Personnel et l’objectif décisionnel actuel…",
    "Mise en perspective conjointe du Profil Personnel, des conditions réelles et des choix antérieurs…",
    "Vérification des éventuels changements dans les bases d’analyse des tours précédents…",
    "Cartographie de l’influence des différents facteurs sur la direction décisionnelle…",
    "Identification des informations critiques encore manquantes…",
    "Formation d’une base d’analyse intégrée plus complète pour cette étape…",
    "Vérification de l’analyse d’ensemble et rédaction de la réponse de ce tour…",
  ],
};

const GROUP_TEXTS: Record<
  WaitCopyGroupId,
  Record<AppLocale, GroupTexts>
> = {
  initial: INITIAL,
  choice_selection: A_CHOICE,
  clarification_answer: B_CLARIFY,
  free_input: C_FREE,
  add_constraint: D_CONSTRAINT,
  correct_information: E_CORRECT,
  change_goal: F_GOAL,
  compare_options: G_COMPARE,
  information_conflict: H_CONFLICT,
  challenge_previous_analysis: I_CHALLENGE,
  expand_previous_analysis: J_EXPAND,
  deep_synthesis: K_DEEP,
};

const GROUP_COMPLEXITY: Record<WaitCopyGroupId, WaitCopyComplexity> = {
  initial: "initial",
  choice_selection: "simple",
  clarification_answer: "simple",
  free_input: "standard",
  add_constraint: "complex",
  correct_information: "complex",
  change_goal: "standard",
  compare_options: "complex",
  information_conflict: "complex",
  challenge_previous_analysis: "complex",
  expand_previous_analysis: "standard",
  deep_synthesis: "complex",
};

const FOLLOWUP_ANALYSIS_COUNT: Record<
  Exclude<WaitCopyComplexity, "initial">,
  number
> = {
  simple: 5,
  standard: 8,
  complex: 10,
};

const FOLLOWUP_LINE_MS: Record<Exclude<WaitCopyComplexity, "initial">, number> =
  {
    simple: QA_WAIT_COPY_SIMPLE_LINE_MS,
    standard: QA_WAIT_COPY_STANDARD_LINE_MS,
    complex: QA_WAIT_COPY_COMPLEX_LINE_MS,
  };

export const WAIT_COPY_GROUP_IDS = Object.keys(
  GROUP_TEXTS,
) as WaitCopyGroupId[];

export const WAIT_COPY_LOCALES: AppLocale[] = ["zh", "en", "es", "fr"];

export function waitCopyRecordPrompt(locale: AppLocale): string {
  return RECORD_BY_LOCALE[locale] ?? RECORD_BY_LOCALE.en;
}

export function waitCopyAnalyzingTitle(locale?: string | null): string {
  const lang = (locale ?? "en").toLowerCase();
  if (lang.startsWith("zh")) return "正在分析";
  if (lang.startsWith("es")) return "Analizando";
  if (lang.startsWith("fr")) return "Analyse en cours";
  if (lang.startsWith("ja")) return "分析中";
  if (lang.startsWith("ko")) return "분석 중";
  return "Analyzing";
}

/** Live panel empty-body fallback before first carousel line paints. */
export function waitCopyWaitingFallback(locale?: string | null): string {
  const lang = (locale ?? "en").toLowerCase();
  if (lang.startsWith("zh")) return "正在整理你这次提出的问题……";
  if (lang.startsWith("es")) return "Organizando la pregunta que acabas de plantear…";
  if (lang.startsWith("fr")) return "Organisation de la question que vous venez de poser…";
  return "Organizing the question you just shared…";
}

export function waitCopyCompletedTitle(locale?: string | null): string {
  const lang = (locale ?? "en").toLowerCase();
  if (lang.startsWith("zh")) return "模型工作摘要";
  if (lang.startsWith("es")) return "Resumen del trabajo del modelo";
  if (lang.startsWith("fr")) return "Résumé du travail du modèle";
  return "Model work summary";
}

export function waitCopyEmptyCompletedCaption(locale?: string | null): string {
  const lang = (locale ?? "en").toLowerCase();
  if (lang.startsWith("zh")) return "本次未提供分析摘要";
  if (lang.startsWith("es")) return "No se proporcionó un resumen de análisis en este turno";
  if (lang.startsWith("fr")) return "Aucun résumé d’analyse n’a été fourni pour ce tour";
  return "No analysis summary was provided for this turn";
}

function buildLines(
  texts: GroupTexts,
  duration_ms: number,
): WaitCopyLine[] {
  return texts.map((text) => ({ text, duration_ms }));
}

function assertExactTotal(lines: WaitCopyLine[], group_id: WaitCopyGroupId): void {
  const total = lines.reduce((sum, line) => sum + line.duration_ms, 0);
  if (total !== QA_WAIT_COPY_TOTAL_MS) {
    throw new Error(
      `wait_copy_duration_mismatch:${group_id}: expected ${QA_WAIT_COPY_TOTAL_MS}, got ${total}`,
    );
  }
}

/**
 * Resolve a fixed script for one group + locale.
 * Never invents alternate wording at runtime.
 */
export function getWaitCopyScript(
  group_id: WaitCopyGroupId,
  locale: AppLocale,
): WaitCopyScript {
  const complexity = GROUP_COMPLEXITY[group_id];
  const texts = GROUP_TEXTS[group_id][locale] ?? GROUP_TEXTS[group_id].en;

  if (group_id === "initial" || complexity === "initial") {
    if (texts.length !== 8) {
      throw new Error(`wait_copy_initial_count:${locale}:${texts.length}`);
    }
    const lines = buildLines(texts, QA_WAIT_COPY_INITIAL_LINE_MS);
    assertExactTotal(lines, group_id);
    return { group_id, complexity, lines };
  }

  const followup = complexity as Exclude<WaitCopyComplexity, "initial">;
  const expected = FOLLOWUP_ANALYSIS_COUNT[followup];
  if (texts.length !== expected) {
    throw new Error(
      `wait_copy_followup_count:${group_id}:${locale}: expected ${expected}, got ${texts.length}`,
    );
  }
  const lineMs = FOLLOWUP_LINE_MS[followup];
  const lines: WaitCopyLine[] = [
    { text: waitCopyRecordPrompt(locale), duration_ms: QA_WAIT_COPY_RECORD_MS },
    ...buildLines(texts, lineMs),
  ];
  assertExactTotal(lines, group_id);
  return { group_id, complexity, lines };
}

/** Every locale × group must resolve with exact 60s totals. */
export function assertWaitCopyLibraryIntegrity(): void {
  for (const locale of WAIT_COPY_LOCALES) {
    for (const group_id of WAIT_COPY_GROUP_IDS) {
      getWaitCopyScript(group_id, locale);
    }
  }
}
