import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { entraRolesModule } from '../../server/controls/entra-roles'
import { ANOMALIES } from '../../server/controls/entra-roles/roles'
import { checkItems, collectionRuns, controlSessions } from '../../server/db/schema'
import { runCollection, startCollection } from '../../server/services/collection'
import { addConnection, saveDomains } from '../../server/services/settings'
import type { Database } from '../../server/utils/db'
import { GraphError, type GraphClient } from '../../server/utils/graph'
import { createTestDb, seedSession, TEST_TENANT } from './helpers'

let db: Database
let close: () => Promise<void>
beforeAll(async () => {
  ({ db, close } = await createTestDb())
})
afterAll(() => close())

const FILIALE = '22222222-2222-2222-2222-222222222222'
const PARTNER = '33333333-3333-3333-3333-333333333333'
const MICROSOFT = 'f8cdef31-a31e-4b4a-93e4-5f571e91255a'

const user = (id: string, upn: string, extra: Record<string, unknown> = {}) =>
  ({ '@odata.type': '#microsoft.graph.user', id, 'displayName': upn.split('@')[0], 'userPrincipalName': upn, 'accountEnabled': true, 'onPremisesSyncEnabled': false, 'userType': 'Member', ...extra })

/** Graph simulé : rôles actifs du tenant principal, PIM refusé, filiale sans permission. */
function fakeGraph(managerEntraId: string) {
  return (tenantId: string): GraphClient => ({
    async get(path: string) {
      if (path.startsWith('users/u-jam/manager')) return { id: managerEntraId, displayName: 'Valideur N+1' }
      throw new GraphError(404, 'introuvable')
    },
    async* list(path: string) {
      if (tenantId === FILIALE) throw new GraphError(403, 'Appel Graph en échec (403)', 'Authorization_RequestDenied')
      if (path.startsWith('roleManagement/directory/roleDefinitions')) {
        yield [{ id: 'r-ga', displayName: 'Global Administrator' }, { id: 'r-billing', displayName: 'Billing Administrator' }, { id: 'r-reader', displayName: 'Directory Readers' }]
      } else if (path.startsWith('roleManagement/directory/roleAssignments')) {
        yield [
          { id: 'a1', roleDefinitionId: 'r-ga', principalId: 'u-sync', directoryScopeId: '/', principalOrganizationId: TEST_TENANT, principal: user('u-sync', 'Sync_AZUREADSYNC_1@fimavi.onmicrosoft.com') },
          { id: 'a2', roleDefinitionId: 'r-billing', principalId: 'u-jam', directoryScopeId: '/', principalOrganizationId: TEST_TENANT, principal: user('u-jam', 'thibaud.jam@fimavi.test', { onPremisesSyncEnabled: true }) },
          { id: 'a3', roleDefinitionId: 'r-ga', principalId: 'g-partner', directoryScopeId: '/', principalOrganizationId: PARTNER, principal: { '@odata.type': '#microsoft.graph.group', 'id': 'g-partner', 'displayName': 'GDAP_N3 @( Abicom , abicom.onmicrosoft.com )' } },
          { id: 'a4', roleDefinitionId: 'r-reader', principalId: 'sp-ms', directoryScopeId: '/', principalOrganizationId: TEST_TENANT, principal: { '@odata.type': '#microsoft.graph.servicePrincipal', 'id': 'sp-ms', 'displayName': 'Microsoft.Azure.SyncFabric', 'appOwnerOrganizationId': MICROSOFT } },
          { id: 'a5', roleDefinitionId: 'r-reader', principalId: 'g-local', directoryScopeId: '/', principalOrganizationId: TEST_TENANT, principal: { '@odata.type': '#microsoft.graph.group', 'id': 'g-local', 'displayName': 'Lecteurs annuaire' } }
        ]
      } else if (path.startsWith('roleManagement/directory/roleEligibilitySchedules')) {
        throw new GraphError(403, 'Appel Graph en échec (403)', 'Authorization_RequestDenied')
      } else if (path.startsWith('groups/g-local/transitiveMembers')) {
        yield [user('u-adm', 'adm.marie@fimavi.test')]
      } else {
        yield []
      }
    },
    async post() { return null }
  })
}

describe('modèle « Rôles Entra »', () => {
  it('une ligne par titulaire et par rôle, écarts en tête, partenaires compris, applications Microsoft ignorées', async () => {
    const s = await seedSession(db, 'draft')
    await saveDomains(db, s.admin, ['fimavi.test'])
    const home = await addConnection(db, s.admin, { name: 'Fimavi', tenantId: TEST_TENANT })
    const filiale = await addConnection(db, s.admin, { name: 'Filiale', tenantId: FILIALE })
    await db.update(controlSessions).set({ template: 'entra-roles', config: { connectionIds: [home.id, filiale.id] } }).where(eq(controlSessions.id, s.session.id))
    await db.delete(checkItems).where(eq(checkItems.sessionId, s.session.id))

    const run = await startCollection(db, s.admin, s.session.id)
    await runCollection(db, run.id, entraRolesModule({ graphFor: fakeGraph(s.validator.entraId) }))

    const lines = await db.select().from(checkItems).where(eq(checkItems.sessionId, s.session.id)).orderBy(checkItems.rowNumber)
    expect(lines.map(l => [l.data.principalName, l.data.roleName, l.data.anomaly ?? null])).toEqual([
      ['Sync_AZUREADSYNC_1', 'Administrateur général', ANOMALIES.syncAccount],
      ['thibaud.jam', 'Administrateur de facturation', ANOMALIES.dailyAccount],
      ['GDAP_N3 @( Abicom , abicom.onmicrosoft.com )', 'Administrateur général', null],
      ['adm.marie', 'Lecteurs de répertoire', null]
    ])
    expect(lines[1]!.data.suggestedValidatorId).toBe(s.validator.id)
    expect(lines[2]!.data).toMatchObject({ principalKind: 'Groupe partenaire (GDAP)', partnerName: 'Abicom' })
    expect(lines[3]!.data.viaGroup).toBe('Lecteurs annuaire')

    const [done] = await db.select().from(collectionRuns).where(eq(collectionRuns.id, run.id))
    const report = JSON.stringify(done!.progress)
    expect(report).toContain('RoleEligibilitySchedule.Read.Directory')
    expect(report).toContain('RoleManagement.Read.Directory')
  })
})
