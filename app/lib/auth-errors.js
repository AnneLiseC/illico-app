// app/lib/auth-errors.js
// Classification d'erreurs Supabase pour l'auth. Sans dépendance (testable seul).

// Distingue une erreur d'AUTH (jeton JWT expiré/invalide → 401) d'une vraie panne réseau
// ou d'un refus RLS (42501). Sur auth → refresh puis déconnexion ; sur réseau → retry.
export function estErreurAuth(error) {
  if (!error) return false
  const code = String(error.code || '')
  const msg = String(error.message || '').toLowerCase()
  if (code === '42501') return false                 // refus RLS = pas un jeton mort
  return code === 'PGRST301' || code === '401'        // JWT expiré / non autorisé
    || msg.includes('jwt') || msg.includes('token') || msg.includes('unauthor') || msg.includes('credential')
}

// ── Session désynchronisée (bug 01/12/2026) ─────────────────────────────────────
// Quand le renouvellement du jeton échoue pour une raison RÉSEAU (PC qui sort de veille,
// Wi-Fi pas encore remonté), supabase-js ne supprime PAS la session et n'émet AUCUN
// événement (pas de SIGNED_OUT) : l'application se croit connectée, mais getSession()
// rend null et chaque requête part en « anon » → la RLS renvoie 0 ligne, sans erreur.

// La session doit-elle être (re)vérifiée ? Absente, ou expirant dans moins de `margeMs`.
export function sessionAVerifier(session, maintenantMs, margeMs = 120_000) {
  const expMs = session?.expires_at ? session.expires_at * 1000 : 0
  return !session || !expMs || expMs <= maintenantMs + margeMs
}

// Après un renouvellement qui n'a PAS rendu de session : que faire ?
//   'reessayer'   → panne réseau transitoire (AuthRetryableFetchError) : on garde la
//                   session, le prochain retour au premier plan / retour réseau réessaiera ;
//   'deconnecter' → plus aucune session valide : déconnexion locale → SIGNED_OUT →
//                   l'application revient au login au lieu d'afficher des listes vides.
export function issueRenouvellementEchoue(error) {
  return error?.name === 'AuthRetryableFetchError' ? 'reessayer' : 'deconnecter'
}

// Échec RÉSEAU alors que le navigateur se dit en ligne (Wi-Fi qui finit de remonter au
// réveil) : relances automatiques après 5 s, 15 s puis 30 s, 3 au maximum. `tentative` =
// nombre de relances déjà programmées. Renvoie le délai en ms, ou null (plus de relance :
// hors ligne → l'événement 'online' prendra le relais ; quota atteint → prochain focus).
// ⚠️ @supabase/auth-js ≥ 2.10x met en cache un échec de renouvellement 60 s : à la mise à
// jour de la dépendance, ces relances (cumul 5/20/50 s) tomberaient dans ce délai → revoir.
export const DELAIS_RELANCE_SESSION_MS = [5_000, 15_000, 30_000]
export function prochainDelaiRelance(tentative, enLigne) {
  if (!enLigne) return null
  return DELAIS_RELANCE_SESSION_MS[tentative] ?? null
}
