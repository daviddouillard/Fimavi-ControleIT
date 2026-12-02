import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { ControlLine } from '../types'

/**
 * Comptes à privilèges de l'Active Directory, lus dans le fichier CSV produit par `infra/comptes-privilegies-ad.ps1`
 * (l'application n'a pas d'accès direct à l'AD). Une ligne par compte et par groupe ; le retrait se fait à la main dans l'AD.
 */

/** En-têtes attendus, dans l'ordre du script. */
export const AD_CSV_HEADERS = [
  'Domaine', 'Groupe', 'GroupeSid', 'Compte', 'Nom', 'Type', 'Actif', 'ViaGroupe',
  'DerniereConnexion', 'MdpChangeLe', 'MdpNExpireJamais', 'AdminCount', 'Description', 'DateExport'
] as const

/** Taille maximale du fichier (le corps de la requête est limité à 2 Mo). */
export const AD_CSV_MAX_CHARS = 1_500_000
export const AD_CSV_MAX_ROWS = 20_000

export const GROUP_LEVELS = {
  critical: 'Groupe le plus sensible',
  admin: 'Groupe d\'administration',
  orphan: 'Ancien compte à privilèges'
} as const

/** Groupe affiché pour un compte marqué adminCount qui n'est plus dans aucun groupe à privilèges. */
export const ORPHAN_GROUP = 'Aucun groupe (adminCount)'

export const AD_ANOMALIES = {
  disabled: 'Compte désactivé dans un groupe à privilèges',
  orphan: 'Ancien compte à privilèges (adminCount sans groupe)',
  inactive: 'Aucune connexion depuis plus de 90 jours',
  neverExpires: 'Mot de passe qui n\'expire jamais',
  oldPassword: 'Mot de passe inchangé depuis plus d\'un an',
  dailyAccount: 'Compte de travail quotidien dans un groupe d\'administration'
} as const

const INACTIVE_DAYS = 90
const OLD_PASSWORD_DAYS = 365
const DAY_MS = 86_400_000

/** Texte affiché tel quel : caractères de contrôle et de mise en forme invisibles (bidirectionnels…) retirés. */
const text = (max: number) => z.string().max(max).transform(v => v.replace(/[\p{Cc}\p{Cf}]/gu, '').trim())
const date = z.string().trim().regex(/^(\d{4}-\d{2}-\d{2})?$/, 'date attendue au format AAAA-MM-JJ')
const yesNo = z.enum(['Oui', 'Non'])

/** Ligne du fichier, après contrôle. Les valeurs restent du texte affiché tel quel (jamais interprété). */
export const adRowSchema = z.object({
  domain: text(255).pipe(z.string().min(1, 'domaine vide')),
  group: text(256),
  groupSid: text(184).pipe(z.string().regex(/^(S-1-[0-9-]+)?$/, 'SID de groupe invalide')),
  account: text(256).pipe(z.string().min(1, 'compte vide')),
  name: text(256),
  type: text(64).pipe(z.string().min(1, 'type vide')),
  enabled: yesNo,
  via: text(1000),
  lastLogon: date,
  passwordLastSet: date,
  passwordNeverExpires: yesNo,
  adminCount: z.enum(['0', '1', '']),
  description: text(1024),
  exportedAt: date.refine(v => v !== '', 'date d\'export vide')
})
export type AdRow = z.infer<typeof adRowSchema>

/** Configuration d'une session AD : les lignes du fichier, contrôlées à l'import. */
export const adPrivilegedConfigSchema = z.object({
  domain: z.string(),
  exportedAt: z.string(),
  fileName: z.string().max(255).optional(),
  rows: z.array(adRowSchema).min(1).max(AD_CSV_MAX_ROWS)
})
export type AdPrivilegedConfig = z.infer<typeof adPrivilegedConfigSchema>

export class AdImportError extends Error {
  override name = 'AdImportError'
}

/** Découpe un CSV (séparateur « ; », champs entre guillemets avec "" pour un guillemet, fins de ligne CRLF ou LF). */
export function parseCsv(content: string, maxRows = AD_CSV_MAX_ROWS + 1): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const input = content.replace(/^﻿/, '')
  for (let i = 0; i < input.length; i++) {
    const c = input[i]!
    if (quoted) {
      if (c === '"') {
        if (input[i + 1] === '"') {
          field += '"'
          i++
        } else {
          quoted = false
        }
      } else {
        field += c
      }
    } else if (c === '"' && field === '') {
      quoted = true
    } else if (c === ';') {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && input[i + 1] === '\n') i++
      row.push(field)
      field = ''
      if (row.some(v => v !== '')) rows.push(row)
      row = []
      if (rows.length > maxRows) throw new AdImportError(`Fichier trop long : ${AD_CSV_MAX_ROWS} lignes au plus.`)
    } else {
      field += c
    }
  }
  if (quoted) throw new AdImportError('Fichier mal formé : guillemet non refermé.')
  row.push(field)
  if (row.some(v => v !== '')) rows.push(row)
  if (rows.length > maxRows) throw new AdImportError(`Fichier trop long : ${AD_CSV_MAX_ROWS} lignes au plus.`)
  return rows
}

/** Lit et contrôle le fichier du script. Lève AdImportError avec un message lisible par l'admin. */
export function parseAdCsv(content: string, fileName?: string): AdPrivilegedConfig {
  if (content.length > AD_CSV_MAX_CHARS) throw new AdImportError('Fichier trop volumineux : 1,5 Mo au plus.')
  const [header, ...lines] = parseCsv(content)
  if (!header) throw new AdImportError('Fichier vide.')
  const missing = AD_CSV_HEADERS.filter((h, i) => header[i]?.trim() !== h)
  if (missing.length || header.length !== AD_CSV_HEADERS.length) {
    throw new AdImportError(`Colonnes inattendues : utilisez le fichier produit par le script (colonnes ${AD_CSV_HEADERS.join(';')}).`)
  }
  if (!lines.length) throw new AdImportError('Le fichier ne contient aucun compte.')

  const rows: AdRow[] = []
  const errors: string[] = []
  for (const [index, cells] of lines.entries()) {
    const lineNumber = index + 2
    if (cells.length !== AD_CSV_HEADERS.length) {
      errors.push(`ligne ${lineNumber} : ${cells.length} colonnes au lieu de ${AD_CSV_HEADERS.length}`)
    } else {
      const [domain, group, groupSid, account, name, type, enabled, via, lastLogon, passwordLastSet, passwordNeverExpires, adminCount, description, exportedAt] = cells
      const parsed = adRowSchema.safeParse({ domain, group, groupSid, account, name, type, enabled, via, lastLogon, passwordLastSet, passwordNeverExpires, adminCount, description, exportedAt })
      if (parsed.success) rows.push(parsed.data)
      else errors.push(`ligne ${lineNumber} : ${parsed.error.issues.map(i => `${String(i.path[0])} (${i.message})`).join(', ')}`)
    }
    if (errors.length >= 5) break
  }
  if (errors.length) throw new AdImportError(`Fichier refusé, ${errors.join(' ; ')}.`)

  const domains = new Set(rows.map(r => r.domain.toLowerCase()))
  if (domains.size > 1) throw new AdImportError('Le fichier mélange plusieurs domaines : un fichier par domaine.')
  return {
    domain: rows[0]!.domain,
    exportedAt: rows.map(r => r.exportedAt).sort().at(-1)!,
    ...(fileName ? { fileName: fileName.slice(0, 255) } : {}),
    rows
  }
}

/** Niveau du groupe : les quatre groupes qui contrôlent tout le domaine ou la forêt sont les plus sensibles. */
export function groupLevel(row: Pick<AdRow, 'group' | 'groupSid'>): string {
  if (!row.group && !row.groupSid) return GROUP_LEVELS.orphan
  const sid = row.groupSid.toUpperCase()
  if (sid === 'S-1-5-32-544' || /-(512|518|519)$/.test(sid)) return GROUP_LEVELS.critical
  return GROUP_LEVELS.admin
}

/** Compte dédié à l'administration (adm.x, x-admin, Administrateur…). */
export function isAdminAccount(account: string): boolean {
  const name = account.toLowerCase()
  return /^adm/.test(name) || name.includes('admin')
}

/** Compte de service (nom conventionnel) : pas un compte de travail quotidien. */
export function isServiceAccount(account: string): boolean {
  return /^(svc|srv|sql|service|sync|backup|veeam|msol|aad|exch|sa[_.-])/i.test(account) || /(svc|service)/i.test(account)
}

const daysBetween = (from: string, to: string) => Math.floor((Date.parse(to) - Date.parse(from)) / DAY_MS)

/** Écart d'un compte, le premier qui s'applique ; dates comparées à la date d'export. */
export function adAnomaly(row: AdRow): string | undefined {
  if (row.enabled === 'Non') return AD_ANOMALIES.disabled
  if (groupLevel(row) === GROUP_LEVELS.orphan) return AD_ANOMALIES.orphan
  if (!row.lastLogon || daysBetween(row.lastLogon, row.exportedAt) > INACTIVE_DAYS) return AD_ANOMALIES.inactive
  const user = row.type === 'Utilisateur'
  if (user && row.passwordNeverExpires === 'Oui') return AD_ANOMALIES.neverExpires
  if (user && (!row.passwordLastSet || daysBetween(row.passwordLastSet, row.exportedAt) > OLD_PASSWORD_DAYS)) return AD_ANOMALIES.oldPassword
  if (user && !isAdminAccount(row.account) && !isServiceAccount(row.account)) return AD_ANOMALIES.dailyAccount
  return undefined
}

/** Ligne à vérifier : un compte dans un groupe (ou marqué adminCount sans groupe). */
export function adLine(row: AdRow): ControlLine {
  const group = row.group || ORPHAN_GROUP
  const name = row.name || row.account
  const anomaly = adAnomaly(row)
  const data: Record<string, string> = {
    adDomain: row.domain,
    adGroup: group,
    adGroupLevel: groupLevel(row),
    principalName: name,
    adAccount: row.account,
    principalKind: row.type,
    adStatus: row.enabled === 'Oui' ? 'Actif' : 'Désactivé',
    adLastLogon: row.lastLogon || 'Jamais',
    adExportedAt: row.exportedAt
  }
  if (row.via) data.adViaGroup = row.via
  if (row.type === 'Utilisateur') {
    data.adPasswordLastSet = row.passwordLastSet || 'Jamais'
    data.adPasswordNeverExpires = row.passwordNeverExpires
  }
  if (row.description) data.adDescription = row.description
  if (anomaly) data.anomaly = anomaly
  return {
    // Empreinte : la clé brute (groupe intermédiaire compris) pourrait dépasser la taille maximale d'une entrée d'index.
    dedupKey: `ad|${createHash('sha256').update([row.domain, row.groupSid || group, row.account, row.via].map(v => v.toLowerCase()).join('\n')).digest('hex')}`,
    label: `${name} — ${group}`,
    data
  }
}

const LEVEL_ORDER: string[] = [GROUP_LEVELS.critical, GROUP_LEVELS.admin, GROUP_LEVELS.orphan]

/** Tri : écarts en tête, puis groupes les plus sensibles, groupe, nom. */
export function byExposure(a: ControlLine, b: ControlLine): number {
  return Number(!a.data.anomaly) - Number(!b.data.anomaly)
    || LEVEL_ORDER.indexOf(a.data.adGroupLevel!) - LEVEL_ORDER.indexOf(b.data.adGroupLevel!)
    || a.data.adGroup!.localeCompare(b.data.adGroup!, 'fr')
    || a.data.principalName!.localeCompare(b.data.principalName!, 'fr')
}
