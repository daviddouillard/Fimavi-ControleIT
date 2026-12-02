import { and, eq, inArray } from 'drizzle-orm'
import { createError, defineEventHandler, readValidatedBody, useRuntimeConfig } from 'nuxt/server'
import { createSessionSchema, TENANT_TEMPLATES, type CreateSessionInput } from '../../../../shared/schemas/session'
import { AdImportError, parseAdCsv } from '../../../controls/ad-privileged'
import { controlSessions, sharepointSites, tenantConnections } from '../../../db/schema'
import { startCollection } from '../../../services/collection'
import { launchCollection } from '../../../services/collectionLauncher'
import { recordAudit } from '../../../utils/audit'
import { requireAdmin } from '../../../utils/authz'
import { useDb } from '../../../utils/db'

/** Modèle AD : lignes du fichier du script, contrôlées avant toute écriture (400 avec un message lisible sinon). */
function adConfig(input: CreateSessionInput) {
  try {
    return parseAdCsv(input.adCsv ?? '', input.adFileName)
  } catch (error) {
    if (error instanceof AdImportError) throw createError({ status: 400, message: error.message })
    throw error
  }
}

/** Crée une session en brouillon puis lance aussitôt la collecte des lignes du modèle choisi. */
export default defineEventHandler(async (event) => {
  const admin = await requireAdmin(event)
  const input = await readValidatedBody(event, createSessionSchema)
  const db = useDb()
  const ad = input.template === 'ad-privileged' ? adConfig(input) : null

  const session = await db.transaction(async (tx) => {
    // Seules les données du modèle choisi sont retenues.
    const siteIds = input.template === 'sharepoint-external' ? input.siteIds ?? [] : []
    const connectionIds = TENANT_TEMPLATES.includes(input.template) ? input.connectionIds ?? [] : []
    if (siteIds.length) {
      const found = await tx.select({ id: sharepointSites.id }).from(sharepointSites)
        .where(and(inArray(sharepointSites.id, siteIds), eq(sharepointSites.enabled, true)))
      if (found.length !== siteIds.length) throw createError({ status: 400, message: 'Site inconnu ou désactivé' })
    }
    if (connectionIds.length) {
      const found = await tx.select({ id: tenantConnections.id }).from(tenantConnections)
        .where(and(inArray(tenantConnections.id, connectionIds), eq(tenantConnections.enabled, true)))
      if (found.length !== connectionIds.length) throw createError({ status: 400, message: 'Tenant inconnu ou désactivé' })
    }
    const [row] = await tx.insert(controlSessions).values({
      name: input.name,
      description: input.description,
      template: input.template,
      // Services Gandi et accès Sage : aucune option, tout est lu (organisation du jeton, tous les dossiers Sage).
      config: ad ?? (TENANT_TEMPLATES.includes(input.template) ? { connectionIds } : input.template === 'gandi-domains' || input.template === 'sage-access'
        ? {}
        : { siteIds, ...(input.includeGroupGuests ? { includeGroupGuests: true } : {}) }),
      dueDate: input.dueDate ? new Date(input.dueDate) : null,
      createdById: admin.id
    }).returning()
    await recordAudit(tx, { actorId: admin.id, action: 'session.create', entityType: 'control_session', entityId: row!.id, sessionId: row!.id, after: auditView(row!) }, event)
    return row!
  })

  const run = await startCollection(db, admin, session.id, event)
  // Collecte exécutée côté serveur (Cloud Run Job) : la page de la session en suit l'avancement.
  await launchCollection(db, run.id, { job: useRuntimeConfig().collectionJob })
  return { id: session.id }
})

/** Session telle que tracée dans l'audit : les lignes d'un fichier AD sont résumées par leur nombre. */
function auditView<T extends { config: unknown }>(row: T): T {
  const config = row.config as { rows?: unknown[] } | null
  if (!Array.isArray(config?.rows)) return row
  const { rows, ...rest } = config
  return { ...row, config: { ...rest, rowCount: rows.length } }
}
