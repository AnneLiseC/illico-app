// app/lib/finance.js
// Source de vérité unique pour tous les calculs financiers illiCO travaux

export const TVA_FRAIS = 1.2      // frais de consultation = TVA 20%
export const TVA_TRAVAUX = 1.1    // devis travaux = TVA 10% (fallback TTC si montant_ttc absent)
export const TVA_HONORAIRES = 1.2 // honoraires courtage/AMO facturés au client = TVA 20%
export const TVA_PRESTATION_PARTENAIRE = 1.2 // prestation partenaire refacturée au client (ex. urbanisme) = TVA 20%
export const ROYALTIES_RATE = 0.05
export const COURTAGE_STANDARD = 0.06
export const AMO_STANDARD = 0.09
export const DEFAULT_PART_AGENTE = 0.5   // part agente par défaut (référent non-admin)
// Prestation « dossier urbanisme » : valeurs PROPOSÉES à la saisie (modifiables, stockées
// sur la ligne). prix client en TTC ; coût partenaire SANS TVA (auto-entrepreneur).
export const URBANISME_PRIX_CLIENT_TTC_DEFAUT = 500
export const URBANISME_COUT_PARTENAIRE_DEFAUT = 300

// ─────────────────────────────────────────────────────────────────────────────
// UTILITAIRES
// ─────────────────────────────────────────────────────────────────────────────

function toNumber(value, fallback = 0) {
  const n = typeof value === 'string' ? parseFloat(value.replace(',', '.')) : Number(value)
  return Number.isFinite(n) ? n : fallback
}

function round2(value) {
  return Math.round((toNumber(value) + Number.EPSILON) * 100) / 100
}

// ─────────────────────────────────────────────────────────────────────────────
// UNITÉS DES TAUX — R20 de l'audit du 03/09
//
// CE QU'IL Y AVAIT AVANT : une heuristique unique, `normalizePercent`, qui devinait
// l'unité — « au-dessus de 1, c'est des points, sinon c'est une fraction ». Elle a rendu
// service tant qu'une seule personne saisissait, mais elle porte une faute mathématique
// inévitable : un taux AMO de 1 %, valeur parfaitement légitime et autorisée par la
// contrainte SQL `dossiers_honoraires_amo_points`, était lu 100 %. Un apporteur à 0,5 %
// était lu 50 %.
//
// POURQUOI ON PEUT S'EN PASSER : chaque colonne a UNE unité, et deux d'entre elles sont
// déjà imposées par une contrainte en base.
//
//   colonne                              unité      contrainte SQL
//   dossiers.taux_courtage               fraction   dossiers_taux_courtage_fraction (0..1)
//   dossiers.honoraires_amo_taux         points     dossiers_honoraires_amo_points (0, 1..100)
//   dossiers.part_agente                 fraction   (ajoutée le 03/09)
//   dossiers.frais_part_agente           fraction   (ajoutée le 03/09)
//   devis_artisans.commission_pourcentage fraction  (ajoutée le 03/09)
//   clients.apporteur_pourcentage        points     (ajoutée le 03/09)
//
// Vérifié sur la base le 03/09 avant d'écrire ces lignes : 49 dossiers, 110 devis,
// 4 apporteurs — AUCUNE valeur ne contredit sa colonne. Le remplacement est donc neutre
// sur tout l'existant : il ne change aucun chiffre déjà calculé, il supprime le piège.
//
// La règle à retenir, et à tenir : l'unité se lit dans la COLONNE, jamais dans la valeur.
// ─────────────────────────────────────────────────────────────────────────────

// Les deux fonctions rendent TOUJOURS une fraction (0,09 = 9 %), et leur `fallback`
// s'exprime dans cette même unité de sortie. C'est volontaire : le reste du module
// calcule en fractions, et une valeur de repli exprimée dans l'unité d'entrée serait
// exactement le genre de piège que cette réserve corrige.

// Colonne stockée en FRACTION : 0,06 = 6 %.
function fraction(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback
  const n = toNumber(value, NaN)
  if (!Number.isFinite(n)) return fallback
  return n < 0 ? 0 : n
}

// Colonne stockée en POINTS DE POURCENTAGE : 9 → 9 %, 1 → 1 %, 0,5 → 0,5 %.
function points(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback
  const n = toNumber(value, NaN)
  if (!Number.isFinite(n)) return fallback
  return n < 0 ? 0 : n / 100
}

function split(amount, partAgente) {
  const agente = round2(amount * partAgente)
  const admin  = round2(amount - agente)
  return { agente, admin }
}

function isTruthyDate(value) {
  return Boolean(value && String(value).trim())
}

// ─────────────────────────────────────────────────────────────────────────────
// ACCESSEURS DOSSIER
// ─────────────────────────────────────────────────────────────────────────────

export function getPartAgente(dossier) {
  const v = dossier?.part_agente
  if (v !== undefined && v !== null) return fraction(v, 0)
  if (dossier?.referente?.role === 'admin') return 0
  return DEFAULT_PART_AGENTE
}

export function getTauxCourtage(dossier) {
  return fraction(dossier?.taux_courtage, COURTAGE_STANDARD)
}

// `taux_amo` (champ de travail) et `honoraires_amo_taux` (colonne) portent la MÊME
// unité : des points. Le repli est déjà une fraction, comme la sortie.
export function getTauxAmo(dossier) {
  return points(dossier?.taux_amo ?? dossier?.honoraires_amo_taux, AMO_STANDARD)
}

function getDevisList(dossier) {
  return Array.isArray(dossier?.devis_artisans) ? dossier.devis_artisans : []
}

// Actifs (prévisionnel) = liste BLANCHE explicite : recu, accepte, a_modifier.
// Exclut nativement en_attente (devis pas encore arrivé), refuse, et tout statut
// inconnu/null (plus robuste qu'une liste négative).
export function getActiveDevis(dossier) {
  return getDevisList(dossier).filter(dv =>
    dv?.statut === 'recu' || dv?.statut === 'accepte' || dv?.statut === 'a_modifier'
  )
}

// Signés = accepte (ou date_signature), MAIS jamais a_modifier — même avec une
// date_signature résiduelle (client signe puis demande une modif → repasse
// a_modifier ; il ne doit plus compter comme signé).
export function getSignedDevis(dossier) {
  return getActiveDevis(dossier).filter(dv =>
    dv?.statut !== 'a_modifier' &&
    (dv?.statut === 'accepte' || isTruthyDate(dv?.date_signature))
  )
}

// Devis EXONÉRÉ d'honoraires (case « Sans commission ni honoraires »). La décision
// est portée par sa PROPRE colonne : `commission_pourcentage = 0` ne vaut PAS
// exonération — commission et honoraires restent deux décisions séparées en base.
// Le devis reste un devis normal partout ailleurs (intervenants, totaux chantier,
// acomptes artisans, TOTAL CHANTIER) : SEUL le calcul des honoraires l'ignore.
export function isHorsHonoraires(devis) {
  return devis?.hors_honoraires === true
}

// Sous-liste entrant dans l'assiette honoraires.
export function devisAssietteHonoraires(list) {
  return (Array.isArray(list) ? list : []).filter(dv => !isHorsHonoraires(dv))
}

// Les devis exonérés de cette liste sont-ils TOUS des travaux supplémentaires, au sens
// TS-1/TS-2 : signés APRÈS le pivot (= date_paiement du courtage réglé), comparaison
// STRICTE, comme sousTotalApresPivot. Sert UNIQUEMENT au libellé client du PDF :
//   true  → « Honoraires offerts sur travaux supplémentaires »
//   false → « Honoraires offerts »  (pas de pivot, devis antérieur, ou lot mixte)
// Aucun impact sur les montants.
function exclusTousApresPivot(list, pivot) {
  const exclus = (Array.isArray(list) ? list : []).filter(isHorsHonoraires)
  if (!pivot || exclus.length === 0) return false
  const pivotTime = pivot.getTime()
  return exclus.every(dv => {
    if (!isTruthyDate(dv?.date_signature)) return false
    const d = new Date(dv.date_signature)
    return !Number.isNaN(d.getTime()) && d.getTime() > pivotTime
  })
}

// Somme HT/TTC d'une liste (TTC : montant_ttc si présent, sinon HT × TVA_TRAVAUX).
function sumDevis(list) {
  const l = Array.isArray(list) ? list : []
  const totalHT  = round2(l.reduce((s, dv) => s + toNumber(dv.montant_ht), 0))
  const totalTTC = round2(l.reduce((s, dv) => {
    if (dv.montant_ttc !== undefined && dv.montant_ttc !== null) return s + toNumber(dv.montant_ttc)
    return s + toNumber(dv.montant_ht) * TVA_TRAVAUX
  }, 0))
  return { totalHT, totalTTC }
}

// Deux couples de totaux pour une même liste :
//   • totalHT / totalTTC       = base PLEINE  → TOTAL CHANTIER + tarif standard barré ;
//   • totalHTHon / totalTTCHon = assiette HONORAIRES (devis exonérés retirés).
// Sans aucun devis exonéré les deux couples sont identiques au centime.
function totauxDevis(list) {
  const plein = sumDevis(list)
  const hon   = sumDevis(devisAssietteHonoraires(list))
  return {
    totalHT: plein.totalHT, totalTTC: plein.totalTTC,
    totalHTHon: hon.totalHT, totalTTCHon: hon.totalTTC,
  }
}

function getSignedTotals(dossier) {
  return totauxDevis(getSignedDevis(dossier))
}

// ─────────────────────────────────────────────────────────────────────────────
// TS-1 — Travaux Supplémentaires (re-ventilation courtage → AMO, cas AMO)
// ─────────────────────────────────────────────────────────────────────────────
// Un devis signé APRÈS le paiement du courtage (« pivot ») voit sa part courtage
// basculer en AMO : la ligne courtage est close, seul l'AMO continue de grossir.
// Re-ventilation PURE : total honoraires / royalties / partage INCHANGÉS, seule
// la répartition courtage↔AMO se déplace. Cas AMO uniquement (courtage-only = TS-2).

// Pivot = date_paiement de la ligne de suivi honoraires_courtage RÉGLÉE.
// Absent / non réglé / date invalide → null (fallback sûr : calcul actuel intact).
// Exporté pour TS-2 (courtage-only) — corps INCHANGÉ (déjà écrit pour TS-1).
export function getPivotCourtage(dossier) {
  const suivi = Array.isArray(dossier?.suivi_financier) ? dossier.suivi_financier : []
  const ligne = suivi.find(s =>
    s?.type_echeance === 'honoraires_courtage' &&
    s?.statut_client === 'regle' &&
    isTruthyDate(s?.date_paiement)
  )
  if (!ligne) return null
  const d = new Date(ligne.date_paiement)
  return Number.isNaN(d.getTime()) ? null : d
}

// COURTAGE FIGÉ (décision du 28/08/2026, appliquée le 26/11/2026) : une fois l'acompte
// courtage encaissé, BATILIS ne RECALCULE plus le courtage, il LIT le montant gelé —
// celui que la ligne de suivi a enregistré au moment du règlement (montant facturé et
// payé par le client). Absent / non réglé / montant vide → null (calcul normal).
export function getCourtageGele(dossier) {
  const suivi = Array.isArray(dossier?.suivi_financier) ? dossier.suivi_financier : []
  const ligne = suivi.find(s =>
    s?.type_echeance === 'honoraires_courtage' && s?.statut_client === 'regle' &&
    s?.montant_ttc !== null && s?.montant_ttc !== undefined && s?.montant_ttc !== ''
  )
  if (!ligne) return null
  const n = toNumber(ligne.montant_ttc, NaN)
  return Number.isFinite(n) ? round2(n) : null
}

// Sous-total (HT/TTC) des devis dont date_signature > pivot (comparaison STRICTE :
// même jour que le pivot = NON-TS). Devis sans date_signature EXCLUS (comptés
// ≤ pivot, donc non-TS). pivot null → { htApres: 0, ttcApres: 0 }.
// Exporté pour TS-2 (courtage-only) — corps INCHANGÉ (déjà écrit pour TS-1).
export function sousTotalApresPivot(devisList, pivot) {
  if (!pivot) return { htApres: 0, ttcApres: 0 }
  const pivotTime = pivot.getTime()
  const apres = (Array.isArray(devisList) ? devisList : []).filter(dv => {
    if (!isTruthyDate(dv?.date_signature)) return false
    const d = new Date(dv.date_signature)
    return !Number.isNaN(d.getTime()) && d.getTime() > pivotTime
  })
  const htApres  = round2(apres.reduce((s, dv) => s + toNumber(dv.montant_ht), 0))
  const ttcApres = round2(apres.reduce((s, dv) => {
    if (dv.montant_ttc !== undefined && dv.montant_ttc !== null) return s + toNumber(dv.montant_ttc)
    return s + toNumber(dv.montant_ht) * TVA_TRAVAUX
  }, 0))
  return { htApres, ttcApres }
}

// ─────────────────────────────────────────────────────────────────────────────
// TS-2 — Travaux Supplémentaires (cas COURTAGE-ONLY : encaissement supplémentaire)
// ─────────────────────────────────────────────────────────────────────────────
// Un devis signé APRÈS le pivot (paiement du courtage initial) sur un dossier
// COURTAGE génère un supplément de courtage à encaisser (montant_TS × taux). C'est
// un SUPPLÉMENT (nouvelle ligne honoraires_courtage_ts), PAS une re-ventilation :
// le total courtage dû (base complète × taux) est INCHANGÉ, seulement ventilé en
// « initial » (base hors TS) + « TS » (base post-pivot).
//
// AUCUN impact sur honorairesCore ni les 3 wrappers : fonction PURE, indépendante,
// lue seulement par le front (déclenchement + affichage). AMO → montantTSttc = 0
// (getPivotCourtage lu ici, mais on gate sur typologie='courtage' ; le cas AMO reste
// géré par la re-ventilation TS-1).
export function calculateCourtageTS(dossier) {
  const zero = { montantTSttc: 0, courtageInitialTtc: 0, courtageTotalTtc: 0 }
  if (dossier?.typologie !== 'courtage') return zero

  const taux = getTauxCourtage(dossier)
  // Assiette HONORAIRES (devis exonérés retirés) : un TS coché « sans commission ni
  // honoraires » ne doit générer AUCUNE ligne honoraires_courtage_ts à encaisser.
  const { totalTTCHon } = getSignedTotals(dossier)       // base signés (TTC), hors exonérés
  const courtageTotalTtc = round2(totalTTCHon * taux)    // total courtage dû (INCHANGÉ)

  const pivot = getPivotCourtage(dossier)
  if (!pivot) return { ...zero, courtageTotalTtc, courtageInitialTtc: courtageTotalTtc }

  const { ttcApres } = sousTotalApresPivot(devisAssietteHonoraires(getSignedDevis(dossier)), pivot)
  const montantTSttc = round2(ttcApres * taux)           // courtage dû sur les TS
  // Courtage FIGÉ : l'initial est le montant encaissé, pas un recalcul (cohérent avec
  // honorairesCore / calculateCourtageReel). Sans montant gelé → calcul historique.
  const gele = getCourtageGele(dossier)
  if (gele !== null) return { montantTSttc, courtageInitialTtc: gele, courtageTotalTtc: round2(gele + montantTSttc) }
  const courtageInitialTtc = round2(courtageTotalTtc - montantTSttc) // base hors TS × taux
  return { montantTSttc, courtageInitialTtc, courtageTotalTtc }
}

// ─────────────────────────────────────────────────────────────────────────────
// FRAIS DE CONSULTATION
// ─────────────────────────────────────────────────────────────────────────────

export function calculateFraisFinance(dossier) {
  const fraisPartAgente = dossier?.frais_part_agente != null ? fraction(dossier.frais_part_agente) : dossier?.referente?.frais_part_agente_defaut != null ? fraction(dossier.referente.frais_part_agente_defaut): getPartAgente(dossier)
  const fraisTTC  = round2(toNumber(dossier?.frais_consultation))
  const fraisHT   = round2(fraisTTC / TVA_FRAIS)
  const royalties = round2(fraisHT * ROYALTIES_RATE)
  const net       = round2(fraisHT - royalties)
  const parts     = split(net, fraisPartAgente)

  return {
    fraisHT,
    royalties,
    net,
    parts: { agente: parts.agente, admin: parts.admin },
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// COMMISSION PAR DEVIS
// ─────────────────────────────────────────────────────────────────────────────

export function calculateDevisFinance(devis, dossier = {}) {
  const partAgente = getPartAgente(dossier)
  const montantHT  = round2(toNumber(devis?.montant_ht))
  const montantTTC = round2(
    devis?.montant_ttc != null ? toNumber(devis.montant_ttc) : montantHT * TVA_TRAVAUX
  )
  const commissionPct  = fraction(devis?.commission_pourcentage, 0)
  const comHT          = round2(montantHT * commissionPct)
  const royaltiesType2 = round2(comHT * ROYALTIES_RATE)
  const netCom         = round2(comHT - royaltiesType2)
  const parts          = split(netCom, partAgente)
  const signed         = devis?.statut !== 'a_modifier' &&
                         (devis?.statut === 'accepte' || isTruthyDate(devis?.date_signature))
  const refused        = devis?.statut === 'refuse'

  // Acompte artisan (affichage uniquement — n'entre dans aucun calcul de gain).
  // Sentinel géré nativement : -1 = montant fixe, 0 = sans acompte, sinon % du TTC.
  // Robuste par construction : un -1 sans montant fixe → 0 (jamais négatif ni NaN).
  // Pas d'arrondi (cohérent avec les sites d'affichage existants).
  const acomptePct  = toNumber(devis?.acompte_pourcentage ?? 30, 30)
  const acompteMode = acomptePct === -1 ? 'fixe' : acomptePct === 0 ? 'sans' : 'pourcentage'
  const acompte     = acompteMode === 'fixe' ? toNumber(devis?.acompte_montant_fixe)
                    : acompteMode === 'sans' ? 0
                    : montantTTC * (acomptePct / 100)
  const solde       = montantTTC - acompte  // reste à payer après acompte (affichage)

  return {
    id: devis?.id || null,
    signed,
    refused,
    isApporteur: Boolean(devis?.artisan?.paiement_direct),
    commissionPct,
    comHT,
    royaltiesType2,
    netCom,
    parts: { agente: parts.agente, admin: parts.admin },
    acompte,
    acompteMode,
    acomptePct,
    solde,
  }
}

export function calculateCommissionsFinance(dossier) {
  const active = getActiveDevis(dossier)
  const devis  = active.map(dv => calculateDevisFinance(dv, dossier))

  const comHT          = round2(devis.reduce((s, d) => s + d.comHT, 0))
  const royaltiesType2 = round2(devis.reduce((s, d) => s + d.royaltiesType2, 0))
  const netCom         = round2(devis.reduce((s, d) => s + d.netCom, 0))
  const partsAgente    = round2(devis.reduce((s, d) => s + d.parts.agente, 0))
  const partsAdmin     = round2(devis.reduce((s, d) => s + d.parts.admin, 0))

  return {
    devis,
    comHT,
    royaltiesType2,
    netCom,
    parts: { agente: partsAgente, admin: partsAdmin },
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// HONORAIRES
// ─────────────────────────────────────────────────────────────────────────────

// Cœur de calcul des honoraires — arithmétique commune aux 3 entrées (signés /
// actifs / recu+accepte). Prend la base (totaux devis) EN PARAMÈTRE ; ne refiltre
// pas. Déplacement à l'identique de l'arithmétique existante : valeurs inchangées.
function honorairesCore(dossier, {
  totalHT: baseHT, totalTTC: baseTTC,
  totalHTHon, totalTTCHon,
  totalTTCApres: ttcApres = 0,
  supplementTS = 0,          // COURTAGE seul + courtage figé : TTC des TS après paiement
  exclusPostPivot = false,
}) {
  // Assiette HONORAIRES = base moins les devis exonérés. Absent → base pleine, donc
  // comportement historique strictement inchangé pour tout appelant qui l'ignore.
  const baseHTHon    = totalHTHon  != null ? totalHTHon  : baseHT
  const baseTTCHon   = totalTTCHon != null ? totalTTCHon : baseTTC
  const typologie    = dossier?.typologie || ''
  const partAgente   = getPartAgente(dossier)
  const tauxCourtage = getTauxCourtage(dossier)
  const tauxAmo      = getTauxAmo(dossier)

  const isCourtage = typologie === 'courtage'
  const isAmo      = typologie === 'amo'

  // TS-1 : re-ventilation courtage→AMO. `apres` = sous-total des devis signés
  // après le pivot (posé par les wrappers, AMO + pivot uniquement). Défaut 0 →
  // base courtage pleine → calcul ACTUEL strict (courtage-only : apres toujours 0).
  const reventile    = isAmo && ttcApres > 0
  const baseTTCCourt = reventile ? round2(baseTTCHon - ttcApres) : baseTTCHon

  // Frais remboursés : on retire le PLEIN montant TTC des frais du courtage CALCULÉ
  // (après application du taux), uniquement si frais_statut === 'rembourse'.
  // La base honoraires n'est PAS amputée ; l'AMO n'est PAS affecté.
  const fraisRembourse    = dossier?.frais_statut === 'rembourse'
  const deductionFraisTTC = fraisRembourse ? round2(toNumber(dossier?.frais_consultation) || 0) : 0

  // Courtage figé (cf. getCourtageGele). Sur un dossier COURTAGE seul, les travaux
  // supplémentaires signés après le paiement s'AJOUTENT au montant gelé (ligne TS à
  // encaisser en plus) ; sur un AMO, ils basculent dans le solde AMO (TS-1).
  const gele = (isCourtage || isAmo) ? getCourtageGele(dossier) : null

  let courtage = { brut: 0, ttc: 0, ht: 0, royalties: 0, net: 0, parts: { agente: 0, admin: 0 } }
  if (gele !== null) {
    const ttc       = isCourtage ? round2(gele + supplementTS * tauxCourtage) : gele
    const brut      = round2(ttc + deductionFraisTTC)
    const ht        = round2(ttc / TVA_HONORAIRES)
    const royalties = round2(ht * ROYALTIES_RATE)
    const net       = round2(ht - royalties)
    const parts     = split(net, partAgente)
    courtage = { brut, ttc, ht, royalties, net, parts: { agente: parts.agente, admin: parts.admin } }
  } else if (isCourtage || isAmo) {
    // brut = base × taux (AVANT déduction frais). net/ttc = brut − frais remboursés.
    // round2(brut − dedFrais) = round2(base×taux − dedFrais) car dedFrais est déjà
    // à 2 décimales → valeur ttc/ht identique à l'existant.
    // TS-1 : base courtage amputée des devis après pivot (baseTTCCourt = baseTTC
    // hors TS ; = baseTTC quand apres=0 → identique à l'existant).
    const brut      = round2(baseTTCCourt * tauxCourtage)
    const ttc       = round2(brut - deductionFraisTTC)
    // HT = TTC facturé au client ÷ TVA honoraires (20 %), remise frais incluse.
    // Jamais taux × travaux HT : la TVA des devis (10 %, 5,5 %…) n'est pas celle des honoraires.
    const ht        = round2(ttc / TVA_HONORAIRES)
    const royalties = round2(ht * ROYALTIES_RATE)
    const net       = round2(ht - royalties)
    const parts     = split(net, partAgente)
    courtage = { brut, ttc, ht, royalties, net, parts: { agente: parts.agente, admin: parts.admin } }
  }

  let soldeAmo = { ttc: 0, ht: 0, royalties: 0, net: 0, parts: { agente: 0, admin: 0 } }
  if (isAmo) {
    // AMO = part AMO de toute la base + part courtage BASCULÉE des devis après
    // pivot (taux_courtage + taux_amo sur ttcApres). apres=0 → base × tauxAmo →
    // identique à l'existant.
    // Courtage figé : le solde AMO = total AMO de la base − courtage brut DÉJÀ figé. Sans
    // gel, c'est exactement la formule historique ci-dessous (base×taux_amo + TS×taux_courtage).
    const ttc       = gele !== null
      ? round2(baseTTCHon * (tauxCourtage + tauxAmo) - courtage.brut)
      : reventile
        ? round2((baseTTCHon - ttcApres) * tauxAmo + ttcApres * (tauxCourtage + tauxAmo))
        : round2(baseTTCHon * tauxAmo)
    const ht        = round2(ttc / TVA_HONORAIRES)
    const royalties = round2(ht * ROYALTIES_RATE)
    const net       = round2(ht - royalties)
    const parts     = split(net, partAgente)
    soldeAmo = { ttc, ht, royalties, net, parts: { agente: parts.agente, admin: parts.admin } }
  }

  const totalTTC      = round2(courtage.ttc + soldeAmo.ttc)
  const totalRoyalties = round2(courtage.royalties + soldeAmo.royalties)
  const totalNet      = round2(courtage.net + soldeAmo.net)
  const parts    = {
    agente: round2(courtage.parts.agente + soldeAmo.parts.agente),
    admin:  round2(courtage.parts.admin  + soldeAmo.parts.admin),
  }

  // Tarif STANDARD (barré côté client), TTC. courtageTTCBrut = avant déduction frais ;
  // courtageTTC = net (identique à l'existant). amoTTC = base × 9% (AMO non amputé).
  const standard = {
    courtageTTCBrut: round2(baseTTC * COURTAGE_STANDARD),
    courtageTTC:     round2(baseTTC * COURTAGE_STANDARD - deductionFraisTTC),
    amoTTC:          round2(baseTTC * AMO_STANDARD),
    totalTTC:        0,
  }
  standard.totalTTC = round2(standard.courtageTTC + standard.amoTTC)

  // Devis exonérés : part d'assiette retirée + honoraires OFFERTS valorisés aux taux
  // STANDARD — c'est exactement ce que le client voit barré (standard.* reste sur la
  // base pleine). Tout à 0 si aucun devis coché → aucune ligne ajoutée au PDF.
  const exclusTTC = round2(baseTTC - baseTTCHon)
  const exclusHT  = round2(baseHT - baseHTHon)
  const exclu = {
    ttc: exclusTTC,
    ht:  exclusHT,
    courtageStdTTC: round2(exclusTTC * COURTAGE_STANDARD),
    amoStdTTC:      round2(exclusTTC * AMO_STANDARD),
    // Libellé client : TS uniquement si TOUS les devis exonérés sont post-pivot.
    tousTS: exclusTTC > 0 && exclusPostPivot,
  }

  return { courtage, soldeAmo, totalTTC, totalRoyalties, totalNet, parts, standard, exclu }
}

export function calculateHonorairesFinance(dossier) {
  const totaux = getSignedTotals(dossier)
  // TS-1 (AMO + pivot) : part courtage des devis signés après le pivot basculée en AMO.
  const pivot = dossier?.typologie === 'amo' ? getPivotCourtage(dossier) : null
  // PRÉCÉDENCE sur TS-1 : un devis exonéré sort de l'assiette AVANT le pivot. Il n'est
  // donc ni retiré du courtage ni surtaxé côté AMO à (taux_courtage + taux_amo) — il
  // disparaît des deux. Sinon un TS exonéré serait facturé 15 % au lieu de 0 %.
  const signes = getSignedDevis(dossier)
  const { htApres, ttcApres } = sousTotalApresPivot(devisAssietteHonoraires(signes), pivot)
  // Pivot lu SANS le gate typologie : un dossier courtage a lui aussi des TS (TS-2).
  const exclusPostPivot = exclusTousApresPivot(signes, getPivotCourtage(dossier))
  // Courtage seul + courtage figé : TS signés après le paiement, ajoutés au montant gelé.
  const supplementTS = dossier?.typologie === 'courtage'
    ? sousTotalApresPivot(devisAssietteHonoraires(signes), getPivotCourtage(dossier)).ttcApres : 0
  const core = honorairesCore(dossier, { ...totaux, totalHTApres: htApres, totalTTCApres: ttcApres, supplementTS, exclusPostPivot })

  return {
    totalDevisTTCSignes: totaux.totalTTC,   // PLEIN : TOTAL CHANTIER inchangé
    courtage: core.courtage,
    soldeAmo: core.soldeAmo,
    totalRoyalties: core.totalRoyalties,
    totalNet: core.totalNet,
    standard: core.standard,
    exclu: core.exclu,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SOLDE AMO RÉEL ÉCHELONNÉ — reconnaissance à l'encaissement, tranche par tranche.
// Cohabitation (lot « solde AMO en plusieurs paiements ») :
//   • dossier SANS ligne 'solde_amo_paiement' → renvoie { hasTranches: false } ;
//     les consommateurs gardent alors leur gate tout-ou-rien actuel (INCHANGÉ).
//   • dossier AVEC ≥1 ligne 'solde_amo_paiement' → le réel du solde AMO = Σ des
//     tranches encaissées, chacune reconnue à SA date_paiement (buckets mensuels).
// Dérivation TTC→HT au ratio du composant solde AMO calculé aujourd'hui
// (soldeAmo.ht / soldeAmo.ttc), donc parfaitement cohérent avec l'existant.
// Le PRÉVISIONNEL n'appelle JAMAIS cette fonction (calculateHonorairesPrevi inchangé).
// ─────────────────────────────────────────────────────────────────────────────
export function calculateSoldeAmoReel(dossier) {
  const suivi  = Array.isArray(dossier?.suivi_financier) ? dossier.suivi_financier : []
  // Reconnaissance à l'encaissement : une tranche « en attente » n'est pas encore
  // perçue → jamais comptée en CA réel (elle le sera quand elle passera « payée »).
  const lignes = suivi.filter(s => s?.type_echeance === 'solde_amo_paiement' && s?.statut_client !== 'en_attente')
  if (lignes.length === 0) return { hasTranches: false }

  // Ratio HT/TTC du composant solde AMO (base × taux). ttc=0 (pas d'AMO) → ratio 0.
  const { soldeAmo } = calculateHonorairesFinance(dossier)
  const ratio      = soldeAmo.ttc > 0 ? soldeAmo.ht / soldeAmo.ttc : 0
  const partAgente = getPartAgente(dossier)

  const tranches = lignes.map(l => {
    const ht        = round2(toNumber(l.montant_ttc) * ratio)
    const royalties = round2(ht * ROYALTIES_RATE)
    const net       = round2(ht - royalties)
    const parts     = split(net, partAgente)
    return {
      date_paiement: l.date_paiement || null,
      ht, net, royalties,
      parts: { agente: parts.agente, admin: parts.admin },
    }
  })

  const recognizedHt        = round2(tranches.reduce((s, t) => s + t.ht, 0))
  const recognizedRoyalties = round2(tranches.reduce((s, t) => s + t.royalties, 0))
  const recognizedNet       = round2(tranches.reduce((s, t) => s + t.net, 0))
  const parts = {
    agente: round2(tranches.reduce((s, t) => s + t.parts.agente, 0)),
    admin:  round2(tranches.reduce((s, t) => s + t.parts.admin, 0)),
  }

  return { hasTranches: true, recognizedHt, recognizedNet, recognizedRoyalties, parts, tranches }
}

// ─────────────────────────────────────────────────────────────────────────────
// COURTAGE RÉEL — reconnaissance à l'ENCAISSEMENT, ligne par ligne (26/11/2026).
//   • ligne honoraires_courtage réglée → le montant GELÉ (courtage figé), à sa date ;
//   • chaque ligne honoraires_courtage_ts réglée (supplément TS, courtage seul) → son
//     montant, à SA date. Une ligne TS non réglée n'est jamais comptée.
// Avant : tout le courtage (TS compris) était reconnu dès le paiement initial.
// Même dérivation que partout : HT = TTC ÷ TVA honoraires, royalties 5 %, partage.
// ─────────────────────────────────────────────────────────────────────────────
export function calculateCourtageReel(dossier) {
  const suivi = Array.isArray(dossier?.suivi_financier) ? dossier.suivi_financier : []
  const partAgente = getPartAgente(dossier)
  const tranche = (ttcBrut, date_paiement) => {
    const ttc       = round2(ttcBrut)
    const ht        = round2(ttc / TVA_HONORAIRES)
    const royalties = round2(ht * ROYALTIES_RATE)
    const net       = round2(ht - royalties)
    const parts     = split(net, partAgente)
    return { date_paiement: date_paiement || null, ttc, ht, royalties, net, parts: { agente: parts.agente, admin: parts.admin } }
  }
  const tranches = []
  const initiale = suivi.find(s => s?.type_echeance === 'honoraires_courtage' && s?.statut_client === 'regle')
  if (initiale) {
    const gele = getCourtageGele(dossier)
    // Ligne réglée sans montant (ancienne saisie) : repli sur le calcul, hors TS.
    const ttc = gele !== null ? gele
      : dossier?.typologie === 'courtage' ? calculateCourtageTS(dossier).courtageInitialTtc
      : calculateHonorairesFinance(dossier).courtage.ttc
    tranches.push(tranche(ttc, initiale.date_paiement))
  }
  for (const l of suivi) {
    if (l?.type_echeance === 'honoraires_courtage_ts' && l?.statut_client === 'regle') {
      tranches.push(tranche(toNumber(l.montant_ttc), l.date_paiement))
    }
  }
  const somme = (k) => round2(tranches.reduce((s, t) => s + t[k], 0))
  return {
    regle: !!initiale,
    recognizedNet: somme('net'),
    recognizedRoyalties: somme('royalties'),
    parts: {
      agente: round2(tranches.reduce((s, t) => s + t.parts.agente, 0)),
      admin:  round2(tranches.reduce((s, t) => s + t.parts.admin, 0)),
    },
    tranches,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// HONORAIRES PRÉVISIONNELS
// Même logique que calculateHonorairesFinance mais sur TOUS les devis actifs
// (non refusés), conformément aux règles prévisionnel du CDC.
// ─────────────────────────────────────────────────────────────────────────────

function getActiveTotals(dossier) {
  return totauxDevis(getActiveDevis(dossier))
}

export function calculateHonorairesPrevi(dossier) {
  const totaux = getActiveTotals(dossier)
  // TS-1 : re-ventilation sur les devis actifs signés après le pivot → la ligne
  // solde_amo à encaisser reflète le courtage tardif basculé. Devis exonérés exclus
  // en amont (précédence, cf. calculateHonorairesFinance).
  const pivot = dossier?.typologie === 'amo' ? getPivotCourtage(dossier) : null
  const actifs = getActiveDevis(dossier)
  const { htApres, ttcApres } = sousTotalApresPivot(devisAssietteHonoraires(actifs), pivot)
  const exclusPostPivot = exclusTousApresPivot(actifs, getPivotCourtage(dossier))
  // Courtage seul + courtage figé : TS signés après le paiement, ajoutés au montant gelé.
  const supplementTS = dossier?.typologie === 'courtage'
    ? sousTotalApresPivot(devisAssietteHonoraires(actifs), getPivotCourtage(dossier)).ttcApres : 0
  const core = honorairesCore(dossier, { ...totaux, totalHTApres: htApres, totalTTCApres: ttcApres, supplementTS, exclusPostPivot })

  return {
    courtage: core.courtage,
    soldeAmo: core.soldeAmo,
    totalNet: core.totalNet,
    // Asymétrie VOULUE : le prévi expose `parts` (lu par gains.netsPrevi), pas le
    // réel — `honoraires.parts` (réel) a été retiré au nettoyage code mort (aucun
    // lecteur). Ne pas re-ajouter `parts` côté réel « par symétrie ».
    parts: core.parts,
    totalDevisTTCRecus: totaux.totalTTC,   // PLEIN
    standard: core.standard,
    exclu: core.exclu,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// HONORAIRES RECAP PDF — base recu+accepte
// Mêmes honoraires, mais sur la base « devis reçus + signés » (recu+accepte,
// sans a_modifier), conforme au périmètre du Recap client en mode preview.
// ─────────────────────────────────────────────────────────────────────────────

function getRecuAccepteTotals(dossier) {
  return totauxDevis(getDevisList(dossier).filter(dv => dv?.statut === 'recu' || dv?.statut === 'accepte'))
}

export function calculateHonorairesRecuAccepte(dossier) {
  const totaux = getRecuAccepteTotals(dossier)
  // TS-1 (décision actée : le PDF client montre le split courtage/AMO → cohérence).
  const pivot = dossier?.typologie === 'amo' ? getPivotCourtage(dossier) : null
  const recuAccepte = getDevisList(dossier).filter(dv => dv?.statut === 'recu' || dv?.statut === 'accepte')
  const { htApres, ttcApres } = sousTotalApresPivot(devisAssietteHonoraires(recuAccepte), pivot)
  const exclusPostPivot = exclusTousApresPivot(recuAccepte, getPivotCourtage(dossier))
  // Courtage seul + courtage figé : TS signés après le paiement, ajoutés au montant gelé.
  const supplementTS = dossier?.typologie === 'courtage'
    ? sousTotalApresPivot(devisAssietteHonoraires(recuAccepte), getPivotCourtage(dossier)).ttcApres : 0
  const core = honorairesCore(dossier, { ...totaux, totalHTApres: htApres, totalTTCApres: ttcApres, supplementTS, exclusPostPivot })

  return {
    courtage: core.courtage,
    soldeAmo: core.soldeAmo,
    totalNet: core.totalNet,
    parts: core.parts,
    totalDevisTTCRecuAccepte: totaux.totalTTC,   // PLEIN
    totalTTC: core.totalTTC,
    standard: core.standard,
    exclu: core.exclu,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// APPORTEUR CLIENT
// ─────────────────────────────────────────────────────────────────────────────

// Un devis compte-t-il pour l'apporteur ? (case cochée par défaut ; repli sur l'ancienne
// règle « devis avec commission » si la colonne n'est pas chargée).
export function estInclusApporteur(dv) {
  if (dv?.apporteur_inclus === undefined || dv?.apporteur_inclus === null) return toNumber(dv?.commission_pourcentage) > 0
  return dv.apporteur_inclus !== false
}

export function calculateApporteurFinance(dossier) {
  // L'apporteur est saisi en POINTS par l'utilisateur (« 5 » pour 5 %). Sous
  // l'heuristique, un apporteur à 0,5 % était lu 50 % du chantier.
  const tauxApporteur = points(
    dossier?.apporteur_pourcentage ?? dossier?.client?.apporteur_pourcentage, 0
  )
  // Mode lu sur le VRAI champ client (`apporteur_base`).
  // (Corrige le bug : l'ancien code lisait `apporteur_mode` et comparait à 'total_chantier'
  //  → toujours faux → 'total chantier HT' inatteignable.)
  //
  // TROIS bases possibles selon le partenaire (10/09) :
  //   · 'honoraires'      → % de CE QUE L'AGENCE FACTURE. C'est la base de la grille par
  //                         paliers de Martigues. Pour un dossier AMO : courtage + solde
  //                         AMO ; pour un courtage : le courtage seul.
  //   · 'total_chantier'  → % du total des devis signés, en une ligne ;
  //   · défaut            → % de chaque devis signé, ligne par ligne.
  // NULL reste 'par_devis' : 42 clients sont dans ce cas et ne doivent pas changer de
  // calcul du jour au lendemain.
  const baseClient = dossier?.client?.apporteur_base
  const mode       = baseClient === 'honoraires' ? 'honoraires'
    : baseClient === 'total_chantier' ? 'total_chantier_ht'
    : 'par_devis'
  const partAgente = getPartAgente(dossier)
  const actif      = dossier?.apporteur_actif === true
  const tauxDefini = tauxApporteur > 0
  // Devis PRIS EN COMPTE pour l'apporteur : case « Compte pour l'apporteur » du devis
  // (devis_artisans.apporteur_inclus, cochée par défaut). Colonne absente de la requête
  // → ancienne règle (devis avec commission), pour ne jamais changer un chiffre en douce.
  const signedTous = getSignedDevis(dossier)
  const signed     = signedTous.filter(estInclusApporteur)

  // Le coût ne se déclenche QUE si l'apporteur est activé sur CE chantier ET taux défini.
  // Taux null/0 = « taux à définir », coût 0, jamais de NaN.
  if (!actif || !tauxDefini) {
    return {
      enabled: false, actif, mode, tauxApporteur,
      totalHT: 0, parts: { agente: 0, admin: 0 },
      partsReel: { agente: 0, admin: 0 },
      lines: [],
    }
  }

  // Réel = devis dont l'acompte est débloqué côté illiCO (statut_illico === 'recu').
  const suivi = Array.isArray(dossier?.suivi_financier) ? dossier.suivi_financier : []
  const estDebloque = (devisId) => suivi.some(s =>
    s.type_echeance === 'acompte_artisan' && s.devis_id === devisId && s.statut_illico === 'recu'
  )

  let lines = []
  if (mode === 'honoraires') {
    // La commission porte sur les honoraires HT de l'agence, pas sur les travaux.
    // HT comme tout le module apporteur : l'apporteur est un partenaire professionnel,
    // il facture hors taxes.
    const hono   = calculateHonorairesFinance(dossier)
    // Devis décochés : leur part d'honoraires sort de la base (au prorata du TTC de
    // l'assiette honoraires). Aucun devis décoché → part = 1, calcul inchangé.
    const ttcAssiette = (l) => sumDevis(devisAssietteHonoraires(l)).totalTTC
    const totalAssiette = ttcAssiette(signedTous)
    const part = totalAssiette > 0 ? ttcAssiette(signed) / totalAssiette : 0
    const baseHT = round2(part * (
      toNumber(hono?.courtage?.ht) +
      (dossier?.typologie === 'amo' ? toNumber(hono?.soldeAmo?.ht) : 0)
    ))
    const totalHT = round2(baseHT * tauxApporteur)
    const parts   = split(totalHT, partAgente)
    // « Réel » = ce qui est effectivement encaissé. Le courtage suit le déblocage des
    // acomptes, exactement comme dans les deux autres modes : on ne verse pas une
    // commission sur des honoraires qu'on n'a pas encore perçus.
    const partDebloquee = (() => {
      const totalSigne = round2(signed.reduce((s, dv) => s + toNumber(dv.montant_ht), 0))
      if (totalSigne <= 0) return 0
      const debloque = round2(signed.filter(dv => estDebloque(dv.id))
        .reduce((s, dv) => s + toNumber(dv.montant_ht), 0))
      return debloque / totalSigne
    })()
    const totalHTReel = round2(totalHT * partDebloquee)
    const partsReel   = split(totalHTReel, partAgente)
    lines = [{
      type: 'honoraires', baseHT, totalHT,
      agente: parts.agente, admin: parts.admin,
      agenteReel: partsReel.agente, adminReel: partsReel.admin,
    }]
  } else if (mode === 'total_chantier_ht') {
    const baseHT      = round2(signed.reduce((s, dv) => s + toNumber(dv.montant_ht), 0))
    const totalHT     = round2(baseHT * tauxApporteur)
    const parts       = split(totalHT, partAgente)
    const baseHTReel  = round2(signed
      .filter(dv => estDebloque(dv.id))
      .reduce((s, dv) => s + toNumber(dv.montant_ht), 0))
    const totalHTReel = round2(baseHTReel * tauxApporteur)
    const partsReel   = split(totalHTReel, partAgente)
    lines = [{
      type: 'total_chantier_ht', baseHT, totalHT,
      agente: parts.agente, admin: parts.admin,
      agenteReel: partsReel.agente, adminReel: partsReel.admin,
    }]
  } else {
    lines = signed.map(dv => {
      const baseHT    = round2(toNumber(dv.montant_ht))
      const totalHT   = round2(baseHT * tauxApporteur)
      const parts     = split(totalHT, partAgente)
      const debloque  = estDebloque(dv.id)
      return {
        type: 'par_devis',
        devisId: dv.id || null,
        label: dv?.artisan?.entreprise || 'Devis',
        baseHT, totalHT,
        agente: parts.agente, admin: parts.admin,
        agenteReel:  debloque ? parts.agente : 0,
        adminReel:   debloque ? parts.admin : 0,
      }
    })
  }

  const totalHT     = round2(lines.reduce((s, l) => s + l.totalHT, 0))
  const agente      = round2(lines.reduce((s, l) => s + l.agente, 0))
  const admin       = round2(lines.reduce((s, l) => s + l.admin, 0))
  const agenteReel  = round2(lines.reduce((s, l) => s + (l.agenteReel || 0), 0))
  const adminReel   = round2(lines.reduce((s, l) => s + (l.adminReel || 0), 0))

  return {
    enabled: true, actif, mode, tauxApporteur,
    totalHT,
    parts: { agente, admin },
    partsReel: { agente: agenteReel, admin: adminReel },
    lines,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PRESTATIONS PARTENAIRES (table prestations_partenaires — ex. dossier urbanisme)
// ─────────────────────────────────────────────────────────────────────────────
// Hors base honoraires, hors apporteur, SANS royalties (décision métier du 30/11/2026).
//   • 'facture' : marge HT = prix_client_ttc ÷ 1,2 − cout_partenaire (coût SANS TVA),
//     partagée au part_agente du dossier. Facturée = date_facture (saisie, peut précéder
//     la signature du contrat). Encaissée = date_reglement_client renseignée.
//   • 'offert'  : aucune marge ; cout_partenaire = charge 100 % de l'offreur.
//     offert_par 'societe' → charge CTP ; 'agente' → charge de l'agente, tenue À PART :
//     elle paie le partenaire directement, donc jamais dans le F1, le F2 ni le CA.
//     Réglée = date_reglement_partenaire renseignée.
export function calculatePrestationsPartenaires(dossier) {
  const partAgente = getPartAgente(dossier)
  const rows = Array.isArray(dossier?.prestations_partenaires) ? dossier.prestations_partenaires : []
  const lignes = rows.map(p => {
    const offert = p?.statut === 'offert'
    const cout   = round2(toNumber(p?.cout_partenaire))
    // HT calculé en CENTIMES ENTIERS : 333,33 ÷ 1,2 = 277,775 vaut 277,77499… en flottant,
    // round2 donnerait 277,77 au lieu de 277,78. Marge sur le prixHT ARRONDI (affiché).
    const prixHT = offert ? 0
      : Math.round(Math.round(toNumber(p?.prix_client_ttc) * 100) * 100 / Math.round(TVA_PRESTATION_PARTENAIRE * 100)) / 100
    const marge  = offert ? 0 : round2(prixHT - cout)
    const parts  = split(marge, partAgente)
    return {
      id: p?.id || null,
      type: p?.type || null,
      statut: offert ? 'offert' : 'facture',
      prixHT, cout, marge,
      parts: { agente: parts.agente, admin: parts.admin },
      chargeAgente:  offert && p?.offert_par === 'agente'  ? cout : 0,
      chargeSociete: offert && p?.offert_par === 'societe' ? cout : 0,
      dateFacture: !offert && isTruthyDate(p?.date_facture) ? p.date_facture : null,
      dateEncaissement: !offert && isTruthyDate(p?.date_reglement_client) ? p.date_reglement_client : null,
      dateReglementPartenaire: isTruthyDate(p?.date_reglement_partenaire) ? p.date_reglement_partenaire : null,
    }
  })
  const somme = (f) => round2(lignes.reduce((s, l) => s + f(l), 0))
  return {
    lignes,
    prixHT: somme(l => l.prixHT),
    marge: somme(l => l.marge),
    parts: { agente: somme(l => l.parts.agente), admin: somme(l => l.parts.admin) },
    chargeAgente: somme(l => l.chargeAgente),
    chargeSociete: somme(l => l.chargeSociete),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// CALCUL COMPLET D'UN DOSSIER
// ─────────────────────────────────────────────────────────────────────────────

export function calculateDossierFinance(dossier) {
  const partAgente = getPartAgente(dossier)

  const frais           = calculateFraisFinance(dossier)
  const commissions     = calculateCommissionsFinance(dossier)
  const honoraires      = calculateHonorairesFinance(dossier)
  const honorairesPrevi = calculateHonorairesPrevi(dossier)
  const apporteur       = calculateApporteurFinance(dossier)
  const prestations     = calculatePrestationsPartenaires(dossier)

  const royaltiesCommissions = round2(commissions.royaltiesType2)
  const royaltiesFrais       = round2(frais.royalties)
  const royaltiesHonoraires  = round2(honoraires.totalRoyalties)
  const royaltiesTotal       = round2(royaltiesCommissions + royaltiesFrais + royaltiesHonoraires)

  const gainsBrutsPrevi = {
    agente: round2(frais.parts.agente + commissions.parts.agente + honorairesPrevi.parts.agente),
    admin:  round2(frais.parts.admin  + commissions.parts.admin  + honorairesPrevi.parts.admin),
  }
  // Prestations partenaires : marge partagée ; charge « offert société » côté admin.
  // La charge « offert agente » n'entre PAS ici (champ séparé : prestations.chargeAgente).
  const gainsNetsPrevi = {
    agente: round2(gainsBrutsPrevi.agente - apporteur.parts.agente + prestations.parts.agente),
    admin:  round2(gainsBrutsPrevi.admin  - apporteur.parts.admin  + prestations.parts.admin - prestations.chargeSociete),
  }

  return {
    settings: {
      partAgente,
    },
    frais,
    commissions,
    honoraires,
    honorairesPrevi,
    apporteur,
    prestations,
    royalties: {
      total: royaltiesTotal,
    },
    gains: {
      netsPrevi: gainsNetsPrevi,
    },
  }
}

/**
 * RESTE À FACTURER sur un devis — et pourquoi l'acompte encaissé en fait partie.
 *
 * Le suivi financier portait deux définitions contradictoires du mot « facturé » : le
 * compteur ne comptait que les lignes `factures_artisans`, alors que la facture de solde
 * était saisie à la main à « devis − acompte ». Après chaque « Facturer le solde » il
 * restait donc exactement le montant de l'acompte — sur un acompte pourtant coché
 * « Réglé » — et le formulaire pré-remplissait le mauvais montant.
 *
 * RÈGLE (11/09, dictée par le terrain) : « des artisans ne nous fournissent pas toujours
 * de facture, c'est pour ça que ça doit être compté. » Ce que ce calcul mesure est donc ce
 * qui RESTE DÛ par le client, pas le nombre de pièces comptables reçues. Un acompte
 * encaissé est un montant qui ne sera pas redemandé, avec ou sans facture en face.
 *
 * On retire la part NON COUVERTE de l'acompte, jamais l'acompte entier : quand l'artisan a
 * bien émis sa facture d'acompte, elle figure déjà dans les factures, et la déduire une
 * seconde fois offrirait le montant deux fois au client.
 *
 * @param {object} p
 * @param {number} p.devisTTC          montant TTC du devis
 * @param {number} p.totalFactureTTC   somme de TOUTES les factures du devis (acompte compris)
 * @param {number} p.totalFactAcompteTTC somme des seules factures d'acompte
 * @param {number} p.acompteTTC        acompte théorique du devis
 * @param {boolean} p.acompteEncaisse  l'acompte client est-il coché « réglé »
 * @returns {{ reste:number, acompteNonFacture:number }}
 *   `acompteNonFacture` > 0 signale un encaissement SANS pièce comptable en face : l'écran
 *   le dit au lieu d'afficher « entièrement facturé », pour qu'on sache quoi réclamer.
 */
export function resteAFacturerDevis({
  devisTTC = 0, totalFactureTTC = 0, totalFactAcompteTTC = 0, acompteTTC = 0, acompteEncaisse = false,
}) {
  const nb = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)
  const acompteNonFacture = acompteEncaisse
    ? Math.max(0, round2(nb(acompteTTC) - nb(totalFactAcompteTTC)))
    : 0
  const reste = Math.max(0, round2(nb(devisTTC) - nb(totalFactureTTC) - acompteNonFacture))
  return { reste, acompteNonFacture }
}
