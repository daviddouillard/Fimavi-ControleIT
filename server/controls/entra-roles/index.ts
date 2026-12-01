import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { users } from '../../db/schema'
import { GraphError, type GraphClient } from '../../utils/graph'
import { sessionTenants } from '../exchange-shared-mailboxes'
import { managerOf } from '../sharepoint-external/authors'
import { CollectionStopped, type CollectionContext, type ControlLine, type ControlModule } from '../types'
import {
  assignmentSchema, byPrivilege, MICROSOFT_TENANTS, partnerOf, roleDefinitionSchema, roleLine, roleUserSchema, userHolder,
  type RoleAssignment, type RoleGrant, type RoleHolder, type RoleUser
} from './roles'

export const entraRolesConfigSchema = z.object({ connectionIds: z.array(z.uuid()).min(1).max(50) })

export interface EntraRolesDeps {
  graphFor: (tenantId: string) => GraphClient
}

const USER_FIELDS = 'id,displayName,userPrincipalName,accountEnabled,onPremisesSyncEnabled,userType'

export function roleReadMessage(error: unknown): string {
  if (error instanceof GraphError && (error.status === 401 || error.status === 403)) {
    return 'Rôles Entra illisibles : accorder la permission Graph RoleManagement.Read.Directory (application) avec consentement administrateur dans ce tenant.'
  }
  return error instanceof Error ? error.message : 'erreur inconnue'
}

/**
 * Message du compte rendu quand les rôles éligibles (PIM) n'ont pas pu être lus, ou null s'il n'y a rien à signaler :
 * Graph répond 400 dans un tenant sans licence Entra ID P2, où aucun rôle ne peut être éligible.
 */
export function eligibleReadMessage(error: unknown): string | null {
  if (error instanceof GraphError && error.status === 400) return null
  if (error instanceof GraphError && (error.status === 401 || error.status === 403)) {
    return 'Rôles éligibles (PIM) non lus : accorder la permission Graph RoleEligibilitySchedule.Read.Directory (application) pour les inclure. Les rôles actifs sont bien lus.'
  }
  return `Rôles éligibles (PIM) non lus : ${error instanceof Error ? error.message : 'erreur inconnue'}. Les rôles actifs sont bien lus.`
}

async function listAll<T>(graph: GraphClient, path: string, schema: z.ZodType<T>): Promise<T[]> {
  const all: T[] = []
  for await (const page of graph.list(path)) all.push(...z.array(schema).parse(page))
  return all
}

/** Membres (utilisateurs, sous-groupes compris) d'un groupe du tenant titulaire d'un rôle. */
async function groupUsers(graph: GraphClient, groupId: string): Promise<RoleUser[]> {
  return listAll(graph, `groups/${encodeURIComponent(groupId)}/transitiveMembers/microsoft.graph.user?$select=${USER_FIELDS}&$top=999`, roleUserSchema)
}

/**
 * Titulaires d'une attribution : l'utilisateur lui-même, les membres d'un groupe du tenant, le groupe d'un partenaire (GDAP)
 * ou une application. Les applications Microsoft (rôles internes aux services) sont ignorées.
 */
async function holdersOf(
  assignment: RoleAssignment,
  roleName: string,
  tenantId: string,
  members: (groupId: string) => Promise<RoleUser[]>
): Promise<RoleHolder[]> {
  const p = assignment.principal
  const name = p?.displayName ?? assignment.principalId
  const type = p?.['@odata.type']?.replace('#microsoft.graph.', '') ?? ''
  const foreign = !!assignment.principalOrganizationId && assignment.principalOrganizationId.toLowerCase() !== tenantId.toLowerCase()

  if (foreign || (type === 'group' && partnerOf(name))) {
    const partner = partnerOf(name) ?? 'Partenaire'
    return [{ id: assignment.principalId, name, kind: 'Groupe partenaire (GDAP)', origin: `Partenaire ${partner}`, partner }]
  }
  if (type === 'user' && p) return [userHolder(roleUserSchema.parse(p), roleName)]
  if (type === 'servicePrincipal') {
    if (p?.appOwnerOrganizationId && MICROSOFT_TENANTS.has(p.appOwnerOrganizationId.toLowerCase())) return []
    const own = p?.appOwnerOrganizationId?.toLowerCase() === tenantId.toLowerCase()
    return [{ id: assignment.principalId, name, kind: 'Application', origin: own ? 'Application du tenant' : 'Application d\'un éditeur', upn: p?.appId ?? undefined }]
  }
  if (type === 'group') {
    const list = await members(assignment.principalId)
    return list.map(u => userHolder(u, roleName, { id: assignment.principalId, name }))
  }
  return [{ id: assignment.principalId, name, kind: 'Objet de l\'annuaire' }]
}

/**
 * Rôles Entra : chaque compte (utilisateur, membre d'un groupe, groupe partenaire GDAP, application) titulaire d'un rôle
 * d'annuaire, actif ou éligible (PIM, si lisible), dans les tenants cochés. Lecture seule.
 */
export function entraRolesModule(deps: EntraRolesDeps): ControlModule {
  return {
    async collect(ctx: CollectionContext) {
      const { connectionIds } = entraRolesConfigSchema.parse(ctx.config)
      const tenants = await sessionTenants(ctx.db, connectionIds)
      if (!tenants.length) throw new Error('Aucun tenant actif à analyser')

      for (const [index, tenant] of tenants.entries()) {
        await ctx.progress({ site: tenant.tenantName, sitesDone: index, sitesTotal: tenants.length })
        const graph = deps.graphFor(tenant.tenantId)
        try {
          const definitions = new Map((await listAll(graph, 'roleManagement/directory/roleDefinitions?$select=id,displayName', roleDefinitionSchema))
            .map(d => [d.id, d.displayName]))
          const active = await listAll(graph, 'roleManagement/directory/roleAssignments?$expand=principal', assignmentSchema)
          let eligible: RoleAssignment[] = []
          try {
            eligible = await listAll(graph, 'roleManagement/directory/roleEligibilitySchedules?$expand=principal', assignmentSchema)
          } catch (error) {
            if (error instanceof CollectionStopped) throw error
            const message = eligibleReadMessage(error)
            if (message) await ctx.siteError(`${tenant.tenantName} : rôles éligibles`, message)
          }

          // Membres des groupes du tenant : lus une fois par groupe.
          const groupCache = new Map<string, Promise<RoleUser[]>>()
          const members = (groupId: string) => {
            if (!groupCache.has(groupId)) groupCache.set(groupId, groupUsers(graph, groupId))
            return groupCache.get(groupId)!
          }

          const entries: { grant: RoleGrant, holder: RoleHolder }[] = []
          for (const [list, isEligible] of [[active, false], [eligible, true]] as const) {
            for (const assignment of list) {
              const roleName = definitions.get(assignment.roleDefinitionId) ?? `Rôle ${assignment.roleDefinitionId}`
              const grant: RoleGrant = {
                tenantId: tenant.tenantId,
                tenantName: tenant.tenantName,
                roleId: assignment.roleDefinitionId,
                roleName,
                scope: assignment.directoryScopeId ?? '/',
                eligible: isEligible
              }
              try {
                for (const holder of await holdersOf(assignment, roleName, tenant.tenantId, members)) entries.push({ grant, holder })
              } catch (error) {
                if (error instanceof CollectionStopped) throw error
                // Groupe illisible : le groupe lui-même est remonté, l'erreur est signalée.
                const name = assignment.principal?.displayName ?? assignment.principalId
                entries.push({ grant, holder: { id: assignment.principalId, name, kind: 'Groupe du tenant' } })
                await ctx.siteError(`${tenant.tenantName} : groupe ${name}`, error instanceof Error ? error.message : 'erreur inconnue')
              }
            }
          }

          // N+1 des utilisateurs (comptes du tenant), proposé comme valideur s'il est dans l'annuaire synchronisé.
          const userIds = [...new Set(entries.filter(e => e.holder.upn && e.holder.kind !== 'Application' && !e.holder.partner).map(e => e.holder.id))]
          const managerOfUser = new Map<string, string | null>()
          for (const id of userIds) managerOfUser.set(id, (await managerOf(graph, id).catch(() => null))?.entraId ?? null)
          const managerIds = [...new Set([...managerOfUser.values()].filter((id): id is string => !!id))]
          const validators = managerIds.length
            ? await ctx.db.select({ id: users.id, entraId: users.entraId, displayName: users.displayName }).from(users)
                .where(and(eq(users.tenantId, tenant.tenantId), inArray(users.entraId, managerIds), eq(users.accountEnabled, true)))
            : []
          const validatorByEntraId = new Map(validators.map(v => [v.entraId, { id: v.id, displayName: v.displayName }]))

          const lines: ControlLine[] = entries.map(({ grant, holder }) => {
            const managerId = managerOfUser.get(holder.id)
            return roleLine(grant, { ...holder, validator: managerId ? validatorByEntraId.get(managerId) : undefined })
          })
          lines.sort(byPrivilege)
          await ctx.addLines(lines)
        } catch (error) {
          if (error instanceof CollectionStopped) throw error
          // Un tenant illisible (permission) n'arrête pas les autres : l'erreur est remontée dans le compte rendu.
          await ctx.siteError(tenant.tenantName, roleReadMessage(error))
        }
      }
      await ctx.progress({ sitesDone: tenants.length, sitesTotal: tenants.length })
    }
  }
}
