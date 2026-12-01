'use client'
import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react'
import { supabase } from './supabase'
import { isSuperAdminEmail } from './super-admin'
import { estErreurAuth, sessionAVerifier, issueRenouvellementEchoue, prochainDelaiRelance } from './auth-errors'

const AuthContext = createContext(null)

// Clé localStorage de la vue active, namespacée par utilisateur.
const agenceKey = (uid) => `batilis.agenceActive.${uid}`

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [profile, setProfile] = useState(null)
  // profileStatus lève l'ambiguïté de `profile === null` :
  //  'loading' = fetch en cours/non résolu · 'loaded' = profil présent · 'absent' = 0 ligne confirmée.
  // État SÉPARÉ de `initialized` (qui reste posé à true immédiatement, cf. plus bas).
  const [profileStatus, setProfileStatus] = useState('loading')
  const [displayAgenceName, setDisplayAgenceName] = useState(null)
  // Multi-agence : liste des agences (admin uniquement) + vue active.
  // agenceActive : null = Consolidé (pas de filtre) · uuid = une agence choisie.
  const [agences, setAgences] = useState([])
  const [agenceActive, setAgenceActiveState] = useState(null)
  const [initialized, setInitialized] = useState(false)
  const [unreadCount, setUnreadCount] = useState(0)
  const [unreadMessages, setUnreadMessages] = useState(0)
  const prevUserIdRef = useRef(null)

  const loadUnread = useCallback(async (uid) => {
    if (!uid) { setUnreadCount(0); return }
    const { count } = await supabase
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', uid)
      .eq('lu', false)
    setUnreadCount(count || 0)
  }, [])

  // Messages client non lus côté STAFF (pastille navbar). La RLS messages_staff_scope
  // scope déjà aux dossiers visibles (admin = société, agente = ses dossiers) → pas
  // de filtre agence manuel. Ne concerne pas un client (pas de navbar staff).
  const loadUnreadMessages = useCallback(async () => {
    const { count } = await supabase
      .from('messages')
      .select('id', { count: 'exact', head: true })
      .eq('auteur_role', 'client')
      .eq('lu_agence', false)
    setUnreadMessages(count || 0)
  }, [])

  // Nom à afficher dans le header : agence de l'utilisateur si rattaché à une
  // agence (agence_id non NULL), sinon société (cas admin multi-agence).
  const loadAgenceName = useCallback(async (prof) => {
    if (!prof) { setDisplayAgenceName(null); return }
    try {
      if (prof.agence_id) {
        const { data } = await supabase.from('agences').select('nom').eq('id', prof.agence_id).single()
        setDisplayAgenceName(data?.nom ?? null)
      } else if (prof.societe_id) {
        const { data } = await supabase.from('societes').select('nom_societe').eq('id', prof.societe_id).single()
        setDisplayAgenceName(data?.nom_societe ?? null)
      } else {
        setDisplayAgenceName(null)
      }
    } catch {
      // erreur réseau transitoire, on ne reset pas le nom déjà affiché
    }
  }, [])

  // Charge la liste des agences (admin uniquement) PUIS calcule la vue active
  // depuis localStorage — la validation se fait une fois la liste connue (pas de race).
  const loadAgences = useCallback(async (prof) => {
    if (!prof || prof.role !== 'admin' || !prof.societe_id) {
      // agente / non-admin → pas de liste, vue Consolidée (null).
      setAgences([])
      setAgenceActiveState(null)
      return
    }
    try {
      const { data } = await supabase.from('agences').select('id, nom, code').eq('societe_id', prof.societe_id).order('code')
      const list = data || []
      setAgences(list)
      // Validation : on n'adopte la valeur stockée que si elle appartient bien
      // aux agences de l'utilisateur courant ; sinon Consolidé (null).
      let initial = null
      try {
        const stored = localStorage.getItem(agenceKey(prof.id))
        if (stored && list.some(a => a.id === stored)) initial = stored
      } catch { /* localStorage indisponible → Consolidé */ }
      setAgenceActiveState(initial)
    } catch {
      // erreur réseau transitoire : on ne casse pas l'état existant
    }
  }, [])

  // Setter exposé : met l'état ET persiste (uuid) ou purge (null) la clé de l'user.
  const setAgenceActive = useCallback((idOuNull) => {
    setAgenceActiveState(idOuNull)
    const uid = prevUserIdRef.current
    if (!uid) return
    try {
      if (idOuNull) localStorage.setItem(agenceKey(uid), idOuNull)
      else localStorage.removeItem(agenceKey(uid))
    } catch { /* localStorage indisponible : l'état en mémoire suffit */ }
  }, [])

  // Recharge UNIQUEMENT la liste des agences (après création d'une agence p.ex.).
  // Ne touche PAS agenceActive (la vue active choisie reste intacte). Lit le
  // `profile` courant du state (≠ loadAgences qui reçoit le profil tout juste fetché).
  const refreshAgences = useCallback(async () => {
    if (!profile || profile.role !== 'admin' || !profile.societe_id) return
    try {
      const { data } = await supabase.from('agences').select('id, nom, code').eq('societe_id', profile.societe_id).order('code')
      setAgences(data || [])
    } catch { /* erreur réseau transitoire : on garde la liste existante */ }
  }, [profile])

  const fetchProfile = useCallback(async (uid) => {
    setProfileStatus('loading')
    try {
      // maybeSingle : 0 ligne => data null sans erreur (≠ .single() qui lèverait).
      const SELECT = '*, societe:societes(id, nom_societe)'
      let { data, error } = await supabase.from('profiles').select(SELECT).eq('id', uid).maybeSingle()
      if (error) {
        if (estErreurAuth(error)) {
          // Jeton périmé/invalide (401) : le client peut avoir un access token expiré
          // que PostgREST rejette sans qu'onAuthStateChange ne le voie. On tente UN
          // refresh puis on rejoue ; si le refresh token est mort aussi → déconnexion
          // propre (onAuthStateChange renverra au login) au lieu d'un spinner infini.
          const { error: refreshErr } = await supabase.auth.refreshSession()
          if (!refreshErr) {
            const retry = await supabase.from('profiles').select(SELECT).eq('id', uid).maybeSingle()
            data = retry.data; error = retry.error
          }
          if (error) {
            await supabase.auth.signOut()
            setProfile(null)
            setDisplayAgenceName(null)
            setProfileStatus('absent')
            return
          }
        } else {
          // Vraie erreur réseau transitoire : NE PAS conclure « absent ». On reste
          // 'loading' ; le retry par page (filet existant) rejouera fetchProfile.
          return
        }
      }
      if (data && data.actif === false) {
        // Compte DÉSACTIVÉ (soft delete agente) : le ban Auth bloque les NOUVELLES
        // connexions ; ce check déconnecte une session encore ouverte (le JWT en cours
        // resterait sinon valide jusqu'à expiration). Traité comme « pas de profil ».
        await supabase.auth.signOut()
        setProfile(null)
        setDisplayAgenceName(null)
        setProfileStatus('absent')
        return
      }
      if (data) {
        setProfile(data)
        loadAgenceName(data)
        loadAgences(data)
        setProfileStatus('loaded')
      } else {
        // 0 ligne, pas d'erreur => profil confirmé absent (admin invité sans société).
        setProfile(null)
        setDisplayAgenceName(null)
        setProfileStatus('absent')
      }
      loadUnread(uid)
      // Pastille messages : seulement pour le staff (admin/agente), pas un client.
      if (data?.role === 'admin' || data?.role === 'agente') loadUnreadMessages()
      else setUnreadMessages(0)
    } catch {
      // erreur réseau transitoire, on ne reset pas le profil ni le statut (reste 'loading')
    }
  }, [loadUnread, loadUnreadMessages, loadAgenceName, loadAgences])

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      const u = session?.user ?? null
      setUser(u)
      if (!u) {
        // Purge la vue active de l'utilisateur qui se déconnecte.
        try { if (prevUserIdRef.current) localStorage.removeItem(agenceKey(prevUserIdRef.current)) } catch { /* ignore */ }
        prevUserIdRef.current = null
        setProfile(null)
        setProfileStatus('loading')
        setDisplayAgenceName(null)
        setAgences([])
        setAgenceActiveState(null)
        setUnreadCount(0)
        setInitialized(true)
        return
      }
      const userChanged = prevUserIdRef.current !== u.id
      prevUserIdRef.current = u.id
      // initialized est positionné immédiatement — fetchProfile tourne en arrière-plan.
      // Si on attendait le fetch, un hang réseau bloquerait initialized indéfiniment.
      setInitialized(true)
      if (userChanged || event === 'INITIAL_SESSION') {
        fetchProfile(u.id)
      }
    })

    return () => subscription.unsubscribe()
  }, [fetchProfile])

  // Onglet laissé ouvert longtemps, PC sorti de veille : le timer d'auto-refresh
  // Supabase est suspendu → au retour, le token access peut être expiré.
  //
  // Bug du 01/12/2026 : si le renouvellement échoue pour une raison RÉSEAU (Wi-Fi pas
  // encore remonté au réveil), supabase-js garde la session expirée et n'émet AUCUN
  // événement : onAuthStateChange ne voit rien, l'utilisatrice reste « connectée » à
  // l'écran, mais getSession() rend null et chaque requête part en anonyme → la RLS
  // renvoie des listes VIDES sans erreur (ex. aucune référente dans « Nouveau client »).
  //
  // Vérification au retour au premier plan, au focus ET au retour du réseau (réveil) :
  //   session valide > 2 min      → rien ;
  //   sinon renouvellement        → réussi : rien ; échec réseau : relances automatiques
  //                                 à 5 s, 15 s, 30 s (navigateur en ligne), puis au
  //                                 prochain événement ; sinon : déconnexion locale →
  //                                 SIGNED_OUT → user/profil à null → retour au login.
  // Les relances sont annulées si la session est renouvelée ou si l'onglet passe en
  // arrière-plan ; un nouvel événement (focus, retour réseau…) repart de zéro.
  useEffect(() => {
    let relance = null       // minuteur de la prochaine relance automatique
    let tentatives = 0       // relances déjà programmées depuis le dernier événement
    const annulerRelance = () => { if (relance) { clearTimeout(relance); relance = null } }

    const verifierSession = async (estRelance = false) => {
      if (!estRelance) { annulerRelance(); tentatives = 0 }
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') { annulerRelance(); return }
      if (!prevUserIdRef.current) return                       // personne de connecté à l'écran
      const enLigne = typeof navigator === 'undefined' || navigator.onLine !== false
      if (!enLigne) return                                      // 'online' relancera
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!sessionAVerifier(session, Date.now())) { annulerRelance(); return }
        const { data, error } = await supabase.auth.refreshSession()
        if (data?.session) { annulerRelance(); tentatives = 0; return }
        if (issueRenouvellementEchoue(error) === 'reessayer') {
          const delai = prochainDelaiRelance(tentatives, enLigne)
          if (delai !== null) {
            tentatives += 1
            relance = setTimeout(() => { relance = null; verifierSession(true) }, delai)
          }
          return
        }
        annulerRelance()
        await supabase.auth.signOut({ scope: 'local' })
      } catch { /* erreur inattendue : le prochain événement réessaiera */ }
    }
    // Les écouteurs reçoivent un Event en argument : on ne le passe pas à verifierSession.
    const surEvenement = () => verifierSession(false)
    document.addEventListener('visibilitychange', surEvenement)
    window.addEventListener('focus', surEvenement)
    window.addEventListener('online', surEvenement)
    return () => {
      annulerRelance()
      document.removeEventListener('visibilitychange', surEvenement)
      window.removeEventListener('focus', surEvenement)
      window.removeEventListener('online', surEvenement)
    }
  }, [])

  // Écoute en temps réel les nouvelles notifications
  useEffect(() => {
    if (!user?.id) return
    const channel = supabase
      .channel(`notifs-${user.id}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'notifications',
        filter: `user_id=eq.${user.id}`,
      }, () => {
        setUnreadCount(c => c + 1)
      })
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'notifications',
        filter: `user_id=eq.${user.id}`,
      }, () => {
        loadUnread(user.id)
      })
      .subscribe()

    return () => supabase.removeChannel(channel)
  }, [user?.id, loadUnread])

  // Pastille messages (staff) : recharge le compteur quand un message arrive
  // (INSERT) ou est marqué lu par l'agence (UPDATE lu_agence). La RLS scope déjà.
  useEffect(() => {
    if (!user?.id) return
    if (!(profile?.role === 'admin' || profile?.role === 'agente')) return
    const channel = supabase
      .channel(`msgs-unread-${user.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' },
        () => loadUnreadMessages())
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' },
        () => loadUnreadMessages())
      .subscribe()
    return () => supabase.removeChannel(channel)
  }, [user?.id, profile?.role, loadUnreadMessages])

  const markAllRead = useCallback(async () => {
    if (!user?.id) return
    await supabase
      .from('notifications')
      .update({ lu: true })
      .eq('user_id', user.id)
      .eq('lu', false)
    setUnreadCount(0)
  }, [user?.id])

  // Éditrice (super-admin) : reconnue par son email (routage UI seulement ; la vraie
  // barrière est serveur, cf. requireSuperAdmin). Elle n'a pas de profil → sans ce
  // drapeau elle serait envoyée vers l'onboarding.
  const isSuperAdmin = isSuperAdminEmail(user?.email, process.env.NEXT_PUBLIC_SUPER_ADMIN_EMAILS)

  return (
    <AuthContext.Provider value={{ user, profile, societe: profile?.societe, profileStatus, displayAgenceName, agences, agenceActive, setAgenceActive, refreshAgences, initialized, unreadCount, unreadMessages, markAllRead, loadUnread, fetchProfile, isSuperAdmin }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
