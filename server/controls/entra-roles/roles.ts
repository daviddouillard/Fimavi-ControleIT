import { z } from 'zod'
import type { ControlLine } from '../types'

/**
 * Rôles d'annuaire Entra : tout compte qui a un rôle a plus de droits qu'un utilisateur standard.
 * Lecture seule ; le retrait d'un rôle se fait à la main dans Entra par l'IT.
 */

/** Noms français des rôles courants (le nom Microsoft reste visible dans le détail de la ligne). */
const FRENCH_NAMES: Record<string, string> = {
  'Global Administrator': 'Administrateur général',
  'Privileged Role Administrator': 'Administrateur de rôle privilégié',
  'Privileged Authentication Administrator': 'Administrateur d\'authentification privilégié',
  'Security Administrator': 'Administrateur de la sécurité',
  'Security Operator': 'Opérateur de sécurité',
  'Security Reader': 'Lecteur de sécurité',
  'Global Reader': 'Lecteur général',
  'Directory Readers': 'Lecteurs de répertoire',
  'Directory Writers': 'Rédacteurs de répertoire',
  'Directory Synchronization Accounts': 'Comptes de synchronisation d\'annuaire',
  'Application Administrator': 'Administrateur d\'application',
  'Cloud Application Administrator': 'Administrateur d\'applications cloud',
  'Application Developer': 'Développeur d\'applications',
  'User Administrator': 'Administrateur d\'utilisateurs',
  'Helpdesk Administrator': 'Administrateur du support technique',
  'Password Administrator': 'Administrateur de mots de passe',
  'Authentication Administrator': 'Administrateur d\'authentification',
  'Conditional Access Administrator': 'Administrateur de l\'accès conditionnel',
  'Hybrid Identity Administrator': 'Administrateur d\'identité hybride',
  'Exchange Administrator': 'Administrateur Exchange',
  'Exchange Recipient Administrator': 'Administrateur des destinataires Exchange',
  'SharePoint Administrator': 'Administrateur SharePoint',
  'Teams Administrator': 'Administrateur Teams',
  'Intune Administrator': 'Administrateur Intune',
  'License Administrator': 'Administrateur de licences',
  'Billing Administrator': 'Administrateur de facturation',
  'Compliance Administrator': 'Administrateur de conformité',
  'Compliance Data Administrator': 'Administrateur des données de conformité',
  'Service Support Administrator': 'Administrateur du support des services',
  'Power Platform Administrator': 'Administrateur Power Platform',
  'Attack Simulation Administrator': 'Administrateur de simulation d\'attaque',
  'Global Secure Access Administrator': 'Administrateur Global Secure Access',
  'Reports Reader': 'Lecteur de rapports',
  'Message Center Reader': 'Lecteur du centre de messages'
}

/** Rôles que Microsoft classe « privilégiés » (élévation de droits possible) : affichés en rouge. */
const PRIVILEGED = new Set([
  'Application Administrator', 'Application Developer', 'Authentication Administrator', 'Authentication Extensibility Administrator',
  'B2C IEF Keyset Administrator', 'Cloud Application Administrator', 'Cloud Device Administrator', 'Conditional Access Administrator',
  'Directory Writers', 'Domain Name Administrator', 'External Identity Provider Administrator', 'Global Administrator', 'Global Reader',
  'Helpdesk Administrator', 'Hybrid Identity Administrator', 'Intune Administrator', 'Lifecycle Workflows Administrator',
  'Password Administrator', 'Privileged Authentication Administrator', 'Privileged Role Administrator', 'Security Administrator',
  'Security Operator', 'Security Reader', 'Partner Tier1 Support', 'Partner Tier2 Support', 'User Administrator'
])

export const ROLE_LEVELS = {
  privileged: 'Rôle privilégié',
  admin: 'Rôle d\'administration',
  reader: 'Rôle de lecture'
} as const

/** Applications Microsoft (Office 365, synchronisation…) : rôles internes au service, non contrôlés. */
export const MICROSOFT_TENANTS = new Set(['f8cdef31-a31e-4b4a-93e4-5f571e91255a', '72f988bf-86f1-41af-91ab-2d7cd011db47'])

export const ANOMALIES = {
  syncAccount: 'Compte de synchronisation AD avec un rôle d\'administration',
  disabled: 'Compte désactivé avec un rôle',
  guest: 'Invité avec un rôle',
  syncedPrivileged: 'Compte synchronisé depuis l\'AD avec un rôle privilégié',
  dailyAccount: 'Compte de travail quotidien avec un rôle'
} as const

export const SYNC_ROLE = 'Directory Synchronization Accounts'

export function roleLabel(name: string): string {
  return FRENCH_NAMES[name] ?? name
}

export function roleLevel(name: string): string {
  if (PRIVILEGED.has(name)) return ROLE_LEVELS.privileged
  if (/Readers?$/.test(name)) return ROLE_LEVELS.reader
  return ROLE_LEVELS.admin
}

/** Compte dédié à l'administration (adm.x, Adm-x, Fimadmin…), par opposition au compte de travail quotidien. */
export function isAdminAccount(upn: string | null | undefined): boolean {
  const local = upn?.split('@')[0]?.toLowerCase() ?? ''
  return /^adm/.test(local) || local.includes('admin')
}

/** Compte de service d'Entra Connect (Sync_<serveur>_<id>@…onmicrosoft.com). */
export function isSyncAccount(upn: string | null | undefined): boolean {
  return /^sync_/i.test(upn ?? '')
}

/** Groupe GDAP d'un partenaire : « nom @( Partenaire , domaine.onmicrosoft.com ) ». */
export function partnerOf(groupName: string): string | null {
  return groupName.match(/@\(\s*([^,]+?)\s*,/)?.[1]?.trim() || null
}

const userSchema = z.object({
  'id': z.string(),
  '@odata.type': z.string().optional(),
  'displayName': z.string().nullish(),
  'userPrincipalName': z.string().nullish(),
  'accountEnabled': z.boolean().nullish(),
  'onPremisesSyncEnabled': z.boolean().nullish(),
  'userType': z.string().nullish()
}).loose()
export type RoleUser = z.infer<typeof userSchema>
export const roleUserSchema = userSchema

export const principalSchema = z.object({
  'id': z.string(),
  '@odata.type': z.string(),
  'displayName': z.string().nullish(),
  'userPrincipalName': z.string().nullish(),
  'accountEnabled': z.boolean().nullish(),
  'onPremisesSyncEnabled': z.boolean().nullish(),
  'userType': z.string().nullish(),
  'appId': z.string().nullish(),
  'appOwnerOrganizationId': z.string().nullish()
}).loose()
export type Principal = z.infer<typeof principalSchema>

export const assignmentSchema = z.object({
  id: z.string(),
  roleDefinitionId: z.string(),
  principalId: z.string(),
  directoryScopeId: z.string().nullish(),
  principalOrganizationId: z.string().nullish(),
  principal: principalSchema.nullish()
}).loose()
export type RoleAssignment = z.infer<typeof assignmentSchema>

export const roleDefinitionSchema = z.object({ id: z.string(), displayName: z.string() }).loose()

/** Écart d'un compte utilisateur titulaire d'un rôle ; le premier qui s'applique. */
export function userAnomaly(user: RoleUser, roleName: string): string | undefined {
  if (isSyncAccount(user.userPrincipalName) && roleName !== SYNC_ROLE) return ANOMALIES.syncAccount
  if (user.accountEnabled === false) return ANOMALIES.disabled
  if (user.userType === 'Guest') return ANOMALIES.guest
  if (user.onPremisesSyncEnabled && roleLevel(roleName) === ROLE_LEVELS.privileged) return ANOMALIES.syncedPrivileged
  if (!isAdminAccount(user.userPrincipalName) && !isSyncAccount(user.userPrincipalName)) return ANOMALIES.dailyAccount
  return undefined
}

export interface RoleHolder {
  /** Identifiant de l'objet Entra titulaire (utilisateur, groupe partenaire, application). */
  id: string
  name: string
  upn?: string
  kind: string
  origin?: string
  partner?: string
  /** Groupe du tenant par lequel l'utilisateur tient le rôle. */
  viaGroup?: { id: string, name: string }
  anomaly?: string
  validator?: { id: string, displayName: string }
}

export interface RoleGrant {
  tenantId: string
  tenantName: string
  roleId: string
  roleName: string
  scope: string
  eligible: boolean
}

/** Une ligne par titulaire et par rôle (et par groupe intermédiaire, par type d'attribution). */
export function roleLine(grant: RoleGrant, holder: RoleHolder): ControlLine {
  const data: Record<string, string> = {
    tenant: grant.tenantName,
    roleName: roleLabel(grant.roleName),
    roleNameMicrosoft: grant.roleName,
    roleLevel: roleLevel(grant.roleName),
    roleAssignment: grant.eligible ? 'Éligible (PIM)' : 'Actif',
    principalName: holder.name,
    principalKind: holder.kind
  }
  if (grant.scope && grant.scope !== '/') data.roleScope = grant.scope
  if (holder.upn) data.principalUpn = holder.upn
  if (holder.origin) data.principalOrigin = holder.origin
  if (holder.partner) data.partnerName = holder.partner
  if (holder.viaGroup) data.viaGroup = holder.viaGroup.name
  if (holder.anomaly) data.anomaly = holder.anomaly
  if (holder.validator) {
    data.suggestedValidatorId = holder.validator.id
    data.suggestedValidatorName = holder.validator.displayName
  }
  return {
    dedupKey: ['entra', grant.tenantId, grant.roleId, grant.scope || '/', holder.id, holder.viaGroup?.id ?? '', grant.eligible ? 'eligible' : 'active'].join('|').toLowerCase(),
    label: `${holder.name} — ${roleLabel(grant.roleName)}`,
    data
  }
}

const LEVEL_RANK: Record<string, number> = { [ROLE_LEVELS.privileged]: 1, [ROLE_LEVELS.admin]: 2, [ROLE_LEVELS.reader]: 3 }

/** Écarts d'abord, puis rôles privilégiés, d'administration et de lecture, puis par rôle et titulaire. */
export function byPrivilege(a: ControlLine, b: ControlLine): number {
  const level = (l: ControlLine) => LEVEL_RANK[l.data.roleLevel ?? ''] ?? 4
  return Number(!a.data.anomaly) - Number(!b.data.anomaly)
    || level(a) - level(b)
    || (a.data.tenant ?? '').localeCompare(b.data.tenant ?? '', 'fr')
    || a.data.roleName!.localeCompare(b.data.roleName!, 'fr')
    || a.data.principalName!.localeCompare(b.data.principalName!, 'fr')
}

/** Titulaire « utilisateur » : type, origine et écart. */
export function userHolder(user: RoleUser, roleName: string, viaGroup?: { id: string, name: string }): RoleHolder {
  return {
    id: user.id,
    name: user.displayName || user.userPrincipalName || user.id,
    upn: user.userPrincipalName ?? undefined,
    kind: user.userType === 'Guest' ? 'Invité' : isSyncAccount(user.userPrincipalName) ? 'Compte de service' : 'Compte utilisateur',
    origin: user.onPremisesSyncEnabled ? 'Synchronisé depuis l\'AD' : 'Cloud',
    viaGroup,
    anomaly: userAnomaly(user, roleName)
  }
}
