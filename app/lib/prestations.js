// app/lib/prestations.js
// Saisie d'une prestation partenaire (ex. dossier urbanisme) : contrôle du formulaire et
// payload d'écriture. Pur, testable — l'écran ne fait qu'appeler et écrire le résultat.
// Les montants (marge, parts) restent l'affaire de finance.js : rien n'est calculé ici.

// Passage facturé → offert sur une prestation DÉJÀ réglée par le client : l'enregistrement
// effacera ce règlement (contrainte en base). Renvoie la question à poser, ou null si
// aucune confirmation n'est nécessaire (pas de règlement client, ou pas de passage à offert).
export function confirmationPassageOffert(prestation, form) {
  if (prestation?.statut !== 'facture' || form?.statut !== 'offert') return null
  const d = prestation?.date_reglement_client
  if (!d) return null
  const [a, m, j] = String(d).slice(0, 10).split('-')
  return `Le règlement client du ${j}/${m}/${a} sera effacé. Continuer ?`
}

// Renvoie { payload } prêt pour insert/update, ou { erreur } (phrase affichable).
//   form       : { statut, artisan_id, prix_client_ttc, cout_partenaire, offert_par,
//                  date_facture, date_reglement_client, date_reglement_partenaire }
//   partAgente : part agente du dossier (fraction). À 0, « offert par l'agente » n'existe
//                pas (option masquée à l'écran) → refusé ici aussi.
export function preparerPrestation(form, { partAgente = 0 } = {}) {
  const nombre = (v) => {
    if (v === '' || v === null || v === undefined) return NaN
    return Number(String(v).replace(',', '.'))
  }
  const statut = form?.statut === 'offert' ? 'offert' : 'facture'
  const prix = nombre(form?.prix_client_ttc)
  const cout = nombre(form?.cout_partenaire)

  if (!form?.artisan_id) return { erreur: 'Choisissez le partenaire.' }
  if (!Number.isFinite(prix) || prix < 0) return { erreur: 'Prix client TTC invalide.' }
  if (!Number.isFinite(cout) || cout < 0) return { erreur: 'Coût partenaire invalide.' }

  let offertPar = null
  if (statut === 'offert') {
    offertPar = form?.offert_par
    if (offertPar !== 'agente' && offertPar !== 'societe') return { erreur: 'Indiquez qui offre la prestation.' }
    if (offertPar === 'agente' && !(partAgente > 0)) return { erreur: "Offert par l'agente impossible : sa part sur ce dossier est de 0 %." }
  } else if (!form?.date_facture) {
    return { erreur: 'La date de facture est obligatoire pour une prestation facturée.' }
  }

  return {
    payload: {
      type: 'urbanisme',
      statut,
      artisan_id: form.artisan_id,
      prix_client_ttc: prix,
      cout_partenaire: cout,
      offert_par: offertPar,
      // Contraintes en base : une prestation offerte n'a ni facture ni règlement client.
      date_facture: statut === 'facture' ? form.date_facture : null,
      date_reglement_client: statut === 'facture' ? (form.date_reglement_client || null) : null,
      date_reglement_partenaire: form?.date_reglement_partenaire || null,
    },
  }
}
