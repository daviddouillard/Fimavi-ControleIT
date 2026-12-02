import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adPrivilegedModule, parseAdCsv } from '../../server/controls/ad-privileged'
import { AD_ANOMALIES, AD_CSV_HEADERS } from '../../server/controls/ad-privileged/rows'
import { checkItems, collectionRuns, controlSessions } from '../../server/db/schema'
import { runCollection, startCollection } from '../../server/services/collection'
import { saveDomains } from '../../server/services/settings'
import type { Database } from '../../server/utils/db'
import { createTestDb, seedSession } from './helpers'

let db: Database
let close: () => Promise<void>
beforeAll(async () => {
  ({ db, close } = await createTestDb())
})
afterAll(() => close())

const SID = 'S-1-5-21-1-2-3'
const CSV = [
  AD_CSV_HEADERS.join(';'),
  `fimavi.local;Admins du domaine;${SID}-512;adm.ddouillard;ADM David Douillard;Utilisateur;Oui;;2026-12-01;2026-09-14;Non;1;;2026-12-02`,
  `fimavi.local;Administrateurs;S-1-5-32-544;svc_backup;Service sauvegarde;Utilisateur;Oui;Opérateurs locaux;2026-12-02;2019-03-02;Oui;1;;2026-12-02`,
  `fimavi.local;Admins du domaine;${SID}-512;jdupont;Jean Dupont;Utilisateur;Non;;2025-04-10;2024-01-08;Non;1;;2026-12-02`,
  // Doublon exact : écarté.
  `fimavi.local;Admins du domaine;${SID}-512;jdupont;Jean Dupont;Utilisateur;Non;;2025-04-10;2024-01-08;Non;1;;2026-12-02`
].join('\r\n')

describe('modèle « Comptes à privilèges AD »', () => {
  it('importe les lignes du fichier, écarts en tête et doublons écartés', async () => {
    const s = await seedSession(db, 'draft')
    await saveDomains(db, s.admin, ['fimavi.test'])
    await db.update(controlSessions).set({ template: 'ad-privileged', config: parseAdCsv(CSV) }).where(eq(controlSessions.id, s.session.id))
    await db.delete(checkItems).where(eq(checkItems.sessionId, s.session.id))

    const run = await startCollection(db, s.admin, s.session.id)
    await runCollection(db, run.id, adPrivilegedModule())

    const lines = await db.select().from(checkItems).where(eq(checkItems.sessionId, s.session.id)).orderBy(checkItems.rowNumber)
    expect(lines.map(l => [l.data.adAccount, l.data.anomaly ?? null])).toEqual([
      ['svc_backup', AD_ANOMALIES.neverExpires],
      ['jdupont', AD_ANOMALIES.disabled],
      ['adm.ddouillard', null]
    ])
    const [done] = await db.select().from(collectionRuns).where(eq(collectionRuns.id, run.id))
    expect(done!.status).toBe('succeeded')
    expect(done!.progress).toMatchObject({ added: 3, duplicates: 1 })
  })

  it('une configuration altérée est refusée par la collecte', async () => {
    const s = await seedSession(db, 'draft')
    await db.update(controlSessions).set({ template: 'ad-privileged', config: { domain: 'x', exportedAt: 'x', rows: [{ account: '<script>' }] } }).where(eq(controlSessions.id, s.session.id))
    await db.delete(checkItems).where(eq(checkItems.sessionId, s.session.id))
    const run = await startCollection(db, s.admin, s.session.id)
    await runCollection(db, run.id, adPrivilegedModule())
    const [done] = await db.select().from(collectionRuns).where(eq(collectionRuns.id, run.id))
    expect(done!.status).toBe('failed')
  })
})
