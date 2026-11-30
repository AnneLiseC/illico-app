// app/lib/pdf/RecapHonoraires.js
// Bloc « Récapitulatif honoraires » PARTAGÉ entre les PDF Recap (route.js) et
// DossierSuivi/R3 (restitution.js). Source unique, branché finance.js.
// Props : { dossier, devis, preview }. Autonome (styles + fmt + pct internes).
// Écrit en React.createElement (pas de JSX) pour être rendu/testé directement en node.
import React from 'react'
import { Text, View, StyleSheet } from '@react-pdf/renderer'
import './fonts.js'
import {
  calculateHonorairesFinance,
  calculateHonorairesRecuAccepte,
  COURTAGE_STANDARD,
  AMO_STANDARD,
} from '../finance.js'

const h = React.createElement

const BLEU = '#00578e'
const BLEU_CLAIR = '#2f8dcb'
const ORANGE = '#f97316'
const ORANGE_FONCE = '#c2410c'
const VIOLET = '#7c3aed'
const GRIS = '#94a3b8'

const S = StyleSheet.create({
  section:      { marginTop: 10 },
  sectionTitle: { fontSize: 10, fontFamily: 'Roboto-Bold', color: BLEU, marginBottom: 5, paddingBottom: 3, borderBottomWidth: 1, borderBottomColor: BLEU_CLAIR },
  blocC:        { borderLeftWidth: 3, borderLeftColor: BLEU_CLAIR, paddingLeft: 8, marginBottom: 8 },
  blocA:        { borderLeftWidth: 3, borderLeftColor: ORANGE, paddingLeft: 8, marginBottom: 8 },
  blocTitleC:   { fontSize: 8.5, fontFamily: 'Roboto-Bold', color: BLEU, marginBottom: 4 },
  blocTitleA:   { fontSize: 8.5, fontFamily: 'Roboto-Bold', color: ORANGE_FONCE, marginBottom: 4 },
  niveau:       { fontSize: 7.5, color: '#64748b', fontStyle: 'italic', marginTop: 4, marginBottom: 1 },
  row:          { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2 },
  label:        { fontSize: 8.5, color: '#333333', flex: 1, paddingRight: 12 },
  value:        { fontSize: 8.5, fontFamily: 'Roboto-Bold' },
  remiseRow:    { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2, marginTop: 2 },
  remiseLabel:  { fontSize: 7.5, fontStyle: 'italic', flex: 1, paddingRight: 12 },
  remiseValue:  { fontSize: 7.5, fontFamily: 'Roboto-Bold' },
  statutCol:    { fontSize: 7.5, color: GRIS, fontStyle: 'italic', marginRight: 8 },
  totalHonRow:  { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2, borderTopWidth: 1, borderTopColor: '#e5e7eb', marginTop: 2 },
  totalHonLbl:  { fontSize: 8, fontFamily: 'Roboto-Bold', flex: 1 },
  totalHonVal:  { fontSize: 8, fontFamily: 'Roboto-Bold' },
  tc:           { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 5, paddingHorizontal: 6, borderRadius: 4, marginTop: 4 },
  tcStd:        { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4, paddingHorizontal: 6, borderRadius: 4, marginTop: 4, backgroundColor: GRIS },
  tcLabel:      { color: 'white', fontSize: 9, fontFamily: 'Roboto-Bold' },
  tcValue:      { color: 'white', fontSize: 9, fontFamily: 'Roboto-Bold' },
  // Mention sur la base de calcul des honoraires (affichée seulement si le dossier
  // porte des frais de consultation). Petit + italique, gris discret. N'entre dans
  // AUCUN calcul : c'est un texte informatif, les totaux sont inchangés.
  mentionBase:  { fontSize: 7, fontStyle: 'italic', color: '#64748b', marginTop: 1, marginBottom: 2, paddingRight: 12 },
})

const fmt = (n) => {
  const v = (Number(n) || 0).toFixed(2)
  const [int, dec] = v.split('.')
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ',' + dec + ' €'
}
// Pourcentage à la française : 1 décimale, virgule (ex. « 6,0% », « 14,4% »).
const pct = (taux) => (taux * 100).toFixed(1).replace('.', ',') + '%'
// Taux entre parenthèses pour un libellé de remise, MAIS seulement s'il est réellement
// non nul. Une remise peut exister SANS écart de taux : sur un dossier AMO, le courtage
// des travaux supplémentaires (devis signés après le paiement du courtage) est reporté
// sur l'AMO, ce qui ampute la base courtage et crée une ligne de remise courtage alors
// que le taux n'a pas bougé. Afficher « (0,0%) » dans ce cas est trompeur → on l'omet.
const tauxEntreParentheses = (ecart) => {
  const p = pct(ecart)
  return (p === '0,0%' || p === '-0,0%') ? '' : ` (${p})`
}
const toNum = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const round2 = (n) => Math.round((toNum(n) + Number.EPSILON) * 100) / 100

const ligneHon = (label, value, key) =>
  h(View, { key, style: S.row }, h(Text, { style: S.label }, label), h(Text, { style: S.value }, fmt(value)))
// TS-2 : ligne de ventilation courtage (initial / travaux supplémentaires). Statut
// optionnel (affiché dans le Suivi_Financier, omis dans le Recap_Financier preview).
const ligneVentil = (label, value, statut, key) =>
  h(View, { key, style: S.row },
    h(Text, { style: S.label }, label),
    statut ? h(Text, { style: S.statutCol }, statut) : null,
    h(Text, { style: S.value }, fmt(value)))
const ligneRemise = (label, value, color, key) =>
  h(View, { key, style: S.remiseRow }, h(Text, { style: [S.remiseLabel, { color }] }, label), h(Text, { style: [S.remiseValue, { color }] }, '— ' + fmt(value)))
const totalHon = (tauxLabel, value, key) =>
  h(View, { key, style: S.totalHonRow }, h(Text, { style: S.totalHonLbl }, `Total honoraire (${tauxLabel})`), h(Text, { style: S.totalHonVal }, fmt(value)))
const totalChantier = (label, value, { std, bg } = {}, key) =>
  h(View, { key, style: std ? S.tcStd : [S.tc, { backgroundColor: bg }] }, h(Text, { style: S.tcLabel }, label), h(Text, { style: S.tcValue }, fmt(value)))
// Mention « base de calcul » : honoraires assis sur le TTC des travaux, hors frais de
// consultation. Texte informatif uniquement (aucun total n'en dépend).
const mentionBase = (key) =>
  h(Text, { key, style: S.mentionBase }, 'Honoraires calculés sur le montant TTC des travaux, hors frais de consultation.')

export default function RecapHonoraires({ dossier, devis, suiviFinancier, preview = false }) {
  const typologie = dossier?.typologie || ''
  if (!['courtage', 'amo'].includes(typologie)) return null

  // suivi_financier fusionné dans le dossier → getPivotCourtage lit le pivot (TS-1).
  // Preview : suiviFinancier volontairement vide côté appelant → pivot null → pas de TS.
  const dossierCalc = { ...dossier, devis_artisans: devis, suivi_financier: suiviFinancier || [] }
  const f = preview
    ? calculateHonorairesRecuAccepte(dossierCalc)
    : calculateHonorairesFinance(dossierCalc)

  const baseTTC = preview ? f.totalDevisTTCRecuAccepte : f.totalDevisTTCSignes
  if (!(baseTTC > 0)) return null

  const tauxCourtage = toNum(dossier.taux_courtage ?? COURTAGE_STANDARD)
  const tauxAmo      = toNum(dossier.honoraires_amo_taux ?? AMO_STANDARD * 100) / 100

  const courtageReel = f.courtage.brut            // base × taux courtage (BRUT, avant frais)
  const courtageStd  = f.standard.courtageTTCBrut // base × 6%
  const soldeAmoReel = f.soldeAmo.ttc             // base × taux AMO (0 si typologie courtage)
  const amoStd       = f.standard.amoTTC          // base × 9%

  // Devis cochés « sans commission ni honoraires » : honoraires OFFERTS, valorisés aux
  // taux STANDARD (le tarif barré reste sur la base pleine, cf. finance.js). Tout à 0
  // si aucun devis coché → aucune ligne ajoutée, PDF strictement identique à l'existant.
  const exclu          = f.exclu || { ttc: 0, ht: 0, courtageStdTTC: 0, amoStdTTC: 0, tousTS: false }
  const offertCourtage = exclu.courtageStdTTC                            // bloc COURTAGE
  const offertAmo      = round2(exclu.courtageStdTTC + exclu.amoStdTTC)  // bloc AMO
  // Libellé dérivé du pivot (finance.js) : « travaux supplémentaires » seulement si
  // TOUS les devis exonérés sont signés après le paiement du courtage.
  const LBL_OFFERT     = exclu.tousTS ? 'Honoraires offerts sur travaux supplémentaires' : 'Honoraires offerts'

  const fraisTTC       = toNum(dossier.frais_consultation)
  const fraisStatut    = dossier.frais_statut
  const fraisInTable   = fraisTTC > 0 && fraisStatut !== 'offerts' && fraisStatut !== 'rembourse'
  const fraisRembourse = fraisStatut === 'rembourse' && fraisTTC > 0
  const totalFraisTable = fraisInTable ? fraisTTC : 0
  // Remise commerciale sur frais de consultation (frais remboursés) — SOURCE UNIQUE,
  // partagée par le TOTAL CHANTIER (via fraisComp, inchangé) ET le Total honoraire
  // (déduction). Corrige la divergence : le total chantier déduisait, pas le total honoraire.
  const remiseFraisConso = fraisRembourse ? fraisTTC : 0
  const fraisComp      = totalFraisTable - remiseFraisConso // composante frais du total chantier

  // ── Dossier urbanisme (prestation partenaire) — document CLIENT : seul le prix client TTC
  // apparaît, jamais le coût partenaire, la marge ni un partage. Même logique que les
  // remises : facturé → ligne incluse dans tous les TOTAL CHANTIER ; offert → inclus au
  // tarif standard, ligne « Dossier urbanisme offert » en déduction, absent de votre tarif.
  const urba         = (dossier?.prestations_partenaires || []).filter(p => p?.type === 'urbanisme')
  const urbaFacture  = round2(urba.filter(p => p.statut === 'facture').reduce((s, p) => s + toNum(p.prix_client_ttc), 0))
  const urbaOffert   = round2(urba.filter(p => p.statut === 'offert').reduce((s, p) => s + toNum(p.prix_client_ttc), 0))
  const urbaStd      = round2(urbaFacture + urbaOffert)
  const ligneUrba    = (montant, key) => (montant > 0 ? [ligneHon('Dossier urbanisme', montant, key)] : [])
  const remiseUrba   = (color, key) => (urbaOffert > 0 ? [ligneRemise('Dossier urbanisme offert', urbaOffert, color, key)] : [])

  const isAMO   = typologie === 'amo'
  const hasNego = (devis || []).some(d => ['recu', 'a_modifier', 'en_attente'].includes(d?.statut))
  const showAMO = isAMO || hasNego // courtage : scénario AMO simulé si ≥1 devis en négociation

  const courtageRemise = tauxCourtage < COURTAGE_STANDARD
  // Écart standard → votre tarif, décomposé : remise (Δtaux × assiette réduite) +
  // honoraires offerts (assiette exclue × taux standard). La remise est calculée par
  // différence → elle absorbe l'arrondi et la colonne tombe toujours juste.
  const remiseCourtageVal = round2(courtageStd - courtageReel - offertCourtage)
  // Le bloc « Tarif standard » barré s'affiche dès qu'il y a un écart à EXPLIQUER :
  // taux remisé OU honoraires offerts. Sans écart → strictement l'affichage actuel.
  const showStdCourtage   = courtageRemise || offertCourtage > 0 || urbaOffert > 0

  // ── TS-2 : ventilation courtage initial / travaux supplémentaires (courtage-only) ──
  // On REMPLACE la ligne courtage unique par : initial + une ligne par honoraires_courtage_ts.
  // Total INCHANGÉ (= courtageReel) : initial = courtageReel − Σ(lignes TS persistées), donc
  // initial + Σ TS = courtageReel exactement (valable preview ET réel, pas de double comptage).
  // On lit les montant_ttc PERSISTÉS des lignes (source de vérité de l'encaissement), pas un
  // recalcul — d'où l'indépendance à l'écart de base preview/signés. AMO / sans TS → non touché.
  const tsLines = typologie === 'courtage'
    ? (suiviFinancier || [])
        .filter(s => s?.type_echeance === 'honoraires_courtage_ts')
        .sort((a, b) => new Date(a?.created_at || 0) - new Date(b?.created_at || 0))
    : []
  const sumTs = round2(tsLines.reduce((s, l) => s + toNum(l?.montant_ttc), 0))
  const hasTS = tsLines.length > 0 && sumTs > 0
  // Statut : Suivi_Financier (réel) l'affiche ; Recap_Financier (preview) l'omet.
  const statutTxt = (ligne) => {
    if (ligne?.statut_client === 'regle') {
      const d = ligne.date_paiement ? new Date(ligne.date_paiement).toLocaleDateString('fr-FR') : null
      return d ? `réglé le ${d}` : 'réglé'
    }
    return 'en attente'
  }
  // Lignes de la partie « votre tarif » courtage : ventilées si TS, sinon la ligne unique actuelle.
  const courtageReelLignes = (kp) => {
    if (!hasTS) return [ligneHon('Honoraires courtage — à la signature des devis', courtageReel, kp + '-hr')]
    const suiviCourtage = (suiviFinancier || []).find(s => s?.type_echeance === 'honoraires_courtage')
    const out = [
      ligneVentil('Honoraires courtage — initial', round2(courtageReel - sumTs), preview ? null : statutTxt(suiviCourtage), kp + '-init'),
    ]
    tsLines.forEach((l, i) => {
      const lbl = `Courtage — travaux supplémentaires${tsLines.length > 1 ? ` (TS ${i + 1})` : ''}`
      out.push(ligneVentil(lbl, toNum(l?.montant_ttc), preview ? null : statutTxt(l), `${kp}-ts${i}`))
    })
    return out
  }

  // « Total honoraire » sous une ligne unique qui porte déjà le même montant : c'est du
  // bruit, pas une information. On ne le garde que quand le bloc a plusieurs lignes à
  // additionner — ventilation des travaux supplémentaires, ou déduction des frais de
  // consultation. Le bloc AMO, lui, a toujours deux lignes : son total reste. (16/09)
  const totalCourtageRedondant = !hasTS && remiseFraisConso === 0

  // ── Scénario COURTAGE ──
  // « Tarif standard » = prix catalogue BRUT (aucune remise) → totalFraisTable (frais
  // NON déduits). « Votre tarif » = net → fraisComp (remise frais déduite).
  const totalChCourtageStd  = baseTTC + courtageStd + totalFraisTable + urbaStd
  const totalChCourtageReel = baseTTC + courtageReel + fraisComp + urbaFacture
  const courtageChildren = [
    h(Text, { key: 't', style: S.blocTitleC }, `Courtage (${pct(COURTAGE_STANDARD)})`),
  ]
  if (showStdCourtage) {
    courtageChildren.push(
      h(Text, { key: 'ns', style: S.niveau }, 'Tarif standard'),
      ligneHon('Honoraires courtage — à la signature des devis', courtageStd, 'hs'),
      ...ligneUrba(urbaStd, 'us'),
      totalChantier('TOTAL CHANTIER si COURTAGE (tarif standard)', totalChCourtageStd, { std: true }, 'tcs'),
      ...(remiseCourtageVal > 0 ? [ligneRemise(`Remise commerciale sur honoraire courtage${tauxEntreParentheses(COURTAGE_STANDARD - tauxCourtage)}`, remiseCourtageVal, BLEU, 'rem')] : []),
      ...(offertCourtage > 0 ? [ligneRemise(LBL_OFFERT, offertCourtage, BLEU, 'off')] : []),
      ...remiseUrba(BLEU, 'uoff'),
      h(Text, { key: 'nr', style: S.niveau }, 'Votre tarif'),
      ...courtageReelLignes('cr'),
      ...(fraisTTC > 0 ? [mentionBase('mbc1')] : []),
      ...(remiseFraisConso > 0 ? [ligneRemise('Remise commerciale sur frais de consultation', remiseFraisConso, VIOLET, 'crf')] : []),
      ...(totalCourtageRedondant ? [] : [totalHon(pct(tauxCourtage), round2(courtageReel - remiseFraisConso), 'thr')]),
      ...ligneUrba(urbaFacture, 'ur'),
      totalChantier('TOTAL CHANTIER si COURTAGE', totalChCourtageReel, { bg: BLEU }, 'tcr'),
    )
  } else {
    courtageChildren.push(
      ...courtageReelLignes('cn'),
      ...(fraisTTC > 0 ? [mentionBase('mbc2')] : []),
      ...(remiseFraisConso > 0 ? [ligneRemise('Remise commerciale sur frais de consultation', remiseFraisConso, VIOLET, 'cnf')] : []),
      ...(totalCourtageRedondant ? [] : [totalHon(pct(tauxCourtage), round2(courtageReel - remiseFraisConso), 'thr')]),
      ...ligneUrba(urbaFacture, 'un'),
      totalChantier('TOTAL CHANTIER si COURTAGE', totalChCourtageReel, { bg: BLEU }, 'tcr'),
    )
  }
  const blocCourtage = h(View, { key: 'courtage', style: S.blocC }, ...courtageChildren)

  // ── Scénario AMO (réel si typologie amo, sinon simulé : courtage réel + AMO 9% non remisé) ──
  let blocAMO = null
  if (showAMO) {
    const simule        = !isAMO
    // Scénario simulé : AMO au taux standard sur l'assiette RÉDUITE (les devis exonérés
    // ne doivent pas non plus être facturés dans la simulation).
    const soldeReel     = simule ? round2(amoStd - exclu.amoStdTTC) : soldeAmoReel
    const tauxAmoReel   = simule ? AMO_STANDARD : tauxAmo
    const amoRemise     = isAMO && tauxAmo < AMO_STANDARD
    const remiseAmoVal  = round2(amoStd - soldeReel - exclu.amoStdTTC)

    // ── Report du courtage des travaux supplémentaires (TS) ──
    // Sur un dossier AMO, le courtage des devis signés APRÈS le paiement du courtage est
    // reporté sur l'AMO (finance.js, re-ventilation TS-1) : il n'est PAS remisé, il est
    // encaissé plus tard dans le solde. On le sépare donc de la vraie remise de taux, pour
    // ne montrer dans la transition que des baisses de prix réelles ; le report n'apparaît
    // plus que dans les libellés de l'acompte et du solde « Votre tarif ».
    //
    // Dérivé des valeurs DÉJÀ exposées par finance.js (aucune modification de celui-ci) :
    //   remiseCourtageVal = (vraie remise de taux courtage) + (report)   — identité algébrique
    //   remiseAmoVal      = (vraie remise de taux AMO)       − (report)
    // donc remiseCourtageVraie + remiseAmoPlein = remiseCourtageVal + remiseAmoVal : la somme
    // des déductions ne bouge pas, le pont standard → votre tarif reste exact.
    const baseHonTTC          = round2((courtageStd - offertCourtage) / COURTAGE_STANDARD) // base hors frais & hors exonérés
    const remiseCourtageVraie = round2(baseHonTTC * (COURTAGE_STANDARD - tauxCourtage))     // 0 si le taux courtage n'a pas baissé
    const reportTS            = round2(remiseCourtageVal - remiseCourtageVraie)             // courtage des TS reporté sur l'AMO
    const remiseAmoPlein      = round2(remiseAmoVal + reportTS)                             // remise AMO au MONTANT PLEIN du %

    // Libellés « Votre tarif » : le report (quand il existe) est porté par l'acompte et le
    // solde, pas par une ligne de remise. Sans report → libellés inchangés (règle 5).
    const libelleAcompte = reportTS > 0
      ? `Acompte AMO (${pct(tauxCourtage)}, hors travaux supplémentaires)`
      : `Acompte AMO (${pct(tauxCourtage)}) — à la signature des devis`
    const libelleSolde = reportTS > 0
      ? `Solde AMO (${pct(tauxAmoReel)}) + courtage des TS reporté (${fmt(reportTS)})`
      : `Solde AMO (${pct(tauxAmoReel)}) — à l'avancement du chantier`

    // Même règle que le bloc courtage : on affiche le barré dès qu'il y a un écart.
    const remise        = courtageRemise || amoRemise || offertAmo > 0 || urbaOffert > 0
    const honStd        = courtageStd + amoStd
    const honReel       = courtageReel + soldeReel
    const totalChAmoStd  = baseTTC + honStd + totalFraisTable + urbaStd   // standard = brut (frais non déduits, urbanisme offert inclus)
    const totalChAmoReel = baseTTC + honReel + fraisComp + urbaFacture    // votre tarif = net
    const tauxCombineStd  = COURTAGE_STANDARD + AMO_STANDARD
    const tauxCombineReel = tauxCourtage + tauxAmoReel
    const amoChildren = [
      h(Text, { key: 't', style: S.blocTitleA }, `AMO (${pct(tauxCombineStd)}) — courtage inclus`),
    ]
    if (remise) {
      amoChildren.push(
        h(Text, { key: 'ns', style: S.niveau }, 'Tarif standard'),
        ligneHon(`Acompte AMO (${pct(COURTAGE_STANDARD)}) — à la signature des devis`, courtageStd, 'as'),
        ligneHon(`Solde AMO (${pct(AMO_STANDARD)}) — à l'avancement du chantier`, amoStd, 'ss'),
        totalHon(pct(tauxCombineStd), honStd, 'ths'),
        ...ligneUrba(urbaStd, 'us'),
        totalChantier('TOTAL CHANTIER si AMO (tarif standard)', totalChAmoStd, { std: true }, 'tcs'),
      )
      // Transition standard → votre tarif : UNIQUEMENT de vraies baisses de prix (règle 1).
      // Chaque remise de taux est au MONTANT PLEIN du pourcentage annoncé. Le report du
      // courtage des TS n'y figure pas (il est porté par les libellés acompte/solde).
      if (remiseFraisConso > 0) amoChildren.push(ligneRemise('Remise commerciale sur frais de consultation', remiseFraisConso, VIOLET, 'remf'))
      if (remiseCourtageVraie > 0) amoChildren.push(ligneRemise(`Remise commerciale sur honoraire courtage${tauxEntreParentheses(COURTAGE_STANDARD - tauxCourtage)}`, remiseCourtageVraie, BLEU, 'remc'))
      if (amoRemise && remiseAmoPlein > 0) amoChildren.push(ligneRemise(`Remise commerciale sur honoraire AMO${tauxEntreParentheses(AMO_STANDARD - tauxAmo)}`, remiseAmoPlein, ORANGE, 'rema'))
      if (offertAmo > 0)                 amoChildren.push(ligneRemise(LBL_OFFERT, offertAmo, ORANGE, 'offa'))
      amoChildren.push(...remiseUrba(ORANGE, 'uoffa'))
      amoChildren.push(
        h(Text, { key: 'nr', style: S.niveau }, 'Votre tarif'),
        // Acompte AMO NET (remise frais déjà annoncée en transition) → Total = somme des lignes.
        ligneHon(libelleAcompte, round2(courtageReel - remiseFraisConso), 'ar'),
        ...(fraisTTC > 0 ? [mentionBase('mba1')] : []),
        ligneHon(libelleSolde, soldeReel, 'sr'),
        totalHon(pct(tauxCombineReel), round2(honReel - remiseFraisConso), 'thr'),
        ...ligneUrba(urbaFacture, 'ur'),
        totalChantier('TOTAL CHANTIER si AMO', totalChAmoReel, { bg: ORANGE_FONCE }, 'tcr'),
      )
    } else {
      amoChildren.push(
        ligneHon(libelleAcompte, courtageReel, 'ar'),
        ...(fraisTTC > 0 ? [mentionBase('mba2')] : []),
        ligneHon(libelleSolde, soldeReel, 'sr'),
        ...(remiseFraisConso > 0 ? [ligneRemise('Remise commerciale sur frais de consultation', remiseFraisConso, VIOLET, 'anf')] : []),
        totalHon(pct(tauxCombineReel), round2(honReel - remiseFraisConso), 'thr'),
        ...ligneUrba(urbaFacture, 'un'),
        totalChantier('TOTAL CHANTIER si AMO', totalChAmoReel, { bg: ORANGE_FONCE }, 'tcr'),
      )
    }
    blocAMO = h(View, { key: 'amo', style: S.blocA }, ...amoChildren)
  }

  // Sur un dossier AMO, le bloc COURTAGE seul n'a pas lieu d'être : l'AMO CONTIENT le
  // courtage (15 % = 6 % d'acompte + 9 % de solde), ce ne sont pas deux offres au choix.
  // L'afficher revenait à présenter au client un total moins cher pour une mission qu'il
  // n'a pas prise — et c'est ce bloc qui faisait déborder la page. Sur un dossier
  // courtage il reste, avec l'AMO simulé en regard : là, la comparaison a un sens. (16/09)
  //
  // `.filter(Boolean)` : @react-pdf ne supporte PAS un enfant `null`, il déréférence
  // `.props` sans garde. `blocAMO` valait déjà `null` sur un dossier courtage dont aucun
  // devis n'est en négociation — c'est la deuxième erreur de production du 16/09,
  // « Cannot read properties of null (reading 'props') ».
  return h(View, { style: S.section },
    ...[
      h(Text, { key: 'title', style: S.sectionTitle }, 'Honoraires illiCO travaux'),
      isAMO ? null : blocCourtage,
      blocAMO,
    ].filter(Boolean),
  )
}
