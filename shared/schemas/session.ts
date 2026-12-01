import { z } from 'zod'

export const CONTROL_TEMPLATES = {
  'sharepoint-external': 'Droits SharePoint externes',
  'exchange-shared-mailboxes': 'Accès aux boîtes partagées',
  'gandi-domains': 'Services Gandi (domaines, certificats, hébergements)',
  'sage-access': 'Accès Sage',
  'entra-roles': 'Rôles Entra (comptes à privilèges)'
} as const

/** Modèles qui analysent les tenants cochés à la création de la session. */
export const TENANT_TEMPLATES: readonly ControlTemplate[] = ['exchange-shared-mailboxes', 'entra-roles']

export type ControlTemplate = keyof typeof CONTROL_TEMPLATES

const idList = z.array(z.uuid()).max(500).transform(ids => [...new Set(ids)])

export const createSessionSchema = z.object({
  name: z.string().trim().min(3).max(200),
  description: z.string().trim().max(2000).optional(),
  template: z.enum(Object.keys(CONTROL_TEMPLATES) as [ControlTemplate, ...ControlTemplate[]]),
  dueDate: z.iso.datetime({ offset: true }).optional(),
  /** Modèle SharePoint : sites à analyser (au moins un). */
  siteIds: idList.optional(),
  /** Modèle SharePoint : retenir aussi les invités dont le domaine est un domaine interne du groupe. */
  includeGroupGuests: z.boolean().optional(),
  /** Modèle boîtes partagées : tenants à analyser (au moins un). */
  connectionIds: idList.optional()
}).refine(s => s.template !== 'sharepoint-external' || (s.siteIds?.length ?? 0) > 0, {
  message: 'Sélectionnez au moins un site SharePoint',
  path: ['siteIds']
}).refine(s => !TENANT_TEMPLATES.includes(s.template) || (s.connectionIds?.length ?? 0) > 0, {
  message: 'Sélectionnez au moins un tenant',
  path: ['connectionIds']
})

export type CreateSessionInput = z.infer<typeof createSessionSchema>

export const uuidParamSchema = z.uuid()
