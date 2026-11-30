// app/api/pdf/restitution.js
// Dossier de restitution : page de garde dynamique + séparateurs illiCO + vraies pièces PDF

import React from 'react'
import { renderToBuffer, Document, Page, Text, View, Image as PdfImage, StyleSheet } from '@react-pdf/renderer'
import '../../lib/pdf/fonts.js'
import RecapHonoraires from '../../lib/pdf/RecapHonoraires.js'
import { formatNomClient } from '../../lib/clients.js'
import { TVA_FRAIS, calculateHonorairesFinance, calculatePrestationsPartenaires } from '../../lib/finance.js'
import { PDFDocument, degrees, rgb, StandardFonts } from 'pdf-lib'
import { SEP_PAGE_GARDE } from '../../lib/sep_page_garde.js'
import { SEP_DESCRIPTIF }    from '../../lib/sep_descriptif.js'
import { SEP_ILLUSTRATIONS } from '../../lib/sep_illustrations.js'
import { SEP_RECAP }         from '../../lib/sep_recap.js'
import { SEP_DEVIS }         from '../../lib/sep_devis.js'
import { SEP_PLANNING }      from '../../lib/sep_planning.js'
import { SEP_REFS }          from '../../lib/sep_refs.js'
import { SEP_KBIS }         from '../../lib/sep_kbis.js'
import { SEP_QUALIFICATION } from '../../lib/sep_qualification.js'

// ── Couleurs ──
const BLEU  = '#00578e'
const BLEU2 = '#2f8dcb'
const GRIS  = '#6b7280'
const BLANC = '#ffffff'

const toNum = (v) => {
  if (!v && v !== 0) return 0
  const n = Number(String(v).replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}
const fmt = (n) => {
  const v = toNum(n).toFixed(2)
  const [int, dec] = v.split('.')
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ',' + dec + ' €'
}

function getTelReferente(ref) {
  return ref?.telephone || ''
}
function getNomRef(ref) {
  if (!ref) return ''
  return `${ref.prenom || ''} ${(ref.nom || '').toUpperCase()}`.trim()
}

// ── Styles ──
const CS = StyleSheet.create({
  page:        { padding: 28, fontFamily: 'Roboto', fontSize: 9, backgroundColor: '#ffffff' },
  header:      { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, paddingBottom: 7, borderBottomWidth: 2, borderBottomColor: BLEU },
  logo:        { width: 110, height: 44 },
  headerTitle: { fontSize: 13, fontFamily: 'Roboto-Bold', color: BLEU, textAlign: 'right' },
  headerSub:   { fontSize: 8, color: GRIS, marginTop: 2, textAlign: 'right' },
  sectionH:    { fontSize: 9.5, fontFamily: 'Roboto-Bold', color: BLEU, marginTop: 8, marginBottom: 3, paddingBottom: 2, borderBottomWidth: 1, borderBottomColor: '#e8f4fb' },
  infoRow:     { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2, borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  infoLabel:   { fontSize: 8, color: GRIS, flex: 1 },
  infoValue:   { fontSize: 8, fontFamily: 'Roboto-Bold' },
  tableHdr:    { flexDirection: 'row', backgroundColor: BLEU, paddingVertical: 3, paddingHorizontal: 4 },
  th:          { color: BLANC, fontSize: 7.5, fontFamily: 'Roboto-Bold' },
  tr:          { flexDirection: 'row', paddingVertical: 3, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: '#e5e7eb' },
  trAlt:       { flexDirection: 'row', paddingVertical: 3, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: '#e5e7eb', backgroundColor: '#f0f7fb' },
  trTotal:     { flexDirection: 'row', paddingVertical: 4, paddingHorizontal: 4, backgroundColor: BLEU },
  trSub:       { flexDirection: 'row', paddingVertical: 3, paddingHorizontal: 4, backgroundColor: '#ddeef8' },
  td:          { fontSize: 7.5 },
  tdB:         { fontSize: 7.5, fontFamily: 'Roboto-Bold' },
  tdR:         { fontSize: 7.5, textAlign: 'right' },
  tdRB:        { fontSize: 7.5, fontFamily: 'Roboto-Bold', textAlign: 'right' },
  tdW:         { fontSize: 7.5, color: BLANC },
  tdWB:        { fontSize: 7.5, fontFamily: 'Roboto-Bold', color: BLANC },
  tdRWB:       { fontSize: 7.5, fontFamily: 'Roboto-Bold', color: BLANC, textAlign: 'right' },
  sumRow:      { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2, borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  sumLabel:    { fontSize: 7.5, color: GRIS, flex: 1 },
  sumValue:    { fontSize: 7.5, fontFamily: 'Roboto-Bold' },
  sumOrange:   { flexDirection: 'row', justifyContent: 'space-between', padding: 4, backgroundColor: '#fff0e0', marginTop: 2, borderRadius: 2 },
  totalBlock:  { flexDirection: 'row', justifyContent: 'space-between', padding: 7, backgroundColor: BLEU, borderRadius: 4, marginTop: 6 },
  photoImg:    { width: 148, height: 110, objectFit: 'cover', borderRadius: 4 },
  footer:      { position: 'absolute', bottom: 18, left: 28, right: 28, flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: '#e5e7eb', paddingTop: 4 },
  footerTxt:   { fontSize: 7, color: GRIS },
  footerSlogan:{ fontSize: 7, color: BLEU2, fontFamily: 'Roboto-Italic' },
  // Cover
  coverPage:   { padding: 0, backgroundColor: '#ffffff' },
  coverTopBand:{ height: 8, backgroundColor: '#00578e' },
  coverLogoArea:{ padding: 30, paddingBottom: 0 },
  coverLogo:   { width: 140, height: 56 },
  coverBlueBand:{ backgroundColor: '#00578e', paddingVertical: 40, paddingLeft: 32, marginTop: 50 },
  coverTitle:  { color: BLANC, fontSize: 38, fontFamily: 'Roboto-Bold', lineHeight: 1.2 },
  coverOrangeBand:{ backgroundColor: '#f37f2b', height: 14, marginRight: 80 },
  coverBottom: { position: 'absolute', bottom: 56, left: 0, right: 0, alignItems: 'center' },
  coverName:   { fontSize: 11, color: BLEU, textAlign: 'center', marginBottom: 3 },
  coverText:   { fontSize: 10, color: '#374151', textAlign: 'center', marginBottom: 2 },
  coverSlogan: { fontSize: 10, color: BLEU2, textAlign: 'center', fontFamily: 'Roboto-Italic', marginTop: 8 },
  // Suivi paiements
  paiementBloc:        { borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 3, padding: 8, marginBottom: 6 },
  paiementHeader:      { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  paiementHeaderTitle: { fontSize: 9, fontFamily: 'Roboto-Bold' },
  paiementHeaderMontant:{ fontSize: 8, color: GRIS },
  paiementLigne:       { flexDirection: 'row', borderTopWidth: 0.5, borderTopColor: '#e5e7eb', paddingVertical: 3 },
  paiementCol:         { fontSize: 8 },
  paiementEmpty:       { fontSize: 8, color: '#9ca3af', fontStyle: 'italic', textAlign: 'center', paddingVertical: 5 },
  paiementTotal:       { flexDirection: 'row', borderTopWidth: 1, borderTopColor: '#9ca3af', paddingTop: 5, marginTop: 3 },
})

function Hdr({ title, sub, logo }) {
  return React.createElement(View, { style: CS.header },
    logo ? React.createElement(PdfImage, { src: logo, style: CS.logo }) : null,
    React.createElement(View, { style: { alignItems: 'flex-end' } },
      React.createElement(Text, { style: CS.headerTitle }, title),
      sub && React.createElement(Text, { style: CS.headerSub }, sub),
    ),
  )
}
function Ftr({ ref: r, agenceNom }) {
  return React.createElement(View, { style: CS.footer, fixed: true },
    React.createElement(Text, { style: CS.footerTxt }, `${agenceNom || ''} — ${r}`),
    React.createElement(Text, { style: CS.footerSlogan }, 'Quand vous pensez travaux, pensez illiCO !'),
    React.createElement(Text, { style: CS.footerTxt, render: ({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}` }),
  )
}

// ── Construit la section "Suivi des paiements" pour les PDFs financiers ──
// Option A anti-doublon : les factures_artisans sont la source de vérité comptable.
// L'acompte suivi_financier n'est affiché QUE si aucune facture n'existe pour le devis.
// Dossier urbanisme FACTURÉ, pour les tableaux « Récapitulatif financier » : ligne
// « illiCO travaux » comme les frais. Prix client uniquement (HT via finance.js) — jamais
// le coût partenaire ni la marge. { ht: 0, ttc: 0 } si aucune prestation facturée.
function urbanismeFacture(dossier) {
  const ttc = (dossier.prestations_partenaires || [])
    .filter(p => p?.type === 'urbanisme' && p.statut === 'facture')
    .reduce((s, p) => s + toNum(p.prix_client_ttc), 0)
  return { ttc, ht: ttc > 0 ? calculatePrestationsPartenaires(dossier).prixHT : 0 }
}

export function buildSuiviPaiementsSection({ devisList, factures, suiviFinancier, dossier, anomalies = null }) {
  const fraisTTC = toNum(dossier.frais_consultation)
  const suiviFrais = (suiviFinancier || []).find(s => s.type_echeance === 'frais_consultation')

  const blocs = []

  // ── Bloc frais de consultation ──
  if (fraisTTC > 0 && dossier.frais_statut !== 'offerts') {
    const datePaiement = suiviFrais?.date_paiement ? new Date(suiviFrais.date_paiement).toLocaleDateString('fr-FR') : null
    const paye = dossier.frais_statut === 'regle'
    blocs.push(
      React.createElement(View, { key: 'frais', style: CS.paiementBloc },
        React.createElement(View, { style: CS.paiementHeader },
          React.createElement(Text, { style: CS.paiementHeaderTitle }, 'illiCO travaux — Frais de consultation'),
          React.createElement(Text, { style: CS.paiementHeaderMontant }, `${fmt(fraisTTC)} TTC`),
        ),
        React.createElement(View, { style: CS.paiementLigne },
          React.createElement(Text, { style: [CS.paiementCol, { flex: 2.5, color: GRIS }] }, 'Frais de consultation'),
          React.createElement(Text, { style: [CS.paiementCol, { flex: 1, textAlign: 'right' }] }, datePaiement || '—'),
          React.createElement(Text, { style: [CS.paiementCol, { flex: 1, textAlign: 'right' }] }, fmt(fraisTTC)),
          React.createElement(Text, { style: [CS.paiementCol, { flex: 1, textAlign: 'right', color: paye ? '#16a34a' : '#d97706', fontFamily: 'Roboto-Bold' }] },
            paye ? 'Payé' : 'En attente'),
        ),
      )
    )
  }

  // ── Bloc dossier urbanisme (prestation partenaire FACTURÉE uniquement) ──
  // Document client : prix TTC et statut seulement — jamais le coût partenaire ni la marge.
  // Offerte : rien ici (elle figure en déduction dans le récapitulatif des honoraires).
  for (const p of (dossier.prestations_partenaires || []).filter(x => x?.type === 'urbanisme' && x.statut === 'facture')) {
    const prix = toNum(p.prix_client_ttc)
    const paye = !!p.date_reglement_client
    const datePaiement = paye ? new Date(p.date_reglement_client).toLocaleDateString('fr-FR') : null
    blocs.push(
      React.createElement(View, { key: `urba-${p.id}`, style: CS.paiementBloc },
        React.createElement(View, { style: CS.paiementHeader },
          React.createElement(Text, { style: CS.paiementHeaderTitle }, 'illiCO travaux — Dossier urbanisme'),
          React.createElement(Text, { style: CS.paiementHeaderMontant }, `${fmt(prix)} TTC`),
        ),
        React.createElement(View, { style: CS.paiementLigne },
          React.createElement(Text, { style: [CS.paiementCol, { flex: 2.5, color: GRIS }] }, 'Dossier urbanisme'),
          React.createElement(Text, { style: [CS.paiementCol, { flex: 1, textAlign: 'right' }] }, datePaiement || '—'),
          React.createElement(Text, { style: [CS.paiementCol, { flex: 1, textAlign: 'right' }] }, fmt(prix)),
          React.createElement(Text, { style: [CS.paiementCol, { flex: 1, textAlign: 'right', color: paye ? '#16a34a' : '#d97706', fontFamily: 'Roboto-Bold' }] },
            paye ? 'Payé' : 'En attente'),
        ),
      )
    )
  }

  // ── Bloc honoraires illiCO (courtage / AMO) ──
  // Montants lus dans suivi_financier (posés par le RPC suivi_toggle_honoraires) → cohérents
  // avec l'écran. ⚠️ Sur AMO, honoraires_courtage et acompte_amo sont le MÊME encaissement
  // (part courtage vue AMO) : on n'affiche QUE 'Acompte AMO', jamais les deux.
  {
    const typo = dossier.typologie
    const findSuivi = (type) => (suiviFinancier || []).find(s => s.type_echeance === type)
    const estPaye = (s) => s?.statut_client === 'regle'
    const dateDe = (s) => s?.date_paiement ? new Date(s.date_paiement).toLocaleDateString('fr-FR') : '—'
    const honoLignes = []
    // Solde AMO : porté à part car son total est le montant ATTENDU (base × taux),
    // pas la somme des versements enregistrés. Les tranches sont des PAIEMENTS vers
    // ce solde. Reste = attendu − encaissé (cohérent avec l'écran suivi financier).
    let soldeAmoInfo = null

    if (typo === 'courtage') {
      const courtage = findSuivi('honoraires_courtage')
      if (courtage && toNum(courtage.montant_ttc) > 0) {
        honoLignes.push({ libelle: 'Honoraires courtage', date: dateDe(courtage), montant: toNum(courtage.montant_ttc), paye: estPaye(courtage) })
      }
      const ts = (suiviFinancier || [])
        .filter(s => s.type_echeance === 'honoraires_courtage_ts' && toNum(s.montant_ttc) > 0)
        .sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0))
      ts.forEach((s, i) => honoLignes.push({
        libelle: `Honoraires courtage — travaux suppl.${ts.length > 1 ? ' ' + (i + 1) : ''}`,
        date: dateDe(s), montant: toNum(s.montant_ttc), paye: estPaye(s),
      }))
    } else if (typo === 'amo') {
      const acompte = findSuivi('acompte_amo')
      if (acompte && toNum(acompte.montant_ttc) > 0) {
        honoLignes.push({ libelle: 'Acompte AMO', date: dateDe(acompte), montant: toNum(acompte.montant_ttc), paye: estPaye(acompte) })
      }
      // Solde AMO attendu = base × taux (mêmes règles que l'écran, remise incluse).
      // R18 — le `catch { soldeAttendu = 0 }` d'origine était le pire des deux mondes :
      // quand le calcul levait, le document retombait sur « encaissé + en attente », ce
      // qui annonce au client qu'il n'a PLUS RIEN À RÉGLER alors que le solde peut être
      // de plusieurs milliers d'euros. Un échec de calcul n'est pas un solde nul.
      // On distingue donc les deux : `null` = on ne sait pas, et on le signale.
      let soldeAttendu = null
      try {
        soldeAttendu = toNum(calculateHonorairesFinance({ ...dossier, devis_artisans: devisList, suivi_financier: suiviFinancier })?.soldeAmo?.ttc)
      } catch {
        soldeAttendu = null
        if (anomalies) anomalies.push('solde AMO non calculable — montant restant dû à vérifier')
      }
      const tranches = (suiviFinancier || [])
        .filter(s => s.type_echeance === 'solde_amo_paiement' && toNum(s.montant_ttc) > 0)
        .sort((a, b) => new Date(a.date_paiement || a.created_at || 0) - new Date(b.date_paiement || b.created_at || 0))
      if ((soldeAttendu !== null && soldeAttendu > 0) || tranches.length > 0) {
        const encaisse  = tranches.filter(estPaye).reduce((s, t) => s + toNum(t.montant_ttc), 0)
        const enAttente = tranches.filter(t => !estPaye(t)).reduce((s, t) => s + toNum(t.montant_ttc), 0)
        soldeAmoInfo = {
          // Le repli « encaissé + en attente » ne s'applique QUE si le calcul a réussi et
          // rendu 0 — jamais s'il a échoué.
          attendu: (soldeAttendu !== null && soldeAttendu > 0) ? soldeAttendu : (encaisse + enAttente),
          encaisse, enAttente,
          versements: tranches.map((s, i) => ({ libelle: `Facture intermédiaire ${i + 1}`, date: dateDe(s), montant: toNum(s.montant_ttc), paye: estPaye(s) })),
        }
      }
    }

    if (honoLignes.length > 0 || soldeAmoInfo) {
      const ligne = (key, libelle, date, montant, statutTxt, statutColor, opts = {}) =>
        React.createElement(View, { key, style: CS.paiementLigne },
          React.createElement(Text, { style: [CS.paiementCol, { flex: 2.5, color: opts.sub ? '#9ca3af' : GRIS, paddingLeft: opts.sub ? 10 : 0 }] }, libelle),
          React.createElement(Text, { style: [CS.paiementCol, { flex: 1, textAlign: 'right' }] }, date),
          React.createElement(Text, { style: [CS.paiementCol, { flex: 1, textAlign: 'right' }] }, montant),
          React.createElement(Text, { style: [CS.paiementCol, { flex: 1, textAlign: 'right', color: statutColor, fontFamily: statutColor ? 'Roboto-Bold' : 'Roboto' }] }, statutTxt || ''),
        )
      const enTete = (titre, montant) =>
        React.createElement(View, { key: 'head', style: CS.paiementHeader },
          React.createElement(Text, { style: CS.paiementHeaderTitle }, titre),
          React.createElement(Text, { style: CS.paiementHeaderMontant }, `${fmt(montant)} TTC`),
        )
      const ligneTotal = (label, paye, reste) =>
        React.createElement(View, { key: 'total', style: CS.paiementTotal },
          React.createElement(Text, { style: [CS.paiementCol, { flex: 2.5, fontFamily: 'Roboto-Bold' }] }, label),
          React.createElement(Text, { style: [CS.paiementCol, { flex: 1 }] }, ''),
          React.createElement(Text, { style: [CS.paiementCol, { flex: 1, textAlign: 'right', fontFamily: 'Roboto-Bold' }] }, fmt(paye)),
          React.createElement(Text, { style: [CS.paiementCol, { flex: 1, textAlign: 'right', color: reste > 0.01 ? '#d97706' : '#00578e', fontFamily: 'Roboto-Bold' }] }, `Reste : ${fmt(reste)}`),
        )

      // Bloc 1 — Acompte AMO / honoraires courtage (+ TS). En-tête = somme des lignes.
      if (honoLignes.length > 0) {
        const total = honoLignes.reduce((s, l) => s + l.montant, 0)
        const paye = honoLignes.filter(l => l.paye).reduce((s, l) => s + l.montant, 0)
        const kids = [enTete('illiCO travaux — Honoraires', total)]
        honoLignes.forEach((l, i) => kids.push(ligne(`h${i}`, l.libelle, l.date, fmt(l.montant), l.paye ? 'Payé' : 'En attente', l.paye ? '#16a34a' : '#d97706')))
        kids.push(ligneTotal('Total payé', paye, total - paye))
        blocs.push(React.createElement(View, { key: 'honoraires', style: CS.paiementBloc, wrap: false }, ...kids))
      }

      // Bloc 2 — Solde AMO, présenté comme un bloc artisan : l'en-tête porte le TOTAL DÛ
      // (montant final du solde, SANS statut — ce n'est pas une demande), et les factures
      // intermédiaires émises sont listées dessous avec leur statut. Reste = dû − encaissé.
      if (soldeAmoInfo) {
        const reste = soldeAmoInfo.attendu - soldeAmoInfo.encaisse
        const kids = [enTete('illiCO travaux — Solde AMO (honoraires)', soldeAmoInfo.attendu)]
        if (soldeAmoInfo.versements.length === 0) {
          kids.push(React.createElement(View, { key: 'vide', style: CS.paiementLigne },
            React.createElement(Text, { style: [CS.paiementCol, { flex: 1, color: '#9ca3af' }] }, 'Aucune facture émise — solde à venir')))
        } else {
          soldeAmoInfo.versements.forEach((v, i) => kids.push(
            ligne(`v${i}`, v.libelle, v.date, fmt(v.montant), v.paye ? 'Payé' : 'En attente', v.paye ? '#16a34a' : '#d97706')))
        }
        kids.push(ligneTotal('Total encaissé', soldeAmoInfo.encaisse, reste))
        blocs.push(React.createElement(View, { key: 'solde-amo', style: CS.paiementBloc, wrap: false }, ...kids))
      }
    }
  }

  // ── Un bloc par devis ──
  for (const d of devisList) {
    const ttc = toNum(d.montant_ttc)
    const facturesDevis = (factures || [])
      .filter(f => f.devis_id === d.id)
      .sort((a, b) => {
        const da = a.date_paiement ? new Date(a.date_paiement).getTime() : 0
        const db = b.date_paiement ? new Date(b.date_paiement).getTime() : 0
        return da - db
      })

    // Construction des lignes de paiement
    const lignes = []
    let totalPaye = 0

    if (facturesDevis.length > 0) {
      // Option A : les factures sont la source de vérité, on ignore l'acompte suivi_financier
      for (const f of facturesDevis) {
        const mt = toNum(f.montant_ttc)
        const date = f.date_paiement ? new Date(f.date_paiement).toLocaleDateString('fr-FR') : '—'
        const paye = f.statut === 'paye'
        if (paye) totalPaye += mt
        lignes.push({
          libelle: f.libelle || 'Facture',
          date,
          montant: mt,
          paye,
        })
      }
    } else {
      // Pas de factures : on tombe sur suivi_financier pour l'acompte
      const suiviAcompte = (suiviFinancier || []).find(s =>
        s.type_echeance === 'acompte_artisan' &&
        s.devis_id === d.id &&
        s.statut_client === 'regle'
      )
      if (suiviAcompte) {
        const acompteMontant = d.acompte_pourcentage === -1
          ? toNum(d.acompte_montant_fixe)
          : ttc * (toNum(d.acompte_pourcentage ?? 30) / 100)
        const date = suiviAcompte.date_paiement ? new Date(suiviAcompte.date_paiement).toLocaleDateString('fr-FR') : '—'
        totalPaye += acompteMontant
        lignes.push({
          libelle: 'Acompte',
          date,
          montant: acompteMontant,
          paye: true,
        })
      }
    }

    const reste = ttc - totalPaye

    const children = [
      React.createElement(View, { key: 'head', style: CS.paiementHeader },
        React.createElement(Text, { style: CS.paiementHeaderTitle }, d.artisan?.entreprise || '—'),
        React.createElement(Text, { style: CS.paiementHeaderMontant }, `${fmt(ttc)} TTC`),
      ),
    ]

    if (lignes.length === 0) {
      children.push(
        React.createElement(Text, { key: 'empty', style: CS.paiementEmpty }, 'Aucun paiement enregistré')
      )
    } else {
      lignes.forEach((l, i) => {
        children.push(
          React.createElement(View, { key: `l${i}`, style: CS.paiementLigne },
            React.createElement(Text, { style: [CS.paiementCol, { flex: 2.5, color: GRIS }] }, l.libelle),
            React.createElement(Text, { style: [CS.paiementCol, { flex: 1, textAlign: 'right' }] }, l.date),
            React.createElement(Text, { style: [CS.paiementCol, { flex: 1, textAlign: 'right' }] }, fmt(l.montant)),
            React.createElement(Text, { style: [CS.paiementCol, { flex: 1, textAlign: 'right', color: l.paye ? '#16a34a' : '#d97706', fontFamily: 'Roboto-Bold' }] },
              l.paye ? 'Payé' : 'En attente'),
          )
        )
      })
    }

    // Ligne total
    const resteColor = reste > 0 ? '#d97706' : reste < 0 ? '#dc2626' : '#00578e'
    const resteLabel = reste < 0 ? `Trop-perçu : ${fmt(Math.abs(reste))}` : `Reste : ${fmt(reste)}`
    children.push(
      React.createElement(View, { key: 'total', style: CS.paiementTotal },
        React.createElement(Text, { style: [CS.paiementCol, { flex: 2.5, fontFamily: 'Roboto-Bold' }] }, 'Total payé'),
        React.createElement(Text, { style: [CS.paiementCol, { flex: 1 }] }, ''),
        React.createElement(Text, { style: [CS.paiementCol, { flex: 1, textAlign: 'right', fontFamily: 'Roboto-Bold' }] }, fmt(totalPaye)),
        React.createElement(Text, { style: [CS.paiementCol, { flex: 1, textAlign: 'right', color: resteColor, fontFamily: 'Roboto-Bold' }] }, resteLabel),
      )
    )

    blocs.push(
      React.createElement(View, { key: d.id, style: CS.paiementBloc, wrap: false }, ...children)
    )
  }

  if (blocs.length === 0) return null

  return React.createElement(View, { style: { marginTop: 14 } },
    React.createElement(Text, { style: CS.sectionH }, 'Suivi des paiements'),
    ...blocs,
  )
}

// ── Page de garde : template illiCO + overlay texte référente ──
async function makeCoverPage({ nomRef, telRef, agence }) {
  // Charger le template (design illiCO sans les coordonnées)
  const tplBytes = Buffer.from(SEP_PAGE_GARDE, 'base64')
  const tplPdf = await PDFDocument.load(tplBytes)
  const finalCover = await PDFDocument.create()
  const [page] = await finalCover.copyPages(tplPdf, [0])
  finalCover.addPage(page)

  // Polices
  const fontNormal = await finalCover.embedFont(StandardFonts.Helvetica)
  const fontBold   = await finalCover.embedFont(StandardFonts.HelveticaBold)

  const pageW = page.getWidth() // 595
  const bleu  = rgb(0/255, 87/255, 142/255)   // #00578e
  const gris  = rgb(55/255, 65/255, 81/255)    // #374151

  // Lignes de contact — centrées, au-dessus du slogan (y=29)
  const lignes = [
    { text: nomRef,                               font: fontBold,   size: 11, color: bleu },
    { text: `Société ${agence?.societe?.nom_societe || ''}`, font: fontNormal, size: 10, color: gris },
    { text: agence?.adresse || '',                font: fontNormal, size: 10, color: gris },
    { text: `${agence?.code_postal || ''} ${agence?.ville || ''}`.trim(), font: fontNormal, size: 10, color: gris },
    { text: telRef,                               font: fontNormal, size: 10, color: gris },
  ]

  const lineHeight = 17
  const blockHeight = lignes.length * lineHeight
  // Centre de la zone blanche (entre y=55 et y=215) → midY ≈ 135
  const midY = 135
  let y = midY + blockHeight / 2

  for (const { text, font, size, color } of lignes) {
    const textWidth = font.widthOfTextAtSize(text, size)
    const x = (pageW - textWidth) / 2
    page.drawText(text, { x, y, size, font, color })
    y -= lineHeight
  }

  const bytes = await finalCover.save()
  return Buffer.from(bytes)
}

// ── Génère les pages de contenu ──
async function buildContentPDF({ dossier, devis, photos, interventions, factures, suiviFinancier, logo, resumeGenere, anomalies = null, afficherSuivi = true }) {
  const client = dossier.client
  const ref = dossier.referente
  const nomClient = formatNomClient(client, { civilite: true, withRepresentant: true })
  const TYPO = { courtage: 'Courtage', amo: 'AMO', estimo: 'Estimo', merad: 'MERAD', audit_energetique: 'Audit énergétique', studio_jardin: 'Studio de jardin' }
  const nomRef = getNomRef(ref)
  // Fuseau explicite : Vercel tourne en UTC, donc entre minuit et 2 h du matin
  // heure de Paris le document se serait daté de la VEILLE. C'est la mention
  // « établi le » remise au client, elle fait foi. (09/09)
  const dateAuj = new Date().toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })

  const devisAcceptes = (devis || []).filter(d => d.statut === 'accepte')
  const totalHT  = devisAcceptes.reduce((s, d) => s + toNum(d.montant_ht), 0)
  const totalTTC = devisAcceptes.reduce((s, d) => s + toNum(d.montant_ttc), 0)
  const fraisTTC = toNum(dossier.frais_consultation)
  const fraisHT  = fraisTTC / TVA_FRAIS
  const urba     = urbanismeFacture(dossier)
  const isAMO = dossier.typologie === 'amo'
  const photosMaquette = (photos || []).filter(p => p.categorie === 'maquette')

  const acomptesArtisans = devisAcceptes.map(d => {
    const ttc = toNum(d.montant_ttc)
    const pct = toNum(d.acompte_pourcentage ?? 30)
    const montantFixe = toNum(d.acompte_montant_fixe)
    const acompte = pct === -1 ? montantFixe : ttc * (pct / 100)
    const pctLabel = pct === -1 ? '' : ` (${pct}%)`
    const suiviArt = (suiviFinancier || []).find(s => s.type_echeance === 'acompte_artisan' && s.devis_id === d.id)
    const statut = suiviArt?.statut_client === 'regle' ? 'Payé' : 'À régler'
    const couleurStatut = suiviArt?.statut_client === 'regle' ? '#16a34a' : '#d97706'
    return { entreprise: d.artisan?.entreprise || '—', acompte, pctLabel, statut, couleurStatut }
  })
  const totalAcomptes = acomptesArtisans.reduce((s, a) => s + a.acompte, 0)

  const pages = []

  // ── Descriptif du projet ──
  pages.push(
    React.createElement(Page, { key: 'desc', size: 'A4', style: CS.page },
      React.createElement(Hdr, { title: 'Descriptif du projet', sub: `${dossier.reference} — ${nomClient}`, logo }),
      React.createElement(View, null,
        ...[
          ['Référence',          dossier.reference || '—'],
          ['Client',             nomClient],
          client?.adresse ? ['Adresse', client.adresse] : null,
          ['Prestation',         TYPO[dossier.typologie] || dossier.typologie],
          ['Référent',          nomRef],
          dossier.date_demarrage_chantier ? ['Démarrage chantier', new Date(dossier.date_demarrage_chantier).toLocaleDateString('fr-FR')] : null,
          dossier.date_fin_chantier ? ['Fin de chantier', new Date(dossier.date_fin_chantier).toLocaleDateString('fr-FR')] : null,
          ['Document établi le', dateAuj],
        ].filter(Boolean).map(([l, v]) =>
          React.createElement(View, { key: l, style: CS.infoRow },
            React.createElement(Text, { style: CS.infoLabel }, l),
            React.createElement(Text, { style: CS.infoValue }, v),
          )
        ),
      ),
      resumeGenere && React.createElement(View, { style: { marginTop: 12 } },
        React.createElement(Text, { style: CS.sectionH }, 'Résumé du projet'),
        React.createElement(Text, { style: { fontSize: 8.5, lineHeight: 1.6, color: '#374151' } }, resumeGenere),
      ),
      React.createElement(Ftr, { ref: dossier.reference, agenceNom: dossier.agence?.nom }),
    )
  )

  // ── Récapitulatif financier ──
  let rowNum = 0
  pages.push(
    React.createElement(Page, { key: 'recap', size: 'A4', style: CS.page },
      React.createElement(Hdr, { title: 'Récapitulatif financier', sub: `${dossier.reference} — ${nomClient}`, logo }),
      React.createElement(View, { style: CS.tableHdr },
        React.createElement(Text, { style: [CS.th, { width: 18 }] }, ' '),
        React.createElement(Text, { style: [CS.th, { flex: 3 }] }, 'Intervenant'),
        React.createElement(Text, { style: [CS.th, { flex: 4 }] }, 'Description'),
        React.createElement(Text, { style: [CS.th, { flex: 2, textAlign: 'right' }] }, 'Montant HT'),
        React.createElement(Text, { style: [CS.th, { flex: 2, textAlign: 'right' }] }, 'Montant TTC'),
      ),
      fraisTTC > 0 && dossier.frais_statut !== 'offerts' && React.createElement(View, { style: CS.tr },
        React.createElement(Text, { style: [CS.td, { width: 18, color: GRIS }] }, '0'),
        React.createElement(Text, { style: [CS.td, { flex: 3 }] }, 'illiCO travaux'),
        React.createElement(Text, { style: [CS.td, { flex: 4 }] }, 'Frais de consultation'),
        React.createElement(Text, { style: [CS.tdR, { flex: 2 }] }, fmt(fraisHT)),
        React.createElement(Text, { style: [CS.tdRB, { flex: 2 }] }, fmt(fraisTTC)),
      ),
      urba.ttc > 0 && React.createElement(View, { style: CS.tr },
        React.createElement(Text, { style: [CS.td, { width: 18, color: GRIS }] }, '0'),
        React.createElement(Text, { style: [CS.td, { flex: 3 }] }, 'illiCO travaux'),
        React.createElement(Text, { style: [CS.td, { flex: 4 }] }, 'Dossier urbanisme'),
        React.createElement(Text, { style: [CS.tdR, { flex: 2 }] }, fmt(urba.ht)),
        React.createElement(Text, { style: [CS.tdRB, { flex: 2 }] }, fmt(urba.ttc)),
      ),
      ...devisAcceptes.map(d => {
        const n = ++rowNum
        return React.createElement(View, { key: d.id, style: n % 2 === 0 ? CS.tr : CS.trAlt },
          React.createElement(Text, { style: [CS.td, { width: 18, color: GRIS }] }, String(n)),
          React.createElement(Text, { style: [CS.td, { flex: 3 }] }, d.artisan?.entreprise || '—'),
          React.createElement(Text, { style: [CS.td, { flex: 4, color: GRIS }] }, d.notes || '—'),
          React.createElement(Text, { style: [CS.tdR, { flex: 2 }] }, fmt(d.montant_ht)),
          React.createElement(Text, { style: [CS.tdRB, { flex: 2 }] }, fmt(d.montant_ttc)),
        )
      }),
      React.createElement(View, { style: CS.trSub },
        React.createElement(Text, { style: [CS.tdB, { width: 18 }] }, ' '),
        React.createElement(Text, { style: [CS.tdB, { flex: 9 }] }, 'Total HT'),
        React.createElement(Text, { style: [CS.tdRB, { flex: 2, color: BLEU }] }, fmt(totalHT + fraisHT + urba.ht)),
        React.createElement(Text, { style: { flex: 2 } }, ''),
      ),
      React.createElement(View, { style: CS.trTotal },
        React.createElement(Text, { style: [CS.tdW, { width: 18 }] }, ' '),
        React.createElement(Text, { style: [CS.tdWB, { flex: 9 }] }, 'Total TTC'),
        React.createElement(Text, { style: { flex: 2 } }, ''),
        React.createElement(Text, { style: [CS.tdRWB, { flex: 2 }] }, fmt(totalTTC + fraisTTC + urba.ttc)),
      ),
      // Acomptes artisans avec statut Payé / À régler
      acomptesArtisans.length > 0 && React.createElement(View, { style: { marginTop: 6 } },
        React.createElement(Text, { style: CS.sectionH }, 'Acomptes entreprises'),
        ...acomptesArtisans.map((a, i) =>
          React.createElement(View, { key: i, style: CS.infoRow },
            React.createElement(Text, { style: [CS.infoLabel, { flex: 1 }] }, `${a.entreprise}${a.pctLabel}`),
            React.createElement(Text, { style: { fontSize: 7.5, color: a.couleurStatut, fontFamily: 'Roboto-Bold', width: 54, textAlign: 'center' } }, a.statut),
            React.createElement(Text, { style: [CS.infoValue, { width: 72, textAlign: 'right' }] }, fmt(a.acompte)),
          )
        ),
        React.createElement(View, { style: [CS.infoRow, { backgroundColor: '#ddeef8', paddingHorizontal: 4, borderRadius: 3 }] },
          React.createElement(Text, { style: [CS.tdB, { flex: 1 }] }, 'Total acomptes artisans'),
          React.createElement(Text, { style: [CS.tdRB, { color: BLEU, fontSize: 9 }] }, fmt(totalAcomptes)),
        ),
      ),
      // Honoraires — composant partagé (source unique, branché finance.js)
      React.createElement(RecapHonoraires, { dossier, devis, suiviFinancier, preview: false }),
      React.createElement(Ftr, { ref: dossier.reference, agenceNom: dossier.agence?.nom }),
    )
  )

  // ── Suivi des paiements (page séparée) ──
  // ⚠️ `afficherSuivi` DOIT valoir la même chose ici et dans buildDossierSuivi : cette
  // page est copiée par index. En pousser une que l'appelant ne consomme pas décalerait
  // toutes les suivantes — les photos se retrouveraient à la place du planning.
  if (afficherSuivi) {
    pages.push(
      React.createElement(Page, { key: 'suivi-paiements', size: 'A4', style: CS.page },
        React.createElement(Hdr, { title: 'Suivi des paiements', sub: `${dossier.reference} — ${nomClient}`, logo }),
        buildSuiviPaiementsSection({ devisList: devisAcceptes, factures, suiviFinancier, dossier, anomalies }),
        React.createElement(Ftr, { ref: dossier.reference, agenceNom: dossier.agence?.nom }),
      )
    )
  }

  // ── Planning (AMO) ──
  if (isAMO && (interventions || []).length > 0) {
    pages.push(
      React.createElement(Page, { key: 'plan', size: 'A4', style: CS.page },
        React.createElement(Hdr, { title: 'Planning des interventions', sub: `${dossier.reference} — ${nomClient}`, logo }),
        React.createElement(View, { style: CS.tableHdr },
          React.createElement(Text, { style: [CS.th, { flex: 3 }] }, 'Artisan'),
          React.createElement(Text, { style: [CS.th, { flex: 2 }] }, 'Type'),
          React.createElement(Text, { style: [CS.th, { flex: 4, textAlign: 'center' }] }, 'Période'),
        ),
        ...(interventions || []).map((i, idx) => React.createElement(View, { key: i.id, style: idx % 2 === 0 ? CS.tr : CS.trAlt },
          React.createElement(Text, { style: [CS.tdB, { flex: 3 }] }, i.artisan?.entreprise || '—'),
          React.createElement(Text, { style: [CS.td, { flex: 2 }] }, i.type_intervention === 'periode' ? 'Période' : 'Jours spécifiques'),
          React.createElement(Text, { style: [CS.td, { flex: 4, textAlign: 'center' }] },
            i.type_intervention === 'periode'
              ? `${i.date_debut ? new Date(i.date_debut).toLocaleDateString('fr-FR') : '?'} → ${i.date_fin ? new Date(i.date_fin).toLocaleDateString('fr-FR') : '?'}`
              : `${(i.jours_specifiques || []).slice(0, 4).map(j => new Date(j).toLocaleDateString('fr-FR')).join(', ')}${(i.jours_specifiques || []).length > 4 ? '…' : ''}`
          ),
        )),
        React.createElement(Text, { style: { fontSize: 7, color: GRIS, fontFamily: 'Roboto-Italic', marginTop: 14, lineHeight: 1.4 } },
          "Ce planning est communiqué à titre purement indicatif et ne possède aucune valeur contractuelle.",
        ),
        React.createElement(Ftr, { ref: dossier.reference, agenceNom: dossier.agence?.nom }),
      )
    )
  }

  // ── Photos maquette ──
  if (photosMaquette.length > 0) {
    for (let i = 0; i < photosMaquette.length; i += 2) {
      const chunk = photosMaquette.slice(i, i + 2)
      pages.push(
        React.createElement(Page, { key: `maq-${i}`, size: 'A4', style: CS.page },
          React.createElement(Hdr, { title: 'Illustrations & vues 3D', sub: `${dossier.reference} — ${nomClient}`, logo }),
          React.createElement(View, { style: { flexDirection: 'column', flex: 1, justifyContent: 'space-between', paddingBottom: 40 } },
            ...chunk.filter(p => p.base64).map(ph =>
              React.createElement(View, { key: ph.id, style: { flex: 1, marginVertical: 4 } },
                React.createElement(PdfImage, { src: ph.base64, style: { width: '100%', height: '100%', objectFit: 'contain' } }),
              )
            ),
          ),
          React.createElement(Text, { style: { position: 'absolute', bottom: 40, left: 38, right: 38, fontSize: 7, color: GRIS, fontFamily: 'Roboto-Italic', lineHeight: 1.4 } },
            "Les illustrations graphiques reproduites sont des illustrations commerciales qui ne peuvent servir de base à la réalisation du chantier.",
          ),
          React.createElement(Ftr, { ref: dossier.reference, agenceNom: dossier.agence?.nom }),
        )
      )
    }
  }

  return renderToBuffer(React.createElement(Document, null, ...pages))
}

// ── Génère un résumé IA du projet via l'API Anthropic ──
//
// CHANGEMENT DU 03/09 (demande d'Anne-Lise) : le résumé s'appuie désormais sur TOUS les
// comptes rendus du dossier, plus seulement sur celui de la première visite. Un dossier
// de restitution se remet en fin de chantier — le résumé doit raconter le projet tel
// qu'il s'est déroulé, pas tel qu'il avait été envisagé au premier rendez-vous. Les
// comptes rendus arrivent dans leur ordre chronologique, chacun étiqueté de son type de
// visite, pour que le modèle puisse lire le déroulé.
async function generateResumeProjet({ comptesRendus, description, devisNotes, isPreSignature = false }) {
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) return null

  const parts = []
  if (description) parts.push(`Description du projet : ${description}`)

  for (const cr of (comptesRendus || []).filter(c => c?.contenu_final)) {
    const etiquette = cr.type_visite
      ? `Compte rendu de visite (${String(cr.type_visite).toUpperCase()})`
      : 'Compte rendu de visite'
    parts.push(`${etiquette} :\n${cr.contenu_final}`)
  }

  const notes = (devisNotes || []).filter(Boolean)
  if (notes.length > 0) parts.push(`Descriptions des devis artisans :\n- ${notes.join('\n- ')}`)

  if (parts.length === 0) return null

  // Le TEMPS du récit dépend du stade, et ce n'était pas dit au modèle avant le 16/09.
  //
  // Les comptes rendus racontent des visites passées : sans consigne, le modèle en déduit
  // que les travaux ont eu lieu et rédige au passé composé. Sur le dossier 2026-AM-007,
  // en pleine présentation de devis, le résumé annonçait au client que son extension
  // « a permis de créer un véritable espace de vie » et que les travaux « ont été
  // coordonnés » — alors que rien n'était signé. C'est une promesse écrite, sur un
  // document remis au client, pour des travaux qui n'ont pas commencé.
  const consigneStade = isPreSignature
    ? `STADE DU DOSSIER — PRÉSENTATION DES DEVIS. Aucun devis de travaux n'est signé à ce jour : les travaux ne sont ni commencés, ni engagés. Seules des études préalables ont pu être réalisées. Rédige donc au PRÉSENT et au FUTUR, en décrivant le projet ENVISAGÉ et les travaux PRÉVUS. N'écris JAMAIS qu'un ouvrage a été réalisé, créé, installé, posé ou coordonné, et n'emploie aucune formule laissant entendre que le chantier est fait ou en cours.`
    : `STADE DU DOSSIER — TRAVAUX ENGAGÉS. Les devis sont signés. Tu peux décrire au passé ce qui a été réalisé, et au présent ou au futur ce qui reste à faire, en te réglant sur ce que disent les comptes rendus.`

  const prompt = `Tu es un assistant pour illiCO travaux, une société de courtage en travaux et assistance à maîtrise d'ouvrage dans le bâtiment.
  À partir des éléments ci-dessous, rédige un résumé professionnel et synthétique du projet de rénovation. Les comptes rendus sont donnés dans l'ordre chronologique : appuie-toi sur l'ensemble du déroulé, et non sur la seule première visite. Le résumé doit être clair, fluide, en français, sans bullet points, en 3 à 5 phrases maximum. Ne mentionne pas les artisans ni les montants. Parle du projet du point de vue du client.

${consigneStade}

CONTRAINTE DE FORME : réponds UNIQUEMENT par le texte du résumé. Pas de titre, pas de markdown, pas de dièse, pas d'astérisque, pas de mention du numéro de dossier — ce texte est inséré dans un document qui porte déjà son titre.

${parts.join('\n\n')}

Résumé :`

  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 500,
        messages: [{ role: 'user', content: prompt }],
      }),
    })
    if (!response.ok) return null
    const data = await response.json()
    return nettoyerResume(data.content?.[0]?.text) || null
  } catch {
    return null
  }
}

// Le résumé est inséré tel quel dans un PDF, qui ne sait pas lire le markdown.
//
// CONSTATÉ LE 09/09 sur le dossier 2026-CT-044 : sous le titre « Résumé du projet »
// s'affichait, en toutes lettres, « # Résumé du projet de rénovation - Dossier
// 2026-CT-044 ». Le modèle avait ajouté un titre en markdown ; le dièse et le titre
// étaient imprimés littéralement, en double du titre de section juste au-dessus.
//
// Deux garde-fous plutôt qu'un : la consigne demande de ne pas mettre de titre, et ce
// nettoyage retire ce qui passerait quand même. Une consigne n'est pas une garantie.
export function nettoyerResume(texte) {
  if (!texte) return null
  const nettoye = String(texte)
    .split('\n')
    // Une ligne de titre markdown (« # … ») n'a rien à faire ici : la section porte
    // déjà son titre.
    .filter(l => !/^\s{0,3}#{1,6}\s/.test(l))
    .join('\n')
    .replace(/\*\*(.+?)\*\*/g, '$1')     // gras
    .replace(/__(.+?)__/g, '$1')
    .replace(/(^|[^\w*])\*([^*\n]+?)\*(?![\w*])/g, '$1$2')   // italique
    .replace(/^\s*[-–—]\s+/gm, '')       // puces résiduelles
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return nettoye || null
}

// ── Télécharger un PDF depuis Supabase Storage ──
//
// R16 — CE QUI A CHANGÉ LE 03/09. Cette fonction rendait `null` sur toute erreur, et
// l'appelant se contentait de ne rien ajouter. Douze pièces en dépendent : devis signés,
// factures artisans, PV de réception, factures d'honoraires, qualifications, fiches
// techniques, Kbis et ATTESTATIONS DÉCENNALES des artisans, Kbis et RIB du franchisé.
// Un incident de stockage, un chemin périmé ou un PDF illisible faisait disparaître la
// pièce ; le dossier s'assemblait, se nommait correctement, et partait au client sans
// l'attestation décennale de son maçon.
//
// Elle rend toujours `null` — un document incomplet vaut mieux que pas de document du
// tout — mais elle INSCRIT désormais la pièce manquante dans `anomalies`. La route s'en
// sert pour deux choses : ne PAS mettre ce document en cache (sinon l'incident devient
// permanent), et prévenir l'utilisateur.
async function downloadPDF(supabaseAdmin, bucket, path, anomalies = null, libelle = null) {
  try {
    const { data, error } = await supabaseAdmin.storage.from(bucket).download(path)
    if (error || !data) {
      if (anomalies) anomalies.push(libelle || `pièce introuvable (${path})`)
      return null
    }
    return Buffer.from(await data.arrayBuffer())
  } catch {
    if (anomalies) anomalies.push(libelle || `pièce illisible (${path})`)
    return null
  }
}

// ── DOSSIER R3 (présentation devis avant signature) ──
// Génère la page récap du R3 : tableau devis reçus + acomptes + honoraires + TOTAL PROJET
// Simulation "si tu signes tout"
async function buildR3ContentPDF({ dossier, devisR3, logo, resumeGenere }) {
  const client = dossier.client
  const ref = dossier.referente
  const nomClient = formatNomClient(client, { civilite: true, withRepresentant: true })
  const TYPO = { courtage: 'Courtage', amo: 'AMO', estimo: 'Estimo', merad: 'MERAD', audit_energetique: 'Audit énergétique', studio_jardin: 'Studio de jardin' }
  const nomRef = getNomRef(ref)
  // Fuseau explicite : Vercel tourne en UTC, donc entre minuit et 2 h du matin
  // heure de Paris le document se serait daté de la VEILLE. C'est la mention
  // « établi le » remise au client, elle fait foi. (09/09)
  const dateAuj = new Date().toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })

  const totalHT  = devisR3.reduce((s, d) => s + toNum(d.montant_ht), 0)
  const totalTTC = devisR3.reduce((s, d) => s + toNum(d.montant_ttc), 0)
  const fraisTTC = toNum(dossier.frais_consultation)
  const fraisHT  = fraisTTC / TVA_FRAIS
  const urba     = urbanismeFacture(dossier)

  let rowNum = 0
  const showFrais = fraisTTC > 0 && dossier.frais_statut !== 'offerts'

  const pages = [
    // ── Descriptif du projet ──
    React.createElement(Page, { key: 'desc', size: 'A4', style: CS.page },
      React.createElement(Hdr, { title: 'Descriptif du projet', sub: `${dossier.reference} — ${nomClient}`, logo }),
      React.createElement(View, null,
        ...[
          ['Référence',          dossier.reference || '—'],
          ['Client',             nomClient],
          client?.adresse ? ['Adresse', client.adresse] : null,
          ['Prestation',         TYPO[dossier.typologie] || dossier.typologie],
          ['Référent',          nomRef],
          ['Document établi le', dateAuj],
        ].filter(Boolean).map(([l, v]) =>
          React.createElement(View, { key: l, style: CS.infoRow },
            React.createElement(Text, { style: CS.infoLabel }, l),
            React.createElement(Text, { style: CS.infoValue }, v),
          )
        ),
      ),
      resumeGenere && React.createElement(View, { style: { marginTop: 12 } },
        React.createElement(Text, { style: CS.sectionH }, 'Résumé du projet'),
        React.createElement(Text, { style: { fontSize: 8.5, lineHeight: 1.6, color: '#374151' } }, resumeGenere),
      ),
      React.createElement(Text, { style: { fontSize: 7, color: GRIS, fontFamily: 'Roboto-Italic', marginTop: 16, lineHeight: 1.4 } },
        "Ce document présente l'ensemble des devis reçus et signés pour votre projet. Les devis signés sont déjà engagés ; les devis à valider constituent une simulation sous réserve de signature.",
      ),
      React.createElement(Ftr, { ref: dossier.reference, agenceNom: dossier.agence?.nom }),
    ),
    // ── Récapitulatif financier (simulation) ──
    React.createElement(Page, { key: 'recap', size: 'A4', style: CS.page },
      React.createElement(Hdr, { title: 'Récapitulatif financier', sub: `${dossier.reference} — ${nomClient}`, logo }),
      React.createElement(Text, { style: { fontSize: 7.5, color: '#f37f2b', fontFamily: 'Roboto-Italic', marginBottom: 5 } },
        "Vue globale — devis signés (engagés) et devis à valider. Les montants définitifs dépendent de la signature des devis en attente.",
      ),
      React.createElement(View, { style: CS.tableHdr },
        React.createElement(Text, { style: [CS.th, { width: 18 }] }, ' '),
        React.createElement(Text, { style: [CS.th, { flex: 3 }] }, 'Intervenant'),
        React.createElement(Text, { style: [CS.th, { flex: 3 }] }, 'Description'),
        React.createElement(Text, { style: [CS.th, { flex: 1.3, textAlign: 'center' }] }, 'Statut'),
        React.createElement(Text, { style: [CS.th, { flex: 2, textAlign: 'right' }] }, 'Montant HT'),
        React.createElement(Text, { style: [CS.th, { flex: 2, textAlign: 'right' }] }, 'Montant TTC'),
      ),
      showFrais && React.createElement(View, { style: CS.tr },
        React.createElement(Text, { style: [CS.td, { width: 18, color: GRIS }] }, '0'),
        React.createElement(Text, { style: [CS.td, { flex: 3 }] }, 'illiCO travaux'),
        React.createElement(Text, { style: [CS.td, { flex: 3 }] }, 'Frais de consultation'),
        React.createElement(Text, { style: [CS.td, { flex: 1.3, textAlign: 'center', color: GRIS }] }, '—'),
        React.createElement(Text, { style: [CS.tdR, { flex: 2 }] }, fmt(fraisHT)),
        React.createElement(Text, { style: [CS.tdRB, { flex: 2 }] }, fmt(fraisTTC)),
      ),
      urba.ttc > 0 && React.createElement(View, { style: CS.tr },
        React.createElement(Text, { style: [CS.td, { width: 18, color: GRIS }] }, '0'),
        React.createElement(Text, { style: [CS.td, { flex: 3 }] }, 'illiCO travaux'),
        React.createElement(Text, { style: [CS.td, { flex: 3 }] }, 'Dossier urbanisme'),
        React.createElement(Text, { style: [CS.td, { flex: 1.3, textAlign: 'center', color: GRIS }] }, '—'),
        React.createElement(Text, { style: [CS.tdR, { flex: 2 }] }, fmt(urba.ht)),
        React.createElement(Text, { style: [CS.tdRB, { flex: 2 }] }, fmt(urba.ttc)),
      ),
      ...devisR3.map(d => {
        const n = ++rowNum
        const estSigne = d.statut === 'accepte'
        return React.createElement(View, { key: d.id, style: n % 2 === 0 ? CS.tr : CS.trAlt },
          React.createElement(Text, { style: [CS.td, { width: 18, color: GRIS }] }, String(n)),
          React.createElement(Text, { style: [CS.td, { flex: 3 }] }, d.artisan?.entreprise || '—'),
          React.createElement(Text, { style: [CS.td, { flex: 3, color: GRIS }] }, d.notes || '—'),
          React.createElement(Text, { style: [CS.td, { flex: 1.3, textAlign: 'center', color: estSigne ? '#16a34a' : '#d97706', fontFamily: 'Roboto-Bold' }] },
            estSigne ? 'Signé' : 'À valider'),
          React.createElement(Text, { style: [CS.tdR, { flex: 2 }] }, fmt(d.montant_ht)),
          React.createElement(Text, { style: [CS.tdRB, { flex: 2 }] }, fmt(d.montant_ttc)),
        )
      }),
      React.createElement(View, { style: CS.trSub },
        React.createElement(Text, { style: [CS.tdB, { width: 18 }] }, ' '),
        React.createElement(Text, { style: [CS.tdB, { flex: 7.3 }] }, 'Total HT'),
        React.createElement(Text, { style: [CS.tdRB, { flex: 2, color: BLEU }] }, fmt(totalHT + (showFrais ? fraisHT : 0) + urba.ht)),
        React.createElement(Text, { style: { flex: 2 } }, ''),
      ),
      React.createElement(View, { style: CS.trTotal },
        React.createElement(Text, { style: [CS.tdW, { width: 18 }] }, ' '),
        React.createElement(Text, { style: [CS.tdWB, { flex: 7.3 }] }, 'Total TTC'),
        React.createElement(Text, { style: { flex: 2 } }, ''),
        React.createElement(Text, { style: [CS.tdRWB, { flex: 2 }] }, fmt(totalTTC + (showFrais ? fraisTTC : 0) + urba.ttc)),
      ),
      // Acomptes (simulation)
      devisR3.length > 0 && React.createElement(View, { style: { marginTop: 14 } },
        React.createElement(Text, { style: CS.sectionH }, 'Acomptes entreprises'),
        ...devisR3.map(d => {
          const ttc = toNum(d.montant_ttc)
          const acompte = d.acompte_pourcentage === -1 ? toNum(d.acompte_montant_fixe) : ttc * (toNum(d.acompte_pourcentage ?? 30) / 100)
          const pct = d.acompte_pourcentage === -1 ? '' : ` (${d.acompte_pourcentage ?? 30}%)`
          return React.createElement(View, { key: d.id, style: CS.sumRow },
            React.createElement(Text, { style: CS.sumLabel }, `${d.artisan?.entreprise || '—'}${pct}`),
            React.createElement(Text, { style: CS.sumValue }, fmt(acompte)),
          )
        }),
        React.createElement(View, { style: CS.trSub },
          React.createElement(Text, { style: [CS.tdB, { flex: 1 }] }, 'Total acomptes artisans'),
          React.createElement(Text, { style: [CS.tdRB, { color: BLEU }] }, fmt(
            devisR3.reduce((sum, d) => {
              const ttc = toNum(d.montant_ttc)
              const acompte = d.acompte_pourcentage === -1 ? toNum(d.acompte_montant_fixe) : ttc * (toNum(d.acompte_pourcentage ?? 30) / 100)
              return sum + acompte
            }, 0)
          )),
        ),
      ),
      // Honoraires — composant partagé (source unique, branché finance.js)
      React.createElement(RecapHonoraires, { dossier, devis: devisR3, preview: true }),
      React.createElement(Ftr, { ref: dossier.reference, agenceNom: dossier.agence?.nom }),
    ),
  ]

  return renderToBuffer(React.createElement(Document, null, ...pages))
}

// ── DOSSIER DE SUIVI (fusion R3 + Restitution selon statut) ──
// Génère un dossier adaptatif selon l'avancement du dossier :
//   - Phase avant signature (devis_en_attente, devis_a_modifier…) → style R3 : devis reçus + récap
//   - en_cours_chantier → devis signés + KBIS/assurances + FT
//   - termine → restitution complète avec photos, planning, etc.
export async function buildDossierSuivi({ dossier, devis, photos, interventions, fichesTech, docsRestitution, factures, suiviFinancier, adminFranchise, logo, supabaseAdmin }) {
  // Collecteur des pièces qui n'ont pas pu être intégrées (R16) et des calculs qui ont
  // échoué (R18). Rendu à l'appelant avec le PDF : la route s'en sert pour refuser de
  // mettre un document incomplet en cache, et pour prévenir l'utilisateur.
  const anomalies = []
  const statut = dossier.statut || 'en_cours_chantier'
  const isTermine = statut === 'termine'
  const isAMO = dossier.typologie === 'amo'

  // ─────────────────────────────────────────────────────────────────────────
  // LE STADE SE DÉDUIT DES DEVIS — correction du 09/09
  //
  // Ce test lisait `dossier.statut` et le comparait à
  // ['a_contacter','a_relancer','devis_en_attente','devis_a_modifier'].
  // Or la contrainte `dossiers_statut_manuel_check` n'autorise QUE trois valeurs dans
  // cette colonne : NULL, 'annule' et 'termine'. Vérifié en base le 09/09 : 33 dossiers
  // à NULL, 8 annulés, 9 terminés — et pas une seule des quatre valeurs testées.
  //
  // `isPreSignature` était donc TOUJOURS faux, et tout ce qui en dépendait n'a jamais
  // fonctionné : `buildR3ContentPDF`, cent vingt lignes écrites pour la présentation des
  // devis, n'a jamais été exécuté une seule fois en production.
  //
  // Ce que ça produisait, constaté sur le dossier 2026-CT-044 (trois devis reçus,
  // 52 585 € au total, aucun signé) :
  //   · le récapitulatif financier n'affichait QUE les frais de consultation, parce
  //     qu'il se limitait aux devis acceptés — les 52 585 € étaient invisibles ;
  //   · le suivi des paiements était joint alors que rien n'est signé ;
  //   · le séparateur « KBIS - Assurances » était suivi directement du RIB de la
  //     franchise, sans un seul document d'artisan.
  //
  // La règle est désormais celle du métier, dite par Anne-Lise : tant qu'aucun devis
  // n'est signé, on est en présentation de devis. Un dossier terminé reste post-signature
  // quoi qu'il arrive.
  // ═══════════════════════════════════════════════════════════════════════════════════
  // AFFINÉ LE 16/09 — un devis signé ne suffit pas à quitter la présentation.
  //
  // La règle précédente (« au moins un devis accepté → post-signature ») se trompait sur
  // tous les dossiers AMO, et pour une raison de métier : le bureau d'étude ou
  // l'architecte est TOUJOURS signé en amont, des mois avant les entreprises. Dès que son
  // devis passait à « accepté », le dossier basculait en post-signature alors qu'on était
  // encore en train de présenter les devis de travaux au client.
  //
  // Constaté sur le dossier 2026-AM-007 : BETATEC (bureau d'étude structure, 1 500 € HT,
  // signé le 03/06) était le seul devis accepté, face à SIX devis reçus totalisant
  // 34 714 € HT. Le document produit était faux sur trois plans à la fois —
  //   · le récapitulatif financier n'affichait que les frais de consultation et le BET,
  //     les 34 714 € des devis présentés en annexe n'apparaissant nulle part ;
  //   · la section « KBIS - Assurances » ne contenait que le RIB de la franchise : les
  //     Kbis et décennales des quatre entreprises qui les avaient déposés étaient exclus,
  //     alors que c'est précisément sur ces pièces que le client choisit ;
  //   · le résumé du projet était rédigé au passé, comme des travaux achevés.
  //
  // RÈGLE POSÉE PAR ANNE-LISE (16/09), qui est celle du métier :
  //   « Tant qu'on a des devis en reçus il faut rester sur la première version. Un devis
  //     signé sur plusieurs reçus c'est toujours avant signature, car un BET ou architecte
  //     est toujours signé en amont. »
  //
  // Donc : il reste au moins un devis EN ATTENTE → on est en présentation, quel que soit
  // le nombre de devis déjà signés. Un dossier terminé reste post-signature quoi qu'il
  // arrive.
  //
  // GARDE-FOU : LE DÉMARRAGE DU CHANTIER FERME LA PRÉSENTATION.
  //
  // Sans lui, un devis resté en « reçu » sur un chantier en cours ramenait tout le
  // dossier en présentation : plus de suivi des paiements, plus de factures, plus de PV.
  // Ce n'est pas théorique — deux cas le produisent pour de bon :
  //   · un devis oublié, qui ne se fera pas et qu'on n'a pas coché « refusé » ;
  //   · des TRAVAUX SUPPLÉMENTAIRES, devis parfaitement légitime reçu APRÈS le démarrage,
  //     qui n'a aucune raison de faire reculer le dossier d'un stade.
  //
  // La date de démarrage tranche les deux d'un coup : une fois le chantier commencé, on
  // n'est plus en présentation, quoi qu'il reste en attente. `date_demarrage_chantier_manuel`
  // prime sur la date calculée, comme partout ailleurs dans l'application.
  //
  // CE QUE JE N'AI PAS FAIT, ET POURQUOI. L'autre piste envisagée était de traiter un
  // « reçu » comme un « refusé » après le démarrage. Écartée : elle ferait DISPARAÎTRE
  // des annexes un devis de travaux supplémentaires en cours de négociation, alors que
  // c'est justement un document que le client doit avoir sous les yeux. Avec le
  // garde-fou ci-dessus, ce devis reste imprimé (il est dans `devisR3`) mais n'entre pas
  // dans le récapitulatif financier tant qu'il n'est pas signé — ce qui est le bon
  // traitement : un TS non signé n'est pas une dépense engagée.
  //
  // Distinguer un TS d'un devis oublié demanderait un champ « type » sur le devis, qui
  // n'existe pas en base à ce jour. Le garde-fou s'en passe.
  // ═══════════════════════════════════════════════════════════════════════════════════
  const aDevisSigne = (devis || []).some(d => d.statut === 'accepte')
  const aDevisEnAttente = (devis || []).some(d => d.statut === 'recu')
  const dateDemarrage = dossier.date_demarrage_chantier_manuel || dossier.date_demarrage_chantier
  const chantierDemarre = !!dateDemarrage && new Date(dateDemarrage) <= new Date()
  const isPreSignature = !isTermine && !chantierDemarre && (aDevisEnAttente || !aDevisSigne)

  // Filtrage devis selon le stade
  const devisR3 = (devis || []).filter(d => d.statut === 'recu' || d.statut === 'accepte')
  const devisAcceptes = (devis || []).filter(d => d.statut === 'accepte')
  const devisActifs = isPreSignature ? devisR3 : devisAcceptes

  const photosMaquette = (photos || []).filter(p => p.categorie === 'maquette')
  const hasFichesTech = (fichesTech || []).length > 0
  // Qualifications (Qualibat, RGE) : même raisonnement que les Kbis et les décennales.
  // Le client choisit une entreprise au moment où on lui présente les devis — c'est là
  // qu'il doit pouvoir vérifier ses qualifications, pas après avoir signé. (09/09)
  //
  // `devisR3` et non `devisActifs` : les pièces des entreprises doivent suivre les devis
  // RÉELLEMENT IMPRIMÉS dans ce document, et les pages de devis, elles, bouclent sur
  // `devisR3` aux deux stades. Les deux listes coïncident presque toujours depuis la
  // règle du 16/09 ; elles divergent encore sur un dossier TERMINÉ qui garderait un devis
  // en attente. Aligner ici ferme définitivement l'écart. (16/09)
  const hasQualif = devisR3.some(d => d.artisan?.qualification_url)

  // Factures honoraires (CTP→client) : à embarquer dans le bloc Factures, pas
  // dans le bloc générique « autres documents ». categorie='facture_honoraire'.
  const facturesHonoraires = (docsRestitution || []).filter(d => d.categorie === 'facture_honoraire')
  const autresDocs = (docsRestitution || []).filter(d => d.categorie !== 'facture_honoraire')

  // Documents « Illustrations & vues 3D » : détectés par le NOM de fichier
  // (plan/plans, vue/vues, coupe/coupes, 3D). Cochés dans_restitution → ils vont
  // dans la section Illustrations plutôt que dans le bloc « autres documents ».
  // Match par MOT ENTIER (« plan_rdc.pdf » ✓ mais « planning.pdf » ✗) + motif « 3d ».
  const MOTS_ILLU = new Set(['plan', 'plans', 'vue', 'vues', 'coupe', 'coupes'])
  const estIllustration = (d) => {
    const n = (d.nom || '').toLowerCase()
    if (n.includes('3d')) return true
    return n.split(/[^a-z0-9]+/).some(t => MOTS_ILLU.has(t))
  }
  const docsIllustration = autresDocs.filter(estIllustration)
  // PV de réception (categorie 'pv_reception') : sortis du bloc « autres documents »
  // (fin de PDF) pour être insérés dans la section Devis / Factures / PV, à côté du devis
  // de l'artisan concerné. Suivi des PV déjà placés pour éviter les doublons.
  const autresDocsRest = autresDocs.filter(d => !estIllustration(d))

  const loadSep = async (b64) => PDFDocument.load(Buffer.from(b64, 'base64'))
  const [sepDescriptif, sepIllustrations, sepRecap, sepDevis, sepPlanning, sepRefs, sepKbis, sepQualification] = await Promise.all([
    loadSep(SEP_DESCRIPTIF), loadSep(SEP_ILLUSTRATIONS), loadSep(SEP_RECAP),
    loadSep(SEP_DEVIS), loadSep(SEP_PLANNING), loadSep(SEP_REFS),
    loadSep(SEP_KBIS), loadSep(SEP_QUALIFICATION),
  ])

  // Charger TOUS les comptes rendus, dans l'ordre chronologique (03/09 : le résumé ne
  // s'appuie plus sur le seul R1). Ces mêmes lignes entrent dans l'empreinte du cache,
  // côté route — sans quoi corriger un compte rendu ne rafraîchirait pas le dossier.
  const { data: crsData } = await supabaseAdmin.from('comptes_rendus')
    .select('id, type_visite, contenu_final').eq('dossier_id', dossier.id).order('created_at')

  // Générer le résumé IA
  const devisNotes = (devisActifs || []).map(d => d.notes).filter(Boolean)
  const resumeGenere = await generateResumeProjet({
    comptesRendus: crsData || [], description: dossier.description, devisNotes,
    isPreSignature,   // le temps du récit suit le stade — voir generateResumeProjet
  })

  // Générer les pages de contenu (descriptif + récap)
  // ── Faut-il une page « Suivi des paiements » ? ──
  //
  // « Un suivi financier pour juste les frais de consultation, c'est chiant » (09/09) —
  // et c'est juste : une page entière, avec son titre et son en-tête, pour une seule
  // ligne de 150 € déjà réglée, n'apprend rien au client et allonge le dossier.
  //
  // Elle n'apparaît donc que s'il y a autre chose à suivre : une échéance qui n'est pas
  // les frais, une facture d'artisan, ou un devis signé — donc des acomptes à venir.
  const suiviHorsFrais = (suiviFinancier || []).some(s => s?.type_echeance !== 'frais_consultation')
  const afficherSuivi = !isPreSignature
    && (suiviHorsFrais || (factures || []).length > 0 || devisAcceptes.length > 0)

  const contentBuffer = isPreSignature
    ? await buildR3ContentPDF({ dossier, devisR3: devisActifs, logo, resumeGenere })
    : await buildContentPDF({ dossier, devis: devisActifs, photos, interventions, factures, suiviFinancier, logo, resumeGenere, anomalies, afficherSuivi })
  const contentPdf = await PDFDocument.load(contentBuffer)

  const final = await PDFDocument.create()
  let cIdx = 0

  const addSep = async (sepPdf) => {
    const [p] = await final.copyPages(sepPdf, [0])
    final.addPage(p)
  }
  // `n` pages de contenu, et jamais au-delà de ce que le document contient.
  //
  // ⚠️ CORRIGÉ LE 16/09. Cette fonction copiait UNE page par appel, en supposant que
  // chaque section du document de contenu tient sur exactement une page. Le
  // récapitulatif financier ne tient pas cette promesse : dès qu'il y a assez de devis,
  // @react-pdf le fait déborder sur une deuxième page — et cette page-là n'était jamais
  // copiée. Elle était produite, puis jetée.
  //
  // Constaté sur 2026-AM-007 : le pied de page du contenu annonçait « 2 / 3 » alors que
  // le dossier final ne portait que deux pages de contenu. La troisième — celle qui
  // portait le TOTAL CHANTIER si AMO au tarif remisé, donc le chiffre que le client
  // regarde — manquait au document remis.
  const addContent = async (n = 1) => {
    for (let i = 0; i < n && cIdx < contentPdf.getPageCount(); i++) {
      const [p] = await final.copyPages(contentPdf, [cIdx++])
      final.addPage(p)
    }
  }
  // `buf` nul = le téléchargement a déjà inscrit l'anomalie. Ici on n'inscrit que
  // l'échec de FUSION : la pièce existe mais pdf-lib n'a pas su la lire (PDF chiffré,
  // fichier corrompu). Dans les deux cas la pièce manque au dossier. (R16)
  const addExternalPDF = async (buf, libelle = null) => {
    if (!buf) return
    try {
      const ext = await PDFDocument.load(buf)
      const copied = await final.copyPages(ext, ext.getPageIndices())
      copied.forEach(p => {
        const { width, height } = p.getSize()
        if (width > height) p.setRotation(degrees(90))
        final.addPage(p)
      })
    } catch {
      anomalies.push(libelle ? `${libelle} — fichier illisible` : 'pièce illisible')
    }
  }
  // Ajoute une pièce document : PDF (fusionné) OU image jpg/png (posée pleine page A4).
  // Les autres formats (heic/webp) sont ignorés silencieusement (limite pdf-lib).
  const addDocumentPiece = async (doc) => {
    const nomDoc = doc.nom || 'document'
    const buf = await downloadPDF(supabaseAdmin, 'documents', doc.path, anomalies, nomDoc)
    if (!buf) return
    const mime = (doc.type_mime || '').toLowerCase()
    const nom = (doc.nom || '').toLowerCase()
    const estImage = mime.startsWith('image/') || /\.(jpe?g|png)$/.test(nom)
    if (!estImage) { await addExternalPDF(buf, nomDoc); return }
    try {
      const estPng = mime.includes('png') || nom.endsWith('.png')
      const img = estPng ? await final.embedPng(buf) : await final.embedJpg(buf)
      const A4 = [595.28, 841.89]
      const page = final.addPage(A4)
      const dim = img.scale(1)
      const scale = Math.min((A4[0] - 80) / dim.width, (A4[1] - 80) / dim.height, 1)
      const w = dim.width * scale, h = dim.height * scale
      page.drawImage(img, { x: (A4[0] - w) / 2, y: (A4[1] - h) / 2, width: w, height: h })
    } catch { /* image non intégrable : ignorée */ }
  }

  // ── Page de garde ──
  const nomRef = getNomRef(dossier.referente)
  const telRef = getTelReferente(dossier.referente) || dossier.agence?.telephone || ''
  const coverBuf = await makeCoverPage({ nomRef, telRef, agence: dossier.agence })
  const coverPdf = await PDFDocument.load(coverBuf)
  const [coverPage] = await final.copyPages(coverPdf, [0])
  final.addPage(coverPage)

  // ── Descriptif du projet ──
  await addSep(sepDescriptif)
  await addContent()

  // ── Récapitulatif financier ──
  //
  // En PRÉSENTATION, le récapitulatif est la DERNIÈRE section du document de contenu :
  // tout ce qui reste lui appartient, quel que soit le nombre de pages qu'il a pris. On
  // copie donc le reste, au lieu d'une page unique.
  //
  // Après signature, il est suivi d'autres sections (suivi, planning, maquettes) qui sont
  // consommées plus bas : on garde une page, et le débordement éventuel du récapitulatif
  // reste à traiter — voir la note en fin d'assemblage.
  await addSep(sepRecap)
  await addContent(isPreSignature ? contentPdf.getPageCount() : 1)
  if (afficherSuivi) {
    await addContent()  // page suivi des paiements
  }

  // ── Devis / Factures / PV — groupés PAR DEVIS ──
  // Post-signature : pour chaque devis accepté → devis signé (ou original) →
  //   ses factures (liées par devis_id) → son PV de réception.
  // Pré-signature : seulement les devis reçus/acceptés (ni factures ni PV).
  await addSep(sepDevis)
  if (!isPreSignature) {
    for (const d of devisR3) {
      const pathDevis = d.devis_signe_path || d.devis_pdf_path
      if (pathDevis) {
        const libelle = `devis ${d.artisan?.entreprise || d.id}`
        const buf = await downloadPDF(supabaseAdmin, 'documents', pathDevis, anomalies, libelle)
        await addExternalPDF(buf, libelle)
      }
      const facturesDevis = (factures || []).filter(f => f.devis_id === d.id)
      for (const f of facturesDevis) {
        if (f.pdf_path) {
          const libelle = `facture artisan ${d.artisan?.entreprise || ''}`.trim()
          const buf = await downloadPDF(supabaseAdmin, 'documents', f.pdf_path, anomalies, libelle)
          await addExternalPDF(buf, libelle)
        }
      }
      // PV de réception du devis (devis_artisans.pv_path) : rattachement EXACT au devis.
      if (d.pv_path) {
        const libelle = `PV de réception ${d.artisan?.entreprise || ''}`.trim()
        const buf = await downloadPDF(supabaseAdmin, 'documents', d.pv_path, anomalies, libelle)
        await addExternalPDF(buf, libelle)
      }
    }
    // Factures honoraires (CTP→client) — chantier_documents categorie='facture_honoraire'
    // cochés dans_restitution. Bloc séparé (vient de docsRestitution, pas factures_artisans).
    for (const d of facturesHonoraires) {
      const buf = await downloadPDF(supabaseAdmin, 'documents', d.path, anomalies, "facture d'honoraires")
      await addExternalPDF(buf, "facture d'honoraires")
    }
  } else {
    for (const d of devisR3) {
      const path = d.devis_signe_path || d.devis_pdf_path
      if (path) {
        const libelle = `devis ${d.artisan?.entreprise || d.id}`
        const buf = await downloadPDF(supabaseAdmin, 'documents', path, anomalies, libelle)
        await addExternalPDF(buf, libelle)
      }
    }
  }

  // ── Qualifications (si présentes et stade post-signature) ──
  // Dédoublonnage : une qualification par artisan, même s'il est sur plusieurs lots.
  if (hasQualif) {
    await addSep(sepQualification)
    const vusQualif = new Set()
    for (const d of devisR3) {   // même périmètre que `hasQualif` et que les pages de devis
      const urlQ = d.artisan?.qualification_url
      if (urlQ && !vusQualif.has(urlQ)) {
        vusQualif.add(urlQ)
        const libelle = `qualification ${d.artisan?.entreprise || ''}`.trim()
        const buf = await downloadPDF(supabaseAdmin, 'documents', urlQ, anomalies, libelle)
        await addExternalPDF(buf, libelle)
      }
    }
  }

  // ── Planning (AMO + post-signature + chantier terminé) ──
  if (isAMO && !isPreSignature && isTermine && (interventions || []).length > 0) {
    await addSep(sepPlanning)
    await addContent()
  }

  // ── Illustrations & vues 3D ──
  // Photos maquette (rendues dans le contenu, si chantier terminé) + documents
  // plan/vue/coupe/3D cochés dans_restitution (PDF ou image).
  const hasIllustrations = (isTermine && photosMaquette.length > 0) || docsIllustration.length > 0
  if (hasIllustrations) {
    await addSep(sepIllustrations)
    if (isTermine && photosMaquette.length > 0) {
      const nbPhotoPages = Math.ceil(photosMaquette.length / 2)
      for (let i = 0; i < nbPhotoPages; i++) {
        await addContent()
      }
    }
    for (const doc of docsIllustration) {
      await addDocumentPiece(doc)
    }
  }

  // ── Références produits / FT (si cochées) ──
  if (hasFichesTech) {
    await addSep(sepRefs)
    for (const ft of (fichesTech || [])) {
      const url = ft.fiche?.url || ft.url
      if (url) {
        const libelle = `fiche technique ${ft.fiche?.nom || ''}`.trim()
        const buf = await downloadPDF(supabaseAdmin, 'documents', url, anomalies, libelle)
        await addExternalPDF(buf, libelle)
      }
    }
  }

  // ── KBIS + Assurances (artisans ET franchise) — À TOUS LES STADES ──
  //
  // CHANGEMENT DU 09/09 (demande d'Anne-Lise). Cette section était réservée à
  // l'après-signature. Or c'est au moment de PRÉSENTER les devis que le client en a le
  // plus besoin : on lui demande de choisir une entreprise, il doit pouvoir vérifier
  // qu'elle est immatriculée et assurée avant de signer, pas après. Un dossier de
  // présentation sans Kbis ni décennale revient à faire choisir à l'aveugle.
  //
  // Le périmètre suit `devisR3`, c'est-à-dire EXACTEMENT les devis présents dans ce
  // document : avant signature les devis reçus et acceptés, après signature les seuls
  // acceptés. Une entreprise dont le devis a été refusé n'a donc pas à y figurer.
  //
  // Dédoublonnage : un même artisan présent sur plusieurs lots ne voit son Kbis et sa
  // décennale inclus qu'UNE fois (par chemin de fichier).
  //
  // Le séparateur n'est posé QUE s'il y a au moins une pièce à mettre derrière. Avant,
  // il était ajouté d'office : un dossier dont aucun artisan n'avait déposé ses documents
  // se terminait par une page « Kbis et assurances » suivie de rien.
  const docsArtisans = []
  const vusDocs = new Set()
  for (const d of devisR3) {   // les pièces suivent les devis IMPRIMÉS — voir `hasQualif`
    const art = d.artisan || {}
    if (art.kbis_url && !vusDocs.has(art.kbis_url)) {
      vusDocs.add(art.kbis_url)
      docsArtisans.push({ url: art.kbis_url, libelle: `Kbis ${art.entreprise || 'artisan'}` })
    }
    if (art.decennale_url && !vusDocs.has(art.decennale_url)) {
      vusDocs.add(art.decennale_url)
      docsArtisans.push({ url: art.decennale_url, libelle: `attestation décennale ${art.entreprise || 'artisan'}` })
    }
  }
  // Les documents de la FRANCHISE ferment la même section : c'est la même question pour
  // le client — « à qui ai-je affaire, et qui est assuré ». Ils rejoignent donc la même
  // liste, et le séparateur est posé une seule fois, pour l'ensemble.
  //
  // MERAD (courtage à distance) : AUCUN document de la franchise dans la restitution,
  // ni Kbis ni RIB. Le 14/09, seul le Kbis était exclu et le RIB partait quand même —
  // oubli confirmé par Anne-Lise, pas un choix. La condition est désormais posée UNE
  // fois, au-dessus des deux, pour qu'un troisième document ajouté demain ne puisse pas
  // rater la règle à son tour.
  const documentsFranchise = dossier.typologie !== 'merad'
  if (documentsFranchise && adminFranchise?.kbis_url) {
    docsArtisans.push({ url: adminFranchise.kbis_url, libelle: 'Kbis de la franchise' })
  }
  if (documentsFranchise && adminFranchise?.rib_url) {
    docsArtisans.push({ url: adminFranchise.rib_url, libelle: 'RIB de la franchise' })
  }

  if (docsArtisans.length > 0) {
    await addSep(sepKbis)
    for (const doc of docsArtisans) {
      const buf = await downloadPDF(supabaseAdmin, 'documents', doc.url, anomalies, doc.libelle)
      await addExternalPDF(buf, doc.libelle)
    }
  }

  // ── Autres documents chantier cochés "dans_restitution" (hors factures honoraires
  //    et hors plans/vues/coupes/3D, déjà placés dans la section Illustrations) ──
  if (autresDocsRest.length > 0) {
    for (const doc of autresDocsRest) {
      const libelle = doc.nom || 'document du chantier'
      const buf = await downloadPDF(supabaseAdmin, 'documents', doc.path, anomalies, libelle)
      await addExternalPDF(buf, libelle)
    }
  }

  const bytes = await final.save()
  return { buffer: Buffer.from(bytes), anomalies }
}