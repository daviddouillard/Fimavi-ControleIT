import { describe, expect, it } from 'vitest'
import {
  AD_ANOMALIES, AD_CSV_HEADERS, AdImportError, adAnomaly, adLine, byExposure, GROUP_LEVELS, groupLevel, ORPHAN_GROUP, parseAdCsv, parseCsv, type AdRow
} from '../../server/controls/ad-privileged/rows'
import { decisionWording } from '../../shared/decisions'
import { defaultEmailDoc, defaultEmailSubject } from '../../shared/emails'
import { createSessionSchema } from '../../shared/schemas/session'

const DOMAIN_SID = 'S-1-5-21-111-222-333'
const HEADER = AD_CSV_HEADERS.map(h => `"${h}"`).join(';')

const row = (extra: Partial<AdRow> = {}): AdRow => ({
  domain: 'fimavi.local',
  group: 'Admins du domaine',
  groupSid: `${DOMAIN_SID}-512`,
  account: 'adm.ddouillard',
  name: 'ADM David Douillard',
  type: 'Utilisateur',
  enabled: 'Oui',
  via: '',
  lastLogon: '2026-12-01',
  passwordLastSet: '2026-09-14',
  passwordNeverExpires: 'Non',
  adminCount: '1',
  description: '',
  exportedAt: '2026-12-02',
  ...extra
})

/** Ligne CSV telle qu'Export-Csv l'écrit (tous les champs entre guillemets). */
const csvLine = (r: AdRow) => [r.domain, r.group, r.groupSid, r.account, r.name, r.type, r.enabled, r.via, r.lastLogon, r.passwordLastSet, r.passwordNeverExpires, r.adminCount, r.description, r.exportedAt]
  .map(v => `"${v.replaceAll('"', '""')}"`).join(';')

describe('AD : lecture du fichier CSV', () => {
  it('découpe un CSV PowerShell (BOM, guillemets, point-virgule et retour à la ligne dans un champ)', () => {
    expect(parseCsv('﻿"a";"b ""c""; d"\r\n"x";"y\nz"\r\n')).toEqual([['a', 'b "c"; d'], ['x', 'y\nz']])
  })

  it('lit le fichier du script', () => {
    const config = parseAdCsv([HEADER, csvLine(row()), csvLine(row({ account: 'svc_backup', description: 'Sauvegarde "Veeam"' }))].join('\r\n'), 'comptes.csv')
    expect(config).toMatchObject({ domain: 'fimavi.local', exportedAt: '2026-12-02', fileName: 'comptes.csv' })
    expect(config.rows[1]!.description).toBe('Sauvegarde "Veeam"')
  })

  it('refuse un autre fichier, une ligne invalide ou plusieurs domaines, avec un message lisible', () => {
    expect(() => parseAdCsv('Nom;Prénom\nA;B')).toThrow(/Colonnes inattendues/)
    expect(() => parseAdCsv(HEADER)).toThrow(/aucun compte/)
    expect(() => parseAdCsv([HEADER, csvLine(row({ enabled: 'Peut-être' as 'Oui' }))].join('\n'))).toThrow(/ligne 2 : enabled/)
    expect(() => parseAdCsv([HEADER, csvLine(row({ lastLogon: '01/12/2026' }))].join('\n'))).toThrow(/AAAA-MM-JJ/)
    expect(() => parseAdCsv([HEADER, '"fimavi.local";"x"'].join('\n'))).toThrow(/2 colonnes au lieu de 14/)
    expect(() => parseAdCsv([HEADER, csvLine(row()), csvLine(row({ domain: 'autre.local' }))].join('\n'))).toThrow(/plusieurs domaines/)
    expect(() => parseAdCsv('"a;b')).toThrow(AdImportError)
  })

  it('retire les caractères de contrôle et de mise en forme invisibles', () => {
    const config = parseAdCsv([HEADER, csvLine(row({ name: 'Jean\u202E Dupont\u0007' }))].join('\n'))
    expect(config.rows[0]!.name).toBe('Jean Dupont')
  })

  it('refuse un fichier trop gros', () => {
    expect(() => parseAdCsv('x'.repeat(1_500_001))).toThrow(/trop volumineux/)
  })
})

describe('AD : niveaux et écarts', () => {
  it('les quatre groupes qui contrôlent le domaine sont les plus sensibles', () => {
    for (const sid of [`${DOMAIN_SID}-512`, `${DOMAIN_SID}-518`, `${DOMAIN_SID}-519`, 'S-1-5-32-544']) expect(groupLevel({ group: 'G', groupSid: sid })).toBe(GROUP_LEVELS.critical)
    expect(groupLevel({ group: 'Opérateurs de sauvegarde', groupSid: 'S-1-5-32-551' })).toBe(GROUP_LEVELS.admin)
    expect(groupLevel({ group: 'DnsAdmins', groupSid: `${DOMAIN_SID}-1101` })).toBe(GROUP_LEVELS.admin)
    expect(groupLevel({ group: '', groupSid: '' })).toBe(GROUP_LEVELS.orphan)
  })

  it('signale le premier écart qui s\'applique', () => {
    expect(adAnomaly(row())).toBeUndefined()
    expect(adAnomaly(row({ enabled: 'Non', lastLogon: '' }))).toBe(AD_ANOMALIES.disabled)
    expect(adAnomaly(row({ group: '', groupSid: '' }))).toBe(AD_ANOMALIES.orphan)
    expect(adAnomaly(row({ lastLogon: '2026-08-01' }))).toBe(AD_ANOMALIES.inactive)
    expect(adAnomaly(row({ lastLogon: '' }))).toBe(AD_ANOMALIES.inactive)
    expect(adAnomaly(row({ passwordNeverExpires: 'Oui' }))).toBe(AD_ANOMALIES.neverExpires)
    expect(adAnomaly(row({ passwordLastSet: '2019-03-02' }))).toBe(AD_ANOMALIES.oldPassword)
    expect(adAnomaly(row({ account: 'jdupont' }))).toBe(AD_ANOMALIES.dailyAccount)
    expect(adAnomaly(row({ account: 'svc_backup' }))).toBeUndefined()
    expect(adAnomaly(row({ account: 'SRV-EXCH$', type: 'Ordinateur', passwordNeverExpires: 'Oui' }))).toBeUndefined()
  })
})

describe('AD : lignes', () => {
  it('une ligne par compte et par groupe, avec le groupe intermédiaire', () => {
    const line = adLine(row({ via: 'GG_Admins', description: 'Compte d\'administration' }))
    expect(line).toEqual({
      dedupKey: expect.stringMatching(/^ad\|[0-9a-f]{64}$/),
      label: 'ADM David Douillard — Admins du domaine',
      data: {
        adDomain: 'fimavi.local',
        adGroup: 'Admins du domaine',
        adGroupLevel: GROUP_LEVELS.critical,
        principalName: 'ADM David Douillard',
        adAccount: 'adm.ddouillard',
        principalKind: 'Utilisateur',
        adStatus: 'Actif',
        adLastLogon: '2026-12-01',
        adExportedAt: '2026-12-02',
        adViaGroup: 'GG_Admins',
        adPasswordLastSet: '2026-09-14',
        adPasswordNeverExpires: 'Non',
        adDescription: 'Compte d\'administration'
      }
    })
    expect(adLine(row()).dedupKey).toBe(adLine(row({ account: 'ADM.DDOUILLARD' })).dedupKey)
    expect(adLine(row()).dedupKey).not.toBe(adLine(row({ via: 'GG_Admins' })).dedupKey)
    expect(adLine(row()).dedupKey).toBe(adLine(row({ account: 'ADM.DDOUILLARD' })).dedupKey)
    expect(adLine(row()).dedupKey).not.toBe(adLine(row({ via: 'GG_Admins' })).dedupKey)
    expect(adLine(row({ group: '', groupSid: '', lastLogon: '' })).data).toMatchObject({ adGroup: ORPHAN_GROUP, adLastLogon: 'Jamais', anomaly: AD_ANOMALIES.orphan })
  })

  it('tri : écarts, puis groupes les plus sensibles, groupe et nom', () => {
    const lines = [
      adLine(row({ group: 'Opérateurs de sauvegarde', groupSid: 'S-1-5-32-551', name: 'B' })),
      adLine(row({ name: 'A' })),
      adLine(row({ group: 'DnsAdmins', groupSid: `${DOMAIN_SID}-1101`, name: 'Quotidien', account: 'jdupont' }))
    ].sort(byExposure)
    expect(lines.map(l => l.data.principalName)).toEqual(['Quotidien', 'A', 'B'])
  })

  it('vocabulaire, email et création de session propres au modèle', () => {
    expect(decisionWording('remove', 'ad-privileged').action).toBe('Retirer du groupe')
    expect(defaultEmailSubject('T4', 'ad-privileged')).toBe('Contrôles IT : comptes à privilèges de l\'Active Directory à vérifier — T4')
    expect(JSON.stringify(defaultEmailDoc('ad-privileged'))).toContain('rançongiciel')
    expect(createSessionSchema.safeParse({ name: 'AD T4', template: 'ad-privileged' }).success).toBe(false)
    expect(createSessionSchema.safeParse({ name: 'AD T4', template: 'ad-privileged', adCsv: 'x' }).success).toBe(true)
    expect(createSessionSchema.safeParse({ name: 'AD T4', template: 'ad-privileged', adCsv: 'x'.repeat(1_500_001) }).success).toBe(false)
  })
})
