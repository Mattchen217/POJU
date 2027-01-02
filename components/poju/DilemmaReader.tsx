"use client";
import {useEffect,useRef,useState} from "react";
import {RichReadingText} from "@/components/cross-product/RichReadingText";
import type {PersonalFeatureLocalRecord} from "@/lib/poju/decision-intake/personal-feature-analysis-local-store";
import "@/styles/dilemma-reader.css";

export function bookWords(locale:string) {
  const i=["zh","en","es","fr","de"].indexOf(locale.toLowerCase().split("-")[0]);
  return [
    ["困境分析报告","正在进行困境分析","你的内在需要","当前的时间背景","选择中的拉扯","现实中还需核实什么","专业依据与边界","关闭","上一页","下一页","困境分析已完成，点击查看","传统解读提供一种理解视角，需结合实际情况核实。"],
    ["Dilemma analysis","Analyzing your dilemma","Underlying needs","Timing and context","Competing needs","What to verify","Basis and limits","Close","Previous","Next","Dilemma analysis ready · Open","A traditional interpretation to check against your circumstances."],
    ["Análisis del dilema","Analizando tu dilema","Necesidades de fondo","El momento actual","Tensiones","Qué verificar","Fundamento y límites","Cerrar","Anterior","Siguiente","Análisis listo · Abrir","Una interpretación tradicional que debes contrastar con tu situación."],
    ["Analyse du dilemme","Analyse en cours","Besoins profonds","Contexte actuel","Tensions","Points à vérifier","Fondements et limites","Fermer","Précédent","Suivant","Analyse disponible · Ouvrir","Une lecture traditionnelle à confronter à votre réalité."],
    ["Analyse des Dilemmas","Dein Dilemma wird analysiert","Bedürfnisse","Zeitlicher Kontext","Spannungsfelder","Offene Fragen","Grundlagen und Grenzen","Schließen","Zurück","Weiter","Analyse fertig · Öffnen","Eine traditionelle Deutung, die an der Realität zu prüfen ist."],
  ][i<0?1:i]!;
}

export function DilemmaReader({record,locale,close}:{record:PersonalFeatureLocalRecord|null;locale:string;close?:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  const [page,setPage]=useState(0);
  const w=bookWords(locale);
  useEffect(()=>{
    const el=ref.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  const body=record?.plain_analysis.split("\n\n")??[];
  const sections=[0,2,1,3]; // stored QA17 order remains stable
  const index=sections[page];
  const basis=record?.book?.evidence[index] ?? (page===3 ? record?.basis_text_marked||record?.basis_text : "");
  return <dialog ref={ref} aria-label={w[0]} className="eos-reading" onCancel={event=>{event.preventDefault();close?.()}}>
    {!record ? <div role="status" className="eos-writing"><progress/>{w[1]}</div> :
    <>
      <header><span>Eastern OS　/　{w[0]}</span><button onClick={close} aria-label={w[7]}>{w[7]}　×</button></header>
      <div className="eos-pages" key={page}>
        <aside>
          <small>{(record.book?.date||record.updated_at).slice(0,10)}</small>
          <h2>{record.book?.question||w[0]}</h2>
          <nav>{sections.map((n,i)=><button key={n} aria-current={i===page?"page":undefined} onClick={()=>setPage(i)}>0{i+1}　{w[i+2]}</button>)}</nav>
        </aside>
        <article key={page} aria-live="polite" tabIndex={0}>
          <small>0{page+1}　/　04</small>
          <h2>{w[page+2]}</h2>
          {body[index]?.split("\n").map((s,i)=><p key={i}>{s}</p>)}
          {basis && <section><h3>{w[6]}</h3><RichReadingText text={basis} locale={record.locale||locale} layer="evidence"/></section>}
        </article>
      </div>
      <footer><small>{w[11]}</small><button disabled={!page} onClick={()=>setPage(page-1)}>‹ {w[8]}</button>
        <button onClick={page===3?close:()=>setPage(page+1)}>{page===3?w[7]:w[9]+" ›"}</button></footer>
    </>}
  </dialog>
}
