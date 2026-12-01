import { describe, expect, it } from 'vitest'
import {
  ANOMALIES, byPrivilege, isAdminAccount, partnerOf, ROLE_LEVELS, roleLabel, roleLevel, roleLine, userAnomaly, userHolder, type RoleGrant
} from '../../server/controls/entra-roles/roles'
import { decisionWording } from '../../shared/decisions'
import { defaultEmailDoc, defaultEmailSubject } from '../../shared/emails'
import { createSessionSchema } from '../../shared/schemas/session'

const grant = (roleName: string, extra: Partial<RoleGrant> = {}): RoleGrant =>
  ({ tenantId: 't1', tenantName: 'Fimavi', roleId: `r-${roleName}`, roleName, scope: '/', eligible: false, ...extra })

describe('rôles Entra : niveaux et libellés', () => {
  it('nom français des rôles courants, nom Microsoft sinon', () => {
    expect(roleLabel('Global Administrator')).toBe('Administrateur général')
    expect(roleLabel('User Experience Success Manager')).toBe('User Experience Success Manager')
  })

  it('rôles privilégiés (classement Microsoft), d\'administration et de lecture', () => {
    expect(roleLevel('Global Administrator')).toBe(ROLE_LEVELS.privileged)
    expect(roleLevel('Privileged Role Administrator')).toBe(ROLE_LEVELS.privileged)
    expect(roleLevel('Global Reader')).toBe(ROLE_LEVELS.privileged)
    expect(roleLevel('Exchange Administrator')).toBe(ROLE_LEVELS.admin)
    expect(roleLevel('Billing Administrator')).toBe(ROLE_LEVELS.admin)
    expect(roleLevel('Directory Readers')).toBe(ROLE_LEVELS.reader)
  })

  it('reconnaît un compte d\'administration et un partenaire GDAP', () => {
    for (const upn of ['adm.ddouillard@fimavi.onmicrosoft.com', 'Adm-abicom@fimavi.onmicrosoft.com', 'Fimadmin@fimavi.onmicrosoft.com']) expect(isAdminAccount(upn)).toBe(true)
    expect(isAdminAccount('thibaud.jam@fimavi.com')).toBe(false)
    expect(partnerOf('GDAP PARTENAIRES / ALL CLIENTS @( Be Cloud  , becsp.onmicrosoft.com )')).toBe('Be Cloud')
    expect(partnerOf('Administrateurs Fimavi')).toBeNull()
  })
})

describe('rôles Entra : écarts', () => {
  const user = (upn: string, extra: Record<string, unknown> = {}) => ({ id: upn, displayName: upn, userPrincipalName: upn, accountEnabled: true, onPremisesSyncEnabled: false, userType: 'Member', ...extra })

  it('compte de synchronisation AD avec un rôle d\'administration', () => {
    expect(userAnomaly(user('Sync_AZUREADSYNC_4893@fimavi.onmicrosoft.com'), 'Global Administrator')).toBe(ANOMALIES.syncAccount)
    expect(userAnomaly(user('Sync_AZUREADSYNC_4893@fimavi.onmicrosoft.com'), 'Directory Synchronization Accounts')).toBeUndefined()
  })

  it('compte synchronisé depuis l\'AD avec un rôle privilégié', () => {
    expect(userAnomaly(user('adm.tgiraud@fimavi.onmicrosoft.com', { onPremisesSyncEnabled: true }), 'Global Administrator')).toBe(ANOMALIES.syncedPrivileged)
    expect(userAnomaly(user('adm.tgiraud@fimavi.onmicrosoft.com', { onPremisesSyncEnabled: true }), 'Exchange Administrator')).toBeUndefined()
  })

  it('compte de travail quotidien, compte désactivé et invité', () => {
    expect(userAnomaly(user('thibaud.jam@fimavi.com'), 'Billing Administrator')).toBe(ANOMALIES.dailyAccount)
    expect(userAnomaly(user('adm.x@fimavi.com', { accountEnabled: false }), 'Exchange Administrator')).toBe(ANOMALIES.disabled)
    expect(userAnomaly(user('ext_partner.io#EXT#@fimavi.onmicrosoft.com', { userType: 'Guest' }), 'Global Reader')).toBe(ANOMALIES.guest)
    expect(userAnomaly(user('Fimadmin@fimavi.onmicrosoft.com'), 'Global Administrator')).toBeUndefined()
  })
})

describe('rôles Entra : lignes', () => {
  it('une ligne par titulaire et par rôle, avec le N+1 suggéré', () => {
    const holder = { ...userHolder({ id: 'u1', displayName: 'Thibaud Jam', userPrincipalName: 'thibaud.jam@fimavi.com', onPremisesSyncEnabled: true, accountEnabled: true, userType: 'Member' }, 'Billing Administrator'), validator: { id: 'v1', displayName: 'Chef' } }
    expect(roleLine(grant('Billing Administrator'), holder)).toEqual({
      dedupKey: 'entra|t1|r-billing administrator|/|u1||active',
      label: 'Thibaud Jam — Administrateur de facturation',
      data: {
        tenant: 'Fimavi',
        roleName: 'Administrateur de facturation',
        roleNameMicrosoft: 'Billing Administrator',
        roleLevel: ROLE_LEVELS.admin,
        roleAssignment: 'Actif',
        principalName: 'Thibaud Jam',
        principalKind: 'Compte utilisateur',
        principalUpn: 'thibaud.jam@fimavi.com',
        principalOrigin: 'Synchronisé depuis l\'AD',
        anomaly: ANOMALIES.dailyAccount,
        suggestedValidatorId: 'v1',
        suggestedValidatorName: 'Chef'
      }
    })
  })

  it('rôle éligible (PIM), périmètre et groupe intermédiaire distinguent les lignes', () => {
    const holder = { id: 'u1', name: 'A', kind: 'Compte utilisateur' }
    const keys = new Set([
      roleLine(grant('Global Administrator'), holder).dedupKey,
      roleLine(grant('Global Administrator', { eligible: true }), holder).dedupKey,
      roleLine(grant('Global Administrator', { scope: '/administrativeUnits/au1' }), holder).dedupKey,
      roleLine(grant('Global Administrator'), { ...holder, viaGroup: { id: 'g1', name: 'Admins' } }).dedupKey
    ])
    expect(keys.size).toBe(4)
    expect(roleLine(grant('Global Administrator', { eligible: true }), holder).data.roleAssignment).toBe('Éligible (PIM)')
  })

  it('tri : écarts, puis rôles privilégiés, d\'administration et de lecture', () => {
    const h = (name: string, anomaly?: string) => ({ id: name, name, kind: 'Compte utilisateur', anomaly })
    const lines = [
      roleLine(grant('Directory Readers'), h('Lecteur')),
      roleLine(grant('Exchange Administrator'), h('Admin Exchange')),
      roleLine(grant('Global Administrator'), h('Admin général')),
      roleLine(grant('Billing Administrator'), h('Quotidien', ANOMALIES.dailyAccount))
    ].sort(byPrivilege)
    expect(lines.map(l => l.data.principalName)).toEqual(['Quotidien', 'Admin général', 'Admin Exchange', 'Lecteur'])
  })

  it('vocabulaire, email et création de session propres au modèle', () => {
    expect(decisionWording('remove', 'entra-roles').action).toBe('Retirer le rôle')
    expect(defaultEmailSubject('T4', 'entra-roles')).toBe('Contrôles IT : rôles d\'administration Entra à vérifier — T4')
    expect(JSON.stringify(defaultEmailDoc('entra-roles'))).toContain('rôles d\'administration Microsoft 365')
    expect(createSessionSchema.safeParse({ name: 'Rôles T4', template: 'entra-roles' }).success).toBe(false)
    expect(createSessionSchema.safeParse({ name: 'Rôles T4', template: 'entra-roles', connectionIds: [crypto.randomUUID()] }).success).toBe(true)
  })
})

describe('rôles Entra : rôles éligibles (PIM)', () => {
  it('rien à signaler sans licence P2 (400), permission manquante signalée', async () => {
    const { eligibleReadMessage } = await import('../../server/controls/entra-roles')
    const { GraphError } = await import('../../server/utils/graph')
    expect(eligibleReadMessage(new GraphError(400, 'Appel Graph en échec (400)', 'UnknownError'))).toBeNull()
    expect(eligibleReadMessage(new GraphError(403, 'Appel Graph en échec (403)'))).toContain('RoleEligibilitySchedule.Read.Directory')
    expect(eligibleReadMessage(new GraphError(500, 'Appel Graph en échec (500)'))).toContain('500')
  })
})
