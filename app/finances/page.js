// app/finances/page.js
'use client'
import React, { useState, useEffect, useMemo, useRef } from 'react'
// chart.js (~150 Ko) chargé À LA DEMANDE : hors bundle initial de /finances, téléchargé
// seulement au premier dessin de graphique (après le premier affichage). getChart()
// importe + enregistre les modules une seule fois (mémoïsé).
let _ChartLib = null
async function getChart() {
  if (_ChartLib) return _ChartLib
  const m = await import('chart.js')
  m.Chart.register(m.CategoryScale, m.LinearScale, m.BarElement, m.LineElement, m.PointElement, m.BarController, m.LineController, m.ArcElement, m.DoughnutController, m.Tooltip, m.Legend, m.Filler)
  _ChartLib = m.Chart
  return _ChartLib
}
import { supabase } from '../lib/supabase'
import { formatNomClient } from '../lib/clients'
import { useRouter } from 'next/navigation'
import { useAuth } from '../lib/auth-context'
import { calculateDossierFinance, getActiveDevis, getSignedDevis, calculateSoldeAmoReel, calculateCourtageReel, DEFAULT_PART_AGENTE, TVA_FRAIS } from '../lib/finance'
import { calcStatut } from '../lib/dossiers'
import { Avatar } from '../components/shared'
import { erreurAffichable } from '../lib/erreurs'
import { aujourdhuiParis } from '../lib/dates'
import { ligneApporteur, mouvementsPrestations } from '../lib/ca-reel'

// ─────────────────────────────────────────────────────────────────────────────
// CONSTANTES
// ─────────────────────────────────────────────────────────────────────────────

const MOIS = ['', 'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre']
const MOIS_LABELS = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc']

// ─────────────────────────────────────────────────────────────────────────────
// UTILITAIRES PURS
// ─────────────────────────────────────────────────────────────────────────────

const round2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100
const fmt = (n) => {
  const v = (Number(n) || 0).toFixed(2)
  const [int, dec] = v.split('.')
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + '.' + dec + ' €'
}
const normalizeDossier = (d) => ({
  ...d,
  part_agente: d.part_agente ?? (d.referente?.role === 'admin' ? 0 : DEFAULT_PART_AGENTE),
  frais_part_agente: d.frais_part_agente ?? null,
  taux_amo: d?.taux_amo ?? d?.honoraires_amo_taux,
  client: d?.client || null,
})

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS TABLEAU
// ─────────────────────────────────────────────────────────────────────────────

const thL = (label) => <th key={label} style={{textAlign:'left',padding:'8px 12px',fontSize:11,fontWeight:500,color:'var(--ink-500)',textTransform:'uppercase',letterSpacing:'0.05em'}}>{label}</th>
const thR = (label) => <th key={label} style={{textAlign:'right',padding:'8px 12px',fontSize:11,fontWeight:500,color:'var(--ink-500)',textTransform:'uppercase',letterSpacing:'0.05em'}}>{label}</th>

function Th({ children, right }) {
  return <th style={{padding:'12px 16px',fontSize:11,fontWeight:700,color:'var(--ink-500)',textTransform:'uppercase',textAlign:right?'right':'left',whiteSpace:'nowrap'}}>{children}</th>
}
function Td({ children, right, mono, dim, bold, accent }) {
  return <td style={{padding:'14px 16px',fontSize:13,textAlign:right?'right':'left',color:accent?'var(--brand-800)':dim?'var(--ink-400)':'var(--ink-700)',fontWeight:bold?700:400,fontVariantNumeric:mono?'tabular-nums':undefined}}>{children}</td>
}
function StatutFacture({ f }) {
  const s = f?.statut || 'a_facturer'
  return <span style={{fontSize:11,padding:'2px 8px',borderRadius:99,fontWeight:600,background:s==='paye'?'rgba(22,163,74,0.1)':'var(--ink-100)',color:s==='paye'?'#15803d':'var(--ink-500)'}}>{s==='paye'?'✅ Reçu':'📋 À facturer'}</span>
}
function Row({ label, value, bold, dim, accent }) {
  return <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',gap:8}}><span style={{fontSize:12,color:dim?'var(--ink-400)':'var(--ink-600)'}}>{label}</span><span style={{fontSize:13,fontWeight:bold?700:500,color:accent?'var(--brand-800)':'var(--ink-800)',fontVariantNumeric:'tabular-nums'}}>{value}</span></div>
}
function LegendRow({ color, label, value, pct }) {
  return <div style={{display:'flex',alignItems:'center',gap:8}}><div style={{width:10,height:10,borderRadius:2,background:color,flexShrink:0}}/><span style={{fontSize:12,color:'var(--ink-600)',flex:1}}>{label}</span><span style={{fontSize:12,color:'var(--ink-700)',fontVariantNumeric:'tabular-nums'}}>{value}</span>{pct!==undefined&&<span style={{fontSize:11,color:'var(--ink-500)',minWidth:34,textAlign:'right'}}>{pct}%</span>}</div>
}

// ─── COMPOSANTS VISUELS ────────────────────────────────────────────────────────

function FinKpiCard({ label, value, sub, tone, children }) {
  const toneColor = {
    brand: 'var(--ink-900)', ok: '#15803d',
    warn: '#a16207', bad: '#b91c1c', mute: 'var(--ink-500)'
  }[tone] || 'var(--brand-800)'
  return (
    <div className="card kpi">
      <div className="eyebrow" style={{marginBottom:8}}>{label}</div>
      <div className="tnum" style={{fontSize:26,fontWeight:800,color:toneColor,letterSpacing:'-0.02em',lineHeight:1}}>{value}</div>
      {sub && <div style={{fontSize:12,color:'var(--ink-500)',marginTop:6}}>{sub}</div>}
      {children}
    </div>
  )
}

function PillToggle({ options, active, onChange }) {
  return (
    <div className="pill-toggle">
      {options.map(o => (
        <button key={o.key} onClick={() => onChange(o.key)} style={{
          padding:'6px 14px',fontSize:12.5,fontWeight:600,borderRadius:7,
          background: active === o.key ? '#fff' : 'transparent',
          color: active === o.key ? 'var(--brand-800)' : 'var(--ink-500)',
          boxShadow: active === o.key ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
          transition:'all 150ms',border:0,cursor:'pointer',whiteSpace:'nowrap'
        }}>{o.label}</button>
      ))}
    </div>
  )
}

function ObjectifBar({ label, reel, objectifMontant, cible, agenteId = null, canEdit, onSave }) {
  const [editing, setEditing] = useState(false)
  const [val, setVal] = useState(String(objectifMontant || ''))
  const pct = objectifMontant > 0 ? Math.min(100, Math.round((reel / objectifMontant) * 100)) : 0

  return (
    <div className="card" style={{padding:'16px 20px'}}>
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:8}}>
        <span className="eyebrow">{label}</span>
        {canEdit && !editing && (
          <button onClick={() => { setVal(String(objectifMontant || '')); setEditing(true) }}
            className="btn btn-ghost" style={{fontSize:11,padding:'3px 8px'}}>
            {objectifMontant > 0 ? 'Modifier' : '+ Objectif'}
          </button>
        )}
      </div>
      <div style={{display:'flex',alignItems:'baseline',gap:8,marginBottom:objectifMontant > 0 ? 10 : 0}}>
        <span className="tnum" style={{fontSize:22,fontWeight:800,color:'var(--ink-900)'}}>{fmt(reel)}</span>
        {objectifMontant > 0 && (
          <span style={{fontSize:12,color:'var(--ink-500)'}}>/ {fmt(objectifMontant)} · {pct}%</span>
        )}
      </div>
      {objectifMontant > 0 && (
        <div className="progress"><span style={{width:`${pct}%`}}/></div>
      )}
      {editing && (
        <div style={{display:'flex',gap:8,alignItems:'center',marginTop:10}}>
          <input
            type="number"
            value={val}
            onChange={e => setVal(e.target.value)}
            placeholder="Objectif annuel €"
            className="input" style={{height:30,fontSize:12,flex:1}}
          />
          <button onClick={() => { onSave(cible, agenteId, val); setEditing(false) }}
            className="btn btn-dark" style={{fontSize:12,padding:'5px 12px'}}>
            OK
          </button>
          <button onClick={() => setEditing(false)} style={{fontSize:13,color:'var(--ink-500)',cursor:'pointer'}}>✕</button>
        </div>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// COMPOSANT PRINCIPAL
// ─────────────────────────────────────────────────────────────────────────────


function SuiviCTPChart({ labels, produitsData, chargesData, netData, chartId }) {
  useEffect(() => {
    if (typeof window === 'undefined') return
    const el = document.getElementById(chartId)
    if (!el) return
    let cancelled = false
    getChart().then(Chart => {
      if (cancelled || !el) return
      if (el._chartInstance) el._chartInstance.destroy()
      el._chartInstance = new Chart(el, {
      data: {
        labels,
        datasets: [
          { type: 'bar', label: 'Produits', data: produitsData, backgroundColor: '#3B7DD8', borderRadius: 3, order: 2 },
          { type: 'bar', label: 'Reversements', data: chargesData, backgroundColor: '#E24B4A', borderRadius: 3, order: 2 },
          { type: 'line', label: 'Résultats', data: netData, borderColor: '#1F5FA6', backgroundColor: 'rgba(31,95,166,0.06)', borderWidth: 2, borderDash: [4, 3], pointRadius: 4, pointBackgroundColor: '#1F5FA6', tension: 0.3, order: 1 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: ctx => ctx.dataset.label + ' : ' + Math.abs(ctx.parsed.y).toLocaleString('fr-FR') + ' €' } }
        },
        scales: {
          x: { stacked: false, grid: { display: false }, ticks: { font: { size: 11 }, color: '#888', maxRotation: 30, autoSkip: false } },
          y: { grid: { color: 'rgba(0,0,0,0.05)' }, ticks: { font: { size: 11 }, color: '#888', callback: v => Math.abs(v).toLocaleString('fr-FR') + ' €' } }
        }
      }
      })
    })
    return () => { cancelled = true; if (el._chartInstance) { el._chartInstance.destroy(); el._chartInstance = null } }
  }, [labels, produitsData, chargesData, netData, chartId])

  return (
    <div className="card" style={{padding:20}}>
      <div style={{display:'flex',gap:16,marginBottom:16,flexWrap:'wrap'}}>
        {[
          { color: '#3B7DD8', label: 'Produits encaissés' },
          { color: '#E24B4A', label: 'Reversements' },
          { color: '#1F5FA6', label: 'Résultat', dashed: true },
        ].map(({ color, label, dashed }) => (
          <div key={label} style={{display:'flex',alignItems:'center',gap:8}}>
            <div style={{ width: 10, height: 10, borderRadius: 2, background: dashed ? 'transparent' : color, border: dashed ? `2px dashed ${color}` : 'none' }} />
            <span style={{fontSize:11,color:'var(--ink-500)'}}>{label}</span>
          </div>
        ))}
      </div>
      <div style={{ position: 'relative', width: '100%', height: 220 }}>
        <canvas id={chartId} role="img" aria-label="Graphique produits et charges Société par période" />
      </div>
    </div>
  )
}

function SuiviGraphes({ anneeSelectionnee, rowsReelScoped, scopedDossiers, getKeyFromDate, calculer }) {
  const donutReelId = 'suivi_donut_reel'
  const donutPreviId = 'suivi_donut_previ'

  // Répartition par catégorie (nets) sur l'année sélectionnée — prévi (scopedDossiers) et réel (agrégats payés).
  const donutPrevi = useMemo(() => {
    let frais = 0, com = 0, hon = 0
    scopedDossiers.forEach(d => {
      const key = getKeyFromDate(d.date_signature_contrat || d.created_at, false)
      if (!key || !key.startsWith(String(anneeSelectionnee))) return
      const c = calculer(d); frais += c.fraisNetPrevi; com += c.netComTous; hon += c.honPreviNet
    })
    return { frais: round2(frais), com: round2(com), hon: round2(hon) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedDossiers, anneeSelectionnee])

  const donutReel = useMemo(() => {
    let frais = 0, com = 0, hon = 0
    rowsReelScoped.forEach(([k, agg]) => { if (!k.startsWith(String(anneeSelectionnee))) return; frais += (agg.fraisNet||0); com += (agg.comReelNet||0); hon += (agg.honReel||0) })
    return { frais: round2(frais), com: round2(com), hon: round2(hon) }
  }, [rowsReelScoped, anneeSelectionnee])

  const donutBase = {
    type: 'doughnut',
    options: {
      cutout: '70%', responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: ctx => ctx.label + ' : ' + (ctx.parsed).toLocaleString('fr-FR') + ' €' } }
      }
    }
  }
  const donutDataset = (d) => ({
    labels: ['Commissions illiCO', 'Frais de consultation', 'Honoraires'],
    datasets: [{ data: [d.com, d.frais, d.hon], backgroundColor: ['#4f46e5','#6366f1','#94a3b8'], borderWidth: 0, hoverOffset: 4 }]
  })

  useEffect(() => {
    if (typeof window === 'undefined') return
    const el = document.getElementById(donutReelId)
    if (!el) return
    let cancelled = false
    getChart().then(Chart => {
      if (cancelled || !el) return
      if (el._chartInstance) el._chartInstance.destroy()
      el._chartInstance = new Chart(el, { ...donutBase, data: donutDataset(donutReel) })
    })
    return () => { cancelled = true; if (el._chartInstance) { el._chartInstance.destroy(); el._chartInstance = null } }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [donutReel])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const el = document.getElementById(donutPreviId)
    if (!el) return
    let cancelled = false
    getChart().then(Chart => {
      if (cancelled || !el) return
      if (el._chartInstance) el._chartInstance.destroy()
      el._chartInstance = new Chart(el, { ...donutBase, data: donutDataset(donutPrevi) })
    })
    return () => { cancelled = true; if (el._chartInstance) { el._chartInstance.destroy(); el._chartInstance = null } }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [donutPrevi])

  const totalReel  = round2(donutReel.com + donutReel.frais + donutReel.hon)
  const totalPrevi = round2(donutPrevi.com + donutPrevi.frais + donutPrevi.hon)

  return (
    <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:16,marginBottom:16}}>
      <div className="card" style={{padding:20}}>
        <div className="eyebrow" style={{marginBottom:12}}>Répartition réel {anneeSelectionnee}</div>
        <div style={{position:'relative',height:200}}>
          <canvas id={donutReelId} role="img" aria-label="Répartition réel" />
        </div>
        <div style={{marginTop:12,display:'flex',flexDirection:'column',gap:6}}>
          <LegendRow color="#4f46e5" label="Commissions illiCO"    value={fmt(donutReel.com)}   pct={totalReel>0?Math.round(donutReel.com/totalReel*100):0} />
          <LegendRow color="#6366f1" label="Frais de consultation" value={fmt(donutReel.frais)} pct={totalReel>0?Math.round(donutReel.frais/totalReel*100):0} />
          <LegendRow color="#94a3b8" label="Honoraires"            value={fmt(donutReel.hon)}   pct={totalReel>0?Math.round(donutReel.hon/totalReel*100):0} />
        </div>
      </div>
      <div className="card" style={{padding:20}}>
        <div className="eyebrow" style={{marginBottom:12}}>Répartition prévisionnel {anneeSelectionnee}</div>
        <div style={{position:'relative',height:200}}>
          <canvas id={donutPreviId} role="img" aria-label="Répartition prévisionnel" />
        </div>
        <div style={{marginTop:12,display:'flex',flexDirection:'column',gap:6}}>
          <LegendRow color="#4f46e5" label="Commissions illiCO"    value={fmt(donutPrevi.com)}   pct={totalPrevi>0?Math.round(donutPrevi.com/totalPrevi*100):0} />
          <LegendRow color="#6366f1" label="Frais de consultation" value={fmt(donutPrevi.frais)} pct={totalPrevi>0?Math.round(donutPrevi.frais/totalPrevi*100):0} />
          <LegendRow color="#94a3b8" label="Honoraires"            value={fmt(donutPrevi.hon)}   pct={totalPrevi>0?Math.round(donutPrevi.hon/totalPrevi*100):0} />
        </div>
      </div>
    </div>
  )
}

function FacturationAgentes({ facturesAgente, agenteSelectionnee, setAgenteSelectionnee, redevancesAgente, agrégerParPaiement, dossiersAgente, agenteActuelle, erreur, succes, setErreur, setSucces, upsertFactureMoisType, ajouterPaiementFacture, supprimerPaiementFacture, isAdmin, agentes, anneeEnCours }) {
  const facturesAg  = facturesAgente.filter(f => f.agente_id === agenteSelectionnee)
  const redevAg     = redevancesAgente
  const [moisDeplie, setMoisDeplie] = useState(null)
  // TTC = HT + TVA de prestation de service. Le taux vient de finance.js (TVA_FRAIS),
  // il n'est PAS réécrit ici : un taux en dur dans une page est un taux qui ne suivra pas
  // le jour où il change, et l'écart ne se verrait que sur la facture d'une agente.
  const ttc = (n) => round2((n || 0) * TVA_FRAIS)

  // Montants F1/F2 calculés EN LIVE (source unique : agrégerParPaiement → finance.js).
  // Le snapshot factures_agente ne sert plus qu'à lire le statut + le PDF (read-only ici).
  const rowsReel   = agrégerParPaiement(dossiersAgente, false)
  const aggParMois = new Map(rowsReel)
  // Seuil de redevance dérivé de la CHAÎNE "YYYY-MM-DD" (zéro Date → zéro fuseau).
  const debutIndex = agenteActuelle?.redevance_debut
    ? (() => { const [y, m] = agenteActuelle.redevance_debut.split('-').map(Number); return y * 12 + (m - 1) })()
    : null
  const redevParam = agenteActuelle?.redevance_mensuelle_ht   // paramètre, jamais de littéral

  // F1 (agente → CTP) = frais + commissions + honoraires + part partenaire + part de marge
  //   des prestations partenaires (= gainsAgenteReels)
  // F2 (CTP → agente) = redevance HT datée (param) + apporteur remboursé
  // La charge « prestation offerte par l'agente » n'entre NI dans le F1 NI dans le F2 :
  // elle paie le partenaire en direct.
  const calcMois = (annee, mois) => {
    const agg = aggParMois.get(`${annee}-${String(mois).padStart(2, '0')}`) || {}
    const fraisN = round2(agg.fraisAgenteNet || 0)
    const comN   = round2(agg.comAgenteNet || 0)
    const honN   = round2(agg.honAgenteNet || 0)
    const partN  = round2(agg.comApporteursAgenteNet || 0)
    const prestN = round2(agg.prestMargeAgenteNet || 0)
    const montantF1 = round2(fraisN + comN + honN + partN + prestN)
    const moisIndex = annee * 12 + (mois - 1)
    const redev = (debutIndex != null && redevParam != null && moisIndex >= debutIndex) ? round2(redevParam) : 0
    const apporteur = round2(agg.apporteurPartAgenteNet || 0)
    const montantF2 = round2(redev + apporteur)
    return { fraisN, comN, honN, partN, prestN, montantF1, redev, apporteur, montantF2 }
  }

  // F1/F2 effectif : figé (snapshot factures_agente.montant) si payé, sinon live.
  // « reçu » = somme des versements enregistrés sur la facture (paiement en plusieurs fois).
  const recu = (f) => round2(((f?.paiements) || []).reduce((s, p) => s + Number(p.montant || 0), 0))
  // NB : F1/F2 sont désormais toujours affichés en LIVE (défixé). Le snapshot
  // factures_agente.montant ne sert plus qu'au PDF + statut ; on a la régularisation pour l'écart.

  // Facturation décalée : la facture du mois M porte sur l'activité du mois M−1.
  // P2 : on persiste / apparie / toggle sur le mois d'ACTIVITÉ ; seul le libellé est décalé.
  const shiftMoisKey = (key, delta) => {
    const [y, m] = key.split('-').map(Number)
    const dt = new Date(y, m - 1 + delta, 1)            // Date gère le rollover d'année
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`
  }

  // Tous les mois de redevance due : de debutIndex au mois courant (activité) INCLUS, même creux.
  const now = new Date()
  const moisCourantIndex = now.getFullYear() * 12 + now.getMonth()    // getMonth() 0-based = (mois-1), cohérent avec debutIndex
  const redevanceDueKeys = []
  if (debutIndex != null) {
    for (let i = debutIndex; i <= moisCourantIndex; i++) {
      redevanceDueKeys.push(`${Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`)   // clé activité "YYYY-MM"
    }
  }

  // Lignes = mois de FACTURE (= activité + 1). Sources activité : rowsReel + factures persistées (P2) + redevances dues.
  const months = [...new Set([
    ...rowsReel.map(([k]) => shiftMoisKey(k, +1)),
    ...facturesAg.map(f => shiftMoisKey(`${f.annee}-${String(f.mois).padStart(2, '0')}`, +1)),
    ...redevanceDueKeys.map(k => shiftMoisKey(k, +1)),
  ])].sort((a, b) => b.localeCompare(a))

  let totalF1 = 0, totalF1Paye = 0, totalF2 = 0, totalF2Paye = 0
  months.forEach(key => {
    const [aStr, mStr] = shiftMoisKey(key, -1).split('-')   // mois d'activité (M−1)
    const annee = parseInt(aStr), mois = parseInt(mStr)
    const { montantF1, montantF2 } = calcMois(annee, mois)   // composantes du mois (vérité LIVE)
    const f1 = facturesAg.find(f => f.type_facture === 'agente_vers_ctp' && f.mois === mois && f.annee === annee)
    const f2 = facturesAg.find(f => f.type_facture === 'ctp_vers_agente' && f.mois === mois && f.annee === annee)
    totalF1 = round2(totalF1 + montantF1); totalF2 = round2(totalF2 + montantF2)
    totalF1Paye = round2(totalF1Paye + recu(f1))
    totalF2Paye = round2(totalF2Paye + recu(f2))
  })

  // Report F1 mois à mois. dû cumulé = composantes du mois + reste du mois précédent.
  //   reste = dû cumulé − reçu.  < 0 = trop-perçu reporté (réduit le mois suivant) ;
  //   > 0 = reste à payer reporté (s'ajoute au mois suivant). Chaîne du + ancien au + récent.
  // Tout est automatique : un mois passé reporte son reste, sans bouton.
  const reportF1 = new Map()   // clé FACTURE "YYYY-MM" → { carryIn, fromKey, duCumule, reste }
  let carry = 0, prevKey = null
  ;[...months].sort((a, b) => a.localeCompare(b)).forEach(key => {
    const [aStr, mStr] = shiftMoisKey(key, -1).split('-')
    const annee = parseInt(aStr), mois = parseInt(mStr)
    const { montantF1 } = calcMois(annee, mois)
    const f1 = facturesAg.find(f => f.type_facture === 'agente_vers_ctp' && f.mois === mois && f.annee === annee)
    const duCumule = round2(montantF1 + carry)
    const reste = round2(duCumule - recu(f1))
    reportF1.set(key, { carryIn: carry, fromKey: prevKey, duCumule, reste })
    carry = reste; prevKey = key
  })
  const totalRedev = redevAg.filter(r => r.statut === 'regle').reduce((s, r) => round2(s + (r.montant_ht || 0)), 0)

  const uploadPdf = async (f, fichier) => {
    setErreur(''); setSucces('')
    const ext = fichier.name.split('.').pop().toLowerCase()
    const chemin = `factures_agente/${agenteSelectionnee}/${f.annee}-${String(f.mois).padStart(2,'0')}-${f.type_facture}.${ext}`
    const { error } = await supabase.storage.from('documents').upload(chemin, fichier, { upsert: true })
    if (error) { setErreur(erreurAffichable(error, 'Erreur upload')); return }
    try {
      await upsertFactureMoisType(f.mois, f.annee, f.montant||0, f.type_facture, { facture_path: chemin })
      setSucces('Facture uploadée ✓')
    } catch (e) { setErreur(erreurAffichable(e, 'Erreur enregistrement')) }
  }

  // Paiement en plusieurs fois : « reçu » (Σ versements) / « reste » (total − reçu).
  // Statut : à facturer → partiel → soldé. « Marquer reçu » = un versement du reste
  // en une fois. Détail des versements dans la ligne dépliée.
  const [ajout, setAjout] = useState(null)   // { type, montant, date } — formulaire d'ajout ouvert
  const todayISO = () => aujourdhuiParis()

  // Cellule Statut : badge (à facturer / partiel / soldé / trop-perçu) + « Marquer reçu ».
  // total = dû (pour le F1, dû CUMULÉ avec report). reste = total − reçu ; < 0 = trop-perçu reporté.
  const renderStatutV = (f, type, annee, mois, total, canEdit) => {
    const cumul = recu(f)
    const reste = round2(total - cumul)
    const estF1 = type === 'agente_vers_ctp'   // le report (trop-perçu ↩) et la clôture ne concernent que le F1
    const clot  = !!(f && f.cloture)
    const moisPasse = (annee * 12 + (mois - 1)) < moisCourantIndex
    if (total <= 0 && cumul <= 0 && !clot) return <span style={{color:'var(--ink-500)'}}>—</span>
    let bg, col, txt
    if (clot) { txt = reste > 0.01 ? `🔒 Reporté ${fmt(reste)}` : '🔒 Clôturé'; bg = 'rgba(100,116,139,0.14)'; col = '#475569' }
    else if (estF1 && reste < -0.01) { txt = `↩ Trop-perçu ${fmt(-reste)}`; bg = 'rgba(217,119,6,0.12)'; col = '#a16207' }
    else if (cumul <= 0.001) { txt = '📋 À facturer'; bg = 'var(--ink-100)'; col = 'var(--ink-500)' }
    else if (reste <= 0.01) { txt = '✅ Soldé'; bg = 'rgba(22,163,74,0.1)'; col = '#15803d' }
    else { txt = `🕓 ${fmt(cumul)} / ${fmt(total)}`; bg = 'rgba(217,119,6,0.12)'; col = '#a16207' }
    return (
      <div style={{display:'flex',flexDirection:'column',gap:4,alignItems:'center'}}>
        <span style={{fontSize:11,padding:'2px 8px',borderRadius:99,fontWeight:600,background:bg,color:col}}>{txt}</span>
        {canEdit && !clot && reste > 0.01 && (
          <button onClick={(e) => { e.stopPropagation(); ajouterPaiementFacture(mois, annee, type, reste, todayISO(), total) }}
            title="Enregistrer le paiement du reste (solde en une fois)"
            style={{fontSize:11,fontWeight:600,borderRadius:6,padding:'3px 8px',cursor:'pointer',border:'1px solid var(--brand-500)',background:'#fff',color:'var(--ink-900)'}}>
            Marquer reçu
          </button>
        )}
        {canEdit && estF1 && moisPasse && !clot && reste > 0.01 && (
          <button onClick={(e) => { e.stopPropagation(); upsertFactureMoisType(mois, annee, 0, type, { cloture: true }) }}
            title="Aucun encaissement attendu ce mois — le reste est reporté sur le mois suivant. Enlève le bouton « Marquer reçu »."
            style={{fontSize:11,fontWeight:600,borderRadius:6,padding:'3px 8px',cursor:'pointer',border:'1px solid var(--ink-300)',background:'#fff',color:'var(--ink-600)'}}>
            Clôturer
          </button>
        )}
        {canEdit && estF1 && clot && (
          <button onClick={(e) => { e.stopPropagation(); upsertFactureMoisType(mois, annee, 0, type, { cloture: false }) }}
            title="Rouvrir ce mois (réaffiche « Marquer reçu »)."
            style={{fontSize:11,fontWeight:600,borderRadius:6,padding:'2px 8px',cursor:'pointer',border:'1px solid var(--ink-200)',background:'#fff',color:'var(--ink-500)'}}>
            Rouvrir
          </button>
        )}
      </div>
    )
  }

  // Bloc « Versements » dans le détail : liste (date + montant + suppression) + ajout partiel.
  const renderVersements = (f, type, annee, mois, total, canEdit) => {
    const paiements = ((f?.paiements) || []).slice().sort((a, b) => (a.date_paiement < b.date_paiement ? -1 : 1))
    const cumul = recu(f)
    const reste = round2(total - cumul)
    const formOuvert = ajout?.type === type
    return (
      <div style={{marginTop:8,borderTop:'1px dashed var(--ink-200)',paddingTop:8,display:'flex',flexDirection:'column',gap:4}}>
        <div style={{fontSize:11.5,color:'var(--ink-500)'}}>Reçu <strong>{fmt(cumul)}</strong> · reste <strong>{fmt(reste)}</strong></div>
        {paiements.map(p => (
          <div key={p.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',fontSize:12}}>
            <span style={{color:'var(--ink-600)'}}>{new Date(p.date_paiement).toLocaleDateString('fr-FR')}</span>
            <span style={{display:'flex',gap:8,alignItems:'center'}}>
              <span className="tnum" style={{fontWeight:600}}>{fmt(p.montant)}</span>
              {canEdit && <button onClick={() => supprimerPaiementFacture(p.id, f.id, mois, annee, type)} title="Supprimer ce versement" style={{border:'none',background:'none',color:'#b91c1c',cursor:'pointer',fontSize:12,lineHeight:1}}>✕</button>}
            </span>
          </div>
        ))}
        {canEdit && reste > 0.01 && (formOuvert ? (
          <div style={{display:'flex',gap:6,alignItems:'center',marginTop:4,flexWrap:'wrap'}}>
            <input type="number" step="0.01" min="0" value={ajout.montant} onChange={e => setAjout(a => ({ ...a, montant: e.target.value }))} placeholder="€" className="input" style={{width:90,height:32,fontSize:12}}/>
            <input type="date" value={ajout.date} onChange={e => setAjout(a => ({ ...a, date: e.target.value }))} className="input" style={{height:32,fontSize:12}}/>
            <button className="btn btn-primary" style={{fontSize:11.5,padding:'5px 10px'}} onClick={async () => { await ajouterPaiementFacture(mois, annee, type, ajout.montant, ajout.date, total); setAjout(null) }}>Valider</button>
            <button className="btn btn-ghost" style={{fontSize:11.5,padding:'5px 10px'}} onClick={() => setAjout(null)}>Annuler</button>
          </div>
        ) : (
          <button className="btn btn-ghost" style={{fontSize:11.5,padding:'4px 10px',marginTop:4,alignSelf:'flex-start'}} onClick={() => setAjout({ type, montant: String(reste), date: todayISO() })}>+ Ajouter un paiement</button>
        ))}
      </div>
    )
  }

  // PDF déposer/voir — intégré à la ligne dépliable (fusion des anciennes cartes détail).
  // f absent (mois pas encore facturé) → cible synthétique : l'upload crée la ligne.
  const renderPdfControl = (f, annee, mois, type) => {
    const cible = f || { annee, mois, type_facture: type, montant: 0 }
    const voir = async (path) => { const { data } = await supabase.storage.from('documents').createSignedUrl(path, 3600); if (data?.signedUrl) window.open(data.signedUrl + '&t=' + Date.now(), '_blank') }
    return (
      <div style={{display:'flex',gap:12,alignItems:'center',marginTop:6}}>
        {f?.facture_path
          ? <button onClick={() => voir(f.facture_path)} style={{fontSize:11,color:'var(--ink-900)',background:'none',border:'none',cursor:'pointer',padding:0}}>📄 Voir le PDF</button>
          : <span style={{fontSize:11,color:'var(--ink-500)'}}>Pas de PDF</span>}
        <label style={{fontSize:11,color:'var(--ink-600)',cursor:'pointer',border:'1px solid var(--ink-200)',borderRadius:6,padding:'3px 8px',background:'#fff'}}>
          {f?.facture_path ? '📤 Remplacer' : '📤 Déposer un PDF'}
          <input type="file" accept=".pdf" style={{display:'none'}} onChange={e => e.target.files[0] && uploadPdf(cible, e.target.files[0])}/>
        </label>
      </div>
    )
  }


  return (
    <div style={{display:'flex',flexDirection:'column',gap:18}}>
      {succes && <div style={{background:'rgba(22,163,74,0.07)',border:'1px solid rgba(22,163,74,0.25)',borderRadius:10,padding:'10px 16px',fontSize:13,color:'#15803d'}}>{succes}</div>}
      {erreur && <div style={{background:'rgba(239,68,68,0.06)',border:'1px solid rgba(239,68,68,0.2)',borderRadius:10,padding:'10px 16px',fontSize:13,color:'#b91c1c'}}>{erreur}</div>}
      {/* Sélecteur agente — admin uniquement (agente voit sa propre facturation) */}
      {isAdmin && (
        <div className="card" style={{padding:'14px 18px',display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}}>
          <div className="eyebrow">Agente :</div>
          <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>
            {agentes.filter(a => a.role === 'agente').map(a => (
              <button key={a.id} onClick={() => setAgenteSelectionnee(a.id)} style={{
                display:'inline-flex',alignItems:'center',gap:6,padding:'6px 12px',borderRadius:99,
                border:'1px solid',borderColor: agenteSelectionnee === a.id ? 'var(--brand-500)' : 'var(--ink-200)',
                background: agenteSelectionnee === a.id ? 'var(--brand-50)' : '#fff',
                color: agenteSelectionnee === a.id ? 'var(--brand-800)' : 'var(--ink-700)',
                fontSize:12,fontWeight:600,cursor:'pointer',
              }}>
                <Avatar name={`${a.prenom} ${a.nom}`} size={20}/>
                {a.prenom} {a.nom}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* KPI strip — F1 (à toucher, report inclus) et F2 (à régler), en HT et en TTC.
          Les montants F1/F2 sont calculés en HT (net) ; le TTC = HT + 20 % de TVA
          (prestation de service ; même taux que TVA_FRAIS). */}
      <div className="kpi-grid">
        <FinKpiCard label="Gains à facturer par l'agent · F1 (HT)" value={fmt(round2(totalF1-totalF1Paye))} sub={`Reçu ${fmt(totalF1Paye)} · Total ${fmt(totalF1)}`} tone="ok"/>
        <FinKpiCard label="Gains à facturer par l'agent · F1 (TTC)" value={fmt(ttc(round2(totalF1-totalF1Paye)))} sub={`Reçu ${fmt(ttc(totalF1Paye))} · Total ${fmt(ttc(totalF1))}`} tone="ok"/>
        <FinKpiCard label="À régler par l'agent · F2 (HT)"         value={fmt(round2(totalF2-totalF2Paye))} sub={`Reçu ${fmt(totalF2Paye)} · Total ${fmt(totalF2)}`} tone="warn"/>
        <FinKpiCard label="À régler par l'agent · F2 (TTC)"         value={fmt(ttc(round2(totalF2-totalF2Paye)))} sub={`Reçu ${fmt(ttc(totalF2Paye))} · Total ${fmt(ttc(totalF2))}`} tone="warn"/>
      </div>

      {/* Tableau mensuel F1 / F2 */}
      <div className="card" style={{padding:0,overflow:'hidden'}}>
        <div style={{padding:'14px 22px',borderBottom:'1px solid var(--ink-200)',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
          <div>
            <div style={{fontSize:15,fontWeight:700,color:'var(--ink-900)'}}>
              Facturation mensuelle · {agenteActuelle ? `${agenteActuelle.prenom} ${agenteActuelle.nom}` : '—'}
            </div>
            <div className="eyebrow" style={{marginTop:4}}>F1 = facture émise par l&apos;agent · F2 = facture émise par le franchisé</div>
          </div>
        </div>
        <div className="table-scroll">
        <table className="fin-sticky-col" style={{width:'100%',borderCollapse:'collapse',fontSize:13}}>
          <thead style={{background:'var(--surface-2)'}}>
            <tr>
              {thL('Mois')}
              {/* DEUX colonnes depuis le 16/09, et c'est tout l'objet du changement.
                  Avant, une seule colonne portait le dû CUMULÉ (gain du mois + report du mois
                  précédent). Additionnée à la main elle donnait 30 675,11 € là où le pied
                  affichait 23 770,16 € : l'écart de 6 904,95 €, ce sont les reports comptés
                  deux et trois fois. Personne ne pouvait le deviner en lisant l'écran.
                  · « Gagné ce mois »  = le gain du mois SEUL. C'est cette colonne qui
                    s'additionne, et dont la somme tombe sur le total en pied.
                  · « À facturer »     = gain du mois + report. C'est le montant à réclamer,
                    celui sur lequel portent le statut et les versements. */}
              <th style={{textAlign:'right',padding:'8px 12px',fontSize:11,fontWeight:500,color:'var(--ink-500)',textTransform:'uppercase',letterSpacing:'0.05em'}}>Gagné ce mois<div style={{fontSize:11,fontWeight:500,color:'var(--ink-300)',marginTop:2,letterSpacing:0}}>hors report</div></th>
              <th style={{textAlign:'right',padding:'8px 12px',fontSize:11,fontWeight:500,color:'var(--ink-500)',textTransform:'uppercase',letterSpacing:'0.05em'}}>À facturer<div style={{fontSize:11,fontWeight:500,color:'var(--ink-300)',marginTop:2,letterSpacing:0}}>report inclus · facture F1</div></th>
              <th style={{padding:'12px 16px',textAlign:'center',fontSize:11,fontWeight:700,color:'var(--ink-500)',textTransform:'uppercase'}}>Statut</th>
              <th style={{textAlign:'right',padding:'8px 12px',fontSize:11,fontWeight:500,color:'var(--ink-500)',textTransform:'uppercase',letterSpacing:'0.05em',borderLeft:'2px solid var(--ink-200)'}}>Société → Agente<div style={{fontSize:11,fontWeight:500,color:'var(--ink-300)',marginTop:2,letterSpacing:0}}>facture F2</div></th>
              <th style={{padding:'12px 16px',textAlign:'center',fontSize:11,fontWeight:700,color:'var(--ink-500)',textTransform:'uppercase'}}>Statut</th>
            </tr>
          </thead>
          <tbody>
            {months.map(key => {
              const [faStr, fmStr] = key.split('-')
              const fMois = parseInt(fmStr); const fAnnee = parseInt(faStr)        // mois de FACTURE (libellé)
              const [aStr, mStr] = shiftMoisKey(key, -1).split('-')
              const mois = parseInt(mStr); const annee = parseInt(aStr)            // mois d'ACTIVITÉ (M−1) : données, appariement, toggle
              const f1 = facturesAg.find(f => f.type_facture === 'agente_vers_ctp' && f.mois === mois && f.annee === annee)
              const f2 = facturesAg.find(f => f.type_facture === 'ctp_vers_agente' && f.mois === mois && f.annee === annee)
              const d   = calcMois(annee, mois)
              const rep = reportF1.get(key) || { carryIn: 0, fromKey: null, duCumule: d.montantF1 }
              const f1m = rep.duCumule   // dû CUMULÉ avec le report du mois précédent
              const f2m = d.montantF2
              const isOpen = moisDeplie === key
              return (
                <React.Fragment key={key}>
                <tr style={{borderTop:'1px solid var(--ink-100)',cursor:'pointer'}} className="row-hover" onClick={() => setMoisDeplie(isOpen ? null : key)}>
                  <td style={{padding:'14px 16px',fontWeight:700,color:'var(--ink-900)'}}>
                    <span style={{display:'inline-block',width:14,color:'var(--ink-500)'}}>{isOpen ? '▾' : '▸'}</span>{MOIS[fMois]} {fAnnee}
                    <div style={{fontSize:11,fontWeight:500,color:'var(--ink-500)',marginLeft:14}}>activité de {MOIS[mois]} {annee}</div>
                  </td>
                  {/* Gain du mois seul — la colonne qui s'additionne. */}
                  <td style={{padding:'14px 16px',textAlign:'right',fontWeight:500,color:d.montantF1>0.005?'var(--ink-900)':'var(--ink-300)',fontVariantNumeric:'tabular-nums'}}>
                    {Math.abs(d.montantF1) > 0.005 ? fmt(d.montantF1) : '—'}
                  </td>
                  {/* Dû cumulé = ce qu'on réclame ce mois-ci. Le report est rappelé dessous
                      pour que l'écart avec la colonne de gauche s'explique sans déplier. */}
                  <td style={{padding:'14px 16px',textAlign:'right',fontWeight:600,color:f1m>0.005?'#15803d':f1m<-0.005?'#a16207':'var(--ink-300)',fontVariantNumeric:'tabular-nums'}}>
                    {Math.abs(f1m) > 0.005 ? fmt(f1m) : '—'}
                    {Math.abs(rep.carryIn) > 0.005 && (
                      <div style={{fontSize:10.5,fontWeight:500,color:'var(--ink-500)',marginTop:2}}>
                        {rep.carryIn > 0 ? `dont ${fmt(rep.carryIn)} reporté` : `dont ${fmt(-rep.carryIn)} trop-perçu`}
                      </div>
                    )}
                  </td>
                  <td style={{padding:'14px 16px',textAlign:'center'}}>
                    {renderStatutV(f1, 'agente_vers_ctp', annee, mois, f1m, true)}
                  </td>
                  <td style={{padding:'14px 16px',textAlign:'right',fontWeight:600,color:f2m>0?'#b91c1c':'var(--ink-300)',fontVariantNumeric:'tabular-nums',borderLeft:'2px solid var(--ink-200)'}}>
                    {f2m > 0 ? fmt(f2m) : '—'}
                  </td>
                  <td style={{padding:'14px 16px',textAlign:'center'}}>
                    {renderStatutV(f2, 'ctp_vers_agente', annee, mois, f2m, isAdmin)}
                  </td>
                </tr>
                {isOpen && (
                  <tr style={{background:'var(--surface-2)'}}>
                    <td colSpan={6} style={{padding:'4px 16px 16px'}}>
                      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:0,maxWidth:740}}>
                        <div style={{display:'flex',flexDirection:'column',gap:6,paddingRight:24}}>
                          <div className="eyebrow" style={{color:'#15803d'}}>F1 — Agente facture la Société</div>
                          {d.fraisN > 0 && <Row label="Frais de consultation" value={fmt(d.fraisN)} />}
                          {d.comN   > 0 && <Row label="Commissions artisans"   value={fmt(d.comN)} />}
                          {d.honN   > 0 && <Row label="Honoraires" value={fmt(d.honN)} />}
                          {d.partN  > 0 && <Row label="Part partenaire"         value={fmt(d.partN)} />}
                          {d.prestN > 0 && <Row label="Prestations partenaires" value={fmt(d.prestN)} />}
                          {(d.montantF1 === 0 && rep.carryIn === 0) && <span style={{fontSize:12,color:'var(--ink-500)'}}>Aucun gain encaissé ce mois</span>}
                          {Math.abs(rep.carryIn) > 0.01 && rep.fromKey && (() => {
                            const [cy, cm] = rep.fromKey.split('-')
                            const src = `${MOIS[parseInt(cm)]} ${cy}`
                            return <Row label={rep.carryIn < 0 ? `Trop-perçu ${src}` : `Reste à payer ${src}`} value={fmt(rep.carryIn)} />
                          })()}
                          <Row label="Total F1 (dû)" value={fmt(f1m)} bold accent />
                          {f1m > 0 && renderVersements(f1, 'agente_vers_ctp', annee, mois, f1m, true)}
                          {renderPdfControl(f1, annee, mois, 'agente_vers_ctp')}
                        </div>
                        <div style={{display:'flex',flexDirection:'column',gap:6,paddingLeft:24,borderLeft:'2px solid var(--ink-200)'}}>
                          <div className="eyebrow" style={{color:'#b91c1c'}}>F2 — La Société facture l&apos;agent</div>
                          {d.redev     > 0 && <Row label="Redevance mensuelle (HT)" value={fmt(d.redev)} />}
                          {d.apporteur > 0 && <Row label="Apporteur remboursé"      value={fmt(d.apporteur)} />}
                          {f2m === 0 && <span style={{fontSize:12,color:'var(--ink-500)'}}>Aucune charge ce mois</span>}
                          <Row label="Total F2" value={fmt(f2m)} bold accent />
                          {f2m > 0 && renderVersements(f2, 'ctp_vers_agente', annee, mois, f2m, isAdmin)}
                          {renderPdfControl(f2, annee, mois, 'ctp_vers_agente')}
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
                </React.Fragment>
              )
            })}
            {months.length === 0 && (
              <tr><td colSpan={6} style={{padding:'32px 16px',textAlign:'center',color:'var(--ink-500)'}}>Aucune facturation à afficher</td></tr>
            )}
          </tbody>
          {months.length > 0 && (
            <tfoot>
              <tr style={{borderTop:'2px solid var(--ink-200)',background:'var(--surface-2)'}}>
                <td style={{padding:'14px 16px',fontWeight:800,color:'var(--ink-900)'}}>Total</td>
                {/* Sous « Gagné ce mois » : la SOMME de la colonne. C'est le seul total de ce
                    tableau qu'on peut vérifier en additionnant à la main. */}
                <td style={{padding:'14px 16px',textAlign:'right',fontWeight:800,color:'#15803d',fontVariantNumeric:'tabular-nums'}}>{fmt(totalF1)}</td>
                {/* Sous « À facturer » : surtout PAS une somme — additionner des dûs cumulés
                    compterait chaque report deux fois. Ce qui a un sens ici, c'est le reste
                    réel à ce jour : total gagné − total reçu. Il vaut toujours le report du
                    dernier mois, donc la dernière ligne de la colonne du dessus. */}
                <td style={{padding:'14px 16px',textAlign:'right',fontWeight:800,color:'#15803d',fontVariantNumeric:'tabular-nums'}}>
                  {fmt(round2(totalF1 - totalF1Paye))}
                  <div style={{fontSize:10.5,fontWeight:500,color:'var(--ink-500)',marginTop:2}}>reste à ce jour</div>
                </td>
                <td style={{padding:'14px 16px',textAlign:'center',fontSize:11,color:'var(--ink-500)'}}>{fmt(totalF1Paye)} reçu</td>
                <td style={{padding:'14px 16px',textAlign:'right',fontWeight:800,color:'#b91c1c',fontVariantNumeric:'tabular-nums',borderLeft:'2px solid var(--ink-200)'}}>{fmt(totalF2)}</td>
                <td style={{padding:'14px 16px',textAlign:'center',fontSize:11,color:'var(--ink-500)'}}>{fmt(totalF2Paye)} reçu</td>
              </tr>
            </tfoot>
          )}
        </table>
        </div>
      </div>

      {/* Redevances 12 mois */}
      <div className="card" style={{padding:22}}>
        <div style={{fontSize:15,fontWeight:700,color:'var(--ink-900)',marginBottom:14}}>Redevances mensuelles · {agenteActuelle?.redevance_mensuelle_ht != null ? `${agenteActuelle.redevance_mensuelle_ht} € HT` : 'montant à paramétrer'}</div>
        <div style={{display:'grid',gridTemplateColumns:'repeat(12,1fr)',gap:6}}>
          {MOIS_LABELS.map((mLabel, i) => {
            const r = redevAg.find(rv => rv.mois === i+1 && rv.annee === anneeEnCours)
            const isPast = new Date(anneeEnCours, i, 1) < new Date()
            return (
              <div key={i} style={{
                padding:'10px 6px',textAlign:'center',borderRadius:8,
                background:  r?.statut === 'regle' ? 'rgba(22,163,74,0.10)' : isPast ? 'rgba(245,158,11,0.13)' : 'var(--ink-50)',
                border:'1px solid',borderColor: r?.statut === 'regle' ? 'rgba(22,163,74,0.2)' : isPast ? 'rgba(245,158,11,0.3)' : 'var(--ink-200)',
              }}>
                <div style={{fontSize:11,fontWeight:700,color:'var(--ink-500)',textTransform:'uppercase'}}>{mLabel}</div>
                <div style={{marginTop:6,fontSize:11.5,fontWeight:700,color:r?.statut==='regle'?'#15803d':isPast?'#a16207':'var(--ink-300)'}}>
                  {r?.statut === 'regle' ? '✓' : isPast ? '⌛' : '—'}
                </div>
              </div>
            )
          })}
        </div>
        <div style={{marginTop:14,fontSize:12.5,color:'var(--ink-500)'}}>
          {redevAg.filter(r => r.statut === 'regle').length} mois réglés ·
          <span style={{fontWeight:700,color:'var(--ink-900)',marginLeft:6,fontVariantNumeric:'tabular-nums'}}>{fmt(totalRedev)}</span> sur l&apos;année
        </div>
        <div className="eyebrow" style={{marginTop:8,color:'var(--ink-500)'}}>Redevance due au titre du mois d&apos;activité</div>
      </div>
    </div>
  )
}

export default function Finances() {

  // ── STATE ──────────────────────────────────────────────────────────────────

  const [loading, setLoading]                       = useState(true)
  const [saving, setSaving]                         = useState(false)
  const [erreur, setErreur]                         = useState('')
  const [succes, setSucces]                         = useState('')
  const [tab, setTab]                               = useState('suivi')
  const [period, setPeriod]                         = useState('chantier')
  const [scope, setScope]                           = useState('tous')
  const [suiviMode, setSuiviMode]                   = useState('ctp')
  const [dossierOuvert, setDossierOuvert]           = useState(null)
  const [dossiers, setDossiers]                     = useState([])
  const [redevances, setRedevances]                 = useState([])
  const [agentes, setAgentes]                       = useState([])
  const [agenteSelectionnee, setAgenteSelectionnee] = useState(null)
  const [facturesAgente, setFacturesAgente]         = useState([])
  const [objectifs, setObjectifs]                   = useState([])
  const [anneeSelectionnee, setAnneeSelectionnee]   = useState(new Date().getFullYear())
  const [moisOuvert, setMoisOuvert]                 = useState(null)
  const [anneeOuverte, setAnneeOuverte]             = useState(null)
  const [periodeOuverte, setPeriodeOuverte]         = useState(null)
  const [sfSousOngletCTP, setSfSousOngletCTP]       = useState('mois')
  // Changement d'onglet : Suivi/Facturation n'ont pas le pill Périmètre →
  // on réinitialise le scope à 'tous' pour éviter un filtre invisible hérité de Prévisionnel/Réel.
  const handleTab = (key) => {
    if (key === 'suivi' || key === 'facturation') setScope('tous')
    setTab(key)
  }
  const [isMobile, setIsMobile]                     = useState(false)
  // Garde de ré-entrance pour upsertFactureMoisType : les toggles F1/F2 et l'upload
  // sont des onClick non bloquants → un double-clic partait 2× et créait un doublon
  // (existence testée sur un état mémoire non encore rafraîchi). Ref (synchrone) :
  // un 2e appel concurrent est ignoré tant que le 1er est en vol.
  const fxSavingRef                                 = useRef(false)

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)')
    const handler = (e) => setIsMobile(e.matches)
    setIsMobile(mq.matches)
    mq.addEventListener('change', handler)
    return () => mq.removeEventListener('change', handler)
  }, [])

  const router = useRouter()
  const { user, profile, initialized, agenceActive } = useAuth()

  // ── CHARGEMENT ─────────────────────────────────────────────────────────────

  const chargerTout = async () => {
    // Lectures admin-only sur profiles (policy L5a-1) : conditionnées au rôle.
    // Le profile est déjà chargé via useAuth → on connaît le rôle ici (isAdmin, niveau composant).

    const [
      dossiersRes,
      redevancesRes,
      facturesAgenteRes,
      agentesRes,
      objectifsRes,
    ] = await Promise.all([
      supabase.from('dossiers').select(`
        *,
        referente:profiles!dossiers_referente_id_fkey(id, prenom, nom, role, frais_part_agente_defaut),
        client:clients(civilite, prenom, nom, apporteur_pourcentage, apporteur_base),
        devis_artisans(*, artisan:artisans(id, entreprise, partenaire, paiement_direct)),
        rendez_vous(type_rdv, date_heure),
        suivi_financier(*),
        prestations_partenaires(*)
      `).order('created_at', { ascending: false }),
      supabase.from('redevances').select('*').order('annee', { ascending: false }).order('mois', { ascending: false }),
      supabase.from('factures_agente').select('*, paiements:factures_agente_paiements(id, montant, date_paiement)').order('annee', { ascending: false }).order('mois', { ascending: false }),
      isAdmin
        ? supabase.from('profiles').select('*').eq('role', 'agente').order('prenom')
        : Promise.resolve({ data: [] }),
      supabase.from('objectifs_ca').select('*').eq('annee', new Date().getFullYear()),
    ])

    // Requêtes critiques : sans elles, les montants affichés seraient faux (0 €
    // silencieux). On remonte l'erreur plutôt que d'afficher des chiffres erronés.
    const critiques = {
      'dossiers':        dossiersRes,
      'redevances':      redevancesRes,
      'factures agente': facturesAgenteRes,
      'objectifs':       objectifsRes,
    }
    for (const [nom, res] of Object.entries(critiques)) {
      if (res?.error) throw new Error(`${nom} : ${res.error.message}`)
    }

    setDossiers(dossiersRes.data || [])
    setRedevances(redevancesRes.data || [])
    setFacturesAgente(facturesAgenteRes.data || [])
    setAgentes(agentesRes.data || [])
    setAgenteSelectionnee(prev => prev || (profile?.role === 'agente' ? profile.id : agentesRes.data?.[0]?.id) || null)
    setObjectifs(objectifsRes.data || [])
  }

  // ── INIT ───────────────────────────────────────────────────────────────────

  useEffect(() => {
    if (!initialized) return
    if (!user) { router.push('/login'); return }
    if (!profile) return
    setErreur('')
    chargerTout()
      .then(() => setLoading(false))
      .catch((e) => {
        setErreur(erreurAffichable(e, 'Impossible de charger les données financières'))
        setLoading(false)
      })
  }, [initialized, user?.id, profile?.id, router])

  // Agente : périmètre forcé sur ses propres données (pas de sélecteur scope)
  useEffect(() => {
    if (profile?.role === 'agente') setScope('moi')
  }, [profile?.role])

  // Vue agence : si l'agente sélectionnée dans le pill n'appartient pas à l'agence
  // active, réinitialiser à 'tous' (évite un périmètre vide silencieux au changement de vue).
  useEffect(() => {
    if (profile?.role !== 'admin' || !agenceActive) return
    if (scope === 'tous' || scope === 'moi') return
    if (!agentes.some(a => a.id === scope && a.agence_id === agenceActive)) setScope('tous')
  }, [agenceActive, profile?.role, scope, agentes])

  // L16 — Facturation : si l'agente sélectionnée n'appartient pas à l'agence active,
  // la désélectionner (miroir de l'effet scope ci-dessus). agenceActive null (consolidé)
  // ou mono-agence → toutes les agentes restent dans le périmètre → aucun reset.
  useEffect(() => {
    if (profile?.role !== 'admin' || !agenceActive || !agenteSelectionnee) return
    if (!agentes.some(a => a.id === agenteSelectionnee && a.agence_id === agenceActive)) setAgenteSelectionnee(null)
  }, [agenceActive, profile?.role, agenteSelectionnee, agentes])

  // ── HELPERS PROFIL ─────────────────────────────────────────────────────────

  const isAdmin     = profile?.role === 'admin'
  const nomReferente = (d) => d.referente ? `${d.referente.prenom} ${d.referente.nom}` : 'Agent'

  // Objectif d'agence sensible à la vue active (4c-1) :
  //  - agenceActive = uuid  → objectif de CETTE agence (discriminé par agence_id) ;
  //  - agenceActive = null  → somme des objectifs d'agence de toute la société
  //    (Consolidé / admin mono / 1 agence ; objectifs_ca chargé société-wide via RLS).
  // La branche 'agente' (et tout autre cible) est INCHANGÉE : discriminée par agente_id.
  const getObjectif = (cible, agenteId = null) => {
    if (cible === 'agence') {
      return agenceActive
        ? (objectifs.find(o => o.cible === 'agence' && o.agence_id === agenceActive)?.montant || 0)
        : objectifs.filter(o => o.cible === 'agence').reduce((s, o) => s + (o.montant || 0), 0)
    }
    return objectifs.find(o => o.cible === cible && o.agente_id === agenteId)?.montant || 0
  }

  // ── CALCUL FINANCIER ───────────────────────────────────────────────────────
  // calculer() : extrait les valeurs depuis lib/finance.js — zéro calcul inline
  // calculerReel() : applique les déclencheurs suivi_financier — une seule source de vérité

  const calculerBase = (d) => {
    const normalized = normalizeDossier(d)
    const f = calculateDossierFinance(normalized)

    const partAgente = f.settings.partAgente

    const referentEstAdmin = d.referente?.role === 'admin'
    const devisActifs       = getActiveDevis(d)
    const devisAcceptes     = getSignedDevis(d)

    // Map devisId → données finance
    const devisFinanceMap = new Map(f.commissions.devis.map(dv => [dv.id, dv]))
    // Map devisId → ligne apporteur
    const apporteurMap    = new Map((f.apporteur.lines || []).map(l => [l.devisId, l]))

    return {
      // Référence brute
      finance: f,
      referentEstAdmin,
      devisActifs,
      devisAcceptes,
      devisFinanceMap,
      apporteurMap,
      partAgenteRate: partAgente,

      // Frais
      fraisHT:       round2(f.frais.fraisHT),
      fraisRoyalties: round2(f.frais.royalties),
      fraisNet:      round2(f.frais.net),
      fraisAgente:   round2(f.frais.parts.agente),

      // Commissions (tous devis actifs)
      comHT:          round2(f.commissions.comHT),
      netCom:         round2(f.commissions.netCom),

      // Honoraires courtage
      courtRoyalties: round2(f.honoraires.courtage.royalties),
      courtNet:       round2(f.honoraires.courtage.net),
      courtAgente:    round2(f.honoraires.courtage.parts.agente),

      // Honoraires AMO solde
      amoRoyalties:   round2(f.honoraires.soldeAmo.royalties),
      amoNet:         round2(f.honoraires.soldeAmo.net),
      amoAgente:      round2(f.honoraires.soldeAmo.parts.agente),

      // Honoraires total
      honTotalNet:    round2(f.honoraires.totalNet),

      // Apporteur client
      apporteurTotalHT: round2(f.apporteur.totalHT),
      apporteurAgente:  round2(f.apporteur.parts.agente),
      apporteurAdmin:   round2(f.apporteur.parts.admin),
      apporteurAgenteReel: round2(f.apporteur.partsReel.agente),
      apporteurAdminReel:  round2(f.apporteur.partsReel.admin),

      // Royalties globales
      royaltiesTotal: round2(f.royalties.total),

      // Gains prévisionnels nets
      gainsAgentePrevi: round2(f.gains.netsPrevi.agente),
      gainsAdminPrevi:  round2(f.gains.netsPrevi.admin),

      // Prévisionnel frais
      fraisNetPrevi:    d.frais_statut !== 'offerts' ? round2(f.frais.net) : 0,

      // Prévisionnel commissions tous devis
      netComTous: round2(f.commissions.netCom),

      // Prévisionnel commissions apporteurs
      comApporteursPrevi: round2(
        f.commissions.devis.filter(dv => dv.isApporteur)
          .reduce((s, dv) => s + dv.netCom, 0)
      ),

      // Prévisionnel honoraires (tous devis actifs)
      honPreviNet:    round2(f.honorairesPrevi.totalNet),
      // Honoraires BRUT prévisionnel (avant royalties) — courtage + AMO, base devis actifs.
      honPreviBrut:   round2(f.honorairesPrevi.courtage.ht + f.honorairesPrevi.soldeAmo.ht),
      // Royalty PRÉVI sur base ACTIFS (miroir prévi de royaltyReelle) — somme des
      // royalties DÉJÀ ARRONDIES PAR COMPOSANT (méthode illiCO, aucun recalcul).
      // Affichage uniquement ; n'entre pas dans le calcul du net. Le frais suit le
      // MÊME gating que le net prévi (exclu si 'offerts').
      royaltyPreviActifs: round2(
        ((f.frais.net > 0 && d.frais_statut !== 'offerts') ? f.frais.royalties : 0) +
        f.commissions.royaltiesType2 +
        f.honorairesPrevi.courtage.royalties +
        f.honorairesPrevi.soldeAmo.royalties
      ),

      // Prestations partenaires (prévi = toutes les lignes, réglées ou non). Hors
      // honPreviBrut et royaltyPreviActifs (pas d'honoraires, pas de royalties).
      // La charge « offert agente » reste À PART : jamais dans les gains ci-dessous.
      prestMargePrevi:         round2(f.prestations.marge),
      prestChargeSocietePrevi: round2(f.prestations.chargeSociete),
      prestChargeAgentePrevi:  round2(f.prestations.chargeAgente),

      // Gains prévisionnels complets
      gainsAgentePreviTotal: round2(
        (f.frais.net > 0 && d.frais_statut !== 'offerts' ? f.frais.parts.agente : 0) +
        f.commissions.parts.agente +
        f.honorairesPrevi.parts.agente -
        f.apporteur.parts.agente +
        f.prestations.parts.agente
      ),
      gainsAdminPreviTotal: round2(
        (f.frais.net > 0 && d.frais_statut !== 'offerts' ? f.frais.net : 0) +
        f.commissions.netCom +
        f.honorairesPrevi.totalNet -
        ((f.frais.net > 0 && d.frais_statut !== 'offerts' ? f.frais.parts.agente : 0) +
        f.commissions.parts.agente +
        f.honorairesPrevi.parts.agente -
        f.apporteur.parts.agente) +
        f.prestations.parts.admin -
        f.prestations.chargeSociete
      ),
    }
  }
  const calculerReelBase = (d) => {
    const c = calculerBase(d)

    // Frais ENCAISSÉS = statut 'regle' OU ligne de suivi frais marquée reçue (case
    // cochée côté dossier) → couvre le cas 'rembourse' (frais payés d'avance, déduits
    // du courtage par finance.js). Sans ça, les frais 'rembourse' disparaissaient du réel.
    const fraisEnc = d.frais_statut === 'regle' || getSuivi(d, 'frais_consultation')?.statut_client === 'regle'

    // Prestations partenaires RÉELLES (ca-reel.js : marge à la date de règlement client,
    // charges à la date de règlement au partenaire). Charge « offert agente » : à part.
    const mvPrest = mouvementsPrestations(c.finance.prestations.lignes)
    const sommePrest = (k) => round2(mvPrest.reduce((s, m) => s + m[k], 0))
    const prestMargeReel         = sommePrest('margeNet')
    const prestMargeAgenteReel   = sommePrest('margeAgente')
    const prestChargeSocieteReel = sommePrest('chargeSociete')
    const prestChargeAgenteReel  = sommePrest('chargeAgente')

    if (c.referentEstAdmin) {
      const fraisReel = fraisEnc ? c.fraisNet : 0
      // Courtage réel = montant figé + suppléments TS encaissés (finance.js).
      const courtR = calculateCourtageReel(d)
      const amoRegle = d.typologie === 'amo' && getSuivi(d, 'solde_amo')?.statut_client === 'regle'
      // Cohabitation solde AMO échelonné : Σ tranches encaissées si le dossier en a,
      // sinon le gate tout-ou-rien actuel (branche else laissée verbatim).
      const soldeAmoR = calculateSoldeAmoReel(d)
      // AMO : l'acompte AMO = la part courtage (même encaissement, compté via le courtage).
      // Le solde AMO ajoute la part AMO pleine (finance.js) quand il est réglé. Jamais les deux.
      const soldeAmoNetM = soldeAmoR.hasTranches ? soldeAmoR.recognizedNet : (amoRegle ? c.amoNet : 0)
      const honReel = round2(courtR.recognizedNet + soldeAmoNetM)
      let comReelNet = 0
      let comBruteEncaissee = 0       // AJOUT affichage : Σ comHT brut des devis encaissés
      let royaltiesComReel = 0        // AJOUT affichage : Σ royalties (par devis, déjà arrondies)
      for (const dv of c.devisAcceptes) {
        if (dv.artisan?.paiement_direct) continue
        const artId = dv.artisan_id || dv.artisan?.id
        const dvF = c.devisFinanceMap.get(dv.id)
        if (!dvF) continue
        const suivi = getSuivi(d, 'acompte_artisan', artId, dv.id)
        if (suivi?.statut_illico === 'recu') {
          comReelNet        = round2(comReelNet        + dvF.netCom)
          comBruteEncaissee = round2(comBruteEncaissee + dvF.comHT)
          royaltiesComReel  = round2(royaltiesComReel  + dvF.royaltiesType2)
        }
      }
      // paiement_direct (= isApporteur) = routage, pas un apporteur : commission comptée
      // à l'encaissement réel (case cochée, statut_illico='recu'), pas à la signature.
      const apporteursReels = c.finance.commissions.devis.filter(dv =>
        dv.isApporteur && getSuivi(d, 'acompte_artisan', null, dv.id)?.statut_illico === 'recu')
      const comApporteursReel = round2(apporteursReels.reduce((s, dv) => s + dv.netCom, 0))
      comBruteEncaissee = round2(comBruteEncaissee + apporteursReels.reduce((s, dv) => s + dv.comHT, 0))
      const royaltiesComApporteursReel = round2(apporteursReels.reduce((s, dv) => s + dv.royaltiesType2, 0))
      // Réel = coût apporteur sur les acomptes débloqués (finance.js).
      // Admin référent porte tout (part_agente = 0).
      const apporteurRetire = c.apporteurAdminReel

      // AJOUTS affichage (brut/royalty réels) — n'entrent PAS dans le calcul du net.
      const fraisBrutReel = fraisEnc ? c.fraisHT : 0
      const honReelBrut = round2(courtR.tranches.reduce((t, x) => t + x.ht, 0) + (soldeAmoR.hasTranches ? soldeAmoR.recognizedHt : (amoRegle ? c.finance.honoraires.soldeAmo.ht : 0)))
      const royaltyReelle = round2(
        (fraisEnc ? c.fraisRoyalties : 0) +
        royaltiesComReel + royaltiesComApporteursReel +
        courtR.recognizedRoyalties + (soldeAmoR.hasTranches ? soldeAmoR.recognizedRoyalties : (amoRegle ? c.amoRoyalties : 0))
      )

      const gainAdminReel = round2(fraisReel + honReel + comReelNet + comApporteursReel - apporteurRetire + prestMargeReel - prestChargeSocieteReel)
      return { ...c, fraisReel, fraisAgenteReel: 0, honReel, comReelNet, comApporteursReel, apporteurRembourse: apporteurRetire, gainAgenteReel: 0, gainAdminReel, gainsAgenteReels: 0, soldeAmoNet: soldeAmoNetM, soldeAmoAgente: 0, fraisBrutReel, comBruteEncaissee, honReelBrut, royaltyReelle, prestMargeReel, prestChargeSocieteReel, prestChargeAgenteReel: 0 }
    }

    // Frais — HT net si ENCAISSÉ (statut 'regle' OU ligne suivi reçue, cf. fraisEnc)
    const fraisRegle         = fraisEnc
    const fraisReel          = fraisRegle ? c.fraisNet : 0
    const fraisRoyaltiesReel = fraisRegle ? c.fraisRoyalties : 0
    const fraisAgenteReel    = fraisRegle ? c.fraisAgente : 0

    // Honoraires — HT net si réglé
    // Courtage réel = montant figé + suppléments TS encaissés (finance.js).
    const courtR         = calculateCourtageReel(d)
    const amoRegle       = d.typologie === 'amo' && getSuivi(d, 'solde_amo')?.statut_client === 'regle'
    // Cohabitation solde AMO échelonné : Σ tranches encaissées si le dossier en a,
    // sinon le gate tout-ou-rien actuel (branches else laissées verbatim).
    const soldeAmoR = calculateSoldeAmoReel(d)
    // AMO : l'acompte AMO = la part courtage (même encaissement, compté via le courtage).
    // Le solde AMO ajoute la part AMO pleine (finance.js) quand il est réglé. Jamais les deux.
    const honCourtageReel = courtR.recognizedNet
    const soldeAmoNet    = soldeAmoR.hasTranches ? soldeAmoR.recognizedNet : (amoRegle ? c.amoNet : 0)
    const soldeAmoAgente = soldeAmoR.hasTranches ? soldeAmoR.parts.agente : (amoRegle ? c.amoAgente : 0)
    const honAMOReel     = soldeAmoNet
    const honReel        = round2(honCourtageReel + honAMOReel)
    const royaltiesHonReel = round2(
      courtR.recognizedRoyalties +
      (soldeAmoR.hasTranches ? soldeAmoR.recognizedRoyalties : (amoRegle ? c.amoRoyalties : 0))
    )
    const honAgenteReel  = round2(
      courtR.parts.agente +
      soldeAmoAgente
    )

    // Commissions — HT net si acompte illiCO débloqué (hors apporteurs artisans)
    let comReelNet        = 0
    let royaltiesComReel  = 0
    let comAgenteReel     = 0
    let comBruteEncaissee = 0       // AJOUT affichage : Σ comHT brut des devis encaissés

    for (const dv of c.devisAcceptes) {
      if (dv.artisan?.paiement_direct) continue // paiement direct : commission déclenchée dès signé
      const artId      = dv.artisan_id || dv.artisan?.id
      const dvF        = c.devisFinanceMap.get(dv.id)
      if (!dvF) continue
      const suivi      = getSuivi(d, 'acompte_artisan', artId, dv.id)
      const debloque   = suivi?.statut_illico === 'recu'
      if (debloque) {
        comReelNet        = round2(comReelNet        + dvF.netCom)
        royaltiesComReel  = round2(royaltiesComReel  + dvF.royaltiesType2)
        comAgenteReel     = round2(comAgenteReel     + dvF.parts.agente)
        comBruteEncaissee = round2(comBruteEncaissee + dvF.comHT)
      }
    }

    // Commissions artisans en paiement direct — comptées à l'ENCAISSEMENT réel
    // (case « Paiement direct » cochée → statut_illico='recu'), PAS à la signature.
    // paiement_direct = routage de paiement, pas un apporteur d'affaires.
    let comApporteursReel     = 0
    let comApporteursAgente   = 0
    let royaltiesComApporteursReel = 0   // AJOUT affichage
    for (const dv of c.devisAcceptes) {
      if (!dv.artisan?.paiement_direct) continue
      const artId = dv.artisan_id || dv.artisan?.id
      const dvF = c.devisFinanceMap.get(dv.id)
      if (!dvF) continue
      if (getSuivi(d, 'acompte_artisan', artId, dv.id)?.statut_illico !== 'recu') continue
      comApporteursReel        = round2(comApporteursReel        + dvF.netCom)
      comApporteursAgente      = round2(comApporteursAgente      + dvF.parts.agente)
      comBruteEncaissee        = round2(comBruteEncaissee        + dvF.comHT)
      royaltiesComApporteursReel = round2(royaltiesComApporteursReel + dvF.royaltiesType2)
    }

    // AJOUTS affichage (brut/royalty réels) — n'entrent PAS dans le calcul du net.
    const fraisBrutReel = fraisRegle ? c.fraisHT : 0
    const honReelBrut = round2(
      courtR.tranches.reduce((t, x) => t + x.ht, 0) +
      (soldeAmoR.hasTranches ? soldeAmoR.recognizedHt : (amoRegle ? c.finance.honoraires.soldeAmo.ht : 0))
    )
    const royaltyReelle = round2(
      fraisRoyaltiesReel + royaltiesComReel + royaltiesComApporteursReel + royaltiesHonReel
    )

    // Apporteur client réel = part agente sur les acomptes débloqués (finance.js).
    const apporteurRembourse = c.apporteurAgenteReel

    // Marge des prestations : part agente dans ses gains (→ F1) ; charge « offert société »
    // côté admin. Charge « offert agente » : prestChargeAgenteReel, HORS gains/F1/F2/CA.
    const gainAgenteReel = round2(fraisAgenteReel + honAgenteReel + comAgenteReel + comApporteursAgente - apporteurRembourse + prestMargeAgenteReel)
    const gainAdminReel = round2(fraisReel + honReel + comReelNet + comApporteursReel + prestMargeReel - gainAgenteReel - prestChargeSocieteReel)

    return {
      ...c,
      fraisReel,
      fraisAgenteReel,
      honReel,
      soldeAmoNet,
      soldeAmoAgente,
      comReelNet,
      comApporteursReel,
      apporteurRembourse,
      gainAgenteReel,
      gainAdminReel,
      gainsAgenteReels: gainAgenteReel,
      fraisBrutReel,
      comBruteEncaissee,
      honReelBrut,
      royaltyReelle,
      prestMargeReel,
      prestChargeSocieteReel,
      prestChargeAgenteReel,
    }
  }

  // ── SUIVI FINANCIER ────────────────────────────────────────────────────────

  // acompte_artisan est PAR DEVIS depuis LOT 3 : quand devisId est fourni, la ligne
  // se trouve par devis_id (un artisan peut avoir plusieurs lots). Les échéances sans
  // devis (courtage, AMO…) restent trouvées sans devis_id.
  const getSuivi = (d, type, artisanId = null, devisId = null) =>
    (d.suivi_financier || []).find(
      s => s.type_echeance === type
        && (!artisanId || s.artisan_id === artisanId)
        && (!devisId || s.devis_id === devisId)
    )

  // ───────────────────────────────────────────────────────────────────────────
  // ⚠️ INVARIANT CACHE FINANCE — NE PAS CONTOURNER
  // financeCache mémoïse calculerBase/calculerReelBase par dossier (fonctions
  // PURES de `d`). Il ne se recalcule QUE lorsque la référence `dossiers` change.
  // Donc TOUTE mutation d'un dossier / devis / suivi_financier DOIT passer par
  // chargerTout() (qui fait setDossiers(nouvelArray)). NE JAMAIS patcher `dossiers`
  // en place : sinon le cache — et tous les montants affichés — resteraient PÉRIMÉS.
  // ───────────────────────────────────────────────────────────────────────────
  const financeCache = useMemo(() => {
    const m = new Map()
    for (const d of dossiers) m.set(d.id, { c: calculerBase(d), r: calculerReelBase(d) })
    return m
  }, [dossiers])

  const calculer     = (d) => financeCache.get(d.id)?.c ?? calculerBase(d)
  const calculerReel = (d) => financeCache.get(d.id)?.r ?? calculerReelBase(d)

  // ── ALERTES ────────────────────────────────────────────────────────────────

  const alerte48h = (date) => date && new Date() > new Date(new Date(date).getTime() + 48 * 3600000)
  const alerte7j  = (date) => date && new Date() > new Date(new Date(date).getTime() + 7 * 24 * 3600000)

  // ── FACTURES AGENTE ────────────────────────────────────────────────────────
  const upsertFactureMoisType = async (mois, annee, montant, type, updates) => {
    if (fxSavingRef.current) return   // ignore un 2e appel concurrent (double-clic)
    fxSavingRef.current = true
    try {
      const agenteId = agenteSelectionnee || profile?.id

      // Existence testée EN BASE (pas sur l'état mémoire facturesAgente, qui peut être
      // périmé entre deux appels). Clé d'unicité réelle = (agente_id, annee, mois, type_facture).
      const cle = (q) => q.eq('agente_id', agenteId).eq('annee', annee).eq('mois', mois).eq('type_facture', type)
      const { data: existing, error: selErr } = await cle(supabase.from('factures_agente').select('id')).maybeSingle()
      if (selErr) throw new Error(selErr.message)

      if (existing) {
        // UPDATE ciblé (colonnes de `updates` uniquement — jamais de clobber du
        // montant/statut d'une facture existante par un simple dépôt de PDF).
        const { error } = await supabase.from('factures_agente').update(updates).eq('id', existing.id)
        if (error) throw new Error(error.message)
      } else {
        const { error } = await supabase.from('factures_agente').insert({
          agente_id: agenteId, mois, annee, montant, type_facture: type, ...updates
        })
        if (error) {
          if (error.code === '23505') {
            // Conflit unique : une écriture concurrente a créé la ligne entre notre SELECT
            // et notre INSERT. On relit l'existant et on applique l'UPDATE ciblé à sa place.
            const { data: race } = await cle(supabase.from('factures_agente').select('id')).maybeSingle()
            if (race?.id) {
              const { error: updErr } = await supabase.from('factures_agente').update(updates).eq('id', race.id)
              if (updErr) throw new Error(updErr.message)
            }
          } else {
            throw new Error(error.message)
          }
        }
      }

      // La synchro redevance suit le CHANGEMENT DE STATUT F2, pas toute écriture sur la ligne.
      // Tout appelant qui doit (dé)cocher la redevance DOIT passer `statut` dans updates.
      // Un upload PDF (facture_path seul, sans statut) ne déclenche donc PAS la synchro — découplage voulu.
      if (type === 'ctp_vers_agente' && 'statut' in updates) {
        const agenteProfile = agentes.find(a => a.id === agenteId)
        if (!agenteProfile?.agence_id) {
          setErreur('Redevance : agence de l\'agente introuvable')
        } else {
          const montantRedevance = agenteProfile?.redevance_mensuelle_ht ?? null
          const { error: redevErr } = await supabase.from('redevances').upsert({
            agente_id: agenteId,
            agence_id: agenteProfile.agence_id,
            annee,
            mois,
            montant_ht: montantRedevance,
            statut: updates.statut === 'paye' ? 'regle' : 'en_attente',
            date_paiement: updates.statut === 'paye' ? aujourdhuiParis() : null,
          }, { onConflict: 'agente_id,annee,mois' })
          if (redevErr) setErreur(erreurAffichable(redevErr, 'Redevance'))
        }
      }

      const { data } = await supabase.from('factures_agente').select('*, paiements:factures_agente_paiements(id, montant, date_paiement)')
        .order('annee', { ascending: false }).order('mois', { ascending: false })
      setFacturesAgente(data || [])
      await chargerTout()
    } finally {
      fxSavingRef.current = false
    }
  }

  // ── Versements (paiement en plusieurs fois d'une facture F1/F2) ─────────────
  // Le montant total de la facture est FIGÉ au 1er versement (factures_agente.montant),
  // les versements s'accumulent, et le statut passe 'paye' quand le cumul couvre le
  // total. Le passage de statut est routé par upsertFactureMoisType → la synchro
  // redevance F2 reste intacte. finance.js n'est pas touché.
  const ajouterPaiementFacture = async (mois, annee, type, montantVersement, datePaiement, totalLive) => {
    const montant = round2(Number(montantVersement) || 0)
    if (montant <= 0) { setErreur('Montant du versement invalide'); return }
    const agenteId = agenteSelectionnee || profile?.id
    const cle = (q) => q.eq('agente_id', agenteId).eq('annee', annee).eq('mois', mois).eq('type_facture', type)
    try {
      // 1. garantir la ligne facture + figer le total
      let { data: fa } = await cle(supabase.from('factures_agente').select('id, montant')).maybeSingle()
      if (!fa) {
        const { data: ins, error } = await supabase.from('factures_agente')
          .insert({ agente_id: agenteId, mois, annee, type_facture: type, montant: round2(totalLive), statut: 'facture' })
          .select('id, montant').single()
        if (error) throw new Error(error.message)
        fa = ins
      } else if (fa.montant == null) {
        const { error: errMontant } = await supabase.from('factures_agente').update({ montant: round2(totalLive) }).eq('id', fa.id)
        if (errMontant) throw new Error(errMontant.message)
        fa = { ...fa, montant: round2(totalLive) }
      }
      // 2. insérer le versement
      const { error: pErr } = await supabase.from('factures_agente_paiements')
        .insert({ facture_agente_id: fa.id, montant, date_paiement: datePaiement || aujourdhuiParis() })
      if (pErr) throw new Error(pErr.message)
      // 3. cumul → statut (routé par upsertFactureMoisType pour la synchro redevance F2)
      const { data: vers } = await supabase.from('factures_agente_paiements').select('montant').eq('facture_agente_id', fa.id)
      const cumul = round2((vers || []).reduce((s, v) => s + Number(v.montant || 0), 0))
      const total = round2(Number(fa.montant ?? totalLive))
      await upsertFactureMoisType(mois, annee, total, type, { statut: cumul + 0.01 >= total ? 'paye' : 'facture', montant: total })
      setSucces('Versement enregistré ✓')
    } catch (e) { setErreur(erreurAffichable(e, 'Versement')) }
  }

  const supprimerPaiementFacture = async (paiementId, factureId, mois, annee, type) => {
    try {
      const { error } = await supabase.from('factures_agente_paiements').delete().eq('id', paiementId)
      if (error) throw new Error(error.message)
      const { data: vers } = await supabase.from('factures_agente_paiements').select('montant').eq('facture_agente_id', factureId)
      const cumul = round2((vers || []).reduce((s, v) => s + Number(v.montant || 0), 0))
      const { data: fa } = await supabase.from('factures_agente').select('montant').eq('id', factureId).single()
      const total = round2(Number(fa?.montant || 0))
      if (cumul <= 0.001) {
        // Plus aucun versement → la facture redevient « à facturer », total dé-figé (live reprend).
        await upsertFactureMoisType(mois, annee, 0, type, { statut: 'a_facturer', montant: null })
      } else {
        await upsertFactureMoisType(mois, annee, total, type, { statut: cumul + 0.01 >= total ? 'paye' : 'facture', montant: total })
      }
      setSucces('Versement supprimé ✓')
    } catch (e) { setErreur(erreurAffichable(e, 'Suppression versement')) }
  }


  // ── LISTES DÉRIVÉES ────────────────────────────────────────────────────────

  const dossiersAgentes = dossiers.filter(d => d.referente?.role === 'agente')
  const mesDossiers     = isAdmin
    ? dossiers.filter(d => d.referente?.role === 'admin')
    : dossiers.filter(d => d.referente?.id === profile?.id)
  const dossiersAgente   = agenteSelectionnee
    ? dossiers.filter(d => d.referente?.id === agenteSelectionnee)
    : dossiersAgentes
  // `agentes` n'est chargé que pour l'admin ; dans sa propre vue, l'agente le résout
  // via son `profile` (qui porte redevance_mensuelle_ht / redevance_debut) — sinon la
  // redevance live du F2 retombe à 0.
  const agenteActuelle   = agentes.find(a => a.id === agenteSelectionnee)
    || (profile?.id === agenteSelectionnee ? profile : null)
  const redevancesAgente = agenteSelectionnee
    ? redevances.filter(r => r.agente_id === agenteSelectionnee)
    : redevances
  const mesRedevances    = profile?.id ? redevances.filter(r => r.agente_id === profile.id) : redevances

  // ── PÉRIMÈTRE SCOPÉ (défini tôt pour pouvoir scoper les KPI) ──────────────
  // Périmètre unique (4c-3) : filtre agence (agenceActive) EN AMONT, puis raffinement
  // par le pill. agenceActive null → base = tous les dossiers société (Consolidé).
  const scopedDossiers = isAdmin
    ? (() => {
        const base = agenceActive ? dossiers.filter(d => d.agence_id === agenceActive) : dossiers
        return scope === 'tous' ? base
          : scope === 'moi'  ? base.filter(d => d.referente?.role === 'admin')
          : base.filter(d => d.referente?.id === scope)
      })()
    : mesDossiers

  // Options du pill agente limitées à l'agence active (Consolidé → toutes les agentes).
  const agentesScope = agenceActive ? agentes.filter(a => a.agence_id === agenceActive) : agentes


// ── AGRÉGATION PAR PÉRIODE ─────────────────────────────────────────────────

  const getKeyFromDate = (dateStr, isAnnee = false) => {
    if (!dateStr) return null
    const dt = new Date(dateStr)
    if (isNaN(dt)) return null
    return isAnnee
      ? String(dt.getFullYear())
      : `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`
  }

  const emptyAgg = () => ({
    fraisNet: 0, courtNet: 0, amoNet: 0,
    comNet: 0, comApporteursNet: 0,
    honReel: 0, comReelNet: 0, comApporteursReel: 0,
    gainsAgenteReels: 0, gainAdminReel: 0,
    comAgenteNet: 0, comApporteursAgenteNet: 0,
    fraisAgenteNet: 0, honAgenteNet: 0,
    apporteurCoutTotalNet: 0, apporteurPartAgenteNet: 0,
    // Prestations partenaires (sans royalties : brut = net). prestChargeAgente = À PART,
    // jamais dans gainsAgenteReels, F1, F2 ni CA.
    prestMargeNet: 0, prestMargeAgenteNet: 0, prestChargeSociete: 0, prestChargeAgente: 0,
    // Bruts (pré-royalty) + royalty agrégée par bucket — AFFICHAGE « CA généré »
    // (façon répartition par chantier). Bucketés à la MÊME date que leur net.
    fraisBrut: 0, comBrut: 0, comApporteursBrut: 0, honBrut: 0, royaltyBucket: 0,
    dossierIds: new Set(),
  })

  const agrégerParPaiement = (listeDossiers, isAnnee = false) => {
  const map = {}

  const addToKey = (key, champ, montant, dossierId) => {
    if (!key) return
    if (!map[key]) map[key] = emptyAgg()
    map[key][champ] = round2((map[key][champ] || 0) + montant)
    map[key].dossierIds.add(dossierId)
  }

  listeDossiers.forEach(d => {
    const c = calculerReel(d)
    const suivi = d.suivi_financier || []

    // Frais consultation
    const suiviFrais = suivi.find(s => s.type_echeance === 'frais_consultation')
      if (c.fraisReel > 0) {
        // Priorité : date_paiement du suivi → date_signature_contrat comme fallback
        const dateFrais = suiviFrais?.date_paiement || d.date_signature_contrat
        const key = getKeyFromDate(dateFrais, isAnnee)
        addToKey(key, 'fraisNet', c.fraisReel, d.id)
        addToKey(key, 'fraisAgenteNet', c.fraisAgenteReel ?? c.fraisAgente, d.id)
        addToKey(key, 'fraisBrut', c.fraisHT, d.id)
        addToKey(key, 'royaltyBucket', c.fraisRoyalties, d.id)
      }

      // Honoraires courtage
      // Courtage : montant figé à la date du paiement initial + chaque supplément TS
      // à SA date d'encaissement (finance.js calculateCourtageReel).
      for (const t of calculateCourtageReel(d).tranches) {
        if (!(t.net > 0)) continue
        const key = getKeyFromDate(t.date_paiement || d.date_signature_contrat, isAnnee)
        addToKey(key, 'courtNet', t.net, d.id)
        addToKey(key, 'honAgenteNet', t.parts.agente, d.id)
        addToKey(key, 'honBrut', t.ht, d.id)
        addToKey(key, 'royaltyBucket', t.royalties, d.id)
      }

      // Solde AMO — part AMO pleine (finance.js), gated par solde_amo réglé.
      // L'acompte AMO n'ajoute PLUS son montant : c'est la part courtage, déjà
      // comptée par le bloc « Honoraires courtage » ci-dessus (même encaissement).
      // Cohabitation échelonné : si tranches, chacune sur SA date_paiement ; sinon
      // le bloc tout-ou-rien actuel (branche else laissée verbatim).
      const soldeAmoR = calculateSoldeAmoReel(d)
      if (soldeAmoR.hasTranches) {
        for (const t of soldeAmoR.tranches) {
          if (t.net <= 0 && t.ht <= 0) continue
          const key = getKeyFromDate(t.date_paiement || d.date_fin_chantier, isAnnee)
          addToKey(key, 'amoNet', t.net, d.id)
          addToKey(key, 'honAgenteNet', t.parts.agente, d.id)
          addToKey(key, 'honBrut', t.ht, d.id)
          addToKey(key, 'royaltyBucket', t.royalties, d.id)
        }
      } else {
        const suiviAmo = suivi.find(s => s.type_echeance === 'solde_amo' && s.statut_client === 'regle')
        if (c.soldeAmoNet > 0 && suiviAmo) {
          const dateAmo = suiviAmo?.date_paiement || d.date_fin_chantier
          const key = getKeyFromDate(dateAmo, isAnnee)
          addToKey(key, 'amoNet', c.soldeAmoNet, d.id)
          addToKey(key, 'honAgenteNet', c.soldeAmoAgente, d.id)
          addToKey(key, 'honBrut', c.finance.honoraires.soldeAmo.ht, d.id)
          addToKey(key, 'royaltyBucket', c.amoRoyalties, d.id)
        }
      }

      // Commissions artisans normaux
      const devisActifs = getSignedDevis(d)
      for (const dv of devisActifs) {
        if (dv.artisan?.paiement_direct) continue
        const suiviAcompte = suivi.find(s => s.type_echeance === 'acompte_artisan' && s.devis_id === dv.id && s.statut_illico === 'recu')
        if (!suiviAcompte) continue
        const dvF = c.devisFinanceMap.get(dv.id)
        if (!dvF) continue
        const key = getKeyFromDate(suiviAcompte.date_deblocage || suiviAcompte.date_paiement, isAnnee)
        addToKey(key, 'comNet', dvF.netCom, d.id)
        addToKey(key, 'comAgenteNet', dvF.parts.agente, d.id)
        addToKey(key, 'comBrut', dvF.comHT, d.id)
        addToKey(key, 'royaltyBucket', dvF.royaltiesType2, d.id)
      }

      // Commissions paiement direct — comptées à l'ENCAISSEMENT réel (case « Paiement
      // direct » cochée → statut_illico='recu'), datées sur le déblocage, PAS à la
      // signature. paiement_direct = routage de paiement, pas un apporteur d'affaires.
      for (const dv of devisActifs) {
        if (!dv.artisan?.paiement_direct) continue
        const suiviAcompte = suivi.find(s => s.type_echeance === 'acompte_artisan' && s.devis_id === dv.id && s.statut_illico === 'recu')
        if (!suiviAcompte) continue
        const dvF = c.devisFinanceMap.get(dv.id)
        if (!dvF) continue
        const key = getKeyFromDate(suiviAcompte.date_deblocage || suiviAcompte.date_paiement, isAnnee)
        addToKey(key, 'comApporteursNet', dvF.netCom, d.id)
        addToKey(key, 'comApporteursAgenteNet', dvF.parts.agente, d.id)
        addToKey(key, 'comApporteursBrut', dvF.comHT, d.id)
        addToKey(key, 'royaltyBucket', dvF.royaltiesType2, d.id)
      }

            // Apporteur client remboursé par ligne
      for (const sf of suivi.filter(s =>
        s.type_echeance === 'apporteur_agente' &&
        s.statut_ctp === 'rembourse' &&
        s.date_paiement
      )) {
        const key = getKeyFromDate(sf.date_paiement, isAnnee)
        const finance = c.finance?.apporteur?.lines || []
        // Routage selon le mode (un seul mode par dossier, ensembles exclusifs) :
        // - mode total (sf.artisan_id NULL) → l'unique ligne finance 'total_chantier_ht'.
        // - par_devis (artisan_id renseigné) → la ligne du devis de cet artisan (inchangé).
        const ligne = ligneApporteur(finance, sf, d)
        if (ligne) {
          // Côté CTP : coût Kiosque entier (CTP paie tout). Côté agente : sa PART réelle (ce qu'elle rembourse à CTP).
          addToKey(key, 'apporteurCoutTotalNet', ligne.totalHT, d.id)
          addToKey(key, 'apporteurPartAgenteNet', ligne.agenteReel, d.id)
        }
      }

      // Prestations partenaires — mêmes dates que le CA réel (ca-reel.js).
      for (const mv of mouvementsPrestations(c.finance.prestations.lignes)) {
        const key = getKeyFromDate(mv.date, isAnnee)
        if (mv.margeNet)      addToKey(key, 'prestMargeNet', mv.margeNet, d.id)
        if (mv.margeAgente)   addToKey(key, 'prestMargeAgenteNet', mv.margeAgente, d.id)
        if (mv.chargeSociete) addToKey(key, 'prestChargeSociete', mv.chargeSociete, d.id)
        if (mv.chargeAgente)  addToKey(key, 'prestChargeAgente', mv.chargeAgente, d.id)
      }
    })

    // Calculer gains agente/admin par bucket
    Object.values(map).forEach(agg => {
      agg.honReel = round2(agg.courtNet + agg.amoNet)
      agg.comReelNet = agg.comNet
      agg.comApporteursReel = agg.comApporteursNet
      agg.gainsAgenteReels = round2(agg.fraisAgenteNet + agg.honAgenteNet + agg.comAgenteNet + agg.comApporteursAgenteNet + agg.prestMargeAgenteNet)
      agg.gainAdminReel = round2(agg.fraisNet + agg.honReel + agg.comReelNet + agg.comApporteursReel + agg.prestMargeNet - agg.gainsAgenteReels - agg.apporteurCoutTotalNet - agg.prestChargeSociete)    })

    return Object.entries(map)
      .map(([key, agg]) => [key, { ...agg, dossierIds: Array.from(agg.dossierIds) }])
      .sort((a, b) => b[0].localeCompare(a[0]))
  }


  // Agrégation PRÉVISIONNELLE par période (clé signature/création) — mêmes clés de
  // champs que les buckets réels (fraisNet/comReelNet/honReel) pour réutiliser les colonnes.
  const agrégerPrevi = (listeDossiers, isAnnee = false) => {
    const map = {}
    listeDossiers.forEach(d => {
      const key = getKeyFromDate(d.date_signature_contrat || d.created_at, isAnnee)
      if (!key) return
      if (!map[key]) map[key] = { fraisNet: 0, comReelNet: 0, honReel: 0, dossierIds: new Set() }
      const c = calculer(d)
      map[key].fraisNet   = round2(map[key].fraisNet   + c.fraisNetPrevi)
      map[key].comReelNet = round2(map[key].comReelNet + c.netComTous)
      map[key].honReel    = round2(map[key].honReel    + c.honPreviNet)
      map[key].dossierIds.add(d.id)
    })
    return Object.entries(map).map(([k, agg]) => [k, { ...agg, dossierIds: Array.from(agg.dossierIds) }]).sort((a, b) => b[0].localeCompare(a[0]))
  }

  // ── TOTAUX GLOBAUX ─────────────────────────────────────────────────────────

  const anneeEnCours = new Date().getFullYear()
  // Année plancher des sélecteurs : dérivée du dossier le plus ancien chargé,
  // avec repli à l'année courante − 2 (zéro littéral d'année en dur).
  const anneeMin = dossiers.length > 0
    ? Math.min(...dossiers.map(d => new Date(d.created_at).getFullYear()))
    : new Date().getFullYear() - 2
  // Agrégats par paiement (réel) mémoïsés : false = par mois, true = par année.
  // Évite 6 recalculs identiques par rendu. agrégerParPaiement est pur (aucun effet de bord).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rowsReelScoped  = useMemo(() => agrégerParPaiement(scopedDossiers, false), [scopedDossiers])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rowsAnneeScoped = useMemo(() => agrégerParPaiement(scopedDossiers, true), [scopedDossiers])

  const totalGainsAgentesReels = (() => {
    const keysAnnee = rowsReelScoped
      .filter(([k]) => k.startsWith(String(anneeEnCours)))
      .map(([, agg]) => agg)
    return round2(keysAnnee.reduce((s, agg) => s + (agg.gainsAgenteReels || 0), 0))
  })()

  // Redevances alignées sur le MÊME périmètre que les produits (4c-3), 4 cas :
  //   (1) agente            → ses propres redevances (inchangé, pas de vue agence) ;
  //   (2) admin + pill tous → toutes les redevances de l'agence active (ou société si Consolidé) ;
  //   (3) admin + pill moi  → redevances de la franchisée (agente_id === profile.id) → ≈ 0 ;
  //   (4) admin + pill agente → redevances de cette agente.
  // Le filtre agence (agenceActive) s'applique EN AMONT, miroir de scopedDossiers.
  const redevancesScoped = useMemo(() => {
    if (!isAdmin) return mesRedevances
    const base = agenceActive ? redevances.filter(r => r.agence_id === agenceActive) : redevances
    if (scope === 'tous') return base
    if (scope === 'moi')  return base.filter(r => r.agente_id === profile?.id)
    return base.filter(r => r.agente_id === scope)
  }, [isAdmin, agenceActive, scope, redevances, mesRedevances, profile?.id])

  // CA généré (société-level) = Σ produits nets − apporteur TOTAL. Redevance EXCLUE,
  // royalty embarquée 1× (déjà dans les nets). totalNetCTP = ce CA − parts agents
  // (= résultat net société) ; aligné sur la somme annuelle du compte de résultat société.
  const { totalCAGenere, totalNetCTP } = (() => {
    const keysAnnee = rowsReelScoped.filter(([k]) => k.startsWith(String(anneeEnCours)))
    const reelProduits = keysAnnee.reduce((s, [, agg]) => s + round2((agg.fraisNet||0) + (agg.comReelNet||0) + (agg.honReel||0) + (agg.comApporteursReel||0) + (agg.prestMargeNet||0)), 0)
    const reelApporteur = keysAnnee.reduce((s, [, agg]) => s + (agg.apporteurCoutTotalNet || 0), 0)
    const reelChargeSociete = keysAnnee.reduce((s, [, agg]) => s + (agg.prestChargeSociete || 0), 0)
    const reelParts = keysAnnee.reduce((s, [, agg]) => s + (agg.gainsAgenteReels || 0), 0)
    const caGenere = round2(reelProduits - reelApporteur - reelChargeSociete)
    return { totalCAGenere: caGenere, totalNetCTP: round2(caGenere - reelParts) }
  })()

  // ── PÉRIMÈTRE SCOPÉ ────────────────────────────────────────────────────────
  // scopedDossiers est défini plus haut (avant les KPI réels)

  const scopedKpi = useMemo(() => {
    const totPreviNet  = scopedDossiers.reduce((s, d) => s + calculer(d).gainsAdminPreviTotal + calculer(d).gainsAgentePreviTotal, 0)
    const totComHT     = scopedDossiers.reduce((s, d) => s + calculer(d).comHT, 0)
    const totFraisHT   = scopedDossiers.reduce((s, d) => s + calculer(d).fraisHT, 0)
    const totRoyalties = scopedDossiers.reduce((s, d) => s + calculer(d).royaltiesTotal, 0)
    // Objectif d'agence = cible de CA → comparé au CA GÉNÉRÉ (même échelle), pas au net société.
    const objectifAnnuel = getObjectif('agence')
    const pctObjectif    = objectifAnnuel > 0 ? Math.round(totalCAGenere / objectifAnnuel * 100) : 0
    return { totPreviNet, totComHT, totFraisHT, totRoyalties, objectifAnnuel, pctObjectif }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedDossiers, objectifs, agenceActive])
  const { totPreviNet, totComHT, totFraisHT, totRoyalties, objectifAnnuel, pctObjectif } = scopedKpi


  // ─────────────────────────────────────────────────────────────────────────────
  // COMPOSANTS DE RENDU
  // ─────────────────────────────────────────────────────────────────────────────

  // ─────────────────────────────────────────────────────────────────────────────
  // DÉTAIL DOSSIER & TABLEAU FINANCE
  // ─────────────────────────────────────────────────────────────────────────────

  const renderDossierDetail = (d, isReel) => {
    const c = calculer(d)
    const r = calculerReel(d)
    const devisAcc = c.devisAcceptes || []
    const netPrevi = round2(c.gainsAdminPreviTotal + c.gainsAgentePreviTotal)
    const netReel  = round2(r.gainAdminReel + r.gainsAgenteReels)
    const value    = isReel ? netReel : netPrevi
    const labelNet = isReel ? 'Encaissé net' : 'Prévi net'
    const partAgenteRate = c.partAgenteRate
    const partAdminRate  = 1 - partAgenteRate
    const gainAgente = isReel ? r.gainAgenteReel : c.gainsAgentePrevi
    const gainAdmin  = isReel ? r.gainAdminReel  : c.gainsAdminPrevi
    const chargeOffertAgente = isReel ? r.prestChargeAgenteReel : c.prestChargeAgentePrevi

    return (
      <div className="detail-expansion" style={{borderTop:'1px solid var(--ink-100)', padding:'14px 22px 18px', background:'var(--surface-2)'}}>
        <div style={{display:'grid', gridTemplateColumns:'2fr 1fr', gap:18, alignItems:'flex-start'}}>

          {/* ── Détail des devis acceptés ── */}
          <div>
            <div className="eyebrow" style={{marginBottom:10}}>Détail des devis acceptés</div>
            {devisAcc.length === 0 ? (
              <div style={{padding:'14px 12px', background:'#fff', borderRadius:10, border:'1px solid var(--ink-200)', fontSize:12.5, color:'var(--ink-500)', textAlign:'center'}}>
                Aucun devis signé
              </div>
            ) : (
              <div className="table-scroll" style={{background:'#fff', borderRadius:10, border:'1px solid var(--ink-200)', overflow:'hidden'}}>
                <table style={{width:'100%', borderCollapse:'collapse', fontSize:12.5}}>
                  <thead>
                    <tr style={{color:'var(--ink-500)', fontWeight:600, background:'var(--surface-2)'}}>
                      <td style={{padding:'8px 12px'}}>Artisan</td>
                      <td style={{padding:'8px 12px', textAlign:'right'}}>HT</td>
                      <td style={{padding:'8px 12px', textAlign:'right'}}>%</td>
                      <td style={{padding:'8px 12px', textAlign:'right'}}>Commission HT</td>
                      <td style={{padding:'8px 12px', textAlign:'right'}}>Statut</td>
                    </tr>
                  </thead>
                  <tbody>
                    {devisAcc.map(dv => {
                      const artId = dv.artisan_id || dv.artisan?.id
                      const dvF   = c.devisFinanceMap.get(dv.id)
                      const pct   = dvF?.commissionPct ? parseFloat((dvF.commissionPct * 100).toFixed(1)) : 0
                      const comHT = dvF?.comHT || 0
                      const sf    = getSuivi(d, 'acompte_artisan', artId, dv.id)
                      const estPaiementDirect = dv.artisan?.paiement_direct
                      const estPartenaire     = dv.artisan?.partenaire
                      let badge
                      if (isReel) {
                        const debloque = estPaiementDirect ? true : (sf?.statut_illico === 'recu')
                        badge = debloque
                          ? <span style={{fontSize:11, fontWeight:700, padding:'2px 8px', borderRadius:99, background:'rgba(22,163,74,0.12)', color:'#15803d'}}>Encaissé</span>
                          : <span style={{fontSize:11, fontWeight:700, padding:'2px 8px', borderRadius:99, background:'rgba(245,158,11,0.13)', color:'#a16207'}}>En attente</span>
                      } else {
                        badge = <span style={{fontSize:11, fontWeight:700, padding:'2px 8px', borderRadius:99, background:'rgba(148,163,184,0.18)', color:'#475569'}}>Engagé</span>
                      }
                      return (
                        <tr key={dv.id} style={{borderTop:'1px solid var(--ink-100)'}}>
                          <td style={{padding:'10px 12px', fontWeight:600, color:'var(--ink-800)'}}>
                            🔨 {dv.artisan?.entreprise || '—'}
                            {estPartenaire && <span style={{marginLeft:6, fontSize:11, padding:'1px 6px', borderRadius:99, background:'rgba(245,158,11,0.15)', color:'#b45309'}}>Partenaire</span>}
                          </td>
                          <td className="tnum" style={{padding:'10px 12px', textAlign:'right', color:'var(--ink-700)'}}>{fmt(dv.montant_ht)}</td>
                          <td className="tnum" style={{padding:'10px 12px', textAlign:'right', color:'var(--ink-500)'}}>{pct}%</td>
                          <td className="tnum" style={{padding:'10px 12px', textAlign:'right', fontWeight:700, color:'var(--ink-900)'}}>{fmt(comHT)}</td>
                          <td style={{padding:'10px 12px', textAlign:'right'}}>{badge}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <button onClick={() => router.push(`/chantiers/${d.id}`)} className="btn btn-ghost" style={{fontSize:12, marginTop:10}}>
              → Voir la fiche chantier
            </button>
          </div>

          {/* ── Répartition ── */}
          <div style={{padding:14, background:'#fff', borderRadius:10, border:'1px solid var(--ink-200)'}}>
            <div className="eyebrow" style={{marginBottom:10}}>Répartition</div>
            <div style={{display:'flex', flexDirection:'column', gap:8, fontSize:12.5}}>
              <RepartRow label="Frais consultation HT" value={fmt(isReel ? r.fraisBrutReel : c.fraisHT)} />
              <RepartRow label="Commissions HT" value={fmt(isReel ? r.comBruteEncaissee : c.comHT)} />
              {(isReel ? r.honReelBrut : c.honPreviBrut) > 0 && <RepartRow label="Honoraires" value={fmt(isReel ? r.honReelBrut : c.honPreviBrut)} />}
              <RepartRow label="Royalties" value={`-${fmt(isReel ? r.royaltyReelle : c.royaltyPreviActifs)}`} dim />
              {c.apporteurTotalHT > 0 && (
                <RepartRow label="Apporteur client" value={`-${fmt(isReel ? r.apporteurRembourse : (c.referentEstAdmin ? c.apporteurAdmin : c.apporteurAgente))}`} accent="warn" />
              )}
              <div style={{height:1, background:'var(--ink-200)', margin:'4px 0'}}/>
              <RepartRow label={labelNet} value={fmt(value)} bold />
              <div style={{height:1, background:'var(--ink-200)', margin:'4px 0'}}/>
              <RepartRow label={`Société (${Math.round(partAdminRate * 100)}%)`} value={fmt(gainAdmin)} />
              {partAgenteRate > 0 && (
                <RepartRow label={`${nomReferente(d)} (${Math.round(partAgenteRate * 100)}%)`} value={fmt(gainAgente)} accent="brand" />
              )}
              {/* Prestation offerte par l'agente : vue de l'agente concernée UNIQUEMENT, hors de tout total. */}
              {!isAdmin && d.referente?.id === profile?.id && chargeOffertAgente > 0 && (
                <>
                  <div style={{height:1, background:'var(--ink-200)', margin:'4px 0'}}/>
                  <RepartRow label="Prestation offerte (payée par vous)" value={`-${fmt(chargeOffertAgente)}`} accent="warn" />
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    )
  }

  const RepartRow = ({ label, value, bold, dim, accent }) => {
    const color = accent === 'brand' ? 'var(--brand-800)'
      : accent === 'warn' ? '#c2410c'
      : dim ? 'var(--ink-400)'
      : bold ? 'var(--ink-900)'
      : 'var(--ink-900)'
    return (
      <div style={{display:'flex', justifyContent:'space-between', alignItems:'center'}}>
        <span style={{color: dim ? 'var(--ink-400)' : 'var(--ink-500)', fontSize:12}}>{label}</span>
        <span className="tnum" style={{ fontWeight: bold ? 800 : 600, fontSize: bold ? 15 : 12.5, color }}>{value}</span>
      </div>
    )
  }

  // Tableau FUSIONNÉ par chantier : colonnes Prévu net | Encaissé net | Reste.
  // Le détail (frais / commissions / honoraires / royalties) reste accessible en
  // dépliant la ligne (renderDossierDetail). Remplace les 2 anciens onglets Prévi/Réel.
  const renderFinanceTable = (listeDossiers) => {
    // Tri par statut : en cours d'abord, puis Terminé, puis Annulé en fin (tri stable,
    // l'ordre d'origine est préservé au sein d'un même statut).
    const rangStatut = { termine: 1, annule: 2 }
    const dossiersTries = [...listeDossiers].sort((a, b) => (rangStatut[calcStatut(a)] || 0) - (rangStatut[calcStatut(b)] || 0))
    const totals = listeDossiers.reduce((acc, d) => {
      const c = calculer(d)
      const r = calculerReel(d)
      const netPrevi = c.gainsAdminPreviTotal + c.gainsAgentePreviTotal
      const netReel  = r.gainAdminReel + r.gainsAgenteReels
      return {
        prevu:    round2(acc.prevu    + netPrevi),
        encaisse: round2(acc.encaisse + netReel),
        reste:    round2(acc.reste    + (netPrevi - netReel)),
      }
    }, { prevu: 0, encaisse: 0, reste: 0 })

    return (
      <div className="card" style={{padding:0,overflow:'hidden'}}>
        <div style={{padding:'14px 22px',display:'flex',justifyContent:'space-between',alignItems:'center',borderBottom:'1px solid var(--ink-200)'}}>
          <div>
            <div style={{fontSize:16,fontWeight:700,color:'var(--ink-900)'}}>
              CA par chantier · {listeDossiers.length} dossiers
            </div>
            <div className="eyebrow" style={{marginTop:4}}>
              {period === 'chantier' ? 'Détail par chantier' : period === 'mois' ? 'Agrégation par mois de paiement' : 'Agrégation annuelle'}
            </div>
          </div>
        </div>
        <div className="table-scroll">
        <table className="fin-sticky-col" style={{width:'100%',borderCollapse:'collapse'}}>
          <thead style={{position:'sticky',top:0,zIndex:1}}>
            <tr style={{borderBottom:'1px solid var(--ink-200)'}}>
              <Th>Dossier</Th>
              <Th>Référente</Th>
              <Th>Statut</Th>
              <Th right>Prévu net</Th>
              <Th right>Encaissé net</Th>
              <Th right>Reste</Th>
              <Th right>Avancement</Th>
              <Th right></Th>
            </tr>
          </thead>
          <tbody>
            {dossiersTries.map(d => {
              const c       = calculer(d)
              const r       = calculerReel(d)
              const netPrevi = round2(c.gainsAdminPreviTotal + c.gainsAgentePreviTotal)
              const netReel  = round2(r.gainAdminReel + r.gainsAgenteReels)
              const avancement = netPrevi > 0 ? Math.min(100, Math.round(netReel / netPrevi * 100)) : 0
              const isOpen   = dossierOuvert === d.id
              const cs       = calcStatut(d)
              return (
                <React.Fragment key={d.id}>
                  <tr onClick={() => setDossierOuvert(isOpen ? null : d.id)}
                    style={{cursor:'pointer',borderTop:'1px solid var(--ink-100)',background:isOpen?'var(--brand-50)':'transparent'}}
                    className="row-hover">
                    <Td>
                      <div style={{display:'flex',flexDirection:'column',gap:2}}>
                        <span style={{fontSize:11.5,color:'var(--ink-900)',fontWeight:700,fontVariantNumeric:'tabular-nums'}}>{d.reference}</span>
                        <span style={{fontSize:12,color:'var(--ink-600)'}}>{d.client?.prenom} {d.client?.nom}</span>
                        <span style={{fontSize:11,padding:'1px 6px',borderRadius:99,background:'var(--ink-100)',color:'var(--ink-500)',fontWeight:600,alignSelf:'flex-start'}}>{d.typologie}</span>
                      </div>
                    </Td>
                    <Td>
                      <div style={{display:'inline-flex',alignItems:'center',gap:6}}>
                        <Avatar name={nomReferente(d)} size={22}/>
                        <span style={{fontSize:12,color:'var(--ink-700)'}}>{d.referente?.prenom || nomReferente(d)}</span>
                      </div>
                    </Td>
                    <Td>
                      <span style={{fontSize:11,padding:'2px 8px',borderRadius:99,fontWeight:600,
                        background:cs==='annule'?'rgba(220,38,38,0.1)':cs==='termine'?'rgba(22,163,74,0.1)':'rgba(79,70,229,0.1)',
                        color:cs==='annule'?'#b91c1c':cs==='termine'?'#15803d':'var(--brand-700)'}}>
                        {cs === 'annule' ? 'Annulé' : cs === 'termine' ? 'Terminé' : 'En cours'}
                      </span>
                    </Td>
                    <Td right mono>{fmt(netPrevi)}</Td>
                    <Td right mono bold accent={netReel > 0}>{fmt(netReel)}</Td>
                    <Td right mono dim>{fmt(round2(netPrevi - netReel))}</Td>
                    <Td right>
                      <div style={{display:'flex',alignItems:'center',gap:8}}>
                        <div style={{width:60,height:4,borderRadius:2,background:'var(--ink-100)',overflow:'hidden'}}>
                          <div style={{height:'100%',borderRadius:2,background:'var(--brand-500)',width:`${avancement}%`}}/>
                        </div>
                        <span style={{fontSize:11,color:'var(--ink-500)',minWidth:28}}>{avancement}%</span>
                      </div>
                    </Td>
                    <Td right><span style={{color:'var(--ink-300)',fontSize:11}}>{isOpen ? '▲' : '▼'}</span></Td>
                  </tr>
                  {isOpen && !isMobile && (
                    <tr><td colSpan={8} style={{padding:0,borderTop:'1px solid var(--ink-100)'}}>
                      {renderDossierDetail(d, true)}
                    </td></tr>
                  )}
                </React.Fragment>
              )
            })}
            {listeDossiers.length === 0 && (
              <tr><td colSpan={8} style={{textAlign:'center',color:'var(--ink-500)',fontSize:13,padding:'32px 0'}}>Aucun chantier</td></tr>
            )}
          </tbody>
          {listeDossiers.length > 0 && (
            <tfoot style={{background:'var(--surface-2)',borderTop:'2px solid var(--ink-200)'}}>
              <tr>
                <td colSpan={3} style={{padding:'12px 16px',fontSize:12,fontWeight:700,color:'var(--ink-600)'}}>Total ({listeDossiers.length})</td>
                <td style={{padding:'12px 16px',textAlign:'right',fontSize:13,fontWeight:700,fontVariantNumeric:'tabular-nums',color:'var(--ink-700)'}}>{fmt(totals.prevu)}</td>
                <td style={{padding:'12px 16px',textAlign:'right',fontSize:13,fontWeight:700,fontVariantNumeric:'tabular-nums',color:'var(--ink-900)'}}>{fmt(totals.encaisse)}</td>
                <td style={{padding:'12px 16px',textAlign:'right',fontSize:13,fontWeight:700,fontVariantNumeric:'tabular-nums',color:'var(--ink-500)'}}>{fmt(totals.reste)}</td>
                <td colSpan={2}/>
              </tr>
            </tfoot>
          )}
        </table>
        </div>
        {/* Sur mobile, on rend le détail du dossier ouvert HORS du tableau
            scrollable, en pleine largeur viewport, pour que la "Répartition"
            soit entièrement lisible sans scroll horizontal interne. */}
        {isMobile && (() => {
          const d = listeDossiers.find(d => d.id === dossierOuvert)
          if (!d) return null
          return (
            <div style={{borderTop:'1px solid var(--ink-200)'}}>
              {renderDossierDetail(d, true)}
            </div>
          )
        })()}
      </div>
    )
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // TABLEAUX PAR PÉRIODE
  // ─────────────────────────────────────────────────────────────────────────────

  const renderTableauPeriode = (listeDossiers, rows, colLabel, colonnes, getMontant, getDossierMontant) => (
    <div className="card" style={{overflow:'hidden'}}>
      <div className="table-scroll">
      <table style={{width:'100%',fontSize:13}}>
        <thead style={{background:'var(--surface-2)',borderBottom:'1px solid var(--ink-200)'}}>
          <tr>
            <th style={{textAlign:'left',padding:'12px 16px',fontSize:11,fontWeight:700,color:'var(--ink-500)',textTransform:'uppercase',whiteSpace:'nowrap'}}>{colLabel}</th>
            {colonnes.map(c => <th key={c.key} style={{textAlign:'right',padding:'12px 16px',fontSize:11,fontWeight:700,color:'var(--ink-500)',textTransform:'uppercase',whiteSpace:'nowrap'}}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map(([key, agg]) => {
            const label = (() => {
              if (!key.includes('-')) return key
              const [a, m] = key.split('-')
              return `${MOIS[parseInt(m)]} ${a}`
            })()
            const dossierspériode = listeDossiers.filter(d => agg.dossierIds?.includes(d.id))
            const isOpen = periodeOuverte === key
            return (
              <React.Fragment key={key}>
                {/* Ligne période — cliquable */}
                <tr style={{background:'var(--surface-2)',borderTop:'2px solid var(--ink-200)',cursor:'pointer'}}
                  onClick={() => setPeriodeOuverte(isOpen ? null : key)}>
                  <td style={{padding:'8px 12px',fontWeight:700,color:'var(--ink-800)'}}>
                    <span style={{display:'inline-block',width:14,color:'var(--ink-500)'}}>{isOpen ? '▾' : '▸'}</span>{label}
                  </td>
                  {colonnes.map(col => {
                    const val = getMontant(agg, col.key)
                    if (col.type === 'count') return <td key={col.key} style={{padding:'8px 12px',textAlign:'right',fontSize:13,fontWeight:700,color:'var(--ink-600)'}}>{val}</td>
                    if (col.type === 'neg') return <td key={col.key} style={{padding:'8px 12px',textAlign:'right',color:'#f87171',fontSize:13,fontWeight:700}}>{val > 0 ? `— ${fmt(val)}` : '—'}</td>
                    if (col.type === 'total') return <td key={col.key} style={{padding:'8px 12px',textAlign:'right',fontSize:13,fontWeight:700,color:(val || 0) >= 0 ? '#15803d' : '#dc2626'}}>{fmt(val)}</td>
                    return <td key={col.key} style={{padding:'8px 12px',textAlign:'right',fontSize:13,fontWeight:700,color:'var(--ink-700)'}}>{fmt(val)}</td>
                  })}
                </tr>
                {/* Lignes chantiers (dépliable) : référence + client + Total HT */}
                {isOpen && dossierspériode.map(d => {
                  const nomClient = formatNomClient(d.client)
                  return (
                    <tr key={d.id} className="row-hover" style={{borderTop:'1px solid var(--ink-100)'}}>
                      <td style={{padding:'6px 12px',color:'var(--ink-500)'}}>
                        <span style={{color:'var(--ink-300)',marginRight:8}}>└</span>
                        <span style={{fontWeight:500,color:'var(--ink-900)',fontSize:11}}>{d.reference}</span>
                        <span style={{color:'var(--ink-500)',fontSize:11,marginLeft:8}}>— {nomClient}</span>
                      </td>
                      {colonnes.map(col => {
                        if (col.type !== 'total') return <td key={col.key} />
                        return <td key={col.key} style={{padding:'6px 12px',textAlign:'right',fontSize:11,fontWeight:500,color:'var(--ink-600)'}}>{fmt(getDossierMontant(d, col.key, key))}</td>
                      })}
                    </tr>
                  )
                })}
              </React.Fragment>
            )
          })}
          {rows.length === 0 && <tr><td colSpan={colonnes.length + 1} style={{padding:'32px 12px',textAlign:'center',color:'var(--ink-500)'}}>Aucune donnée</td></tr>}
        </tbody>
        <tfoot style={{background:'var(--surface-2)',borderTop:'2px solid var(--ink-300)',fontWeight:700}}>
          <tr>
            <td style={{padding:'8px 12px'}}>Total</td>
            {colonnes.map(col => {
              const total = rows.reduce((s, [, agg]) => s + (getMontant(agg, col.key) || 0), 0)
              if (col.type === 'count') return <td key={col.key} style={{padding:'8px 12px',textAlign:'right',fontSize:13,fontWeight:700}}>{total}</td>
              if (col.type === 'neg') return <td key={col.key} style={{padding:'8px 12px',textAlign:'right',color:'#f87171',fontSize:13,fontWeight:700}}>— {fmt(total)}</td>
              if (col.type === 'total') return <td key={col.key} style={{padding:'8px 12px',textAlign:'right',fontSize:13,fontWeight:700,color:total >= 0 ? '#15803d' : '#dc2626'}}>{fmt(total)}</td>
              return <td key={col.key} style={{padding:'8px 12px',textAlign:'right',fontSize:13}}>{fmt(total)}</td>
            })}
          </tr>
        </tfoot>
      </table>
      </div>
    </div>
  )

  // ── TOUS LES CHANTIERS par période (admin) ─────────────────────────────────

  const renderTousPeriode = (listeDossiers, rows, colLabel, isPrevi = false) => {
    // CORRECTION 4 — Réel + vue Année : drill-down année → mois → chantiers (dédié, n'affecte pas le Prévi ni les vues mois).
    if (!isPrevi && colLabel === 'Année') {
      const totHT = (agg) => round2((agg.fraisNet||0) + (agg.comReelNet||0) + (agg.honReel||0))
      const cols = [
        { label: 'Frais consultation', key: 'fraisNet' },
        { label: 'Commissions',        key: 'comReelNet' },
        { label: 'Honoraires',         key: 'honReel' },
        { label: 'Total HT',           key: '__total', total: true },
      ]
      const cell = (agg, c) => c.total ? totHT(agg) : (agg[c.key] || 0)
      const thR = { textAlign:'right', padding:'12px 16px', fontSize:11, fontWeight:700, color:'var(--ink-500)', textTransform:'uppercase', whiteSpace:'nowrap' }
      return (
        <div className="card" style={{overflow:'hidden'}}>
          <div className="table-scroll">
          <table style={{width:'100%',fontSize:13}}>
            <thead style={{background:'var(--surface-2)',borderBottom:'1px solid var(--ink-200)'}}>
              <tr>
                <th style={{textAlign:'left',padding:'12px 16px',fontSize:11,fontWeight:700,color:'var(--ink-500)',textTransform:'uppercase'}}>Année</th>
                {cols.map(c => <th key={c.key} style={thR}>{c.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map(([y, aggY]) => {
                const isYOpen = periodeOuverte === `ry_${y}`
                const moisY = rowsReelScoped.filter(([k]) => k.startsWith(`${y}-`))
                return (
                  <React.Fragment key={y}>
                    <tr style={{background:'var(--surface-2)',borderTop:'2px solid var(--ink-200)',cursor:'pointer'}}
                      onClick={() => setPeriodeOuverte(isYOpen ? null : `ry_${y}`)}>
                      <td style={{padding:'8px 12px',fontWeight:700,color:'var(--ink-800)'}}>
                        <span style={{display:'inline-block',width:14,color:'var(--ink-500)'}}>{isYOpen ? '▾' : '▸'}</span>{y}
                      </td>
                      {cols.map(c => <td key={c.key} style={{padding:'8px 12px',textAlign:'right',fontSize:13,fontWeight:700,color:c.total ? '#15803d' : 'var(--ink-700)'}}>{fmt(cell(aggY, c))}</td>)}
                    </tr>
                    {isYOpen && moisY.map(([cle, aggM]) => {
                      const isMOpen = moisOuvert === `rm_${cle}`
                      const [a, m] = cle.split('-')
                      const moisLabel = `${MOIS[parseInt(m)]} ${a}`
                      const chantiers = (aggM.dossierIds || []).map(id => listeDossiers.find(d => d.id === id)).filter(Boolean)
                      return (
                        <React.Fragment key={cle}>
                          <tr style={{borderTop:'1px solid var(--ink-100)',cursor:'pointer'}} className="row-hover"
                            onClick={() => setMoisOuvert(isMOpen ? null : `rm_${cle}`)}>
                            <td style={{padding:'6px 12px 6px 28px',fontWeight:600,color:'var(--ink-700)',fontSize:12}}>
                              <span style={{display:'inline-block',width:12,color:'var(--ink-500)'}}>{isMOpen ? '▾' : '▸'}</span>{moisLabel}
                            </td>
                            {cols.map(c => <td key={c.key} style={{padding:'6px 12px',textAlign:'right',fontSize:12,fontWeight:600,color:c.total ? '#15803d' : 'var(--ink-600)'}}>{fmt(cell(aggM, c))}</td>)}
                          </tr>
                          {isMOpen && chantiers.map(d => {
                            const aggD = agrégerParPaiement([d], false).find(([k]) => k === cle)?.[1] || {}
                            return (
                              <tr key={d.id} style={{borderTop:'1px solid var(--ink-100)'}}>
                                <td style={{padding:'5px 12px 5px 44px',color:'var(--ink-500)',fontSize:11}}>
                                  <span style={{color:'var(--ink-300)',marginRight:6}}>└</span>
                                  <span style={{fontWeight:500,color:'var(--ink-900)'}}>{d.reference}</span>
                                  <span style={{marginLeft:8}}>— {formatNomClient(d.client)}</span>
                                </td>
                                {cols.map(c => c.total
                                  ? <td key={c.key} style={{padding:'5px 12px',textAlign:'right',fontSize:11,fontWeight:500,color:'var(--ink-600)'}}>{fmt(totHT(aggD))}</td>
                                  : <td key={c.key} />)}
                              </tr>
                            )
                          })}
                        </React.Fragment>
                      )
                    })}
                  </React.Fragment>
                )
              })}
              {rows.length === 0 && <tr><td colSpan={cols.length + 1} style={{padding:'32px 12px',textAlign:'center',color:'var(--ink-500)'}}>Aucune donnée</td></tr>}
            </tbody>
          </table>
          </div>
        </div>
      )
    }
    const colonnes = [
      { label: 'Frais consultation', key: 'fraisNet',   type: 'normal' },
      { label: 'Commissions',        key: 'comReelNet', type: 'normal' },
      { label: 'Honoraires',         key: 'honReel',    type: 'normal' },
      { label: 'Total HT',           key: '__total',    type: 'total'  },
      { label: 'Nb chantiers',       key: '__nb',       type: 'count'  },
    ]
    const totalHT = (agg) => round2((agg.fraisNet||0) + (agg.comReelNet||0) + (agg.honReel||0))
    const getMontant = (agg, key) => key === '__total' ? totalHT(agg) : key === '__nb' ? (agg.dossierIds?.length || 0) : (agg[key] || 0)
    const getDossierMontant = (d, key, periodKey) => {
      const agg = (isPrevi ? agrégerPrevi([d], !periodKey.includes('-')) : agrégerParPaiement([d], !periodKey.includes('-')))
        .find(([k]) => k === periodKey)?.[1]
      if (!agg) return 0
      return key === '__total' ? totalHT(agg) : (agg[key] || 0)
    }
    return renderTableauPeriode(listeDossiers, rows, colLabel, colonnes, getMontant, getDossierMontant)
  }

  
  // ── SUIVI FINANCIER (Agence et CTP) ──────────────────────────────────────

  // 4c-4 — le Suivi consomme le périmètre unique (agence + pill) : chaque usage de
  // dossiers/redevances est remplacé explicitement par scopedDossiers/redevancesScoped.
  // Les royalties inline (fonction pure de comReelNet, issu des agrégats) suivent.
  const renderSuiviFinancier = (mode) => {
    const isCTP = mode === 'ctp'
    const rowsReel = rowsReelScoped
    // Objectif de comparaison (AFFICHAGE) — admin : objectif d'agence (consolidé ou
    // vue agence) INCHANGÉ ; agente : son objectif PERSONNEL, sinon celui de SON
    // agence (profiles.agence_id), sinon non défini (on n'affiche jamais 0 comme cible).
    const objAgentePerso     = getObjectif('agente', profile?.id)
    const objAgenceDeLAgente = objectifs.find(o => o.cible === 'agence' && o.agence_id === profile?.agence_id)?.montant || 0
    const objectifAnnuelCible = isAdmin ? getObjectif('agence') : (objAgentePerso || objAgenceDeLAgente || 0)
    const objectifMensuel = round2(objectifAnnuelCible / 12)

    // CA généré : l'apporteur remboursé est déduit pour son COÛT TOTAL dans les 3
    // modes (agent inclus) — c'est un flux sortant, pas une part perso.
    const apporteurReelVal = (r) => round2(r?.apporteurCoutTotalNet || 0)

    // Prévisionnel agrégé par mois (clé signature/création) — source unique.
    const mapPreviMois = {}
    scopedDossiers.forEach(d => {
      const key = getKeyFromDate(d.date_signature_contrat || d.created_at, false)
      if (!key) return
      if (!mapPreviMois[key]) mapPreviMois[key] = { frais:0, com:0, comApport:0, hon:0, prest:0, partAgentes:0, apporteurTotal:0, prestChargeSociete:0 }
      const c = calculer(d); const M = mapPreviMois[key]
      M.frais = round2(M.frais + c.fraisNetPrevi); M.com = round2(M.com + c.netComTous); M.comApport = round2(M.comApport + c.comApporteursPrevi)
      M.hon = round2(M.hon + c.honPreviNet); M.partAgentes = round2(M.partAgentes + c.gainsAgentePreviTotal)
      M.apporteurTotal = round2(M.apporteurTotal + c.apporteurTotalHT)
      M.prest = round2(M.prest + c.prestMargePrevi); M.prestChargeSociete = round2(M.prestChargeSociete + c.prestChargeSocietePrevi)
    })
    // Compte de résultat (prévi + réel) d'un mois, selon le mode.
    // CA = produits (nets, royalty embarquée 1×) − apporteur TOTAL [− parts agents en société].
    // Redevance EXCLUE (→ Facturation). Royalty jamais re-déduite (déjà dans les nets).
    const comptePourCle = (cle) => {
      const p = mapPreviMois[cle] || {}
      const r = rowsReel.find(([k]) => k === cle)?.[1] || {}
      const previProduits = round2((p.frais||0) + (p.com||0) + (p.hon||0) + (p.comApport||0) + (p.prest||0))
      const reelProduits  = round2((r.fraisNet||0) + (r.comReelNet||0) + (r.honReel||0) + (r.comApporteursReel||0) + (r.prestMargeNet||0))
      const previApporteur = round2(p.apporteurTotal||0)
      const reelApporteur  = apporteurReelVal(r)
      // Prestation offerte par la société : charge CTP, dans les deux modes (comme l'apporteur).
      const previChargesBase = round2(previApporteur + (p.prestChargeSociete||0))
      const reelChargesBase  = round2(reelApporteur + (r.prestChargeSociete||0))
      const previCharges = isCTP ? round2((p.partAgentes||0) + previChargesBase) : previChargesBase
      const reelCharges  = isCTP ? round2((r.gainsAgenteReels||0) + reelChargesBase) : reelChargesBase
      return { p, r, previProduits, reelProduits, previApporteur, reelApporteur, previCharges, reelCharges, previNet: round2(previProduits - previCharges), reelNet: round2(reelProduits - reelCharges) }
    }
    const ecart = (pv, rv) => { const e = round2(rv - pv); return <span style={{fontSize:11,fontWeight:500,color:e >= 0 ? '#16a34a' : '#ef4444'}}>{e >= 0 ? '+' : ''}{fmt(e)}</span> }

    // Détail compte de résultat (RÉEL uniquement) d'un mois — vue groupée par encaissement.
    const crPourCle = (cle) => {
      const x = comptePourCle(cle)
      // Produits en BRUT (pré-royalty), puis royalty déduite 1× → Total produits (net).
      const lignesProduits = [
        { label: 'Frais de consultation',  r: x.r.fraisBrut||0 },
        { label: 'Commissions illiCO',     r: x.r.comBrut||0 },
        { label: 'Commissions apporteurs', r: x.r.comApporteursBrut||0 },
        { label: 'Honoraires',             r: x.r.honBrut||0 },
        { label: 'Prestations partenaires (marge)', r: x.r.prestMargeNet||0 },   // sans royalties : brut = net
      ].filter(l => l.r !== 0)
      // Reversements : apporteur (TOTAL) dans tous les modes ; + parts agents en société ;
      // + prestations offertes par la société (ligne affichée seulement si non nulle).
      const ligneOffertes = (x.r.prestChargeSociete||0) !== 0 ? [{ label: 'Prestations offertes', r: x.r.prestChargeSociete }] : []
      const lignesReversements = isCTP
        ? [
            { label: 'Parts agents',         r: x.r.gainsAgenteReels||0 },
            { label: 'Apporteurs remboursés', r: x.reelApporteur },
            ...ligneOffertes,
          ]
        : [{ label: 'Apporteurs remboursés', r: x.reelApporteur }, ...ligneOffertes]
      const tdL = { padding:'6px 8px', color:'var(--ink-500)' }
      const tdR = { padding:'6px 8px', textAlign:'right' }
      return (
        <table style={{width:'100%',fontSize:11}}>
          <thead><tr style={{borderBottom:'1px solid var(--ink-100)'}}>
            <th style={{textAlign:'left',padding:'4px 8px',color:'var(--ink-500)',textTransform:'uppercase',width:'70%'}}>Ligne</th>
            <th style={{textAlign:'right',padding:'4px 8px',color:'var(--ink-500)',textTransform:'uppercase'}}>Réel</th>
          </tr></thead>
          <tbody>
            <tr style={{background:'var(--surface-2)'}}><td colSpan={2} style={{padding:'4px 8px',fontSize:11,fontWeight:500,color:'var(--ink-500)',textTransform:'uppercase'}}>Produits (brut)</td></tr>
            {lignesProduits.map(l => (<tr key={l.label}><td style={tdL}>{l.label}</td><td style={{...tdR,color:'#15803d',fontWeight:500}}>{fmt(l.r)}</td></tr>))}
            <tr><td style={tdL}>Royalties illiCO</td><td style={{...tdR,color:'#ef4444',fontWeight:500}}>{`-${fmt(x.r.royaltyBucket||0)}`}</td></tr>
            <tr style={{background:'var(--surface-2)',borderTop:'1px solid var(--ink-200)'}}><td style={{...tdL,fontWeight:500,color:'var(--ink-700)'}}>Total produits (net)</td><td style={{...tdR,fontWeight:500,color:'#15803d'}}>{fmt(x.reelProduits)}</td></tr>
            <tr style={{background:'var(--surface-2)'}}><td colSpan={2} style={{padding:'4px 8px',fontSize:11,fontWeight:500,color:'var(--ink-500)',textTransform:'uppercase'}}>Reversements</td></tr>
            {lignesReversements.map(l => {
              const isParts = l.label === 'Parts agents'   // ce que le mode Société retire → mis en évidence
              return (<tr key={l.label} style={isParts ? {background:'rgba(245,158,11,0.12)'} : undefined}>
                <td style={{...tdL, ...(isParts ? {fontWeight:600,color:'var(--ink-700)'} : {})}}>{l.label}</td>
                <td style={{...tdR,color:'#ef4444',fontWeight:isParts ? 700 : 500}}>{fmt(l.r)}</td>
              </tr>)
            })}
            <tr style={{background:'var(--surface-2)',borderTop:'1px solid var(--ink-200)'}}><td style={{...tdL,fontWeight:500,color:'var(--ink-700)'}}>Total reversements</td><td style={{...tdR,fontWeight:500,color:'#ef4444'}}>{fmt(x.reelCharges)}</td></tr>
            <tr style={{background:'var(--brand-50)',borderTop:'2px solid #dbeafe'}}><td style={{padding:'8px',fontWeight:700,color:'var(--ink-900)'}}>{isCTP ? 'Résultat net Société' : 'CA généré'}</td><td style={{padding:'8px',textAlign:'right',fontWeight:700,color:x.reelNet >= 0 ? 'var(--brand-800)' : '#dc2626'}}>{fmt(x.reelNet)}</td></tr>
            {/* Vue agente UNIQUEMENT (ses dossiers), hors de tout total : payée par elle en direct. */}
            {!isAdmin && (x.r.prestChargeAgente||0) > 0 && (
              <tr><td style={tdL}>Prestation offerte (payée par vous)</td><td style={{...tdR,color:'#c2410c',fontWeight:500}}>{`-${fmt(x.r.prestChargeAgente)}`}</td></tr>
            )}
          </tbody>
        </table>
      )
    }

    // Chantiers encaissés un mois donné (HT net du mois par dossier).
    const dossiersDuMois = (cle) => {
      const ids = (rowsReel.find(([k]) => k === cle)?.[1]?.dossierIds) || []
      return ids.map(id => {
        const d = scopedDossiers.find(x => x.id === id)
        if (!d) return null
        const aggD = agrégerParPaiement([d], false).find(([k]) => k === cle)?.[1] || {}
        const htNet = round2((aggD.fraisNet||0) + (aggD.comReelNet||0) + (aggD.honReel||0) + (aggD.comApporteursReel||0) + (aggD.prestMargeNet||0))
        return { d, htNet }
      }).filter(Boolean)
    }

    // Détail mois déplié : chantiers (gauche) + répartition (droite).
    const renderMoisDetail = (cle) => {
      const liste = dossiersDuMois(cle)
      return (
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:16,marginTop:12,paddingTop:12,borderTop:'1px solid var(--ink-100)'}}>
          <div>
            <div className="eyebrow" style={{marginBottom:8}}>Chantiers du mois</div>
            {liste.length === 0
              ? <div style={{fontSize:12,color:'var(--ink-500)'}}>Aucun chantier encaissé ce mois</div>
              : liste.map(({ d, htNet }) => (
                  <div key={d.id} style={{display:'flex',justifyContent:'space-between',gap:8,padding:'4px 0',fontSize:12,borderBottom:'1px solid var(--ink-100)'}}>
                    <span><span style={{fontWeight:600,color:'var(--ink-900)'}}>{d.reference}</span> <span style={{color:'var(--ink-500)'}}>— {formatNomClient(d.client)}</span></span>
                    <span style={{color:'var(--ink-700)',fontVariantNumeric:'tabular-nums'}}>{fmt(htNet)}</span>
                  </div>
                ))}
          </div>
          <div>
            <div className="eyebrow" style={{marginBottom:8}}>Répartition</div>
            {crPourCle(cle)}
          </div>
        </div>
      )
    }

    // Ligne mois (réutilisée vue Mois + vue Année dépliée).
    const renderMoisRow = (cle, bg) => {
      const x = comptePourCle(cle)
      const [a, m] = cle.split('-')
      const label = `${MOIS_LABELS[parseInt(m)-1]}. ${a}`
      const ecartObj = round2(x.reelNet - objectifMensuel)
      const isOpen = moisOuvert === `${mode}_${cle}`
      return (
        <React.Fragment key={cle}>
          <tr style={{cursor:'pointer',background:bg}}
            onMouseEnter={e => { e.currentTarget.style.background = 'var(--brand-50)' }}
            onMouseLeave={e => { e.currentTarget.style.background = bg }}
            onClick={() => setMoisOuvert(isOpen ? null : `${mode}_${cle}`)}>
            <td style={{padding:'10px 16px',fontWeight:500,color:'var(--ink-700)',display:'flex',alignItems:'center',gap:8}}><span>{label}</span><span style={{color:'var(--ink-300)',fontSize:11}}>{isOpen ? '▲' : '▼'}</span></td>
            <td style={{padding:'10px 12px',textAlign:'right',fontWeight:500,color:x.reelNet >= 0 ? '#15803d' : '#dc2626'}}>{fmt(x.reelNet)}</td>
            <td style={{padding:'10px 12px',textAlign:'right',color:'var(--ink-500)'}}>{objectifMensuel > 0 ? fmt(objectifMensuel) : '—'}</td>
            <td style={{padding:'10px 16px',textAlign:'right',fontWeight:500,color:objectifMensuel > 0 ? (ecartObj >= 0 ? '#16a34a' : '#ef4444') : 'var(--ink-400)'}}>{objectifMensuel > 0 ? `${ecartObj >= 0 ? '+' : ''}${fmt(ecartObj)}` : '—'}</td>
          </tr>
          {isOpen && (<tr style={{background:bg}}><td colSpan={4} style={{padding:'0 16px 12px'}}>{renderMoisDetail(cle)}</td></tr>)}
        </React.Fragment>
      )
    }
    const moisTableHead = (
      <thead style={{background:'var(--surface-2)',borderBottom:'1px solid var(--ink-200)'}}>
        <tr>
          <th style={{textAlign:'left',padding:'12px 16px',fontSize:11,fontWeight:700,color:'var(--ink-500)',textTransform:'uppercase'}}>Mois</th>
          <th style={{textAlign:'right',padding:'12px 12px',fontSize:11,fontWeight:700,color:'var(--ink-500)',textTransform:'uppercase'}}>Réel net</th>
          <th style={{textAlign:'right',padding:'12px 12px',fontSize:11,fontWeight:700,color:'var(--ink-500)',textTransform:'uppercase'}}>Objectif mois</th>
          <th style={{textAlign:'right',padding:'12px 16px',fontSize:11,fontWeight:700,color:'var(--ink-500)',textTransform:'uppercase'}}>vs Objectif</th>
        </tr>
      </thead>
    )

    const cles = Array.from(new Set([...rowsReel.map(([k]) => k), ...redevancesScoped.filter(r => r.statut === 'regle').map(r => `${r.annee}-${String(r.mois).padStart(2, '0')}`)])).sort((a, b) => b.localeCompare(a))
    const clesAsc = [...cles].reverse()   // graphe : plus ancien à gauche -> plus récent à droite (le tableau reste en DESC)
    const chartLabels = clesAsc.map(cle => { const [a, m] = cle.split('-'); return `${MOIS_LABELS[parseInt(m)-1]}. ${a}` })
    const chartProduits = clesAsc.map(cle => comptePourCle(cle).reelProduits)
    const chartCharges = clesAsc.map(cle => -comptePourCle(cle).reelCharges)
    const chartNet = clesAsc.map(cle => comptePourCle(cle).reelNet)
    const sfSousOnglet = sfSousOngletCTP; const setSfSousOnglet = setSfSousOngletCTP

    // Vue Année : tableau plat (Année | Prévi | Réel | Écart) → déplier en mois.
    const renderAnnuel = () => {
      const annees = []; for (let a = new Date().getFullYear(); a >= anneeMin; a--) annees.push(a)
      // Graphe annuel (ASC : année la plus ancienne à gauche). Produits / Reversements / Net par année.
      const anneesAsc = [...annees].reverse()
      const sumAnnee = (y, champ) => round2(cles.filter(c => c.startsWith(String(y))).reduce((s, c) => s + comptePourCle(c)[champ], 0))
      const chartLabelsAnnee = anneesAsc.map(String)
      const chartProduitsAnnee = anneesAsc.map(y => sumAnnee(y, 'reelProduits'))
      const chartChargesAnnee = anneesAsc.map(y => -sumAnnee(y, 'reelCharges'))
      const chartNetAnnee = anneesAsc.map(y => sumAnnee(y, 'reelNet'))
      return (
        <div style={{display:'flex',flexDirection:'column',gap:16}}>
          {/* Objectif retiré ici : porté par la carte KPI « Objectif CA généré agence » en haut de page. */}
          <div className="card" style={{overflow:'hidden'}}>
          <div className="table-scroll">
          <table style={{width:'100%',fontSize:13}}>
            <thead style={{background:'var(--surface-2)',borderBottom:'1px solid var(--ink-200)'}}>
              <tr>
                <th style={{textAlign:'left',padding:'12px 16px',fontSize:11,fontWeight:700,color:'var(--ink-500)',textTransform:'uppercase'}}>Année</th>
                <th style={{textAlign:'right',padding:'12px 12px',fontSize:11,fontWeight:700,color:'var(--ink-500)',textTransform:'uppercase'}}>Prévisionnel</th>
                <th style={{textAlign:'right',padding:'12px 12px',fontSize:11,fontWeight:700,color:'var(--ink-500)',textTransform:'uppercase'}}>Réel net</th>
                <th style={{textAlign:'right',padding:'12px 16px',fontSize:11,fontWeight:700,color:'var(--ink-500)',textTransform:'uppercase'}}>Écart</th>
              </tr>
            </thead>
            <tbody>
              {annees.map((y, i) => {
                const cs = cles.filter(c => c.startsWith(String(y)))
                const previ = round2(cs.reduce((sum, c) => sum + comptePourCle(c).previNet, 0))
                const reel  = round2(cs.reduce((sum, c) => sum + comptePourCle(c).reelNet, 0))
                const isOpen = anneeOuverte === `${mode}_${y}`
                const bg = i % 2 === 0 ? 'transparent' : 'var(--surface-2)'
                return (
                  <React.Fragment key={y}>
                    <tr style={{cursor:'pointer',background:bg}}
                      onMouseEnter={e => { e.currentTarget.style.background = 'var(--brand-50)' }}
                      onMouseLeave={e => { e.currentTarget.style.background = bg }}
                      onClick={() => setAnneeOuverte(isOpen ? null : `${mode}_${y}`)}>
                      <td style={{padding:'10px 16px',fontWeight:600,color:'var(--ink-800)',display:'flex',alignItems:'center',gap:8}}><span>{y}</span><span style={{color:'var(--ink-300)',fontSize:11}}>{isOpen ? '▲' : '▼'}</span></td>
                      <td style={{padding:'10px 12px',textAlign:'right',color:'var(--ink-600)'}}>{fmt(previ)}</td>
                      <td style={{padding:'10px 12px',textAlign:'right',fontWeight:600,color:reel >= 0 ? '#15803d' : '#dc2626'}}>{fmt(reel)}</td>
                      <td style={{padding:'10px 16px',textAlign:'right'}}>{ecart(previ, reel)}</td>
                    </tr>
                    {isOpen && (
                      <tr style={{background:bg}}><td colSpan={4} style={{padding:'0 12px 12px'}}>
                        {cs.length === 0
                          ? <div style={{fontSize:12,color:'var(--ink-500)',padding:'8px 4px'}}>Aucune activité cette année</div>
                          : <table style={{width:'100%',fontSize:11}}><tbody>{cs.map((c, j) => renderMoisRow(c, j % 2 === 0 ? 'transparent' : 'var(--surface-2)'))}</tbody></table>}
                      </td></tr>
                    )}
                  </React.Fragment>
                )
              })}
            </tbody>
          </table>
          </div>
          </div>
          <SuiviCTPChart labels={chartLabelsAnnee} produitsData={chartProduitsAnnee} chargesData={chartChargesAnnee} netData={chartNetAnnee} chartId={`chart_${mode}_annee`} />
        </div>
      )
    }

    const moisCourantCle = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`
    const totalReelMois = round2(cles.reduce((sum, c) => sum + comptePourCle(c).reelNet, 0))
    return (
      <div style={{display:'flex',flexDirection:'column',gap:16}}>
        <PillToggle
          options={[{key:'mois',label:'Par mois'},{key:'annee',label:'Par année'}]}
          active={sfSousOnglet}
          onChange={setSfSousOnglet}
        />
        {sfSousOnglet === 'mois' && (
          <div style={{display:'flex',flexDirection:'column',gap:20}}>
            {/* Barre objectif retirée : portée par la carte KPI en haut de page. */}
            <div className="card" style={{overflow:'hidden'}}>
              <div className="table-scroll">
              <table style={{width:'100%',fontSize:11}}>
                {moisTableHead}
                <tbody>
                  {cles.map((cle, i) => renderMoisRow(cle, i % 2 === 0 ? 'transparent' : 'var(--surface-2)'))}
                  <tr style={{background:'var(--surface-2)',borderTop:'2px solid var(--ink-300)',fontWeight:700,fontSize:11}}>
                    <td style={{padding:'10px 16px',color:'var(--ink-700)'}}>Total</td>
                    <td style={{padding:'10px 12px',textAlign:'right',color:totalReelMois >= 0 ? '#15803d' : '#dc2626'}}>{fmt(totalReelMois)}</td>
                    <td style={{padding:'10px 12px',textAlign:'right',color:'var(--ink-500)'}}>{objectifMensuel > 0 ? fmt(objectifMensuel * cles.length) : '—'}</td>
                    <td style={{padding:'10px 16px',textAlign:'right',color:'var(--ink-500)'}}>—</td>
                  </tr>
                </tbody>
              </table>
              </div>
            </div>
            <SuiviCTPChart labels={chartLabels} produitsData={chartProduits} chargesData={chartCharges} netData={chartNet} chartId={`chart_${mode}_mois`} />
          </div>
        )}
        {sfSousOnglet === 'annee' && renderAnnuel()}
      </div>
    )
  }





  // ─────────────────────────────────────────────────────────────────────────────
  // RENDU PRINCIPAL
  // ─────────────────────────────────────────────────────────────────────────────

  const periodOptions = [
    { key: 'chantier', label: 'Par chantier' },
    { key: 'mois',     label: 'Par mois'     },
    { key: 'annee',    label: 'Par année'    },
  ]

  if (loading) return <div className="page-loading" />

  // Panne de chargement : afficher l'erreur plutôt que des montants à 0 € trompeurs.
  // Ne se déclenche que sans données chargées ; les erreurs d'action (redevance/upload,
  // données déjà présentes) restent gérées par le bandeau de section existant.
  if (erreur && !dossiers.length) return (
    <div className="page-pad" style={{maxWidth:1400,margin:'0 auto'}}>
      <button onClick={() => router.push('/dashboard')} style={{fontSize:12,color:'var(--ink-500)',marginBottom:12,cursor:'pointer',display:'flex',alignItems:'center',gap:4,background:'none',border:0}}>← Retour</button>
      <div style={{background:'rgba(239,68,68,0.06)',border:'1px solid rgba(239,68,68,0.2)',borderRadius:10,padding:'16px 20px',fontSize:14,color:'#b91c1c'}}>⚠️ {erreur}</div>
    </div>
  )

  return (
    <div className="page-enter page-pad fin-page" style={{display:'flex',flexDirection:'column',gap:20,maxWidth:1400,margin:'0 auto'}}>

      {/* En-tête page */}
      <div className="header-row" style={{display:'flex',justifyContent:'space-between',alignItems:'flex-end',gap:16,flexWrap:'wrap'}}>
        <div>
          <button onClick={() => router.push('/dashboard')} style={{fontSize:12,color:'var(--ink-500)',marginBottom:6,cursor:'pointer',display:'flex',alignItems:'center',gap:4,background:'none',border:0}}>← Retour</button>
          <div className="eyebrow" style={{marginBottom:4}}>Pilotage financier</div>
          <h1 className="page">Finances</h1>
          <div style={{color:'var(--ink-500)',fontSize:13,marginTop:6}}>
            Année <strong style={{color:'var(--ink-700)'}}>{anneeEnCours}</strong> · {dossiers.length} dossiers actifs
            {saving && <span style={{marginLeft:12,color:'var(--ink-500)',fontSize:12}}>Enregistrement…</span>}
          </div>
        </div>
      </div>

      {/* Tab bar */}
      <div className="tabs">
        <button className={`tab ${tab==='gains'?'active':''}`} onClick={() => handleTab('gains')}>💰 CA · Chantiers</button>
        <button className={`tab ${tab==='suivi'?'active':''}`} onClick={() => handleTab('suivi')}>📈Compte de résultat</button>
        <button className={`tab ${tab==='facturation'?'active':''}`} onClick={() => handleTab('facturation')}>🗒️Facturation agents</button>
      </div>

      {/* KPI strip — masqué sur l'onglet Facturation agents (contexte de facturation différent). */}
      {tab !== 'facturation' && (
      <div className="kpi-grid">
        {isAdmin ? (
          <>
            {/* Admin : CA société généré · prévi · partage société/agentes · objectif agence */}
            <FinKpiCard label={`CA généré ${anneeEnCours}`} value={fmt(totalCAGenere)} tone="brand"/>
            <FinKpiCard label="CA prévisionnel" value={fmt(totPreviNet)} tone="brand"/>
            <FinKpiCard label="Part société" value={fmt(totalNetCTP)} sub={`Part agentes · ${fmt(totalGainsAgentesReels)}`} tone="brand"/>
            <FinKpiCard label="Objectif CA généré agence" value={`CA ${fmt(totalCAGenere)}`} tone="ok">
              <div style={{marginTop:8}}>
                <div style={{height:4,borderRadius:2,background:'var(--ink-100)',overflow:'hidden',marginBottom:4}}>
                  <div style={{height:'100%',borderRadius:2,background:'var(--brand-500)',width:`${Math.min(pctObjectif,100)}%`}}/>
                </div>
                <div style={{fontSize:11,color:'var(--ink-500)'}}>
                  {pctObjectif}% atteint · {fmt(objectifAnnuel)}
                </div>
              </div>
            </FinKpiCard>
          </>
        ) : (
          <>
            {/* Agente : ce que j'ai encaissé · ce qui reste à venir · mes commissions */}
            <FinKpiCard label={`Encaissé ${anneeEnCours}`} value={fmt(totalCAGenere)} sub="Réel net" tone="brand"/>
            <FinKpiCard label="CA prévisionnel" value={fmt(totPreviNet)} tone="brand"/>
            <FinKpiCard label="Commissions HT" value={fmt(totComHT)} sub={`Frais conso. ${fmt(totFraisHT)} HT`} tone="brand"/>
          </>
        )}
      </div>
      )}

      {/* ── CA · CHANTIERS — fusion Prévisionnel + Réel : Prévu net | Encaissé net | Reste ── */}
      {tab === 'gains' && (
        <div style={{display:'flex',flexDirection:'column',gap:16}}>
          <div className="card" style={{padding:'12px 16px',display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}}>
            <div className="eyebrow">Vue</div>
            <div className="pill-toggle">
              {periodOptions.map(p => (
                <button key={p.key} onClick={() => setPeriod(p.key)} style={{
                  padding:'6px 12px', fontSize:12.5, fontWeight:600, borderRadius:7, border:'none', cursor:'pointer',
                  background: period === p.key ? '#fff' : 'transparent',
                  color:      period === p.key ? 'var(--brand-800)' : 'var(--ink-500)',
                  boxShadow:  period === p.key ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                }}>{p.label}</button>
              ))}
            </div>
            {isAdmin && (
              <div style={{marginLeft:6,display:'flex',gap:4,alignItems:'center'}}>
                <div className="eyebrow">Périmètre</div>
                <div className="pill-toggle" style={{marginLeft:8}}>
                  {[
                    { key:'tous', label:'Tous' },
                    { key:'moi', label: profile?.prenom || 'Moi' },
                    ...agentesScope.map(a => ({ key: a.id, label: a.prenom })),
                  ].map(s => (
                    <button key={s.key} onClick={() => setScope(s.key)} style={{
                      padding:'6px 12px', fontSize:12.5, fontWeight:600, borderRadius:7, border:'none', cursor:'pointer',
                      background: scope === s.key ? '#fff' : 'transparent',
                      color:      scope === s.key ? 'var(--brand-800)' : 'var(--ink-500)',
                      boxShadow:  scope === s.key ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                    }}>{s.label}</button>
                  ))}
                </div>
              </div>
            )}
          </div>
          {period === 'chantier' && renderFinanceTable(scopedDossiers)}
          {period === 'mois'     && renderTousPeriode(scopedDossiers, rowsReelScoped, 'Mois', false)}
          {period === 'annee'    && renderTousPeriode(scopedDossiers, rowsAnneeScoped, 'Année', false)}
        </div>
      )}

      {/* ── SUIVI FINANCIER — Synthèse fusionnée : graphes + compte de résultat ── */}
      {tab === 'suivi' && (
        <div style={{display:'flex',flexDirection:'column',gap:16}}>
          {/* ZONE 1 — contrôles : toggle Agence/Société (multi-agence) + année */}
          <div style={{display:'flex',gap:12,alignItems:'center',flexWrap:'wrap',marginBottom:16}}>
            {isAdmin && (
              <div style={{display:'flex',gap:0,borderRadius:8,border:'1px solid var(--ink-200)',overflow:'hidden'}}>
                <button onClick={() => setSuiviMode('agence')}
                  style={{padding:'6px 14px',fontSize:12.5,fontWeight:600,border:'none',cursor:'pointer',
                    background: suiviMode === 'agence' ? 'var(--brand-700)' : 'transparent',
                    color: suiviMode === 'agence' ? '#fff' : 'var(--ink-600)'}}>
                  Agence
                </button>
                <button onClick={() => setSuiviMode('ctp')}
                  style={{padding:'6px 14px',fontSize:12.5,fontWeight:600,border:'none',cursor:'pointer',
                    background: suiviMode === 'ctp' ? 'var(--brand-700)' : 'transparent',
                    color: suiviMode === 'ctp' ? '#fff' : 'var(--ink-600)'}}>
                  Société
                </button>
              </div>
            )}
            <select value={anneeSelectionnee} onChange={e => setAnneeSelectionnee(Number(e.target.value))}
              style={{fontSize:12.5,padding:'6px 10px',borderRadius:8,border:'1px solid var(--ink-200)',
                background:'var(--surface-1)',color:'var(--ink-700)'}}>
              {(() => { const ans = []; for (let a = new Date().getFullYear(); a >= anneeMin; a--) ans.push(a); return ans })()
                .map(a => <option key={a} value={a}>{a}</option>)}
            </select>
          </div>

          {/* Légende du mode actif : rend explicite ce que Société retire vs Agence. */}
          {isAdmin && (
            <div style={{
              fontSize:12, color:'var(--ink-600)', borderRadius:8, padding:'8px 12px', marginTop:-8,
              background: suiviMode === 'ctp' ? 'rgba(245,158,11,0.10)' : 'rgba(99,102,241,0.08)',
              border: `1px solid ${suiviMode === 'ctp' ? 'rgba(245,158,11,0.30)' : 'rgba(99,102,241,0.22)'}`,
            }}>
              {suiviMode === 'ctp'
                ? <><strong style={{color:'var(--ink-800)'}}>Société</strong> · résultat net conservé, <strong>après</strong> déduction des parts agents reversées.</>
                : <><strong style={{color:'var(--ink-800)'}}>Agence</strong> · CA généré au niveau agence, parts agents <strong>incluses</strong> (non déduites).</>}
            </div>
          )}

          {/* ZONE 2 — sous-onglet Mois/Année + objectif + compte de résultat + graphe Produits/Reversements */}
          {renderSuiviFinancier(!isAdmin ? 'agent' : suiviMode)}

          {/* ZONE 3 — graphe barres Réel/Prévi + deux donuts côte à côte */}
          <SuiviGraphes anneeSelectionnee={anneeSelectionnee} rowsReelScoped={rowsReelScoped} scopedDossiers={scopedDossiers} getKeyFromDate={getKeyFromDate} calculer={calculer} />
        </div>
      )}

      {/* ── FACTURATION — même composant, données filtrées sur agente connectée ── */}
      {tab === 'facturation' && (
        <div style={{display:'flex',flexDirection:'column',gap:16}}>
          <FacturationAgentes facturesAgente={facturesAgente} agenteSelectionnee={agenteSelectionnee} setAgenteSelectionnee={setAgenteSelectionnee} redevancesAgente={redevancesAgente} agrégerParPaiement={agrégerParPaiement} dossiersAgente={dossiersAgente} agenteActuelle={agenteActuelle} erreur={erreur} succes={succes} setErreur={setErreur} setSucces={setSucces} upsertFactureMoisType={upsertFactureMoisType} ajouterPaiementFacture={ajouterPaiementFacture} supprimerPaiementFacture={supprimerPaiementFacture} isAdmin={isAdmin} agentes={agentesScope} anneeEnCours={anneeEnCours} />
        </div>
      )}

    </div>
  )
}