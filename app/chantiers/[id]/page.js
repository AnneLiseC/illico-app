//chantier/[id]/page.js

'use client'
import { useState, useEffect, useRef, useMemo, use } from 'react'
import dynamic from 'next/dynamic'
import { supabase } from '../../lib/supabase'
import { formatNomClient } from '../../lib/clients'
import { useRouter } from 'next/navigation'
import { Avatar, StatutBadge, TypoBadge, Badge, Progress, MiniKpi } from '../../components/shared'
import { calculerAvancement, calculerEtapes, ETAPES_LABELS, detecterCategorie } from '../../lib/dossiers'
import { calculateDossierFinance, calculateDevisFinance, calculateCommissionsFinance, calculateCourtageTS, getPivotCourtage, getSignedDevis, getActiveDevis, calculateSoldeAmoReel, calculateCourtageReel, resteAFacturerDevis, COURTAGE_STANDARD, AMO_STANDARD, TVA_FRAIS, TVA_TRAVAUX } from '../../lib/finance'
import { apiFetch } from '../../lib/api-auth-client'
import { lierOuCreerRdvVisite } from '../../lib/rdvVisite'
import { buildDevisPayload } from '../../lib/devis'
import MarkdownCR from '../../components/MarkdownCR'
import ModalShell from '../../components/ModalShell'
// Éditeur d'annotation chargé à la demande (canvas + logique lourde) : hors bundle initial.
const ImageAnnotator = dynamic(() => import('../../components/ImageAnnotator'), { ssr: false })
// Modal devis (ajout/édition) : composant autonome chargé à la demande → hors bundle initial.
const DevisModal = dynamic(() => import('../../components/chantier/DevisModal'), { ssr: false })
// Modale génération CR (IA) : ~510 lignes + état + handlers → hors bundle initial.
const CRGenerationModal = dynamic(() => import('../../components/chantier/CRGenerationModal'), { ssr: false })
const LotsPanel = dynamic(() => import('../../components/chantier/LotsPanel'), { ssr: false })
const CRVisitesPanel = dynamic(() => import('../../components/chantier/CRVisitesPanel'), { ssr: false })

// Système CR : liste de visites → page par visite (CRVisitesPanel). L'ancien panneau a
// été supprimé le 03/09 avec son drapeau `CR_LEGACY_VISIBLE`, devenu une constante fausse
// qui ne masquait plus rien d'utile. La modale « CR manuel » et ses fonctions RESTENT :
// le nouveau panneau les rappelle par `onCreerAncien` / `onEditerAncien`.
import { compressImageToBlob, heicToJpegFile } from '../../lib/images'
import { fmtDateHeureFR, estDansDelaiEdition, parisLocalToInstant, instantToParisLocal, aujourdhuiParis } from '../../lib/dates'
import { determinerAgenceConcernee, resoudreCibleDefaut, libelleCible } from '../../lib/cibles'
import { buildInviteMailto } from '../../lib/inviteMail'
import { calculerExpiration } from '../../lib/expiration'
import { synchroniserArtisansRdv, valeurPrevenirClient, idsArtisansDepuisRdv } from '../../lib/rdvArtisans'
import { prevenirClientParDefaut } from '../../lib/relances-texte'
import { tauxSelonGrille, expliquerGrille } from '../../lib/apporteur'
import { erreurAffichable, ecrireOuSignaler } from '../../lib/erreurs'
import Portail from '../../components/Portail'
import PrestationUrbanismePanel from '../../components/chantier/PrestationUrbanismePanel'

// Liste des entités supprimées avec un chantier — source unique des 2 libellés
// (confirm de suppression + sous-titre du bouton), pour éviter qu'ils divergent.
const ENTITES_CHANTIER = 'devis, factures, photos, rapports de visite, documents, RDV, interventions, suivis financiers, messages, contrat'

// Aperçu texte nu d'un CR : retire la syntaxe markdown (## titres, **gras**, puces).
function stripMarkdown(text) {
  return (text || '')
    .replace(/\[\[photo:[\w-]+\]\]/g, '')       // repères photo → invisibles en aperçu
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/## +(?:\d+\.\s*)?/g, ' ')
    .replace(/^[-–] /gm, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// Onglets pertinents pour un ESTIMO (avant bascule) : une estimation, pas un chantier.
const ONGLETS_ESTIMO = new Set(['apercu', 'photos', 'finance', 'documents'])

// Saisie d'un jour d'intervention. Le jour n'est ajouté qu'au clic sur « + Ajouter » :
// ajouter au onChange cassait la saisie au clavier (le navigateur émet une date dès
// l'année « 0002 », le champ se vidait et des dates fantômes étaient ajoutées).
// Même patron que le planning.
function AjoutJour({ onAjout }) {
  const [jour, setJour] = useState('')
  const valide = /^\d{4}-\d{2}-\d{2}$/.test(jour) && jour >= '2000-01-01'
  const ajouter = () => { if (!valide) return; onAjout(jour); setJour('') }
  return (
    <div style={{display:'flex', gap:8}}>
      <input className="input" type="date" value={jour}
        onChange={e => setJour(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); ajouter() } }}
        style={{flex:1, height:38, padding:'0 12px', fontSize:13}} />
      <button type="button" className="btn btn-ghost" disabled={!valide} onClick={ajouter}
        style={{whiteSpace:'nowrap'}}>+ Ajouter</button>
    </div>
  )
}

function Svg({ children, size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  )
}
const EditIcon     = () => <Svg><path d="M12 20H5a1 1 0 0 1-1-1v-7"/><path d="m14.5 4 5 5L9 19.5l-5 .5.5-5z"/></Svg>
const PhoneIcon    = () => <Svg><path d="M5 4h3l2 5-2 1a11 11 0 0 0 6 6l1-2 5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/></Svg>
const UserIcon     = () => <Svg><circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/></Svg>
const MailIcon     = () => <Svg><rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="m3.5 7 8.5 6 8.5-6"/></Svg>
const DlIcon       = () => <Svg><path d="M21 15v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3"/><path d="M12 3v13"/><path d="m7 11 5 5 5-5"/></Svg>
const DocIcon      = () => <Svg><path d="M6 3.5h8l4 4V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z"/><path d="M14 3.5V8h4"/><path d="M8 12.5h8M8 16h6"/></Svg>
const PinIcon      = () => <Svg><path d="M12 21s-7-6-7-12a7 7 0 0 1 14 0c0 6-7 12-7 12z"/><circle cx="12" cy="9.5" r="2.4"/></Svg>
const CheckIcon    = () => <Svg><path d="m5 12 5 5L20 7"/></Svg>
const EyeIcon      = () => <Svg><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></Svg>
const HammerIcon   = () => <Svg><path d="M14.5 4.5l5 5-2 2-5-5z"/><path d="M12.5 6.5 3.5 15.5l3 3 9-9"/></Svg>
const CalIcon      = () => <Svg><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></Svg>
const CamIcon      = () => <Svg><path d="M3 8a2 2 0 0 1 2-2h3l1.5-2h5L16 6h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.5"/></Svg>
const WalletIcon   = () => <Svg><path d="M3.5 8a2 2 0 0 1 2-2H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5.5a2 2 0 0 1-2-2z"/><path d="M16 13h2.5"/><path d="M3.5 9.5h13.6a1 1 0 0 1 1 1V14"/></Svg>
const FolderIcon   = () => <Svg><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2H19.5A1.5 1.5 0 0 1 21 9.5v8A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z"/></Svg>
const MsgIcon      = () => <Svg><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4 3v-3h-.5A2.5 2.5 0 0 1 3 14.5z" transform="translate(0.5,0.5)"/></Svg>
const MoreIcon     = () => <Svg><circle cx="6" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18" cy="12" r="1.4"/></Svg>
const PlusIcon     = () => <Svg><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></Svg>
const ChartIcon    = () => <Svg><path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/></Svg>

// ─── Helpers Aperçu ───────────────────────────────────────────────────────────
function Fact({ label, value, highlight, mono }) {
  return (
    <div>
      <div className="eyebrow" style={{marginBottom:4}}>{label}</div>
      <div className={mono ? 'mono' : 'tnum'} style={{
        fontSize: highlight ? 18 : 13.5,
        fontWeight: highlight ? 800 : 600,
        color: highlight ? 'var(--ink-900)' : 'var(--ink-900)',
        letterSpacing: highlight ? -0.02 : 0,
      }}>{value || '—'}</div>
    </div>
  )
}

// Libellés des catégories photo (accessibles hors de l'IIFE de l'onglet Photos).
const CATS_PHOTO_LABEL = { all: 'Toutes', avant: 'Avant', pendant: 'Pendant', apres: 'Après', maquette: 'Maquette' }
const MAX_VIDEO_MO = 100   // plafond par vidéo (galerie chantier) — cohérent avec la limite du bucket Storage


function ModalField({ label, children, required }) {
  return (
    <label style={{display:'flex', flexDirection:'column', gap:6, minWidth:0}}>
      <span className="eyebrow">{label}{required && <span style={{color:'#dc2626', marginLeft:4}}>*</span>}</span>
      {children}
    </label>
  )
}

function LieuPicker({ value, onChange }) {
  const opts = [
    { k: 'client', label: 'Adresse client', icon: '🏠' },
    { k: 'agence',  label: 'Agence',         icon: '🏢' },
  ]
  return (
    <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:8}}>
      {opts.map(o => {
        const active = value === o.k
        return (
          <button key={o.k} type="button" onClick={() => onChange(o.k)}
            style={{
              padding:'10px 12px', borderRadius:10, border:'1px solid',
              borderColor: active ? '#6366f1' : 'var(--ink-200)',
              background: active ? '#eef2ff' : '#fff',
              color: active ? 'var(--ink-900)' : 'var(--ink-700)',
              cursor:'pointer', fontSize:13, fontWeight:600,
              display:'flex', alignItems:'center', justifyContent:'center', gap:8,
              transition:'all 150ms',
            }}>
            <span style={{fontSize:16}}>{o.icon}</span>
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

// Mini-éditeur de date partagé : <input date> pré-rempli + ✓/✕. Réutilisé par
// EcheanceRow (nouveau contrat onSetPaid) et par le bouton pill de la carte devis.
function DateConfirm({ initial, onConfirm, onCancel }) {
  const [d, setD] = useState(initial)
  return (
    <div style={{display:'flex', gap:4, alignItems:'center', justifyContent:'flex-end'}}>
      <input type="date" value={d} onChange={e => setD(e.target.value)} autoFocus
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); if (d) onConfirm(d) }
          else if (e.key === 'Escape') { e.preventDefault(); onCancel() }
        }}
        style={{height:28, fontSize:11, padding:'0 6px', border:'1px solid var(--ink-300)', borderRadius:6}} />
      <button type="button" onClick={() => { if (d) onConfirm(d) }} title="Valider la date"
        style={{width:24, height:24, borderRadius:6, border:'none', cursor:'pointer', background:'#16a34a', color:'#fff', fontSize:12, display:'grid', placeItems:'center'}}>✓</button>
      <button type="button" onClick={onCancel} title="Annuler"
        style={{width:24, height:24, borderRadius:6, border:'1px solid var(--ink-300)', cursor:'pointer', background:'#fff', color:'var(--ink-500)', fontSize:11, display:'grid', placeItems:'center'}}>✕</button>
    </div>
  )
}

// Contrat DATÉ : onSetPaid(date) + onUnsetPaid(). Cocher ouvre un DateConfirm pré-rempli
// à today ; cliquer une date déjà posée le rouvre pour la corriger ; décocher efface.
// lock ne bloque QUE le décochage (l'état), JAMAIS l'édition de date.
function EcheanceRow({ label, sub, statut, date, variant, onSetPaid, onUnsetPaid, fmtDateFn, lock, lockMsg }) {
  const [editing, setEditing] = useState(false)
  const isRegle = statut === 'regle' || statut === 'recu'
  const isIllico = variant === 'illico'
  const today = aujourdhuiParis()
  // Cochable si non réglé (→ éditeur), décochable seulement hors lock.
  const canClick = !(isRegle && lock)

  const onCheckbox = () => {
    if (isRegle) { if (!lock) onUnsetPaid && onUnsetPaid() }
    else setEditing(true)
  }
  const dateEditable = isRegle  // corriger une date déjà posée (lock non bloquant)

  return (
    <div style={{
      display:'grid', gridTemplateColumns:'auto 1fr auto auto', gap:14, alignItems:'center',
      padding:'10px 14px', borderRadius:10, border:'1px solid var(--ink-200)',
      background: isRegle ? 'rgba(22,163,74,0.05)' : '#fff',
    }}>
      <label title={lock ? lockMsg : undefined}
        style={{display:'flex', alignItems:'center', gap:8, cursor: canClick ? 'pointer' : (lock ? 'not-allowed' : 'default')}}>
        <input type="checkbox" checked={isRegle} onChange={onCheckbox} readOnly={!canClick}
          style={{accentColor: isIllico ? '#6366f1' : '#6366f1', width:18, height:18, cursor: canClick ? 'pointer' : (lock ? 'not-allowed' : 'default')}} />
      </label>
      <div style={{minWidth:0}}>
        <div style={{fontSize:13, fontWeight:600, color: isIllico ? 'var(--ink-900)' : 'var(--ink-900)'}}>{label}</div>
        <div style={{fontSize:11.5, color:'var(--ink-500)', marginTop:2}}>{sub}</div>
        {lock && lockMsg && (
          <div style={{fontSize:11, color:'#b45309', marginTop:3, display:'flex', gap:4, alignItems:'flex-start'}}>
            <span aria-hidden="true">🔒</span><span>{lockMsg}</span>
          </div>
        )}
      </div>
      {editing ? (
        <div style={{gridColumn:'3 / 5'}}>
          <DateConfirm
            initial={isRegle && date ? String(date).slice(0, 10) : today}
            onConfirm={d => { setEditing(false); onSetPaid(d) }}
            onCancel={() => setEditing(false)}
          />
        </div>
      ) : (
        <>
          <div style={{textAlign:'right', minWidth:80}}>
            {isRegle
              ? <Badge tone="ok">Réglé</Badge>
              : <Badge tone="warn">En attente</Badge>}
          </div>
          <div className="tnum" onClick={dateEditable ? () => setEditing(true) : undefined}
            title={dateEditable ? 'Modifier la date' : undefined}
            style={{fontSize:11.5, color:'var(--ink-500)', minWidth:60, textAlign:'right',
              cursor: dateEditable ? 'pointer' : 'default', textDecoration: dateEditable ? 'underline dotted' : 'none'}}>
            {date ? (fmtDateFn ? fmtDateFn(date) : new Date(date).toLocaleDateString('fr-FR', { day:'2-digit', month:'short' })) : '—'}
          </div>
        </>
      )}
    </div>
  )
}

// Pill « Acompte client » de la carte devis (onglet Devis). Même mode saisie que
// EcheanceRow via DateConfirm : cocher demande la date (pré-remplie today), la date
// posée est corrigeable au clic. Composant à part (pas une IIFE) car il porte un état
// `editing` — hooks interdits dans le .map des devis.
function AcompteClientPill({ acomptePaye, dateAcompte, onSetPaid, onUnsetPaid, toneBg, toneFg }) {
  const [editing, setEditing] = useState(false)
  const today = aujourdhuiParis()
  return (
    <div className="devis-kv" style={{alignItems:'center'}}>
      {editing ? (
        <>
          <span>Acompte client</span>
          <DateConfirm
            initial={acomptePaye && dateAcompte ? String(dateAcompte).slice(0, 10) : today}
            onConfirm={d => { setEditing(false); onSetPaid(d) }}
            onCancel={() => setEditing(false)}
          />
        </>
      ) : (
        <>
          <span>
            Acompte client {acomptePaye && dateAcompte && (
              <span onClick={() => setEditing(true)} title="Modifier la date"
                style={{color:'#15803d', fontWeight:600, cursor:'pointer', textDecoration:'underline dotted'}}>
                · {new Date(dateAcompte).toLocaleDateString('fr-FR')}
              </span>
            )}
          </span>
          <button onClick={() => { if (acomptePaye) onUnsetPaid(); else setEditing(true) }}
            style={{
              fontSize:11, padding:'2px 10px', borderRadius:99, fontWeight:700, border:'none', cursor:'pointer',
              background: acomptePaye ? toneBg.ok : toneBg.warn,
              color: acomptePaye ? toneFg.ok : toneFg.warn,
            }}>
            {acomptePaye ? '✓ Payé' : '⏳ En attente'}
          </button>
        </>
      )}
    </div>
  )
}

// Date d'une facture (suivi financier) : MÊME visuel que la date des EcheanceRow
// (« Acompte client » / « Acompte débloqué ») — date grise pointillée cliquable qui
// ouvre un DateConfirm (✓/✕), et un « ＋ date » quand rien n'est posé. Composant à part
// (état `editing`, hooks interdits dans le .map des factures).
function FactureDatePill({ date, onSet, fmtDateFn }) {
  const [editing, setEditing] = useState(false)
  const today = aujourdhuiParis()
  if (editing) {
    return (
      <DateConfirm
        initial={date ? String(date).slice(0, 10) : today}
        onConfirm={d => { setEditing(false); onSet(d) }}
        onCancel={() => setEditing(false)}
      />
    )
  }
  return date ? (
    <span onClick={() => setEditing(true)} title="Modifier la date" className="tnum"
      style={{fontSize:'var(--text-xs)', color:'var(--ink-500)', cursor:'pointer', textDecoration:'underline dotted'}}>
      {fmtDateFn ? fmtDateFn(date) : new Date(date).toLocaleDateString('fr-FR', { day:'2-digit', month:'short' })}
    </span>
  ) : (
    <button type="button" onClick={() => setEditing(true)} title="Dater le paiement"
      style={{fontSize:'var(--text-xs)', padding:'2px 8px', border:'1px dashed var(--ink-300)', borderRadius:6, color:'var(--ink-500)', background:'transparent', cursor:'pointer'}}>
      ＋ date
    </button>
  )
}

function RecapRow({ label, value, strong, large, tone }) {
  const color = tone === 'brand' ? '#4f46e5' : 'var(--ink-700)'
  return (
    <div style={{display:'flex', justifyContent:'space-between', alignItems:'baseline', padding:'3px 0', fontSize: large ? 14 : 13}}>
      <span style={{color: strong ? 'var(--ink-900)' : 'var(--ink-500)', fontWeight: strong ? 700 : 400}}>{label}</span>
      <span className="tnum" style={{color: strong ? (tone === 'brand' ? 'var(--ink-900)' : 'var(--ink-900)') : color, fontWeight: strong ? 800 : 600}}>{value}</span>
    </div>
  )
}


function ContactRow({ icon, label, value, action }) {
  if (!value) return null
  const Inner = (
    <>
      <div style={{
        width:32, height:32, borderRadius:8, background:'#eef2ff', color:'var(--ink-900)',
        display:'grid', placeItems:'center', flex:'0 0 32px',
      }}>{icon}</div>
      <div style={{minWidth:0, flex:1}}>
        <div className="eyebrow">{label}</div>
        <div className="clip-1" style={{fontSize:13, color:'var(--ink-900)', fontWeight:600, marginTop:2}}>{value}</div>
      </div>
    </>
  )
  const style = {display:'flex', gap:10, alignItems:'center', minWidth:0, padding:'6px 0'}
  return action ? <a href={action} style={{...style, color:'inherit', textDecoration:'none'}}>{Inner}</a> : <div style={style}>{Inner}</div>
}

// Nom de fichier basé sur le client (accents/espaces nettoyés). Fallback : référence.
const nomFichierClient = (dossier) => (formatNomClient(dossier?.client, { civilite: false }) || dossier?.reference || 'client')
  .normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '')

// Cause d'échec d'un push → message actionnable affiché dans le bandeau de synchronisation.
const SYNC_CAUSE_MSG = {
  file_missing: 'fichier source manquant — ré-uploade-le dans l’app, puis réessaie.',
  reconnect: 'OneDrive déconnecté — reconnecte le compte de la référente, puis réessaie.',
  drive_error: 'OneDrive a refusé l’envoi — réessaie ; si ça persiste, reconnecte le compte.',
}
const SYNC_DRIVE_MSG = {
  reconnect: '⚠ OneDrive déconnecté — reconnecte le compte de la référente, puis relance.',
  no_root: '⚠ Aucun dossier racine Drive configuré pour la référente.',
  no_referente: '⚠ Aucune référente sur ce dossier.',
  fournisseur: '⚠ Fournisseur Drive non reconnu pour la référente.',
}

// iPhone / iPad, y compris iPadOS 13+ qui se fait passer pour un Macintosh (seul son
// écran tactile le trahit). Renvoie false côté serveur : à n'appeler que depuis un
// composant monté après interaction, jamais dans du rendu serveur.
function estAppareilIOS() {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1)
}

// ─── Visionneuse de document (PDF / image) ────────────────────────────────────
function DocViewer({ url, nom, onClose }) {
  // Libère les blob URLs quand la visionneuse se ferme
  useEffect(() => {
    return () => { if (url?.startsWith('blob:')) URL.revokeObjectURL(url) }
  }, [url])

  // iOS n'affiche pas un PDF dans une <iframe> : Safari rend un cadre blanc, ou la
  // première page sans défilement. Ce n'est pas contournable côté application, le moteur
  // refuse.
  //
  // Détection calculée PENDANT LE RENDU, sans état ni effet — c'est possible et sûr ici
  // parce que cette visionneuse n'est montée qu'après un clic : elle n'existe jamais dans
  // le HTML rendu côté serveur, donc aucun risque de divergence à l'hydratation.
  // iPadOS 13+ se déclare « Macintosh » ; le seul signe qui le trahit est l'écran tactile.
  const surIOS = estAppareilIOS()

  if (!url) return null
  const nomFichier = nom || url.split('/').pop() || 'Document'
  const estImage = /\.(jpg|jpeg|png|gif|webp|heic|heif)$/i.test(nomFichier)
  // L'attribut HTML `download` est IGNORÉ en cross-origin (URL signée Supabase =
  // autre domaine) → le fichier repartait avec le nom de stockage (UUID). On force
  // le nom côté serveur via le paramètre `download` de Supabase (Content-Disposition),
  // honoré indépendamment du token. Les blob URLs (même origine) gardent l'attribut.
  const urlTelechargement = url.startsWith('blob:')
    ? url
    : `${url}${url.includes('?') ? '&' : '?'}download=${encodeURIComponent(nomFichier)}`

  return (
    <Portail>
    <div style={{
      position:'fixed', inset:0, zIndex:300,
      display:'flex', flexDirection:'column', background:'rgba(0,0,0,0.95)',
    }} onClick={onClose}>
      {/* Barre haute */}
      <div
        style={{
          display:'flex', alignItems:'center', justifyContent:'space-between',
          padding:'12px 18px', background:'rgba(15,23,42,0.95)', gap:14,
          flexShrink:0, borderBottom:'1px solid rgba(255,255,255,0.08)',
        }}
        onClick={e => e.stopPropagation()}
      >
        <span className="clip-1" style={{color:'#fff', fontSize:13, fontWeight:600}}>{nomFichier}</span>
        <div style={{display:'flex', alignItems:'center', gap:8, flexShrink:0}}>
          <a
            href={urlTelechargement}
            download={nomFichier}
            target="_blank"
            rel="noreferrer"
            style={{
              display:'inline-flex', alignItems:'center', gap:6, fontSize:12, fontWeight:600,
              color:'#cbd5e1', padding:'6px 12px', borderRadius:8,
              background:'rgba(255,255,255,0.08)', textDecoration:'none', transition:'all 150ms',
            }}
            onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.18)'; e.currentTarget.style.color = '#fff' }}
            onMouseLeave={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.08)'; e.currentTarget.style.color = '#cbd5e1' }}
            onClick={e => e.stopPropagation()}
          >
            ⬇ Télécharger
          </a>
          <button
            onClick={onClose}
            style={{
              width:34, height:34, display:'grid', placeItems:'center',
              fontSize:18, lineHeight:1, color:'rgba(255,255,255,0.7)',
              border:'none', background:'rgba(255,255,255,0.08)', borderRadius:8, cursor:'pointer',
              transition:'all 150ms',
            }}
            onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.18)'; e.currentTarget.style.color = '#fff' }}
            onMouseLeave={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.08)'; e.currentTarget.style.color = 'rgba(255,255,255,0.7)' }}
          >
            ✕
          </button>
        </div>
      </div>

      {/* Corps */}
      <div style={{flex:1, overflow:'hidden'}} onClick={e => e.stopPropagation()}>
        {estImage ? (
          <div style={{width:'100%', height:'100%', display:'flex', alignItems:'center', justifyContent:'center', padding:16}}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={nomFichier} style={{maxWidth:'100%', maxHeight:'100%', objectFit:'contain', borderRadius:8, boxShadow:'0 20px 60px rgba(0,0,0,0.5)'}} />
          </div>
        ) : surIOS ? (
          // Plutôt qu'un cadre vide qui promet un document, on envoie au lecteur natif,
          // qui sait l'afficher. Bouton de 48 px de haut : la cible tactile recommandée.
          <div style={{height:'100%', display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:16, padding:28, textAlign:'center'}}>
            <div style={{fontSize:40, lineHeight:1}}>📄</div>
            <div className="clip-2" style={{color:'#e2e8f0', fontSize:15, fontWeight:600, maxWidth:340}}>{nomFichier}</div>
            <a
              href={url} target="_blank" rel="noreferrer"
              onClick={e => e.stopPropagation()}
              style={{
                display:'inline-flex', alignItems:'center', gap:8, fontSize:15, fontWeight:700,
                color:'#0f172a', background:'#fff', padding:'14px 26px', borderRadius:12,
                textDecoration:'none', minHeight:48,
              }}
            >
              Ouvrir le document
            </a>
            <p style={{color:'rgba(255,255,255,0.55)', fontSize:12.5, maxWidth:320, lineHeight:1.5, margin:0}}>
              Sur iPhone et iPad, les PDF s&apos;ouvrent dans le lecteur de Safari.
              Reviens ensuite au chantier avec la flèche de retour.
            </p>
          </div>
        ) : (
          <iframe
            src={url}
            style={{width:'100%', height:'100%', border:0}}
            title={nomFichier}
          />
        )}
      </div>
    </div>
    </Portail>
  )
}

// ─── Panel fiches techniques artisan ─────────────────────────────────────────
function FichesTechPanel({ artisanId, dossierId, fichesCochees, onToggle, onCreated }) {
  const [fiches, setFiches] = useState([])
  const [loading, setLoading] = useState(true)
  const [viewer, setViewer] = useState(null) // { url, nom }
  const [showForm, setShowForm] = useState(false)
  const [nouvelleFiche, setNouvelleFiche] = useState({ nom: '', description: '' })
  const [fichierFiche, setFichierFiche] = useState(null)
  const [savingFiche, setSavingFiche] = useState(false)
  const [analysing, setAnalysing] = useState(false)
  const [analyseErr, setAnalyseErr] = useState('')

  // Analyse IA de la fiche dès l'upload : Claude lit le PDF et pré-remplit nom +
  // description (toujours en français, même fiche en langue étrangère). Ne remplit
  // que les champs vides → ne clobbe pas une saisie manuelle.
  const analyserFiche = async (file) => {
    if (!file) return
    setAnalysing(true); setAnalyseErr('')
    try {
      const b64 = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).replace(/^data:.*;base64,/, ''))
        reader.onerror = () => reject(new Error('Lecture du PDF impossible'))
        reader.readAsDataURL(file)
      })
      const res = await apiFetch('/api/fiches/extract', { method: 'POST', body: JSON.stringify({ pdf_base64: b64, filename: file.name }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setAnalyseErr(data.error || 'Analyse IA impossible'); return }
      setNouvelleFiche(p => ({
        nom: p.nom?.trim() ? p.nom : (data.nom || ''),
        description: p.description?.trim() ? p.description : (data.description || ''),
      }))
    } catch (e) {
      setAnalyseErr(e.message || 'Analyse IA impossible')
    } finally {
      setAnalysing(false)
    }
  }

  useEffect(() => {
    const charger = async () => {
      const { data } = await supabase.from('fiches_techniques').select('*').eq('artisan_id', artisanId).order('nom')
      setFiches(data || [])
      setLoading(false)
    }
    charger()
  }, [artisanId])

  const ouvrirFiche = async (chemin, nom) => {
    const { data } = await supabase.storage.from('documents').createSignedUrl(chemin, 3600)
    if (data?.signedUrl) setViewer({ url: data.signedUrl, nom })
  }

  // Création d'une fiche technique depuis le chantier : crée la fiche pour
  // l'artisan puis l'auto-lie au dossier (chantier_fiches_techniques).
  const creerFiche = async () => {
    if (!nouvelleFiche.nom.trim()) return
    setSavingFiche(true)
    let url = null
    if (fichierFiche) {
      const ext = fichierFiche.name.split('.').pop()
      const chemin = `artisans/${artisanId}/fiches/${Date.now()}.${ext}`
      const { error: uploadErr } = await supabase.storage.from('documents').upload(chemin, fichierFiche)
      if (!uploadErr) url = chemin
    }
    const { data: nouvelle, error } = await supabase
      .from('fiches_techniques')
      .insert({ artisan_id: artisanId, nom: nouvelleFiche.nom.trim(), description: nouvelleFiche.description || null, url })
      .select().single()
    if (error || !nouvelle) { setSavingFiche(false); return }
    if (url) apiFetch('/api/drive/push-fiche', { method: 'POST', body: JSON.stringify({ fiche_id: nouvelle.id, dossier_id: dossierId }) }).catch(() => {})  // miroir OneDrive (catalogue artisan + copie client « 5. Plans & techniques »)
    await supabase.from('chantier_fiches_techniques')
      .insert({ dossier_id: dossierId, fiche_technique_id: nouvelle.id, artisan_id: artisanId })
    const { data } = await supabase.from('fiches_techniques').select('*').eq('artisan_id', artisanId).order('nom')
    setFiches(data || [])
    await onCreated?.()
    setNouvelleFiche({ nom: '', description: '' })
    setFichierFiche(null)
    setShowForm(false)
    setSavingFiche(false)
  }

  if (loading) return <div className="page-loading" />
  return (
    <>
      {viewer && <DocViewer url={viewer.url} nom={viewer.nom} onClose={() => setViewer(null)} />}
      {fiches.length === 0 ? (
        <p style={{fontSize:11.5, color:'var(--ink-500)', marginTop:8}}>Aucune fiche technique pour cet artisan</p>
      ) : (
      <div style={{marginTop:8, padding:12, background:'var(--surface-2)', border:'1px solid var(--ink-200)', borderRadius:10, display:'flex', flexDirection:'column', gap:6}}>
        {fiches.map(fiche => {
          const cochee = fichesCochees.some(f => f.fiche_technique_id === fiche.id)
          return (
            <div key={fiche.id} style={{display:'flex', alignItems:'center', gap:8}}>
              <label style={{display:'flex', alignItems:'center', gap:8, cursor:'pointer', flex:1, minWidth:0}}>
                <input type="checkbox" checked={cochee} onChange={() => onToggle(fiche.id, artisanId)}
                  style={{width:16, height:16, accentColor:'#6366f1', flexShrink:0}} />
                <span className="clip-1" style={{fontSize:11.5, color:'var(--ink-700)'}}>{fiche.nom}</span>
                {fiche.description && <span className="clip-1" style={{fontSize:11.5, color:'var(--ink-500)'}}>— {fiche.description}</span>}
              </label>
              {fiche.url && (
                <button
                  onClick={() => ouvrirFiche(fiche.url, fiche.nom)}
                  style={{
                    flexShrink:0, fontSize:11, color:'var(--ink-900)',
                    border:'1px solid #c7d2fe', padding:'2px 10px', borderRadius:6,
                    background:'transparent', cursor:'pointer', transition:'all 150ms',
                  }}
                  onMouseEnter={e => { e.currentTarget.style.background = '#eef2ff' }}
                  onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}>
                  📄 Voir
                </button>
              )}
            </div>
          )
        })}
      </div>
      )}
      {!showForm ? (
        <button onClick={() => setShowForm(true)} className="btn btn-ghost" style={{fontSize:11, marginTop:8, alignSelf:'flex-start'}}>
          + Créer une fiche technique
        </button>
      ) : (
        <div style={{display:'flex', flexDirection:'column', gap:8, padding:'10px 12px', marginTop:8, background:'var(--surface-1)', borderRadius:8, border:'1px solid var(--ink-100)'}}>
          <input
            placeholder="Nom de la fiche *"
            value={nouvelleFiche.nom}
            onChange={e => setNouvelleFiche(p => ({...p, nom: e.target.value}))}
            style={{fontSize:12, padding:'5px 8px', borderRadius:6, border:'1px solid var(--ink-200)', outline:'none'}} />
          <textarea
            placeholder="Description (optionnel)"
            value={nouvelleFiche.description}
            onChange={e => setNouvelleFiche(p => ({...p, description: e.target.value}))}
            rows={2}
            style={{fontSize:12, padding:'5px 8px', borderRadius:6, border:'1px solid var(--ink-200)', resize:'vertical', outline:'none'}} />
          <label style={{fontSize:11, color:'var(--ink-500)', cursor:'pointer'}}>
            📎 {fichierFiche ? fichierFiche.name : 'Joindre un PDF (analysé par l\'IA)'}
            <input type="file" accept=".pdf" style={{display:'none'}}
              onChange={e => { const f = e.target.files[0] || null; setFichierFiche(f); if (f) analyserFiche(f) }} />
          </label>
          {analysing && (
            <div style={{display:'flex', alignItems:'center', gap:8, fontSize:11.5, fontWeight:600, color:'var(--brand-800)', background:'var(--brand-50)', border:'1px solid var(--brand-200)', borderRadius:8, padding:'8px 10px'}}>
              <span style={{width:14, height:14, borderRadius:'50%', border:'2px solid var(--brand-200)', borderTopColor:'var(--brand-700)', display:'inline-block', flexShrink:0, animation:'spin 0.65s linear infinite'}} />
              L&apos;IA analyse la fiche et remplit les champs…
            </div>
          )}
          {analyseErr && <span style={{fontSize:11, color:'#b91c1c'}}>{analyseErr}</span>}
          <div style={{display:'flex', gap:8, justifyContent:'flex-end'}}>
            <button onClick={() => { setShowForm(false); setNouvelleFiche({nom:'',description:''}); setFichierFiche(null) }}
              className="btn btn-ghost" style={{fontSize:11}}>Annuler</button>
            <button onClick={creerFiche}
              disabled={!nouvelleFiche.nom.trim() || savingFiche || analysing}
              className="btn btn-primary" style={{fontSize:11}}>
              {savingFiche ? 'Création…' : analysing ? 'Analyse…' : 'Créer et lier'}
            </button>
          </div>
        </div>
      )}
    </>
  )
}

const fmt = (n) => {
  const v = (Number(n) || 0).toFixed(2)
  const [int, dec] = v.split('.')
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + '.' + dec + ' €'
}

// Édition inline des taux d'une simulation (courtage % + AMO %) — comparateur.
function TauxEditor({ sim, onSave, onCancel }) {
  const [tc, setTc] = useState(String(sim.taux_courtage ?? ''))
  const [ta, setTa] = useState(String(sim.taux_amo ?? ''))
  const inp = { width:46, fontSize:11, padding:'2px 4px', border:'1px solid var(--ink-200)', borderRadius:6, textAlign:'center' }
  return (
    <div style={{display:'flex', gap:4, alignItems:'center', flexWrap:'wrap', justifyContent:'center'}}>
      <input type="number" value={tc} onChange={e => setTc(e.target.value)} style={inp} title="Courtage %" />
      <span style={{fontSize:11, color:'var(--ink-500)'}}>C</span>
      <input type="number" value={ta} onChange={e => setTa(e.target.value)} style={inp} title="AMO %" />
      <span style={{fontSize:11, color:'var(--ink-500)'}}>A</span>
      <button onClick={() => onSave(sim.id, tc, ta)} style={{border:'none', background:'none', cursor:'pointer', color:'#15803d', fontSize:13}} title="Valider">✓</button>
      <button onClick={onCancel} style={{border:'none', background:'none', cursor:'pointer', color:'#b91c1c', fontSize:13}} title="Annuler">✗</button>
    </div>
  )
}


// Signature groupée des photos : 1 appel createSignedUrls (URL pleine résolution,
// utilisée par la visionneuse et l'annotation) + une miniature transformée par
// photo (createSignedUrls ne supporte PAS l'option transform → appels unitaires
// parallèles, uniquement pour les images). La miniature (~500 px) évite au
// navigateur de télécharger/décoder des photos 12 Mpx dans les grilles → plus de
// plantage quand il y a beaucoup de photos. Les vidéos n'ont pas de miniature
// (placeholder ▶). Si les Transformations d'image ne sont pas actives (plan
// gratuit), la grille bascule sur url_signee via onError.
const THUMB_TRANSFORM = { width: 500, height: 500, resize: 'cover', quality: 60 }
async function signerPhotos(rows) {
  const list = rows || []
  if (!list.length) return []
  const { data } = await supabase.storage.from('photos').createSignedUrls(list.map(p => p.url), 3600)
  const parChemin = new Map((data || []).map(u => [u.path, u.signedUrl]))
  // Par TRANCHES de 6 : un Promise.all sur toute la liste ouvrait autant de requêtes que de
  // photos d'un coup (des centaines sur un gros chantier) et le Storage répondait 544 sur la
  // salve → miniatures manquantes. La grille retombe déjà sur url_signee via onError, mais
  // autant ne pas provoquer l'erreur. L'ordre est préservé (concaténation tranche par tranche).
  const thumbs = []
  const LOT_SIGN = 6
  for (let i = 0; i < list.length; i += LOT_SIGN) {
    const tranche = await Promise.all(list.slice(i, i + LOT_SIGN).map(async (p) => {
      if (p.type_media === 'video') return ''
      const { data: t } = await supabase.storage.from('photos')
        .createSignedUrl(p.url, 3600, { transform: THUMB_TRANSFORM })
      return t?.signedUrl || ''
    }))
    thumbs.push(...tranche)
  }
  return list.map((p, i) => ({ ...p, url_signee: parChemin.get(p.url) || '', url_thumb: thumbs[i] || '' }))
}

// Redimensionne une image (max `maxSide` px sur le plus grand côté) et la ré-encode en
// JPEG. Retourne un Blob (uploadé dans Storage, plus de base64 dans le body /api/cr).
// L'API Claude retaille de toute façon à ~1568 px → aucune perte utile pour l'IA ; la
// compression sert désormais à réduire le stockage et accélérer l'upload.
export default function FicheChantier({ params }) {
  const { id } = use(params)
  const [dossier, setDossier] = useState(null)
  // Pourquoi le dossier est absent. « Chantier introuvable » couvrait trois causes
  // opposées — dossier inexistant, requête en échec, session expirée — sans jamais dire
  // laquelle. Le 09/09, ça a coûté une heure de recherche à l'aveugle sur un chantier
  // qui, en base, était parfaitement lisible par son admin. Un message muet fait perdre
  // plus de temps qu'une erreur laide.
  const [erreurChargement, setErreurChargement] = useState(null)
  const [client, setClient] = useState(null)
  const [profile, setProfile] = useState(null)
  const [prenomAdmin, setPrenomAdmin] = useState('—')
  // Grille de commission apporteur de la société — sert à PROPOSER un taux, jamais à
  // l'imposer. Chargée hors du chemin critique : elle n'entre dans aucun calcul, elle
  // n'éclaire qu'une saisie.
  const [grilleApporteur, setGrilleApporteur] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [generatingPDF, setGeneratingPDF] = useState(null) // 'recapitulatif' | 'dossier_fin'
  const [erreur, setErreur] = useState('')
  const [succes, setSucces] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [syncProgress, setSyncProgress] = useState(null)   // { done, total }
  const [syncResult, setSyncResult] = useState(null)

  // Re-synchronise tout le Drive du dossier PAR LOTS (le serveur en traite un paquet par appel ;
  // on boucle jusqu'à done → aucun timeout même sur un gros dossier, sans 2e clic manuel).
  const synchroniserDrive = async () => {
    setSyncing(true); setSyncResult(null); setSyncProgress({ done: 0, total: 0 })
    let offset = 0, ok = 0, skipped = 0, drive = null
    const failed = []
    try {
      for (let garde = 0; garde < 1000; garde++) {
        let j = null
        // Sur coupure réseau/timeout, on retente le MÊME lot (idempotent) avant d'abandonner.
        for (let essai = 0; essai < 3; essai++) {
          try {
            const res = await apiFetch('/api/drive/sync-dossier', { method: 'POST', body: JSON.stringify({ dossier_id: id, offset }) })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) { setSyncResult({ type: 'error', text: data.error || 'Synchronisation impossible.' }); return }
            j = data; break
          } catch { if (essai === 2) throw new Error('réseau') }
        }
        ok += j.ok; skipped += j.skipped; failed.push(...(j.failed || [])); drive = drive || j.drive
        setSyncProgress({ done: j.to, total: j.total })
        if (j.drive) break                 // condition Drive globale → inutile de continuer
        if (j.done) break
        offset = j.nextOffset
      }
      setSyncResult({ type: (failed.length || drive) ? 'warn' : 'ok', ok, skipped, failed, drive })
    } catch {
      setSyncResult({ type: 'error', text: 'Erreur réseau pendant la synchronisation.' })
    } finally {
      setSyncing(false); setSyncProgress(null)
    }
  }

  // Repousse UN fichier en échec (bouton « Réessayer » du bandeau). Retire la ligne si OK.
  const retryUnFichier = async (idx) => {
    const f = syncResult?.failed?.[idx]
    if (!f) return
    try {
      const res = await apiFetch(f.endpoint, { method: 'POST', body: JSON.stringify(f.body) })
      const j = await res.json().catch(() => ({}))
      const reussi = res.ok && !j.error && !(j.skipped && ['no_root', 'reconnect', 'no_referente', 'fournisseur'].includes(j.reason))
      setSyncResult(prev => {
        if (!prev) return prev
        const rest = prev.failed.filter((_, i) => i !== idx)
        if (reussi) return { ...prev, ok: prev.ok + 1, failed: rest, type: (rest.length ? 'warn' : 'ok') }
        return { ...prev, failed: prev.failed.map((x, i) => i === idx ? { ...x, error: j.error || 'échec' } : x) }
      })
    } catch { /* on laisse la ligne telle quelle */ }
  }
  const [modalModif, setModalModif] = useState(false)
  const [modalInfos, setModalInfos] = useState(false)   // mini-édition des « Informations clés »
  const [devis, setDevis] = useState([])
  const [versionsDevis, setVersionsDevis] = useState({})   // { devis_id: [versions triées desc] }
  // Comparateur de devis (onglet dédié, lazy)
  const [simulations, setSimulations] = useState([])          // [{ id, nom, taux_courtage, taux_amo, lignes:[...] }]
  const [loadingComparateur, setLoadingComparateur] = useState(false)
  const [editingTaux, setEditingTaux] = useState(null)        // simulation_id en cours d'édition
  const [editingMontant, setEditingMontant] = useState(null)  // ligne_id en cours d'édition
  const [historiqueBasesOuvert, setHistoriqueBasesOuvert] = useState(false)  // comparateur : replier/déplier les bases historiques
  const [recapSimId, setRecapSimId] = useState(null)          // simulation dont le récap PDF est en cours d'export
  const [artisans, setArtisans] = useState([])
  const [devisModal, setDevisModal] = useState({ open: false, devis: null })
  const [devisExpanded, setDevisExpanded] = useState(() => new Set())
  const toggleDevisExpand = (id) => setDevisExpanded(s => {
    const next = new Set(s)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  const [photos, setPhotos] = useState([])
  const [annot, setAnnot] = useState(null)   // { src, onSave, titre } — éditeur d'annotation ouvert
  const [zippingPhotos, setZippingPhotos] = useState(false)
  const [conflitsPhotos, setConflitsPhotos] = useState(null) // { clean:File[], conflicts:[{file,existing}], choix:{[nom]:'deux'|'remplacer'|'existante'} }
  const [dragPhotos, setDragPhotos] = useState(false)        // survol drag & drop
  const [categorie, setCategorie] = useState('all')
  const [uploadingPhoto, setUploadingPhoto] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(null)   // { done, total } pendant un upload en masse
  const [photosAffichees, setPhotosAffichees] = useState(3)
  const [uploadingDoc, setUploadingDoc] = useState(null) // devisId en cours d'upload
  const [comptesRendus, setComptesRendus] = useState([])
  // Signal de rafraîchissement du nouvel onglet CR après création/édition d'un R1/R2/R3 via
  // l'ancien modal (les deux systèmes ont des sources séparées).
  const [crVersion, setCrVersion] = useState(0)
  useEffect(() => { setCrVersion(v => v + 1) }, [comptesRendus])
  const [messages, setMessages] = useState([])
  const [factures, setFactures] = useState([])
  const [ajouterFacture, setAjouterFacture] = useState(null) // devisId en cours
  const [nouvelleFacture, setNouvelleFacture] = useState({
    montant_ttc: '',
    date_paiement: '',
    statut: 'en_attente',
    fichier: null,
    libelle: 'Facture acompte',
    libelle_autre: ''
  })
  const [uploadingFacturePdf, setUploadingFacturePdf] = useState(null)
  // Factures d'honoraires (1 PDF par ligne du suivi : 'courtage' + une par tranche solde AMO).
  const [honorairesFactures, setHonorairesFactures] = useState([])
  const [uploadingHonoFacture, setUploadingHonoFacture] = useState(null)

  // CR avec IA
  const [crOuvert, setCrOuvert] = useState(null) // id du CR déplié dans la liste
  const [crModal, setCrModal] = useState(false)
  const [crManuelModal, setCrManuelModal] = useState(false)
  const [crManuelForm, setCrManuelForm] = useState({ type_visite: '', date_visite: '', contenu: '', intervenants: '', photos: [] })
  const [crManuelSaving, setCrManuelSaving] = useState(false)
  const [crManuelPhotoCat, setCrManuelPhotoCat] = useState('all')   // filtre catégorie du sélecteur photos (CR manuel)
  const [crManuelPhotosAff, setCrManuelPhotosAff] = useState(24)    // pagination du sélecteur photos (CR manuel)
  const [crEditId, setCrEditId] = useState(null) // null = création ; sinon id du CR édité
  const crContenuRef = useRef(null)              // textarea contenu CR → insertion de repères photo au curseur
  // Insère « [[photo:ID]] » (ID = photos.id STABLE) à la position du curseur dans le
  // contenu du CR → la photo s'affichera à cet endroit dans le PDF au lieu d'être empilée
  // à la fin. Un id stable survit au retrait/ajout d'autres photos jointes.
  const insererMarqueurPhoto = (photoId) => {
    if (!photoId) return
    const marqueur = `[[photo:${photoId}]]`
    const ta = crContenuRef.current
    setCrManuelForm(f => {
      const texte = f.contenu || ''
      if (!ta) return { ...f, contenu: (texte ? texte + '\n' : '') + marqueur }
      const start = ta.selectionStart ?? texte.length
      const end = ta.selectionEnd ?? texte.length
      const next = texte.slice(0, start) + marqueur + texte.slice(end)
      const pos = start + marqueur.length
      requestAnimationFrame(() => { try { ta.focus(); ta.setSelectionRange(pos, pos) } catch { /* ignore */ } })
      return { ...f, contenu: next }
    })
  }
  const [nbMsgNonLus, setNbMsgNonLus] = useState(0)
  const [photoOuverte, setPhotoOuverte] = useState(null)
  const [rdvsDossier, setRdvsDossier] = useState([])
  const [modalRdvOuvert, setModalRdvOuvert] = useState(false)
  const [rdvEnEdition, setRdvEnEdition] = useState(null)
  const [interventionEnEdition, setInterventionEnEdition] = useState(null)
  const [modalInterventionOuvert, setModalInterventionOuvert] = useState(false)
  const [interventionsDossier, setInterventionsDossier] = useState([])
  const [nouveauRdvDossier, setNouveauRdvDossier] = useState({ type_rdv: 'visite_technique_client', date_heure: '', duree_minutes: 60, artisan_id: '', artisans_ids: [], prevenir_client: null, notes: '', titre: '', lieu: 'client', adresse: '', cible_id: '' })
  const [modalCreerIntervOuvert, setModalCreerIntervOuvert] = useState(false)
  const [nouvIntervArtisanId, setNouvIntervArtisanId] = useState(null)
  const [nouvIntervForm, setNouvIntervForm] = useState({ type_intervention: 'periode', date_debut: '', date_fin: '', jours_specifiques: [], notes: '', heure_debut: '', duree_minutes: 60, lieu: 'client', cible_id: '' })
  // Cibles calendrier (lot 3b). INERTE : le push lit encore GOOGLE_CALENDAR_ID (lot 4).
  const [cibles, setCibles] = useState([])
  const [fichesTechChantier, setFichesTechChantier] = useState({})
  const [fichesPanelOuvert, setFichesPanelOuvert] = useState(null)
  const [documents, setDocuments] = useState([])
  const [uploadingDocChantier, setUploadingDocChantier] = useState(false)
  const [uploadingContrat, setUploadingContrat] = useState(false)
  const [docViewer, setDocViewer] = useState(null) // { url, nom }
  const [suiviFinancier, setSuiviFinancier] = useState([])
  // Solde AMO échelonné (UI) : panneau déplié + mini-formulaire d'ajout de tranche.
  const [soldeAmoDeplie, setSoldeAmoDeplie] = useState(false)
  const [soldeAmoForm, setSoldeAmoForm] = useState({ montant: '', date: '', statut: 'regle' })
  const router = useRouter()

  useEffect(() => {
    const init = async () => {
      // getSession (token local, sans réseau) plutôt que getUser (round-trip qui
      // TIENT le verrou d'auth → contention « Lock not released » + LCP ralenti).
      // La sécurité reste la RLS côté serveur, pas ce check client.
      const { data: { session } } = await supabase.auth.getSession()
      const user = session?.user
      if (!user) { router.push('/login'); return }

      // Le dossier ET tous ses enfants sont récupérés en UNE requête imbriquée
      // (embedding PostgREST via les FK dossier_id) au lieu de ~11 requêtes séparées :
      // 1 seul aller-retour au lieu de 14 → fini la file d'attente sur le pool de connexions.
      // La RLS s'applique à chaque table imbriquée comme aux requêtes séparées (même
      // cloisonnement P0-9, enfants atteignables uniquement via un parent visible).
      // Restent séparés : profile (own), profile (admin), liste artisans, signature photos (storage).
      // Profil propre fetché d'abord pour connaître le rôle ; le fetch admin n'est exécuté
      // QUE pour un admin (policy L5a-1 : agente n'accède qu'à son propre profil).
      // Profil récupéré EN PARALLÈLE du dossier (il ne le conditionne pas) : on
      // gagne un aller-retour sur le LCP. Le prénom admin (affichage secondaire)
      // est chargé APRÈS, hors du chemin critique, et seulement pour un admin.
      const [profRes, dossierRes, artisansRes, ciblesRes] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', user.id).single(),
        supabase.from('dossiers').select(`
          *,
          referente:profiles!dossiers_referente_id_fkey(id, prenom, nom, role),
          client:clients(*),
          devis_artisans(*, artisan:artisans(id, entreprise, metier, partenaire, paiement_direct)),
          rendez_vous(*, artisan:artisans!rendez_vous_artisan_id_fkey(id, entreprise)),
          interventions_artisans(*, artisan:artisans(id, entreprise, metier)),
          suivi_financier(*),
          prestations_partenaires(*),
          chantier_fiches_techniques(*, fiche:fiches_techniques(id, nom, description))
        `)
          .eq('id', id)
          .order('ordre',      { referencedTable: 'devis_artisans' })
          .order('created_at', { referencedTable: 'devis_artisans' })
          .order('date_heure', { referencedTable: 'rendez_vous' })
          .order('date_debut', { referencedTable: 'interventions_artisans' })
          .single(),
        supabase.from('artisans').select('id, entreprise, metier, partenaire').order('entreprise'),
        supabase.from('cibles_calendrier').select('*').eq('actif', true).order('created_at'),
      ])

      const profData = profRes.data
      setProfile(profData)
      const d = dossierRes.data
      if (!d) {
        // PGRST116 = « aucune ligne » sur un .single() : le dossier n'existe pas, ou la
        // RLS le masque. Tout autre code est une VRAIE panne (embed ambigu, droits,
        // réseau) et doit se voir, pas se déguiser en « introuvable ».
        const err = dossierRes.error
        setErreurChargement(
          !err || err.code === 'PGRST116'
            ? { titre: 'Chantier introuvable', detail: "Il n'existe pas, ou il n'est pas dans votre périmètre." }
            : { titre: 'Ce chantier n\'a pas pu être chargé', detail: `${err.message}${err.code ? ` (${err.code})` : ''}`, indice: err.hint || null }
        )
      }
      setCibles(ciblesRes.data || [])

      setDossier(d)
      setClient(d?.client)
      setDevis(d?.devis_artisans || [])
      setArtisans(artisansRes.data || [])
      setRdvsDossier(d?.rendez_vous || [])
      setInterventionsDossier(d?.interventions_artisans || [])
      setSuiviFinancier(d?.suivi_financier || [])

      const grouped = {}
      ;(d?.chantier_fiches_techniques || []).forEach(item => {
        if (!grouped[item.artisan_id]) grouped[item.artisan_id] = []
        grouped[item.artisan_id].push(item)
      })
      setFichesTechChantier(grouped)

      setLoading(false)

      // Hors chemin critique (après affichage) : photos sorties de la requête critique
      // (payload lourd, absentes du premier écran) → chargées + signées en arrière-plan.
      supabase.from('photos').select('*').eq('dossier_id', id).order('created_at', { ascending: false })
        .then(({ data }) => signerPhotos(data).then(setPhotos))
      if (profData?.role === 'admin') {
        supabase.from('profiles').select('prenom, nom').eq('role', 'admin').order('prenom').limit(1).maybeSingle()
          .then(({ data }) => { if (data) setPrenomAdmin(data.prenom || '—') })
      }
      if (profData?.societe_id) {
        supabase.from('societes').select('grille_apporteur').eq('id', profData.societe_id).maybeSingle()
          .then(({ data }) => setGrilleApporteur(data?.grille_apporteur || null))
      }

      // Enfants LOURDS (markdown des CR, messages, factures, documents) : sortis de
      // la requête critique → chargés en arrière-plan APRÈS le premier affichage.
      // L'aperçu et les compteurs d'onglets se remplissent une fraction de seconde
      // plus tard ; le LCP, lui, n'attend plus ce gros payload.
      supabase.from('dossiers').select(`
        chantier_documents(*),
        factures_artisans(*),
        honoraires_factures(*),
        comptes_rendus(*),
        messages(*, auteur:profiles(prenom, nom, role))
      `)
        .eq('id', id)
        .order('created_at', { referencedTable: 'chantier_documents', ascending: false })
        .order('created_at', { referencedTable: 'factures_artisans' })
        .order('created_at', { referencedTable: 'comptes_rendus', ascending: false })
        .order('created_at', { referencedTable: 'messages' })
        .single()
        .then(({ data: sec }) => {
          if (!sec) return
          setDocuments(sec.chantier_documents || [])
          setFactures(sec.factures_artisans || [])
          setHonorairesFactures(sec.honoraires_factures || [])
          setComptesRendus(sec.comptes_rendus || [])
          setMessages(sec.messages || [])
          setNbMsgNonLus((sec.messages || []).filter(m => m.auteur_role === 'client' && !m.lu_agence).length)
        })
    }
    init()
  }, [id, router])

  const chargerPhotos = async () => {
    const { data } = await supabase.from('photos').select('*').eq('dossier_id', id).order('created_at', { ascending: false })
    setPhotos(await signerPhotos(data))
  }

  // Télécharge les photos en un ZIP, rangées par catégorie. Respecte le filtre actif :
  // depuis « Toutes » → tout ; depuis une catégorie (Avant/Pendant/…) → cette catégorie
  // uniquement. Vidéos exclues (trop lourdes). Signed URLs régénérées au clic (60s).
  const telechargerZipPhotos = async () => {
    const photosOnly = photos.filter(p => p.type_media !== 'video' && (categorie === 'all' || p.categorie === categorie))
    if (photosOnly.length === 0) return
    setZippingPhotos(true)
    try {
      const { data: signed } = await supabase.storage.from('photos').createSignedUrls(photosOnly.map(p => p.url), 60)
      const parChemin = new Map((signed || []).map(u => [u.path, u.signedUrl]))
      const JSZip = (await import('jszip')).default   // chargé seulement au clic « télécharger ZIP »
      const zip = new JSZip()
      for (const p of photosOnly) {
        const url = parChemin.get(p.url)
        if (!url) continue
        const blob = await (await fetch(url)).blob()
        const cat = ['avant', 'pendant', 'apres', 'maquette'].includes(p.categorie) ? p.categorie : 'autres'
        zip.folder(cat).file(`${cat}_${p.id}.jpg`, blob)
      }
      const zipBlob = await zip.generateAsync({ type: 'blob' })
      const href = URL.createObjectURL(zipBlob)
      const a = document.createElement('a')
      a.href = href
      a.download = categorie === 'all' ? `Photos_${nomFichierClient(dossier)}.zip` : `Photos_${nomFichierClient(dossier)}_${categorie}.zip`
      a.click()
      URL.revokeObjectURL(href)
    } catch (e) {
      setErreur(erreurAffichable(e, 'Erreur ZIP'))
    }
    setZippingPhotos(false)
  }

  // Galerie chantier : photos ET vidéos (même table `photos`, colonne type_media).
  // Point d'entrée upload : détecte d'abord les DOUBLONS de nom dans la MÊME catégorie
  // (nom d'origine du fichier). S'il y en a, ouvre la modale de résolution ; sinon upload direct.
  const uploadPhotos = async (fichiers) => {
    if (!fichiers.length) return
    const clean = [], conflicts = []
    for (const f of fichiers) {
      const existing = photos.filter(p => p.categorie === categorie && p.nom && p.nom.toLowerCase() === f.name.toLowerCase())
      if (existing.length) conflicts.push({ file: f, existing })
      else clean.push(f)
    }
    if (conflicts.length === 0) { await executerUploadPhotos(fichiers); return }
    const choix = {}
    conflicts.forEach(c => { choix[c.file.name] = 'deux' })   // défaut : garder les deux
    setConflitsPhotos({ clean, conflicts, choix })
  }

  // Upload effectif d'une liste de fichiers dans la catégorie active (stocke le nom).
  // Traitement par LOTS (au plus UPLOAD_CONC en parallèle) et non plus tout d'un
  // coup : uploader 50 photos iPhone lançait 50 conversions HEIC→JPEG + 50 uploads
  // simultanés → saturation mémoire et plantage. Ici on plafonne la concurrence.
  const UPLOAD_CONC = 3
  const executerUploadPhotos = async (fichiers) => {
    if (!fichiers.length) return
    setUploadingPhoto(true)
    setUploadProgress({ done: 0, total: fichiers.length })
    let tropLourd = 0
    const uploadUn = async (fichier) => {
      const estVideo = (fichier.type || '').startsWith('video/') || /\.(mp4|mov|m4v|webm|avi|mkv|3gp)$/i.test(fichier.name)
      if (estVideo && fichier.size > MAX_VIDEO_MO * 1024 * 1024) { tropLourd++; return false }
      // Vidéo : envoyée telle quelle (pas de conversion). Photo : compression JPEG
      // (redimension 1600px + HEIC→JPEG géré en amont par compressImageToBlob) —
      // même traitement que CRGenerationModal / CRVisitesPanel. Échec de compression
      // (format illisible…) → cette photo compte en échec, sans casser le lot.
      let f, ext, contentType
      if (estVideo) {
        f = fichier
        ext = (fichier.name.split('.').pop() || 'mp4').toLowerCase()
        contentType = fichier.type || undefined
      } else {
        try { f = await compressImageToBlob(fichier) }
        catch { return false }
        ext = 'jpg'
        contentType = 'image/jpeg'
      }
      const chemin = `chantiers/${id}/${categorie}/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`
      const { error: uploadError } = await supabase.storage.from('photos').upload(chemin, f, { contentType })
      if (uploadError) return false
      // nom = nom d'ORIGINE du fichier (avant conversion HEIC→JPEG) pour la détection de doublons.
      const { data: photoInseree, error: insertErr } = await supabase.from('photos').insert({ dossier_id: id, url: chemin, categorie, uploaded_by: profile?.id, type_media: estVideo ? 'video' : 'photo', nom: fichier.name }).select('id').single()
      if (insertErr) return false
      // Miroir OneDrive — PHOTOS seulement (vidéos = lot suivant). Non bloquant.
      if (!estVideo && photoInseree?.id) {
        apiFetch('/api/drive/push', {
          method: 'POST', body: JSON.stringify({ photo_id: photoInseree.id }),
        }).catch(() => {})
      }
      return true
    }
    const resultats = []
    for (let i = 0; i < fichiers.length; i += UPLOAD_CONC) {
      const lot = fichiers.slice(i, i + UPLOAD_CONC)
      const r = await Promise.all(lot.map(uploadUn))
      resultats.push(...r)
      setUploadProgress({ done: Math.min(i + UPLOAD_CONC, fichiers.length), total: fichiers.length })
    }
    await chargerPhotos()
    setUploadingPhoto(false)
    setUploadProgress(null)
    const echecs = resultats.filter(r => !r).length
    if (echecs === 0) { setSucces('Fichier(s) ajouté(s) ✓'); return }
    const details = []
    if (tropLourd) details.push(`${tropLourd} vidéo(s) > ${MAX_VIDEO_MO} Mo refusée(s)`)
    const autres = echecs - tropLourd
    if (autres > 0) details.push(`${autres} en échec`)
    setErreur(`${resultats.length - echecs} ajouté(s) · ${details.join(' · ')} — réessayez.`)
  }

  // Applique les choix de la modale de doublons : 'existante' = on ignore le nouveau ;
  // 'remplacer' = on supprime l'ancienne puis on uploade ; 'deux' = on uploade en plus.
  const resoudreConflitsPhotos = async () => {
    if (!conflitsPhotos) return
    const { clean, conflicts, choix } = conflitsPhotos
    const aUploader = [...clean]
    const aSupprimer = []
    for (const c of conflicts) {
      const ch = choix[c.file.name] || 'deux'
      if (ch === 'existante') continue
      if (ch === 'remplacer') aSupprimer.push(...c.existing)
      aUploader.push(c.file)
    }
    setConflitsPhotos(null)
    for (const p of aSupprimer) await supprimerPhotoInterne(p.id, p.url)
    await executerUploadPhotos(aUploader)
  }

  // Enregistre une photo annotée comme NOUVELLE image de la catégorie (l'originale
  // est conservée). Alimenté par l'éditeur d'annotation depuis la galerie.
  const enregistrerPhotoAnnotee = async (blob, cat) => {
    const chemin = `chantiers/${id}/${cat}/${Date.now()}_annot_${Math.random().toString(36).slice(2)}.jpg`
    const { error: upErr } = await supabase.storage.from('photos').upload(chemin, blob, { contentType: 'image/jpeg' })
    if (upErr) { setErreur(erreurAffichable(upErr, 'Annotation')); return }
    const { data: photoAnnot, error: insErr } = await supabase.from('photos').insert({ dossier_id: id, url: chemin, categorie: cat, uploaded_by: profile?.id, type_media: 'photo' }).select('id').single()
    if (insErr) { setErreur(erreurAffichable(insErr, 'Annotation')); return }
    if (photoAnnot?.id) {
      apiFetch('/api/drive/push', {
        method: 'POST', body: JSON.stringify({ photo_id: photoAnnot.id }),
      }).catch(() => {})
    }
    await chargerPhotos()
    setSucces('Photo annotée ajoutée ✓')
  }

  // Suppression EFFECTIVE (sans confirmation ni rechargement) — réutilisable (ex. remplacement de doublon).
  const supprimerPhotoInterne = async (photoId, chemin) => {
    // Miroir OneDrive (maître→miroir) — AVANT le cascade FK qui retire l'index. Non bloquant.
    try {
      await apiFetch('/api/drive/delete', {
        method: 'POST', body: JSON.stringify({ photo_id: photoId }),
      })
    } catch { /* non bloquant */ }
    const { error: rmErr } = await supabase.storage.from('photos').remove([chemin])
    if (rmErr) console.error('Suppression fichier photo (non bloquant) :', rmErr.message)
    const { error } = await supabase.from('photos').delete().eq('id', photoId)
    if (error) { setErreur(erreurAffichable(error)); return false }
    return true
  }

  const supprimerPhoto = async (photoId, chemin) => {
    if (!confirm('Supprimer cette photo ?')) return
    const ok = await supprimerPhotoInterne(photoId, chemin)
    if (ok) await chargerPhotos()
  }

  const chargerRdvsDossier = async () => {
    const { data } = await supabase.from('rendez_vous').select('*, artisan:artisans!rendez_vous_artisan_id_fkey(id, entreprise), rendez_vous_artisans(artisan_id)').eq('dossier_id', id).order('date_heure')
    setRdvsDossier(data || [])
    const { data: intData } = await supabase.from('interventions_artisans').select('*, artisan:artisans(id, entreprise, metier)').eq('dossier_id', id).order('date_debut')
    setInterventionsDossier(intData || [])
  }

  // Push unitaire vers Google après une sauvegarde (création/édition). Dupliqué du
  // planning (plomberie, ~6 lignes) : pas de gate googleConnected ici (indisponible en
  // fiche chantier) — la route push (lot 4a) skip proprement si pas de cible/tokens, et
  // l'appel est non bloquant (la sauvegarde DB a déjà réussi). cible_id résout le calendrier.
  const pushToGoogle = (type, pushId) => {
    if (!pushId || !profile?.id) return
    apiFetch('/api/google/calendar/push', {
      method: 'POST', body: JSON.stringify({ type, id: pushId }),
    }).catch(() => {})
  }

  const sauvegarderRdvDossier = async () => {
    const { data, error } = await supabase.from('rendez_vous').insert({
      dossier_id: id, type_rdv: nouveauRdvDossier.type_rdv, date_heure: parisLocalToInstant(nouveauRdvDossier.date_heure),
      duree_minutes: parseInt(nouveauRdvDossier.duree_minutes),
      // L'artisan principal reste le PREMIER de la liste : la synchro d'agenda et la
      // poussée Google lisent encore cette colonne, elles ne connaissent pas la liaison.
      artisan_id: (nouveauRdvDossier.artisans_ids || [])[0] || null,
      prevenir_client: valeurPrevenirClient(nouveauRdvDossier.prevenir_client, prevenirClientParDefaut(nouveauRdvDossier.type_rdv)),
      notes: nouveauRdvDossier.notes || null,
      titre: nouveauRdvDossier.type_rdv === 'autres' ? (nouveauRdvDossier.titre || null) : null,
      lieu: nouveauRdvDossier.lieu || 'client',
      // '' → null : une chaîne vide passerait le test « une adresse est saisie » et
      // ferait partir un lieu vide dans les calendriers.
      adresse: (nouveauRdvDossier.adresse || '').trim() || null,
      agence_id: dossier?.agence_id || null,   // agence du dossier (le trigger fait foi, envoyé par cohérence)
      cible_id: nouveauRdvDossier.cible_id || null,   // calendrier cible (lot 4a) — résolu au push
    }).select('id').single()
    if (!error) {
      // La liaison s'écrit APRÈS l'insertion : elle a besoin de l'id. Un échec ici ne
      // remet pas le rendez-vous en cause — il est créé —, on le dit et on continue.
      const lien = await synchroniserArtisansRdv(supabase, data?.id, nouveauRdvDossier.artisans_ids)
      if (!lien.ok) setErreur('RDV créé, mais les entreprises conviées n\'ont pas été enregistrées : ' + lien.erreur)
      pushToGoogle('rdv', data?.id)   // non bloquant
      await chargerRdvsDossier()
      setModalRdvOuvert(false)
      setNouveauRdvDossier({ type_rdv: 'visite_technique_client', date_heure: '', duree_minutes: 60, artisan_id: '', artisans_ids: [], prevenir_client: null, notes: '', titre: '', lieu: 'client', adresse: '', cible_id: '' })
      setSucces('RDV créé ✓')
    } else { setErreur(erreurAffichable(error)) }
  }

  const deleteGoogleEvent = async (googleEventId, cibleId) => {
    if (!googleEventId || !profile?.id) return
    try {
      await apiFetch('/api/google/calendar/event', {
        method: 'DELETE',
        // cibleId (lot 5c) : capturé sur l'objet AVANT le delete DB → /event résout le bon calendrier.
        body: JSON.stringify({ googleEventId, cibleId }),
      })
    } catch (err) {
      console.error('Erreur suppression Google event:', err)
    }
  }

  const supprimerRdvDossier = async (rdvId) => {
    if (!confirm('Supprimer ce RDV ?')) return
    const rdv = rdvsDossier.find(r => r.id === rdvId)
    const { error } = await supabase.from('rendez_vous').delete().eq('id', rdvId)
    if (error) { setErreur(erreurAffichable(error)); return }
    if (rdv?.google_event_id) await deleteGoogleEvent(rdv.google_event_id, rdv.cible_id)
    await chargerRdvsDossier()
  }

  const modifierRdvDossier = async () => {
    if (!rdvEnEdition) return
    const { error } = await supabase.from('rendez_vous').update({
      type_rdv: rdvEnEdition.type_rdv, date_heure: parisLocalToInstant(rdvEnEdition.date_heure),
      duree_minutes: parseInt(rdvEnEdition.duree_minutes),
      artisan_id: (rdvEnEdition.artisans_ids || [])[0] || null,
      prevenir_client: valeurPrevenirClient(rdvEnEdition.prevenir_client, prevenirClientParDefaut(rdvEnEdition.type_rdv)),
      notes: rdvEnEdition.notes || null,
      titre: rdvEnEdition.type_rdv === 'autres' ? (rdvEnEdition.titre || null) : null,
      lieu: rdvEnEdition.lieu || 'client',
      adresse: (rdvEnEdition.adresse || '').trim() || null,
      cible_id: rdvEnEdition.cible_id || null,   // calendrier cible (lot 4a) — résolu au push
    }).eq('id', rdvEnEdition.id)
    if (error) { setErreur(erreurAffichable(error)); return }
    const lien = await synchroniserArtisansRdv(supabase, rdvEnEdition.id, rdvEnEdition.artisans_ids)
    if (!lien.ok) setErreur('RDV modifié, mais les entreprises conviées n\'ont pas été enregistrées : ' + lien.erreur)
    pushToGoogle('rdv', rdvEnEdition.id)   // non bloquant
    await chargerRdvsDossier()
    setModalRdvOuvert(false)
    setRdvEnEdition(null)
    setSucces('RDV modifié ✓')
  }

  const creerInterventionDossier = async () => {
    if (!nouvIntervArtisanId) return
    setSaving(true)
    setErreur('')
    try {
      const payload = {
        dossier_id: id,
        artisan_id: nouvIntervArtisanId,
        type_intervention: nouvIntervForm.type_intervention,
        date_debut: nouvIntervForm.date_debut || null,
        date_fin: nouvIntervForm.type_intervention === 'periode' ? nouvIntervForm.date_fin || null : null,
        jours_specifiques: nouvIntervForm.type_intervention === 'jours_specifiques' ? nouvIntervForm.jours_specifiques : null,
        notes: nouvIntervForm.notes || null,
        heure_debut: nouvIntervForm.heure_debut || null,
        duree_minutes: nouvIntervForm.heure_debut ? (nouvIntervForm.duree_minutes || 60) : null,
        lieu: nouvIntervForm.lieu || 'client',
        agence_id: dossier?.agence_id || null,   // agence du dossier (le trigger fait foi, envoyé par cohérence)
        cible_id: nouvIntervForm.cible_id || null,   // calendrier cible (lot 4a) — résolu au push
      }
      const { data: intData, error: insertErr } = await supabase.from('interventions_artisans').insert(payload).select('*, artisan:artisans(id, entreprise)')
      if (insertErr) { setErreur(erreurAffichable(insertErr)); return }
      pushToGoogle('intervention', intData?.[0]?.id)   // push unitaire (lot 4c), non bloquant
      await chargerRdvsDossier()
      setModalCreerIntervOuvert(false)
      setNouvIntervArtisanId(null)
      setNouvIntervForm({ type_intervention: 'periode', date_debut: '', date_fin: '', jours_specifiques: [], notes: '', heure_debut: '', duree_minutes: 60, lieu: 'client', cible_id: '' })
      setSucces('Intervention planifiée ✓')
    } catch (err) {
      setErreur(erreurAffichable(err, 'Erreur inattendue'))
    } finally {
      setSaving(false)
    }
  }

  const modifierInterventionDossier = async () => {
    if (!interventionEnEdition) return
    setErreur('')
    const { error } = await supabase.from('interventions_artisans').update({
      type_intervention: interventionEnEdition.type_intervention,
      date_debut: interventionEnEdition.date_debut || null,
      date_fin: interventionEnEdition.type_intervention === 'periode' ? interventionEnEdition.date_fin || null : null,
      jours_specifiques: interventionEnEdition.type_intervention === 'jours_specifiques' ? interventionEnEdition.jours_specifiques : null,
      notes: interventionEnEdition.notes || null,
      heure_debut: interventionEnEdition.heure_debut || null,
      duree_minutes: interventionEnEdition.heure_debut ? (interventionEnEdition.duree_minutes || 60) : null,
      lieu: interventionEnEdition.lieu || 'client',
      cible_id: interventionEnEdition.cible_id || null,   // calendrier cible (lot 4a) — résolu au push
    }).eq('id', interventionEnEdition.id)
    if (error) { setErreur(erreurAffichable(error)); return }
    pushToGoogle('intervention', interventionEnEdition.id)   // non bloquant
    await chargerRdvsDossier()
    setModalInterventionOuvert(false)
    setInterventionEnEdition(null)
    setSucces('Intervention modifiée ✓')
  }

  // Déplacement d'une intervention DEPUIS le Gantt (glisser-déposer). On passe par le même
  // chemin que l'édition (maj + push Google) pour ne PAS désynchroniser l'agenda. Ne concerne
  // que les interventions « période » (celles affichées en barre). Optimiste puis rechargement.
  const majInterventionDates = async (intId, { date_debut, date_fin }) => {
    setInterventionsDossier(prev => prev.map(i => i.id === intId ? { ...i, date_debut, date_fin } : i))
    const { error } = await supabase.from('interventions_artisans')
      .update({ date_debut: date_debut || null, date_fin: date_fin || null }).eq('id', intId)
    if (error) { setErreur(erreurAffichable(error)); await chargerRdvsDossier(); return }
    pushToGoogle('intervention', intId)   // resync agenda (non bloquant)
    await chargerRdvsDossier()
  }

  const supprimerInterventionDossier = async (intId) => {
    if (!confirm('Supprimer cette intervention ?')) return
    const intervention = interventionsDossier.find(i => i.id === intId)
    const { error } = await supabase.from('interventions_artisans').delete().eq('id', intId)
    if (error) { setErreur(erreurAffichable(error)); return }
    if (intervention?.google_event_id) await deleteGoogleEvent(intervention.google_event_id, intervention.cible_id)
    const { data } = await supabase.from('interventions_artisans').select('*, artisan:artisans(id, entreprise, metier)').eq('dossier_id', id).order('date_debut')
    setInterventionsDossier(data || [])
  }

  // Pré-sélection de la cible à l'ouverture des modales de CRÉATION (jamais en édition,
  // où la valeur vient de la base). Le dossier est FIXE ici → agence toujours connue
  // (dossier.agence_id), donc pas de sélecteur d'agence ni de validation : on résout via
  // le helper partagé (cohérence avec le planning) et on ne remplit que si le champ est vide.
  useEffect(() => {
    if (!modalRdvOuvert || rdvEnEdition) return
    const agenceConcernee = determinerAgenceConcernee({ dossier, profileAgenceId: profile?.agence_id })
    const def = resoudreCibleDefaut({ profile, cibles, agenceConcernee }) || ''
    setNouveauRdvDossier(f => (f.cible_id ? f : { ...f, cible_id: def }))
  }, [modalRdvOuvert]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!modalCreerIntervOuvert) return
    const agenceConcernee = determinerAgenceConcernee({ dossier, profileAgenceId: profile?.agence_id })
    const def = resoudreCibleDefaut({ profile, cibles, agenceConcernee }) || ''
    setNouvIntervForm(f => (f.cible_id ? f : { ...f, cible_id: def }))
  }, [modalCreerIntervOuvert]) // eslint-disable-line react-hooks/exhaustive-deps

  const chargerFichesTechChantier = async () => {
    const { data } = await supabase.from('chantier_fiches_techniques').select('*, fiche:fiches_techniques(id, nom, description)').eq('dossier_id', id)
    const grouped = {}
    ;(data || []).forEach(item => {
      if (!grouped[item.artisan_id]) grouped[item.artisan_id] = []
      grouped[item.artisan_id].push(item)
    })
    setFichesTechChantier(grouped)
  }

  const toggleFicheTech = async (ficheId, artisanId) => {
    const dejaCochee = fichesTechChantier[artisanId]?.some(f => f.fiche_technique_id === ficheId)
    if (dejaCochee) {
      const item = fichesTechChantier[artisanId].find(f => f.fiche_technique_id === ficheId)
      const { error } = await supabase.from('chantier_fiches_techniques').delete().eq('id', item.id)
      if (error) { setErreur(erreurAffichable(error)); return }
    } else {
      const { error } = await supabase.from('chantier_fiches_techniques').insert({ dossier_id: id, fiche_technique_id: ficheId, artisan_id: artisanId })
      if (error) { setErreur(erreurAffichable(error)); return }
    }
    await chargerFichesTechChantier()
  }

  const chargerDevis = async () => {
    const { data } = await supabase.from('devis_artisans').select('*, artisan:artisans(id, entreprise, metier, partenaire, paiement_direct)').eq('dossier_id', id).order('ordre').order('created_at')
    setDevis(data || [])
    // Historique des versions (Phase 3) — groupé par devis, plus récent d'abord.
    await chargerVersionsDevis(data || [])
  }

  // Charge l'historique des versions des devis (groupé par devis, plus récent d'abord).
  // Extrait de chargerDevis car le comparateur en dépend : ses BASES sont figées sur
  // une version précise (devis_version_id) et le montant affiché se lit dans versionsDevis.
  // La requête de montage initiale ne charge PAS les versions ; sans cet appel, ouvrir
  // l'onglet Comparateur sans passer par l'onglet Devis laissait versionsDevis vide →
  // toutes les lignes de base tombaient à 0,00 €.
  const chargerVersionsDevis = async (listeDevis = devis) => {
    const ids = (listeDevis || []).map(d => d.id)
    if (!ids.length) { setVersionsDevis({}); return }
    const { data: vs } = await supabase.from('devis_versions').select('*').in('devis_artisan_id', ids).order('version_num', { ascending: false })
    const map = {}
    for (const v of (vs || [])) (map[v.devis_artisan_id] ||= []).push(v)
    setVersionsDevis(map)
  }

  // ── Comparateur de devis : chargement + CRUD (sauvegarde auto, erreurs silencieuses) ──
  const chargerComparateur = async (skipSync = false) => {
    setLoadingComparateur(true)
    const { data, error } = await supabase
      .from('comparateur_simulations')
      .select('*, lignes:comparateur_lignes(*)')
      .eq('dossier_id', id)
      .order('created_at')
    if (error) { console.error('chargerComparateur :', error.message); setLoadingComparateur(false); return }

    // Base initiale : à l'ouverture, si aucune base n'existe encore, on fige l'état
    // courant comme « Base 1 ». skipSync évite la récursion.
    if (!skipSync && devis.length > 0 && !(data || []).some(s => s.type === 'base')) {
      await creerBaseComparateur()
      await chargerComparateur(true)
      return
    }

    // Synchro : crée les lignes manquantes pour les devis ajoutés après la création
    // d'une simulation. skipSync évite la récursion infinie (1 seul re-chargement).
    if (!skipSync && (data || []).length > 0 && devis.length > 0) {
      const aInserer = []
      for (const sim of data) {
        // Une BASE est figée sur les versions courantes au moment de sa création :
        // on ne lui ajoute JAMAIS les devis créés après coup (sinon la base n'est
        // plus un instantané). Seules les simulations « actuelles » se synchronisent.
        if (sim.type === 'base') continue
        const devisManquants = devis.filter(d => !(sim.lignes || []).some(l => l.devis_artisan_id === d.id))
        for (const d of devisManquants) {
          aInserer.push({ simulation_id: sim.id, devis_artisan_id: d.id, inclus: true, montant_ttc_override: null })
        }
      }
      if (aInserer.length > 0) {
        const { error: errIns } = await supabase.from('comparateur_lignes').insert(aInserer)
        if (errIns) console.error('chargerComparateur (sync lignes) :', errIns.message)
        else { await chargerComparateur(true); return }   // re-charge une fois, sans re-synchroniser
      }
    }

    setSimulations(data || [])
    setLoadingComparateur(false)
  }

  // Comparateur — crée une BASE figée : une colonne épinglée sur la version COURANTE
  // de chaque devis (frise A-B-C-D). Appelée (a) à l'ouverture si aucune base,
  // (b) à chaque changement de MONTANT d'un devis. Non bloquant.
  const creerBaseComparateur = async () => {
    try {
      const { data: das } = await supabase.from('devis_artisans').select('id, statut').eq('dossier_id', id)
      const devisIds = (das || []).map(d => d.id)
      if (!devisIds.length) return
      // Un devis refusé reste visible dans la base mais EXCLU du total (inclus:false) :
      // la base courante reflète ainsi les devis retenus, pas les abandonnés.
      const refuses = new Set((das || []).filter(d => d.statut === 'refuse').map(d => d.id))
      const { data: vs, error: errVs } = await supabase.from('devis_versions')
        .select('id, devis_artisan_id').in('devis_artisan_id', devisIds).eq('est_courante', true)
      if (errVs) { console.error('creerBaseComparateur (versions) :', errVs.message); return }

      // ─── LA BASE À 0 ─────────────────────────────────────────────────────────
      // Les lignes n'étaient construites qu'à partir des VERSIONS courantes. Un devis
      // sans version courante — créé avant le versionnage, ou dont l'archivage a échoué
      // en silence — ne produisait aucune ligne. Quand AUCUN devis n'avait de version,
      // la base était quand même créée : zéro ligne, total 0 €. Et comme elle devenait
      // « base courante », elle chassait la précédente, qui, elle, était bonne.
      //
      // C'est ce qui s'est produit sur un de tes deux dossiers 2026-AM-001 : « Base 1 »,
      // base courante, zéro ligne, 0 €.
      //
      // On construit désormais une ligne par DEVIS. Épinglée sur sa version courante
      // quand elle existe ; sinon `devis_version_id` reste nul et `montantLigne` lit le
      // montant vivant du devis — ce qu'il sait déjà faire.
      const versionParDevis = new Map((vs || []).map(v => [v.devis_artisan_id, v.id]))
      const lignesAInserer = devisIds.map(devisId => ({
        devis_artisan_id: devisId,
        devis_version_id: versionParDevis.get(devisId) || null,
        inclus: !refuses.has(devisId),
        montant_ttc_override: null,
      }))
      // Garde-fou : jamais de base vide. Une base sans ligne n'apporte rien et détrône
      // la précédente.
      if (lignesAInserer.length === 0) return

      const { data: bases } = await supabase.from('comparateur_simulations')
        .select('id').eq('dossier_id', id).eq('type', 'base')
      const num = (bases?.length || 0) + 1

      const { data: base, error: errBase } = await supabase.from('comparateur_simulations')
        .insert({ dossier_id: id, nom: `Base ${num}`, type: 'base', est_base_courante: false, taux_courtage: COURTAGE_STANDARD * 100, taux_amo: AMO_STANDARD * 100 })
        .select().single()
      if (errBase || !base) { console.error('creerBaseComparateur (base) :', errBase?.message); return }

      const { error: errLignes } = await supabase.from('comparateur_lignes')
        .insert(lignesAInserer.map(l => ({ ...l, simulation_id: base.id })))
      if (errLignes) {
        // La base est née vide : on la retire plutôt que de la laisser afficher 0 €.
        console.error('creerBaseComparateur (lignes) :', errLignes.message)
        await ecrireOuSignaler(supabase.from('comparateur_simulations').delete().eq('id', base.id), setErreur, 'Comparateur')
        return
      }

      // ORDRE VOULU : on ne détrône l'ancienne base qu'une fois la nouvelle REMPLIE.
      // Une panne au milieu laisse deux bases valides, jamais une base vide en vitrine.
      await ecrireOuSignaler(supabase.from('comparateur_simulations').update({ est_base_courante: false })
        .eq('dossier_id', id).eq('est_base_courante', true).neq('id', base.id), setErreur, 'Comparateur')
      await ecrireOuSignaler(supabase.from('comparateur_simulations').update({ est_base_courante: true }).eq('id', base.id), setErreur, 'Comparateur')
    } catch (e) { console.error('creerBaseComparateur :', e?.message) }
  }

  // Nouvelle base seulement si le comparateur est déjà utilisé pour ce dossier
  // (≥1 simulation) — évite de générer des bases pour des dossiers jamais comparés.
  const majBaseSurChangementMontant = async () => {
    const { count } = await supabase.from('comparateur_simulations')
      .select('id', { count: 'exact', head: true }).eq('dossier_id', id)
    if ((count || 0) === 0) return
    await creerBaseComparateur()
  }

  const ajouterSimulation = async () => {
    const nom = `Simul ${simulations.length + 1}`
    const { data: sim, error } = await supabase
      .from('comparateur_simulations')
      .insert({ dossier_id: id, nom, taux_courtage: COURTAGE_STANDARD * 100, taux_amo: AMO_STANDARD * 100 })
      .select().single()
    if (error || !sim) { console.error('ajouterSimulation :', error?.message); setErreur(erreurAffichable(error, 'Impossible d\'ajouter la simulation')); return }
    if (devis.length > 0) {
      const lignes = devis.map(d => ({ simulation_id: sim.id, devis_artisan_id: d.id, inclus: true, montant_ttc_override: null }))
      const { error: errL } = await supabase.from('comparateur_lignes').insert(lignes)
      if (errL) console.error('ajouterSimulation (lignes) :', errL.message)
    }
    await chargerComparateur()
  }

  const saveTaux = async (simId, taux_courtage, taux_amo) => {
    const tc = parseFloat(taux_courtage), ta = parseFloat(taux_amo)
    const payload = { taux_courtage: isNaN(tc) ? 0 : tc, taux_amo: isNaN(ta) ? 0 : ta }
    setSimulations(prev => prev.map(s => s.id === simId ? { ...s, ...payload } : s))
    setEditingTaux(null)
    const { error } = await supabase.from('comparateur_simulations').update(payload).eq('id', simId)
    if (error) { console.error('saveTaux :', error.message); setErreur(erreurAffichable(error, 'Taux non enregistré')); await chargerComparateur() }
  }

  const toggleInclus = async (simId, ligneId, valeur) => {
    setSimulations(prev => prev.map(s => s.id === simId
      ? { ...s, lignes: (s.lignes || []).map(l => l.id === ligneId ? { ...l, inclus: valeur } : l) } : s))
    const { error } = await supabase.from('comparateur_lignes').update({ inclus: valeur }).eq('id', ligneId)
    if (error) { console.error('toggleInclus :', error.message); setErreur(erreurAffichable(error, 'Modification non enregistrée')); await chargerComparateur() }
  }

  const saveMontant = async (simId, ligneId, valeur) => {
    const v = (valeur === '' || valeur == null) ? null : parseFloat(valeur)
    const override = (v == null || isNaN(v)) ? null : v
    setSimulations(prev => prev.map(s => s.id === simId
      ? { ...s, lignes: (s.lignes || []).map(l => l.id === ligneId ? { ...l, montant_ttc_override: override } : l) } : s))
    setEditingMontant(null)
    const { error } = await supabase.from('comparateur_lignes').update({ montant_ttc_override: override }).eq('id', ligneId)
    if (error) { console.error('saveMontant :', error.message); setErreur(erreurAffichable(error, 'Montant non enregistré')); await chargerComparateur() }
  }

  // Récap financier d'UNE simulation → PDF téléchargeable. Généré côté client
  // (pdf-lib, déjà en dépendance) pour réutiliser exactement la logique de
  // montant/totaux du comparateur sans la ré-implémenter côté serveur.
  const telechargerRecapSimulation = async (sim) => {
    if (!sim) return
    setRecapSimId(sim.id)
    try {
      const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')

      // Mêmes règles que le comparateur : override manuel > version épinglée > montant courant.
      const devisById   = Object.fromEntries(devis.map(d => [d.id, d]))
      const versionById = Object.fromEntries(Object.values(versionsDevis).flat().map(v => [v.id, v]))
      const montantLigne = (l) => {
        if (l.montant_ttc_override != null) return Number(l.montant_ttc_override) || 0
        if (l.devis_version_id) return Number(versionById[l.devis_version_id]?.montant_ttc) || 0
        return Number(devisById[l.devis_artisan_id]?.montant_ttc) || 0
      }
      const lignesIncluses = (sim.lignes || []).filter(l => l.inclus)
      const totalTTC = lignesIncluses.reduce((s, l) => s + montantLigne(l), 0)
      // R21 — même règle qu'à l'écran et que dans finance.js : un devis exonéré compte
      // dans le total des travaux, jamais dans l'assiette des honoraires.
      const assiette = lignesIncluses
        .filter(l => devisById[l.devis_artisan_id]?.hors_honoraires !== true)
        .reduce((s, l) => s + montantLigne(l), 0)
      const tauxC = Number(sim.taux_courtage) || 0
      const tauxA = Number(sim.taux_amo) || 0

      // Frais de consultation : encaissés après le PREMIER rendez-vous, donc déjà réglés
      // quand ce comparatif est présenté. « offerts » → zéro ; « remboursé » → déduits
      // des honoraires de courtage (mêmes règles que finance.js).
      const fraisStatutPdf = dossier?.frais_statut
      const fraisTTCPdf    = fraisStatutPdf === 'offerts' ? 0 : (Number(dossier?.frais_consultation) || 0)
      const fraisDeduitsPdf = fraisStatutPdf === 'rembourse' ? (Number(dossier?.frais_consultation) || 0) : 0

      const honC = Math.max(0, assiette * tauxC / 100 - fraisDeduitsPdf)
      const honA = assiette * tauxA / 100

      // Un taux abaissé est une REMISE : le document doit la nommer, sinon le client
      // ne voit pas ce qui lui a été accordé.
      const stdC = Math.max(0, assiette * (COURTAGE_STANDARD * 100) / 100 - fraisDeduitsPdf)
      const stdA = assiette * (AMO_STANDARD * 100) / 100
      const remiseC = Math.max(0, stdC - honC)
      const remiseA = Math.max(0, stdA - honA)

      // Les polices standard (Helvetica) n'encodent que le WinAnsi : on remplace
      // les caractères hors jeu (€, tirets longs, guillemets typographiques…).
      const S = (v) => String(v ?? '')
        .replace(/€/g, 'EUR').replace(/[–—]/g, '-')
        .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
        .replace(/[\u00A0\u202F\u2009\u2007]/g, ' ').replace(/[^\x20-\xFF]/g, '')
      const eur = (n) => S((Math.round((Number(n) || 0) * 100) / 100)
        .toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })) + ' EUR'

      const pdf = await PDFDocument.create()
      const page = pdf.addPage([595.28, 841.89]) // A4 portrait
      const font  = await pdf.embedFont(StandardFonts.Helvetica)
      const fontB = await pdf.embedFont(StandardFonts.HelveticaBold)
      const brand = rgb(0, 0.34, 0.557)   // #4f46e5
      const ink   = rgb(0.13, 0.15, 0.18)
      const grey  = rgb(0.42, 0.45, 0.5)
      const line  = rgb(0.85, 0.87, 0.9)

      const M = 50
      const W = 595.28 - M * 2
      let y = 800
      const text = (t, x, size, f = font, color = ink) => page.drawText(S(t), { x, y, size, font: f, color })
      const right = (t, xRight, size, f = font, color = ink) => {
        const s = S(t)
        page.drawText(s, { x: xRight - f.widthOfTextAtSize(s, size), y, size, font: f, color })
      }
      const rule = () => page.drawLine({ start: { x: M, y }, end: { x: M + W, y }, thickness: 0.75, color: line })

      // En-tête
      // R21 — CE DOCUMENT N'EST PAS le « Récapitulatif financier » officiel produit par
      // /api/pdf. Deux documents de même nom et de portée différente finissent toujours
      // par être comparés ligne à ligne, puis soupçonnés. Celui-ci est une SIMULATION
      // avant signature : deux scénarios côte à côte, frais de consultation et remise
      // compris, mais sans travaux supplémentaires ni bascule TS-1, qui n'existent pas
      // encore à ce stade. Son titre doit le dire.
      text('Comparatif de devis - simulation', M, 20, fontB, brand)
      y -= 22
      text(sim.nom || 'Simulation', M, 13, fontB, ink)
      y -= 26
      const nomClient = formatNomClient(client, { civilite: true })
      text(`Chantier ${dossier?.reference || ''}${nomClient ? '  ·  ' + nomClient : ''}`, M, 10.5, font, grey)
      y -= 14
      text(`Édité le ${new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })}`, M, 9.5, font, grey)
      y -= 22
      rule()
      y -= 24

      // Détail des devis inclus
      text('Devis inclus', M, 11, fontB, ink)
      y -= 18
      if (lignesIncluses.length === 0) {
        text('Aucun devis inclus dans cette simulation.', M, 10, font, grey)
        y -= 16
      } else {
        for (const l of lignesIncluses) {
          const d = devisById[l.devis_artisan_id]
          const nom = d?.artisan?.entreprise || 'Artisan'
          const metier = d?.artisan?.metier ? `  (${d.artisan.metier})` : ''
          text(nom + metier, M, 10, font, ink)
          right(eur(montantLigne(l)), M + W, 10, font, ink)
          y -= 16
          if (y < 160) break
        }
      }
      y -= 6
      rule()
      y -= 22

      // Totaux
      const ligneTotal = (label, val, opts = {}) => {
        text(label, M, opts.big ? 11.5 : 10.5, opts.bold ? fontB : font, opts.color || ink)
        right(eur(val), M + W, opts.big ? 11.5 : 10.5, opts.bold ? fontB : font, opts.color || ink)
        y -= opts.big ? 22 : 18
      }
      const vert = rgb(0.08, 0.5, 0.24)
      ligneTotal('Total travaux TTC', totalTTC, { bold: true })
      if (fraisTTCPdf > 0) {
        ligneTotal(
          fraisStatutPdf === 'rembourse'
            ? 'Frais de consultation (deduits des honoraires)'
            : 'Frais de consultation',
          fraisTTCPdf,
        )
      }
      if (remiseC > 0.005) ligneTotal(`Honoraires courtage - tarif standard (${COURTAGE_STANDARD * 100}%)`, stdC, { color: grey })
      ligneTotal(`Honoraires courtage (${tauxC}%)`, honC)
      if (remiseC > 0.005) ligneTotal('Remise accordee sur le courtage', -remiseC, { color: vert })
      if (remiseA > 0.005) ligneTotal(`Honoraires AMO - tarif standard (${AMO_STANDARD * 100}%)`, stdA, { color: grey })
      ligneTotal(`Honoraires AMO (${tauxA}%)`, honA)
      if (remiseA > 0.005) ligneTotal('Remise accordee sur l\'AMO', -remiseA, { color: vert })
      y -= 4
      rule()
      y -= 20
      ligneTotal('Total chantier — courtage', totalTTC + honC + fraisTTCPdf, { bold: true, big: true, color: brand })
      ligneTotal('Total chantier — AMO', totalTTC + honA + fraisTTCPdf, { bold: true, big: true, color: brand })

      const bytes = await pdf.save()
      const href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
      const a = document.createElement('a')
      a.href = href
      // « Recap_… » était le préfixe du Récapitulatif financier officiel : deux fichiers
      // homonymes dans le dossier de téléchargement, pour deux documents différents. (R21)
      a.download = `Comparatif_${nomFichierClient(dossier)}_${(sim.nom || 'sim').replace(/[^\w-]+/g, '_')}.pdf`
      a.click()
      URL.revokeObjectURL(href)
    } catch (e) {
      setErreur(erreurAffichable(e, 'Erreur génération PDF'))
    } finally {
      setRecapSimId(null)
    }
  }

  // Sélecteur de version d'une ligne (simulations manuelles) : '' = version courante
  // (live). Choisir une version épingle la ligne dessus et efface l'override manuel
  // (le montant affiché devient celui de la version).
  const saveVersionLigne = async (simId, ligneId, versionId) => {
    const vid = versionId || null
    setSimulations(prev => prev.map(s => s.id === simId
      ? { ...s, lignes: (s.lignes || []).map(l => l.id === ligneId
          ? { ...l, devis_version_id: vid, montant_ttc_override: vid ? null : l.montant_ttc_override } : l) } : s))
    const payload = vid ? { devis_version_id: vid, montant_ttc_override: null } : { devis_version_id: null }
    const { error } = await supabase.from('comparateur_lignes').update(payload).eq('id', ligneId)
    if (error) { console.error('saveVersionLigne :', error.message); setErreur(erreurAffichable(error, 'Version non enregistrée')); await chargerComparateur() }
  }

  const supprimerSimulation = async (simId) => {
    if (!confirm('Supprimer cette simulation ?')) return
    setSimulations(prev => prev.filter(s => s.id !== simId))   // optimiste (CASCADE supprime les lignes)
    const { error } = await supabase.from('comparateur_simulations').delete().eq('id', simId)
    if (error) { console.error('supprimerSimulation :', error.message); setErreur(erreurAffichable(error, 'Suppression échouée')); await chargerComparateur() }
  }

  const deplacerDevis = async (devisId, direction) => {
    const idx = devis.findIndex(d => d.id === devisId)
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1
    if (swapIdx < 0 || swapIdx >= devis.length) return
    const a = devis[idx], b = devis[swapIdx]
    const ordreA = a.ordre ?? idx + 1, ordreB = b.ordre ?? swapIdx + 1
    const { error: errA } = await supabase.from('devis_artisans').update({ ordre: ordreB }).eq('id', a.id)
    const { error: errB } = await supabase.from('devis_artisans').update({ ordre: ordreA }).eq('id', b.id)
    if (errA || errB) setErreur('Erreur : ' + (errA || errB).message)
    await chargerDevis()
  }
  
  const set = (champ, valeur) => setDossier(d => ({ ...d, [champ]: valeur }))

  // Taux (courtage/AMO) : la frappe met à jour l'état (UI + recalcul live) ;
  // l'écriture DB se fait au blur / Enter (pas à chaque caractère). Rollback de
  // l'état vers la valeur d'avant édition (capturée au focus) si l'UPDATE échoue.
  const tauxAvantEditRef = useRef({})
  const persistTaux = async (champ, valeur) => {
    const { error } = await supabase.from('dossiers').update({ [champ]: valeur }).eq('id', id)
    if (error) {
      setErreur(erreurAffichable(error))
      const ancien = tauxAvantEditRef.current[champ]
      if (ancien !== undefined) set(champ, ancien)
    }
  }

  const referentEstAdmin = dossier?.referente?.role === 'admin'

  // Override MANUEL du statut (annule/termine) ou retour au calcul auto (null).
  // dossier.statut ne porte que ces 3 valeurs (CHECK strict, ÉTAPE D) ; sinon
  // calcStatut décide. Écriture immédiate + optimiste + rollback (pattern persistTaux).
  const majStatutManuel = async (valeur) => {
    if (valeur === 'annule' && !confirm('Annuler ce dossier ? Il sera marqué « Annulé » (réversible via « Ré-ouvrir »).\n\nLes devis non signés passeront en « refusé » (les devis signés ne bougent pas).')) return
    const ancien = dossier.statut ?? null
    set('statut', valeur)
    setErreur(''); setSucces('')

    // Expiration d'accès client (tr.3) — stockage seul, pas encore appliqué (tr.4/5).
    const payload = { statut: valeur }
    if (valeur === 'termine') {
      // date_cloture : on garde la 1ère clôture (ne pas écraser si re-clic).
      const dateCloture = dossier.date_cloture || aujourdhuiParis()
      payload.date_cloture = dateCloture
      // Recalcul à chaque clôture : base = date_fin_chantier si renseignée, sinon date_cloture.
      payload.acces_expire_le = calculerExpiration({ date_fin_chantier: dossier.date_fin_chantier, date_cloture: dateCloture })
    } else if (valeur === null) {
      // Ré-ouverture : le dossier repart actif → accès de nouveau illimité.
      payload.acces_expire_le = null
    }
    // (valeur === 'annule' : on ne touche pas à l'expiration.)

    const { error } = await supabase.from('dossiers').update(payload).eq('id', id)
    if (error) { setErreur(erreurAffichable(error)); set('statut', ancien); return }
    setDossier(d => ({ ...d, ...payload }))
    // Annulation : la base a passé les devis non signés en « refusé » (trigger) → on recharge.
    if (valeur === 'annule') await chargerDevis()
    setSucces(valeur === 'termine' ? 'Dossier marqué terminé ✓' : valeur === 'annule' ? 'Dossier annulé ✓' : 'Dossier ré-ouvert (statut automatique) ✓')
    // Miroir Drive : déplace le dossier chantier vers le bucket du nouveau statut
    // (Clients/En cours|Terminés|Annulés). Non bloquant.
    apiFetch('/api/drive/move-chantier', {
      method: 'POST', body: JSON.stringify({ dossier_id: id }),
    }).catch(() => {})
  }


  const chargerDocuments = async () => {
    const { data } = await supabase.from('chantier_documents').select('*').eq('dossier_id', id).order('created_at', { ascending: false })
    setDocuments(data || [])
  }

  const uploadContrat = async (fichier) => {
    if (!fichier) return
    setUploadingContrat(true)
    setErreur('')
    const f = await heicToJpegFile(fichier)   // photo iPhone (HEIC) du contrat → JPEG
    const ext = f.name.split('.').pop()
    // Chemin HORODATÉ : un contrat remplacé doit changer de chemin, sinon l'empreinte
    // du cache PDF ne bouge pas et l'ancienne version continue de partir. (R10)
    const chemin = `chantiers/${id}/contrat/contrat-${Date.now()}.${ext}`
    const { error } = await supabase.storage.from('documents').upload(chemin, f, { upsert: true })
    if (error) { setErreur(erreurAffichable(error, 'Erreur upload')); setUploadingContrat(false); return }
    // Auto-signature : déposer le PDF du contrat coche le mandat (sauf s'il l'est déjà).
    const today = aujourdhuiParis()
    const payload = dossier.contrat_signe
      ? { contrat_url: chemin }
      : { contrat_url: chemin, contrat_signe: true, date_signature_contrat: today }
    const { error: updErr } = await supabase.from('dossiers').update(payload).eq('id', id)
    if (updErr) { setErreur(erreurAffichable(updErr)); setUploadingContrat(false); return }
    pousserContratDrive()   // miroir OneDrive → Autres/Administratif
    setDossier(d => ({ ...d, ...payload }))
    setSucces('Contrat ajouté ✓')
    setUploadingContrat(false)
  }

  const ouvrirContrat = async () => {
    if (!dossier?.contrat_url) return
    const { data } = await supabase.storage.from('documents').createSignedUrl(dossier.contrat_url, 3600)
    if (data?.signedUrl) setDocViewer({ url: data.signedUrl, nom: `Contrat_${nomFichierClient(dossier)}.${dossier.contrat_url.split('.').pop()}` })
  }

  const supprimerContrat = async () => {
    if (!confirm('Supprimer le document du contrat ?')) return
    if (dossier?.contrat_url) {
      const { error: rmErr } = await supabase.storage.from('documents').remove([dossier.contrat_url])
      if (rmErr) console.error('Suppression fichier contrat (non bloquant) :', rmErr.message)
    }
    // Retirer le PDF décoche le mandat (symétrique de l'auto-signature à l'upload).
    const { error } = await supabase.from('dossiers').update({ contrat_url: null, contrat_signe: false, date_signature_contrat: null }).eq('id', id)
    if (error) { setErreur(erreurAffichable(error)); return }
    setDossier(d => ({ ...d, contrat_url: null, contrat_signe: false, date_signature_contrat: null }))
    setSucces('Document supprimé ✓')
  }

  const uploadDocumentChantier = async (fichiers, options = {}) => {
    if (!fichiers?.length) return
    setUploadingDocChantier(true)
    let echecsDoc = 0
    let derniereErreur = ''
    for (const fichier of fichiers) {
      const ext = fichier.name.split('.').pop()
      const chemin = `chantiers/${id}/documents/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`
      const { error } = await supabase.storage.from('documents').upload(chemin, fichier)
      if (error) { echecsDoc++; derniereErreur = error.message; continue }
      const { data: docInsere, error: insertErr } = await supabase.from('chantier_documents').insert({
        dossier_id: id, nom: fichier.name, path: chemin,
        type_mime: fichier.type, taille: fichier.size,
        dans_restitution: options.dans_restitution ?? false,
        categorie: options.categorie ?? detecterCategorie(fichier.name),
        artisan_id: options.artisan_id ?? null,
        devis_id: options.devis_id ?? null,   // lot de l'artisan (devis accepté) — null si hors lot
      }).select('id').single()
      if (insertErr) {
        echecsDoc++; derniereErreur = insertErr.message
        // enregistrement KO → on retire le fichier uploadé pour ne pas laisser d'orphelin.
        await supabase.storage.from('documents').remove([chemin]).catch(() => {})
        continue
      }
      // Miroir OneDrive (Lot 2a-2) — NON BLOQUANT : le magasin maître (Supabase) est déjà
      // écrit ; si la référente n'a pas de Drive, la route saute proprement.
      if (docInsere?.id) {
        apiFetch('/api/drive/push', {
          method: 'POST', body: JSON.stringify({ document_id: docInsere.id }),
        }).catch(() => {})
      }
    }
    await chargerDocuments()
    if (echecsDoc === 0) setSucces('Document(s) ajouté(s) ✓')
    else setErreur(`${fichiers.length - echecsDoc} ajouté(s), ${echecsDoc} en échec — ${derniereErreur || 'erreur inconnue'}`)
    setUploadingDocChantier(false)
  }

  const supprimerDocumentChantier = async (docId, path) => {
    if (!confirm('Supprimer ce document ?')) return
    // Miroir OneDrive (maître→miroir) : supprimer la copie AVANT le cascade FK qui
    // retire doc_index. Best-effort — n'empêche pas la suppression app si le Drive échoue.
    try {
      await apiFetch('/api/drive/delete', {
        method: 'POST', body: JSON.stringify({ document_id: docId }),
      })
    } catch { /* non bloquant */ }
    const { error: rmErr } = await supabase.storage.from('documents').remove([path])
    if (rmErr) console.error('Suppression fichier document (non bloquant) :', rmErr.message)
    const { error } = await supabase.from('chantier_documents').delete().eq('id', docId)
    if (error) { setErreur(erreurAffichable(error)); return }
    await chargerDocuments()
  }

  const toggleDansRestitution = async (docId, valeur) => {
    const { error } = await supabase.from('chantier_documents').update({ dans_restitution: valeur }).eq('id', docId)
    if (error) { setErreur(erreurAffichable(error)); return }
    setDocuments(prev => prev.map(d => d.id === docId ? { ...d, dans_restitution: valeur } : d))
  }

  // Tague / dé-tague un document comme compte-rendu (NULL ↔ 'compte_rendu').
  // Maj optimiste + rollback si l'update échoue.
  const toggleCategorieCR = async (docId, estCR) => {
    const categorie = estCR ? 'compte_rendu' : null
    setDocuments(prev => prev.map(d => d.id === docId ? { ...d, categorie } : d))
    const { error } = await supabase.from('chantier_documents').update({ categorie }).eq('id', docId)
    if (error) {
      setDocuments(prev => prev.map(d => d.id === docId ? { ...d, categorie: estCR ? null : 'compte_rendu' } : d))
      setErreur(erreurAffichable(error))
      return
    }
    // La catégorie change le dossier cible → on re-pousse : la route push est move-aware
    // et déplace la copie Drive dans le bon dossier.
    apiFetch('/api/drive/push', { method: 'POST', body: JSON.stringify({ document_id: docId }) }).catch(() => {})
  }

  // Marque / retire un document comme « estimation » (le livrable ESTIMO). Même patron
  // que toggleCategorieCR : maj optimiste + re-push Drive move-aware (→ Autres/Estimations).
  const toggleCategorieEstimation = async (docId, estEstimation) => {
    const prevCat = documents.find(d => d.id === docId)?.categorie ?? null
    const categorie = estEstimation ? 'estimation' : null
    setDocuments(prev => prev.map(d => d.id === docId ? { ...d, categorie } : d))
    const { error } = await supabase.from('chantier_documents').update({ categorie }).eq('id', docId)
    if (error) {
      setDocuments(prev => prev.map(d => d.id === docId ? { ...d, categorie: prevCat } : d))
      setErreur(erreurAffichable(error))
      return
    }
    apiFetch('/api/drive/push', { method: 'POST', body: JSON.stringify({ document_id: docId }) }).catch(() => {})
  }

  const chargerFactures = async () => {
    const { data } = await supabase.from('factures_artisans').select('*').eq('dossier_id', id).order('created_at')
    setFactures(data || [])
  }

  const ajouterFactureArtisan = async (devisId, artisanId) => {
    if (!nouvelleFacture.montant_ttc) return
    const libelleFinal = nouvelleFacture.libelle === 'Autre'
      ? (nouvelleFacture.libelle_autre || 'Facture').trim()
      : nouvelleFacture.libelle

    const { data: factureInseree, error } = await supabase.from('factures_artisans').insert({
      dossier_id: id,
      devis_id: devisId,
      artisan_id: artisanId,
      montant_ttc: parseFloat(nouvelleFacture.montant_ttc),
      date_paiement: nouvelleFacture.date_paiement || null,
      date_echeance: nouvelleFacture.date_echeance || null,
      statut: nouvelleFacture.statut,
      libelle: libelleFinal
    }).select().single()
    // Échec de l'insert : on garde la saisie (pas de reset) pour réessayer.
    if (error) { setErreur(erreurAffichable(error)); return }

    let uploadFactureOk = true
    if (factureInseree) {
      // E4 — upload PDF si fourni à la création
      if (nouvelleFacture.fichier) {
        const ext = nouvelleFacture.fichier.name.split('.').pop()
        const chemin = `chantiers/${id}/factures/${factureInseree.id}-${Date.now()}.${ext}`
        const { error: uploadErr } = await supabase.storage.from('documents').upload(chemin, nouvelleFacture.fichier)
        if (uploadErr) uploadFactureOk = false
        else { await supabase.from('factures_artisans').update({ pdf_path: chemin }).eq('id', factureInseree.id); pousserFactureDrive(factureInseree.id) }
      }
      // E5 — synchro suivi_financier si payé à la création
      if (nouvelleFacture.statut === 'paye') {
        const libelleNorm = (nouvelleFacture.libelle === 'Autre' ? nouvelleFacture.libelle_autre : nouvelleFacture.libelle || '').toLowerCase()
        const typeEch = libelleNorm.includes('acompte') ? 'acompte_artisan' : 'facture_finale'
        // acompte_artisan ET facture_finale = clé par devis (un artisan peut avoir plusieurs lots).
        const devisIdSuivi = devisId
        await majSuiviAvecArtisan(typeEch, artisanId, 'statut_client', 'regle', devisIdSuivi)
        if (nouvelleFacture.date_paiement) {
          await majSuiviAvecArtisan(typeEch, artisanId, 'date_paiement', nouvelleFacture.date_paiement, devisIdSuivi)
        }
      }
    }

    await chargerFactures()
    setAjouterFacture(null)
    setNouvelleFacture({
      montant_ttc: '',
      date_paiement: '',
      statut: 'en_attente',
      fichier: null,
      libelle: 'Facture acompte',
      libelle_autre: ''
    })
    if (uploadFactureOk) setSucces('Facture ajoutée ✓')
    else setErreur('Facture ajoutée, mais échec de l\'upload du PDF — réessayez via la facture.')
  }

  const supprimerFactureArtisan = async (factureId, pdfPath) => {
    if (!confirm('Supprimer cette facture ?')) return
    // Miroir OneDrive : retirer la copie AVANT le cascade FK (sinon on perd l'item_id).
    await retirerFactureDrive(factureId)
    // Storage best-effort : un fichier qui résiste ne doit pas bloquer la suppression
    // de la ligne (l'orphelin éventuel est sans gravité), mais on le signale.
    if (pdfPath) {
      const { error: rmErr } = await supabase.storage.from('documents').remove([pdfPath])
      if (rmErr) console.error('Suppression PDF facture (non bloquant) :', rmErr.message)
    }
    const { error } = await supabase.from('factures_artisans').delete().eq('id', factureId)
    if (error) { setErreur(erreurAffichable(error)); return }
    await chargerFactures()
  }

  const toggleStatutFacture = async (factureId, statut) => {
    const newStatut = statut === 'paye' ? 'en_attente' : 'paye'
    const facture = factures.find(f => f.id === factureId)
    const datePaye = facture?.date_paiement || (newStatut === 'paye' ? aujourdhuiParis() : null)
    const { error } = await supabase.from('factures_artisans').update({
      statut: newStatut,
      date_paiement: newStatut === 'paye' ? datePaye : null,
    }).eq('id', factureId)
    if (error) { setErreur(erreurAffichable(error)); return }
    setFactures(prev => prev.map(f => f.id === factureId ? { ...f, statut: newStatut, date_paiement: newStatut === 'paye' ? datePaye : null } : f))
    // E5 — synchro suivi_financier (acompte_artisan si libellé 'acompte', sinon facture_finale)
    if (facture?.artisan_id) {
      const libelle = (facture.libelle || '').toLowerCase()
      const typeEch = libelle.includes('acompte') ? 'acompte_artisan' : 'facture_finale'
      const statutSuivi = newStatut === 'paye' ? 'regle' : 'en_attente'
      // acompte_artisan ET facture_finale = clé par devis (facture.devis_id).
      const devisIdSuivi = facture.devis_id || null
      await majSuiviAvecArtisan(typeEch, facture.artisan_id, 'statut_client', statutSuivi, devisIdSuivi)
      if (newStatut === 'paye' && datePaye) {
        await majSuiviAvecArtisan(typeEch, facture.artisan_id, 'date_paiement', datePaye, devisIdSuivi)
      }
    }
  }

  // Renseigne / modifie la date de paiement d'une facture APRÈS sa création
  // (le champ date de la ligne facture). Si la facture est payée et rattachée à un
  // artisan, la date est répercutée dans le suivi financier (parité toggleStatutFacture).
  const majDateFacture = async (factureId, date) => {
    const d = date || null
    const facture = factures.find(f => f.id === factureId)
    const { error } = await supabase.from('factures_artisans').update({ date_paiement: d }).eq('id', factureId)
    if (error) { setErreur(erreurAffichable(error)); return }
    setFactures(prev => prev.map(f => f.id === factureId ? { ...f, date_paiement: d } : f))
    if (facture?.statut === 'paye' && facture?.artisan_id && d) {
      const libelle = (facture.libelle || '').toLowerCase()
      const typeEch = libelle.includes('acompte') ? 'acompte_artisan' : 'facture_finale'
      const devisIdSuivi = facture.devis_id || null
      await majSuiviAvecArtisan(typeEch, facture.artisan_id, 'date_paiement', d, devisIdSuivi)
    }
  }

  const uploadFacturePdf = async (factureId, fichier) => {
    if (!fichier) return
    setUploadingFacturePdf(factureId)
    const ext = fichier.name.split('.').pop()
    // Horodaté (R10) : le remplacement d'une facture doit invalider le cache.
    const chemin = `chantiers/${id}/factures/${factureId}-${Date.now()}.${ext}`
    const { error } = await supabase.storage.from('documents').upload(chemin, fichier, { upsert: true })
    if (!error) {
      const { error: updErr } = await supabase.from('factures_artisans').update({ pdf_path: chemin }).eq('id', factureId)
      if (updErr) { setErreur(erreurAffichable(updErr)); setUploadingFacturePdf(null); return }
      pousserFactureDrive(factureId)   // miroir OneDrive
      await chargerFactures()
      setSucces('PDF facture uploadé ✓')
    } else { setErreur(erreurAffichable(error, 'Erreur upload')) }
    setUploadingFacturePdf(null)
  }

  // Mini-enregistrement des « Informations clés » : uniquement les champs de la carte
  // (dates chantier/limite devis + frais de consultation). Écrit ces colonnes seulement.
  const handleSaveInfos = async () => {
    setSaving(true); setErreur(''); setSucces('')
    const { error } = await supabase.from('dossiers').update({
      date_limite_devis: dossier.date_limite_devis || null,
      date_demarrage_chantier_manuel: dossier.date_demarrage_chantier_manuel || null,
      date_fin_chantier: dossier.date_fin_chantier || null,
      frais_statut: dossier.frais_statut,
      frais_consultation: dossier.frais_consultation === '' ? null : dossier.frais_consultation,
    }).eq('id', id)
    if (error) { setErreur(erreurAffichable(error)); setSaving(false); return }
    // Frais « facturés et réglés » → créer/màj la ligne de suivi (parité avec la
    // sauvegarde principale : le suivi financier compte l'encaissement avec une date).
    if (dossier.frais_statut === 'regle') {
      const { data: existingSuivi } = await supabase.from('suivi_financier')
        .select('id, date_paiement').eq('dossier_id', id).eq('type_echeance', 'frais_consultation').is('artisan_id', null).maybeSingle()
      const today = aujourdhuiParis()
      const { error: errSuivi } = existingSuivi
        ? await supabase.from('suivi_financier').update({ statut_client: 'regle', date_paiement: existingSuivi.date_paiement || today }).eq('id', existingSuivi.id)
        : await supabase.from('suivi_financier').insert({ dossier_id: id, type_echeance: 'frais_consultation', artisan_id: null, statut_client: 'regle', date_paiement: today })
      // Sans cette ligne, les frais n'entrent pas dans le CA réel : on le dit.
      if (errSuivi) { setErreur('Informations enregistrées, mais le règlement des frais n\'a pas été inscrit au suivi financier : ' + erreurAffichable(errSuivi)); setSaving(false); return }
    }
    setSucces('Informations enregistrées ✓'); setModalInfos(false); setSaving(false)
  }

  const handleSave = async () => {
    setSaving(true)
    setErreur('')
    setSucces('')

    const newPartAgente = referentEstAdmin ? 0 : (dossier.part_agente ?? 0.5)

    const { error } = await supabase.from('dossiers').update({
      typologie: dossier.typologie, statut: dossier.statut,
      frais_consultation: dossier.frais_consultation, frais_statut: dossier.frais_statut,
      date_limite_devis: dossier.date_limite_devis, contrat_signe: dossier.contrat_signe,
      date_signature_contrat: dossier.date_signature_contrat, date_demarrage_chantier_manuel: dossier.date_demarrage_chantier_manuel || null,
      date_fin_chantier: dossier.date_fin_chantier, taux_courtage: dossier.taux_courtage, honoraires_amo_taux: dossier.honoraires_amo_taux,
      adresse_chantier: dossier.adresse_chantier || null,
      description: dossier.description || null,
      part_agente: newPartAgente,
      frais_part_agente: dossier.frais_part_agente ?? null,
    }).eq('id', id)

    if (error) {
      setErreur(erreurAffichable(error))
    } else {
      // Si frais réglés, créer/màj la ligne suivi_financier
      if (dossier.frais_statut === 'regle') {
        const { data: existingSuivi, error: fraisSelErr } = await supabase
          .from('suivi_financier')
          .select('id, date_paiement')
          .eq('dossier_id', id)
          .eq('type_echeance', 'frais_consultation')
          .is('artisan_id', null)
          .maybeSingle()
        const today = aujourdhuiParis()
        let fraisErr = fraisSelErr
        if (!fraisErr) {
          if (existingSuivi) {
            // On réaffirme le statut mais on PRÉSERVE la date métier existante :
            // le tampon `today` ne s'applique qu'à la transition vers réglé (date NULL).
            // Sinon chaque « Enregistrer » réécraserait la date → frais reclassé au mauvais mois.
            ({ error: fraisErr } = await supabase.from('suivi_financier')
              .update({ statut_client: 'regle', date_paiement: existingSuivi.date_paiement || today })
              .eq('id', existingSuivi.id))
          } else {
            ({ error: fraisErr } = await supabase.from('suivi_financier').insert({
              dossier_id: id,
              type_echeance: 'frais_consultation',
              artisan_id: null,
              statut_client: 'regle',
              date_paiement: today,
            }))
          }
        }
        if (fraisErr) {
          // Le dossier EST enregistré ; on reste en édition pour signaler le reliquat.
          setErreur(erreurAffichable(fraisErr, 'Dossier enregistré, mais échec de la ligne de frais'))
          setSaving(false)
          return
        }
      }

      setSucces('Modifications enregistrées ✓')
      setModalModif(false)
    }
    setSaving(false)
  }

  // Handler unique du DevisModal (create + edit, inclut acompte custom)
  // ── Versionnage des devis (Phase 2) ────────────────────────────────────────
  // devis_artisans reste la ligne COURANTE (finance.js inchangé). À chaque édition
  // de contenu, on fige un snapshot dans devis_versions. Garde anti-doublon : rien
  // n'est créé si l'état courant est identique à la dernière version courante.
  const CHAMPS_VERSION = [
    'numero_devis','montant_ht','montant_ttc','ttc_manuel','commission_pourcentage',
    'acompte_pourcentage','acompte_montant_fixe','statut','notes',
    'date_reception','date_limite','devis_pdf_path',
  ]
  const archiverVersionDevis = async (devisId) => {
    const { data: da } = await supabase.from('devis_artisans').select('*').eq('id', devisId).single()
    if (!da) return
    const { data: versions } = await supabase
      .from('devis_versions').select('*')
      .eq('devis_artisan_id', devisId)
      .order('version_num', { ascending: false })
    const courante = versions?.find(v => v.est_courante) || versions?.[0]
    // No-op : contenu identique à la version courante → pas de doublon.
    if (courante && CHAMPS_VERSION.every(c => (da[c] ?? null) === (courante[c] ?? null))) return
    const montantChange = !courante || (da.montant_ttc ?? null) !== (courante.montant_ttc ?? null)
    const nextNum = versions?.length ? Math.max(...versions.map(v => v.version_num)) + 1 : 1
    // Bascule l'ancienne courante puis insère la nouvelle (index partiel unique respecté).
    if (versions?.some(v => v.est_courante)) {
      await ecrireOuSignaler(supabase.from('devis_versions').update({ est_courante: false })
        .eq('devis_artisan_id', devisId).eq('est_courante', true), setErreur, 'Historique du devis')
    }
    const snap = { devis_artisan_id: devisId, version_num: nextNum, est_courante: true }
    for (const c of CHAMPS_VERSION) snap[c] = da[c] ?? null
    const { error } = await supabase.from('devis_versions').insert(snap)
    if (error) { console.error('archiverVersionDevis :', error.message); return }
    // Changement de MONTANT → nouvelle base figée du comparateur (si déjà utilisé).
    if (montantChange) await majBaseSurChangementMontant()
  }

  // Upload/remplacement du PDF d'un devis → chemin versionné + nouvelle version.
  // Partagé par « + Uploader » (pas de PDF) et « Remplacer » (PDF existant).
  // Miroir OneDrive des devis (sortant, non bloquant). push-devis est MOVE-AWARE : il
  // range le PDF selon le statut (Reçus/Signés/Refusés) et déplace le fichier si le statut
  // a changé. À appeler après tout changement matériel d'un devis.
  const pousserDevisDrive = (devisId) => {
    if (!devisId) return
    apiFetch('/api/drive/push-devis', {
      method: 'POST', body: JSON.stringify({ devis_id: devisId }),
    }).catch(() => {})
  }
  const retirerDevisDrive = (devisId) => {
    if (!devisId) return Promise.resolve()
    return apiFetch('/api/drive/delete', {
      method: 'POST', body: JSON.stringify({ devis_id: devisId }),
    }).catch(() => {})
  }
  // Miroir OneDrive des factures artisan (suivi financier) → Documents artisans/<Artisan>/Factures/.
  // Sortant, non bloquant : si pas de Drive, la route saute proprement.
  const pousserFactureDrive = (factureId) => {
    if (!factureId) return
    apiFetch('/api/drive/push-facture', {
      method: 'POST', body: JSON.stringify({ facture_id: factureId }),
    }).catch(() => {})
  }
  const retirerFactureDrive = (factureId) => {
    if (!factureId) return Promise.resolve()
    return apiFetch('/api/drive/delete', {
      method: 'POST', body: JSON.stringify({ facture_id: factureId }),
    }).catch(() => {})
  }

  // ── Factures d'honoraires (suivi financier) — 1 PDF par ligne ──
  // Table dédiée honoraires_factures, découplée du toggle réglé/en attente (la ligne
  // courtage/acompte AMO est éphémère → un pdf_path porté par elle serait perdu à la
  // décoche). Clé = 'courtage' (ligne courtage/acompte AMO) | id de tranche solde AMO.
  const chargerHonorairesFactures = async () => {
    const { data } = await supabase.from('honoraires_factures').select('*').eq('dossier_id', id)
    setHonorairesFactures(data || [])
  }
  const pousserHonoFactureDrive = (hfId) => {
    if (!hfId) return
    apiFetch('/api/drive/push-honoraire-facture', {
      method: 'POST', body: JSON.stringify({ honoraire_facture_id: hfId }),
    }).catch(() => {})
  }
  const retirerHonoFactureDrive = (hfId) => {
    if (!hfId) return Promise.resolve()
    return apiFetch('/api/drive/delete', {
      method: 'POST', body: JSON.stringify({ honoraire_facture_id: hfId }),
    }).catch(() => {})
  }
  // Upload/remplacement du PDF de facture d'honoraire pour une clé (upsert dossier+clé).
  const uploadHonoFacture = async (cle, fichier) => {
    if (!fichier) return
    setUploadingHonoFacture(cle)
    const ext = fichier.name.split('.').pop()
    // Horodaté (R10).
    const chemin = `chantiers/${id}/honoraires/${cle}-${Date.now()}.${ext}`
    const { error } = await supabase.storage.from('documents').upload(chemin, fichier, { upsert: true })
    if (error) { setErreur(erreurAffichable(error, 'Erreur upload')); setUploadingHonoFacture(null); return }
    const { data: row, error: upErr } = await supabase.from('honoraires_factures')
      .upsert({ dossier_id: id, cle, pdf_path: chemin, nom: fichier.name, updated_at: new Date().toISOString() }, { onConflict: 'dossier_id,cle' })
      .select().single()
    if (upErr) { setErreur(erreurAffichable(upErr)); setUploadingHonoFacture(null); return }
    if (row?.id) pousserHonoFactureDrive(row.id)   // miroir OneDrive
    await chargerHonorairesFactures()
    setUploadingHonoFacture(null)
    setSucces('Facture honoraire ajoutée ✓')
  }
  const supprimerHonoFacture = async (hf) => {
    if (!confirm('Retirer cette facture d\'honoraire ?')) return
    await retirerHonoFactureDrive(hf.id)   // miroir : retirer AVANT le delete (item_id)
    if (hf.pdf_path) {
      const { error: rmErr } = await supabase.storage.from('documents').remove([hf.pdf_path])
      if (rmErr) console.error('Suppression PDF honoraire (non bloquant) :', rmErr.message)
    }
    const { error } = await supabase.from('honoraires_factures').delete().eq('id', hf.id)
    if (error) { setErreur(erreurAffichable(error)); return }
    await chargerHonorairesFactures()
  }
  // Miroir OneDrive : contrat signé (→ Autres/Administratif), PV de réception
  // (→ Documents artisans/<Artisan>), fiche technique (→ Artisans/<Artisan>/Fiches techniques).
  const pousserContratDrive = () => {
    apiFetch('/api/drive/push-contrat', { method: 'POST', body: JSON.stringify({ dossier_id: id }) }).catch(() => {})
  }
  const pousserPVDrive = (devisId) => {
    if (!devisId) return
    apiFetch('/api/drive/push-pv', { method: 'POST', body: JSON.stringify({ devis_id: devisId }) }).catch(() => {})
  }
  const retirerPVDrive = (devisId) => {
    if (!devisId) return Promise.resolve()
    return apiFetch('/api/drive/delete', { method: 'POST', body: JSON.stringify({ pv_devis_id: devisId }) }).catch(() => {})
  }

  const uploadDevisPdf = async (devisId, fichier) => {
    if (!fichier) return
    setUploadingDoc(devisId + '_devis')
    const ext = fichier.name.split('.').pop()
    const chemin = `chantiers/${id}/devis/${devisId}/${Date.now()}.${ext}`   // versionné, jamais écrasé
    const { error } = await supabase.storage.from('documents').upload(chemin, fichier)
    if (!error) {
      const { error: pathErr } = await supabase.from('devis_artisans').update({ devis_pdf_path: chemin }).eq('id', devisId)
      if (pathErr) { setErreur(erreurAffichable(pathErr)); setUploadingDoc(null); return }
      await archiverVersionDevis(devisId)   // nouveau PDF = nouvelle version
      await chargerDevis()
      pousserDevisDrive(devisId)
      setSucces('Devis artisan uploadé ✓')
    } else { setErreur(erreurAffichable(error, 'Erreur upload')) }
    setUploadingDoc(null)
  }

  // Restaurer une ancienne version : recopie son contenu dans la ligne courante et
  // re-pointe est_courante. Exclut le STATUT (on ne régresse pas le cycle de vie /
  // le financier — un devis accepté reste accepté). La version restaurée redevient
  // ce que voient finance.js et le comparateur.
  const restaurerVersion = async (devisId, version) => {
    if (!confirm(`Restaurer la version v${version.version_num} de ce devis ?`)) return
    const payload = {}
    for (const c of CHAMPS_VERSION) if (c !== 'statut') payload[c] = version[c] ?? null
    const { error } = await supabase.from('devis_artisans').update(payload).eq('id', devisId)
    if (error) { setErreur(erreurAffichable(error)); return }
    await ecrireOuSignaler(supabase.from('devis_versions').update({ est_courante: false }).eq('devis_artisan_id', devisId).eq('est_courante', true), setErreur, 'Historique du devis')
    await ecrireOuSignaler(supabase.from('devis_versions').update({ est_courante: true }).eq('id', version.id), setErreur, 'Historique du devis')
    await chargerDevis()
    setSucces(`Version v${version.version_num} restaurée ✓`)
  }

  // Supprimer une version de l'historique (jamais la courante). Le PDF du storage
  // n'est retiré que s'il n'est partagé par aucune autre version ni par le devis
  // courant (une modif de montant sans nouveau PDF réutilise le même fichier).
  // NB : une base du comparateur épinglée sur cette version repasse en montant live
  // (FK ON DELETE SET NULL).
  const supprimerVersion = async (devisId, version) => {
    if (version.est_courante) { setErreur('Impossible de supprimer la version courante.'); return }
    if (!confirm(`Supprimer définitivement la version v${version.version_num} ?`)) return
    if (version.devis_pdf_path) {
      const autres = (versionsDevis[devisId] || []).filter(v => v.id !== version.id)
      const devisCourant = devis.find(d => d.id === devisId)
      const partage = autres.some(v => v.devis_pdf_path === version.devis_pdf_path)
        || devisCourant?.devis_pdf_path === version.devis_pdf_path
      if (!partage) {
        const { error: rmErr } = await supabase.storage.from('documents').remove([version.devis_pdf_path])
        if (rmErr) console.error('Suppression PDF version (non bloquant) :', rmErr.message)
      }
    }
    const { error } = await supabase.from('devis_versions').delete().eq('id', version.id)
    if (error) { setErreur(erreurAffichable(error)); return }
    await chargerDevis()
    setSucces(`Version v${version.version_num} supprimée ✓`)
  }

  // Renvoie true si le devis a été enregistré (modale à fermer), false sur erreur
  // (modale gardée ouverte + réactive son bouton → anti double-submit côté modale).
  const saveDevisFromModal = async (form) => {
    // Avertissement doux (non bloquant) : acompte 0 + commission > 0 sur un
    // artisan non partenaire → la commission ne pourra pas être prélevée.
    const commissionPct = form.sans_commission ? 0 : (parseFloat(form.commission_pourcentage) || 0)
    const artisanSel    = artisans.find(a => a.id === form.artisan_id)
    if (form.acompte_pourcentage === 0 && commissionPct > 0 && artisanSel?.partenaire !== true) {
      if (!window.confirm('Attention, acompte 0 : la commission ne sera pas prélevée. Confirmer ?')) return false
    }
    const payload = buildDevisPayload(form)
    if (devisModal.devis) {
      // Edit — sur erreur, la modale reste ouverte avec la saisie (return avant fermeture).
      const { error } = await supabase.from('devis_artisans').update(payload).eq('id', devisModal.devis.id)
      if (error) { setErreur(erreurAffichable(error)); return false }
      await archiverVersionDevis(devisModal.devis.id)   // snapshot version (no-op si inchangé)
      await chargerDevis()
      setSucces('Devis modifié ✓')
    } else {
      // Create
      if (!form.artisan_id) return false
      const today = aujourdhuiParis()
      // Le PDF fourni est-il le devis SIGNÉ ? (choix dans la modale.) Si oui → rangé dans
      // « Devis signé » (devis_signe_path) et le devis passe en signé/accepté.
      const estSigne = !!form.fichier && form.pdf_type === 'signe'
      // DATE DE SIGNATURE — on la DEMANDE, on ne la suppose pas (corrigé le 02/09).
      // Avant : `date_signature = aujourd'hui`, sans rien demander. Juste quand la saisie a
      // lieu le jour même, FAUX dès qu'on rattrape un devis ancien — et invisible. Constaté
      // en base : 2 devis reçus en avril datés du 28 août, sur un chantier clos depuis juillet,
      // qui avaient créé deux échéances d'acompte au mauvais mois.
      // Le pré-remplissage est la date de RÉCEPTION (le devis est signé après avoir été reçu),
      // et non aujourd'hui. Annuler ne bloque jamais la création : on retombe sur la réception,
      // puis sur aujourd'hui en dernier recours.
      let dateSignatureDevis = null
      if (estSigne) {
        const defaut = form.date_reception || today
        const [aD, mD, jD] = String(defaut).slice(0, 10).split('-')
        const saisie = prompt('Date de signature du devis (JJ/MM/AAAA) :', `${jD}/${mD}/${aD}`)
        dateSignatureDevis = parseDateFR(saisie) || form.date_reception || today
      }
      const prochainOrdre = devis.length > 0 ? Math.max(...devis.map(d => d.ordre ?? 0)) + 1 : 1
      const { data: devisInsere, error } = await supabase.from('devis_artisans').insert({
        ...payload,
        dossier_id: id,
        artisan_id: form.artisan_id,
        statut: estSigne ? 'accepte' : ((form.date_reception || form.fichier) ? 'recu' : 'en_attente'),
        date_signature: dateSignatureDevis,
        ordre: prochainOrdre,
      }).select()
      if (error) { setErreur(erreurAffichable(error)); return false }
      let uploadDevisOk = true
      if (form.fichier && devisInsere?.[0]) {
        const ext = form.fichier.name.split('.').pop()
        // Devis signé → « devis_signes/<id> » + colonne devis_signe_path ; sinon chemin
        // versionné du devis + devis_pdf_path.
        const cheminDevis = estSigne
          ? `chantiers/${id}/devis_signes/${devisInsere[0].id}-${Date.now()}.${ext}`
          : `chantiers/${id}/devis/${devisInsere[0].id}/${Date.now()}.${ext}`
        const { error: uploadError } = await supabase.storage.from('documents').upload(cheminDevis, form.fichier, estSigne ? { upsert: true } : undefined)
        if (uploadError) uploadDevisOk = false
        else {
          const champ = estSigne ? 'devis_signe_path' : 'devis_pdf_path'
          const { error: pathErr } = await supabase.from('devis_artisans').update({ [champ]: cheminDevis }).eq('id', devisInsere[0].id)
          if (pathErr) uploadDevisOk = false
        }
      }
      if (!dossier.contrat_signe) {
        const { error: contratErr } = await supabase.from('dossiers').update({ contrat_signe: true, date_signature_contrat: today }).eq('id', id)
        if (!contratErr) setDossier(d => ({ ...d, contrat_signe: true, date_signature_contrat: today }))
      }
      await archiverVersionDevis(devisInsere[0].id)   // crée la v1 (capture l'état final + PDF)
      await chargerDevis()
      // Devis signé sur un courtage → recompute des travaux supplémentaires (parité avec
      // la signature via changerStatutDevis / uploadDevisSigne). No-op hors courtage.
      if (estSigne) await declencherCourtageTS()
      if (form.fichier && uploadDevisOk) pousserDevisDrive(devisInsere[0].id)  // devis créé avec PDF → OneDrive (rangé Signés/Reçus selon statut)
      if (uploadDevisOk) setSucces(estSigne ? 'Devis signé ajouté ✓' : 'Devis ajouté ✓')
      else setErreur('Devis ajouté, mais échec de l\'upload du PDF — réessayez via la fiche devis.')
    }
    setDevisModal({ open: false, devis: null })
    return true
  }

  // Pré-remplissage IA : lit le PDF sélectionné (pas encore en storage), l'envoie à Claude
  // via /api/devis/extract, renvoie l'extraction normalisée (ou null si échec). La modale
  // relit toujours — on ne fait qu'aider la saisie.
  const extraireDevisPdf = async (file) => {
    if (!file) return null
    try {
      const b64 = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).replace(/^data:.*;base64,/, ''))
        reader.onerror = () => reject(new Error('Lecture du PDF impossible'))
        reader.readAsDataURL(file)
      })
      const res = await apiFetch('/api/devis/extract', {
        method: 'POST', body: JSON.stringify({ pdf_base64: b64, filename: file.name }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setErreur(data.error || 'Extraction IA impossible'); return null }
      if (data.avertissement) setSucces('')  // laisse la modale afficher l'avertissement
      return data
    } catch (e) {
      setErreur(erreurAffichable(e))
      return null
    }
  }

  const parseDateFR = (str) => {
    if (!str) return null
    const parts = str.split('/')
    if (parts.length !== 3) return null
    const [j, m, a] = parts
    if (!j || !m || !a || a.length !== 4) return null
    return `${a}-${m.padStart(2,'0')}-${j.padStart(2,'0')}`
  }

  // TS-2 (courtage-only) : après signature d'un devis APRÈS le pivot, (re)calculer
  // le montant de la ligne courtage TS NON-PAYÉE via RECOMPUTE (idempotent : total TS
  // dû − TS déjà réglés). Recharge devis + suivi frais pour éviter tout état périmé.
  // Ne fait rien hors courtage / sans pivot. montant <= 0 → la RPC supprime la ligne vide.
  const declencherCourtageTS = async () => {
    if (dossier?.typologie !== 'courtage') return
    const [{ data: devisFrais }, { data: suiviFrais }] = await Promise.all([
      supabase.from('devis_artisans').select('*').eq('dossier_id', id),
      supabase.from('suivi_financier').select('*').eq('dossier_id', id),
    ])
    const dossierCalc = { ...dossier, devis_artisans: devisFrais || [], suivi_financier: suiviFrais || [] }
    if (!getPivotCourtage(dossierCalc)) return
    const { montantTSttc } = calculateCourtageTS(dossierCalc)
    const dejaRegle = (suiviFrais || [])
      .filter(s => s.type_echeance === 'honoraires_courtage_ts' && s.statut_client === 'regle')
      .reduce((sum, s) => sum + Number(s.montant_ttc || 0), 0)
    const montantLigneNonPayee = Math.round((montantTSttc - dejaRegle + Number.EPSILON) * 100) / 100
    const { error } = await supabase.rpc('suivi_courtage_ts_upsert', {
      p_dossier_id: id,
      p_montant: montantLigneNonPayee,
    })
    if (error) { setErreur(erreurAffichable(error, 'Erreur TS courtage')); return }
    const { data } = await supabase.from('suivi_financier').select('*').eq('dossier_id', id)
    setSuiviFinancier(data || [])
  }

  const changerStatutDevis = async (devisId, statut) => {
    const statutPrecedent = devis.find(d => d.id === devisId)?.statut
    let error
    if (statut === 'accepte') {
      const aujourd_hui = aujourdhuiParis()
      const [annee, mois, jour] = aujourd_hui.split('-')
      const dateSignature = prompt('Date de signature du devis (JJ/MM/AAAA) :', `${jour}/${mois}/${annee}`)
      const dateParsee = parseDateFR(dateSignature)
      if (dateSignature && dateParsee) {
        ({ error } = await supabase.from('devis_artisans').update({ statut, date_signature: dateParsee }).eq('id', devisId))
      } else {
        ({ error } = await supabase.from('devis_artisans').update({ statut: 'recu' }).eq('id', devisId))
      }
    } else {
      ({ error } = await supabase.from('devis_artisans').update({ statut }).eq('id', devisId))
    }
    if (error) { setErreur(erreurAffichable(error)); await chargerDevis(); return }
    // Plus d'auto-push dossiers.statut='devis_a_modifier' : calcStatut le dérive
    // désormais des devis (cascade v2). La colonne ne porte que les overrides
    // manuels (NULL/annule/termine). Persister le calculé la re-périmerait.
    await chargerDevis()
    pousserDevisDrive(devisId)  // statut changé → le PDF se déplace (Reçus/Signés/Refusés)
    // TS-2 : une signature (statut 'accepte' + date_signature) peut créer un TS courtage.
    if (statut === 'accepte') await declencherCourtageTS()
    // Un refus (ou son retrait) change le périmètre des devis retenus → nouvelle base
    // courante figée, qui exclut le devis refusé du total (comme un ajout/une modif).
    if (statut === 'refuse' || statutPrecedent === 'refuse') await majBaseSurChangementMontant()
  }

  const supprimerDevis = async (devisId) => {
    if (!confirm('Supprimer ce devis ?')) return
    // Miroir OneDrive : retirer la copie AVANT le cascade FK (sinon on perd l'item_id).
    await retirerDevisDrive(devisId)
    const { error } = await supabase.from('devis_artisans').delete().eq('id', devisId)
    if (error) {
      pousserDevisDrive(devisId)  // suppression refusée (contrainte finance) → on restaure la copie Drive
      // Garde-fou volontaire : un devis avec des mouvements financiers rattachés
      // (acompte artisan, commission, honoraires…) ne peut pas être supprimé — la FK
      // suivi_financier.devis_id le bloque (code Postgres 23503). On affiche un message
      // clair au lieu de l'erreur SQL brute.
      const contrainteFinance = error.code === '23503' || /foreign key|suivi_financier/i.test(error.message || '')
      setErreur(contrainteFinance
        ? "Impossible de supprimer ce devis : des mouvements financiers y sont rattachés (acompte, commission, honoraires…). Traite-les d'abord dans le suivi financier."
        : 'Erreur : ' + error.message)
      return
    }
    await chargerDevis()
    // Suppression d'un devis → le périmètre change : nouvelle base courante figée
    // (sinon la base garderait une ligne fantôme pour un devis qui n'existe plus).
    await majBaseSurChangementMontant()
  }

  // ── UPLOAD DEVIS SIGNÉ ──
  const uploadDevisSigne = async (devisId, fichier) => {
    if (!fichier) return
    setUploadingDoc(devisId)
    const ext = fichier.name.split('.').pop()
    // Horodaté (R10) : un devis signé re-déposé (scan corrigé) doit invalider le cache.
    const chemin = `chantiers/${id}/devis_signes/${devisId}-${Date.now()}.${ext}`
    const { error } = await supabase.storage.from('documents').upload(chemin, fichier, { upsert: true })
    if (!error) {
      const { error: pathErr } = await supabase.from('devis_artisans').update({ devis_signe_path: chemin }).eq('id', devisId)
      if (pathErr) { setErreur(erreurAffichable(pathErr)); setUploadingDoc(null); return }
      let statutOk = true
      const devisActuel = devis.find(d => d.id === devisId)
      if (devisActuel && devisActuel.statut !== 'accepte') {
        const aujourd_hui = aujourdhuiParis()
        const [annee, mois, jour] = aujourd_hui.split('-')
        const dateSignature = prompt('Date de signature du devis (JJ/MM/AAAA) :', `${jour}/${mois}/${annee}`)
        const dateParsee = parseDateFR(dateSignature)
        if (dateSignature && dateParsee) {
          const { error: statutErr } = await supabase.from('devis_artisans').update({
            statut: 'accepte',
            date_signature: dateParsee,
          }).eq('id', devisId)
          if (statutErr) statutOk = false
        }
      }
      await chargerDevis()
      pousserDevisDrive(devisId)  // signé → Devis/Signés
      // TS-2 : l'upload d'un devis signé pose date_signature → peut créer un TS courtage.
      if (statutOk) await declencherCourtageTS()
      if (statutOk) setSucces('Devis signé uploadé ✓')
      else setErreur('Devis signé enregistré, mais le statut n\'a pas pu être mis à jour — réessayez.')
    } else { setErreur(erreurAffichable(error, 'Erreur upload')) }
    setUploadingDoc(null)
  }
  const supprimerDevisSigne = async (devisId, path) => {
    if (!confirm('Supprimer le devis signé ?')) return
    // Storage best-effort : un fichier qui résiste ne bloque pas le retrait de la
    // référence (orphelin sans gravité), mais on le signale.
    const { error: rmErr } = await supabase.storage.from('documents').remove([path])
    if (rmErr) console.error('Suppression PDF devis signé (non bloquant) :', rmErr.message)
    const { error } = await supabase.from('devis_artisans').update({ devis_signe_path: null }).eq('id', devisId)
    if (error) { setErreur(erreurAffichable(error)); return }
    await chargerDevis()
    pousserDevisDrive(devisId)  // signé retiré → re-push (Signés depuis le devis reçu, ou selon statut)
    setSucces('Devis signé supprimé ✓')
  }

  // PV de réception (1 par devis). Calqué sur uploadDevisSigne / supprimerDevisSigne,
  // SANS la logique de changement de statut/date (le PV n'affecte pas le statut du devis).
  const uploadPV = async (devisId, fichier) => {
    if (!fichier) return
    setUploadingDoc(devisId)
    const ext = fichier.name.split('.').pop()
    // Horodaté (R10) : un PV re-déposé doit invalider le cache.
    const chemin = `chantiers/${id}/pv/${devisId}-${Date.now()}.${ext}`
    const { error } = await supabase.storage.from('documents').upload(chemin, fichier, { upsert: true })
    if (!error) {
      const { error: pathErr } = await supabase.from('devis_artisans').update({ pv_path: chemin }).eq('id', devisId)
      if (pathErr) { setErreur(erreurAffichable(pathErr)); setUploadingDoc(null); return }
      pousserPVDrive(devisId)   // miroir OneDrive → Documents artisans/<Artisan>
      await chargerDevis()
      setSucces('PV uploadé ✓')
    } else { setErreur(erreurAffichable(error, 'Erreur upload PV')) }
    setUploadingDoc(null)
  }
  const supprimerPV = async (devisId, path) => {
    if (!confirm('Supprimer le PV de réception ?')) return
    await retirerPVDrive(devisId)   // retire le miroir OneDrive avant de vider pv_path
    const { error: rmErr } = await supabase.storage.from('documents').remove([path])
    if (rmErr) console.error('Suppression PDF PV (non bloquant) :', rmErr.message)
    const { error } = await supabase.from('devis_artisans').update({ pv_path: null }).eq('id', devisId)
    if (error) { setErreur(erreurAffichable(error)); return }
    await chargerDevis()
    setSucces('PV supprimé ✓')
  }

  // ── URL SIGNÉE DOCUMENT ──
  const ouvrirDocument = async (path, nom) => {
    const { data } = await supabase.storage.from('documents').createSignedUrl(path, 3600)
    if (data?.signedUrl) setDocViewer({ url: data.signedUrl, nom: nom || path.split('/').pop() })
    else setErreur('Impossible d\'ouvrir le document')
  }

  // Ouvre la modale manuelle pré-remplie sur un CR existant (édition du brouillon
  // ou d'un CR publié). Fonctionne pour un CR manuel comme pour un CR généré par IA :
  // les deux sont stockés dans comptes_rendus avec contenu_final (markdown).
  const editerCR = (cr) => {
    setCrEditId(cr.id)
    setCrManuelForm({
      type_visite: cr.type_visite || '',
      date_visite: cr.date_visite || '',
      contenu: cr.contenu_final || '',
      intervenants: '',                       // déjà présents dans le contenu (bloc identification), pas de re-saisie
      photos: cr.photos_jointes || [],        // photos déjà jointes au CR → pré-cochées
    })
    setCrManuelModal(true)
  }

  const fermerCRManuel = () => {
    setCrManuelModal(false)
    setCrEditId(null)
    setCrManuelForm({ type_visite: '', date_visite: '', contenu: '', intervenants: '', photos: [] })
  }

  // Bloc « Identification du chantier » (référence, client, adresse, type, date,
  // intervenants) composé depuis les données du dossier. Comme comptes_rendus n'a
  // pas de colonne intervenants, on écrit ces infos dans le contenu (comme le CR IA).
  // Idempotent : on ne l'ajoute pas si le contenu contient déjà une identification.
  const composerContenuCRManuel = () => {
    const contenu = crManuelForm.contenu
    if (/identification du chantier/i.test(contenu)) return contenu
    const LABELS = { r1: 'R1 — Visite technique', r2: 'R2 — Visite artisans', r3: 'R3 — Présentation devis', suivi: 'Suivi de chantier', reception: 'Réception' }
    const nomClient = formatNomClient(client, { civilite: true, withRepresentant: true }) || '—'
    const dateStr = crManuelForm.date_visite ? new Date(crManuelForm.date_visite).toLocaleDateString('fr-FR') : '—'
    const lignes = [
      '## 1. Identification du chantier',
      '',
      `**Référence :** ${dossier.reference || '—'}`,
      `**Client :** ${nomClient}`,
      `**Adresse :** ${client?.adresse || '—'}`,
      `**Type de visite :** ${LABELS[crManuelForm.type_visite] || '—'}`,
      `**Date de visite :** ${dateStr}`,
      `**Intervenants :** ${crManuelForm.intervenants.trim() || '—'}`,
      '',
    ].join('\n')
    return lignes + '\n' + contenu
  }

  const sauvegarderCRManuel = async (publier = false) => {
    if (!crManuelForm.contenu.trim()) return
    setCrManuelSaving(true)
    const contenuFinal = composerContenuCRManuel()
    const photos = crManuelForm.photos || []
    // Édition : on met à jour le CR existant. Création : on insère.
    const { data: crSauve, error: saveErr } = crEditId
      ? await supabase.from('comptes_rendus').update({
          type_visite: crManuelForm.type_visite || null,
          date_visite: crManuelForm.date_visite || null,
          contenu_final: contenuFinal,
          photos_jointes: photos,
          photos_paths: photos,
          valide: publier,
        }).eq('id', crEditId)
      : await supabase.from('comptes_rendus').insert({
          dossier_id: id,
          auteur_id: profile?.id ?? null,
          type_visite: crManuelForm.type_visite || null,
          date_visite: crManuelForm.date_visite || null,
          contenu_final: contenuFinal,
          photos_jointes: photos,
          photos_paths: photos,
          valide: publier,
        }).select('id').single()
    // Échec : on garde la saisie (modale ouverte) pour réessayer.
    if (saveErr) { setErreur(erreurAffichable(saveErr)); setCrManuelSaving(false); return }
    // Création uniquement : rattache (ou crée) le RDV de visite + push calendrier.
    if (!crEditId && crSauve?.id) lierOuCreerRdvVisite({ supabase, apiFetch, crId: crSauve.id, dossierId: id, agenceId: dossier?.agence_id, typeVisite: crManuelForm.type_visite || null, dateVisite: crManuelForm.date_visite || null }).catch(() => {})

    const { data } = await supabase.from('comptes_rendus').select('*').eq('dossier_id', id).order('created_at', { ascending: false })
    setComptesRendus(data || [])
    setCrManuelModal(false)
    setCrEditId(null)
    setCrManuelForm({ type_visite: '', date_visite: '', contenu: '', intervenants: '', photos: [] })
    setCrManuelSaving(false)
    setSucces(publier ? 'CR publié au client ✓' : 'CR sauvegardé ✓')
  }
  // ── GÉNÉRER CR AVEC IA ──

  const supprimerCR = async (crId) => {
    if (!confirm('Supprimer ce rapport de visite ?')) return
    // Miroir OneDrive (maître→miroir) — AVANT le cascade FK. Non bloquant.
    try {
      await apiFetch('/api/drive/delete', {
        method: 'POST', body: JSON.stringify({ cr_id: crId }),
      })
    } catch { /* non bloquant */ }
    const { error } = await supabase.from('comptes_rendus').delete().eq('id', crId)
    if (error) { setErreur(erreurAffichable(error)); return }
    setComptesRendus(prev => prev.filter(c => c.id !== crId))
  }

  const toggleValide = async (crId, valide) => {
    const { error } = await supabase.from('comptes_rendus').update({ valide }).eq('id', crId)
    if (error) { setErreur(erreurAffichable(error)); return }
    setComptesRendus(prev => prev.map(c => c.id === crId ? { ...c, valide } : c))
    // Miroir OneDrive (non bloquant) : CR validé/publié → PDF dans « Comptes rendus/ » ;
    // dé-validé → retiré du Drive.
    apiFetch(valide ? '/api/drive/push-cr' : '/api/drive/delete', {
      method: 'POST', body: JSON.stringify({ cr_id: crId }),
    }).catch(() => {})
  }

    // `forcer` = soupape manuelle : refabriquer un document même s'il est en cache.
    // Elle ne devrait presque jamais servir depuis que l'empreinte couvre la date
    // d'édition, les comptes rendus et les chemins horodatés — mais un document suspect
    // doit toujours pouvoir être relancé sans passer par la base. (R14)
    // Déclenchée par Maj+clic sur le bouton PDF.
    const generatePDF = async (type, crId = null, forcer = false) => {
    const key = crId ? `cr-${crId}` : type
    setGeneratingPDF(key)
    // Ouvre l'onglet TOUT DE SUITE (dans le geste de clic) → le PDF s'affichera dedans sans être
    // bloqué comme une popup ouverte après un await. Le PDF s'ouvre en lecture, pas en téléchargement.
    const win = window.open('', '_blank')
    // Message d'attente pour ne pas laisser « about:blank » (le PDF peut mettre quelques secondes).
    if (win) try { win.document.write('<!doctype html><meta charset="utf-8"><title>Génération du PDF…</title><body style="margin:0;font:16px system-ui;display:flex;height:100vh;align-items:center;justify-content:center;color:#334155">Génération du PDF en cours, patiente…</body>') } catch { /* onglet indispo */ }
    try {
      const res = await apiFetch('/api/pdf', {
        method: 'POST',
        body: JSON.stringify({ dossierId: id, type, crId, regenerer: forcer }),
      })
      if (!res.ok) {
        const err = await res.json()
        setErreur('Erreur PDF : ' + err.error)
        win?.close()
        return
      }
      // Pièces que le serveur n'a pas pu intégrer au document (R16) ou calcul en échec
      // (R18). Le PDF est produit quand même — c'est mieux que rien — mais il ne doit
      // JAMAIS partir au client sans que quelqu'un l'ait su.
      const brut = res.headers.get('X-Document-Anomalies')
      if (brut) {
        try {
          const manquantes = JSON.parse(decodeURIComponent(brut))
          if (manquantes.length > 0) {
            setErreur(`⚠️ Document incomplet — ${manquantes.length} pièce(s) n'ont pas pu être intégrée(s) : ${manquantes.join(', ')}. Vérifie ces documents avant de l'envoyer au client.`)
          }
        } catch { setErreur('⚠️ Document incomplet : des pièces n\'ont pas pu être intégrées.') }
      }

      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      if (win) win.location.href = url
      else window.open(url, '_blank')  // repli si l'onglet initial a été bloqué
    } catch (err) {
      setErreur(erreurAffichable(err, 'Erreur lors de la génération'))
      win?.close()
    } finally {
      setGeneratingPDF(null)
    }
  }

  // ── MESSAGES AGENTE → CLIENT (schéma : messages avec auteur_role + lu_agence) ──
  const [onglet, setOnglet] = useState('apercu')
  // ESTIMO : si l'onglet actif n'est pas dans la vue épurée (ex. arrivée sur un estimo, ou
  // clic « Voir tout » vers un onglet masqué), on retombe sur Aperçu — pas de corps orphelin.
  useEffect(() => {
    if (dossier?.typologie === 'estimo' && !ONGLETS_ESTIMO.has(onglet)) setOnglet('apercu')
  }, [dossier?.typologie, onglet])
  const [recapMode, setRecapMode] = useState('previsionnel') // Récapitulatif : bascule visuelle prévisionnel/signé
  const [reponseMsg, setReponseMsg] = useState('')
  const [sendingMsg, setSendingMsg] = useState(false)
  const [editingMsgId, setEditingMsgId] = useState(null)
  const [editMsgText, setEditMsgText] = useState('')
  const [editMsgError, setEditMsgError] = useState('')
  const [inviting, setInviting] = useState(false)
  const [inviteMsg, setInviteMsg] = useState(null) // { type:'ok'|'err', text }
  const messagesEndRef = useRef(null)

  // Realtime : écoute les nouveaux messages sur ce dossier
  useEffect(() => {
    if (!id) return
    const channel = supabase
      .channel(`messages:${id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `dossier_id=eq.${id}` },
        async () => {
          const { data } = await supabase.from('messages')
            .select('*, auteur:profiles(prenom, nom, role)')
            .eq('dossier_id', id).order('created_at')
          setMessages(data || [])
          setNbMsgNonLus((data || []).filter(m => m.auteur_role === 'client' && !m.lu_agence).length)
        })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [id])

  // Auto-scroll quand un nouveau message arrive et qu'on est sur l'onglet messages
  useEffect(() => {
    if (onglet === 'messages') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [messages, onglet])

  // Marquer comme lus à l'ouverture de l'onglet messages
  useEffect(() => {
    if (onglet !== 'messages' || !id) return
    if (!messages.some(m => m.auteur_role === 'client' && !m.lu_agence)) return
    ;(async () => {
      await supabase.from('messages')
        .update({ lu_agence: true })
        .eq('dossier_id', id).eq('auteur_role', 'client').eq('lu_agence', false)
      setMessages(prev => prev.map(m => m.auteur_role === 'client' ? { ...m, lu_agence: true } : m))
      setNbMsgNonLus(0)
    })()
  }, [onglet, id, messages.length])

  // Chargement paresseux du comparateur à l'ouverture de l'onglet
  useEffect(() => {
    if (onglet === 'comparateur') {
      // Les versions ne sont pas dans la requête de montage : on les charge ici pour
      // que les bases (figées sur devis_version_id) affichent leur montant, pas 0,00 €.
      chargerVersionsDevis()
      chargerComparateur()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onglet, id])

  const envoyerReponse = async () => {
    if (!reponseMsg.trim()) return
    setSendingMsg(true)
    const contenu = reponseMsg.trim()
    // Optimistic UI
    const tempId = `tmp-${Date.now()}`
    const optimistic = {
      id: tempId, dossier_id: id, auteur_id: profile?.id,
      auteur_role: profile?.role === 'admin' ? 'admin' : 'agente',
      contenu, lu: false, lu_agence: true,
      created_at: new Date().toISOString(),
      auteur: { prenom: profile?.prenom, nom: profile?.nom, role: profile?.role },
    }
    setMessages(prev => [...prev, optimistic])
    setReponseMsg('')

    const { data: inserted, error } = await supabase.from('messages').insert({
      dossier_id: id,
      auteur_id: profile?.id,
      auteur_role: profile?.role === 'admin' ? 'admin' : 'agente',
      contenu,
      lu: false,
      lu_agence: true,
    }).select('*, auteur:profiles(prenom, nom, role)').single()

    if (error) {
      setMessages(prev => prev.filter(m => m.id !== tempId))
      setErreur(erreurAffichable(error, 'Erreur envoi message'))
    } else if (inserted) {
      setMessages(prev => prev.map(m => m.id === tempId ? inserted : m))
    }
    // Marquer les messages client comme lus par l'agence (au cas où).
    // Bénin : en cas d'échec, on garde le compteur (pas de message utilisateur).
    const { error: luErr } = await supabase.from('messages').update({ lu_agence: true })
      .eq('dossier_id', id).eq('auteur_role', 'client').eq('lu_agence', false)
    if (luErr) console.error('Marquage messages lus (non bloquant) :', luErr.message)
    else setNbMsgNonLus(0)
    setSendingMsg(false)
  }

  // Édition en place d'un message (l'auteur, < 10 min — le trigger SQL est le
  // vrai gardien ; en cas de rejet, on garde le texte saisi et on l'indique).
  const modifierMessage = async (msg) => {
    const txt = editMsgText.trim()
    if (!txt) return
    setEditMsgError('')
    const { error } = await supabase.from('messages').update({ contenu: txt }).eq('id', msg.id)
    if (error) {
      setEditMsgError('Édition impossible (délai de 10 min dépassé ?).')
      return
    }
    setMessages(prev => prev.map(m =>
      m.id === msg.id ? { ...m, contenu: txt, edited_at: new Date().toISOString() } : m))
    setEditingMsgId(null); setEditMsgText('')
  }

  const annulerEditionMsg = () => { setEditingMsgId(null); setEditMsgText(''); setEditMsgError('') }

  // Invite le client du dossier : le serveur crée le compte + génère le lien (sans
  // envoyer d'email), puis on ouvre un brouillon mailto que le référent envoie de
  // sa boîte. Le scope d'accès est porté par client_id → mes_dossiers_client() (RLS).
  const inviterClient = async () => {
    setInviting(true); setInviteMsg(null)
    try {
      const res = await apiFetch('/api/invite-client', {
        method: 'POST',
        body: JSON.stringify({ dossierId: id }),
      })
      const data = await res.json().catch(() => ({}))
      if (data.status === 'invited' || data.status === 'relinked') {
        setInviteMsg({
          type: 'ok',
          text: data.status === 'relinked'
            ? 'Ce client a déjà un compte. Brouillon de renvoi ouvert — vérifiez et envoyez-le.'
            : 'Brouillon d\'email ouvert — vérifiez et envoyez-le au client.',
        })
        // window.location.href (pas window.open) : éviter le blocage popup après await.
        const mailto = buildInviteMailto({
          email: data.email,
          prenom: data.prenom,
          actionLink: data.actionLink,
          loginUrl: `${window.location.origin}/login-client`,
          isRenvoi: data.status === 'relinked',
        })
        window.location.href = mailto
      } else if (data.error === 'email_manquant') {
        setInviteMsg({ type: 'err', text: 'Ajoutez un email au client avant de l\'inviter.' })
      } else {
        setInviteMsg({ type: 'err', text: data.message || data.error || 'Échec de l\'invitation.' })
      }
    } catch {
      setInviteMsg({ type: 'err', text: 'Erreur réseau, réessayez.' })
    }
    setInviting(false)
  }

  const typologieLabel = (t) => ({ courtage: 'Courtage', amo: 'AMO', estimo: 'Estimo', merad: 'MERAD', audit_energetique: 'Audit énergétique', studio_jardin: 'Studio de jardin' })[t] || t

  const statutDevisConfig = {
    en_attente: { label: 'En attente', tone: 'warn' },
    recu:       { label: 'Reçu',       tone: 'info' },
    accepte:    { label: 'Accepté',    tone: 'ok'   },
    refuse:     { label: 'Refusé',     tone: 'bad'  },
    a_modifier: { label: 'À modifier', tone: 'warn' },
  }
  // Couleurs tone → classes badge (pour les boutons quick statut)
  const TONE_BG = { ok: 'rgba(22,163,74,0.12)', warn: 'rgba(245,158,11,0.13)', bad: 'rgba(220,38,38,0.10)', info: 'rgba(99,102,241,0.12)', mute: 'rgba(148,163,184,0.15)' }
  const TONE_FG = { ok: '#15803d', warn: '#a16207', bad: '#b91c1c', info: '#4338ca', mute: '#475569' }

  const devisSignes = getSignedDevis({ ...dossier, devis_artisans: devis })
  const totalDevisTTCSignes = devisSignes.reduce((s, d) => s + (d.montant_ttc || 0), 0)
  const totalDevisHTSignes  = devisSignes.reduce((s, d) => s + (d.montant_ht  || 0), 0)
    // Devis actifs (prévisionnel) = recu + accepte + a_modifier (en_attente et refuse exclus)
  const devisRecus = getActiveDevis({ ...dossier, devis_artisans: devis })
  const totalDevisTTCRecus = devisRecus.reduce((s, d) => s + (d.montant_ttc || 0), 0)
  const totalDevisHTRecus  = devisRecus.reduce((s, d) => s + (d.montant_ht  || 0), 0)
  const fraisTTC = dossier?.frais_consultation || 0
  // Frais RÉELLEMENT dans le total chantier (= reste à payer) : exclut 'offerts' ET
  // 'rembourse' (remboursé = déjà déduit du courtage par finance.js). Aligne l'écran
  // sur le PDF (RecapHonoraires.js, fraisInTable).
  const fraisDansTotal = fraisTTC > 0 && dossier?.frais_statut !== 'offerts' && dossier?.frais_statut !== 'rembourse'
  const tauxCourtage = (dossier?.taux_courtage ?? COURTAGE_STANDARD)
  const tauxCourtagePct = parseFloat((tauxCourtage * 100).toFixed(1))
  const tauxAmo = ((dossier?.honoraires_amo_taux ?? AMO_STANDARD * 100) / 100)
  const tauxAmoPct = parseFloat((tauxAmo * 100).toFixed(1))
  // Honoraires depuis finance.js (source unique de calcul). Modèle frais = finance :
  // le plein montant TTC est déduit du courtage si frais_statut==='rembourse'.
  const finDossier = calculateDossierFinance({ ...dossier, devis_artisans: devis, suivi_financier: suiviFinancier })
  // Commission prévisionnelle (somme des commissions artisan des devis reçus/signés) —
  // rémunération BATILIS sur un MERAD, affichée dans le bandeau KPI à la place des honoraires.
  const comPrevHT = calculateCommissionsFinance({ ...dossier, devis_artisans: devis }).comHT
  // Finance par devis mémoïsée (évite N recalculs à chaque rendu de l'onglet Suivi
  // financier — code-review #2). Recalcule seulement si les devis/dossier changent.
  const finByDevis = useMemo(
    () => Object.fromEntries((devis || []).map(d => [d.id, calculateDevisFinance(d, dossier)])),
    [devis, dossier]
  )
  // Prestation « dossier urbanisme » (une par dossier, contrainte en base). Mise à jour
  // locale après écriture : row = ligne enregistrée, null = supprimée.
  const prestationUrba = (dossier?.prestations_partenaires || []).find(p => p.type === 'urbanisme') || null
  // Récap (onglet Devis) : prix CLIENT TTC uniquement. Facturé → dans tous les totaux ;
  // offert → seulement au tarif standard (AMO plein tarif), comme les remises.
  const urbaPrixTTC    = Number(prestationUrba?.prix_client_ttc) || 0
  const urbaFactureTTC = prestationUrba?.statut === 'facture' ? urbaPrixTTC : 0
  const urbaOffertTTC  = prestationUrba?.statut === 'offert' ? urbaPrixTTC : 0
  const urbaStdTTC     = urbaFactureTTC + urbaOffertTTC
  const majPrestationUrba = (row) => setDossier(d => {
    const autres = (d.prestations_partenaires || []).filter(p => p.type !== 'urbanisme')
    return { ...d, prestations_partenaires: row ? [...autres, row] : autres }
  })
  // Case « réglé le… » d'une date de règlement (client ou partenaire). Échec → visible.
  const setReglementUrba = async (champ, date) => {
    if (!prestationUrba) return
    const { data, error } = await supabase.from('prestations_partenaires')
      .update({ [champ]: date }).eq('id', prestationUrba.id).select().single()
    if (error) { setErreur(`Dossier urbanisme : ${erreurAffichable(error)}`); return }
    majPrestationUrba(data)
  }

  const honorairesCourtage = finDossier.honoraires.courtage.ttc
  const honorairesAMO      = finDossier.honoraires.courtage.ttc + finDossier.honoraires.soldeAmo.ttc
  const honorairesCourtagePrev = finDossier.honorairesPrevi.courtage.ttc
  const honorairesAMOPrev      = finDossier.honorairesPrevi.courtage.ttc + finDossier.honorairesPrevi.soldeAmo.ttc
  // Total payé par le client (coût global TTC) = travaux signés + honoraires + frais
  // (0 si offerts). Pour un dossier « à rembourser », finance.js a déjà réduit les
  // honoraires du montant des frais → devis + honoraires réduits + frais = total plein
  // (pas de double compte).
  const honorairesTTCClient = dossier?.typologie === 'amo' ? honorairesAMO : dossier?.typologie === 'courtage' ? honorairesCourtage : 0
  const totalPayeClient = Math.round((totalDevisTTCSignes + honorairesTTCClient + (dossier?.frais_statut === 'offerts' ? 0 : fraisTTC)) * 100) / 100
  const suiviCourtage = suiviFinancier.find(s => s.type_echeance === 'honoraires_courtage')
  const suiviSoldeAMO = suiviFinancier.find(s => s.type_echeance === 'solde_amo')
  // TS-2 (courtage-only) : lignes d'encaissement du courtage supplémentaire (L1, L2…),
  // ordonnées par ancienneté. courtageTS ventile le total (base × taux, INCHANGÉ) en
  // initial (hors TS) + TS. Renvoie des zéros hors courtage → aucun impact AMO.
  const suiviCourtageTS = suiviFinancier
    .filter(s => s.type_echeance === 'honoraires_courtage_ts')
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
  const courtageTS = calculateCourtageTS({ ...dossier, devis_artisans: devis })
  // Statut frais = dossiers.frais_statut (source unique) ; date = ligne frais_consultation si réglé.
  const suiviFrais = suiviFinancier.find(s => s.type_echeance === 'frais_consultation')

  // Avancement = 5 jalons métier (Contact→Livraison), source unique partagée
  // avec les pastilles d'étapes ci-dessous. (N'est plus le % d'argent encaissé.)
  const avancement = calculerAvancement(dossier, devis)

  // Compteurs acomptes / factures (basés sur statut_illico='recu')
  const acomptesTotal  = devisSignes.length
  const acomptesRecus  = devisSignes.filter(dv => suiviFinancier.find(x =>
    x.type_echeance === 'acompte_artisan' && x.devis_id === dv.id && x.statut_illico === 'recu')).length
  const facturesTotal  = devisSignes.length
  // Facture finale : PAR DEVIS (26/11/2026) et réglée côté client (statut_client) — l'ancien
  // test sur statut_illico n'était jamais vrai pour cette échéance (compteur bloqué à 0).
  const facturesPayees = devisSignes.filter(dv => suiviFinancier.find(x =>
    x.type_echeance === 'facture_finale' && x.devis_id === dv.id && x.statut_client === 'regle')).length

  // Clé d'unicité : acompte_artisan est désormais PAR DEVIS (devisId fourni) ; les
  // échéances sans devis (apporteur en mode total/honoraires) restent sans devis_id
  // (devisId null → devis_id IS NULL, cas b). Sans ce distinguo, maybeSingle crashe
  // « multiple rows » sur un artisan à plusieurs devis débloqués.
  const majSuiviAvecArtisan = async (type, artisanId, champ, valeur, devisId = null) => {
    let q = supabase.from('suivi_financier').select('id')
      .eq('dossier_id', id).eq('type_echeance', type).eq('artisan_id', artisanId)
    q = devisId ? q.eq('devis_id', devisId) : q.is('devis_id', null)
    const { data: existing, error: selectErr } = await q.maybeSingle()
    if (selectErr) { setErreur(erreurAffichable(selectErr)); return false }
    const { error } = existing
      ? await supabase.from('suivi_financier').update({ [champ]: valeur }).eq('id', existing.id)
      : await supabase.from('suivi_financier').insert({ dossier_id: id, type_echeance: type, artisan_id: artisanId, devis_id: devisId, [champ]: valeur })
    const { data } = await supabase.from('suivi_financier').select('*').eq('dossier_id', id)
    setSuiviFinancier(data || [])
    if (error) { setErreur(erreurAffichable(error)); return false }
    return true
  }

  // Quand acompte_artisan est togglé côté suivi, propager aux factures_artisans acompte de cet artisan
  const setAcompteArtisanPaye = async (artisanId, paye, date, devisId = null) => {
    const datePaye = paye ? (date || aujourdhuiParis()) : null
    const statutSuivi = paye ? 'regle' : 'en_attente'
    if (!(await majSuiviAvecArtisan('acompte_artisan', artisanId, 'statut_client', statutSuivi, devisId))) return
    // Date du règlement client : posée au coche, effacée au décoche (datePaye=null).
    // N'affecte que date_paiement (l'événement déblocage statut_illico/date_deblocage
    // sur la même ligne reste intact).
    if (!(await majSuiviAvecArtisan('acompte_artisan', artisanId, 'date_paiement', datePaye, devisId))) return
    // Synchroniser les factures_artisans dont le libellé contient "acompte". Scopé AU
    // DEVIS si fourni → ne marque pas l'acompte d'un autre lot du même artisan.
    const facturesAcompte = factures.filter(f =>
      f.artisan_id === artisanId &&
      (devisId ? f.devis_id === devisId : true) &&
      (f.libelle || '').toLowerCase().includes('acompte')
    )
    for (const f of facturesAcompte) {
      const { error: errFact } = await supabase.from('factures_artisans').update({
        statut: paye ? 'paye' : 'en_attente',
        date_paiement: paye ? datePaye : null,
      }).eq('id', f.id)
      if (errFact) { setErreur('Acompte enregistré, mais la facture d\'acompte n\'a pas pu être mise à jour : ' + erreurAffichable(errFact)); return }
    }
    if (facturesAcompte.length > 0) {
      setFactures(prev => prev.map(f =>
        facturesAcompte.find(fa => fa.id === f.id)
          ? { ...f, statut: paye ? 'paye' : 'en_attente', date_paiement: paye ? datePaye : null }
          : f
      ))
    }
  }

  // Toggle « illiCO a débloqué l'acompte » (2e événement de la MÊME ligne acompte_artisan,
  // distinct de l'acompte client). Coche → statut_illico='recu' + date_deblocage=today ;
  // décoche → statut_illico='en_attente' + date_deblocage=NULL. Upsert des DEUX champs en
  // un appel (sans passer par majSuiviAvecArtisan générique → factures non affectées).
  // PAS de DELETE : la ligne est partagée avec l'acompte client (statut_client/date_paiement),
  // qui reste intact. date_deblocage est de type `date` → AAAA-MM-JJ.
  const setDeblocagePaye = async (artisanId, recu, devisId = null, date = null) => {
    let q = supabase.from('suivi_financier').select('id')
      .eq('dossier_id', id).eq('type_echeance', 'acompte_artisan').eq('artisan_id', artisanId)
    q = devisId ? q.eq('devis_id', devisId) : q.is('devis_id', null)
    const { data: existing, error: selectErr } = await q.maybeSingle()
    if (selectErr) { setErreur(erreurAffichable(selectErr)); return }
    const dateEffective = date || aujourdhuiParis()
    const payload = recu
      ? { statut_illico: 'recu', date_deblocage: dateEffective }
      : { statut_illico: 'en_attente', date_deblocage: null }
    let error = null
    if (existing) {
      ({ error } = await supabase.from('suivi_financier').update(payload).eq('id', existing.id))
    } else if (recu) {
      ({ error } = await supabase.from('suivi_financier').insert({ dossier_id: id, type_echeance: 'acompte_artisan', artisan_id: artisanId, devis_id: devisId, ...payload }))
    }
    if (error) { setErreur(erreurAffichable(error)); return }

    // Synchro demandée : dater l'« Acompte débloqué » remplit la date de paiement des
    // « Facture acompte » de CE devis qui n'en ont pas encore (on ne clobbe jamais une
    // date saisie à la main). Décocher (recu=false) ne touche pas les factures.
    if (recu && dateEffective) {
      const facturesADater = factures.filter(f =>
        f.devis_id === devisId && (f.libelle || '').toLowerCase().includes('acompte') && !f.date_paiement
      )
      if (facturesADater.length) {
        const ids = facturesADater.map(f => f.id)
        const { error: factErr } = await supabase.from('factures_artisans').update({ date_paiement: dateEffective }).in('id', ids)
        if (factErr) { setErreur(erreurAffichable(factErr)); return }
        setFactures(prev => prev.map(f => ids.includes(f.id) ? { ...f, date_paiement: dateEffective } : f))
      }
    }

    const { data } = await supabase.from('suivi_financier').select('*').eq('dossier_id', id)
    setSuiviFinancier(data || [])
  }

  // Toggle « CTP a payé l'apporteur » (décaissement CTP→apporteur). F2 agrège la
  // charge agente sur statut_ctp='rembourse' + date_paiement → on écrit ces 2 champs
  // au coche (date = jour du clic), et on SUPPRIME la ligne au décoche (zéro résidu,
  // cohérent avec le toggle honoraires). Les 2 modes (par_devis: artisan_id renseigné /
  // total: artisan_id NULL) passent par le même chemin. Montant non écrit (F2 le calcule
  // via finance.js). date_paiement est de type `date` → AAAA-MM-JJ.
  // Règlement apporteur PAR DEVIS (mode par devis : devis_id + artisan_id renseignés) ;
  // une seule ligne pour les modes total chantier / sur honoraires (artisan et devis vides).
  const setApporteurPaye = async (devisId, artisanId, paye, date = null) => {
    let q = supabase.from('suivi_financier').select('id')
      .eq('dossier_id', id).eq('type_echeance', 'apporteur_agente')
    q = devisId ? q.eq('devis_id', devisId) : q.is('artisan_id', null).is('devis_id', null)
    const { data: existing, error: selectErr } = await q.maybeSingle()
    if (selectErr) { setErreur(erreurAffichable(selectErr)); return }

    let error = null
    if (paye) {
      const dateEffective = date || aujourdhuiParis()
      if (existing) {
        ({ error } = await supabase.from('suivi_financier').update({ statut_ctp: 'rembourse', date_paiement: dateEffective }).eq('id', existing.id))
      } else {
        ({ error } = await supabase.from('suivi_financier').insert({ dossier_id: id, type_echeance: 'apporteur_agente', artisan_id: devisId ? artisanId : null, devis_id: devisId || null, statut_ctp: 'rembourse', date_paiement: dateEffective }))
      }
    } else if (existing) {
      ({ error } = await supabase.from('suivi_financier').delete().eq('id', existing.id))
    }
    if (error) { setErreur(erreurAffichable(error)); return }
    const { data } = await supabase.from('suivi_financier').select('*').eq('dossier_id', id)
    setSuiviFinancier(data || [])
  }

  // Devis pris en compte (ou non) pour le calcul de l'apporteur.
  const setApporteurInclus = async (devisId, inclus) => {
    const { error } = await supabase.from('devis_artisans').update({ apporteur_inclus: inclus }).eq('id', devisId)
    if (error) { setErreur(erreurAffichable(error)); return }
    await chargerDevis()
  }

  // Frais de consultation : acter/défaire l'ENCAISSEMENT (case cochée du suivi).
  // Écrit une ligne suivi_financier frais_consultation (statut_client='regle' + date)
  // au coche, la remet en attente (date effacée) au décoche. La reconnaissance en
  // finance (dossier + global) lit statut_client='regle' → compte les frais encaissés,
  // y compris pour un dossier « à rembourser » (le courtage reste réduit par finance.js).
  const setFraisRecu = async (recu, date = null) => {
    const { data: existing, error: selErr } = await supabase.from('suivi_financier')
      .select('id').eq('dossier_id', id).eq('type_echeance', 'frais_consultation').is('artisan_id', null).maybeSingle()
    if (selErr) { setErreur(erreurAffichable(selErr)); return }
    const dateEff = recu ? (date || aujourdhuiParis()) : null
    const payload = { statut_client: recu ? 'regle' : 'en_attente', date_paiement: dateEff }
    let error = null
    if (existing) {
      ({ error } = await supabase.from('suivi_financier').update(payload).eq('id', existing.id))
    } else if (recu) {
      ({ error } = await supabase.from('suivi_financier').insert({ dossier_id: id, type_echeance: 'frais_consultation', artisan_id: null, ...payload }))
    }
    if (error) { setErreur(erreurAffichable(error)); return }
    const { data } = await supabase.from('suivi_financier').select('*').eq('dossier_id', id)
    setSuiviFinancier(data || [])
  }

  const majSuiviChantier = async (type, montant, valeur, date = null) => {
    // Toggle d'une échéance honoraire : coche = réglé + date du jour, décoche = suppression.
    // Sur AMO, honoraires_courtage et acompte_amo représentent le MÊME encaissement
    // (la part courtage, vue AMO) → togglés ensemble. La fonction Postgres
    // suivi_toggle_honoraires écrit les 1-2 lignes de façon ATOMIQUE (tout-ou-rien)
    // sous la RLS de l'appelant (SECURITY INVOKER).
    const types = [type]
    if (dossier?.typologie === 'amo') {
      if (type === 'honoraires_courtage') types.push('acompte_amo')
      else if (type === 'acompte_amo') types.push('honoraires_courtage')
    }
    const dateEffective = date || aujourdhuiParis()
    const { error } = await supabase.rpc('suivi_toggle_honoraires', {
      p_dossier_id: id,
      p_types: types,
      p_montant: montant,
      p_regle: valeur === 'regle',
      p_today: dateEffective,
    })
    if (error) setErreur(erreurAffichable(error))
    const { data } = await supabase.from('suivi_financier').select('*').eq('dossier_id', id)
    setSuiviFinancier(data || [])
  }

  // TS-2 : marquer une ligne courtage TS payée/non-payée PAR ID (jamais via
  // suivi_toggle_honoraires, qui fige le montant à l'INSERT). Une ligne réglée est
  // close ; la décocher la rouvre (redevient absorbable par le recompute au prochain TS).
  const setCourtageTSPaye = async (ligne, paye, date = null) => {
    const dateEffective = date || aujourdhuiParis()
    const payload = paye
      ? { statut_client: 'regle', date_paiement: dateEffective }
      : { statut_client: 'en_attente', date_paiement: null }
    const { error } = await supabase.from('suivi_financier').update(payload).eq('id', ligne.id)
    if (error) { setErreur(erreurAffichable(error)); return }
    const { data } = await supabase.from('suivi_financier').select('*').eq('dossier_id', id)
    setSuiviFinancier(data || [])
  }

  // Solde AMO échelonné — ajoute une tranche encaissée (montant TTC libre + date).
  // À la 1ʳᵉ tranche (c2), neutralise le conteneur solde_amo resté éventuellement
  // 'regle' → une suppression ultérieure de toutes les tranches ne repasserait pas
  // le solde à « payé d'un coup ». RPC lot 1 ; rafraîchissement = pattern existant.
  const addSoldeAmoPaiement = async (montant, date, regle = true) => {
    const m = parseFloat(String(montant).replace(',', '.'))
    if (!Number.isFinite(m) || m <= 0) { setErreur('Montant invalide'); return }
    const dejaDesTranches = suiviFinancier.some(s => s.type_echeance === 'solde_amo_paiement')
    // La RPC insère toujours la tranche « réglée » ; si on la veut « en attente »,
    // on bascule son statut juste après (update direct autorisé par la RLS ALL).
    const { data: newId, error } = await supabase.rpc('solde_amo_paiement_add', {
      p_dossier_id: id, p_montant: m, p_date: date || aujourdhuiParis(),
    })
    if (error) { setErreur(erreurAffichable(error)); return }
    if (!regle && newId) {
      const { error: upErr } = await supabase.from('suivi_financier')
        .update({ statut_client: 'en_attente', date_paiement: null })
        .eq('id', newId).eq('type_echeance', 'solde_amo_paiement')
      if (upErr) { setErreur(erreurAffichable(upErr)) }
    }
    if (!dejaDesTranches) {
      await majSuiviChantier('solde_amo', honorairesAMOPrev - honorairesCourtagePrev, 'en_attente')
    }
    const { data } = await supabase.from('suivi_financier').select('*').eq('dossier_id', id)
    setSuiviFinancier(data || [])
    setSoldeAmoForm({ montant: '', date: '', statut: 'regle' })
  }

  // Solde AMO échelonné — bascule le statut d'une tranche Payé ↔ En attente
  // (comme une facture artisan). Update direct sous la RLS de l'appelant.
  const toggleTrancheAmoStatut = async (tranche) => {
    const versPaye = tranche.statut_client !== 'regle'
    // Statut et date indépendants (comme les factures artisans) : on ne perd pas la
    // date en repassant « en attente » ; si on paie sans date, on met aujourd'hui.
    const { error } = await supabase.from('suivi_financier')
      .update({
        statut_client: versPaye ? 'regle' : 'en_attente',
        date_paiement: versPaye ? (tranche.date_paiement || aujourdhuiParis()) : (tranche.date_paiement || null),
      })
      .eq('id', tranche.id).eq('type_echeance', 'solde_amo_paiement')
    if (error) { setErreur(erreurAffichable(error)); return }
    const { data } = await supabase.from('suivi_financier').select('*').eq('dossier_id', id)
    setSuiviFinancier(data || [])
  }

  // Solde AMO échelonné — pose/modifie la date de paiement d'une tranche (pastille
  // « ＋ date » comme les factures artisans). Indépendant du statut.
  const majDateTrancheAmo = async (trancheId, date) => {
    const { error } = await supabase.from('suivi_financier')
      .update({ date_paiement: date || null })
      .eq('id', trancheId).eq('type_echeance', 'solde_amo_paiement')
    if (error) { setErreur(erreurAffichable(error)); return }
    const { data } = await supabase.from('suivi_financier').select('*').eq('dossier_id', id)
    setSuiviFinancier(data || [])
  }

  // Solde AMO échelonné — supprime une tranche par id (RPC lot 1).
  const deleteSoldeAmoPaiement = async (rowId) => {
    const { error } = await supabase.rpc('solde_amo_paiement_delete', { p_id: rowId })
    if (error) { setErreur(erreurAffichable(error)); return }
    // Facture d'honoraire éventuellement attachée à cette tranche (clé = id de tranche) :
    // on la retire aussi (Drive + storage + ligne) pour ne pas laisser d'orphelin.
    const hfOrphan = honorairesFactures.find(h => h.cle === rowId)
    if (hfOrphan) await supprimerHonoFactureSilencieux(hfOrphan)
    const { data } = await supabase.from('suivi_financier').select('*').eq('dossier_id', id)
    setSuiviFinancier(data || [])
    await chargerHonorairesFactures()
  }
  // Variante sans confirm ni reload (appelée en cascade depuis la suppression de tranche).
  const supprimerHonoFactureSilencieux = async (hf) => {
    await retirerHonoFactureDrive(hf.id)
    if (hf.pdf_path) { try { await supabase.storage.from('documents').remove([hf.pdf_path]) } catch { /* best effort */ } }
    const { error } = await supabase.from('honoraires_factures').delete().eq('id', hf.id)
    if (error) setErreur('La facture d\'honoraires liée n\'a pas pu être supprimée : ' + erreurAffichable(error))
  }

  const convertirEnAMO = async () => {
    const ok = confirm(
      'Convertir ce dossier Courtage en AMO ?\n\n' +
      '• La ligne de suivi "Honoraires courtage" deviendra "Acompte AMO"\n' +
      '• Une ligne "Solde AMO" sera créée\n' +
      '• Le taux courtage existant est conservé\n' +
      '• Le taux AMO est initialisé à 9%\n\n' +
      'Cette action ne peut pas être annulée facilement.'
    )
    if (!ok) return
    setSaving(true)
    // Conversion atomique côté base (fonction Postgres transactionnelle).
    const { error } = await supabase.rpc('convertir_dossier_en_amo', {
      p_dossier_id: id,
      p_taux_amo: AMO_STANDARD * 100,
    })
    if (error) {
      setErreur(erreurAffichable(error, 'Erreur lors de la conversion'))
      setSaving(false)
      return
    }
    setDossier(d => ({ ...d, typologie: 'amo', honoraires_amo_taux: d.honoraires_amo_taux ?? AMO_STANDARD * 100 }))
    const { data: newSuivi } = await supabase.from('suivi_financier').select('*').eq('dossier_id', id)
    setSuiviFinancier(newSuivi || [])
    setSucces('Dossier converti en AMO ✓')
    setSaving(false)
  }

  const convertirEnCourtage = async () => {
    const ok = confirm(
      'Convertir ce dossier AMO en Courtage ?\n\n' +
      '• La ligne de suivi "Acompte AMO" deviendra "Honoraires courtage"\n' +
      '• La ligne "Solde AMO" sera supprimée\n' +
      '• Le taux courtage existant est conservé\n\n' +
      'Cette action ne peut pas être annulée facilement.'
    )
    if (!ok) return
    setSaving(true)
    // Conversion atomique côté base (fonction Postgres transactionnelle).
    const { error } = await supabase.rpc('convertir_dossier_en_courtage', {
      p_dossier_id: id,
    })
    if (error) {
      setErreur(erreurAffichable(error, 'Erreur lors de la conversion'))
      setSaving(false)
      return
    }
    setDossier(d => ({ ...d, typologie: 'courtage' }))
    const { data: newSuivi } = await supabase.from('suivi_financier').select('*').eq('dossier_id', id)
    setSuiviFinancier(newSuivi || [])
    setSucces('Dossier converti en Courtage ✓')
    setSaving(false)
  }

  // Bascule d'un ESTIMO en chantier (Courtage ou AMO). RPC atomique : attribue une
  // NOUVELLE référence CT/AM (prochain numéro libre de l'agence), marque
  // frais_origine_estimo, conserve le montant ESTIMO comme frais de consultation.
  const convertirEstimoEnChantier = async (cible) => {
    const cibleLabel = cible === 'amo' ? 'AMO' : 'Courtage'
    const ok = confirm(
      `Basculer cet ESTIMO en chantier ${cibleLabel} ?\n\n` +
      `• Le dossier reçoit une nouvelle référence ${cible === 'amo' ? 'AM' : 'CT'}.\n` +
      `• Le montant ESTIMO devient le frais de consultation du dossier (tracé « ESTIMO »).\n` +
      `• Déductible ou non des honoraires selon le statut des frais (réglages du dossier).\n` +
      `• Le document d'estimation reste dans les documents du dossier.\n\n` +
      `Cette action ne peut pas être annulée facilement.`
    )
    if (!ok) return
    setSaving(true)
    const { data: newRef, error } = await supabase.rpc('convertir_dossier_estimo_en_chantier', {
      p_dossier_id: id,
      p_cible: cible,
      p_taux_amo: cible === 'amo' ? AMO_STANDARD * 100 : null,
    })
    if (error) {
      setErreur(erreurAffichable(error, 'Erreur lors de la bascule'))
      setSaving(false)
      return
    }
    setDossier(d => ({
      ...d,
      typologie: cible,
      reference: newRef || d.reference,
      frais_origine_estimo: true,
      honoraires_amo_taux: cible === 'amo' ? (d.honoraires_amo_taux ?? AMO_STANDARD * 100) : d.honoraires_amo_taux,
    }))
    const { data: newSuivi } = await supabase.from('suivi_financier').select('*').eq('dossier_id', id)
    setSuiviFinancier(newSuivi || [])
    setSucces(`ESTIMO basculé en ${cibleLabel} ✓${newRef ? ` (réf ${newRef})` : ''}`)
    setSaving(false)
  }

  if (loading) return <div className="page-loading" />
  if (!dossier) return (
    <div style={{paddingTop:96, textAlign:'center', color:'var(--ink-500)', padding:'96px 24px 24px'}}>
      <div style={{fontSize:15, fontWeight:600, color:'var(--ink-900)', marginBottom:8}}>
        {erreurChargement?.titre || 'Chantier introuvable'}
      </div>
      <div style={{fontSize:13, maxWidth:520, margin:'0 auto'}}>
        {erreurChargement?.detail || "Il n'existe pas, ou il n'est pas dans votre périmètre."}
      </div>
      {erreurChargement?.indice && (
        <div style={{fontSize:12, marginTop:8, maxWidth:520, margin:'8px auto 0'}}>{erreurChargement.indice}</div>
      )}
      <div style={{fontSize:12, marginTop:16}}>
        Si le chantier existe bien, déconnectez-vous puis reconnectez-vous : une session
        expirée produit la même page.
      </div>
    </div>
  )

  // En-tête chantier : pas de civilité (ex. un client « SARL OPTICA » ne doit pas
  // s'afficher « Mme SARL OPTICA »). La civilité reste utilisée ailleurs (fiche client…).
  const nomComplet = formatNomClient(client, { civilite: false })

  const supprimerChantier = async () => {
    const ok = confirm(
      `Supprimer définitivement ce chantier et tout ce qui lui est rattaché (${ENTITES_CHANTIER}) ? Cette action est irréversible.`
    )
    if (!ok) return

    setSaving(true)
    setErreur('')
    setSucces('')

    try {
      // 1) Charger ce qu'il faut pour supprimer proprement les fichiers connus
      const { data: photosData, error: photosErr } = await supabase
        .from('photos')
        .select('id, url')
        .eq('dossier_id', id)

      if (photosErr) throw photosErr

      const { data: devisData, error: devisErr } = await supabase
        .from('devis_artisans')
        .select('id, devis_signe_path, devis_pdf_path')
        .eq('dossier_id', id)

      if (devisErr) throw devisErr

      const { data: facturesData, error: facturesErr } = await supabase
        .from('factures_artisans')
        .select('pdf_path')
        .eq('dossier_id', id)

      if (facturesErr) throw facturesErr

      const { data: docsData, error: docsErr } = await supabase
        .from('chantier_documents')
        .select('path')
        .eq('dossier_id', id)

      if (docsErr) throw docsErr

      // 2) Supprimer les fichiers Storage connus
      const photoPaths = (photosData || [])
        .map(p => p.url)
        .filter(Boolean)

      const documentPaths = [
        ...(devisData || []).flatMap(d => [d.devis_signe_path, d.devis_pdf_path]),
        ...(facturesData || []).map(f => f.pdf_path),
        ...(docsData || []).map(d => d.path),
        dossier?.contrat_url,
      ].filter(Boolean)

      if (photoPaths.length > 0) {
        const { error } = await supabase.storage.from('photos').remove(photoPaths)
        if (error) throw error
      }

      if (documentPaths.length > 0) {
        const { error } = await supabase.storage.from('documents').remove(documentPaths)
        if (error) throw error
      }

      // 3) Supprimer aussi les dossiers Storage du chantier pour éviter les fichiers orphelins
      // (ex: devis uploadés sans chemin stocké en base)
      const removeFolderContents = async (bucket, folder) => {
        const { data: listed, error: listErr } = await supabase.storage.from(bucket).list(folder, {
          limit: 1000,
          offset: 0,
        })
        if (listErr) throw listErr

        const files = (listed || [])
          .filter(item => item.name && !item.id?.endsWith?.('/'))
          .map(item => `${folder}/${item.name}`)

        if (files.length > 0) {
          const { error: removeErr } = await supabase.storage.from(bucket).remove(files)
          if (removeErr) throw removeErr
        }
      }

      // bucket photos
      await removeFolderContents('photos', `chantiers/${id}/avant`)
      await removeFolderContents('photos', `chantiers/${id}/pendant`)
      await removeFolderContents('photos', `chantiers/${id}/apres`)
      await removeFolderContents('photos', `chantiers/${id}/maquette`)

      // bucket documents
      await removeFolderContents('documents', `chantiers/${id}/devis`)
      await removeFolderContents('documents', `chantiers/${id}/devis_signes`)
      await removeFolderContents('documents', `chantiers/${id}/factures`)
      await removeFolderContents('documents', `chantiers/${id}/documents`)
      await removeFolderContents('documents', `chantiers/${id}/contrat`)
      await removeFolderContents('documents', `chantiers/${id}/cr`)
      // Cache des documents générés : la LIGNE tombe par ON DELETE CASCADE, mais le PDF
      // rangé dans le Storage resterait orphelin.
      //
      // ⚠️ CE BALAYAGE NE PEUT PAS SE FAIRE D'ICI. Les règles de stockage ne couvrent pas
      // le préfixe `cache/` — l'appel était donc refusé EN SILENCE, et les récapitulatifs
      // financiers de chantiers supprimés survivaient indéfiniment. La purge passe par une
      // route serveur en service_role, seule identité autorisée sur ce préfixe. (R15)
      try {
        await apiFetch('/api/pdf/purge', { method: 'POST', body: JSON.stringify({ dossierId: id }) })
      } catch { /* purge best-effort : ne doit pas empêcher la suppression du chantier */ }

      // 4) Supprimer le dossier chantier — les tables filles tombent par ON DELETE CASCADE
      const { error: dossierErr } = await supabase
        .from('dossiers')
        .delete()
        .eq('id', id)

      if (dossierErr) throw dossierErr

      router.push('/chantiers')
    } catch (err) {
      setErreur(erreurAffichable(err, 'Erreur suppression chantier'))
      setSaving(false)
    }
  }

  return (
    <div className="page-enter page-pad" style={{display:'flex',flexDirection:'column',gap:18}}>

      {/* Breadcrumb */}
      <div style={{display:'flex',alignItems:'center',gap:10,fontSize:13,color:'var(--ink-500)'}}>
        <button onClick={() => router.push('/chantiers')} className="btn btn-ghost"
          style={{padding:'4px 10px',fontSize:12}}>← Tous les chantiers</button>
        <span style={{color:'var(--ink-300)'}}>/</span>
        <span className="mono" style={{color:'var(--ink-900)',fontWeight:700}}>{dossier.reference}</span>
        <span style={{color:'var(--ink-300)'}}>/</span>
        <span style={{color:'var(--ink-700)',fontWeight:600}}>{nomComplet}</span>
      </div>

      {/* Hero card */}
      <div className="card" style={{padding:0,overflow:'hidden',position:'relative'}}>
        <div style={{position:'absolute',inset:0,pointerEvents:'none',
          background:'radial-gradient(circle at 100% 0%, rgba(99,102,241,0.10), transparent 50%), radial-gradient(circle at 0% 0%, rgba(79,70,229,0.04), transparent 40%)'}}/>
        <div style={{padding:'24px 28px',display:'flex',justifyContent:'space-between',
          gap:16,alignItems:'flex-start',position:'relative'}}>
          <div style={{minWidth:0,flex:1}}>
            <div style={{display:'flex',gap:10,alignItems:'center',marginBottom:8,flexWrap:'wrap'}}>
              <span className="mono" style={{fontSize:13,color:'var(--ink-900)',fontWeight:800}}>
                {dossier.reference}
              </span>
              <TypoBadge typo={dossier.typologie}/>
              <StatutBadge dossier={{ ...dossier, devis_artisans: devis, rendez_vous: rdvsDossier }}/>
              {/* Override manuel du statut — sinon calcStatut décide */}
              {!dossier.statut && (
                <>
                  <button onClick={() => majStatutManuel('termine')} disabled={saving}
                    className="btn btn-ghost" style={{fontSize:11.5, padding:'3px 10px', borderColor:'rgba(22,163,74,0.35)', color:'#15803d'}}>
                    ✓ Marquer terminé
                  </button>
                  <button onClick={() => majStatutManuel('annule')} disabled={saving}
                    className="btn btn-ghost" style={{fontSize:11.5, padding:'3px 10px', borderColor:'rgba(239,68,68,0.3)', color:'#b91c1c'}}>
                    Annuler le dossier
                  </button>
                </>
              )}
              {(dossier.statut === 'termine' || dossier.statut === 'annule') && (
                <button onClick={() => majStatutManuel(null)} disabled={saving}
                  className="btn btn-ghost" style={{fontSize:11.5, padding:'3px 10px'}}>
                  ↺ Ré-ouvrir le dossier
                </button>
              )}
              {dossier.contrat_signe && (
                <span style={{display:'inline-flex',alignItems:'center',gap:4,
                  fontSize:11.5,color:'#15803d',fontWeight:600}}>
                  <CheckIcon /> Contrat signé{dossier.date_signature_contrat
                    ? ` · ${new Date(dossier.date_signature_contrat).toLocaleDateString('fr-FR')}`
                    : ''}
                </span>
              )}
            </div>
            <h1 className="page" style={{fontSize:28,letterSpacing:-0.02,lineHeight:1.15}}>
              {nomComplet}
            </h1>
            {client?.adresse && (
              <div style={{fontSize:13.5,color:'var(--ink-500)',marginTop:8,display:'flex',alignItems:'center',gap:6}}>
                <PinIcon /> {client.adresse}
              </div>
            )}
            {dossier.description && (
              <p style={{fontSize:13.5,color:'var(--ink-700)',marginTop:14,
                lineHeight:1.55,maxWidth:680,marginBottom:0}}>{dossier.description}</p>
            )}
          </div>
          {dossier.referente && (
            <div style={{display:'flex',flexDirection:'column',gap:8,alignItems:'flex-end',flexShrink:0}}>
              <Avatar name={`${dossier.referente.prenom} ${dossier.referente.nom}`} size={44} ring />
              <div style={{textAlign:'right'}}>
                <div className="eyebrow" style={{textAlign:'right'}}>Référente</div>
                <div style={{fontSize:13,fontWeight:700,color:'var(--ink-900)',marginTop:2}}>
                  {dossier.referente.prenom} {dossier.referente.nom}
                </div>
                <div style={{fontSize:11,color:'var(--ink-500)'}}>
                  {dossier.referente.role === 'admin' ? 'Franchisé' : 'Agent'}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Action strip */}
        <div style={{padding:'14px 28px',borderTop:'1px solid var(--ink-100)',
          background:'var(--surface-2)',display:'flex',gap:8,flexWrap:'wrap'}}>
          <button onClick={() => setModalModif(true)} className="btn btn-primary"
            style={{fontSize:12.5,display:'inline-flex',alignItems:'center',gap:6}}>
            <EditIcon /> Modifier
          </button>
          {dossier.client_id && (
            <button onClick={() => router.push(`/clients/${dossier.client_id}`)} className="btn btn-ghost"
              style={{fontSize:12.5,display:'inline-flex',alignItems:'center',gap:6}}>
              <UserIcon /> Fiche client
            </button>
          )}
          {client?.telephone && (
            <a href={`tel:${client.telephone}`} className="btn btn-ghost"
              style={{fontSize:12.5,display:'inline-flex',alignItems:'center',gap:6}}>
              <PhoneIcon /> {client.telephone}
            </a>
          )}
          {client?.email && (
            <a href={`mailto:${client.email}`} className="btn btn-ghost"
              style={{fontSize:12.5,display:'inline-flex',alignItems:'center',gap:6}}>
              <MailIcon /> Email
            </a>
          )}
          {/* Invitation espace client : réservée aux dossiers AMO (l'espace client est AMO). */}
          {dossier.typologie === 'amo' && (
            <>
              <button onClick={inviterClient} disabled={inviting} className="btn btn-ghost"
                style={{fontSize:12.5,display:'inline-flex',alignItems:'center',gap:6}}>
                <MailIcon /> {inviting ? 'Invitation…' : 'Inviter le client'}
              </button>
              {inviteMsg && (
                <div style={{width:'100%', fontSize:12, marginTop:2,
                  color: inviteMsg.type === 'ok' ? '#15803d' : '#b91c1c'}}>
                  {inviteMsg.text}
                </div>
              )}
            </>
          )}
          <div style={{flex:1}}/>
          <button onClick={(e) => generatePDF('recapitulatif_prev', null, e.shiftKey)} title="Maj+clic : forcer la refabrication du document" disabled={!!generatingPDF}
            className="btn btn-ghost" style={{fontSize:12.5,display:'inline-flex',alignItems:'center',gap:6}}>
            <DlIcon /> {generatingPDF === 'recapitulatif_prev' ? '...' : 'Récap. financier'}
          </button>
          <button onClick={(e) => generatePDF('recapitulatif', null, e.shiftKey)} title="Maj+clic : forcer la refabrication du document" disabled={!!generatingPDF}
            className="btn btn-ghost" style={{fontSize:12.5,display:'inline-flex',alignItems:'center',gap:6}}>
            <DlIcon /> {generatingPDF === 'recapitulatif' ? '...' : 'Suivi financier'}
          </button>
          <button onClick={(e) => generatePDF('dossier_suivi', null, e.shiftKey)} title="Maj+clic : forcer la refabrication du document" disabled={!!generatingPDF}
            className="btn btn-ghost" style={{fontSize:12.5,display:'inline-flex',alignItems:'center',gap:6}}>
            <DocIcon /> {generatingPDF === 'dossier_suivi' ? '...' : 'Dossier de suivi'}
          </button>
          <button onClick={synchroniserDrive} disabled={syncing}
            className="btn btn-ghost" style={{fontSize:12.5,display:'inline-flex',alignItems:'center',gap:6}}>
            <DlIcon /> {syncing
              ? `Synchronisation… ${syncProgress?.total ? `${syncProgress.done}/${syncProgress.total}` : ''}`.trim()
              : 'Synchroniser le Drive'}
          </button>
          {syncResult && (
            <div style={{width:'100%',fontSize:12.5,marginTop:6,padding:'8px 12px',borderRadius:8,lineHeight:1.5,
              background: syncResult.type === 'ok' ? 'rgba(22,163,74,0.08)' : syncResult.type === 'warn' ? 'rgba(234,179,8,0.10)' : 'rgba(239,68,68,0.08)',
              color: syncResult.type === 'ok' ? '#15803d' : syncResult.type === 'warn' ? '#92600a' : '#b91c1c',
              border: `1px solid ${syncResult.type === 'ok' ? 'rgba(22,163,74,0.25)' : syncResult.type === 'warn' ? 'rgba(234,179,8,0.3)' : 'rgba(239,68,68,0.25)'}`}}>
              {syncResult.text ? syncResult.text : (
                <>
                  {syncResult.drive && <div style={{fontWeight:700,marginBottom:4}}>{SYNC_DRIVE_MSG[syncResult.drive] || '⚠ Problème de Drive.'}</div>}
                  <div>{syncResult.ok} synchronisé(s){syncResult.skipped ? ` · ${syncResult.skipped} sans fichier` : ''}{syncResult.failed?.length ? ` · ${syncResult.failed.length} en échec` : ''}.</div>
                  {syncResult.failed?.length > 0 && (
                    <ul style={{margin:'6px 0 0',paddingLeft:2,listStyle:'none'}}>
                      {syncResult.failed.map((f, i) => (
                        <li key={i} style={{display:'flex',gap:8,alignItems:'baseline',marginBottom:4,flexWrap:'wrap'}}>
                          <span style={{flex:1,minWidth:180}}>
                            <b>{f.type} — {f.label}</b> : {SYNC_CAUSE_MSG[f.cause] || f.error}
                          </span>
                          <button onClick={() => retryUnFichier(i)}
                            className="btn btn-ghost" style={{fontSize:11.5,padding:'2px 8px'}}>
                            Réessayer
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {!syncResult.failed?.length && !syncResult.drive && syncResult.type === 'ok' && <span> Tout est à jour ✓</span>}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* KPI strip */}
      <div className="kpi-grid kpi-sm">
        <MiniKpi
          label="Montant prévu"
          value={totalDevisTTCRecus > 0 ? fmt(totalDevisTTCRecus) : '—'}
          sub={`${devisRecus.length} devis reçus`}
        />
        <MiniKpi
          label="Montant réel"
          value={totalDevisTTCSignes > 0 ? fmt(totalDevisTTCSignes) : '—'}
          sub={`${devisSignes.length} devis signés`}
          tone="brand"
        />
        <MiniKpi
          label="Acomptes reçus"
          value={`${acomptesRecus} / ${acomptesTotal}`}
          sub={`${facturesPayees} / ${facturesTotal} factures payées`}
          tone="info"
        />
        <MiniKpi
          label={dossier.typologie === 'merad' ? 'Commission prévue' : 'Honoraires prévus'}
          value={
            dossier.typologie === 'amo'      ? fmt(honorairesAMOPrev) :
            dossier.typologie === 'courtage' ? fmt(honorairesCourtagePrev) :
            dossier.typologie === 'merad'    ? fmt(comPrevHT) :
            '—'
          }
          sub={
            dossier.typologie === 'amo'
              ? `Acompte ${tauxCourtagePct}% + Solde ${tauxAmoPct}%`
              : dossier.typologie === 'courtage'
              ? `${tauxCourtagePct}% du chantier TTC`
              : dossier.typologie === 'merad'
              ? 'Commission artisan, sur l’acompte'
              : ''
          }
          tone="ok"
        />
        <MiniKpi
          label="Total payé client"
          value={totalPayeClient > 0 ? fmt(totalPayeClient) : '—'}
          sub="travaux + honoraires + frais TTC"
          tone="info"
        />
      </div>

      {/* Notifications */}
      {succes && (
        <p style={{color:'var(--ok)',fontSize:13,background:'rgba(22,163,74,0.07)',
          border:'1px solid rgba(22,163,74,0.2)',borderRadius:10,padding:'10px 16px'}}>
          {succes}
        </p>
      )}
      {erreur && (
        <p style={{color:'var(--bad)',fontSize:13,background:'rgba(239,68,68,0.07)',
          border:'1px solid rgba(239,68,68,0.2)',borderRadius:10,padding:'10px 16px'}}>
          {erreur}
        </p>
      )}

      {/* Barre d'onglets. ESTIMO (avant bascule) = vue épurée : une estimation, pas un
          chantier → seulement Aperçu / Photos / Suivi financier / Documents. Après bascule
          la typologie devient courtage/amo → tous les onglets reviennent. */}
      <div className="tabs" style={{overflowX:'auto'}}>
        {[
          { key:'apercu',    label:'Aperçu',           icon:<EyeIcon /> },
          { key:'devis',     label:'Devis & artisans', icon:<HammerIcon />, count: devis.length },
          { key:'comparateur', label:'Comparateur',    icon:<ChartIcon /> },
          { key:'planning',  label:'Planning',         icon:<CalIcon />,    count: rdvsDossier.length + interventionsDossier.length },
          { key:'photos',    label:'Photos',           icon:<CamIcon />,    count: photos.length },
          { key:'cr',        label:'Rapports de visite',   icon:<DocIcon />,    count: comptesRendus.length },
          { key:'finance',   label:'Suivi financier',  icon:<WalletIcon /> },
          { key:'documents', label:'Documents',        icon:<FolderIcon />, count: documents.length },
          ...(dossier.typologie === 'amo' ? [{ key:'messages', label:'Messages', icon:<MsgIcon />, count: nbMsgNonLus > 0 ? nbMsgNonLus : undefined }] : []),
        ].filter(t => dossier.typologie !== 'estimo' || ONGLETS_ESTIMO.has(t.key)).map(t => (
          <button key={t.key} className={`tab ${onglet === t.key ? 'active' : ''}`}
            onClick={() => { setOnglet(t.key); setAjouterFacture(null) }}>
            <span style={{display:'inline-flex',alignItems:'center',gap:6}}>
              {t.icon} {t.label}
              {t.count != null && t.count > 0 && (
                <span style={{
                  background: onglet === t.key ? '#4f46e5' : 'var(--ink-200)',
                  color:      onglet === t.key ? '#fff' : 'var(--ink-600)',
                  fontSize:11, fontWeight:700, padding:'1px 6px', borderRadius:99
                }}>{t.count}</span>
              )}
            </span>
          </button>
        ))}
      </div>


      {/* ── APERÇU ── */}
      {onglet === 'apercu' && (
      <div style={{display:'grid', gridTemplateColumns:'1.4fr 1fr', gap:20}}>

        {/* LEFT */}
        <div style={{display:'flex',flexDirection:'column',gap:18, minWidth:0}}>

          {/* Card 1 — Informations clés */}
          <div className="card" style={{padding:22}}>
            <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:14}}>
              <h2 className="page" style={{fontSize:15}}>Informations clés</h2>
              <button onClick={() => setModalInfos(true)} className="btn btn-ghost" style={{fontSize:12, padding:'4px 10px'}}>Modifier</button>
            </div>
            <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', rowGap:14, columnGap:18}}>
              <Fact label="Montant chantier" value={totalDevisTTCSignes > 0 ? fmt(totalDevisTTCSignes) : '—'} highlight />
              <Fact label="Commission prévue HT" value={fmt(comPrevHT)} highlight />
              <Fact label="Démarrage" value={dossier.date_demarrage_chantier ? new Date(dossier.date_demarrage_chantier).toLocaleDateString('fr-FR') : '—'} />
              <Fact label="Fin prévue" value={dossier.date_fin_chantier ? new Date(dossier.date_fin_chantier).toLocaleDateString('fr-FR') : '—'} />
              <Fact label="Limite devis" value={dossier.date_limite_devis ? new Date(dossier.date_limite_devis).toLocaleDateString('fr-FR') : '—'} />
              <Fact label="Adresse chantier" value={dossier.adresse_chantier || '—'} />
            </div>
            {dossier.description && (
              <div style={{marginTop:14, paddingTop:14, borderTop:'1px solid var(--ink-100)'}}>
                <div className="eyebrow" style={{marginBottom:6}}>Descriptif</div>
                <p style={{fontSize:13.5, color:'var(--ink-700)', lineHeight:1.55, margin:0}}>{dossier.description}</p>
              </div>
            )}
          </div>

          {/* Contrat de prestation (déplacé de la modale "Modifier" → visible ici, sauvegarde immédiate) */}
          <div className="card" style={{padding:22}}>
            <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:12}}>
              <h2 className="page" style={{fontSize:15}}>Contrat de prestation</h2>
              <label style={{display:'flex',alignItems:'center',gap:8, cursor:'pointer'}}>
                <input type="checkbox" checked={dossier.contrat_signe || false}
                  onChange={async e => {
                    const v = e.target.checked
                    const payload = v
                      ? { contrat_signe: true, date_signature_contrat: dossier.date_signature_contrat || aujourdhuiParis() }
                      : { contrat_signe: false, date_signature_contrat: null }
                    setDossier(d => ({ ...d, ...payload }))
                    const { error } = await supabase.from('dossiers').update(payload).eq('id', id)
                    if (error) { setErreur(erreurAffichable(error)); setDossier(d => ({ ...d, contrat_signe: !v })) }
                  }}
                  style={{width:14, height:14, accentColor:'#4f46e5'}}/>
                <span style={{fontSize:13, fontWeight:600, color: dossier.contrat_signe ? '#15803d' : 'var(--ink-500)'}}>
                  {dossier.contrat_signe ? 'Signé' : 'Non signé'}
                </span>
              </label>
            </div>
            {dossier.contrat_signe && (
              <div style={{marginBottom:12}}>
                <label className="eyebrow" style={{display:'block', marginBottom:6}}>Date de signature</label>
                <input type="date" className="input" value={dossier.date_signature_contrat || ''}
                  onChange={async e => {
                    const v = e.target.value
                    setDossier(d => ({ ...d, date_signature_contrat: v }))
                    const { error } = await supabase.from('dossiers').update({ date_signature_contrat: v || null }).eq('id', id)
                    if (error) setErreur(erreurAffichable(error))
                  }}
                  style={{height:40, width:'100%'}}/>
              </div>
            )}
            {dossier.contrat_url ? (
              <div style={{display:'flex', alignItems:'center', gap:10, padding:'10px 12px', borderRadius:10, border:'1px solid var(--ink-200)', background:'var(--surface-2)'}}>
                <DocIcon/>
                <span className="clip-1" style={{fontSize:12, color:'var(--ink-700)', flex:1}}>{dossier.contrat_url.split('/').pop()}</span>
                <button onClick={ouvrirContrat} className="btn btn-ghost" style={{fontSize:11, padding:'4px 10px'}}>Voir</button>
                <button onClick={supprimerContrat} className="btn btn-ghost" style={{fontSize:11, padding:'4px 10px', color:'#b91c1c'}}>Supprimer</button>
              </div>
            ) : (
              <label className="btn btn-ghost" style={{cursor:'pointer', borderStyle:'dashed', justifyContent:'center', padding:'10px 14px'}}>
                {uploadingContrat ? 'Envoi en cours…' : '📎 Ajouter le contrat (PDF)'}
                <input type="file" accept=".pdf,.jpg,.jpeg,.png,.heic" style={{display:'none'}}
                  onChange={e => e.target.files[0] && uploadContrat(e.target.files[0])}/>
              </label>
            )}
          </div>

          {/* Card 2 — Avancement + 5 étapes */}
          <div className="card" style={{padding:22}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:10}}>
              <h2 className="page" style={{fontSize:15}}>Avancement chantier</h2>
              <span className="tnum" style={{fontSize:18, fontWeight:800, color:'var(--ink-900)'}}>{avancement}%</span>
            </div>
            <Progress value={avancement} height={10} />
            <div style={{display:'grid', gridTemplateColumns:'repeat(5, 1fr)', marginTop:18, gap:10}}>
              {(() => {
                // Même source que la barre d'avancement (lib/dossiers).
                const done = calculerEtapes(dossier, devis)
                return ETAPES_LABELS.map((l, i) => (
                  <div key={i} style={{textAlign:'center'}}>
                    <div style={{
                      width:28, height:28, borderRadius:99, margin:'0 auto',
                      background: done[i] ? 'var(--ok)' : 'var(--ink-100)',
                      color: done[i] ? '#fff' : 'var(--ink-400)',
                      display:'grid', placeItems:'center', fontSize:13, fontWeight:700,
                    }}>{done[i] ? '✓' : i+1}</div>
                    <div style={{fontSize:11, color:'var(--ink-500)', marginTop:6, fontWeight:600}}>{l}</div>
                  </div>
                ))
              })()}
            </div>
          </div>

          {/* Card 3 — Frais de consultation / Montant ESTIMO (déplacé depuis onglet Devis).
              ESTIMO = frais de consultation à montant variable ; offert reste TRACÉ avec
              le montant qu'il aurait coûté (stats payés vs offerts). */}
          <div className="card" style={{padding:22}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:12}}>
              <h2 className="page" style={{fontSize:15}}>{dossier.typologie === 'estimo' ? 'ESTIMO' : 'Frais de consultation'}</h2>
              {dossier.frais_statut === 'regle' && <Badge tone="ok">Réglés</Badge>}
              {dossier.frais_statut === 'offerts' && <Badge tone="mute">Offert</Badge>}
              {dossier.frais_statut === 'factures' && <Badge tone="warn">Facturés</Badge>}
              {dossier.frais_statut === 'rembourse' && <Badge tone="info">À rembourser</Badge>}
            </div>
            {dossier.frais_statut === 'offerts' ? (
              dossier.typologie === 'estimo' && (dossier.frais_consultation || 0) > 0 ? (
                <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:14}}>
                  <Fact label="Offert — montant estimé" value={fmt(dossier.frais_consultation || 0)} />
                  <Fact label="Montant HT" value={fmt((dossier.frais_consultation || 0) / TVA_FRAIS)} />
                </div>
              ) : (
                <div style={{fontSize:13, color:'var(--ink-500)'}}>{dossier.typologie === 'estimo' ? 'ESTIMO offert' : 'Frais offerts'} — 0 €</div>
              )
            ) : (
              <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:14}}>
                <Fact label="Montant TTC" value={fmt(dossier.frais_consultation || 0)} highlight />
                <Fact label="Montant HT" value={fmt((dossier.frais_consultation || 0) / TVA_FRAIS)} />
              </div>
            )}
          </div>

          {/* Card 4 — Photos preview */}
          {photos.length > 0 && (
            <div className="card" style={{padding:22}}>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:12}}>
                <h2 className="page" style={{fontSize:15}}>Photos récentes</h2>
                <button className="btn btn-ghost" style={{fontSize:12, padding:'4px 10px'}}
                  onClick={() => setOnglet('photos')}>Voir tout · {photos.length}</button>
              </div>
              <div style={{display:'grid', gridTemplateColumns:'repeat(4, 1fr)', gap:8}}>
                {photos.slice(0, 4).map(p => (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img key={p.id} src={p.url_signee} alt=""
                    onClick={() => setOnglet('photos')}
                    style={{aspectRatio:'1/1', width:'100%', objectFit:'cover', borderRadius:8, cursor:'pointer', display:'block'}} />
                ))}
              </div>
            </div>
          )}

          {/* Card 5 — CR récents */}
          {comptesRendus.length > 0 && (
            <div className="card" style={{padding:22}}>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:12}}>
                <h2 className="page" style={{fontSize:15}}>Derniers rapports de visite</h2>
                <button className="btn btn-ghost" style={{fontSize:12, padding:'4px 10px'}}
                  onClick={() => setOnglet('cr')}>Voir tout · {comptesRendus.length}</button>
              </div>
              <div style={{display:'flex',flexDirection:'column',gap:10}}>
                {comptesRendus.slice(0, 3).map(c => {
                  const typeColor = { r1:'#6366f1', r2:'#16a34a', r3:'#f59e0b', suivi:'#94a3b8', reception:'#16a34a' }[c.type_visite] || '#94a3b8'
                  const typeLabel = { r1:'R1', r2:'R2', r3:'R3', suivi:'Suivi', reception:'Réception' }[c.type_visite] || (c.type_visite || 'RV')
                  return (
                    <button key={c.id} onClick={() => setOnglet('cr')} className="row-hover"
                      style={{display:'grid', gridTemplateColumns:'auto 1fr', gap:12, alignItems:'flex-start',
                        padding:'10px 12px', borderRadius:10, border:'1px solid var(--ink-200)',
                        background:'none', textAlign:'left', cursor:'pointer', width:'100%'}}>
                      <div style={{width:36, padding:'4px 0', borderRadius:6, background:typeColor, color:'#fff',
                        textAlign:'center', fontSize:11, fontWeight:800, letterSpacing:0.05}}>{typeLabel}</div>
                      <div style={{minWidth:0}}>
                        <div style={{display:'flex',justifyContent:'space-between',gap:8}}>
                          <div className="clip-1" style={{fontSize:13, fontWeight:700, color:'var(--ink-900)'}}>{c.titre || 'Rapport de visite'}</div>
                          <span className="tnum" style={{fontSize:11, color:'var(--ink-500)', flexShrink:0}}>
                            {c.created_at ? new Date(c.created_at).toLocaleDateString('fr-FR') : ''}
                          </span>
                        </div>
                        {c.contenu && (
                          <div style={{fontSize:12, color:'var(--ink-500)', marginTop:3, lineHeight:1.45,
                            display:'-webkit-box', WebkitLineClamp:2, WebkitBoxOrient:'vertical', overflow:'hidden'}}>{c.contenu}</div>
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

        </div>

        {/* RIGHT */}
        <div style={{display:'flex',flexDirection:'column',gap:18, minWidth:0}}>

          {/* Card 6 — Artisans signés */}
          <div className="card" style={{padding:22}}>
            <h2 className="page" style={{fontSize:15, marginBottom:12}}>Artisans · {devisSignes.length} signés</h2>
            {devisSignes.length === 0 ? (
              <div style={{textAlign:'center', padding:24, color:'var(--ink-500)', fontSize:13}}>Aucun devis signé</div>
            ) : (
              <div style={{display:'flex',flexDirection:'column',gap:10}}>
                {devisSignes.map(dv => (
                  <div key={dv.id} style={{
                    display:'grid', gridTemplateColumns:'auto 1fr auto', gap:10, alignItems:'center',
                    padding:'10px 12px', borderRadius:10, border:'1px solid var(--ink-200)',
                  }}>
                    <div style={{width:32,height:32,borderRadius:8,background:'#eef2ff',color:'var(--ink-900)',display:'grid',placeItems:'center'}}>
                      <HammerIcon/>
                    </div>
                    <div style={{minWidth:0}}>
                      <div className="clip-1" style={{fontSize:12.5, fontWeight:600, color:'var(--ink-900)'}}>{dv.artisan?.entreprise || '—'}</div>
                      {dv.artisan?.metier && <div style={{fontSize:11, color:'var(--ink-500)'}}>{dv.artisan.metier}</div>}
                    </div>
                    <div style={{textAlign:'right'}}>
                      {dv.montant_ttc > 0 && <div className="tnum" style={{fontSize:12, fontWeight:700, color:'var(--ink-900)'}}>{fmt(dv.montant_ttc)}</div>}
                      {dv.commission_pourcentage > 0 && (
                        <div style={{fontSize:11, color:'var(--ink-900)', fontWeight:600, marginTop:1}}>
                          {Math.round(dv.commission_pourcentage * 100)}% com.
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Card 7 — Prochains RDV */}
          <div className="card" style={{padding:22}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:12}}>
              <h2 className="page" style={{fontSize:15}}>Prochains RDV</h2>
              <button className="btn btn-ghost" style={{fontSize:12, padding:'4px 10px'}}
                onClick={() => setOnglet('planning')}>Voir tout</button>
            </div>
            {(() => {
              const now = new Date()
              const next = (rdvsDossier || []).filter(r => new Date(r.date_heure) >= now)
                .sort((a,b) => new Date(a.date_heure) - new Date(b.date_heure))
                .slice(0, 3)
              if (next.length === 0) return <div style={{textAlign:'center', padding:18, color:'var(--ink-500)', fontSize:13}}>Aucun RDV à venir</div>
              return (
                <div style={{display:'flex',flexDirection:'column',gap:10}}>
                  {next.map(r => {
                    const dt = new Date(r.date_heure)
                    const day = dt.toLocaleDateString('fr-FR', { day:'2-digit' })
                    const month = dt.toLocaleDateString('fr-FR', { month:'short' }).replace('.','')
                    const time = dt.toLocaleTimeString('fr-FR', { hour:'2-digit', minute:'2-digit' })
                    const typeColor = {
                      visite_technique_client: '#6366f1',
                      visite_technique_artisan: '#16a34a',
                      presentation_devis: '#f59e0b',
                      suivi: '#7c3aed',
                      reception: '#10b981',
                      etude: '#e05252',
                    }[r.type_rdv] || '#94a3b8'
                    return (
                      <div key={r.id} style={{display:'grid', gridTemplateColumns:'44px 4px 1fr', gap:10, alignItems:'center', padding:'8px 0'}}>
                        <div style={{textAlign:'center'}}>
                          <div className="tnum" style={{fontSize:16, fontWeight:800, color:'var(--ink-900)', lineHeight:1}}>{day}</div>
                          <div style={{fontSize:11, fontWeight:700, color:'var(--ink-500)', textTransform:'uppercase', marginTop:2}}>{month}</div>
                        </div>
                        <div style={{width:4, alignSelf:'stretch', borderRadius:99, background: typeColor}}/>
                        <div style={{minWidth:0}}>
                          <div className="clip-1" style={{fontSize:12.5, fontWeight:600, color:'var(--ink-900)'}}>{r.titre || r.type_rdv || 'Rendez-vous'}</div>
                          <div style={{fontSize:11, color:'var(--ink-500)', marginTop:2}}>{time}{r.artisan?.entreprise ? ` · ${r.artisan.entreprise}` : ''}</div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )
            })()}
          </div>

          {/* Card 8 — Contact */}
          <div className="card" style={{padding:22}}>
            <h2 className="page" style={{fontSize:15, marginBottom:12}}>Contact</h2>
            <div style={{display:'flex',flexDirection:'column',gap:4}}>
              <ContactRow icon={<PhoneIcon/>} label="Téléphone" value={client?.telephone} action={client?.telephone ? `tel:${client.telephone}` : null} />
              <ContactRow icon={<MailIcon/>} label="Email" value={client?.email} action={client?.email ? `mailto:${client.email}` : null} />
              <ContactRow icon={<PinIcon/>} label="Adresse" value={client?.adresse} />
              {!client?.telephone && !client?.email && !client?.adresse && (
                <div style={{fontSize:13, color:'var(--ink-500)'}}>Aucun contact renseigné</div>
              )}
            </div>
          </div>

        </div>
      </div>
      )}

      {/* ── Modale doublons de nom (upload photos) ── */}
      {conflitsPhotos && (
        <ModalShell
          title="Photos déjà présentes"
          subtitle={`${conflitsPhotos.conflicts.length} nom(s) déjà utilisé(s) dans « ${CATS_PHOTO_LABEL[categorie] || categorie} »`}
          width={560}
          onClose={() => setConflitsPhotos(null)}
          footer={<>
            <button className="btn btn-ghost" style={{ fontSize: 12.5 }} onClick={() => setConflitsPhotos(null)}>Annuler</button>
            <button className="btn btn-primary" style={{ fontSize: 12.5 }} onClick={resoudreConflitsPhotos}>Appliquer</button>
          </>}
        >
          <div style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, color: 'var(--ink-500)', alignSelf: 'center' }}>Tout :</span>
              {[['deux', 'Garder les deux'], ['remplacer', 'Remplacer'], ['existante', 'Ignorer les nouvelles']].map(([v, l]) => (
                <button key={v} className="btn btn-ghost" style={{ fontSize: 11.5, padding: '4px 10px' }}
                  onClick={() => setConflitsPhotos(cp => ({ ...cp, choix: Object.fromEntries(cp.conflicts.map(c => [c.file.name, v])) }))}>{l}</button>
              ))}
            </div>
            {conflitsPhotos.conflicts.map(c => (
              <div key={c.file.name} style={{ border: '1px solid var(--ink-200)', borderRadius: 10, padding: '10px 12px' }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-900)', marginBottom: 6, wordBreak: 'break-all' }}>{c.file.name}</div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {[['deux', 'Garder les deux'], ['remplacer', 'Remplacer l\'existante'], ['existante', 'Ignorer la nouvelle']].map(([v, l]) => {
                    const active = (conflitsPhotos.choix[c.file.name] || 'deux') === v
                    return (
                      <button key={v} type="button"
                        onClick={() => setConflitsPhotos(cp => ({ ...cp, choix: { ...cp.choix, [c.file.name]: v } }))}
                        style={{
                          fontSize: 11.5, padding: '5px 10px', borderRadius: 8, cursor: 'pointer',
                          border: '1px solid', borderColor: active ? '#6366f1' : 'var(--ink-200)',
                          background: active ? '#eef2ff' : '#fff', color: active ? 'var(--ink-900)' : 'var(--ink-600)', fontWeight: 600,
                        }}>{l}</button>
                    )
                  })}
                </div>
              </div>
            ))}
            {conflitsPhotos.clean.length > 0 && (
              <div style={{ fontSize: 11.5, color: 'var(--ink-500)' }}>{conflitsPhotos.clean.length} autre(s) fichier(s) sans doublon seront ajoutés directement.</div>
            )}
          </div>
        </ModalShell>
      )}

      {/* ── Mini-édition « Informations clés » (bouton Modifier de la carte) ── */}
      {modalInfos && (
        <ModalShell
          title="Informations clés"
          subtitle={dossier.reference}
          width={560}
          onClose={() => setModalInfos(false)}
          footer={<>
            <button onClick={() => setModalInfos(false)} className="btn btn-ghost" style={{fontSize:12.5}}>Annuler</button>
            <button onClick={handleSaveInfos} disabled={saving} className="btn btn-primary"
              style={{fontSize:12.5,display:'inline-flex',alignItems:'center',gap:6}}>
              <CheckIcon /> {saving ? '...' : 'Enregistrer'}
            </button>
          </>}
        >
          <div style={{display:'flex',flexDirection:'column',gap:16, padding:24}}>
            <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:14}}>
              <div>
                <label className="eyebrow" style={{display:'block', marginBottom:6}}>Démarrage chantier <span style={{textTransform:'none', letterSpacing:0, fontWeight:400}}>(auto = 1re intervention si vide)</span></label>
                <input type="date" className="input" value={dossier.date_demarrage_chantier_manuel || ''} onChange={e => set('date_demarrage_chantier_manuel', e.target.value)} style={{height:40, width:'100%'}}/>
              </div>
              <div>
                <label className="eyebrow" style={{display:'block', marginBottom:6}}>Fin de chantier</label>
                <input type="date" className="input" value={dossier.date_fin_chantier || ''} onChange={e => set('date_fin_chantier', e.target.value)} style={{height:40, width:'100%'}}/>
              </div>
              <div>
                <label className="eyebrow" style={{display:'block', marginBottom:6}}>Date limite devis</label>
                <input type="date" className="input" value={dossier.date_limite_devis || ''} onChange={e => set('date_limite_devis', e.target.value)} style={{height:40, width:'100%'}}/>
              </div>
            </div>
            <div style={{paddingTop:14, borderTop:'1px solid var(--ink-100)'}}>
              <label className="eyebrow" style={{display:'block', marginBottom:8}}>{dossier.typologie === 'estimo' ? 'Montant ESTIMO' : 'Frais de consultation'}</label>
              <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:14}}>
                <div>
                  <label style={{display:'block', fontSize:12, color:'var(--ink-500)', marginBottom:4}}>Statut</label>
                  <select className="input" value={dossier.frais_statut || 'offerts'} onChange={e => set('frais_statut', e.target.value)} style={{height:40, width:'100%'}}>
                    <option value="offerts">Offert{dossier.typologie === 'estimo' ? '' : 's'}</option>
                    {dossier.typologie !== 'estimo' && <option value="rembourse">Remboursé après signature</option>}
                    <option value="factures">Facturé{dossier.typologie === 'estimo' ? '' : 's'} (à régler)</option>
                    <option value="regle">Facturé{dossier.typologie === 'estimo' ? ' et réglé' : 's et réglés'}</option>
                  </select>
                </div>
                {/* ESTIMO : le montant reste saisi même « offert » (montant qu'il aurait coûté). */}
                {(dossier.frais_statut !== 'offerts' || dossier.typologie === 'estimo') && (
                  <div>
                    <label style={{display:'block', fontSize:12, color:'var(--ink-500)', marginBottom:4}}>
                      {dossier.typologie === 'estimo' && dossier.frais_statut === 'offerts' ? 'Montant estimé (€)' : 'Montant TTC (€)'}
                    </label>
                    <input type="number" step="0.01" min="0" className="input"
                      value={dossier.frais_consultation || ''}
                      onChange={e => set('frais_consultation', e.target.value === '' ? '' : parseFloat(e.target.value))}
                      style={{height:40, width:'100%'}} />
                  </div>
                )}
              </div>
            </div>
          </div>
        </ModalShell>
      )}

      {/* ── ÉDITION dossier — modale ouverte par le bouton "Modifier" du hero,
             accessible depuis n'importe quel onglet (avant : swap inline de l'onglet Aperçu). ── */}
      {modalModif && (
        <ModalShell
          title="Modifier le dossier"
          subtitle={dossier.reference}
          width={760}
          onClose={() => setModalModif(false)}
          footer={<>
            <button onClick={() => setModalModif(false)} className="btn btn-ghost" style={{fontSize:12.5}}>Annuler</button>
            <button onClick={handleSave} disabled={saving} className="btn btn-primary"
              style={{fontSize:12.5,display:'inline-flex',alignItems:'center',gap:6}}>
              <CheckIcon /> {saving ? '...' : 'Enregistrer'}
            </button>
          </>}
        >
      <div style={{display:'flex',flexDirection:'column',gap:18, padding:24}}>

        {/* Form principal */}
        <div className="card" style={{padding:24, display:'flex',flexDirection:'column',gap:16}}>
          <div>
            <label className="eyebrow" style={{display:'block', marginBottom:6}}>Typologie</label>
            <select className="input" value={dossier.typologie || ''} onChange={e => set('typologie', e.target.value)} style={{height:40, width:'100%', maxWidth:360}}>
              <option value="courtage">Courtage</option>
              <option value="amo">AMO</option>
              <option value="estimo">Estimo</option>
              <option value="merad">MERAD</option>
              <option value="audit_energetique">Audit énergétique</option>
              <option value="studio_jardin">Studio de jardin</option>
            </select>
            <div style={{fontSize:11.5, color:'var(--ink-500)', marginTop:6}}>Dates et frais de consultation se modifient via « Modifier » sur la carte « Informations clés ».</div>
          </div>

          <div>
            <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:6}}>
              <label className="eyebrow" style={{display:'block'}}>Adresse du chantier</label>
              {dossier.client?.adresse && (
                <button type="button" onClick={() => set('adresse_chantier', dossier.client.adresse)}
                  className="btn btn-ghost" style={{fontSize:11, padding:'2px 8px'}}>Reprendre l&apos;adresse du client</button>
              )}
            </div>
            <input type="text" className="input" value={dossier.adresse_chantier || ''} onChange={e => set('adresse_chantier', e.target.value)}
              placeholder="Adresse du chantier" style={{height:40, width:'100%'}}/>
          </div>

          <div>
            <label className="eyebrow" style={{display:'block', marginBottom:6}}>Descriptif</label>
            <textarea className="input" value={dossier.description || ''} onChange={e => set('description', e.target.value)}
              rows={4} placeholder="Décrivez les travaux envisagés, le contexte du projet…"
              style={{width:'100%', padding:'10px 12px', lineHeight:1.5, resize:'vertical'}}/>
          </div>

          {!referentEstAdmin && profile?.parts_agente_disponibles?.length > 1 && (
            <div style={{paddingTop:14, borderTop:'1px solid var(--ink-100)'}}>
              <label className="eyebrow" style={{display:'block', marginBottom:8}}>Répartition commission (agent / Société)</label>
              <div style={{display:'flex', gap:6, flexWrap:'wrap'}}>
                {profile.parts_agente_disponibles.map(pct => {
                  const pctFloat = parseFloat(pct)
                  const active = Math.round((dossier.part_agente ?? 0.5) * 100) === Math.round(pctFloat * 100)
                  return (
                    <button key={pct} type="button" onClick={() => set('part_agente', pctFloat)}
                      className="row-hover"
                      style={{
                        fontSize:12, padding:'6px 12px', borderRadius:99,
                        border:'1px solid', borderColor: active ? '#6366f1' : 'var(--ink-200)',
                        background: active ? '#eef2ff' : '#fff',
                        color: active ? 'var(--ink-900)' : 'var(--ink-600)',
                        fontWeight:600, cursor:'pointer',
                      }}>
                      {Math.round(pctFloat * 100)} / {Math.round((1 - pctFloat) * 100)}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        {/* Apporteur (coût sortant) — visible si le client a un apporteur */}
        {client?.apporteur_affaires && (
          <div className="card" style={{padding:24}}>
            <div style={{display:'flex', justifyContent:'space-between', alignItems:'flex-start', gap:12, flexWrap:'wrap'}}>
              <div style={{minWidth:0}}>
                <h2 className="page" style={{fontSize:15, marginBottom:4}}>
                  Apporteur{client.apporteur_nom ? ` · ${client.apporteur_nom}` : ''} <span style={{color:'var(--ink-500)', fontWeight:400, fontSize:13}}>(coût)</span>
                </h2>
                <div style={{fontSize:12, color:'var(--ink-500)'}}>
                  {(() => {
                    // Le taux qui S'APPLIQUE est celui du chantier ; à défaut, celui du client.
                    const tauxEffectif = dossier.apporteur_pourcentage ?? client.apporteur_pourcentage
                    const base = client.apporteur_base === 'honoraires' ? 'sur les honoraires'
                      : client.apporteur_base === 'total_chantier' ? 'sur total chantier HT'
                      : 'par devis signé'
                    return tauxEffectif != null && tauxEffectif !== ''
                      ? <>{parseFloat(tauxEffectif)} % · {base}
                          {dossier.apporteur_pourcentage != null && <span style={{color:'var(--ink-400)'}}> · propre à ce chantier</span>}</>
                      : <span style={{color:'#b45309'}}>taux à définir, coût non calculé</span>
                  })()}
                </div>
              </div>
              <label style={{display:'flex', alignItems:'center', gap:8, cursor:'pointer'}}>
                <input type="checkbox"
                  checked={dossier.apporteur_actif || false}
                  onChange={async e => {
                    const v = e.target.checked
                    const ancien = dossier.apporteur_actif
                    set('apporteur_actif', v)
                    const { error } = await supabase.from('dossiers').update({ apporteur_actif: v }).eq('id', id)
                    if (error) { setErreur(erreurAffichable(error)); set('apporteur_actif', ancien) }
                  }}
                  style={{width:14, height:14, accentColor:'#4f46e5'}} />
                <span style={{fontSize:13, fontWeight:600, color: dossier.apporteur_actif ? 'var(--ink-900)' : 'var(--ink-500)'}}>
                  {dossier.apporteur_actif ? 'Appliqué à ce chantier' : 'Appliquer à ce chantier'}
                </span>
              </label>
            </div>

            {/* ── Taux de CE chantier ────────────────────────────────────────
                Les paliers dépendent du montant des travaux : le même apporteur
                n'est pas rémunéré pareil sur un chantier à 15 000 € et un à
                120 000 €. Le taux du client ne pouvait pas exprimer ça.
                La grille PROPOSE, elle n'impose pas — le bonus « locaux
                professionnels » se décide au cas par cas, en regardant le local. */}
            {dossier.apporteur_actif && (() => {
              const totalTTC = totalDevisTTCSignes
              const propose = tauxSelonGrille(grilleApporteur, totalTTC)
              const phrase = expliquerGrille(grilleApporteur, totalTTC)
              const valeur = dossier.apporteur_pourcentage ?? ''
              return (
                <div style={{marginTop:16, paddingTop:16, borderTop:'1px solid var(--ink-100)', display:'flex', flexDirection:'column', gap:8}}>
                  <div style={{display:'flex', alignItems:'center', gap:10, flexWrap:'wrap'}}>
                    <span style={{fontSize:12.5, color:'var(--ink-700)', fontWeight:600}}>Taux pour ce chantier</span>
                    <input type="number" step="0.1" min="0" max="100" className="input"
                      value={valeur}
                      placeholder={client.apporteur_pourcentage != null ? String(parseFloat(client.apporteur_pourcentage)) : '—'}
                      onChange={e => set('apporteur_pourcentage', e.target.value === '' ? null : e.target.value)}
                      onBlur={async e => {
                        const brut = e.target.value
                        const v = brut === '' ? null : parseFloat(brut)
                        if (v !== null && (!Number.isFinite(v) || v < 0 || v > 100)) {
                          setErreur('Le taux apporteur doit être un nombre entre 0 et 100.')
                          set('apporteur_pourcentage', null)
                          return
                        }
                        const { error } = await supabase.from('dossiers')
                          .update({ apporteur_pourcentage: v }).eq('id', id)
                        if (error) setErreur(erreurAffichable(error))
                        else setSucces('Taux apporteur enregistré ✓')
                      }}
                      style={{width:88, height:32, fontSize:13, textAlign:'right'}} />
                    <span style={{fontSize:12.5, color:'var(--ink-500)'}}>%</span>
                    {propose != null && String(valeur) !== String(propose.taux) && (
                      <button className="btn btn-ghost" style={{fontSize:12, padding:'4px 10px'}}
                        onClick={async () => {
                          set('apporteur_pourcentage', propose.taux)
                          const { error } = await supabase.from('dossiers')
                            .update({ apporteur_pourcentage: propose.taux }).eq('id', id)
                          if (error) setErreur(erreurAffichable(error))
                          else setSucces('Taux de la grille appliqué ✓')
                        }}>
                        Appliquer {propose.taux} %
                      </button>
                    )}
                  </div>
                  {phrase && (
                    <div style={{fontSize:12, color:'var(--ink-500)'}}>
                      {phrase} Total des devis signés : <span className="tnum">{fmt(totalTTC)}</span> TTC.
                    </div>
                  )}
                  <div style={{fontSize:11.5, color:'var(--ink-400)'}}>
                    Laisser vide pour utiliser le taux du client. Un bonus (locaux
                    professionnels…) se saisit directement dans le taux.
                  </div>
                </div>
              )
            })()}
          </div>
        )}

        {/* Convertir typologie (courtage ↔ amo) */}
        {(dossier.typologie === 'courtage' || dossier.typologie === 'amo') && (
          <div className="card" style={{padding:24}}>
            <h2 className="page" style={{fontSize:15, marginBottom:8}}>Convertir la typologie</h2>
            <p style={{fontSize:12, color:'var(--ink-500)', marginTop:0, marginBottom:14, lineHeight:1.5}}>
              {dossier.typologie === 'courtage'
                ? "Convertir en AMO pour ajouter des honoraires AMO (acompte + solde) en plus du courtage."
                : "Convertir en Courtage pour revenir à une facturation simple (honoraires de courtage uniquement)."}
            </p>
            <button onClick={dossier.typologie === 'courtage' ? convertirEnAMO : convertirEnCourtage}
              disabled={saving} className="btn btn-ghost"
              style={{fontSize:12.5, borderColor:'var(--warn)', color:'#a16207'}}>
              {dossier.typologie === 'courtage' ? '→ Convertir en AMO' : '→ Convertir en Courtage'}
            </button>
          </div>
        )}

        {/* Bascule ESTIMO → chantier (Courtage ou AMO) */}
        {dossier.typologie === 'estimo' && (
          <div className="card" style={{padding:24}}>
            <h2 className="page" style={{fontSize:15, marginBottom:8}}>Basculer en chantier</h2>
            <p style={{fontSize:12, color:'var(--ink-500)', marginTop:0, marginBottom:14, lineHeight:1.5}}>
              Transformer cet ESTIMO en chantier. Le dossier reçoit une nouvelle référence CT/AM, le montant ESTIMO
              devient le frais de consultation du dossier (tracé « ESTIMO », déductible ou non des honoraires
              selon les réglages), et le document d’estimation reste dans les documents.
            </p>
            <div style={{display:'flex', gap:10, flexWrap:'wrap'}}>
              <button onClick={() => convertirEstimoEnChantier('courtage')} disabled={saving} className="btn btn-ghost"
                style={{fontSize:12.5, borderColor:'var(--warn)', color:'#a16207'}}>
                → Basculer en Courtage
              </button>
              <button onClick={() => convertirEstimoEnChantier('amo')} disabled={saving} className="btn btn-ghost"
                style={{fontSize:12.5, borderColor:'var(--warn)', color:'#a16207'}}>
                → Basculer en AMO
              </button>
            </div>
          </div>
        )}

        {/* Zone dangereuse */}
        <div className="card" style={{padding:24, borderColor:'rgba(239,68,68,0.2)'}}>
          <h2 className="page" style={{fontSize:15, marginBottom:8, color:'#b91c1c'}}>Zone dangereuse</h2>
          <div style={{display:'flex', alignItems:'center', justifyContent:'space-between', gap:12, flexWrap:'wrap'}}>
            <div>
              <div style={{fontSize:13, fontWeight:600, color:'var(--ink-900)', marginBottom:2}}>Supprimer définitivement ce chantier</div>
              <div style={{fontSize:12, color:'var(--ink-500)'}}>Cette action est irréversible — supprime le dossier et toutes ses données ({ENTITES_CHANTIER}).</div>
            </div>
            <button onClick={supprimerChantier} disabled={saving} className="btn btn-ghost"
              style={{fontSize:12.5, color:'#b91c1c', borderColor:'rgba(239,68,68,0.3)'}}>
              Supprimer le chantier
            </button>
          </div>
        </div>

      </div>
        </ModalShell>
      )}

      {/* ── DEVIS & ARTISANS ── */}
      {onglet === 'devis' && (
      <div style={{display:'flex',flexDirection:'column',gap:16}}>

        {/* Devis artisans */}
        <div className="card" style={{padding:0, overflow:'hidden'}}>
          <div style={{padding:'14px 22px', borderBottom:'1px solid var(--ink-200)', display:'flex',justifyContent:'space-between',alignItems:'center'}}>
            <div>
              <h2 className="page" style={{fontSize:16}}>Devis du chantier</h2>
              <div className="eyebrow" style={{marginTop:4}}>{devis.length} devis · {devisSignes.length} signés</div>
            </div>
            <button onClick={() => setDevisModal({ open: true, devis: null })}
              className="btn btn-primary" style={{fontSize:12.5}}>
              + Ajouter un devis
            </button>
          </div>


          {devis.length === 0 ? (
            <div style={{padding:40, textAlign:'center', color:'var(--ink-500)', fontSize:13}}>Aucun devis pour le moment</div>
          ) : (
            <div style={{display:'flex', flexDirection:'column'}}>
              {devis.map((d, idx) => {
                const expanded = devisExpanded.has(d.id)
                const finAc = calculateDevisFinance(d, dossier)
                return (
                  <div key={d.id} style={{padding:'18px 22px', borderTop: idx === 0 ? 'none' : '1px solid var(--ink-100)'}}>

                    {/* En-tête replié — nom+métier | montant HT + com. | statut | chevron */}
                    <div className="devis-head" onClick={() => toggleDevisExpand(d.id)}>
                      <div className="devis-head-main">
                        <div className="devis-ico"><HammerIcon/></div>
                        <div style={{minWidth:0}}>
                          <div className="devis-name">
                            <span style={{fontSize:14, fontWeight:700, color:'var(--ink-900)'}}>{d.artisan?.entreprise || '—'}</span>
                            {d.artisan?.metier && <span style={{fontSize:11.5, color:'var(--ink-500)'}}>· {d.artisan.metier}</span>}
                          </div>
                          {(d.notes || (d.date_signature && d.statut === 'accepte')) && (
                            <div className="devis-sub">
                              {d.notes && <span className="clip-1" style={{fontStyle:'italic', minWidth:0}}>{d.notes}</span>}
                              {d.date_signature && d.statut === 'accepte' && (
                                <span>Signé le {new Date(d.date_signature).toLocaleDateString('fr-FR')}</span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="devis-amount">
                        {d.montant_ht > 0 && <div className="devis-amount-ht tnum">{fmt(d.montant_ht)} <span className="devis-amount-unit">HT</span></div>}
                        {d.commission_pourcentage > 0 && (
                          <div className="devis-amount-com">
                            <strong style={{color:'var(--ink-900)'}}>Com. {(d.commission_pourcentage * 100).toFixed(1)}%</strong>{' → '}<span className="tnum">{fmt(finAc.comHT)}</span> HT
                          </div>
                        )}
                      </div>
                      <div className="devis-badge">
                        {d.statut === 'accepte'    && <Badge tone="ok">Signé</Badge>}
                        {d.statut === 'recu'       && <Badge tone="info">Reçu</Badge>}
                        {d.statut === 'a_modifier' && <Badge tone="warn">À modifier</Badge>}
                        {d.statut === 'refuse'     && <Badge tone="bad">Refusé</Badge>}
                        {d.statut === 'en_attente' && <Badge tone="mute">En attente</Badge>}
                      </div>
                      <button onClick={(e) => { e.stopPropagation(); toggleDevisExpand(d.id) }}
                        className="btn btn-ghost devis-chevron" title={expanded ? 'Masquer les détails' : 'Voir les détails'}>
                        <span style={{display:'inline-block', fontSize:11, lineHeight:1, transition:'transform 200ms', transform: expanded ? 'rotate(180deg)' : 'none'}}>▼</span>
                      </button>
                    </div>

                    {/* Détails dépliable */}
                    {expanded && (
                    <div className="devis-detail">

                    {/* 1 — Barre d'actions */}
                    <div className="devis-actions">
                      <div className="devis-actions-left">
                        <span style={{fontSize:11.5, color:'var(--ink-500)'}}>Ordre</span>
                        <button onClick={() => deplacerDevis(d.id, 'up')} disabled={idx === 0}
                          className="btn btn-ghost" style={{padding:'2px 8px', fontSize:11}}>▲</button>
                        <button onClick={() => deplacerDevis(d.id, 'down')} disabled={idx === devis.length - 1}
                          className="btn btn-ghost" style={{padding:'2px 8px', fontSize:11}}>▼</button>
                        <button onClick={() => setDevisModal({ open: true, devis: d })}
                          className="btn btn-ghost" style={{fontSize:11.5}}>✎ Modifier</button>
                        {d.statut === 'accepte' && (
                          <button onClick={() => { setNouvIntervArtisanId(d.artisan_id); setModalCreerIntervOuvert(true) }}
                            className="btn btn-ghost" style={{fontSize:11.5, color:'#15803d'}}>📅 Planifier une intervention</button>
                        )}
                      </div>
                      <button onClick={() => supprimerDevis(d.id)} className="btn btn-ghost" style={{padding:'4px 10px', fontSize:11, color:'#b91c1c'}}>🗑 Supprimer</button>
                    </div>
                    {d.statut === 'accepte' && interventionsDossier.filter(i => i.artisan_id === d.artisan_id).length > 0 && (
                      <div style={{display:'flex', flexDirection:'column', gap:4}}>
                        {interventionsDossier.filter(i => i.artisan_id === d.artisan_id).map(i => (
                          <div key={i.id} style={{fontSize:11, color:'var(--ink-500)', display:'flex', alignItems:'center', gap:8}}>
                            <span>🔨</span>
                            {i.type_intervention === 'periode'
                              ? `${new Date(i.date_debut).toLocaleDateString('fr-FR')} → ${new Date(i.date_fin).toLocaleDateString('fr-FR')}`
                              : `${i.jours_specifiques?.length} jour(s)`}
                            {i.notes && <span style={{color:'var(--ink-500)'}}>— {i.notes}</span>}
                            <button onClick={() => { setInterventionEnEdition(i); setModalInterventionOuvert(true) }}
                              className="btn btn-ghost" style={{padding:'2px 6px', fontSize:11}} title="Modifier l'intervention">✎</button>
                            <button onClick={() => supprimerInterventionDossier(i.id)}
                              className="btn btn-ghost" style={{padding:'2px 6px', fontSize:11, color:'#b91c1c'}} title="Supprimer l'intervention">×</button>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* 2 — Statut cliquable */}
                    <div className="devis-statuts">
                      {['en_attente', 'recu', 'accepte', 'refuse', 'a_modifier'].map(st => {
                        const cfg = statutDevisConfig[st]
                        const active = d.statut === st
                        return (
                          <button key={st} onClick={() => changerStatutDevis(d.id, st)}
                            style={{
                              fontSize:11, fontWeight: active ? 700 : 600, padding:'4px 10px', borderRadius:99,
                              border:'1px solid', cursor:'pointer', transition:'all 150ms',
                              borderColor: active ? 'transparent' : 'var(--ink-200)',
                              background: active ? TONE_BG[cfg.tone] : 'transparent',
                              color: active ? TONE_FG[cfg.tone] : 'var(--ink-400)',
                            }}
                            onMouseEnter={e => { if (!active) e.currentTarget.style.borderColor = 'var(--ink-300)' }}
                            onMouseLeave={e => { if (!active) e.currentTarget.style.borderColor = 'var(--ink-200)' }}>
                            {cfg.label}
                          </button>
                        )
                      })}
                    </div>

                    {/* 3 — Infos côte à côte : Montants | Commission | Parts */}
                    <div className="devis-info-grid">
                      {/* Montants */}
                      <div className="devis-info-block">
                        <div className="devis-info-title">Montants</div>
                        {d.numero_devis && (
                          <div className="devis-kv"><span>N° du devis</span><span style={{fontWeight:600, color:'var(--ink-900)'}}>{d.numero_devis}</span></div>
                        )}
                        <div className="devis-kv"><span>Montant HT</span><span className="tnum" style={{fontWeight:600, color:'var(--ink-900)'}}>{d.montant_ht ? fmt(d.montant_ht) : '—'}</span></div>
                        <div className="devis-kv"><span>Montant TTC</span><span className="tnum" style={{fontWeight:600, color:'var(--ink-900)'}}>{d.montant_ttc ? fmt(d.montant_ttc) : '—'}</span></div>
                        <div className="devis-kv" style={{alignItems:'center'}}>
                          <span>Acompte</span>
                          <div style={{display:'flex', alignItems:'center', gap:8, flexWrap:'wrap', justifyContent:'flex-end'}}>
                            <select value={d.acompte_pourcentage ?? 30}
                              onChange={async e => {
                                const newVal = parseFloat(e.target.value)
                                if (newVal === 0 && (d.commission_pourcentage || 0) > 0 && d.artisan?.partenaire !== true) {
                                  if (!window.confirm('Attention, acompte 0 : la commission ne sera pas prélevée. Confirmer ?')) {
                                    await chargerDevis()
                                    return
                                  }
                                }
                                const { error } = await supabase.from('devis_artisans').update({ acompte_pourcentage: newVal }).eq('id', d.id)
                                if (error) { setErreur(erreurAffichable(error)); await chargerDevis(); return }
                                await chargerDevis()
                              }}
                              className="input" style={{height:26, fontSize:11, padding:'0 6px', minWidth:80}}>
                              <option value={30}>30%</option>
                              <option value={40}>40%</option>
                              <option value={-1}>Montant</option>
                              <option value={0}>Sans acompte</option>
                            </select>
                            {finAc.acompteMode === 'fixe' && (
                              <input type="number" step="0.01" placeholder="Montant TTC" defaultValue={d.acompte_montant_fixe || ''}
                                onBlur={async e => {
                                  const v = e.target.value !== '' && Number.isFinite(parseFloat(e.target.value)) ? parseFloat(e.target.value) : null
                                  const { error } = await supabase.from('devis_artisans').update({ acompte_montant_fixe: v }).eq('id', d.id)
                                  if (error) { setErreur(erreurAffichable(error)); await chargerDevis(); return }
                                  await chargerDevis()
                                }}
                                className="input" style={{width:96, height:26, fontSize:11, padding:'0 6px'}} />
                            )}
                            <span className="tnum" style={{fontSize:11, fontWeight:600, color:'var(--ink-900)'}}>
                              {fmt(finAc.acompte)} TTC
                            </span>
                          </div>
                        </div>
                        {d.date_signature && d.statut === 'accepte' && (
                          <div className="devis-kv"><span style={{color:'#15803d'}}>Signé le</span><span style={{fontWeight:600, color:'#15803d'}}>{new Date(d.date_signature).toLocaleDateString('fr-FR')}</span></div>
                        )}
                        {d.statut === 'accepte' && (() => {
                          const suiviAcompte = suiviFinancier.find(s => s.type_echeance === 'acompte_artisan' && s.devis_id === d.id)
                          const acomptePaye = suiviAcompte?.statut_client === 'regle'
                          const dateAcompte = suiviAcompte?.date_paiement
                          const artId = d.artisan_id || d.artisan?.id
                          return (
                            <AcompteClientPill
                              acomptePaye={acomptePaye}
                              dateAcompte={dateAcompte}
                              onSetPaid={date => setAcompteArtisanPaye(artId, true, date, d.id)}
                              onUnsetPaid={() => setAcompteArtisanPaye(artId, false, null, d.id)}
                              toneBg={TONE_BG}
                              toneFg={TONE_FG}
                            />
                          )
                        })()}
                      </div>
                      {/* Commission */}
                      <div className="devis-info-block">
                        <div className="devis-info-title">Commission</div>
                        <div className="devis-kv"><span>Taux</span><span className="tnum" style={{fontWeight:600, color:'var(--ink-900)'}}>{d.commission_pourcentage ? `${(d.commission_pourcentage * 100).toFixed(1)} %` : '—'}</span></div>
                        <div className="devis-kv"><span>Montant HT</span><span className="tnum" style={{fontWeight:600, color:'var(--ink-900)'}}>{fmt(finAc.comHT)}</span></div>
                        {!referentEstAdmin && (
                          <div className="devis-kv"><span>Répartition</span><span className="tnum" style={{fontWeight:600, color:'var(--ink-900)'}}>{`${Math.round((dossier.part_agente ?? 0.5) * 100)} / ${Math.round((1 - (dossier.part_agente ?? 0.5)) * 100)}`}</span></div>
                        )}
                      </div>
                      {/* Parts */}
                      {!referentEstAdmin && d.commission_pourcentage > 0 && (() => {
                        const finDevis = calculateDevisFinance(d, dossier)
                        return (
                          <div className="devis-info-block">
                            <div className="devis-info-title">Parts</div>
                            <div className="devis-kv"><span>{dossier.referente?.prenom || 'agent'}</span><span className="tnum" style={{fontWeight:600, color:'var(--ink-700)'}}>{fmt(finDevis.parts.agente)}</span></div>
                            <div className="devis-kv"><span>{prenomAdmin}</span><span className="tnum" style={{fontWeight:600, color:'var(--ink-700)'}}>{fmt(finDevis.parts.admin)}</span></div>
                          </div>
                        )
                      })()}
                    </div>

                    {/* Facturation artisan (acompte/solde, factures reçues) déplacée
                        dans l'onglet « Suivi financier ». */}

                    {/* 5 — Documents en grille */}
                    <div className="devis-docs">
                      {/* Devis artisan */}
                      <div className="devis-doc">
                        <span className="devis-doc-label">📄 Devis artisan</span>
                        <div className="devis-doc-act">
                          {d.devis_pdf_path ? (
                            <>
                              <button onClick={() => ouvrirDocument(d.devis_pdf_path, `Devis_${nomFichierClient(dossier)}_${d.artisan?.entreprise || 'artisan'}.pdf`)}
                                style={{fontSize:11, color:'var(--ink-900)', background:'none', border:'none', cursor:'pointer', textDecoration:'underline'}}>Voir PDF</button>
                              <label style={{fontSize:11, cursor: uploadingDoc === d.id + '_devis' ? 'wait' : 'pointer', color: uploadingDoc === d.id + '_devis' ? 'var(--ink-400)' : 'var(--ink-900)'}}>
                                {uploadingDoc === d.id + '_devis' ? 'Upload…' : 'Remplacer'}
                                <input type="file" accept=".pdf" style={{display:'none'}} disabled={uploadingDoc === d.id + '_devis'}
                                  onChange={e => uploadDevisPdf(d.id, e.target.files[0])} />
                              </label>
                              <button onClick={async () => {
                                if (!confirm('Supprimer le PDF du devis ?')) return
                                const { error: rmErr } = await supabase.storage.from('documents').remove([d.devis_pdf_path])
                                if (rmErr) console.error('Suppression PDF devis (non bloquant) :', rmErr.message)
                                const { error } = await supabase.from('devis_artisans').update({ devis_pdf_path: null }).eq('id', d.id)
                                if (error) { setErreur(erreurAffichable(error)); return }
                                await chargerDevis()
                                pousserDevisDrive(d.id)  // PDF retiré → met à jour/retire la copie Drive
                              }} style={{fontSize:11, color:'#b91c1c', background:'none', border:'none', cursor:'pointer'}}>Supprimer</button>
                            </>
                          ) : (
                            <label className="devis-doc-upload" style={{cursor: uploadingDoc === d.id + '_devis' ? 'wait' : 'pointer', color: uploadingDoc === d.id + '_devis' ? 'var(--ink-400)' : 'var(--ink-900)'}}>
                              {uploadingDoc === d.id + '_devis' ? 'Upload…' : '+ Uploader'}
                              <input type="file" accept=".pdf" style={{display:'none'}} disabled={uploadingDoc === d.id + '_devis'}
                                onChange={e => uploadDevisPdf(d.id, e.target.files[0])} />
                            </label>
                          )}
                        </div>
                      </div>
                      {/* Devis signé client */}
                      <div className="devis-doc">
                        <span className="devis-doc-label">📄 Devis signé client</span>
                        <div className="devis-doc-act">
                          {d.devis_signe_path ? (
                            <>
                              <button onClick={() => ouvrirDocument(d.devis_signe_path, `Devis_signe_${nomFichierClient(dossier)}_${d.artisan?.entreprise || 'artisan'}.pdf`)}
                                style={{fontSize:11, color:'var(--ink-900)', background:'none', border:'none', cursor:'pointer', textDecoration:'underline'}}>Voir PDF</button>
                              <button onClick={() => supprimerDevisSigne(d.id, d.devis_signe_path)}
                                style={{fontSize:11, color:'#b91c1c', background:'none', border:'none', cursor:'pointer'}}>Supprimer</button>
                            </>
                          ) : (
                            <label className="devis-doc-upload" style={{cursor: uploadingDoc === d.id ? 'wait' : 'pointer', color: uploadingDoc === d.id ? 'var(--ink-400)' : 'var(--ink-900)'}}>
                              {uploadingDoc === d.id ? 'Upload…' : '+ Uploader'}
                              <input type="file" accept=".pdf" style={{display:'none'}} disabled={uploadingDoc === d.id}
                                onChange={e => e.target.files[0] && uploadDevisSigne(d.id, e.target.files[0])} />
                            </label>
                          )}
                        </div>
                      </div>
                      {/* PV de réception : déplacé dans l'onglet Documents (section artisans). */}
                      {/* Factures artisan : déplacées dans l'onglet « Suivi financier ». */}
                      {/* Fiches techniques (tuile) */}
                      <div className="devis-doc">
                        <span className="devis-doc-label">🗂 Fiches techniques · {fichesTechChantier[d.artisan_id]?.length || 0}</span>
                        <div className="devis-doc-act">
                          <button onClick={() => setFichesPanelOuvert(fichesPanelOuvert === d.id ? null : d.id)}
                            style={{fontSize:11, color:'var(--ink-900)', background:'none', border:'none', cursor:'pointer', textDecoration:'underline'}}>
                            {fichesPanelOuvert === d.id ? 'Masquer' : 'Gérer'}
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Historique des versions (Phase 3) — v1/v2… + PDF + Restaurer */}
                    {versionsDevis[d.id]?.length > 0 && (
                      <div style={{marginTop:4, border:'1px solid var(--ink-100)', borderRadius:8, padding:'10px 12px', background:'var(--surface-2)'}}>
                        <div style={{fontSize:11, fontWeight:700, color:'var(--ink-500)', textTransform:'uppercase', letterSpacing:'0.05em', marginBottom:8}}>
                          🕓 Historique · {versionsDevis[d.id].length} version{versionsDevis[d.id].length > 1 ? 's' : ''}
                        </div>
                        <div style={{display:'flex', flexDirection:'column', gap:6}}>
                          {versionsDevis[d.id].map(v => (
                            <div key={v.id} style={{display:'flex', alignItems:'center', gap:10, fontSize:12, padding:'6px 8px', borderRadius:6,
                              background: v.est_courante ? 'rgba(99,102,241,0.08)' : 'transparent',
                              border: v.est_courante ? '1px solid rgba(99,102,241,0.25)' : '1px solid transparent'}}>
                              <span style={{fontWeight:700, color:'var(--ink-700)', minWidth:26}}>v{v.version_num}</span>
                              <span className="tnum" style={{fontWeight:600, color:'var(--ink-800)', minWidth:92}}>{fmt(v.montant_ttc || 0)} TTC</span>
                              <span style={{color:'var(--ink-500)', fontSize:11}}>{v.created_at ? new Date(v.created_at).toLocaleDateString('fr-FR', {day:'2-digit', month:'short', year:'2-digit'}) : ''}</span>
                              {v.est_courante && <span style={{fontSize:11, fontWeight:600, color:'var(--ink-900)', background:'rgba(99,102,241,0.12)', padding:'1px 7px', borderRadius:99}}>Courante</span>}
                              <div style={{marginLeft:'auto', display:'flex', gap:8, alignItems:'center'}}>
                                {v.devis_pdf_path && (
                                  <button onClick={() => ouvrirDocument(v.devis_pdf_path, `Devis_v${v.version_num}_${nomFichierClient(dossier)}_${d.artisan?.entreprise || 'artisan'}.pdf`)}
                                    style={{fontSize:11, color:'var(--ink-900)', background:'none', border:'none', cursor:'pointer', textDecoration:'underline'}}>PDF</button>
                                )}
                                {!v.est_courante && (
                                  <button onClick={() => restaurerVersion(d.id, v)}
                                    style={{fontSize:11, color:'#15803d', background:'none', border:'1px solid rgba(22,163,74,0.35)', borderRadius:6, padding:'2px 8px', cursor:'pointer'}}>Restaurer</button>
                                )}
                                {!v.est_courante && (
                                  <button onClick={() => supprimerVersion(d.id, v)} title="Supprimer cette version"
                                    style={{fontSize:11, color:'#b91c1c', background:'none', border:'none', cursor:'pointer'}}>Suppr.</button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {fichesPanelOuvert === d.id && (
                      <FichesTechPanel artisanId={d.artisan_id} dossierId={id} fichesCochees={fichesTechChantier[d.artisan_id] || []} onToggle={toggleFicheTech} onCreated={chargerFichesTechChantier} />
                    )}

                    </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}

        </div>

        {/* Dossier urbanisme (prestation partenaire) — paramétrage ; règlements dans Suivi financier. */}
        <PrestationUrbanismePanel
          dossierId={dossier.id}
          prestation={prestationUrba}
          artisans={artisans}
          partAgente={finDossier.settings.partAgente}
          setErreur={setErreur}
          onSaved={majPrestationUrba}
          fmt={fmt}
        />

        {/* Honoraires client (restylé tokens) */}
        {['courtage', 'amo'].includes(dossier.typologie) && totalDevisTTCRecus > 0 && (
          <div className="card" style={{padding:0, overflow:'hidden'}}>
            <div style={{padding:'14px 22px', borderBottom:'1px solid var(--ink-200)'}}>
              <h2 className="page" style={{fontSize:16}}>Honoraires client</h2>
              <div className="eyebrow" style={{marginTop:4}}>
                Calculés sur <span className="tnum" style={{color:'var(--ink-700)', fontWeight:600}}>{fmt(finDossier.honorairesPrevi.totalDevisTTCRecus)}</span> TTC (devis reçus + signés)
              </div>
            </div>
            <div className="hono-settings">
              <div className="hono-taux">
                <label style={{fontSize:11, fontWeight:600, color:'var(--ink-900)'}}>Taux courtage</label>
                <input
                  type="number" step="0.1" min="0" max="20"
                  value={(dossier.taux_courtage ?? COURTAGE_STANDARD) * 100}
                  onFocus={() => { tauxAvantEditRef.current.taux_courtage = dossier.taux_courtage }}
                  onChange={e => set('taux_courtage', parseFloat(e.target.value || 0) / 100)}
                  onBlur={e => persistTaux('taux_courtage', parseFloat(e.target.value || 0) / 100)}
                  onKeyDown={e => { if (e.key === 'Enter') e.target.blur() }}
                  className="input"
                  style={{width:78, height:32, fontSize:12, textAlign:'center', padding:'0 8px'}}
                />
                <span style={{fontSize:11, color:'var(--ink-500)'}}>%</span>
              </div>
              {dossier.typologie === 'amo' && (
                <div className="hono-taux">
                  <label style={{fontSize:11, fontWeight:600, color:'var(--ink-900)'}}>Taux AMO</label>
                  <input
                    type="number" step="0.1" min="0" max="20"
                    value={dossier.honoraires_amo_taux ?? AMO_STANDARD * 100}
                    onFocus={() => { tauxAvantEditRef.current.honoraires_amo_taux = dossier.honoraires_amo_taux }}
                    onChange={e => set('honoraires_amo_taux', parseFloat(e.target.value || 0))}
                    onBlur={e => persistTaux('honoraires_amo_taux', parseFloat(e.target.value || 0))}
                    onKeyDown={e => { if (e.key === 'Enter') e.target.blur() }}
                    className="input"
                    style={{width:78, height:32, fontSize:12, textAlign:'center', padding:'0 8px'}}
                  />
                  <span style={{fontSize:11, color:'var(--ink-500)'}}>%</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Récapitulatif chantier (restylé tokens, déplacé depuis Finance) */}
        {/* Récapitulatif des FORMULES d'honoraires (Courtage seul / +AMO) : seulement pour
            courtage/amo. MERAD n'a pas d'honoraires (sa rémunération = la commission artisan,
            visible dans les KPI « Commissions HT » et les lignes d'acompte débloqué). */}
        {devis.length > 0 && ['courtage', 'amo'].includes(dossier?.typologie) && (
          <div className="card" style={{padding:0, overflow:'hidden'}}>
            <div style={{padding:'14px 22px', borderBottom:'1px solid var(--ink-200)'}}>
              <h2 className="page" style={{fontSize:16}}>Récapitulatif chantier</h2>
              <div className="eyebrow" style={{marginTop:4}}>Totaux prévisionnel et signé · {devis.length} devis</div>
            </div>
            <div style={{padding:16, display:'flex', flexDirection:'column', gap:12}}>

              {(() => {
                // Bascule visuelle : le mode affiché retombe sur l'autre si le sien est vide.
                const recapAff = (recapMode === 'previsionnel' && devisRecus.length === 0) ? 'signe'
                  : (recapMode === 'signe' && devisSignes.length === 0) ? 'previsionnel'
                  : recapMode
                return (
                <>
                  {/* Bascule Prévisionnel / Signé */}
                  <div className="recap-toggle">
                    <button className={`recap-tab ${recapAff === 'previsionnel' ? 'active' : ''}`}
                      onClick={() => setRecapMode('previsionnel')}>Prévisionnel · {devisRecus.length} devis</button>
                    <button className={`recap-tab ${recapAff === 'signe' ? 'active' : ''}`}
                      onClick={() => setRecapMode('signe')}>Signé · {devisSignes.length} devis</button>
                  </div>

                  {/* 3 formules côte à côte */}
                  <div className="recap-grid">
                    {/* Colonne 1 — Courtage seul */}
                    {['courtage', 'amo'].includes(dossier?.typologie) && (
                      <div className="recap-col">
                        <div className="recap-col-head"><span>Courtage seul</span><span className="recap-col-pct">{tauxCourtagePct}%</span></div>
                        <div className="recap-kv"><span>Travaux TTC</span><span className="tnum">{recapAff === 'previsionnel' ? fmt(totalDevisTTCRecus) : fmt(totalDevisTTCSignes)}</span></div>
                        <div className="recap-kv"><span>Honoraires ({tauxCourtagePct}%)</span><span className="tnum">{recapAff === 'previsionnel' ? fmt(honorairesCourtagePrev) : fmt(honorairesCourtage)}</span></div>
                        {urbaFactureTTC > 0 && <div className="recap-kv"><span>Dossier urbanisme</span><span className="tnum">{fmt(urbaFactureTTC)}</span></div>}
                        <div className="recap-total"><span>Total chantier</span><span className="tnum recap-total-val">{recapAff === 'previsionnel' ? fmt(totalDevisTTCRecus + honorairesCourtagePrev + (fraisDansTotal ? fraisTTC : 0) + urbaFactureTTC) : fmt(totalDevisTTCSignes + honorairesCourtage + (fraisDansTotal ? fraisTTC : 0) + urbaFactureTTC)}</span></div>
                      </div>
                    )}
                    {/* Colonne 2 — + AMO plein tarif (15%) */}
                    {dossier.typologie === 'amo' && (
                      <div className="recap-col">
                        <div className="recap-col-head"><span>+ AMO plein tarif</span><span className="recap-col-pct">15%</span></div>
                        <div className="recap-kv"><span>Travaux TTC</span><span className="tnum">{recapAff === 'previsionnel' ? fmt(totalDevisTTCRecus) : fmt(totalDevisTTCSignes)}</span></div>
                        <div className="recap-kv"><span>Honoraires (15%)</span><span className="tnum">{recapAff === 'previsionnel' ? fmt(finDossier.honorairesPrevi.standard.totalTTC) : fmt(finDossier.honoraires.standard.totalTTC)}</span></div>
                        {urbaStdTTC > 0 && <div className="recap-kv"><span>Dossier urbanisme</span><span className="tnum">{fmt(urbaStdTTC)}</span></div>}
                        <div className="recap-total"><span>Total chantier</span><span className="tnum recap-total-val">{recapAff === 'previsionnel' ? fmt(totalDevisTTCRecus + finDossier.honorairesPrevi.standard.totalTTC + (fraisDansTotal ? fraisTTC : 0) + urbaStdTTC) : fmt(totalDevisTTCSignes + finDossier.honoraires.standard.totalTTC + (fraisDansTotal ? fraisTTC : 0) + urbaStdTTC)}</span></div>
                      </div>
                    )}
                    {/* Colonne 3 — + AMO remisé */}
                    {dossier.typologie === 'amo' && (tauxAmoPct !== AMO_STANDARD * 100 || urbaOffertTTC > 0) && (
                      <div className="recap-col recap-col-remise">
                        <div className="recap-col-head"><span>+ AMO remisé</span><span className="recap-col-pct">{parseFloat((tauxCourtagePct + tauxAmoPct).toFixed(1))}%</span></div>
                        <div className="recap-kv"><span>Travaux TTC</span><span className="tnum">{recapAff === 'previsionnel' ? fmt(totalDevisTTCRecus) : fmt(totalDevisTTCSignes)}</span></div>
                        <div className="recap-kv"><span>Honoraires ({parseFloat((tauxCourtagePct + tauxAmoPct).toFixed(1))}%)</span><span className="tnum">{recapAff === 'previsionnel' ? fmt(honorairesAMOPrev) : fmt(honorairesAMO)}</span></div>
                        {urbaFactureTTC > 0 && <div className="recap-kv"><span>Dossier urbanisme</span><span className="tnum">{fmt(urbaFactureTTC)}</span></div>}
                        <div className="recap-total"><span>Total chantier</span><span className="tnum recap-total-val">{recapAff === 'previsionnel' ? fmt(totalDevisTTCRecus + honorairesAMOPrev + (fraisDansTotal ? fraisTTC : 0) + urbaFactureTTC) : fmt(totalDevisTTCSignes + honorairesAMO + (fraisDansTotal ? fraisTTC : 0) + urbaFactureTTC)}</span></div>
                      </div>
                    )}
                  </div>
                  {fraisDansTotal && (
                    <div style={{marginTop:2, fontSize:11, color:'var(--ink-500)', textAlign:'right'}}>
                      dont frais consultation {fmt(fraisTTC)}
                    </div>
                  )}
                </>
                )
              })()}
            </div>
          </div>
        )}

      </div>
      )}

      {/* ── SUIVI FINANCIER (maquette : KPI gains + Échéances) ── */}
      {onglet === 'finance' && (() => {
        const fin = finDossier

        // Frais de consultation — comptés en réel dès qu'ils sont ENCAISSÉS :
        //  - statut 'regle' (facturés et réglés, défini dans les réglages), OU
        //  - la ligne de suivi frais est marquée reçue (case cochée) — cas 'rembourse'
        //    (frais payés d'avance, déduits du courtage par finance.js). Jamais 'offerts'.
        const fraisOfferts     = dossier?.frais_statut === 'offerts'
        const fraisRecu        = !fraisOfferts && (dossier?.frais_statut === 'regle' || suiviFrais?.statut_client === 'regle')
        const fraisHTReal      = fraisRecu ? fin.frais.fraisHT : 0
        const fraisNet         = fraisRecu ? fin.frais.net : 0
        const fraisRoyalties   = fraisRecu ? fin.frais.royalties : 0
        const fraisAgente      = fraisRecu ? fin.frais.parts.agente : 0
        const fraisAdmin       = fraisRecu ? fin.frais.parts.admin : 0

        // Commissions — comptées uniquement si l'encaissement est confirmé
        // (statut_illico='recu'), y compris paiement direct : ce flag est un routage de
        // paiement, pas un apporteur d'affaires → la commission n'est PAS acquise dès la
        // signature, mais quand la case « Paiement direct » est cochée.
        const comDebloque = (fin.commissions?.devis || []).filter(dv => {
          if (dv.refused) return false
          const sf = suiviFinancier.find(s => s.type_echeance === 'acompte_artisan' && s.devis_id === dv.id)
          return sf?.statut_illico === 'recu'
        })
        const comHTReal        = comDebloque.reduce((s, d) => s + d.comHT, 0)
        const comRoyalties     = comDebloque.reduce((s, d) => s + d.royaltiesType2, 0)
        const comNet           = comDebloque.reduce((s, d) => s + d.netCom, 0)
        const comAgente        = comDebloque.reduce((s, d) => s + d.parts.agente, 0)
        const comAdmin         = comDebloque.reduce((s, d) => s + d.parts.admin, 0)

        // Honoraires — comptés par composant seulement si réglé (courtage / AMO solde)
        // Courtage : montant figé + suppléments TS encaissés (courtR, ci-dessous).
        const amoSoldeRegle    = suiviSoldeAMO?.statut_client === 'regle'
        // Cohabitation solde AMO échelonné : Σ tranches si présentes, sinon gate
        // tout-ou-rien actuel (branches else laissées verbatim).
        const soldeAmoR        = calculateSoldeAmoReel({ ...dossier, devis_artisans: devis, suivi_financier: suiviFinancier })
        const courtR           = calculateCourtageReel({ ...dossier, devis_artisans: devis, suivi_financier: suiviFinancier })
        const honRoyalties     = courtR.recognizedRoyalties + (soldeAmoR.hasTranches ? soldeAmoR.recognizedRoyalties : (amoSoldeRegle ? fin.honoraires.soldeAmo.royalties : 0))
        const honAgente        = courtR.parts.agente + (soldeAmoR.hasTranches ? soldeAmoR.parts.agente : (amoSoldeRegle ? fin.honoraires.soldeAmo.parts.agente : 0))
        const honAdmin         = courtR.parts.admin + (soldeAmoR.hasTranches ? soldeAmoR.parts.admin : (amoSoldeRegle ? fin.honoraires.soldeAmo.parts.admin : 0))

        // Réel = somme des flux réellement comptés ; net déduit du coût apporteur RÉEL (acomptes débloqués)
        const royaltiesTotal   = fraisRoyalties + honRoyalties + comRoyalties
        const gainAgente       = fraisAgente + honAgente + comAgente - fin.apporteur.partsReel.agente
        const gainAdmin        = fraisAdmin  + honAdmin  + comAdmin  - fin.apporteur.partsReel.admin
        const totalNet         = gainAgente + gainAdmin
        const partAgenteCfg    = fin.settings.partAgente
        const fmtD = (date) => date ? new Date(date).toLocaleDateString('fr-FR', { day:'2-digit', month:'short' }) : null

        // ── Rendu d'une facture artisan (ligne compacte) — réutilisé pour l'acompte
        //    (sous « Acompte client ») et pour les autres factures. ──
        const ligneFacture = (f) => (
          <div key={f.id} style={{background:'var(--surface-2)', borderRadius:8, padding:'var(--space-3)', display:'flex', flexDirection:'column', gap:'var(--space-2)'}}>
            <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', gap:'var(--space-3)', flexWrap:'wrap'}}>
              <span style={{fontSize:'var(--text-xs)', fontWeight:600, color:'var(--ink-700)'}}>
                {f.libelle || 'Facture'} — <span className="tnum">{fmt(f.montant_ttc || 0)}</span> TTC
              </span>
              <div style={{display:'flex', alignItems:'center', gap:'var(--space-3)'}}>
                {/* Date de paiement : même visuel que les EcheanceRow (date pointillée
                    cliquable → DateConfirm ✓/✕, « ＋ date » si rien). */}
                <FactureDatePill date={f.date_paiement} onSet={d => majDateFacture(f.id, d)} fmtDateFn={fmtD} />
                <button onClick={() => toggleStatutFacture(f.id, f.statut)}
                  style={{
                    fontSize:'var(--text-xs)', padding:'2px 10px', borderRadius:99, fontWeight:700, border:'none', cursor:'pointer',
                    background: f.statut === 'paye' ? TONE_BG.ok : TONE_BG.warn,
                    color: f.statut === 'paye' ? TONE_FG.ok : TONE_FG.warn,
                  }}>
                  {f.statut === 'paye' ? '✓ Payé' : '⏳ En attente'}
                </button>
                <button onClick={() => supprimerFactureArtisan(f.id, f.pdf_path)}
                  style={{fontSize:'var(--text-md)', color:'var(--ink-500)', background:'none', border:'none', cursor:'pointer', padding:'0 4px'}}
                  onMouseEnter={e => { e.currentTarget.style.color = 'var(--bad-strong)' }}
                  onMouseLeave={e => { e.currentTarget.style.color = 'var(--ink-400)' }}>✕</button>
              </div>
            </div>
            <div style={{display:'flex', alignItems:'center', gap:'var(--space-3)'}}>
              {f.pdf_path ? (
                <button onClick={() => ouvrirDocument(f.pdf_path, `Facture_${nomFichierClient(dossier)}_${(f.libelle || '').replace(/[^\w-]+/g, '_')}.pdf`)}
                  style={{fontSize:'var(--text-xs)', color:'var(--ink-900)', background:'none', border:'none', cursor:'pointer', textDecoration:'underline'}}>📄 Voir PDF</button>
              ) : (
                <label style={{
                  fontSize:'var(--text-xs)', cursor: uploadingFacturePdf === f.id ? 'wait' : 'pointer',
                  padding:'2px 8px', borderRadius:6, border:'1px solid',
                  color: uploadingFacturePdf === f.id ? 'var(--ink-400)' : 'var(--ink-900)',
                  borderColor: uploadingFacturePdf === f.id ? 'var(--ink-200)' : '#c7d2fe',
                }}>
                  {uploadingFacturePdf === f.id ? 'Upload…' : '+ PDF'}
                  <input type="file" accept=".pdf" style={{display:'none'}} disabled={uploadingFacturePdf === f.id}
                    onChange={e => e.target.files[0] && uploadFacturePdf(f.id, e.target.files[0])} />
                </label>
              )}
            </div>
          </div>
        )

        // Emplacement PDF d'une facture d'honoraire (1 par ligne), même visuel « Voir PDF /
        // + PDF » que les factures artisans. `cle` = 'courtage' | id de tranche solde AMO.
        const honoPdfSlot = (cle) => {
          const hf = honorairesFactures.find(h => h.cle === cle)
          return (
            <div style={{display:'flex', alignItems:'center', gap:'var(--space-3)', padding:'2px 14px 4px'}}>
              {hf?.pdf_path ? (
                <>
                  <button onClick={() => ouvrirDocument(hf.pdf_path, hf.nom || `Facture_honoraires_${nomFichierClient(dossier)}.pdf`)}
                    style={{fontSize:'var(--text-xs)', color:'var(--ink-900)', background:'none', border:'none', cursor:'pointer', textDecoration:'underline'}}>📄 Voir facture</button>
                  <button onClick={() => supprimerHonoFacture(hf)}
                    title="Retirer le PDF"
                    style={{fontSize:'var(--text-md)', color:'var(--ink-500)', background:'none', border:'none', cursor:'pointer', padding:'0 4px'}}
                    onMouseEnter={e => { e.currentTarget.style.color = 'var(--bad-strong)' }}
                    onMouseLeave={e => { e.currentTarget.style.color = 'var(--ink-500)' }}>✕</button>
                </>
              ) : (
                <label style={{
                  fontSize:'var(--text-xs)', cursor: uploadingHonoFacture === cle ? 'wait' : 'pointer',
                  padding:'2px 8px', borderRadius:6, border:'1px solid',
                  color: uploadingHonoFacture === cle ? 'var(--ink-400)' : 'var(--ink-900)',
                  borderColor: uploadingHonoFacture === cle ? 'var(--ink-200)' : '#c7d2fe',
                }}>
                  {uploadingHonoFacture === cle ? 'Upload…' : '+ Facture PDF'}
                  <input type="file" accept=".pdf" style={{display:'none'}} disabled={uploadingHonoFacture === cle}
                    onChange={e => e.target.files[0] && uploadHonoFacture(cle, e.target.files[0])} />
                </label>
              )}
            </div>
          )
        }

        // Bouton qui ouvre le formulaire d'ajout PRÉ-REMPLI (acompte / solde / autre).
        // `primary` = action forte (Facturer le solde) : bouton plein bleu, dominant.
        // Sinon = ajout secondaire : lien discret, pour ne pas concurrencer l'action.
        const boutonFacturer = (dv, libelle, montant, texte, primary = false) => (
          <button onClick={() => {
            setAjouterFacture(dv.id)
            setNouvelleFacture({ montant_ttc: montant > 0 ? montant.toFixed(2) : '', date_paiement: '', date_echeance: '', statut: 'en_attente', fichier: null, libelle, libelle_autre: '' })
          }}
            style={primary
              ? {fontSize:'var(--text-xs)', fontWeight:700, color:'#fff', border:'1px solid #4f46e5', padding:'var(--space-2) var(--space-6)', borderRadius:6, background:'#4f46e5', cursor:'pointer', alignSelf:'flex-start'}
              : {fontSize:'var(--text-xs)', color:'var(--ink-600)', border:'none', padding:'var(--space-1) var(--space-2)', borderRadius:6, background:'transparent', cursor:'pointer', alignSelf:'flex-start', textDecoration:'underline'}}>
            {texte}
          </button>
        )

        // Formulaire d'ajout d'une facture (montant, date, libellé, statut, PDF).
        const renderFormFacture = (dv, finDv) => (
          <div style={{border:'1px solid var(--ok-border)', background:'var(--ok-bg)', borderRadius:10, padding:'var(--space-5)', display:'flex', flexDirection:'column', gap:'var(--space-3)'}}>
            <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:'var(--space-3)'}}>
              <ModalField label="Montant TTC (€)" required>
                <input type="number" step="0.01" className="input" value={nouvelleFacture.montant_ttc}
                  onChange={e => setNouvelleFacture(f => ({ ...f, montant_ttc: e.target.value }))}
                  style={{height:32, padding:'0 10px', fontSize:'var(--text-sm)'}} />
              </ModalField>
              <ModalField label="Date de paiement">
                <input type="date" className="input" value={nouvelleFacture.date_paiement}
                  onChange={e => setNouvelleFacture(f => ({ ...f, date_paiement: e.target.value }))}
                  style={{height:32, padding:'0 10px', fontSize:'var(--text-sm)'}} />
              </ModalField>
            </div>
            <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:'var(--space-3)'}}>
              {/* L'ÉCHÉANCE COMMANDE LA RELANCE, et rien d'autre. Laissée vide, la facture
                  ne sera jamais relancée automatiquement : on ne réclame pas d'argent sur
                  une date inventée. C'est un choix explicite, pas un oubli du logiciel. */}
              <ModalField label="Échéance (déclenche la relance)">
                <input type="date" className="input" value={nouvelleFacture.date_echeance || ''}
                  onChange={e => setNouvelleFacture(f => ({ ...f, date_echeance: e.target.value }))}
                  style={{height:32, padding:'0 10px', fontSize:'var(--text-sm)'}} />
              </ModalField>
            </div>
            <ModalField label="Libellé">
              <select value={nouvelleFacture.libelle}
                onChange={e => {
                  const libelle = e.target.value
                  setNouvelleFacture(f => {
                    const next = { ...f, libelle, libelle_autre: '' }
                    if (libelle === 'Facture acompte' && finDv.acompte > 0) next.montant_ttc = finDv.acompte.toFixed(2)
                    return next
                  })
                }}
                className="input" style={{height:32, padding:'0 10px', fontSize:'var(--text-sm)'}}>
                <option value="Facture acompte">Facture acompte</option>
                <option value="Facture de situation">Facture de situation</option>
                <option value="Facture solde">Facture solde</option>
                <option value="Autre">Autre (saisie libre)</option>
              </select>
              {nouvelleFacture.libelle === 'Autre' && (
                <input type="text" placeholder="Préciser le libellé"
                  value={nouvelleFacture.libelle_autre}
                  onChange={e => setNouvelleFacture(f => ({ ...f, libelle_autre: e.target.value }))}
                  className="input" style={{height:32, padding:'0 10px', fontSize:'var(--text-sm)', marginTop:'var(--space-2)'}} />
              )}
            </ModalField>
            <select value={nouvelleFacture.statut}
              onChange={e => setNouvelleFacture(f => ({ ...f, statut: e.target.value }))}
              className="input" style={{height:32, padding:'0 10px', fontSize:'var(--text-sm)'}}>
              <option value="en_attente">⏳ En attente</option>
              <option value="paye">✓ Payé</option>
            </select>
            <label style={{
              display:'inline-flex', alignItems:'center', gap:'var(--space-3)', fontSize:'var(--text-xs)', color:'var(--ink-600)',
              border:'1px solid var(--ink-200)', borderRadius:8, padding:'var(--space-2) var(--space-4)',
              cursor:'pointer', alignSelf:'flex-start', background:'var(--surface)',
            }}>
              {nouvelleFacture.fichier ? `✓ ${nouvelleFacture.fichier.name}` : '+ PDF facture (optionnel)'}
              <input type="file" accept=".pdf" style={{display:'none'}}
                onChange={e => setNouvelleFacture(f => ({ ...f, fichier: e.target.files[0] || null }))} />
            </label>
            <div style={{display:'flex', gap:'var(--space-3)'}}>
              <button onClick={() => setAjouterFacture(null)} className="btn btn-ghost" style={{flex:1, fontSize:'var(--text-sm)', justifyContent:'center'}}>Annuler</button>
              <button onClick={() => ajouterFactureArtisan(dv.id, dv.artisan_id)}
                disabled={!nouvelleFacture.montant_ttc}
                className="btn btn-primary" style={{flex:1, fontSize:'var(--text-sm)', justifyContent:'center', background:'var(--ok-strong)', borderColor:'var(--ok-strong)'}}>Enregistrer</button>
            </div>
          </div>
        )

        return (
        <div style={{display:'flex',flexDirection:'column',gap:18}}>

          {/* KPI grid : récap gains */}
          <div className="kpi-grid kpi-sm">
            <MiniKpi
              label="Frais consult. HT"
              value={fraisOfferts ? 'Offert' : fmt(fraisHTReal)}
              sub={fraisOfferts ? 'frais offerts' : `net ${fmt(fraisNet)}`}
              tone="brand"
            />
            <MiniKpi
              label="Commissions HT"
              value={fmt(comHTReal)}
              sub={`net ${fmt(comNet)}`}
              tone="brand"
            />
            <MiniKpi
              label="Royalties (5%)"
              value={fmt(royaltiesTotal)}
              sub="prélevées par illiCO France"
              tone="brand"
            />
            <MiniKpi
              label={referentEstAdmin ? 'Net franchisé' : 'Net total'}
              value={fmt(totalNet)}
              sub={partAgenteCfg > 0
                ? `Agente ${fmt(gainAgente)} · Société ${fmt(gainAdmin)}`
                : 'tout pour le franchisé'}
              tone="brand"
            />
          </div>

          {/* Échéances */}
          <div className="card" style={{padding:0, overflow:'hidden'}}>
            <div style={{padding:'14px 22px', borderBottom:'1px solid var(--ink-200)'}}>
              <h2 className="page" style={{fontSize:15}}>Échéances · suivi financier</h2>
              <div style={{marginTop:4, fontSize:12, color:'var(--ink-500)'}}>
                Coche au fur et à mesure des règlements et déclenchements
              </div>
            </div>
            {/* Deux blocs côte à côte : (A) par devis · (B) autres échéances */}
            <div className="suivi-grid">

              {/* ── BLOC A — PAR DEVIS ── */}
              <div className="suivi-bloc">
                <div className="suivi-bloc-title">Par devis</div>
                <div className="suivi-table">
                  {/* Pas de thead : chaque EcheanceRow porte son propre label
                      (« Acompte client » / « Acompte débloqué ») → en-tête de colonnes redondant. */}
                  {/* Acompte client + illiCO débloqué (par devis signé) */}
                  {devisSignes.map(dv => {
                    const artId = dv.artisan_id || dv.artisan?.id
                    const sf = suiviFinancier.find(s => s.type_echeance === 'acompte_artisan' && s.devis_id === dv.id)
                    const finDv = finByDevis[dv.id] || calculateDevisFinance(dv, dossier)
                    const acompteMontant = finDv.acompte
                    const comDevisHT = finDv.comHT
                    // Factures artisan de ce devis : acompte(s) sous « Acompte client »,
                    // le reste en « Autres factures ».
                    const factsDevis   = factures.filter(f => f.devis_id === dv.id)
                    const estAcompte   = (f) => (f.libelle || '').toLowerCase().includes('acompte')
                    const factsAcompte = factsDevis.filter(estAcompte)
                    const factsAutres  = factsDevis.filter(f => !estAcompte(f))
                    const totalFacture = factsDevis.reduce((s, f) => s + (Number(f.montant_ttc) || 0), 0)

                    // UN ACOMPTE ENCAISSÉ COMPTE COMME FACTURÉ (11/09).
                    //
                    // Deux définitions du mot « facturé » cohabitaient dans cet écran : le
                    // compteur ne comptait que les lignes factures_artisans, tandis que la
                    // facture de solde, elle, était saisie à la main à « devis − acompte ».
                    // Après chaque « Facturer le solde » il restait donc EXACTEMENT le montant
                    // de l'acompte — sur un acompte pourtant coché « Réglé ». Le formulaire
                    // pré-remplissait même le mauvais montant, d'où un calcul refait à la main
                    // à chaque facture.
                    //
                    // Règle retenue, dictée par le terrain : « des artisans ne nous fournissent
                    // pas toujours de facture, c'est pour ça que ça doit être compté ». Ce
                    // compteur mesure donc ce qui RESTE DÛ, pas le nombre de pièces reçues.
                    //
                    // On soustrait la part NON COUVERTE de l'acompte, jamais l'acompte entier :
                    // si l'artisan a bien émis sa facture d'acompte, elle est déjà dans
                    // totalFacture, et la déduire une seconde fois offrirait le montant deux
                    // fois. Le Math.max ramène ce cas à zéro.
                    // Le calcul lui-même vit dans finance.js, avec ses tests : c'est de
                    // l'argent, et une règle d'argent enfouie dans du JSX ne se vérifie pas.
                    const { reste: resteAFacturer, acompteNonFacture } = resteAFacturerDevis({
                      devisTTC: dv.montant_ttc,
                      totalFactureTTC: totalFacture,
                      totalFactAcompteTTC: factsAcompte.reduce((s, f) => s + (Number(f.montant_ttc) || 0), 0),
                      acompteTTC: acompteMontant,
                      acompteEncaisse: sf?.statut_client === 'regle',
                    })
                    const formOuvert   = ajouterFacture === dv.id
                    return (
                      <div key={`ech-${dv.id}`} className="suivi-devis-row">
                        {/* Nom de l'entreprise + référence du devis + montant TTC (10/09).
                            L'entreprise seule ne suffisait pas à identifier la ligne quand
                            un même artisan porte deux devis sur le chantier, ni à la
                            rapprocher du document papier. */}
                        <div className="suivi-devis-name">
                          <div>{dv.artisan?.entreprise || '—'}</div>
                          <div style={{fontSize:11.5, fontWeight:500, color:'var(--ink-500)', marginTop:2, display:'flex', gap:6, flexWrap:'wrap', alignItems:'baseline'}}>
                            {dv.numero_devis && <span>Devis n° {dv.numero_devis}</span>}
                            {dv.numero_devis && <span aria-hidden="true">·</span>}
                            <span className="tnum" style={{fontWeight:700, color:'var(--ink-800)'}}>{fmt(dv.montant_ttc || 0)} TTC</span>
                          </div>
                        </div>

                        {/* Acompte client + facture(s) d'acompte rattachée(s) */}
                        <div className="suivi-devis-cell" style={{display:'flex', flexDirection:'column', gap:'var(--space-3)'}}>
                          <EcheanceRow
                            label="Acompte client"
                            sub={`${finDv.acompteMode === 'fixe' ? 'fixe' : finDv.acomptePct + '%'} acompte · ${fmt(acompteMontant)} TTC`}
                            statut={sf?.statut_client || 'en_attente'}
                            date={sf?.date_paiement || null}
                            onSetPaid={d => setAcompteArtisanPaye(artId, true, d, dv.id)}
                            onUnsetPaid={() => setAcompteArtisanPaye(artId, false, null, dv.id)}
                            fmtDateFn={fmtD}
                          />
                          {factsAcompte.map(ligneFacture)}
                          {!formOuvert && boutonFacturer(dv, 'Facture acompte', acompteMontant, factsAcompte.length ? "+ Autre acompte" : "+ Facturer l'acompte")}
                        </div>

                        {/* Acompte débloqué (illiCO → artisan) */}
                        <div className="suivi-devis-cell">
                          <EcheanceRow
                            label={dv.artisan?.paiement_direct ? 'Paiement direct' : 'Acompte débloqué'}
                            sub={`Commission ${fmt(comDevisHT)} HT`}
                            statut={sf?.statut_illico === 'recu' ? 'regle' : 'en_attente'}
                            date={sf?.date_deblocage || null}
                            onSetPaid={d => setDeblocagePaye(artId, true, dv.id, d)}
                            onUnsetPaid={() => setDeblocagePaye(artId, false, dv.id)}
                            variant="illico"
                            fmtDateFn={fmtD}
                          />
                        </div>

                        {/* Autres factures + reste à facturer (ex-« Solde », calculé) — pleine largeur */}
                        <div style={{gridColumn:'1 / -1', display:'flex', flexDirection:'column', gap:'var(--space-3)', borderTop:'1px solid var(--ink-100)', paddingTop:'var(--space-4)'}}>
                          <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', gap:'var(--space-3)', flexWrap:'wrap'}}>
                            <span style={{fontSize:'var(--text-xs)', fontWeight:700, color:'var(--ink-500)', textTransform:'uppercase', letterSpacing:'0.04em'}}>Autres factures</span>
                            <span className="tnum" style={resteAFacturer > 0
                              ? {fontSize:'var(--text-xs)', fontWeight:800, color:'var(--warn-strong)', background:'rgba(194,65,12,0.09)', padding:'2px 10px', borderRadius:99}
                              : {fontSize:'var(--text-xs)', fontWeight:600, color:'var(--ok-strong)'}}>
                              {/* « Soldé » et « entièrement facturé » ne sont pas la même
                                  chose : quand l'acompte a été encaissé sans facture de
                                  l'artisan, plus rien n'est dû, mais une pièce comptable
                                  manque. On le dit au lieu de l'effacer — c'est ce qu'il
                                  reste à réclamer à l'artisan. */}
                              {resteAFacturer > 0
                                ? `Reste à facturer : ${fmt(resteAFacturer)}`
                                : acompteNonFacture > 0
                                  ? `✓ Soldé · acompte de ${fmt(acompteNonFacture)} sans facture`
                                  : '✓ Entièrement facturé'}
                            </span>
                          </div>
                          {factsAutres.map(ligneFacture)}
                          {formOuvert ? renderFormFacture(dv, finDv) : (
                            <div style={{display:'flex', gap:'var(--space-3)', flexWrap:'wrap'}}>
                              {resteAFacturer > 0 && boutonFacturer(dv, 'Facture solde', resteAFacturer, 'Facturer le solde', true)}
                              {boutonFacturer(dv, 'Facture de situation', 0, '+ Ajouter une facture')}
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* ── BLOC B — AUTRES ÉCHÉANCES ── */}
              <div className="suivi-bloc">
                <div className="suivi-bloc-title">Autres échéances</div>
                <div className="suivi-autres">

              {/* Frais de consultation — cochable pour acter l'encaissement (date).
                  Verrouillé si le statut du dossier est déjà « réglé » (géré au dropdown). */}
              {(dossier.frais_consultation || 0) > 0 && dossier.frais_statut !== 'offerts' && (
                <>
                  <EcheanceRow
                    label={dossier.typologie === 'estimo' ? 'Montant ESTIMO' : (dossier.frais_origine_estimo ? 'Frais de consultation (ESTIMO)' : 'Frais de consultation')}
                    sub={`${fmt(dossier.frais_consultation)} TTC`}
                    statut={fraisRecu ? 'regle' : 'en_attente'}
                    date={suiviFrais?.date_paiement || null}
                    onSetPaid={d => setFraisRecu(true, d)}
                    onUnsetPaid={() => setFraisRecu(false)}
                    lock={dossier.frais_statut === 'regle'}
                    lockMsg={dossier.frais_statut === 'regle' ? 'Statut « facturés et réglés » défini dans les réglages du dossier.' : undefined}
                    fmtDateFn={fmtD}
                  />
                  {/* Facture PDF optionnelle, DÉCOUPLÉE du statut réglé (une facture manquante
                      n'implique jamais un paiement non réglé). */}
                  {honoPdfSlot('frais_consultation')}
                </>
              )}

              {/* Dossier urbanisme — règlements (paramétrage dans l'onglet Devis & artisans).
                  Facturé : client → CTP, puis CTP → partenaire. Offert : offreur → partenaire. */}
              {prestationUrba && (() => {
                const p = prestationUrba
                const partenaire = artisans.find(a => a.id === p.artisan_id)?.entreprise || 'partenaire'
                return p.statut === 'facture' ? (
                  <>
                    <EcheanceRow
                      label="Dossier urbanisme — règlement client"
                      sub={`${fmt(p.prix_client_ttc)} TTC${p.date_facture ? ` · facturé le ${fmtD(p.date_facture)}` : ''}`}
                      statut={p.date_reglement_client ? 'regle' : 'en_attente'}
                      date={p.date_reglement_client || null}
                      onSetPaid={d => setReglementUrba('date_reglement_client', d)}
                      onUnsetPaid={() => setReglementUrba('date_reglement_client', null)}
                      fmtDateFn={fmtD}
                    />
                    <EcheanceRow
                      label={`Dossier urbanisme — règlement à ${partenaire}`}
                      sub={`${fmt(p.cout_partenaire)} (sans TVA)`}
                      statut={p.date_reglement_partenaire ? 'regle' : 'en_attente'}
                      date={p.date_reglement_partenaire || null}
                      onSetPaid={d => setReglementUrba('date_reglement_partenaire', d)}
                      onUnsetPaid={() => setReglementUrba('date_reglement_partenaire', null)}
                      fmtDateFn={fmtD}
                    />
                  </>
                ) : (
                  <EcheanceRow
                    label={`Dossier urbanisme offert — règlement à ${partenaire}`}
                    sub={`${fmt(p.cout_partenaire)} (sans TVA) · payé par ${p.offert_par === 'agente' ? "l'agente" : 'la société'}`}
                    statut={p.date_reglement_partenaire ? 'regle' : 'en_attente'}
                    date={p.date_reglement_partenaire || null}
                    onSetPaid={d => setReglementUrba('date_reglement_partenaire', d)}
                    onUnsetPaid={() => setReglementUrba('date_reglement_partenaire', null)}
                    fmtDateFn={fmtD}
                  />
                )
              })()}

              {/* Honoraires courtage — AMO, ou courtage SANS travaux supplémentaires (inchangé) */}
              {(dossier.typologie === 'amo' || (dossier.typologie === 'courtage' && suiviCourtageTS.length === 0)) && (
                <>
                  <EcheanceRow
                    label="Honoraires courtage"
                    sub={`${tauxCourtagePct}% des travaux · ${fmt(honorairesCourtagePrev)} TTC`}
                    statut={suiviCourtage?.statut_client || 'en_attente'}
                    date={(suiviCourtage?.statut_client === 'regle' && suiviCourtage.date_paiement) || null}
                    onSetPaid={d => majSuiviChantier('honoraires_courtage', honorairesCourtagePrev, 'regle', d)}
                    onUnsetPaid={() => majSuiviChantier('honoraires_courtage', honorairesCourtagePrev, 'en_attente')}
                    fmtDateFn={fmtD}
                  />
                  {honoPdfSlot('courtage')}
                </>
              )}

              {/* Courtage AVEC travaux supplémentaires : initial (hors TS) + 1 ligne par TS + total.
                  Total = base complète × taux INCHANGÉ, seulement ventilé. */}
              {dossier.typologie === 'courtage' && suiviCourtageTS.length > 0 && (
                <>
                  <EcheanceRow
                    label="Honoraires courtage — initial"
                    sub={`${tauxCourtagePct}% des travaux (hors TS) · ${fmt(courtageTS.courtageInitialTtc)} TTC`}
                    statut={suiviCourtage?.statut_client || 'en_attente'}
                    date={(suiviCourtage?.statut_client === 'regle' && suiviCourtage.date_paiement) || null}
                    onSetPaid={d => majSuiviChantier('honoraires_courtage', courtageTS.courtageInitialTtc, 'regle', d)}
                    onUnsetPaid={() => majSuiviChantier('honoraires_courtage', courtageTS.courtageInitialTtc, 'en_attente')}
                    fmtDateFn={fmtD}
                    lock={suiviCourtage?.statut_client === 'regle' && suiviCourtageTS.length > 0}
                    lockMsg="Le courtage initial ne peut pas être décoché tant qu'il existe des travaux supplémentaires (cela supprimerait la date de référence des TS). Supprimez d'abord les lignes TS."
                  />
                  {honoPdfSlot('courtage')}
                  {suiviCourtageTS.map((l, i) => (
                    <div key={l.id}>
                      <EcheanceRow
                        label={`Courtage — travaux supplémentaires${suiviCourtageTS.length > 1 ? ` (TS ${i + 1})` : ''}`}
                        sub={`${tauxCourtagePct}% des travaux · ${fmt(Number(l.montant_ttc || 0))} TTC`}
                        statut={l.statut_client === 'regle' ? 'regle' : 'en_attente'}
                        date={(l.statut_client === 'regle' && l.date_paiement) || null}
                        onSetPaid={d => setCourtageTSPaye(l, true, d)}
                        onUnsetPaid={() => setCourtageTSPaye(l, false)}
                        fmtDateFn={fmtD}
                      />
                      {honoPdfSlot(l.id)}
                    </div>
                  ))}
                  <div style={{display:'flex', justifyContent:'space-between', alignItems:'baseline', padding:'6px 14px', fontSize:12.5}}>
                    <span style={{color:'var(--ink-500)', fontWeight:600}}>Total courtage (initial + TS)</span>
                    <span className="tnum" style={{color:'var(--ink-900)', fontWeight:800}}>{fmt(courtageTS.courtageTotalTtc)}</span>
                  </div>
                </>
              )}

              {/* Honoraires AMO solde (typologie AMO) — échelonnable en tranches encaissées.
                  Cohabitation : 0 tranche → EcheanceRow tout-ou-rien actuel (inchangé) ;
                  ≥1 tranche → synthèse « encaissé / reste » + panneau liste + ajout. */}
              {dossier.typologie === 'amo' && (() => {
                const tranchesAmo = suiviFinancier
                  .filter(s => s.type_echeance === 'solde_amo_paiement')
                  .sort((a, b) => new Date(a.date_paiement || 0) - new Date(b.date_paiement || 0))
                const hasTranches   = tranchesAmo.length > 0
                const soldeTotalTtc = fin.honoraires.soldeAmo.ttc   // réel/signés (décision a)
                // « Encaissé » = uniquement les tranches réglées (les tranches « en attente »
                // ne comptent pas tant qu'elles ne sont pas payées — parité factures artisans).
                const encaisse      = tranchesAmo.filter(t => t.statut_client === 'regle').reduce((s, t) => s + Number(t.montant_ttc || 0), 0)
                const enAttente     = tranchesAmo.filter(t => t.statut_client !== 'regle').reduce((s, t) => s + Number(t.montant_ttc || 0), 0)
                const reste         = soldeTotalTtc - encaisse
                const soldeState    = Math.abs(reste) < 0.01 ? 'solde' : reste > 0 ? 'reste' : 'trop'
                const soldeColor    = soldeState === 'solde' ? 'var(--ok-strong)' : soldeState === 'trop' ? 'var(--bad-strong)' : 'var(--warn-strong)'
                const today         = aujourdhuiParis()
                return (
                  <div style={{display:'flex', flexDirection:'column', gap:8}}>
                    {hasTranches ? (
                      <div className="suivi-amo-synth">
                        <div style={{minWidth:0}}>
                          <div style={{fontSize:13, fontWeight:600, color:'var(--ink-900)'}}>Honoraires AMO — solde</div>
                          <div style={{fontSize:11.5, color:'var(--ink-500)', marginTop:2}}>
                            {tauxAmoPct}% des travaux · {fmt(soldeTotalTtc)} TTC attendu
                          </div>
                        </div>
                        <div style={{display:'flex', alignItems:'center', gap:10}}>
                          <span className="tnum" style={{fontSize:12, fontWeight:700, color: soldeColor}}>
                            {fmt(encaisse)} encaissés{enAttente > 0 ? ` · ${fmt(enAttente)} en attente` : ''} · {soldeState === 'trop' ? `trop-perçu ${fmt(-reste)}` : soldeState === 'solde' ? 'soldé' : `reste ${fmt(reste)}`}
                          </span>
                          <button type="button" className="suivi-amo-chevron" onClick={() => setSoldeAmoDeplie(v => !v)}>
                            {soldeAmoDeplie ? '▲' : '▼'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <EcheanceRow
                          label="Honoraires AMO — solde"
                          sub={`${tauxAmoPct}% des travaux · ${fmt(honorairesAMOPrev - honorairesCourtagePrev)} TTC`}
                          statut={suiviSoldeAMO?.statut_client || 'en_attente'}
                          date={(suiviSoldeAMO?.statut_client === 'regle' && suiviSoldeAMO.date_paiement) || null}
                          onSetPaid={d => majSuiviChantier('solde_amo', honorairesAMOPrev - honorairesCourtagePrev, 'regle', d)}
                          onUnsetPaid={() => majSuiviChantier('solde_amo', honorairesAMOPrev - honorairesCourtagePrev, 'en_attente')}
                          fmtDateFn={fmtD}
                        />
                        {/* Facture PDF du solde payé d'un coup, DÉCOUPLÉE du statut réglé
                            (parité avec le courtage et les tranches échelonnées). */}
                        {honoPdfSlot('solde_amo')}
                        <button type="button" className="suivi-amo-add-link" onClick={() => setSoldeAmoDeplie(v => !v)}>
                          + paiement échelonné
                        </button>
                      </>
                    )}

                    {soldeAmoDeplie && (
                      <div className="suivi-amo-panel">
                        {tranchesAmo.map(t => {
                          const paye = t.statut_client === 'regle'
                          return (
                          <div key={t.id} style={{background:'var(--surface-2)', borderRadius:8, padding:'var(--space-3)', display:'flex', flexDirection:'column', gap:'var(--space-2)'}}>
                            <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', gap:'var(--space-3)', flexWrap:'wrap'}}>
                              <span style={{fontSize:'var(--text-xs)', fontWeight:600, color:'var(--ink-700)'}}>
                                Solde AMO — <span className="tnum">{fmt(Number(t.montant_ttc || 0))}</span> TTC
                              </span>
                              <div style={{display:'flex', alignItems:'center', gap:'var(--space-3)'}}>
                                <FactureDatePill date={t.date_paiement} onSet={d => majDateTrancheAmo(t.id, d)} fmtDateFn={fmtD} />
                                <button type="button" onClick={() => toggleTrancheAmoStatut(t)}
                                  title={paye ? 'Marquer en attente' : 'Marquer payé'}
                                  style={{fontSize:'var(--text-xs)', padding:'2px 10px', borderRadius:99, fontWeight:700, border:'none', cursor:'pointer', background: paye ? TONE_BG.ok : TONE_BG.warn, color: paye ? TONE_FG.ok : TONE_FG.warn}}>
                                  {paye ? '✓ Payé' : '⏳ En attente'}
                                </button>
                                <button type="button" onClick={() => deleteSoldeAmoPaiement(t.id)}
                                  title="Supprimer cette tranche"
                                  style={{fontSize:'var(--text-md)', color:'var(--ink-500)', background:'none', border:'none', cursor:'pointer', padding:'0 4px'}}
                                  onMouseEnter={e => { e.currentTarget.style.color = 'var(--bad-strong)' }}
                                  onMouseLeave={e => { e.currentTarget.style.color = 'var(--ink-500)' }}>✕</button>
                              </div>
                            </div>
                            {honoPdfSlot(t.id)}
                          </div>
                          )
                        })}
                        {!hasTranches && (
                          <div style={{fontSize:12, color:'var(--ink-500)'}}>Aucun paiement enregistré pour l’instant.</div>
                        )}
                        <div className="suivi-amo-form">
                          <input className="input" type="number" step="0.01" min="0" inputMode="decimal"
                            placeholder="Montant TTC"
                            value={soldeAmoForm.montant}
                            onChange={e => setSoldeAmoForm(f => ({ ...f, montant: e.target.value }))} />
                          <input className="input" type="date"
                            value={soldeAmoForm.date || today}
                            disabled={soldeAmoForm.statut !== 'regle'}
                            onChange={e => setSoldeAmoForm(f => ({ ...f, date: e.target.value }))} />
                          <select className="input" value={soldeAmoForm.statut}
                            onChange={e => setSoldeAmoForm(f => ({ ...f, statut: e.target.value }))}>
                            <option value="regle">Payé</option>
                            <option value="en_attente">En attente</option>
                          </select>
                          <button type="button" className="btn btn-primary"
                            onClick={() => addSoldeAmoPaiement(soldeAmoForm.montant, soldeAmoForm.date || today, soldeAmoForm.statut === 'regle')}>
                            Ajouter
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })()}

              {/* ── Apporteur d'affaires — règlements dus ── */}
              {fin.apporteur?.enabled && (() => {
                const nomApp = dossier?.client?.apporteur_nom || 'Apporteur'
                const pctApp = parseFloat((fin.apporteur.tauxApporteur * 100).toFixed(2))
                const totalDu = fin.apporteur.totalHT
                const lignes = fin.apporteur.lines || []
                // Règlement suivi PAR DEVIS (mode par devis) ; une seule ligne sinon
                // (total chantier / sur honoraires : artisan et devis vides).
                const ligneSuivi = (devisId) => suiviFinancier.find(x =>
                  x.type_echeance === 'apporteur_agente' &&
                  (devisId ? x.devis_id === devisId : (x.artisan_id === null && x.devis_id == null))
                )
                const totalPaye = lignes.reduce((s, l) =>
                  ligneSuivi(l.devisId)?.statut_ctp === 'rembourse' ? s + l.totalHT : s, 0)
                const reste = Math.max(0, totalDu - totalPaye)
                const libelleMode = fin.apporteur.mode === 'total_chantier_ht' ? 'sur total chantier HT'
                  : fin.apporteur.mode === 'honoraires' ? 'sur les honoraires HT'
                  : 'par devis signé'
                // Devis signés pris en compte pour l'apporteur (case cochée par défaut).
                const signesApporteur = devisSignes
                const estInclus = (dv) => dv.apporteur_inclus === undefined || dv.apporteur_inclus === null
                  ? Number(dv.commission_pourcentage) > 0 : dv.apporteur_inclus !== false

                return (
                  <div style={{marginTop:6, paddingTop:14, borderTop:'1px dashed var(--ink-200)', display:'flex', flexDirection:'column', gap:10}}>
                    <div style={{display:'flex', justifyContent:'space-between', alignItems:'flex-end', gap:10, flexWrap:'wrap'}}>
                      <div>
                        <div style={{fontSize:13, fontWeight:700, color:'var(--warn-strong)'}}>★ Apporteur d&apos;affaires — {nomApp}</div>
                        <div style={{fontSize:11.5, color:'var(--ink-500)', marginTop:2}}>
                          {pctApp}% · {libelleMode}
                        </div>
                      </div>
                      <div style={{textAlign:'right'}}>
                        <div style={{fontSize:11, color:'var(--ink-500)'}}>
                          Total dû <span className="tnum" style={{color:'var(--ink-700)', fontWeight:600}}>{fmt(totalDu)}</span>
                        </div>
                        <div style={{fontSize:11, color: reste > 0 ? 'var(--warn-strong)' : 'var(--ok-strong)', marginTop:2, fontWeight:600}}>
                          {totalDu <= 0 ? 'Rien à régler' : reste > 0 ? `Reste à régler : ${fmt(reste)}` : '✓ Soldé'}
                        </div>
                      </div>
                    </div>

                    {signesApporteur.length > 0 && (
                      <div style={{display:'flex', flexDirection:'column', gap:4}}>
                        <div style={{fontSize:11, fontWeight:700, color:'var(--ink-500)'}}>Devis pris en compte pour l&apos;apporteur</div>
                        {signesApporteur.map(dv => (
                          <label key={dv.id} style={{display:'flex', alignItems:'center', gap:8, fontSize:12.5, color:'var(--ink-700)', cursor:'pointer'}}>
                            <input type="checkbox" checked={estInclus(dv)} onChange={e => setApporteurInclus(dv.id, e.target.checked)} />
                            <span>{dv.artisan?.entreprise || 'Devis'} · {fmt(dv.montant_ht)} HT</span>
                          </label>
                        ))}
                      </div>
                    )}

                    {lignes.map((l, idx) => {
                      const dv = l.devisId ? devis.find(x => x.id === l.devisId) : null
                      const artId = dv?.artisan_id || dv?.artisan?.id || null
                      const sf = ligneSuivi(l.devisId)
                      const paye = sf?.statut_ctp === 'rembourse'
                      const labelLigne = l.devisId
                        ? `Devis ${l.label || dv?.artisan?.entreprise || ''}`
                        : 'Règlement apporteur (total)'
                      return (
                        <EcheanceRow
                          key={l.devisId || idx}
                          label={labelLigne}
                          sub={`${pctApp}% × ${fmt(l.baseHT)} HT · ${fmt(l.totalHT)}`}
                          statut={paye ? 'regle' : 'en_attente'}
                          date={sf?.date_paiement || null}
                          onSetPaid={d => setApporteurPaye(l.devisId || null, artId, true, d)}
                          onUnsetPaid={() => setApporteurPaye(l.devisId || null, artId, false)}
                          fmtDateFn={fmtD}
                        />
                      )
                    })}
                  </div>
                )
              })()}

                </div>
              </div>

            </div>

            {devisSignes.length === 0 && (dossier.frais_consultation || 0) === 0 && (
              <div style={{padding:'24px 0', textAlign:'center', color:'var(--ink-500)', fontSize:13}}>
                Aucune échéance pour le moment
              </div>
            )}
          </div>

        </div>
        )
      })()}

      {/* ── PHOTOS ── */}
      {onglet === 'photos' && (() => {
        const CATS = [
          { k: 'all',      l: 'Toutes' },
          { k: 'avant',    l: 'Avant' },
          { k: 'pendant',  l: 'Pendant' },
          { k: 'apres',    l: 'Après' },
          { k: 'maquette', l: 'Maquette' },
        ]
        const filtered = categorie === 'all' ? photos : photos.filter(p => p.categorie === categorie)
        const filteredVisible = filtered.slice(0, photosAffichees)
        return (
        <div style={{display:'flex', flexDirection:'column', gap:14}}
          onDragOver={e => { if (categorie !== 'all') { e.preventDefault(); setDragPhotos(true) } }}
          onDragLeave={e => { if (e.currentTarget === e.target) setDragPhotos(false) }}
          onDrop={e => {
            if (categorie === 'all') return
            e.preventDefault(); setDragPhotos(false)
            const files = Array.from(e.dataTransfer?.files || [])
            if (files.length) uploadPhotos(files)
          }}>

          {/* Bandeau de chargement bien visible pendant l'envoi (glisser-déposer ou bouton) :
              l'upload peut être long (conversion HEIC + compression + réseau) → feedback clair. */}
          {uploadingPhoto && (
            <div style={{position:'sticky', top:8, zIndex:6, display:'flex', alignItems:'center', gap:10, padding:'11px 16px', borderRadius:10, background:'#eef2ff', border:'1px solid #c7d2fe', color:'var(--ink-900)', fontSize:13, fontWeight:600, boxShadow:'0 2px 10px rgba(0,0,0,0.06)'}}>
              <span style={{width:16, height:16, borderRadius:'50%', border:'2px solid #c7d2fe', borderTopColor:'#4f46e5', animation:'spin 0.65s linear infinite', display:'inline-block', flexShrink:0}} />
              Envoi des photos en cours{uploadProgress ? ` — ${uploadProgress.done}/${uploadProgress.total}` : ''}… merci de patienter.
            </div>
          )}

          {/* Header : pills filtres + bouton upload */}
          <div className="card" style={{padding:'14px 18px', display:'flex', justifyContent:'space-between', alignItems:'center', gap:12, flexWrap:'wrap'}}>
            <div style={{display:'flex', gap:6, alignItems:'center', flexWrap:'wrap'}}>
              {CATS.map(c => {
                const n = c.k === 'all' ? photos.length : photos.filter(p => p.categorie === c.k).length
                const active = categorie === c.k
                return (
                  <button key={c.k} onClick={() => { setCategorie(c.k); setPhotosAffichees(9); setPhotoOuverte(null) }}
                    style={{
                      padding:'6px 12px', borderRadius:99, fontSize:12, fontWeight:600,
                      border:'1px solid', borderColor: active ? '#6366f1' : 'var(--ink-200)',
                      background: active ? '#eef2ff' : '#fff',
                      color: active ? 'var(--ink-900)' : 'var(--ink-700)',
                      cursor:'pointer', transition:'all 150ms',
                    }}>
                    {c.l} <span style={{opacity:0.6}}>· {n}</span>
                  </button>
                )
              })}
            </div>
            <div style={{display:'flex', gap:8, alignItems:'center', flexWrap:'wrap'}}>
              {photos.some(p => p.type_media !== 'video') && (
                <button onClick={telechargerZipPhotos} disabled={zippingPhotos}
                  className="btn btn-ghost" style={{fontSize:12.5}}>
                  <DlIcon /> {zippingPhotos ? 'Préparation…' : 'Télécharger les photos'}
                </button>
              )}
              {/* Upload uniquement dans une catégorie précise (Avant/Pendant/Après/Maquette)
                  → tout média est catégorisé, donc triable. Pas d'ajout depuis « Toutes ». */}
              {categorie !== 'all' && (
                <label className="btn btn-primary" style={{fontSize:12.5, cursor: uploadingPhoto ? 'wait' : 'pointer', opacity: uploadingPhoto ? 0.6 : 1}}>
                  <CamIcon /> {uploadingPhoto
                    ? (uploadProgress ? `Upload ${uploadProgress.done}/${uploadProgress.total}…` : 'Upload en cours…')
                    : `Ajouter photos / vidéos (${CATS.find(c => c.k === categorie)?.l})`}
                  <input type="file" accept="image/*,video/*" multiple style={{display:'none'}}
                    disabled={uploadingPhoto}
                    onChange={e => uploadPhotos(Array.from(e.target.files))} />
                </label>
              )}
            </div>
          </div>

          {categorie === 'all' ? (
            <div style={{fontSize:11.5, color:'var(--ink-500)', padding:'0 4px'}}>
              Choisis une catégorie (Avant, Pendant, Après, Maquette) pour uploader.
            </div>
          ) : (
            <div style={{
              border: `2px dashed ${dragPhotos ? '#6366f1' : 'var(--ink-200)'}`,
              background: dragPhotos ? '#eef2ff' : 'transparent',
              borderRadius: 12, padding: '14px 16px', textAlign: 'center', transition: 'all 120ms',
            }}>
              <div style={{fontSize:12.5, fontWeight:600, color: dragPhotos ? 'var(--ink-900)' : 'var(--ink-600)'}}>
                {dragPhotos ? 'Déposez pour ajouter dans « ' + (CATS.find(c => c.k === categorie)?.l || '') + ' »' : 'Glissez-déposez vos photos / vidéos ici'}
              </div>
              <div style={{fontSize:11, color:'var(--ink-500)', marginTop:4}}>
                ou utilisez « Ajouter » ci-dessus · vidéo max {MAX_VIDEO_MO} Mo · les .mov iPhone peuvent ne pas se lire sur Chrome/Android.
              </div>
            </div>
          )}

          {filtered.length === 0 ? (
            <div className="card" style={{padding:60, textAlign:'center', color:'var(--ink-500)'}}>
              <div style={{display:'grid', placeItems:'center', marginBottom:10}}><CamIcon /></div>
              <div style={{fontSize:13}}>Aucune photo dans cette catégorie</div>
            </div>
          ) : (
            <>
              <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(180px, 1fr))', gap:14}}>
                {filteredVisible.map((photo, index) => (
                  <div key={photo.id} style={{
                    aspectRatio:'4/3', borderRadius:10, overflow:'hidden',
                    background:'var(--ink-100)', position:'relative', cursor:'pointer',
                    border:'1px solid var(--ink-200)',
                  }}
                    onClick={() => setPhotoOuverte(index)}
                    onMouseEnter={e => { const b = e.currentTarget.querySelector('[data-actions]'); if (b) b.style.opacity = '1' }}
                    onMouseLeave={e => { const b = e.currentTarget.querySelector('[data-actions]'); if (b) b.style.opacity = '0' }}>
                    {photo.type_media === 'video' ? (
                      <div style={{width:'100%', height:'100%', display:'grid', placeItems:'center', background:'#0f2744'}}>
                        <span style={{fontSize:34, color:'rgba(255,255,255,0.9)'}}>▶</span>
                      </div>
                    ) : (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img src={photo.url_thumb || photo.url_signee} alt="" loading="lazy" decoding="async"
                        onError={e => { if (photo.url_signee && e.currentTarget.src !== photo.url_signee) e.currentTarget.src = photo.url_signee }}
                        style={{width:'100%', height:'100%', objectFit:'cover', display:'block'}} />
                    )}
                    <span style={{
                      position:'absolute', top:8, right:8,
                      background:'rgba(0,0,0,0.55)', color:'#fff', fontSize:11, padding:'3px 8px',
                      borderRadius:99, fontWeight:700, textTransform:'uppercase', letterSpacing:0.05,
                      backdropFilter:'blur(4px)',
                    }}>{photo.categorie}</span>
                    <div data-actions style={{
                      position:'absolute', bottom:8, right:8, opacity:0, transition:'opacity 150ms', display:'flex', gap:6,
                    }}>
                      {photo.type_media !== 'video' && (
                        <button onClick={e => { e.stopPropagation(); setAnnot({ src: photo.url_signee, titre: `Annoter · ${photo.categorie}`, onSave: async (blob) => { await enregistrerPhotoAnnotee(blob, photo.categorie); setAnnot(null) } }) }}
                          style={{
                            background:'rgba(37,99,235,0.95)', color:'#fff', border:'none', borderRadius:6,
                            padding:'4px 10px', fontSize:11, fontWeight:700, cursor:'pointer',
                          }}>
                          ✏️ Annoter
                        </button>
                      )}
                      <button onClick={e => { e.stopPropagation(); supprimerPhoto(photo.id, photo.url) }}
                        style={{
                          background:'rgba(220,38,38,0.95)', color:'#fff', border:'none', borderRadius:6,
                          padding:'4px 10px', fontSize:11, fontWeight:700, cursor:'pointer',
                        }}>
                        Supprimer
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              {filtered.length > photosAffichees && (
                <button onClick={() => setPhotosAffichees(n => n + 9)}
                  className="btn btn-ghost" style={{alignSelf:'center', fontSize:12.5}}>
                  Voir plus ({filtered.length - photosAffichees} restantes)
                </button>
              )}
            </>
          )}

          {/* Lightbox */}
          {photoOuverte !== null && (() => {
            const p = filtered[photoOuverte]
            const ext = (p?.url || 'jpg').split('.').pop()
            const nomPhoto = p?.nom || `${nomFichierClient(dossier)}_${p?.categorie || 'photo'}_${photoOuverte + 1}.${ext}`
            // Nom de téléchargement forcé côté serveur (cf. DocViewer) : sans ça la
            // photo repartait avec le nom de stockage (UUID) en cross-origin.
            const urlDl = p?.url_signee
              ? `${p.url_signee}${p.url_signee.includes('?') ? '&' : '?'}download=${encodeURIComponent(nomPhoto)}`
              : null
            return (
            <Portail>
            <div style={{
              position:'fixed', inset:0, background:'rgba(0,0,0,0.92)', zIndex:300,
              display:'flex', alignItems:'center', justifyContent:'center',
            }} onClick={() => setPhotoOuverte(null)}>
              <button onClick={e => { e.stopPropagation(); setPhotoOuverte(i => i > 0 ? i - 1 : filtered.length - 1) }}
                style={{
                  position:'absolute', left:16, top:'50%', transform:'translateY(-50%)',
                  width:48, height:48, borderRadius:'50%', border:'none',
                  background:'rgba(255,255,255,0.10)', color:'#fff', cursor:'pointer',
                  fontSize:24, fontWeight:300,
                }}>‹</button>
              <div onClick={e => e.stopPropagation()} style={{maxWidth:'90vw', maxHeight:'90vh', padding:20}}>
                {p?.type_media === 'video' ? (
                  <video src={p?.url_signee} controls autoPlay playsInline
                    style={{maxHeight:'80vh', maxWidth:'90vw', borderRadius:10, display:'block'}} />
                ) : (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img src={p?.url_signee} alt=""
                    style={{maxHeight:'80vh', maxWidth:'100%', objectFit:'contain', borderRadius:10, display:'block'}} />
                )}
                <div style={{color:'rgba(255,255,255,0.7)', fontSize:12, textAlign:'center', marginTop:10}}>
                  {photoOuverte + 1} / {filtered.length} · {p?.categorie} · clic en dehors pour fermer
                </div>
              </div>
              <button onClick={e => { e.stopPropagation(); setPhotoOuverte(i => i < filtered.length - 1 ? i + 1 : 0) }}
                style={{
                  position:'absolute', right:16, top:'50%', transform:'translateY(-50%)',
                  width:48, height:48, borderRadius:'50%', border:'none',
                  background:'rgba(255,255,255,0.10)', color:'#fff', cursor:'pointer',
                  fontSize:24, fontWeight:300,
                }}>›</button>
              {urlDl && (
                <a href={urlDl} download={nomPhoto} target="_blank" rel="noreferrer"
                  onClick={e => e.stopPropagation()} title={`Télécharger — ${nomPhoto}`}
                  style={{
                    position:'absolute', top:16, right:64,
                    width:40, height:40, borderRadius:'50%',
                    background:'rgba(255,255,255,0.10)', color:'#fff',
                    display:'grid', placeItems:'center', textDecoration:'none',
                  }}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                </a>
              )}
              <button onClick={e => { e.stopPropagation(); setPhotoOuverte(null) }}
                style={{
                  position:'absolute', top:16, right:16,
                  width:40, height:40, borderRadius:'50%', border:'none',
                  background:'rgba(255,255,255,0.10)', color:'#fff', cursor:'pointer',
                  fontSize:18,
                }}>×</button>
            </div>
            </Portail>
            )
          })()}

        </div>
        )
      })()}

      {/* ── DOCUMENTS (maquette) ── */}
      {onglet === 'documents' && (() => {
        const totalKo = documents.reduce((s, d) => s + (d.taille || 0) / 1024, 0)
        const fmtSize = (ko) => ko < 1024 ? `${Math.round(ko)} Ko` : `${(ko/1024).toFixed(1)} Mo`
        const typeOf = (doc) => {
          const m = (doc.type_mime || '').toLowerCase()
          const n = (doc.nom || '').toLowerCase()
          if (m.startsWith('image') || /\.(jpg|jpeg|png|gif|webp|heic|heif)$/i.test(n)) return 'image'
          if (m.includes('pdf') || n.endsWith('.pdf')) return 'pdf'
          if (m.includes('word') || /\.(doc|docx)$/i.test(n)) return 'word'
          if (m.includes('excel') || /\.(xls|xlsx)$/i.test(n)) return 'sheet'
          return 'autre'
        }
        const typeMeta = {
          image: { color: '#7c3aed', label: 'image' },
          pdf:   { color: '#dc2626', label: 'pdf' },
          word:  { color: 'var(--ink-900)', label: 'word' },
          sheet: { color: '#16a34a', label: 'tableur' },
          autre: { color: '#94a3b8', label: 'fichier' },
        }
        // Docs JALONS par artisan (Phase 1). multi = plusieurs possibles (paiements).
        const ARTISAN_DOCS = [
          { k: 'attestation_demarrage', l: 'Attestation démarrage', multi: false, restit: false },
          { k: 'avis_virement',         l: 'Avis de virement',      multi: true,  restit: false },
          // Le PV de réception n'est PLUS un document par artisan : il est rattaché à CHAQUE
          // devis (devis_artisans.pv_path) → rendu par devis juste en dessous.
        ]
        // Artisans du chantier = ceux avec un devis accepté (ils y travaillent).
        const artisansChantier = [...new Map(
          devis.filter(d => d.statut === 'accepte' && d.artisan).map(d => [d.artisan.id, d.artisan])
        ).values()]
        const docsGeneraux = documents.filter(d => !d.artisan_id) // les docs artisans ont leur section
        const totalGenKo = docsGeneraux.reduce((s, d) => s + (d.taille || 0) / 1024, 0)
        return (
        <div style={{display:'flex', flexDirection:'column', gap:14}}>

          {/* ── Documents ARTISANS (par artisan + check-list) ── */}
          {artisansChantier.length > 0 && (
            <div className="card" style={{padding:0, overflow:'hidden'}}>
              <div style={{padding:'14px 22px', borderBottom:'1px solid var(--ink-200)'}}>
                <h2 className="page" style={{fontSize:15}}>Documents artisans</h2>
                <div className="subtitle" style={{marginTop:4}}>Par artisan · attestation de démarrage, avis de virement, PV de réception</div>
              </div>
              <div style={{padding:'6px 16px'}}>
                {artisansChantier.map(a => {
                  const docsA = documents.filter(d => d.artisan_id === a.id)
                  // Lots de cet artisan = ses devis ACCEPTÉS (1 PV de réception par lot).
                  const devisArtisanA = devis.filter(d => d.artisan_id === a.id && d.statut === 'accepte')
                  // Multi-lots : un même artisan sur plusieurs devis acceptés → on sépare ses
                  // documents PAR LOT. Mono-lot : affichage historique (un seul bloc, pas de
                  // niveau de lot superflu). La règle colle à celle du push Drive (taxonomie).
                  const multiLots = devisArtisanA.length > 1
                  const premierLotId = devisArtisanA[0]?.id || null
                  const libelleLot = dv => (dv?.notes || '').trim() || (dv?.numero_devis || '').trim() || (dv ? `Lot ${String(dv.id).slice(0, 8)}` : '')
                  // Factures : PDF affichés ici (lecture seule) ; la gestion des factures est dans l'onglet Suivi financier.
                  const facturesA = factures.filter(f => f.pdf_path && devis.find(d => d.id === f.devis_id)?.artisan_id === a.id)
                  // 1 bloc par lot en multi ; un seul bloc sinon. Les docs SANS devis_id (anciens,
                  // ou ajoutés hors d'un lot) sont rattachés au 1er lot en multi → jamais perdus.
                  const lots = devisArtisanA.length ? devisArtisanA : [null]
                  const docsDuLot = dv => !multiLots ? docsA
                    : docsA.filter(d => d.devis_id === dv?.id || (!d.devis_id && dv?.id === premierLotId))
                  const facturesDuLot = dv => !multiLots ? facturesA : facturesA.filter(f => f.devis_id === dv?.id)
                  return (
                    <div key={a.id} style={{padding:'12px 8px', borderBottom:'1px solid var(--ink-100)'}}>
                      <div style={{fontSize:13, fontWeight:700, color:'var(--ink-900)', marginBottom:8}}>{a.entreprise}</div>
                      {lots.map((dv, iLot) => {
                        const docsL = docsDuLot(dv)
                        const facturesL = facturesDuLot(dv)
                        const upOpts = { artisan_id: a.id, devis_id: dv?.id ?? null }
                        return (
                          <div key={dv?.id || 'sans-lot'} style={multiLots ? {marginTop: iLot ? 12 : 4, paddingLeft:10, borderLeft:'2px solid var(--ink-200)'} : undefined}>
                            {multiLots && (
                              <div style={{fontSize:12, fontWeight:700, color:'var(--ink-700)', margin:'4px 0 8px'}}>🔧 {libelleLot(dv)}</div>
                            )}
                            <div style={{display:'flex', flexWrap:'wrap', gap:8}}>
                              {ARTISAN_DOCS.map(dt => {
                                const n = docsL.filter(d => d.categorie === dt.k).length
                                const ok = n > 0
                                return (
                                  <div key={dt.k} style={{display:'flex', alignItems:'center', gap:8, background: ok ? 'rgba(22,163,74,0.08)' : 'var(--ink-100)', borderRadius:8, padding:'5px 8px 5px 10px'}}>
                                    <span style={{fontSize:12, color: ok ? '#15803d' : 'var(--ink-500)', fontWeight:600, whiteSpace:'nowrap'}}>
                                      {ok ? '✓' : '⌛'} {dt.l}{dt.multi && ok ? ` (${n})` : ''}
                                    </span>
                                    <label style={{cursor: uploadingDocChantier ? 'wait' : 'pointer', color:'var(--ink-900)', fontWeight:800, fontSize:15, lineHeight:1}} title={`Ajouter : ${dt.l}`}>
                                      +
                                      <input type="file" style={{display:'none'}} multiple disabled={uploadingDocChantier}
                                        onChange={e => e.target.files.length && uploadDocumentChantier(Array.from(e.target.files), { categorie: dt.k, dans_restitution: dt.restit, ...upOpts })} />
                                    </label>
                                  </div>
                                )
                              })}
                            </div>
                            {/* PV de réception du lot, rattaché au devis (pv_path). */}
                            {dv && (
                              <div style={{marginTop:10, display:'flex', alignItems:'center', gap:8, flexWrap:'wrap'}}>
                                <span style={{fontSize:12, fontWeight:600, whiteSpace:'nowrap', color: dv.pv_path ? '#15803d' : 'var(--ink-500)'}}>
                                  {dv.pv_path ? '✓' : '⌛'} PV de réception{!multiLots && dv.notes ? ` — ${dv.notes}` : ''}
                                </span>
                                {dv.pv_path ? (
                                  <>
                                    <button onClick={() => ouvrirDocument(dv.pv_path, `PV_${nomFichierClient(dossier)}_${a.entreprise}.pdf`)}
                                      style={{background:'none', border:'none', color:'var(--ink-700)', cursor:'pointer', padding:0, fontSize:12, textDecoration:'underline'}}>voir</button>
                                    <button onClick={() => supprimerPV(dv.id, dv.pv_path)} className="btn btn-ghost"
                                      style={{padding:'2px 7px', color:'#b91c1c'}} title="Supprimer le PV"><span style={{fontSize:13, lineHeight:1}}>×</span></button>
                                  </>
                                ) : (
                                  <label style={{cursor: uploadingDoc === dv.id ? 'wait' : 'pointer', color:'var(--ink-900)', fontWeight:800, fontSize:15, lineHeight:1}} title="Ajouter le PV de réception de ce devis">
                                    +
                                    <input type="file" style={{display:'none'}} accept="application/pdf" disabled={uploadingDoc === dv.id}
                                      onChange={e => e.target.files[0] && uploadPV(dv.id, e.target.files[0])} />
                                  </label>
                                )}
                              </div>
                            )}
                            {docsL.length > 0 && (
                              <div style={{marginTop:10, display:'flex', flexDirection:'column', gap:5}}>
                                {docsL.map(doc => (
                                  <div key={doc.id} style={{display:'flex', alignItems:'center', gap:8}}>
                                    <button onClick={() => ouvrirDocument(doc.path, doc.nom)} className="clip-1"
                                      style={{background:'none', border:'none', color:'var(--ink-700)', cursor:'pointer', textAlign:'left', padding:0, flex:1, fontSize:12}}>
                                      {doc.nom}
                                    </button>
                                    <button onClick={() => supprimerDocumentChantier(doc.id, doc.path)} className="btn btn-ghost"
                                      style={{padding:'2px 7px', color:'#b91c1c'}} title="Supprimer"><span style={{fontSize:13, lineHeight:1}}>×</span></button>
                                  </div>
                                ))}
                              </div>
                            )}
                            {facturesL.length > 0 && (
                              <div style={{marginTop:8, display:'flex', flexDirection:'column', gap:5}}>
                                <div style={{fontSize:11, color:'var(--ink-500)', fontWeight:700}}>🧾 Factures <span style={{fontWeight:500}}>(gestion dans l&apos;onglet Suivi financier)</span></div>
                                {facturesL.map(f => (
                                  <button key={f.id} onClick={() => ouvrirDocument(f.pdf_path, `Facture_${nomFichierClient(dossier)}_${a.entreprise}.pdf`)} className="clip-1"
                                    style={{background:'none', border:'none', color:'var(--ink-700)', cursor:'pointer', textAlign:'left', padding:0, fontSize:12}}>
                                    {f.libelle || 'Facture'} — voir le PDF
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          <div className="card" style={{padding:0, overflow:'hidden'}}>
            <div style={{padding:'14px 22px', display:'flex', justifyContent:'space-between', alignItems:'center', gap:12, borderBottom:'1px solid var(--ink-200)', flexWrap:'wrap'}}>
              <div>
                <h2 className="page" style={{fontSize:15}}>Documents du chantier</h2>
                <div className="eyebrow" style={{marginTop:4}}>
                  {docsGeneraux.length} fichier{docsGeneraux.length > 1 ? 's' : ''}{docsGeneraux.length > 0 && ` · ${fmtSize(totalGenKo)}`} · plans, administratif…
                </div>
              </div>
              <div style={{display:'flex', gap:8, alignItems:'center', flexWrap:'wrap'}}>
                <label className="btn btn-primary" style={{fontSize:12.5, cursor: uploadingDocChantier ? 'wait' : 'pointer', opacity: uploadingDocChantier ? 0.6 : 1}}>
                  <DlIcon /> {uploadingDocChantier ? 'Upload…' : 'Ajouter un document'}
                  <input type="file" style={{display:'none'}} multiple disabled={uploadingDocChantier}
                    onChange={e => e.target.files.length && uploadDocumentChantier(Array.from(e.target.files))} />
                </label>
                <label className="btn btn-ghost" style={{fontSize:12.5, cursor: uploadingDocChantier ? 'wait' : 'pointer', opacity: uploadingDocChantier ? 0.6 : 1}}>
                  <DlIcon /> {uploadingDocChantier ? 'Upload…' : 'Ajouter une facture honoraires'}
                  <input type="file" style={{display:'none'}} accept="application/pdf" disabled={uploadingDocChantier}
                    onChange={e => e.target.files.length && uploadDocumentChantier(
                      Array.from(e.target.files),
                      { categorie: 'facture_honoraire', dans_restitution: true }
                    )} />
                </label>
              </div>
            </div>
            {docsGeneraux.length === 0 ? (
              <div style={{padding:40, textAlign:'center', color:'var(--ink-500)', fontSize:13}}>
                Aucun document — plans, courriers, notes…
              </div>
            ) : (
              <div style={{padding:'6px 16px'}}>
                {docsGeneraux.map(doc => {
                  const t = typeOf(doc)
                  const meta = typeMeta[t]
                  return (
                    <div key={doc.id} className="row-hover" style={{
                      display:'grid', gridTemplateColumns:'auto 1fr auto auto auto', gap:14, alignItems:'center',
                      padding:'12px 8px', borderBottom:'1px solid var(--ink-100)',
                    }}>
                      <div style={{
                        width:36, height:36, borderRadius:8,
                        background:`${meta.color}1a`, color:meta.color,
                        display:'grid', placeItems:'center', flex:'0 0 36px',
                      }}>
                        <DocIcon />
                      </div>
                      <div style={{minWidth:0}}>
                        <button onClick={() => ouvrirDocument(doc.path, doc.nom)}
                          className="clip-1" style={{
                            fontSize:13, fontWeight:600, color:'var(--ink-900)', background:'none', border:'none',
                            cursor:'pointer', padding:0, textAlign:'left', display:'block', width:'100%',
                          }}>
                          {doc.nom}
                        </button>
                        <div style={{display:'flex', alignItems:'center', gap:6, marginTop:2}}>
                          <span style={{fontSize:11, color:'var(--ink-500)', textTransform:'uppercase', letterSpacing:0.04}}>{meta.label}</span>
                          {doc.categorie === 'compte_rendu' && (
                            <span style={{fontSize:11, fontWeight:800, letterSpacing:0.04, padding:'1px 6px', borderRadius:5, background:'rgba(99,102,241,0.12)', color:'var(--ink-900)'}}>Rapport de visite</span>
                          )}
                          {doc.categorie === 'facture_honoraire' && (
                            <span style={{fontSize:11, fontWeight:800, background:'rgba(234,88,12,0.12)', color:'#ea580c', borderRadius:4, padding:'1px 5px'}}>FACT</span>
                          )}
                          {doc.categorie === 'estimation' && (
                            <span style={{fontSize:11, fontWeight:800, background:'rgba(202,138,4,0.14)', color:'#a16207', borderRadius:4, padding:'1px 5px'}}>ESTIMATION</span>
                          )}
                        </div>
                      </div>
                      {doc.categorie !== 'facture_honoraire' ? (
                        <label style={{display:'flex', alignItems:'center', gap:6, cursor:'pointer', fontSize:11, color:'var(--ink-500)'}}>
                          <input type="checkbox" checked={doc.dans_restitution || false}
                            onChange={e => toggleDansRestitution(doc.id, e.target.checked)}
                            style={{accentColor:'#6366f1'}} />
                          Restitution
                        </label>
                      ) : (
                        <span style={{color:'#16a34a', fontSize:13}} title="Inclus dans la restitution">✓</span>
                      )}
                      <div className="tnum" style={{fontSize:11.5, color:'var(--ink-500)', whiteSpace:'nowrap'}}>
                        {doc.taille ? fmtSize(doc.taille / 1024) : '—'}
                      </div>
                      <div style={{display:'flex', gap:4}}>
                        {doc.categorie !== 'facture_honoraire' && (
                          <button onClick={() => toggleCategorieCR(doc.id, doc.categorie !== 'compte_rendu')}
                            className="btn btn-ghost"
                            style={{padding:'4px 8px', fontSize:11, fontWeight:700, color: doc.categorie === 'compte_rendu' ? 'var(--ink-900)' : 'var(--ink-400)'}}
                            title={doc.categorie === 'compte_rendu' ? 'Retirer de la catégorie Rapport de visite' : 'Marquer comme rapport de visite'}>
                            {doc.categorie === 'compte_rendu' ? '✓ RV' : 'RV'}
                          </button>
                        )}
                        {/* Marquer comme « estimation » (livrable ESTIMO) — pour un dossier estimo ou issu d'un estimo. */}
                        {(dossier.typologie === 'estimo' || dossier.frais_origine_estimo) && doc.categorie !== 'facture_honoraire' && (
                          <button onClick={() => toggleCategorieEstimation(doc.id, doc.categorie !== 'estimation')}
                            className="btn btn-ghost"
                            style={{padding:'4px 8px', fontSize:11, fontWeight:700, color: doc.categorie === 'estimation' ? '#a16207' : 'var(--ink-400)'}}
                            title={doc.categorie === 'estimation' ? 'Retirer de la catégorie Estimation' : 'Marquer comme estimation (livrable ESTIMO)'}>
                            {doc.categorie === 'estimation' ? '✓ EST' : 'EST'}
                          </button>
                        )}
                        <button onClick={() => ouvrirDocument(doc.path, doc.nom)}
                          className="btn btn-ghost" style={{padding:'4px 8px'}} title="Voir">
                          <EyeIcon />
                        </button>
                        <button onClick={() => supprimerDocumentChantier(doc.id, doc.path)}
                          className="btn btn-ghost" style={{padding:'4px 8px', color:'#b91c1c'}} title="Supprimer">
                          <span style={{fontSize:14, lineHeight:1}}>×</span>
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
        )
      })()}

      {/* ── COMPARATEUR DE DEVIS ── */}
      {onglet === 'comparateur' && (() => {
        const thStyle = { padding:'10px 12px', textAlign:'center', fontSize:11, color:'var(--ink-500)', fontWeight:600, borderBottom:'1px solid var(--ink-200)', whiteSpace:'nowrap' }
        const tdStyle = { padding:'8px 12px', textAlign:'center', color:'var(--ink-700)', whiteSpace:'nowrap' }
        const linkBtn = { border:'none', background:'none', cursor:'pointer', fontSize:11, color:'var(--ink-900)', textDecoration:'underline' }

        const devisById   = Object.fromEntries(devis.map(d => [d.id, d]))
        const versionById = Object.fromEntries(Object.values(versionsDevis).flat().map(v => [v.id, v]))
        const montantLigne = (l) => {
          if (l.montant_ttc_override != null) return Number(l.montant_ttc_override) || 0
          // Ligne épinglée sur une version → montant de CETTE version (base figée).
          if (l.devis_version_id) return Number(versionById[l.devis_version_id]?.montant_ttc) || 0
          return Number(devisById[l.devis_artisan_id]?.montant_ttc) || 0   // sinon montant courant (live)
        }
        const ligneFor = (sim, devisId) => (sim.lignes || []).find(l => l.devis_artisan_id === devisId)

        // R21 — UN DEVIS EXONÉRÉ NE DOIT PAS PORTER D'HONORAIRES.
        //
        // `finance.js` sort les devis cochés « sans commission ni honoraires » de
        // l'assiette (devisAssietteHonoraires) tout en les gardant dans le TOTAL
        // CHANTIER : le client paie les travaux, mais pas d'honoraires dessus. Le
        // comparateur, lui, appliquait le taux à TOUTES les lignes incluses.
        //
        // Ce n'était pas théorique : sur 2026-AM-002, deux devis exonérés (308 € et
        // 880 € TTC) entraient dans l'assiette de plusieurs simulations. Le client
        // voyait des honoraires calculés sur 1 188 € qu'il ne doit pas.
        const estExonere = (l) => devisById[l.devis_artisan_id]?.hors_honoraires === true
        // Frais de consultation : ils sont encaissés APRÈS le premier rendez-vous, donc
        // bien avant la signature des devis. Ils ont leur place dans une simulation
        // d'avant-signature — le client les a déjà payés quand tu lui présentes ce
        // tableau. Mêmes règles que finance.js : « offerts » → zéro ; « remboursé » →
        // déduits des honoraires de courtage, donc neutres pour le client au total.
        const fraisStatut = dossier?.frais_statut
        const fraisTTC    = fraisStatut === 'offerts' ? 0 : (Number(dossier?.frais_consultation) || 0)
        const fraisDeduits = fraisStatut === 'rembourse' ? (Number(dossier?.frais_consultation) || 0) : 0

        // Baisser un taux dans une simulation EST une remise commerciale : le tableau
        // doit la nommer, comme le fait le récapitulatif officiel. Référence = le tarif
        // standard du réseau.
        const STD_COURTAGE = COURTAGE_STANDARD * 100
        const STD_AMO      = AMO_STANDARD * 100

        const totauxSim = (sim) => {
          const incluses = (sim.lignes || []).filter(l => l.inclus)
          // Total chantier : TOUT ce qui est inclus, exonéré compris.
          const totalTTC = incluses.reduce((s, l) => s + montantLigne(l), 0)
          // Assiette honoraires : la même chose MOINS les devis exonérés.
          const assiette = incluses.filter(l => !estExonere(l)).reduce((s, l) => s + montantLigne(l), 0)

          const tauxC = Number(sim.taux_courtage) || 0
          const tauxA = Number(sim.taux_amo) || 0
          const honCourtage = Math.max(0, assiette * tauxC / 100 - fraisDeduits)
          const honAMO      = assiette * tauxA / 100

          // Remise = ce que le tarif standard aurait coûté, moins ce qui est demandé.
          const stdCourtage = Math.max(0, assiette * STD_COURTAGE / 100 - fraisDeduits)
          const stdAMO      = assiette * STD_AMO / 100
          const remiseCourtage = Math.max(0, stdCourtage - honCourtage)
          const remiseAMO      = Math.max(0, stdAMO - honAMO)

          return {
            totalTTC, assiette, fraisTTC, honCourtage, honAMO,
            stdCourtage, stdAMO, remiseCourtage, remiseAMO, tauxC, tauxA,
            totalCourtage: totalTTC + honCourtage + fraisTTC,
            totalAMO:      totalTTC + honAMO + fraisTTC,
          }
        }

        // Frise : bases figées (chronologiques) + simulations manuelles. La dernière
        // base = base courante (mise en avant) ; les précédentes = historique repliable.
        const basesTri = simulations.filter(s => s.type === 'base').sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''))
        const baseCourante = basesTri.find(b => b.est_base_courante) || basesTri[basesTri.length - 1] || null
        const basesHistorique = basesTri.filter(b => b.id !== baseCourante?.id)
        const manuelles = simulations.filter(s => s.type !== 'base')
        const colonnes = [
          ...(historiqueBasesOuvert ? basesHistorique : []),
          ...(baseCourante ? [baseCourante] : []),
          ...manuelles,
        ]
        const estBaseHisto = (sim) => sim.type === 'base' && sim.id !== baseCourante?.id
        const estBaseCourante = (sim) => sim.type === 'base' && sim.id === baseCourante?.id

        return (
        <div style={{display:'flex', flexDirection:'column', gap:14}}>
          <div className="card" style={{padding:'14px 22px', display:'flex', justifyContent:'space-between', alignItems:'center', gap:12, flexWrap:'wrap'}}>
            <div>
              <h2 className="page" style={{fontSize:15}}>Comparateur de devis</h2>
              <div className="eyebrow" style={{marginTop:4}}>Simule des scénarios : inclusion des devis, montants ajustés, taux d&apos;honoraires.</div>
            </div>
            <div style={{display:'flex', gap:10, alignItems:'center', flexWrap:'wrap'}}>
              {basesHistorique.length > 0 && (
                <button onClick={() => setHistoriqueBasesOuvert(o => !o)} className="btn btn-ghost" style={{fontSize:12}}>
                  {historiqueBasesOuvert ? '▾' : '▸'} Historique bases ({basesHistorique.length})
                </button>
              )}
              <button onClick={ajouterSimulation} className="btn btn-primary" style={{fontSize:12.5}}>
                <PlusIcon /> Nouvelle simulation
              </button>
            </div>
          </div>

          {loadingComparateur ? (
            <div className="card" style={{padding:40, textAlign:'center', color:'var(--ink-500)', fontSize:13}}>Chargement…</div>
          ) : devis.length === 0 ? (
            <div className="card" style={{padding:40, textAlign:'center', color:'var(--ink-500)', fontSize:13}}>Aucun devis à comparer — ajoute des devis dans l&apos;onglet « Devis & artisans ».</div>
          ) : simulations.length === 0 ? (
            <div className="card" style={{padding:40, textAlign:'center', color:'var(--ink-500)', fontSize:13}}>Aucune simulation — clique « Nouvelle simulation ».</div>
          ) : (
            <div className="card" style={{padding:0, overflowX:'auto'}}>
              <table style={{width:'100%', borderCollapse:'collapse', fontSize:12.5, minWidth: 320 + colonnes.length * 180}}>
                <thead>
                  <tr>
                    <th style={{...thStyle, textAlign:'left', minWidth:190}}>Devis / artisan</th>
                    {colonnes.map(sim => {
                      const histo = estBaseHisto(sim), courante = estBaseCourante(sim)
                      return (
                      <th key={sim.id} style={{...thStyle, minWidth:170, background: courante ? 'rgba(99,102,241,0.06)' : histo ? 'var(--surface-2)' : undefined}}>
                        <div style={{display:'flex', flexDirection:'column', gap:4, alignItems:'center'}}>
                          <span style={{fontWeight: histo ? 500 : 700, color: histo ? 'var(--ink-500)' : 'var(--ink-900)', fontSize: histo ? 11.5 : 12.5}}>{sim.nom}</span>
                          {(courante || histo) && (
                            <span style={{fontSize:11, fontWeight:600, textTransform:'uppercase', letterSpacing:'0.04em', color: courante ? 'var(--ink-900)' : 'var(--ink-400)'}}>
                              {courante ? '● Base courante' : 'Base · historique'}
                            </span>
                          )}
                          {editingTaux === sim.id ? (
                            <TauxEditor sim={sim} onSave={saveTaux} onCancel={() => setEditingTaux(null)} />
                          ) : (
                            <button onClick={() => setEditingTaux(sim.id)} style={linkBtn}>
                              Courtage&nbsp;{sim.taux_courtage}% · AMO&nbsp;{sim.taux_amo}%
                            </button>
                          )}
                          <button onClick={() => telechargerRecapSimulation(sim)} disabled={recapSimId === sim.id}
                            title="Télécharger le récap financier (PDF)"
                            style={{ ...linkBtn, display:'inline-flex', alignItems:'center', gap:3, opacity: recapSimId === sim.id ? 0.5 : 1 }}>
                            {recapSimId === sim.id ? '… PDF' : '⬇ PDF'}
                          </button>
                        </div>
                      </th>
                    )})}
                  </tr>
                </thead>
                <tbody>
                  {devis.map(d => (
                    <tr key={d.id} style={{borderTop:'1px solid var(--ink-100)'}}>
                      <td style={{...tdStyle, textAlign:'left', whiteSpace:'normal'}}>
                        <div style={{fontWeight:600, color:'var(--ink-900)'}}>{d.artisan?.entreprise || '—'}</div>
                        {d.artisan?.metier && <div style={{fontSize:11, color:'var(--ink-500)'}}>{d.artisan.metier}</div>}
                        {d.statut === 'refuse' && <div style={{marginTop:4}}><Badge tone="bad">Refusé · hors total</Badge></div>}
                      </td>
                      {colonnes.map(sim => {
                        const l = ligneFor(sim, d.id)
                        if (!l) return <td key={sim.id} style={{...tdStyle, color:'var(--ink-500)'}}>—</td>
                        return (
                          <td key={sim.id} style={{...tdStyle, opacity: l.inclus ? 1 : 0.45}}>
                            <div style={{display:'flex', alignItems:'center', justifyContent:'center', gap:6}}>
                              <button onClick={() => toggleInclus(sim.id, l.id, !l.inclus)}
                                title={l.inclus ? 'Exclure de la simulation' : 'Inclure dans la simulation'}
                                style={{border:'none', background:'none', cursor:'pointer', fontSize:13, fontWeight:700, color: l.inclus ? '#15803d' : '#b91c1c'}}>
                                {l.inclus ? '✓' : '✗'}
                              </button>
                              {editingMontant === l.id ? (
                                <input type="number" autoFocus defaultValue={l.montant_ttc_override ?? ''}
                                  placeholder={String(d.montant_ttc ?? '')}
                                  onBlur={e => saveMontant(sim.id, l.id, e.target.value)}
                                  onKeyDown={e => { if (e.key === 'Enter') e.target.blur() }}
                                  style={{width:90, fontSize:12, padding:'2px 4px', border:'1px solid var(--ink-200)', borderRadius:6, textAlign:'right'}} />
                              ) : (
                                <button onClick={() => setEditingMontant(l.id)} className="tnum"
                                  title={l.inclus ? 'Modifier le montant pour cette simulation' : 'Exclu — non compté dans le total'}
                                  style={{border:'none', background:'none', cursor:'pointer', color: l.montant_ttc_override != null ? 'var(--ink-900)' : 'var(--ink-700)', fontWeight: l.montant_ttc_override != null ? 700 : 400, textDecoration: l.inclus ? 'none' : 'line-through'}}>
                                  {fmt(montantLigne(l))}
                                </button>
                              )}
                            </div>
                            {/* Sélecteur de version (4b) — si le devis a plusieurs versions. */}
                            {versionsDevis[d.id]?.length > 1 && (
                              sim.type === 'base' ? (
                                <div style={{fontSize:11, color:'var(--ink-500)', marginTop:3}}>
                                  {l.devis_version_id ? `v${versionById[l.devis_version_id]?.version_num ?? '?'}` : 'actuelle'}
                                </div>
                              ) : (
                                <select value={l.devis_version_id || ''}
                                  onChange={e => saveVersionLigne(sim.id, l.id, e.target.value)}
                                  title="Version du devis utilisée pour cette simulation"
                                  style={{marginTop:3, fontSize:11, padding:'1px 3px', border:'1px solid var(--ink-200)', borderRadius:4, color:'var(--ink-600)', maxWidth:130}}>
                                  <option value="">Actuelle</option>
                                  {versionsDevis[d.id].map(v => (
                                    <option key={v.id} value={v.id}>v{v.version_num} · {fmt(v.montant_ttc || 0)}</option>
                                  ))}
                                </select>
                              )
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  ))}

                  <tr style={{borderTop:'2px solid var(--ink-300)', background:'var(--surface-2)'}}>
                    <td style={{...tdStyle, textAlign:'left', fontWeight:700}}>Total TTC</td>
                    {colonnes.map(sim => <td key={sim.id} style={{...tdStyle, fontWeight:700}} className="tnum">{fmt(totauxSim(sim).totalTTC)}</td>)}
                  </tr>
                  {fraisTTC > 0 && (
                    <tr style={{borderTop:'1px solid var(--ink-100)'}}>
                      <td style={{...tdStyle, textAlign:'left'}}>
                        Frais de consultation
                        {fraisStatut === 'rembourse' && <span style={{fontSize:10.5, color:'var(--ink-500)'}}> · déduits des honoraires</span>}
                      </td>
                      {colonnes.map(sim => <td key={sim.id} style={tdStyle} className="tnum">{fmt(fraisTTC)}</td>)}
                    </tr>
                  )}
                  <tr style={{borderTop:'1px solid var(--ink-100)'}}>
                    <td style={{...tdStyle, textAlign:'left'}}>Honoraires courtage</td>
                    {colonnes.map(sim => {
                      const t = totauxSim(sim)
                      return (
                        <td key={sim.id} style={tdStyle} className="tnum">
                          {t.remiseCourtage > 0.005 && (
                            <span style={{textDecoration:'line-through', color:'var(--ink-400)', marginRight:6, fontSize:11.5}}>{fmt(t.stdCourtage)}</span>
                          )}
                          {fmt(t.honCourtage)}
                        </td>
                      )
                    })}
                  </tr>
                  <tr>
                    <td style={{...tdStyle, textAlign:'left'}}>Honoraires AMO</td>
                    {colonnes.map(sim => {
                      const t = totauxSim(sim)
                      return (
                        <td key={sim.id} style={tdStyle} className="tnum">
                          {t.remiseAMO > 0.005 && (
                            <span style={{textDecoration:'line-through', color:'var(--ink-400)', marginRight:6, fontSize:11.5}}>{fmt(t.stdAMO)}</span>
                          )}
                          {fmt(t.honAMO)}
                        </td>
                      )
                    })}
                  </tr>
                  {colonnes.some(sim => totauxSim(sim).remiseCourtage > 0.005 || totauxSim(sim).remiseAMO > 0.005) && (
                    <tr>
                      <td style={{...tdStyle, textAlign:'left', color:'#15803d'}}>Remise accordée</td>
                      {colonnes.map(sim => {
                        const t = totauxSim(sim)
                        const r = Math.max(t.remiseCourtage, t.remiseAMO)
                        return <td key={sim.id} style={{...tdStyle, color: r > 0.005 ? '#15803d' : 'var(--ink-400)'}} className="tnum">{r > 0.005 ? `− ${fmt(r)}` : '—'}</td>
                      })}
                    </tr>
                  )}
                  <tr style={{borderTop:'1px solid var(--ink-200)'}}>
                    <td style={{...tdStyle, textAlign:'left', fontWeight:700, color:'var(--ink-900)'}}>Total chantier courtage</td>
                    {colonnes.map(sim => <td key={sim.id} style={{...tdStyle, fontWeight:700, color:'var(--ink-900)'}} className="tnum">{fmt(totauxSim(sim).totalCourtage)}</td>)}
                  </tr>
                  <tr>
                    <td style={{...tdStyle, textAlign:'left', fontWeight:700, color:'var(--ink-900)'}}>Total chantier AMO</td>
                    {colonnes.map(sim => <td key={sim.id} style={{...tdStyle, fontWeight:700, color:'var(--ink-900)'}} className="tnum">{fmt(totauxSim(sim).totalAMO)}</td>)}
                  </tr>
                  <tr style={{borderTop:'1px solid var(--ink-100)'}}>
                    <td style={tdStyle}></td>
                    {colonnes.map(sim => (
                      <td key={sim.id} style={tdStyle}>
                        {sim.type !== 'base' && (
                          <button onClick={() => supprimerSimulation(sim.id)} className="btn btn-ghost" style={{fontSize:11, color:'#b91c1c'}}>Supprimer</button>
                        )}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
        )
      })()}

      {/* ── PLANNING ── */}
      {onglet === 'planning' && (
      <div style={{display:'flex',flexDirection:'column',gap:16}}>

        {/* Lots / sous-lots + Gantt (éditeur repliable en haut, puis le visuel). */}
        <LotsPanel id={id} devis={devis} interventionsDossier={interventionsDossier} onMajIntervention={majInterventionDates} setErreur={setErreur} />

        {/* Planning : RDV pleine largeur (les interventions vivent désormais dans le Gantt ci-dessus). */}
        {/* Card RDV */}
          <div className="card" style={{padding:0, overflow:'hidden'}}>
            <div style={{padding:'14px 22px', display:'flex', justifyContent:'space-between', alignItems:'center', borderBottom:'1px solid var(--ink-200)'}}>
              <div>
                <h2 className="page" style={{fontSize:15}}>Rendez-vous</h2>
                <div className="eyebrow" style={{marginTop:4}}>{rdvsDossier.length} RDV planifié{rdvsDossier.length > 1 ? 's' : ''}</div>
              </div>
              <button onClick={() => setModalRdvOuvert(true)} className="btn btn-primary" style={{fontSize:12.5}}>
                <PlusIcon /> Nouveau RDV
              </button>
            </div>
            <div style={{padding:'4px 16px'}}>
              {rdvsDossier.length === 0 ? (
                <div style={{padding:30, textAlign:'center', color:'var(--ink-500)', fontSize:13}}>Aucun rendez-vous</div>
              ) : rdvsDossier.map(r => {
                const dt = new Date(r.date_heure)
                const isPast = dt < new Date()
                const day = dt.toLocaleDateString('fr-FR', { day:'2-digit' })
                const month = dt.toLocaleDateString('fr-FR', { month:'short' }).replace('.','')
                const time = dt.toLocaleTimeString('fr-FR', { hour:'2-digit', minute:'2-digit' })
                const cfg = {
                  visite_technique_client:  { label:'R1 — Visite client',         color:'var(--ink-900)' },
                  visite_technique_artisan: { label:'R2 — Visite artisan',        color:'#16a34a' },
                  presentation_devis:       { label:'R3 — Présentation devis',    color:'#f59e0b' },
                  suivi:                    { label:'Suivi de chantier',          color:'#7c3aed' },
                  reception:                { label:'Réception',                  color:'#10b981' },
                  etude:                    { label:'Étude/conception',           color:'#e05252' },
                  autres:                   { label: r.titre || 'Autre RDV',      color:'#94a3b8' },
                }[r.type_rdv] || { label:r.type_rdv, color:'#94a3b8' }
                return (
                  <div key={r.id} style={{
                    display:'grid', gridTemplateColumns:'56px 4px 1fr auto', gap:14,
                    padding:'12px 0', borderBottom:'1px solid var(--ink-100)', alignItems:'center',
                    opacity: isPast ? 0.55 : 1,
                  }}>
                    <div style={{textAlign:'center'}}>
                      <div className="tnum" style={{fontSize:18, fontWeight:800, color:'var(--ink-900)', lineHeight:1}}>{day}</div>
                      <div style={{fontSize:11, fontWeight:700, color:'var(--ink-500)', textTransform:'uppercase', marginTop:2, letterSpacing:0.04}}>{month}</div>
                    </div>
                    <div style={{width:4, alignSelf:'stretch', borderRadius:99, background: cfg.color}}/>
                    <div style={{minWidth:0}}>
                      <div className="clip-1" style={{fontSize:13, fontWeight:600, color:'var(--ink-900)'}}>{cfg.label}</div>
                      <div className="clip-1" style={{fontSize:11.5, color:'var(--ink-500)', marginTop:2}}>
                        {time} · {r.duree_minutes}min{r.artisan ? ` · ${r.artisan.entreprise}` : ''}
                        {r.notes && ` · ${r.notes}`}
                      </div>
                    </div>
                    <div style={{display:'flex', gap:4}}>
                      <button onClick={() => { setRdvEnEdition({ ...r, date_heure: instantToParisLocal(r.date_heure), artisans_ids: idsArtisansDepuisRdv(r) }); setModalRdvOuvert(true) }}
                        className="btn btn-ghost" style={{padding:'4px 6px'}} title="Modifier">
                        <EditIcon />
                      </button>
                      <button onClick={() => supprimerRdvDossier(r.id)}
                        className="btn btn-ghost" style={{padding:'4px 6px', color:'#b91c1c'}} title="Supprimer">
                        <span style={{fontSize:14, lineHeight:1}}>×</span>
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

        {/* Modal RDV (maquette) */}
        {modalRdvOuvert && (() => {
          const edit = !!rdvEnEdition
          const form = edit ? rdvEnEdition : nouveauRdvDossier
          const setForm = edit
            ? (patch) => setRdvEnEdition(r => ({ ...r, ...(typeof patch === 'function' ? patch(r) : patch) }))
            : (patch) => setNouveauRdvDossier(f => ({ ...f, ...(typeof patch === 'function' ? patch(f) : patch) }))
          // Réception : artisans ayant un DEVIS ACCEPTÉ sur ce chantier (devis est déjà
          // restreint au dossier courant → filtre sur statut seul). En édition, on conserve
          // l'artisan déjà choisi même sans devis accepté (donnée historique) pour ne pas le
          // faire disparaître du sélecteur.
          const artisansReceptionList = (() => {
            const m = new Map()
            devis.filter(d => d.statut === 'accepte' && d.artisan).forEach(d => m.set(d.artisan.id, d.artisan))
            if (form.artisan_id && form.artisan && !m.has(form.artisan_id)) m.set(form.artisan.id, form.artisan)
            return [...m.values()]
          })()
          const types = [
            { k: 'visite_technique_client',  l: 'R1',       sub: 'Visite client',        color: 'var(--ink-900)' },
            { k: 'visite_technique_artisan', l: 'R2',       sub: 'Visite artisan',       color: '#16a34a' },
            { k: 'presentation_devis',       l: 'R3',       sub: 'Présentation devis',   color: '#f59e0b' },
            { k: 'suivi',                    l: 'Suivi',    sub: 'Suivi de chantier',    color: '#7c3aed' },
            { k: 'reception',                l: 'Réception',sub: 'Réception',            color: '#10b981' },
            { k: 'etude',                    l: 'Étude',    sub: 'Étude/conception',     color: '#e05252' },
            { k: 'autres',                   l: 'Autre',    sub: 'RDV libre',            color: '#94a3b8' },
          ]
          const dateOnly = (form.date_heure || '').slice(0, 10)
          const timeOnly = (form.date_heure || '').slice(11, 16)
          const setDateHeure = (date, heure) => {
            const d = date || dateOnly
            const h = heure || timeOnly || '09:00'
            if (!d) return
            setForm({ date_heure: `${d}T${h}` })
          }
          const closeModal = () => { setModalRdvOuvert(false); setRdvEnEdition(null) }
          const valid = !!form.date_heure
          return (
            <ModalShell
              title={edit ? 'Modifier le rendez-vous' : 'Nouveau rendez-vous'}
              subtitle={`${dossier.reference} · ${nomComplet}`}
              onClose={closeModal}
              width={580}
              footer={(<>
                <button className="btn btn-ghost" onClick={closeModal}>Annuler</button>
                <button className="btn btn-primary" disabled={!valid}
                  onClick={edit ? modifierRdvDossier : sauvegarderRdvDossier}>
                  <CalIcon /> {edit ? 'Enregistrer' : 'Créer le RDV'}
                </button>
              </>)}
            >
              <div style={{padding:24, display:'flex', flexDirection:'column', gap:14}}>
                <ModalField label="Type de rendez-vous" required>
                  <div style={{display:'grid', gridTemplateColumns:'repeat(4, 1fr)', gap:6}}>
                    {types.map(t => {
                      const active = form.type_rdv === t.k
                      return (
                        <button key={t.k} type="button" onClick={() => setForm(f => ({ type_rdv: t.k, artisan_id: '' }))}
                          style={{
                            padding:'10px 6px', borderRadius:8, border:'1px solid',
                            borderColor: active ? t.color : 'var(--ink-200)',
                            background: active ? `${t.color}15` : '#fff',
                            color: active ? t.color : 'var(--ink-700)',
                            cursor:'pointer', fontWeight:700, fontSize:13,
                            display:'flex', flexDirection:'column', alignItems:'center', gap:2,
                            transition:'all 150ms',
                          }}>
                          <span>{t.l}</span>
                          <span style={{fontSize:11, fontWeight:600, opacity:0.85}}>{t.sub}</span>
                        </button>
                      )
                    })}
                  </div>
                </ModalField>

                {form.type_rdv === 'autres' && (
                  <ModalField label="Titre du rendez-vous" required>
                    <input className="input" type="text"
                      value={form.titre || ''}
                      onChange={e => setForm({ titre: e.target.value })}
                      placeholder="Ex : Réunion de chantier, Appel fournisseur…"
                      style={{height:38, padding:'0 12px', fontSize:13}} />
                  </ModalField>
                )}

                <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:14}}>
                  <ModalField label="Date" required>
                    <input className="input" type="date"
                      value={dateOnly}
                      onChange={e => setDateHeure(e.target.value, null)}
                      style={{height:38, padding:'0 12px', fontSize:13}} />
                  </ModalField>
                  <ModalField label="Heure">
                    <input className="input" type="time"
                      value={timeOnly}
                      onChange={e => setDateHeure(null, e.target.value)}
                      style={{height:38, padding:'0 12px', fontSize:13}} />
                  </ModalField>
                  <ModalField label="Durée">
                    <select className="input"
                      value={form.duree_minutes || 60}
                      onChange={e => setForm({ duree_minutes: e.target.value })}
                      style={{height:38, padding:'0 12px', fontSize:13}}>
                      <option value={30}>30 min</option>
                      <option value={60}>1h</option>
                      <option value={90}>1h30</option>
                      <option value={120}>2h</option>
                      <option value={180}>3h</option>
                    </select>
                  </ModalField>
                  <ModalField label="Lieu">
                    <LieuPicker value={form.lieu || 'client'} onChange={v => setForm({ lieu: v })} />
                  </ModalField>
                </div>

                {/* ADRESSE PROPRE AU RENDEZ-VOUS (14/09).
                    Vide = l'adresse du chantier (ou de l'agence) part dans les calendriers,
                    et elle suit automatiquement si le chantier déménage. On ne remplit ce
                    champ QUE pour un rendez-vous qui se tient ailleurs : showroom, notaire,
                    mairie.
                    Il est aussi le miroir du pull : une adresse corrigée depuis l'agenda du
                    téléphone revient ici. Sans ce champ, elle serait enregistrée mais
                    invisible, et l'écart entre l'agenda et BATILIS resterait inexplicable. */}
                <ModalField label="Adresse du rendez-vous">
                  <input className="input" type="text"
                    value={form.adresse || ''}
                    onChange={e => setForm({ adresse: e.target.value })}
                    placeholder={form.lieu === 'agence' ? "Vide = l'adresse de l'agence" : "Vide = l'adresse du chantier"}
                    style={{height:38, padding:'0 12px', fontSize:13}} />
                </ModalField>

                {/* Entreprises conviées — PLUSIEURS depuis le 09/09. Une réunion de
                    chantier à deux entreprises devait pouvoir les prévenir toutes les
                    deux ; avec un sélecteur unique, aucune ne recevait de rappel.
                    Affiché sur TOUS les types : une réunion « Autre » convie souvent
                    des artisans sans que le client soit là. */}
                <ModalField label="Entreprises conviées">
                  {(() => {
                    const liste = form.type_rdv === 'reception' ? artisansReceptionList : artisans
                    const choisis = form.artisans_ids || []
                    const basculer = (aid) => setForm(f => {
                      const actuels = f.artisans_ids || []
                      return { artisans_ids: actuels.includes(aid) ? actuels.filter(x => x !== aid) : [...actuels, aid] }
                    })
                    if (liste.length === 0) {
                      return <div style={{fontSize:11.5, color:'var(--ink-500)'}}>
                        {form.type_rdv === 'reception' ? 'Aucun artisan avec devis signé sur ce chantier' : 'Aucun artisan sur ce chantier'}
                      </div>
                    }
                    return (
                      <div style={{display:'flex', flexDirection:'column', gap:6, maxHeight:150, overflowY:'auto'}}>
                        {liste.map(a => (
                          <label key={a.id} style={{display:'flex', alignItems:'center', gap:8, fontSize:13, cursor:'pointer'}}>
                            <input type="checkbox" checked={choisis.includes(a.id)} onChange={() => basculer(a.id)} />
                            <span>{a.entreprise}</span>
                          </label>
                        ))}
                        {choisis.length > 1 && (
                          <div style={{fontSize:11.5, color:'var(--ink-500)'}}>
                            Chacune recevra son rappel la veille.
                          </div>
                        )}
                      </div>
                    )
                  })()}
                </ModalField>

                {/* Prévenir le client — le TYPE ne donne qu'un défaut. « Des fois on peut
                    l'attendre » : une visite d'artisan peut se faire en sa présence, un
                    suivi aussi. Tant que la case n'est pas touchée, la ligne reste à NULL
                    en base et suit la règle métier. */}
                <ModalField label="Rappel au client">
                  {(() => {
                    const defaut = prevenirClientParDefaut(form.type_rdv)
                    const coche = form.prevenir_client ?? defaut
                    return (
                      <label style={{display:'flex', alignItems:'center', gap:8, fontSize:13, cursor:'pointer'}}>
                        <input type="checkbox" checked={coche}
                          onChange={e => setForm({ prevenir_client: e.target.checked })} />
                        <span>Prévenir le client la veille{coche === defaut ? ' (défaut pour ce type)' : ''}</span>
                      </label>
                    )
                  })()}
                </ModalField>

                <ModalField label="Notes">
                  <textarea className="input"
                    value={form.notes || ''}
                    onChange={e => setForm({ notes: e.target.value })}
                    rows={3} placeholder="Points à aborder, préparation…"
                    style={{minHeight:80, padding:12, fontSize:13, lineHeight:1.5, resize:'vertical'}} />
                </ModalField>

                {/* Cible calendrier (lot 3b) — INERTE : le push lit encore GOOGLE_CALENDAR_ID (lot 4). */}
                {cibles.length > 0 && (
                  <ModalField label="Calendrier">
                    <select className="input"
                      value={form.cible_id || ''}
                      onChange={e => setForm({ cible_id: e.target.value })}
                      style={{height:38, padding:'0 12px', fontSize:13}}>
                      <option value="">— Choisir un calendrier —</option>
                      {cibles.map(c => <option key={c.id} value={c.id}>{libelleCible(c)}</option>)}
                    </select>
                  </ModalField>
                )}
              </div>
            </ModalShell>
          )
        })()}

      </div>
      )}

      {/* Modal Intervention edit — global (fixed overlay) */}
      {modalInterventionOuvert && interventionEnEdition && (() => {
        const i = interventionEnEdition
        const setI = (patch) => setInterventionEnEdition(prev => ({ ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) }))
        const closeModal = () => { setModalInterventionOuvert(false); setInterventionEnEdition(null) }
        const valid = i.type_intervention === 'periode'
          ? (!!i.date_debut && !!i.date_fin)
          : (i.jours_specifiques || []).length > 0
        return (
          <ModalShell
            title="Modifier l'intervention"
            subtitle={i.artisan?.entreprise || ''}
            onClose={closeModal}
            width={580}
            footer={(<>
              <button className="btn btn-ghost" onClick={closeModal}>Annuler</button>
              <button className="btn btn-primary" disabled={!valid} onClick={modifierInterventionDossier}>
                <CalIcon /> Enregistrer
              </button>
            </>)}
          >
            <div style={{padding:24, display:'flex', flexDirection:'column', gap:14}}>

              {/* Artisan (affichage) */}
              <div style={{
                display:'flex', alignItems:'center', gap:10, padding:'10px 14px',
                border:'1px solid #c7d2fe', borderRadius:10, background:'#eef2ff',
              }}>
                <div style={{
                  width:32, height:32, borderRadius:8, background:'#e0e7ff',
                  color:'var(--ink-900)', display:'grid', placeItems:'center',
                }}><HammerIcon /></div>
                <div style={{flex:1, minWidth:0}}>
                  <div style={{fontSize:13, fontWeight:700, color:'var(--ink-900)'}}>{i.artisan?.entreprise || '—'}</div>
                </div>
              </div>

              <ModalField label="Type d'intervention">
                <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:6}}>
                  {[
                    { v: 'periode',           l: 'Période continue', sub: 'du X au Y' },
                    { v: 'jours_specifiques', l: 'Jours spécifiques', sub: 'liste de dates' },
                  ].map(o => {
                    const active = i.type_intervention === o.v
                    return (
                      <button key={o.v} type="button" onClick={() => setI({ type_intervention: o.v, jours_specifiques: [] })}
                        style={{
                          padding:'10px 12px', borderRadius:8, border:'1px solid',
                          borderColor: active ? '#6366f1' : 'var(--ink-200)',
                          background: active ? '#eef2ff' : '#fff',
                          color: active ? 'var(--ink-900)' : 'var(--ink-700)',
                          cursor:'pointer', fontWeight:700, fontSize:13,
                          display:'flex', flexDirection:'column', gap:2, alignItems:'flex-start',
                        }}>
                        <span>{o.l}</span>
                        <span style={{fontSize:11, fontWeight:500, opacity:0.8}}>{o.sub}</span>
                      </button>
                    )
                  })}
                </div>
              </ModalField>

              {i.type_intervention === 'periode' && (
                <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:14}}>
                  <ModalField label="Date de début" required>
                    <input className="input" type="date" value={i.date_debut || ''}
                      onChange={e => setI({ date_debut: e.target.value })}
                      style={{height:38, padding:'0 12px', fontSize:13}} />
                  </ModalField>
                  <ModalField label="Date de fin" required>
                    <input className="input" type="date" value={i.date_fin || ''}
                      onChange={e => setI({ date_fin: e.target.value })}
                      style={{height:38, padding:'0 12px', fontSize:13}} />
                  </ModalField>
                </div>
              )}

              {i.type_intervention === 'jours_specifiques' && (
                <ModalField label="Ajouter des jours">
                  <AjoutJour onAjout={date => setI(prev => ({
                    ...prev,
                    jours_specifiques: (prev.jours_specifiques || []).includes(date)
                      ? prev.jours_specifiques
                      : [...(prev.jours_specifiques || []), date].sort(),
                  }))} />
                  {(i.jours_specifiques || []).length > 0 && (
                    <div style={{display:'flex', flexWrap:'wrap', gap:6, marginTop:8}}>
                      {(i.jours_specifiques || []).map(j => (
                        <span key={j} style={{
                          display:'inline-flex', alignItems:'center', gap:4,
                          fontSize:11.5, fontWeight:600, background:'#eef2ff', color:'var(--ink-900)',
                          padding:'4px 10px', borderRadius:99, border:'1px solid #c7d2fe',
                        }}>
                          {new Date(j).toLocaleDateString('fr-FR')}
                          <button onClick={() => setI(p => ({ ...p, jours_specifiques: p.jours_specifiques.filter(d => d !== j) }))}
                            style={{border:'none', background:'transparent', color:'var(--ink-900)', cursor:'pointer', fontSize:14, lineHeight:1, padding:0, marginLeft:2}}>×</button>
                        </span>
                      ))}
                    </div>
                  )}
                </ModalField>
              )}

              <ModalField label="Lieu">
                <LieuPicker value={i.lieu || 'client'} onChange={v => setI({ lieu: v })} />
              </ModalField>

              <ModalField label="Horaire">
                <label style={{
                  display:'flex', alignItems:'center', gap:8, padding:'8px 12px',
                  border:'1px solid var(--ink-200)', borderRadius:8, cursor:'pointer', fontSize:13,
                }}>
                  <input type="checkbox" checked={!i.heure_debut}
                    onChange={e => setI({ heure_debut: e.target.checked ? '' : '08:00' })}
                    style={{accentColor:'#6366f1'}} />
                  <span style={{color:'var(--ink-700)', fontWeight:500}}>Journée entière</span>
                </label>
                {i.heure_debut && (
                  <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:10, marginTop:8}}>
                    <input className="input" type="time" value={i.heure_debut}
                      onChange={e => setI({ heure_debut: e.target.value })}
                      style={{height:38, padding:'0 12px', fontSize:13}} />
                    <select className="input" value={i.duree_minutes || 60}
                      onChange={e => setI({ duree_minutes: Number(e.target.value) })}
                      style={{height:38, padding:'0 12px', fontSize:13}}>
                      {[30,60,90,120,180,240,300,360,480].map(m => (
                        <option key={m} value={m}>{m < 60 ? `${m} min` : `${m/60}h${m%60 ? m%60 : ''}`}</option>
                      ))}
                    </select>
                  </div>
                )}
              </ModalField>

              <ModalField label="Notes">
                <textarea className="input" value={i.notes || ''}
                  onChange={e => setI({ notes: e.target.value })}
                  rows={3} placeholder="Précisions, accès chantier, contact site…"
                  style={{minHeight:80, padding:12, fontSize:13, lineHeight:1.5, resize:'vertical'}} />
              </ModalField>

              {/* Cible calendrier (lot 3b) — INERTE : le push lit encore GOOGLE_CALENDAR_ID (lot 4). */}
              {cibles.length > 0 && (
                <ModalField label="Calendrier">
                  <select className="input"
                    value={i.cible_id || ''}
                    onChange={e => setI({ cible_id: e.target.value })}
                    style={{height:38, padding:'0 12px', fontSize:13}}>
                    <option value="">— Choisir un calendrier —</option>
                    {cibles.map(c => <option key={c.id} value={c.id}>{libelleCible(c)}</option>)}
                  </select>
                </ModalField>
              )}

            </div>
          </ModalShell>
        )
      })()}

      {/* Lots / sous-lots + Gantt : désormais intégrés dans l'onglet Planning (plus d'onglet dédié). */}

      {/* ── RAPPORTS DE VISITE — NOUVEAU système (liste de visites → page par visite) ── */}
      {onglet === 'cr' && (
        <CRVisitesPanel id={id} setErreur={setErreur} setSucces={setSucces} setAnnot={setAnnot}
          onCreerAncien={() => setCrModal(true)} onEditerAncien={editerCR} onPdfProse={(crId) => generatePDF('cr', crId)} refreshKey={crVersion} />
      )}

      {/* ── ANCIEN PANNEAU DE COMPTES RENDUS — SUPPRIMÉ le 03/09 ──
          203 lignes d'interface masquées par `CR_LEGACY_VISIBLE = false` depuis le
          passage au nouveau système de visites, et donc téléchargées par chaque
          utilisateur à chaque ouverture de fiche sans jamais être affichées.

          ⚠ CE QUI RESTE, ET QUI EST BIEN VIVANT : la modale « CR manuel »
          (`crManuelModal`) et ses fonctions (`editerCR`, `sauvegarderCRManuel`).
          Le NOUVEAU panneau les rappelle par ses props `onCreerAncien` et
          `onEditerAncien` — ce n'est donc PAS du code mort, malgré son nom.
          Récupérable dans l'historique git si besoin. */}

      {/* ── MODAL CR SANS IA ── */}
      {crManuelModal && (
        <ModalShell
          title={crEditId ? '✎ Modifier le CR' : '📝 Nouveau CR sans IA'}
          subtitle={`${dossier.reference} · ${crEditId ? 'édition' : 'saisie manuelle'}`}
          onClose={fermerCRManuel}
          width="min(1000px, 96vw)"
          footer={(<>
            <button onClick={fermerCRManuel} className="btn btn-ghost">Annuler</button>
            <button onClick={() => sauvegarderCRManuel(false)} disabled={crManuelSaving || !crManuelForm.contenu.trim()}
              className="btn btn-ghost" style={{borderColor:'#c7d2fe', color:'var(--ink-900)'}}>
              {crManuelSaving ? 'Enregistrement…' : 'Sauvegarder brouillon'}
            </button>
            <button onClick={() => sauvegarderCRManuel(true)} disabled={crManuelSaving || !crManuelForm.contenu.trim()}
              className="btn btn-primary">
              {crManuelSaving ? '…' : 'Publier au client'}
            </button>
          </>)}
        >
          <div style={{padding:24, display:'flex', flexDirection:'column', gap:14}}>
            <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:14}}>
              <ModalField label="Type de visite">
                <select value={crManuelForm.type_visite}
                  onChange={e => setCrManuelForm(f => ({ ...f, type_visite: e.target.value }))}
                  className="input" style={{height:38, padding:'0 12px', fontSize:13}}>
                  <option value="">— Sélectionner —</option>
                  <option value="r1">R1 — Visite technique</option>
                  <option value="r2">R2 — Visite artisans</option>
                  <option value="r3">R3 — Présentation devis</option>
                  <option value="suivi">Suivi de chantier</option>
                  <option value="reception">Réception</option>
                </select>
              </ModalField>
              <ModalField label="Date de visite">
                <input type="date" value={crManuelForm.date_visite}
                  onChange={e => setCrManuelForm(f => ({ ...f, date_visite: e.target.value }))}
                  className="input" style={{height:38, padding:'0 12px', fontSize:13}} />
              </ModalField>
            </div>

            <ModalField label="Intervenants">
              {(() => {
                const dispo = [...new Set((devis || []).filter(d => ['recu', 'accepte'].includes(d.statut)).map(d => d.artisan?.entreprise).filter(Boolean))]
                const sel = crManuelForm.intervenants.split(',').map(s => s.trim()).filter(Boolean)
                const toggle = (nom) => setCrManuelForm(f => {
                  const cur = f.intervenants.split(',').map(s => s.trim()).filter(Boolean)
                  const next = cur.includes(nom) ? cur.filter(x => x !== nom) : [...cur, nom]
                  return { ...f, intervenants: next.join(', ') }
                })
                return (
                  <>
                    {dispo.length > 0 && (
                      <div style={{display:'flex', flexWrap:'wrap', gap:6, marginBottom:8}}>
                        {dispo.map(nom => {
                          const on = sel.includes(nom)
                          return (
                            <button key={nom} type="button" onClick={() => toggle(nom)}
                              style={{fontSize:12, padding:'4px 10px', borderRadius:99, cursor:'pointer', border:'1px solid', borderColor: on ? '#4f46e5' : 'var(--ink-200)', background: on ? 'rgba(79,70,229,0.08)' : '#fff', color: on ? 'var(--ink-900)' : 'var(--ink-600)', fontWeight: on ? 600 : 400}}>
                              {on ? '✓ ' : ''}{nom}
                            </button>
                          )
                        })}
                      </div>
                    )}
                    <input type="text" value={crManuelForm.intervenants}
                      onChange={e => setCrManuelForm(f => ({ ...f, intervenants: e.target.value }))}
                      placeholder="Noms séparés par des virgules"
                      className="input" style={{height:38, padding:'0 12px', fontSize:13, width:'100%'}} />
                  </>
                )
              })()}
            </ModalField>

            <ModalField label="Photos du chantier à joindre au CR">
              {(() => {
                const dispo = (photos || []).filter(p => p.type_media !== 'video')
                if (dispo.length === 0) return <div style={{fontSize:12, color:'var(--ink-500)'}}>Aucune photo sur ce chantier.</div>
                const CATS = [
                  { k: 'all', l: 'Toutes' },
                  { k: 'avant', l: 'Avant' },
                  { k: 'pendant', l: 'Pendant' },
                  { k: 'apres', l: 'Après' },
                  { k: 'maquette', l: 'Maquette' },
                ]
                const filtrees = crManuelPhotoCat === 'all' ? dispo : dispo.filter(p => p.categorie === crManuelPhotoCat)
                const visibles = filtrees.slice(0, crManuelPhotosAff)
                return (
                  <>
                    <div style={{display:'flex', gap:6, flexWrap:'wrap', marginBottom:8}}>
                      {CATS.map(c => {
                        const n = c.k === 'all' ? dispo.length : dispo.filter(p => p.categorie === c.k).length
                        if (n === 0 && c.k !== 'all') return null
                        const active = crManuelPhotoCat === c.k
                        return (
                          <button key={c.k} type="button"
                            onClick={() => { setCrManuelPhotoCat(c.k); setCrManuelPhotosAff(24) }}
                            style={{padding:'4px 10px', borderRadius:99, fontSize:11, fontWeight:600, cursor:'pointer', border:'1px solid', borderColor: active ? '#6366f1' : 'var(--ink-200)', background: active ? '#eef2ff' : '#fff', color: active ? 'var(--ink-900)' : 'var(--ink-600)'}}>
                            {c.l} <span style={{opacity:0.6}}>· {n}</span>
                          </button>
                        )
                      })}
                    </div>
                    <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(84px, 1fr))', gap:8, border:'1px solid var(--ink-200)', borderRadius:10, padding:8, maxHeight:320, overflowY:'auto'}}>
                      {visibles.map(ph => {
                        const on = (crManuelForm.photos || []).includes(ph.url)
                        return (
                          <button key={ph.id || ph.url} type="button"
                            onClick={() => setCrManuelForm(f => {
                              const cur = f.photos || []
                              return { ...f, photos: cur.includes(ph.url) ? cur.filter(u => u !== ph.url) : [...cur, ph.url] }
                            })}
                            style={{position:'relative', padding:0, border:'none', background:'none', cursor:'pointer', aspectRatio:'1', borderRadius:8, overflow:'hidden'}}>
                            {/* eslint-disable-next-line @next/next/no-img-element -- URL signée Supabase : next/image inadapté */}
                            <img src={ph.url_thumb || ph.url_signee} alt="" loading="lazy" decoding="async"
                              onError={e => { if (ph.url_signee && e.currentTarget.src !== ph.url_signee) e.currentTarget.src = ph.url_signee }}
                              style={{width:'100%', height:'100%', objectFit:'cover', display:'block', borderRadius:8, border: on ? '2px solid #4f46e5' : '1px solid var(--ink-200)', opacity: on ? 1 : 0.85}} />
                            {on && <span style={{position:'absolute', top:4, right:4, width:18, height:18, borderRadius:'50%', background:'#4f46e5', color:'#fff', fontSize:11, display:'grid', placeItems:'center'}}>✓</span>}
                          </button>
                        )
                      })}
                    </div>
                    {filtrees.length > visibles.length && (
                      <button type="button" onClick={() => setCrManuelPhotosAff(n => n + 24)} className="btn btn-ghost" style={{fontSize:12, marginTop:8}}>
                        Voir plus ({filtrees.length - visibles.length})
                      </button>
                    )}
                    {(crManuelForm.photos || []).length > 0 && (
                      <div style={{marginTop:8}}>
                        <div style={{fontSize:11, color:'var(--ink-500)', marginBottom:6}}>
                          {crManuelForm.photos.length} photo(s) jointe(s). « ↳ insérer » place la photo à l’endroit du curseur dans le texte ; les non-insérées restent à la fin du PDF.
                        </div>
                        <div style={{display:'flex', gap:8, flexWrap:'wrap'}}>
                          {crManuelForm.photos.map((url, i) => {
                            const ph = (photos || []).find(p => p.url === url)
                            return (
                              <div key={url} style={{display:'flex', flexDirection:'column', alignItems:'center', gap:3, width:64}}>
                                <div style={{position:'relative', width:56, height:56, borderRadius:8, overflow:'hidden', border:'1px solid var(--ink-200)'}}>
                                  {/* eslint-disable-next-line @next/next/no-img-element -- URL signée Supabase : next/image inadapté */}
                                  {ph && <img src={ph.url_thumb || ph.url_signee} alt="" style={{width:'100%', height:'100%', objectFit:'cover'}} />}
                                  <span style={{position:'absolute', top:2, left:2, minWidth:16, height:16, padding:'0 3px', borderRadius:8, background:'#4f46e5', color:'#fff', fontSize:10, display:'grid', placeItems:'center', fontWeight:700}}>{i + 1}</span>
                                </div>
                                <button type="button" onClick={() => insererMarqueurPhoto(ph?.id)} disabled={!ph?.id}
                                  style={{fontSize:10, padding:'2px 6px', borderRadius:6, border:'1px solid #c7d2fe', background:'#eef2ff', color:'var(--ink-900)', cursor: ph?.id ? 'pointer' : 'not-allowed', opacity: ph?.id ? 1 : 0.5}}>
                                  ↳ insérer
                                </button>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )
              })()}
            </ModalField>

            <ModalField label="Contenu du CR" required>
              <textarea ref={crContenuRef} value={crManuelForm.contenu}
                onChange={e => setCrManuelForm(f => ({ ...f, contenu: e.target.value }))}
                rows={10} placeholder="Rédigez ou collez le contenu du rapport de visite…"
                className="input" style={{minHeight:200, padding:12, fontSize:13, lineHeight:1.5, resize:'vertical'}} />
            </ModalField>

          </div>
        </ModalShell>
      )}

      {/* ── MODAL CR AVEC IA (wizard 3 étapes) ── */}
      {annot && (
        <ImageAnnotator src={annot.src} titre={annot.titre} onClose={() => setAnnot(null)} onSave={annot.onSave} />
      )}

      {crModal && <CRGenerationModal id={id} dossier={dossier} devis={devis} artisans={artisans} documents={documents} comptesRendus={comptesRendus} photos={photos} categorie={categorie} setErreur={setErreur} setSucces={setSucces} setComptesRendus={setComptesRendus} setCrModal={setCrModal} setAnnot={setAnnot} />}

      {/* ── MESSAGES (maquette : conversation client AMO) ── */}
      {onglet === 'messages' && dossier?.typologie === 'amo' && (
      <div className="card" style={{padding:0, overflow:'hidden', display:'flex', flexDirection:'column', minHeight:520}}>
        {/* Header */}
        <div style={{padding:'14px 22px', display:'flex', justifyContent:'space-between', alignItems:'center', borderBottom:'1px solid var(--ink-200)', gap:8, flexWrap:'wrap'}}>
          <div>
            <h2 className="page" style={{fontSize:15}}>Conversation client</h2>
            <div className="eyebrow" style={{marginTop:4}}>Visible dans l&apos;espace client AMO · {messages.length} message{messages.length > 1 ? 's' : ''}</div>
          </div>
          <div style={{display:'flex', gap:8, alignItems:'center'}}>
            {nbMsgNonLus > 0 && (
              <Badge tone="bad">{nbMsgNonLus} non lu{nbMsgNonLus > 1 ? 's' : ''}</Badge>
            )}
            <Badge tone="ok">● Temps réel</Badge>
          </div>
        </div>

        {/* Fil des messages */}
        <div style={{
          flex:1, padding:'24px 22px', background:'var(--surface-2)',
          display:'flex', flexDirection:'column', gap:14, overflowY:'auto',
          maxHeight:'min(70vh, 640px)',
        }}>
          {messages.length === 0 ? (
            <div style={{textAlign:'center', color:'var(--ink-500)', fontSize:13, paddingTop:32}}>
              Aucun message pour le moment — démarre la conversation.
            </div>
          ) : (
            messages.map(msg => {
              const isClient = msg.auteur_role === 'client'
              const who = isClient
                ? (msg.auteur?.prenom ? `${msg.auteur.prenom}${msg.auteur.nom ? ' ' + msg.auteur.nom : ''}` : (client ? `${client.prenom || ''} ${client.nom || ''}`.trim() : 'Client'))
                : (msg.auteur?.prenom ? `${msg.auteur.prenom}${msg.auteur.nom ? ' ' + msg.auteur.nom[0] + '.' : ''}` : 'Équipe')
              const when = fmtDateHeureFR(msg.created_at)
              const editable = msg.auteur_id === profile?.id
                && !String(msg.id).startsWith('tmp-')
                && estDansDelaiEdition(msg.created_at)
              return (
                <div key={msg.id} style={{display:'flex', gap:10, justifyContent: isClient ? 'flex-start' : 'flex-end'}}>
                  {isClient && <Avatar name={who} color="#6366f1" size={28} />}
                  <div style={{maxWidth:'min(70%, 420px)', minWidth:0}}>
                    <div style={{
                      background: isClient ? '#fff' : '#6366f1',
                      color: isClient ? 'var(--ink-800)' : '#fff',
                      padding: '10px 14px',
                      borderRadius: isClient ? '12px 12px 12px 4px' : '12px 12px 4px 12px',
                      fontSize: 13.5, lineHeight: 1.5,
                      boxShadow: isClient ? '0 1px 2px rgba(0,0,0,0.04)' : 'none',
                      wordBreak: 'break-word',
                      opacity: String(msg.id).startsWith('tmp-') ? 0.7 : 1,
                    }}>
                      {editingMsgId === msg.id ? (
                        <div style={{display:'flex', flexDirection:'column', gap:6}}>
                          <textarea value={editMsgText} onChange={e => setEditMsgText(e.target.value)} rows={2} autoFocus
                            style={{width:'100%', resize:'vertical', borderRadius:8, border:'1px solid var(--ink-200)', padding:'6px 8px', fontSize:13.5, color:'var(--ink-900)', background:'#fff'}} />
                          {editMsgError && <div style={{fontSize:11, color:'#fecaca', fontWeight:600}}>{editMsgError}</div>}
                          <div style={{display:'flex', gap:8, justifyContent:'flex-end'}}>
                            <button onClick={annulerEditionMsg} style={{fontSize:11, background:'transparent', border:0, color:'inherit', opacity:0.85, cursor:'pointer'}}>Annuler</button>
                            <button onClick={() => modifierMessage(msg)} disabled={!editMsgText.trim()} style={{fontSize:11, fontWeight:700, background:'#fff', color:'var(--ink-900)', border:0, borderRadius:6, padding:'2px 10px', cursor:'pointer'}}>Valider</button>
                          </div>
                        </div>
                      ) : (
                        msg.contenu
                      )}
                    </div>
                    <div style={{fontSize:11, color:'var(--ink-500)', marginTop:4, textAlign: isClient ? 'left' : 'right'}}>
                      {who} · {when}{msg.edited_at ? ' (modifié)' : ''}
                      {editable && editingMsgId !== msg.id && (
                        <button onClick={() => { setEditingMsgId(msg.id); setEditMsgText(msg.contenu); setEditMsgError('') }}
                          style={{marginLeft:8, fontSize:11, background:'transparent', border:0, color:'var(--ink-900)', cursor:'pointer', textDecoration:'underline', padding:0}}>modifier</button>
                      )}
                    </div>
                  </div>
                  {!isClient && <Avatar name={who} color="#4f46e5" size={28} />}
                </div>
              )
            })
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Champ d'envoi */}
        <div style={{padding:'14px 18px', borderTop:'1px solid var(--ink-200)', display:'flex', gap:10, alignItems:'center'}}>
          <input className="input" type="text"
            value={reponseMsg}
            onChange={e => setReponseMsg(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); envoyerReponse() } }}
            placeholder="Écrire un message au client…"
            disabled={sendingMsg}
            style={{flex:1, height:42}} />
          <button onClick={envoyerReponse} disabled={!reponseMsg.trim() || sendingMsg}
            className="btn btn-primary" style={{height:42, flexShrink:0}}>
            {sendingMsg ? '…' : '➤ Envoyer'}
          </button>
        </div>
      </div>
      )}

      {/* Modal Créer Intervention (maquette) */}
      {modalCreerIntervOuvert && (() => {
        const f = nouvIntervForm
        const setF = (patch) => setNouvIntervForm(prev => ({ ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) }))
        const closeModal = () => { setModalCreerIntervOuvert(false); setNouvIntervArtisanId(null) }
        const valid = !!nouvIntervArtisanId && (
          f.type_intervention === 'periode'
            ? (!!f.date_debut && !!f.date_fin && f.date_fin >= f.date_debut)
            : (f.jours_specifiques || []).length > 0
        )
        const artisanSelected = devis.find(d => d.artisan_id === nouvIntervArtisanId)?.artisan
        return (
          <ModalShell
            title="Planifier une intervention"
            subtitle={`${dossier.reference} · ${nomComplet}`}
            onClose={closeModal}
            width={580}
            footer={(<>
              <button className="btn btn-ghost" onClick={closeModal}>Annuler</button>
              <button className="btn btn-primary" disabled={!valid || saving} onClick={creerInterventionDossier}>
                <CalIcon /> {saving ? 'Enregistrement…' : 'Planifier'}
              </button>
            </>)}
          >
            <div style={{padding:24, display:'flex', flexDirection:'column', gap:14}}>

              {/* Artisan */}
              <ModalField label="Artisan" required>
                {artisanSelected ? (
                  <div style={{
                    display:'flex', alignItems:'center', gap:10, padding:'10px 14px',
                    border:'1px solid #c7d2fe', borderRadius:10, background:'#eef2ff',
                  }}>
                    <div style={{
                      width:32, height:32, borderRadius:8, background:'#e0e7ff',
                      color:'var(--ink-900)', display:'grid', placeItems:'center',
                    }}>
                      <HammerIcon />
                    </div>
                    <div style={{flex:1, minWidth:0}}>
                      <div style={{fontSize:13, fontWeight:700, color:'var(--ink-900)'}}>{artisanSelected.entreprise}</div>
                      {artisanSelected.metier && <div style={{fontSize:11, color:'var(--ink-900)', marginTop:2}}>{artisanSelected.metier}</div>}
                    </div>
                    <button onClick={() => setNouvIntervArtisanId(null)} className="btn btn-ghost" style={{padding:'2px 8px', fontSize:11}}>Changer</button>
                  </div>
                ) : (
                  <>
                    <select className="input"
                      value={nouvIntervArtisanId || ''}
                      onChange={e => setNouvIntervArtisanId(e.target.value)}
                      style={{height:38, padding:'0 12px', fontSize:13}}>
                      <option value="">— Choisir un artisan (devis signé) —</option>
                      {devis.filter(d => d.statut === 'accepte').map(d => (
                        <option key={d.artisan_id} value={d.artisan_id}>
                          {d.artisan?.entreprise}{d.artisan?.metier ? ` · ${d.artisan.metier}` : ''}
                        </option>
                      ))}
                    </select>
                    {devis.filter(d => d.statut === 'accepte').length === 0 && (
                      <div style={{fontSize:11.5, color:'var(--ink-500)', marginTop:4}}>Aucun artisan avec devis signé sur ce chantier</div>
                    )}
                  </>
                )}
              </ModalField>

              {/* Type d'intervention (segmented) */}
              <ModalField label="Type d'intervention">
                <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:6}}>
                  {[
                    { v: 'periode',            l: 'Période continue', sub: 'du X au Y'   },
                    { v: 'jours_specifiques',  l: 'Jours spécifiques', sub: 'liste de dates' },
                  ].map(o => {
                    const active = f.type_intervention === o.v
                    return (
                      <button key={o.v} type="button" onClick={() => setF({ type_intervention: o.v, jours_specifiques: [] })}
                        style={{
                          padding:'10px 12px', borderRadius:8, border:'1px solid',
                          borderColor: active ? '#6366f1' : 'var(--ink-200)',
                          background: active ? '#eef2ff' : '#fff',
                          color: active ? 'var(--ink-900)' : 'var(--ink-700)',
                          cursor:'pointer', fontWeight:700, fontSize:13,
                          display:'flex', flexDirection:'column', gap:2, alignItems:'flex-start',
                        }}>
                        <span>{o.l}</span>
                        <span style={{fontSize:11, fontWeight:500, opacity:0.8}}>{o.sub}</span>
                      </button>
                    )
                  })}
                </div>
              </ModalField>

              {/* Dates période */}
              {f.type_intervention === 'periode' && (
                <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:14}}>
                  <ModalField label="Date de début" required>
                    <input className="input" type="date" value={f.date_debut}
                      onChange={e => setF({ date_debut: e.target.value })}
                      style={{height:38, padding:'0 12px', fontSize:13}} />
                  </ModalField>
                  <ModalField label="Date de fin" required>
                    <input className="input" type="date" value={f.date_fin}
                      onChange={e => setF({ date_fin: e.target.value })}
                      style={{height:38, padding:'0 12px', fontSize:13}} />
                  </ModalField>
                </div>
              )}

              {/* Jours spécifiques */}
              {f.type_intervention === 'jours_specifiques' && (
                <ModalField label="Ajouter des jours">
                  <AjoutJour onAjout={date => setF(prev => ({
                    ...prev,
                    jours_specifiques: prev.jours_specifiques.includes(date)
                      ? prev.jours_specifiques
                      : [...prev.jours_specifiques, date].sort(),
                  }))} />
                  {f.jours_specifiques.length > 0 && (
                    <div style={{display:'flex', flexWrap:'wrap', gap:6, marginTop:8}}>
                      {f.jours_specifiques.map(j => (
                        <span key={j} style={{
                          display:'inline-flex', alignItems:'center', gap:4,
                          fontSize:11.5, fontWeight:600, background:'#eef2ff', color:'var(--ink-900)',
                          padding:'4px 10px', borderRadius:99, border:'1px solid #c7d2fe',
                        }}>
                          {new Date(j).toLocaleDateString('fr-FR')}
                          <button onClick={() => setF(p => ({ ...p, jours_specifiques: p.jours_specifiques.filter(d => d !== j) }))}
                            style={{border:'none', background:'transparent', color:'var(--ink-900)', cursor:'pointer', fontSize:14, lineHeight:1, padding:0, marginLeft:2}}>×</button>
                        </span>
                      ))}
                    </div>
                  )}
                </ModalField>
              )}

              {/* Lieu */}
              <ModalField label="Lieu">
                <LieuPicker value={f.lieu || 'client'} onChange={v => setF({ lieu: v })} />
              </ModalField>

              {/* Horaire */}
              <ModalField label="Horaire">
                <label style={{
                  display:'flex', alignItems:'center', gap:8, padding:'8px 12px',
                  border:'1px solid var(--ink-200)', borderRadius:8, cursor:'pointer', fontSize:13,
                }}>
                  <input type="checkbox" checked={!f.heure_debut}
                    onChange={e => setF({ heure_debut: e.target.checked ? '' : '08:00' })}
                    style={{accentColor:'#6366f1'}} />
                  <span style={{color:'var(--ink-700)', fontWeight:500}}>Journée entière</span>
                </label>
                {f.heure_debut && (
                  <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:10, marginTop:8}}>
                    <input className="input" type="time" value={f.heure_debut}
                      onChange={e => setF({ heure_debut: e.target.value })}
                      style={{height:38, padding:'0 12px', fontSize:13}} />
                    <select className="input" value={f.duree_minutes}
                      onChange={e => setF({ duree_minutes: Number(e.target.value) })}
                      style={{height:38, padding:'0 12px', fontSize:13}}>
                      {[30,60,90,120,180,240,300,360,480].map(m => (
                        <option key={m} value={m}>{m < 60 ? `${m} min` : `${m/60}h${m%60 ? m%60 : ''}`}</option>
                      ))}
                    </select>
                  </div>
                )}
              </ModalField>

              {/* Notes */}
              <ModalField label="Notes">
                <textarea className="input" value={f.notes}
                  onChange={e => setF({ notes: e.target.value })}
                  rows={3} placeholder="Précisions, accès chantier, contact site…"
                  style={{minHeight:80, padding:12, fontSize:13, lineHeight:1.5, resize:'vertical'}} />
              </ModalField>

              {/* Cible calendrier (lot 3b) — INERTE : le push lit encore GOOGLE_CALENDAR_ID (lot 4). */}
              {cibles.length > 0 && (
                <ModalField label="Calendrier">
                  <select className="input"
                    value={f.cible_id || ''}
                    onChange={e => setF({ cible_id: e.target.value })}
                    style={{height:38, padding:'0 12px', fontSize:13}}>
                    <option value="">— Choisir un calendrier —</option>
                    {cibles.map(c => <option key={c.id} value={c.id}>{libelleCible(c)}</option>)}
                  </select>
                </ModalField>
              )}

            </div>
          </ModalShell>
        )
      })()}

      {/* Visionneuse de document */}
      {docViewer && (
        <DocViewer url={docViewer.url} nom={docViewer.nom} onClose={() => setDocViewer(null)} />
      )}

      {/* Modal d'ajout / édition de devis */}
      <DevisModal
        open={devisModal.open}
        devis={devisModal.devis}
        onClose={() => setDevisModal({ open: false, devis: null })}
        onSave={saveDevisFromModal}
        onAutofill={extraireDevisPdf}
        artisans={artisans}
      />
    </div>
  )
}
