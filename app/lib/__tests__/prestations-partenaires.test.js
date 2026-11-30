// app/lib/__tests__/prestations-partenaires.test.js
// Prestations partenaires (ex. dossier urbanisme Esquiss) — règles du 30/11/2026 :
//   facturé : marge HT = prix TTC ÷ 1,2 − coût (sans TVA), partagée au part_agente ;
//   offert  : charge 100 % de l'offreur ; 'agente' tenue à part (hors gains partagés) ;
//   jamais dans la base honoraires, l'apporteur ni les royalties.

import { describe, it, expect } from 'vitest'
import { calculatePrestationsPartenaires, calculateDossierFinance } from '../finance.js'
import { computeCAMensuel, computeCABreakdown, computeRoyalties, computeFactureClient, mouvementsPrestations } from '../ca-reel.js'

const facture = { id: 'p1', type: 'urbanisme', statut: 'facture', prix_client_ttc: 500, cout_partenaire: 300 }
const devis = [{ id: 'd1', statut: 'accepte', montant_ht: 10000, montant_ttc: 11000, commission_pourcentage: 0.15, apporteur_inclus: true }]
const base = {
  typologie: 'courtage', part_agente: 0.6, taux_courtage: 0.06,
  devis_artisans: devis, apporteur_actif: true, client: { apporteur_pourcentage: 3, apporteur_base: 'total_chantier' },
}

describe('calculatePrestationsPartenaires', () => {
  it('facturé 500 TTC / 300 : marge 116,67 partagée 60/40', () => {
    const r = calculatePrestationsPartenaires({ part_agente: 0.6, prestations_partenaires: [facture] })
    expect(r.prixHT).toBe(416.67)
    expect(r.marge).toBe(116.67)
    expect(r.parts).toEqual({ agente: 70, admin: 46.67 })
    expect(r.chargeAgente).toBe(0)
    expect(r.chargeSociete).toBe(0)
  })

  it('montants modifiés : 600 TTC / 350 → marge 150', () => {
    const r = calculatePrestationsPartenaires({ part_agente: 0.5, prestations_partenaires: [{ ...facture, prix_client_ttc: 600, cout_partenaire: 350 }] })
    expect(r.marge).toBe(150)
    expect(r.parts).toEqual({ agente: 75, admin: 75 })
  })

  it("offert par l'agente : aucune marge, charge agente 300", () => {
    const r = calculatePrestationsPartenaires({ part_agente: 0.6, prestations_partenaires: [{ ...facture, statut: 'offert', offert_par: 'agente' }] })
    expect(r.marge).toBe(0)
    expect(r.prixHT).toBe(0)
    expect(r.parts).toEqual({ agente: 0, admin: 0 })
    expect(r.chargeAgente).toBe(300)
    expect(r.chargeSociete).toBe(0)
  })

  it('offert par la société : charge société 300, agente non impactée', () => {
    const r = calculatePrestationsPartenaires({ part_agente: 0.6, prestations_partenaires: [{ ...facture, statut: 'offert', offert_par: 'societe' }] })
    expect(r.chargeSociete).toBe(300)
    expect(r.chargeAgente).toBe(0)
  })

  it("date d'encaissement : seulement si facturé et réglé par le client", () => {
    const r = calculatePrestationsPartenaires({ prestations_partenaires: [
      { ...facture, date_reglement_client: '2026-12-05' },
      { ...facture, id: 'p2' },
    ] })
    expect(r.lignes.map(l => l.dateEncaissement)).toEqual(['2026-12-05', null])
  })

  it.each([
    ['dossier vide', {}],
    ['prestations undefined', { prestations_partenaires: undefined }],
    ['prestations null', { prestations_partenaires: null }],
    ['dossier null', null],
  ])('aucune prestation (%s) → totaux à 0', (_, dossier) => {
    expect(calculatePrestationsPartenaires(dossier)).toEqual({
      lignes: [], prixHT: 0, marge: 0, parts: { agente: 0, admin: 0 }, chargeAgente: 0, chargeSociete: 0,
    })
  })

  it('part admin = marge − part agente : somme exacte au centime (taux non rond, plusieurs lignes)', () => {
    const r = calculatePrestationsPartenaires({ part_agente: 0.333, prestations_partenaires: [
      { ...facture, id: 'a' },
      { ...facture, id: 'b', prix_client_ttc: 517, cout_partenaire: 299.99 },
      { ...facture, id: 'c', prix_client_ttc: 333.33, cout_partenaire: 101.01 },
    ] })
    const round2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100
    for (const l of r.lignes) {
      expect(l.marge).toBe(round2(l.prixHT - l.cout))
      expect(Math.round((l.parts.agente + l.parts.admin) * 100)).toBe(Math.round(l.marge * 100))
    }
    expect(r.lignes.map(l => l.prixHT)).toEqual([416.67, 430.83, 277.78])
    expect(r.lignes.map(l => l.marge)).toEqual([116.67, 130.84, 176.77])
    expect(r.marge).toBe(424.28)
    expect(Math.round((r.parts.agente + r.parts.admin) * 100)).toBe(Math.round(r.marge * 100))
  })
})

describe('calculateDossierFinance — isolation des prestations', () => {
  const sans = calculateDossierFinance(base)
  const avec = calculateDossierFinance({ ...base, prestations_partenaires: [facture] })

  it('honoraires, apporteur, commissions et royalties INCHANGÉS', () => {
    expect(avec.honoraires).toEqual(sans.honoraires)
    expect(avec.honorairesPrevi).toEqual(sans.honorairesPrevi)
    expect(avec.apporteur).toEqual(sans.apporteur)
    expect(avec.commissions).toEqual(sans.commissions)
    expect(avec.royalties).toEqual(sans.royalties)
  })

  it('gains prévisionnels : + parts de la marge', () => {
    expect(avec.gains.netsPrevi.agente).toBe(Math.round((sans.gains.netsPrevi.agente + 70) * 100) / 100)
    expect(avec.gains.netsPrevi.admin).toBe(Math.round((sans.gains.netsPrevi.admin + 46.67) * 100) / 100)
  })

  it("offert agente : gains prévi inchangés (charge tenue à part)", () => {
    const off = calculateDossierFinance({ ...base, prestations_partenaires: [{ ...facture, statut: 'offert', offert_par: 'agente' }] })
    expect(off.gains.netsPrevi).toEqual(sans.gains.netsPrevi)
    expect(off.prestations.chargeAgente).toBe(300)
  })

  it('offert société : −300 côté admin seulement', () => {
    const off = calculateDossierFinance({ ...base, prestations_partenaires: [{ ...facture, statut: 'offert', offert_par: 'societe' }] })
    expect(off.gains.netsPrevi.agente).toBe(sans.gains.netsPrevi.agente)
    expect(off.gains.netsPrevi.admin).toBe(Math.round((sans.gains.netsPrevi.admin - 300) * 100) / 100)
  })
})

// ── CA réel / facturé client (ca-reel.js) ───────────────────────────────────

describe('ca-reel — prestations partenaires', () => {
  // Dossier SANS autre produit (frais 0, aucun devis) : on isole la prestation.
  const dos = (prestations) => ({
    id: 'x', typologie: 'courtage', part_agente: 0.6, frais_consultation: 0, frais_statut: null,
    date_signature_contrat: '2026-03-01', devis_artisans: [], suivi_financier: [],
    prestations_partenaires: prestations,
  })
  const regle  = { ...facture, date_reglement_client: '2026-05-12' }
  const nonRegle = { ...facture }
  const offSoc = { ...facture, id: 'p2', statut: 'offert', offert_par: 'societe', date_reglement_partenaire: '2026-06-01' }
  const offAg  = { ...facture, id: 'p3', statut: 'offert', offert_par: 'agente', date_reglement_partenaire: '2026-06-02' }

  it('marge reconnue à la date de règlement client, rien tant que non réglée', () => {
    expect(computeCAMensuel([dos([regle])], 2026)).toEqual({ 5: 116.67 })
    expect(computeCAMensuel([dos([nonRegle])], 2026)).toEqual({})
  })

  it("mode société : marge − part agente (46,67) ; offert société : −300 en entier", () => {
    const m = computeCAMensuel([dos([regle, offSoc])], 2026, 'societe')
    expect(m[5]).toBeCloseTo(46.67, 2)
    expect(m[6]).toBe(-300)
  })

  it("offert agente : n'apparaît dans AUCUN CA (ni agence, ni société, ni ventilation)", () => {
    expect(computeCAMensuel([dos([offAg])], 2026)).toEqual({})
    expect(computeCAMensuel([dos([offAg])], 2026, 'societe')).toEqual({})
    expect(computeCABreakdown([dos([offAg])], 2026).total).toBe(0)
  })

  it('ventilation : poste prestations = marge − charge société, inclus dans le total', () => {
    const b = computeCABreakdown([dos([regle, offSoc, offAg])], 2026)
    expect(b.prestations).toBe(-183.33)
    expect(b.total).toBe(-183.33)
    expect(b.apporteur).toBe(0)
  })

  it('aucune royalty sur les prestations', () => {
    expect(computeRoyalties([dos([regle, offSoc, offAg])], 2026).total).toBe(0)
  })

})

describe('computeFactureClient — prestations à leur date_facture', () => {
  const p = (o) => ({ ...facture, ...o })
  const dossierFC = (o) => ({
    id: 'fc', typologie: 'courtage', part_agente: 0.6, frais_consultation: 600, frais_statut: 'regle',
    devis_artisans: [], suivi_financier: [], ...o,
  })

  it('dossier SANS contrat signé : prestation comptée à sa date_facture, frais non comptés (inchangé)', () => {
    const f = computeFactureClient([dossierFC({ date_signature_contrat: null,
      prestations_partenaires: [p({ date_facture: '2026-04-15' })] })], 2026)
    expect(f).toEqual({ frais: 0, honoraires: 0, prestations: 416.67, total: 416.67, parMois: { 4: 416.67 } })
  })

  it('contrat signé en N-1, date_facture en N : prestation en N, frais restent en N-1', () => {
    const d = dossierFC({ date_signature_contrat: '2025-12-10', prestations_partenaires: [p({ date_facture: '2026-02-03' })] })
    const n  = computeFactureClient([d], 2026)
    const n1 = computeFactureClient([d], 2025)
    expect(n).toEqual({ frais: 0, honoraires: 0, prestations: 416.67, total: 416.67, parMois: { 2: 416.67 } })
    expect(n1.prestations).toBe(0)
    expect(n1.frais).toBe(500)          // 600 TTC ÷ 1,2 — rangés à la signature, comme avant
    expect(n1.parMois).toEqual({ 12: 500 })
  })

  it('offerte : jamais comptée ; facturée sans date_facture : non comptée', () => {
    const f = computeFactureClient([dossierFC({ date_signature_contrat: '2026-03-01', prestations_partenaires: [
      p({ id: 'o', statut: 'offert', offert_par: 'societe', date_facture: '2026-03-05' }),   // impossible en base (CHECK), ignorée par le code
      p({ id: 's' }),                                                                       // facturée sans date
    ] })], 2026)
    expect(f.prestations).toBe(0)
    expect(f.total).toBe(500)           // les frais seuls
  })
})

// ── Mouvements datés (règle unique CA réel / Finances / F1) ──────────────────
describe('mouvementsPrestations', () => {
  const lignes = (rows) => calculatePrestationsPartenaires({ part_agente: 0.6, prestations_partenaires: rows }).lignes

  it('facturé réglé : marge + part agente à la date de règlement client', () => {
    expect(mouvementsPrestations(lignes([{ ...facture, date_reglement_client: '2026-05-12', date_reglement_partenaire: '2026-05-20' }])))
      .toEqual([{ date: '2026-05-12', margeNet: 116.67, margeAgente: 70, chargeSociete: 0, chargeAgente: 0 }])
  })

  it('facturé non réglé : aucun mouvement (le paiement à Esquiss ne crée pas de charge)', () => {
    expect(mouvementsPrestations(lignes([{ ...facture, date_reglement_partenaire: '2026-05-20' }]))).toEqual([])
  })

  it('offert société : charge société à la date de règlement partenaire', () => {
    expect(mouvementsPrestations(lignes([{ ...facture, statut: 'offert', offert_par: 'societe', date_reglement_partenaire: '2026-06-01' }])))
      .toEqual([{ date: '2026-06-01', margeNet: 0, margeAgente: 0, chargeSociete: 300, chargeAgente: 0 }])
  })

  it('offert agente : charge agente seule (aucune marge, aucune charge société)', () => {
    expect(mouvementsPrestations(lignes([{ ...facture, statut: 'offert', offert_par: 'agente', date_reglement_partenaire: '2026-06-02' }])))
      .toEqual([{ date: '2026-06-02', margeNet: 0, margeAgente: 0, chargeSociete: 0, chargeAgente: 300 }])
  })

  it('offert non réglé au partenaire : aucun mouvement réel', () => {
    expect(mouvementsPrestations(lignes([{ ...facture, statut: 'offert', offert_par: 'societe' }]))).toEqual([])
  })
})
