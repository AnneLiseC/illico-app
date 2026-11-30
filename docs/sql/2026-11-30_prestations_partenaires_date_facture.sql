-- ============================================================================
-- 2026-11-30 — prestations_partenaires.date_facture (date de facture saisie à la main)
-- ============================================================================
-- ✅ MIGRATION APPLIQUÉE en production le 30/11/2026 (PARTIE A puis PARTIE B, colonne
--    vérifiée en base). NE PAS REJOUER ce script.
-- ============================================================================
-- Pourquoi : la DP est lancée pendant les études, AVANT la signature du contrat. Le
-- « facturé aux clients » range donc la prestation à SA date de facture, indépendamment
-- de date_signature_contrat (computeFactureClient, app/lib/ca-reel.js).
-- Règle : date de facture réservée au statut 'facture' (une prestation offerte n'est
-- jamais facturée). Saisie obligatoire si 'facture' : contrôlée à l'écran (lot saisie),
-- pas en base, pour ne pas bloquer une ligne en cours de saisie.
--
-- À EXÉCUTER MANUELLEMENT dans le SQL editor : PARTIE A, lire le résultat, puis PARTIE B.
-- ============================================================================

-- ============================================================================
-- PARTIE A — TEST (BEGIN … ROLLBACK)
-- Les enregistrements de test sont faits dans un sous-bloc TOUJOURS annulé (exception
-- volontaire en fin de bloc) : même si le ROLLBACK final était remplacé par un COMMIT,
-- AUCUNE ligne de test ne serait conservée.
-- ⚠️ Ne jamais remplacer le ROLLBACK par un COMMIT pour autant : appliquer = PARTIE B.
-- Attendu : prérequis « 0 ligne », tests 1 à 3 « OK », plus la contrainte listée.
-- ============================================================================
BEGIN;

ALTER TABLE public.prestations_partenaires ADD COLUMN date_facture date;
ALTER TABLE public.prestations_partenaires
  ADD CONSTRAINT prestations_partenaires_offert_sans_date_facture
  CHECK (statut <> 'offert' OR date_facture IS NULL);

CREATE TEMP TABLE _res (n text, msg text) ON COMMIT DROP;

DO $$
DECLARE dos uuid; art uuid; msgs text[] := '{}'; nb int;
BEGIN
  SELECT count(*) INTO nb FROM public.prestations_partenaires;
  msgs := msgs || ('0|prérequis : ' || nb || ' ligne(s) existante(s)');

  SELECT id INTO dos FROM public.dossiers LIMIT 1;
  SELECT id INTO art FROM public.artisans WHERE entreprise ILIKE '%esquiss%' LIMIT 1;

  BEGIN
    INSERT INTO public.prestations_partenaires (dossier_id, artisan_id, type, statut, prix_client_ttc, cout_partenaire, date_facture)
    VALUES (dos, art, 'urbanisme', 'facture', 500, 300, current_date);
    msgs := msgs || '1|OK facturé avec date_facture accepté'::text;
    DELETE FROM public.prestations_partenaires WHERE dossier_id = dos;

    BEGIN
      INSERT INTO public.prestations_partenaires (dossier_id, artisan_id, type, statut, prix_client_ttc, cout_partenaire, offert_par, date_facture)
      VALUES (dos, art, 'urbanisme', 'offert', 500, 300, 'societe', current_date);
      msgs := msgs || '2|KO offert avec date_facture accepté'::text;
    EXCEPTION WHEN check_violation THEN msgs := msgs || '2|OK offert avec date_facture refusé'::text;
    END;

    INSERT INTO public.prestations_partenaires (dossier_id, artisan_id, type, statut, prix_client_ttc, cout_partenaire, offert_par)
    VALUES (dos, art, 'urbanisme', 'offert', 500, 300, 'societe');
    msgs := msgs || '3|OK offert sans date_facture accepté'::text;

    RAISE EXCEPTION 'fin_des_tests';   -- annule TOUTES les écritures de test de ce sous-bloc
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'fin_des_tests' THEN RAISE; END IF;
  END;

  INSERT INTO _res SELECT split_part(m, '|', 1), split_part(m, '|', 2) FROM unnest(msgs) m;
END $$;

SELECT n, msg FROM _res
UNION ALL
SELECT 'contrainte', conname || ' · ' || pg_get_constraintdef(oid)
  FROM pg_constraint
 WHERE conrelid = 'public.prestations_partenaires'::regclass
   AND conname = 'prestations_partenaires_offert_sans_date_facture'
UNION ALL
SELECT 'lignes après tests', count(*)::text FROM public.prestations_partenaires
ORDER BY 1;

ROLLBACK;

-- ============================================================================
-- PARTIE B — APPLICATION (après une PARTIE A entièrement « OK »)
-- ============================================================================
BEGIN;

ALTER TABLE public.prestations_partenaires ADD COLUMN date_facture date;
ALTER TABLE public.prestations_partenaires
  ADD CONSTRAINT prestations_partenaires_offert_sans_date_facture
  CHECK (statut <> 'offert' OR date_facture IS NULL);

COMMIT;

-- Vérification : attendu 1 ligne (date_facture, date, YES).
SELECT column_name, data_type, is_nullable FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'prestations_partenaires' AND column_name = 'date_facture';
