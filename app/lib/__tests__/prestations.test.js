// app/lib/__tests__/prestations.test.js
// Saisie d'une prestation partenaire : contrôles et payload (app/lib/prestations.js).

import { describe, it, expect } from 'vitest'
import { preparerPrestation, confirmationPassageOffert } from '../prestations.js'

const base = { statut: 'facture', artisan_id: 'a1', prix_client_ttc: '500', cout_partenaire: '300', date_facture: '2026-12-01' }

describe('preparerPrestation', () => {
  it('facturé complet → payload, montants en nombres, offert_par null', () => {
    expect(preparerPrestation(base, { partAgente: 0.6 })).toEqual({ payload: {
      type: 'urbanisme', statut: 'facture', artisan_id: 'a1', prix_client_ttc: 500, cout_partenaire: 300,
      offert_par: null, date_facture: '2026-12-01', date_reglement_client: null, date_reglement_partenaire: null,
    } })
  })

  it('virgule décimale acceptée', () => {
    expect(preparerPrestation({ ...base, prix_client_ttc: '517,50' }).payload.prix_client_ttc).toBe(517.5)
  })

  it('facturé sans date de facture → refusé', () => {
    expect(preparerPrestation({ ...base, date_facture: '' }).erreur).toMatch(/date de facture/)
  })

  it('partenaire manquant / montants invalides → refusé', () => {
    expect(preparerPrestation({ ...base, artisan_id: '' }).erreur).toMatch(/partenaire/)
    expect(preparerPrestation({ ...base, prix_client_ttc: '' }).erreur).toMatch(/Prix/)
    expect(preparerPrestation({ ...base, cout_partenaire: '-1' }).erreur).toMatch(/Coût/)
  })

  it('offert : date de facture et règlement client effacés (contraintes en base)', () => {
    const r = preparerPrestation({ ...base, statut: 'offert', offert_par: 'societe', date_reglement_client: '2026-12-05', date_reglement_partenaire: '2026-12-06' }, { partAgente: 0.6 })
    expect(r.payload).toMatchObject({ statut: 'offert', offert_par: 'societe', date_facture: null, date_reglement_client: null, date_reglement_partenaire: '2026-12-06' })
  })

  it('offert sans « offert par » → refusé', () => {
    expect(preparerPrestation({ ...base, statut: 'offert', offert_par: null }, { partAgente: 0.6 }).erreur).toMatch(/qui offre/)
  })

  it("offert par l'agente : refusé si sa part est 0, accepté sinon", () => {
    expect(preparerPrestation({ ...base, statut: 'offert', offert_par: 'agente' }, { partAgente: 0 }).erreur).toMatch(/0 %/)
    expect(preparerPrestation({ ...base, statut: 'offert', offert_par: 'agente' }, { partAgente: 0.5 }).payload.offert_par).toBe('agente')
  })
})

describe('confirmationPassageOffert', () => {
  const regle = { statut: 'facture', date_reglement_client: '2026-12-05' }

  it('facturé réglé → offert : question avec la date au format JJ/MM/AAAA', () => {
    expect(confirmationPassageOffert(regle, { statut: 'offert' })).toBe('Le règlement client du 05/12/2026 sera effacé. Continuer ?')
  })

  it('pas de confirmation sans règlement client, sans passage à offert, ou à la création', () => {
    expect(confirmationPassageOffert({ statut: 'facture', date_reglement_client: null }, { statut: 'offert' })).toBeNull()
    expect(confirmationPassageOffert(regle, { statut: 'facture' })).toBeNull()
    expect(confirmationPassageOffert(null, { statut: 'offert' })).toBeNull()
  })
})
