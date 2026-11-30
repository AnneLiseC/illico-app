'use client'
// Paramétrage de la prestation « Dossier urbanisme » (onglet Devis & artisans).
// Les RÈGLEMENTS (client → CTP, CTP/offreur → partenaire) se cochent dans l'onglet
// Suivi financier, avec les autres échéances — pas ici.
// Partenaire = un artisan choisi dans la liste (FK), pré-rempli avec le dernier utilisé
// sur une prestation urbanisme : aucun nom ni id en dur.
import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { aujourdhuiParis } from '../../lib/dates'
import { erreurAffichable } from '../../lib/erreurs'
import { preparerPrestation, confirmationPassageOffert } from '../../lib/prestations'
import { URBANISME_PRIX_CLIENT_TTC_DEFAUT, URBANISME_COUT_PARTENAIRE_DEFAUT } from '../../lib/finance'

const formDepuis = (p) => ({
  statut: p?.statut || 'facture',
  artisan_id: p?.artisan_id || '',
  prix_client_ttc: String(p?.prix_client_ttc ?? URBANISME_PRIX_CLIENT_TTC_DEFAUT),
  cout_partenaire: String(p?.cout_partenaire ?? URBANISME_COUT_PARTENAIRE_DEFAUT),
  offert_par: p?.offert_par || '',
  date_facture: p?.date_facture || '',
  date_reglement_client: p?.date_reglement_client || '',
  date_reglement_partenaire: p?.date_reglement_partenaire || '',
})

const lab = { fontSize: 11, fontWeight: 600, color: 'var(--ink-900)', display: 'block', marginBottom: 4 }

export default function PrestationUrbanismePanel({ dossierId, prestation, artisans, partAgente, setErreur, onSaved, fmt }) {
  const [form, setForm] = useState(null)          // null = lecture ; objet = édition
  const [busy, setBusy] = useState(false)
  const [dernierArtisanId, setDernierArtisanId] = useState(null)

  // Dernier partenaire utilisé sur une prestation urbanisme (pré-remplissage à la création).
  useEffect(() => {
    if (prestation) return
    let annule = false
    supabase.from('prestations_partenaires').select('artisan_id')
      .eq('type', 'urbanisme').order('created_at', { ascending: false }).limit(1)
      .then(({ data, error }) => {
        if (annule) return
        if (error) { setErreur?.(`Dernier partenaire : ${erreurAffichable(error)}`); return }
        setDernierArtisanId(data?.[0]?.artisan_id || null)
      })
    return () => { annule = true }
  }, [prestation, setErreur])

  const ouvrir = () => {
    const f = formDepuis(prestation)
    if (!prestation) { f.artisan_id = dernierArtisanId || ''; f.date_facture = aujourdhuiParis() }
    setForm(f)
  }
  const maj = (champ, valeur) => setForm(f => {
    const n = { ...f, [champ]: valeur }
    // Facturé : date de facture pré-remplie (aujourd'hui, Paris) si vide.
    if (champ === 'statut' && valeur === 'facture' && !n.date_facture) n.date_facture = aujourdhuiParis()
    // Part agente à 0 : seule la société peut offrir.
    if (champ === 'statut' && valeur === 'offert' && !(partAgente > 0)) n.offert_par = 'societe'
    return n
  })

  const enregistrer = async () => {
    const { payload, erreur } = preparerPrestation(form, { partAgente })
    if (erreur) { setErreur?.(erreur); return }
    const question = confirmationPassageOffert(prestation, form)
    if (question && !confirm(question)) return
    setBusy(true)
    const requete = prestation
      ? supabase.from('prestations_partenaires').update(payload).eq('id', prestation.id).select().single()
      : supabase.from('prestations_partenaires').insert({ ...payload, dossier_id: dossierId }).select().single()
    const { data, error } = await requete
    setBusy(false)
    if (error) { setErreur?.(`Dossier urbanisme : ${erreurAffichable(error)}`); return }
    setForm(null)
    onSaved?.(data)
  }

  const supprimer = async () => {
    if (!prestation || !confirm('Supprimer le dossier urbanisme de ce chantier ?')) return
    setBusy(true)
    const { error } = await supabase.from('prestations_partenaires').delete().eq('id', prestation.id)
    setBusy(false)
    if (error) { setErreur?.(`Dossier urbanisme : ${erreurAffichable(error)}`); return }
    setForm(null)
    onSaved?.(null)
  }

  const nomPartenaire = artisans.find(a => a.id === prestation?.artisan_id)?.entreprise || '—'

  return (
    <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
      <div style={{ padding: '14px 22px', borderBottom: '1px solid var(--ink-200)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div>
          <h2 className="page" style={{ fontSize: 16 }}>Dossier urbanisme</h2>
          <div className="eyebrow" style={{ marginTop: 4 }}>Déclaration préalable / permis · règlements dans « Suivi financier »</div>
        </div>
        {!form && (prestation
          ? <button type="button" className="btn btn-ghost" style={{ fontSize: 12 }} onClick={ouvrir}>Modifier</button>
          : <button type="button" className="btn btn-ghost" style={{ fontSize: 12 }} onClick={ouvrir}>+ Ajouter</button>)}
      </div>

      {!form && prestation && (
        <div style={{ padding: '14px 22px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 14, fontSize: 13 }}>
          <div><span style={lab}>Statut</span>{prestation.statut === 'offert' ? `Offert par ${prestation.offert_par === 'agente' ? "l'agente" : 'la société'}` : 'Facturé au client'}</div>
          <div><span style={lab}>Partenaire</span>{nomPartenaire}</div>
          <div><span style={lab}>Prix client TTC</span>{fmt(prestation.prix_client_ttc)}</div>
          <div><span style={lab}>Coût partenaire (sans TVA)</span>{fmt(prestation.cout_partenaire)}</div>
          {prestation.statut === 'facture' && <div><span style={lab}>Date de facture</span>{prestation.date_facture ? new Date(prestation.date_facture).toLocaleDateString('fr-FR') : '—'}</div>}
        </div>
      )}
      {!form && !prestation && (
        <div style={{ padding: '14px 22px', fontSize: 12.5, color: 'var(--ink-500)' }}>Aucun dossier urbanisme sur ce chantier.</div>
      )}

      {form && (
        <div style={{ padding: '14px 22px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 14 }}>
            <label><span style={lab}>Statut</span>
              <select className="input" value={form.statut} onChange={e => maj('statut', e.target.value)} style={{ height: 40, width: '100%' }}>
                <option value="facture">Facturé au client</option>
                <option value="offert">Offert</option>
              </select>
            </label>
            {form.statut === 'offert' && (
              <label><span style={lab}>Offert par</span>
                <select className="input" value={form.offert_par} onChange={e => maj('offert_par', e.target.value)} style={{ height: 40, width: '100%' }}>
                  <option value="">— Choisir —</option>
                  {partAgente > 0 && <option value="agente">L&apos;agente</option>}
                  <option value="societe">La société</option>
                </select>
              </label>
            )}
            <label><span style={lab}>Partenaire</span>
              <select className="input" value={form.artisan_id} onChange={e => maj('artisan_id', e.target.value)} style={{ height: 40, width: '100%' }}>
                <option value="">— Choisir —</option>
                {artisans.map(a => <option key={a.id} value={a.id}>{a.entreprise}</option>)}
              </select>
            </label>
            <label><span style={lab}>Prix client TTC (€)</span>
              <input className="input" type="number" step="0.01" min="0" value={form.prix_client_ttc} onChange={e => maj('prix_client_ttc', e.target.value)} style={{ height: 40, width: '100%' }} />
            </label>
            <label><span style={lab}>Coût partenaire, sans TVA (€)</span>
              <input className="input" type="number" step="0.01" min="0" value={form.cout_partenaire} onChange={e => maj('cout_partenaire', e.target.value)} style={{ height: 40, width: '100%' }} />
            </label>
            {form.statut === 'facture' && (
              <label><span style={lab}>Date de facture *</span>
                <input className="input" type="date" value={form.date_facture} onChange={e => maj('date_facture', e.target.value)} style={{ height: 40, width: '100%' }} />
              </label>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            {prestation && <button type="button" className="btn btn-ghost" style={{ fontSize: 12, color: '#b91c1c', marginRight: 'auto' }} disabled={busy} onClick={supprimer}>Supprimer</button>}
            <button type="button" className="btn btn-ghost" style={{ fontSize: 12 }} disabled={busy} onClick={() => setForm(null)}>Annuler</button>
            <button type="button" className="btn btn-primary" style={{ fontSize: 12 }} disabled={busy} onClick={enregistrer}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button>
          </div>
        </div>
      )}
    </div>
  )
}
