-- ============================================================================
-- 2026-11-30 — Table prestations_partenaires (« Dossier urbanisme (Esquiss) »)
-- ============================================================================
-- ✅ MIGRATION APPLIQUÉE en production le 30/11/2026 (structure identique à la PARTIE B :
--    table, RLS, 4 politiques, 3 index, contraintes vérifiés). PARTIES 1 et 2 de
--    mcp_lecture_seule_oauth.sql relancées. NE PAS REJOUER ce script.
-- ============================================================================
-- Une ligne = une prestation partenaire refacturée (ou offerte) sur un dossier.
-- Règles (validées le 30/11/2026) :
--   • statut 'facture' : client → CTP (prix_client_ttc), CTP → partenaire (cout_partenaire,
--     SANS TVA). Marge HT = prix_client_ttc / 1,2 − cout_partenaire, partagée au part_agente.
--   • statut 'offert'  : aucune facture client ; cout_partenaire = charge 100 % de l'offreur
--     (offert_par 'agente' | 'societe'), un seul règlement offreur → partenaire.
--   • Jamais dans la base des honoraires, ni l'apporteur, ni les royalties.
-- Une date de règlement renseignée vaut « réglé » (pas de colonne statut en doublon).
-- agence_id : réservé (multi-franchise futur), non exploité.
--
-- À EXÉCUTER MANUELLEMENT dans le SQL editor : PARTIE A, lire le résultat, puis PARTIE B.
-- ============================================================================

-- ============================================================================
-- PARTIE A — TEST (BEGIN … ROLLBACK : AUCUNE écriture réelle)
-- Attendu : lignes 1 à 6 toutes « OK », puis 4 politiques
--   (prestations_partenaires_scope PERMISSIVE ALL + 3 oauth_lecture_seule_* RESTRICTIVE).
-- ⚠️ Ne jamais remplacer le ROLLBACK par un COMMIT : les enregistrements de test seraient
--    conservés (incident du 30/11/2026 : ligne du cas 6 enregistrée, supprimée à la main).
-- ============================================================================
BEGIN;

CREATE TABLE public.prestations_partenaires (
  id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dossier_id                 uuid NOT NULL REFERENCES public.dossiers(id) ON DELETE CASCADE,
  artisan_id                 uuid NOT NULL REFERENCES public.artisans(id) ON DELETE RESTRICT,
  agence_id                  uuid REFERENCES public.agences(id) ON DELETE RESTRICT,
  type                       text NOT NULL CHECK (type IN ('urbanisme')),
  statut                     text NOT NULL CHECK (statut IN ('facture', 'offert')),
  prix_client_ttc            numeric NOT NULL CHECK (prix_client_ttc >= 0),
  cout_partenaire            numeric NOT NULL CHECK (cout_partenaire >= 0),
  offert_par                 text CHECK (offert_par IN ('agente', 'societe')),
  date_reglement_client      date,
  date_reglement_partenaire  date,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT prestations_partenaires_offert_par_coherent
    CHECK ((statut = 'offert') = (offert_par IS NOT NULL)),
  CONSTRAINT prestations_partenaires_offert_sans_reglement_client
    CHECK (statut <> 'offert' OR date_reglement_client IS NULL),
  CONSTRAINT prestations_partenaires_une_par_type UNIQUE (dossier_id, type)
);
CREATE INDEX prestations_partenaires_artisan_id_idx ON public.prestations_partenaires(artisan_id);

ALTER TABLE public.prestations_partenaires ENABLE ROW LEVEL SECURITY;

CREATE POLICY prestations_partenaires_scope ON public.prestations_partenaires
  AS PERMISSIVE FOR ALL TO authenticated
  USING (
    ((SELECT get_my_role()) = ANY (ARRAY['admin', 'agente']))
    AND EXISTS (SELECT 1 FROM public.dossiers d WHERE d.id = prestations_partenaires.dossier_id)
  );

CREATE POLICY oauth_lecture_seule_insert ON public.prestations_partenaires
  AS RESTRICTIVE FOR INSERT TO public
  WITH CHECK (((SELECT auth.jwt()) ->> 'client_id') IS NULL);
CREATE POLICY oauth_lecture_seule_update ON public.prestations_partenaires
  AS RESTRICTIVE FOR UPDATE TO public
  USING (((SELECT auth.jwt()) ->> 'client_id') IS NULL)
  WITH CHECK (((SELECT auth.jwt()) ->> 'client_id') IS NULL);
CREATE POLICY oauth_lecture_seule_delete ON public.prestations_partenaires
  AS RESTRICTIVE FOR DELETE TO public
  USING (((SELECT auth.jwt()) ->> 'client_id') IS NULL);

CREATE TEMP TABLE _res (n text, msg text) ON COMMIT DROP;
DO $$
DECLARE dos uuid; art uuid;
BEGIN
  SELECT id INTO dos FROM public.dossiers LIMIT 1;
  SELECT id INTO art FROM public.artisans WHERE entreprise ILIKE '%esquiss%' LIMIT 1;

  INSERT INTO public.prestations_partenaires (dossier_id, artisan_id, type, statut, prix_client_ttc, cout_partenaire)
  VALUES (dos, art, 'urbanisme', 'facture', 500, 300);
  INSERT INTO _res VALUES ('1', 'OK facturé accepté');

  BEGIN
    INSERT INTO public.prestations_partenaires (dossier_id, artisan_id, type, statut, prix_client_ttc, cout_partenaire)
    VALUES (dos, art, 'urbanisme', 'facture', 500, 300);
    INSERT INTO _res VALUES ('2', 'KO doublon (dossier, type) accepté');
  EXCEPTION WHEN unique_violation THEN INSERT INTO _res VALUES ('2', 'OK doublon refusé');
  END;

  DELETE FROM public.prestations_partenaires WHERE dossier_id = dos;

  BEGIN
    INSERT INTO public.prestations_partenaires (dossier_id, artisan_id, type, statut, prix_client_ttc, cout_partenaire)
    VALUES (dos, art, 'urbanisme', 'offert', 500, 300);
    INSERT INTO _res VALUES ('3', 'KO offert sans offert_par accepté');
  EXCEPTION WHEN check_violation THEN INSERT INTO _res VALUES ('3', 'OK offert sans offert_par refusé');
  END;

  BEGIN
    INSERT INTO public.prestations_partenaires (dossier_id, artisan_id, type, statut, prix_client_ttc, cout_partenaire, offert_par)
    VALUES (dos, art, 'urbanisme', 'facture', 500, 300, 'agente');
    INSERT INTO _res VALUES ('4', 'KO facturé avec offert_par accepté');
  EXCEPTION WHEN check_violation THEN INSERT INTO _res VALUES ('4', 'OK facturé avec offert_par refusé');
  END;

  BEGIN
    INSERT INTO public.prestations_partenaires (dossier_id, artisan_id, type, statut, prix_client_ttc, cout_partenaire, offert_par, date_reglement_client)
    VALUES (dos, art, 'urbanisme', 'offert', 500, 300, 'societe', current_date);
    INSERT INTO _res VALUES ('5', 'KO offert avec règlement client accepté');
  EXCEPTION WHEN check_violation THEN INSERT INTO _res VALUES ('5', 'OK offert avec règlement client refusé');
  END;

  INSERT INTO public.prestations_partenaires (dossier_id, artisan_id, type, statut, prix_client_ttc, cout_partenaire, offert_par, date_reglement_partenaire)
  VALUES (dos, art, 'urbanisme', 'offert', 500, 300, 'agente', current_date);
  INSERT INTO _res VALUES ('6', 'OK offert agente accepté');
END $$;

SELECT n, msg FROM _res
UNION ALL
SELECT 'politique', policyname || ' · ' || permissive || ' · ' || cmd
  FROM pg_policies WHERE schemaname = 'public' AND tablename = 'prestations_partenaires'
ORDER BY 1, 2;

ROLLBACK;

-- ============================================================================
-- PARTIE B — APPLICATION (après une PARTIE A entièrement « OK »)
-- ============================================================================
BEGIN;

CREATE TABLE public.prestations_partenaires (
  id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dossier_id                 uuid NOT NULL REFERENCES public.dossiers(id) ON DELETE CASCADE,
  artisan_id                 uuid NOT NULL REFERENCES public.artisans(id) ON DELETE RESTRICT,
  agence_id                  uuid REFERENCES public.agences(id) ON DELETE RESTRICT,
  type                       text NOT NULL CHECK (type IN ('urbanisme')),
  statut                     text NOT NULL CHECK (statut IN ('facture', 'offert')),
  prix_client_ttc            numeric NOT NULL CHECK (prix_client_ttc >= 0),
  cout_partenaire            numeric NOT NULL CHECK (cout_partenaire >= 0),
  offert_par                 text CHECK (offert_par IN ('agente', 'societe')),
  date_reglement_client      date,
  date_reglement_partenaire  date,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT prestations_partenaires_offert_par_coherent
    CHECK ((statut = 'offert') = (offert_par IS NOT NULL)),
  CONSTRAINT prestations_partenaires_offert_sans_reglement_client
    CHECK (statut <> 'offert' OR date_reglement_client IS NULL),
  CONSTRAINT prestations_partenaires_une_par_type UNIQUE (dossier_id, type)
);
CREATE INDEX prestations_partenaires_artisan_id_idx ON public.prestations_partenaires(artisan_id);

ALTER TABLE public.prestations_partenaires ENABLE ROW LEVEL SECURITY;

CREATE POLICY prestations_partenaires_scope ON public.prestations_partenaires
  AS PERMISSIVE FOR ALL TO authenticated
  USING (
    ((SELECT get_my_role()) = ANY (ARRAY['admin', 'agente']))
    AND EXISTS (SELECT 1 FROM public.dossiers d WHERE d.id = prestations_partenaires.dossier_id)
  );

COMMIT;

-- Puis, dans mcp_lecture_seule_oauth.sql : ré-exécuter la PARTIE 1 (idempotente, pose les
-- 3 politiques oauth_lecture_seule_* sur la nouvelle table) et la PARTIE 2
-- (attendu : tables_non_couvertes = 0).
