# Dette technique — suivi

Points connus, **volontairement non corrigés** dans le lot où ils ont été repérés.
Chaque entrée : constat, impact, correction prévue, prérequis.

---

## DT-1 — Arrondi TTC ÷ 1,2 au demi-centime (`finance.js`) · repéré le 30/11/2026

**Constat.** Les conversions TTC → HT passent par `round2(ttc / 1.2)`. Quand la division tombe
pile sur un demi-centime, le flottant JavaScript la stocke juste en dessous et l'arrondi part
du mauvais côté. Exemple : 333,33 ÷ 1,2 = 277,775 → stocké 277,77499… → **277,77 au lieu de
277,78**.

**Sites concernés (non exhaustif, à relever) :** HT des frais de consultation
(`calculateFraisFinance`), HT du courtage et du solde AMO (`honorairesCore`), courtage réel
(`calculateCourtageReel`) — tout `round2(x / TVA_…)`.

**Impact.** 1 centime, uniquement sur les montants TTC dont la division tombe sur un
demi-centime. Rare, mais contraire à la règle « un total = la somme des chiffres affichés ».

**Déjà traité :** `calculatePrestationsPartenaires` (lot prestations partenaires, 30/11/2026)
calcule son HT en centimes entiers.

**Correction prévue (lot dédié, avec validation explicite — `finance.js` est protégé) :**
1. UNE fonction partagée `ttcVersHT(ttc, tva)` en **centimes entiers** :
   `Math.round(Math.round(ttc * 100) * 100 / Math.round(tva * 100)) / 100`,
   utilisée par TOUS les sites de conversion (y compris `calculatePrestationsPartenaires`).
2. **Avant** de l'appliquer : relevé en base des montants qui bougeraient d'1 centime
   (dossiers, lignes de suivi, factures agente déjà émises), pour décider du traitement de
   l'historique.

**À ne pas faire :** généraliser l'astuce `+ Number.EPSILON` de `round2` — insuffisante à ces
magnitudes (EPSILON ≈ 2,2·10⁻¹⁶, l'erreur de représentation de 277,775 est bien plus grande).

---

## DT-2 — Prestation partenaire impossible sur un ESTIMO non basculé · repéré le 30/11/2026

**Constat.** Le paramétrage du dossier urbanisme est dans l'onglet « Devis & artisans », qui
est masqué sur un dossier ESTIMO avant bascule (`ONGLETS_ESTIMO`, `app/chantiers/[id]/page.js`).
Décision du 30/11/2026 : on ne touche pas aux onglets ESTIMO ; la prestation se saisit APRÈS
bascule, avec sa date de facture réelle (saisie manuelle, peut être antérieure).

**Impact.** Un ESTIMO qui ne bascule jamais en chantier ne peut pas porter de prestation
urbanisme (DP lancée pendant les études mais projet abandonné).

**Correction prévue :** à traiter avec la refonte du module ESTIMO.

---

## DT-3 — Relances de session et montée de version de @supabase/auth-js · repéré le 01/12/2026

**Constat.** Le correctif de session (PR #588) relance le renouvellement du jeton à 5 s,
15 s puis 30 s après un échec réseau (`app/lib/auth-context.js`, délais dans
`prochainDelaiRelance`, `app/lib/auth-errors.js`). La version verrouillée de
`@supabase/auth-js` (2.99.2) réessaie immédiatement : ces relances sont effectives.

**Risque.** Les versions récentes de `@supabase/auth-js` (vu en 2.120) mémorisent un
échec de renouvellement pendant 60 s (`REFRESH_FAILURE_COOLDOWN_MS`) et renvoient cet
échec sans rappeler le serveur. Les relances (cumul 5 / 20 / 50 s) tomberaient toutes
dans cette fenêtre et deviendraient inopérantes.

**À faire lors de toute montée de version au-delà de 2.99 :** revoir les délais
(relances au-delà de 60 s), et vérifier que le comportement « échec réseau → pas de
SIGNED_OUT, session conservée » est toujours le même.
