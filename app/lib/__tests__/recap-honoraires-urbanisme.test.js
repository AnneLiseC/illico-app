// app/lib/__tests__/recap-honoraires-urbanisme.test.js
// Document CLIENT — bloc « Honoraires » (RecapHonoraires) avec un dossier urbanisme :
//   facturé → ligne « Dossier urbanisme » incluse dans TOUS les TOTAL CHANTIER ;
//   offert  → inclus au tarif standard, « Dossier urbanisme offert » en déduction,
//             absent de « votre tarif » ;
//   jamais de coût partenaire ni de marge sur le document.
// L'arbre React est parcouru tel quel (pas de rendu PDF) : on lit les textes dans l'ordre.

import { describe, it, expect } from 'vitest'
import RecapHonoraires from '../pdf/RecapHonoraires.js'

const textes = (el, out = []) => {
  if (el === null || el === undefined || el === false) return out
  if (typeof el === 'string' || typeof el === 'number') { out.push(String(el)); return out }
  if (Array.isArray(el)) { el.forEach(e => textes(e, out)); return out }
  textes(el.props?.children, out)
  return out
}
const nbsp = (s) => s.replace(/ /g, ' ')
const lire = (props) => textes(RecapHonoraires(props)).map(nbsp)
// Valeur affichée juste après un libellé (première occurrence à partir de `depuis`).
const apres = (t, libelle, depuis = 0) => t[t.indexOf(libelle, depuis) + 1]

const devis = [{ id: 'd1', statut: 'accepte', montant_ht: 10000, montant_ttc: 11000, date_signature: '2026-03-01' }]
const urba = (o) => ({ id: 'p', type: 'urbanisme', prix_client_ttc: 500, cout_partenaire: 300, ...o })
const dossier = (typologie, prestations) => ({
  typologie, taux_courtage: 0.06, honoraires_amo_taux: 9, frais_consultation: 0, prestations_partenaires: prestations,
})

describe('RecapHonoraires — dossier urbanisme', () => {
  it('courtage, facturé : ligne 500 et TOTAL CHANTIER = 11 000 + 660 + 500', () => {
    const t = lire({ dossier: dossier('courtage', [urba({ statut: 'facture' })]), devis, suiviFinancier: [] })
    expect(apres(t, 'Dossier urbanisme')).toBe('500,00 €')
    expect(apres(t, 'TOTAL CHANTIER si COURTAGE')).toBe('12 160,00 €')
    expect(t).not.toContain('Tarif standard')            // aucun écart à expliquer
  })

  it('courtage, offert : standard 12 160 (500 inclus), « offert » −500, votre tarif 11 660', () => {
    const t = lire({ dossier: dossier('courtage', [urba({ statut: 'offert', offert_par: 'societe' })]), devis, suiviFinancier: [] })
    const iStd = t.indexOf('Tarif standard'), iVotre = t.indexOf('Votre tarif')
    expect(iStd).toBeGreaterThan(-1)
    expect(apres(t, 'Dossier urbanisme', iStd)).toBe('500,00 €')
    expect(apres(t, 'TOTAL CHANTIER si COURTAGE (tarif standard)')).toBe('12 160,00 €')
    expect(apres(t, 'Dossier urbanisme offert')).toBe('— 500,00 €')
    expect(t.slice(iVotre)).not.toContain('Dossier urbanisme')
    expect(apres(t, 'TOTAL CHANTIER si COURTAGE')).toBe('11 660,00 €')
  })

  // Contrôle de somme côté client, bloc courtage : TOTAL standard − toutes les lignes en
  // déduction (« — x ») du bloc = TOTAL votre tarif. La ligne « offert » a EXACTEMENT la
  // présentation des remises existantes (même fonction ligneRemise, préfixe « — »).
  const montant = (s) => Number(s.replace(/[—\s€]/g, '').replace(',', '.'))
  const controleSomme = (t) => {
    const std   = montant(apres(t, 'TOTAL CHANTIER si COURTAGE (tarif standard)'))
    const votre = montant(apres(t, 'TOTAL CHANTIER si COURTAGE'))
    const deductions = t.filter(x => x.startsWith('— ')).map(montant)
    return { std, votre, deductions, somme: Math.round((std - deductions.reduce((s, v) => s + v, 0)) * 100) / 100 }
  }

  it('courtage, offert : même présentation que les remises et somme exacte', () => {
    const t = lire({ dossier: dossier('courtage', [urba({ statut: 'offert', offert_par: 'societe' })]), devis, suiviFinancier: [] })
    const c = controleSomme(t)
    expect(c.deductions).toEqual([500])
    expect(c.somme).toBe(c.votre)                     // 12 160 − 500 = 11 660
  })

  it('courtage, offert + taux remisé (5 %) + frais remboursés : somme exacte avec toutes les remises', () => {
    const d = { ...dossier('courtage', [urba({ statut: 'offert', offert_par: 'societe' })]), taux_courtage: 0.05, frais_consultation: 150, frais_statut: 'rembourse' }
    const t = lire({ dossier: d, devis, suiviFinancier: [] })
    const c = controleSomme(t)
    expect(c.std).toBe(12160)                          // 11 000 + 660 + 500
    expect(c.deductions.sort((a, b) => a - b)).toEqual([110, 150, 500]) // remise taux, remise frais, urbanisme offert
    expect(c.votre).toBe(11400)                        // 11 000 + 550 − 150
    expect(c.somme).toBe(c.votre)
  })

  it('AMO, facturé : TOTAL CHANTIER = 11 000 + 1 650 + 500, après le total honoraire', () => {
    const t = lire({ dossier: dossier('amo', [urba({ statut: 'facture' })]), devis, suiviFinancier: [] })
    expect(t.indexOf('Dossier urbanisme')).toBeGreaterThan(t.indexOf('Total honoraire (15,0%)'))
    expect(apres(t, 'TOTAL CHANTIER si AMO')).toBe('13 150,00 €')
  })

  it('AMO, offert : standard 13 150, transition « offert » −500, votre tarif 12 650', () => {
    const t = lire({ dossier: dossier('amo', [urba({ statut: 'offert', offert_par: 'agente' })]), devis, suiviFinancier: [] })
    const iVotre = t.indexOf('Votre tarif')
    expect(apres(t, 'TOTAL CHANTIER si AMO (tarif standard)')).toBe('13 150,00 €')
    const iOffert = t.indexOf('Dossier urbanisme offert')
    expect(iOffert).toBeGreaterThan(t.indexOf('TOTAL CHANTIER si AMO (tarif standard)'))
    expect(iOffert).toBeLessThan(iVotre)
    expect(t.slice(iVotre)).not.toContain('Dossier urbanisme')
    expect(apres(t, 'TOTAL CHANTIER si AMO')).toBe('12 650,00 €')
  })

  it('jamais de coût partenaire ni de marge sur le document', () => {
    for (const statut of ['facture', 'offert']) {
      for (const typo of ['courtage', 'amo']) {
        const t = lire({ dossier: dossier(typo, [urba({ statut, offert_par: statut === 'offert' ? 'societe' : null })]), devis, suiviFinancier: [] })
        expect(t.join('|')).not.toMatch(/300,00|116,67|marge|partenaire|Esquiss/i)
      }
    }
  })

  it('sans prestation : rendu inchangé (aucune ligne urbanisme)', () => {
    const t = lire({ dossier: dossier('courtage', []), devis, suiviFinancier: [] })
    expect(t.join('|')).not.toMatch(/urbanisme/)
    expect(apres(t, 'TOTAL CHANTIER si COURTAGE')).toBe('11 660,00 €')
  })
})
