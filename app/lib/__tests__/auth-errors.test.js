// app/lib/__tests__/auth-errors.test.js
import { describe, it, expect } from 'vitest'
import { estErreurAuth, sessionAVerifier, issueRenouvellementEchoue, prochainDelaiRelance } from '../auth-errors'

describe('estErreurAuth', () => {
  it('reconnaît un JWT expiré / 401', () => {
    expect(estErreurAuth({ code: 'PGRST301' })).toBe(true)
    expect(estErreurAuth({ code: '401' })).toBe(true)
    expect(estErreurAuth({ message: 'JWT expired' })).toBe(true)
    expect(estErreurAuth({ message: 'Invalid authentication credentials' })).toBe(true)
    expect(estErreurAuth({ message: 'invalid token' })).toBe(true)
  })

  it('ne confond PAS un refus RLS (42501) avec un jeton mort', () => {
    expect(estErreurAuth({ code: '42501', message: 'permission denied for table profiles' })).toBe(false)
  })

  it('ne confond PAS une panne réseau / autre erreur', () => {
    expect(estErreurAuth({ code: 'PGRST116', message: 'no rows' })).toBe(false)
    expect(estErreurAuth({ message: 'Failed to fetch' })).toBe(false)
    expect(estErreurAuth(null)).toBe(false)
    expect(estErreurAuth(undefined)).toBe(false)
  })
})

describe('session désynchronisée (renouvellement raté sans SIGNED_OUT)', () => {
  const maintenant = 1_000_000_000_000
  it('sessionAVerifier : absente, sans échéance, expirée ou expirant sous 2 min → à vérifier', () => {
    expect(sessionAVerifier(null, maintenant)).toBe(true)
    expect(sessionAVerifier({}, maintenant)).toBe(true)
    expect(sessionAVerifier({ expires_at: (maintenant - 1000) / 1000 }, maintenant)).toBe(true)
    expect(sessionAVerifier({ expires_at: (maintenant + 60_000) / 1000 }, maintenant)).toBe(true)
  })
  it('sessionAVerifier : valide plus de 2 min → rien à faire', () => {
    expect(sessionAVerifier({ expires_at: (maintenant + 10 * 60_000) / 1000 }, maintenant)).toBe(false)
  })
  it('issueRenouvellementEchoue : panne réseau → réessayer ; tout le reste → déconnecter', () => {
    expect(issueRenouvellementEchoue({ name: 'AuthRetryableFetchError' })).toBe('reessayer')
    expect(issueRenouvellementEchoue({ name: 'AuthSessionMissingError' })).toBe('deconnecter')
    expect(issueRenouvellementEchoue({ name: 'AuthApiError', status: 400 })).toBe('deconnecter')
    expect(issueRenouvellementEchoue(null)).toBe('deconnecter')
  })
})

describe('relances automatiques après un échec réseau (navigateur en ligne)', () => {
  it('5 s, 15 s puis 30 s, puis plus rien (3 tentatives max)', () => {
    expect([0, 1, 2, 3].map(t => prochainDelaiRelance(t, true))).toEqual([5000, 15000, 30000, null])
  })
  it('hors ligne : aucune relance (l’événement « online » prend le relais)', () => {
    expect(prochainDelaiRelance(0, false)).toBeNull()
  })
})
