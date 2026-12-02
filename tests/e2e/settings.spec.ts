import { expect, test } from '@playwright/test'
import { USERS } from './support/fixtures'
import { loginAs } from './support/session'

test.describe.configure({ mode: 'serial' })

test('un valideur n\'accède pas aux paramètres', async ({ page, baseURL }) => {
  await loginAs(page.context(), baseURL!, USERS.validator)
  expect((await page.request.get('/api/admin/settings')).status()).toBe(403)
  const write = await page.request.put('/api/admin/settings/domains', { headers: { origin: baseURL! }, data: { domains: ['evil.com'] } })
  expect(write.status()).toBe(403)
})

test('l\'admin enregistre les domaines internes, un tenant et un site', async ({ page, baseURL }) => {
  await loginAs(page.context(), baseURL!, USERS.admin)
  await page.goto('/admin/settings')
  await expect(page.getByRole('heading', { name: 'Paramètres' })).toBeVisible()

  const domains = page.getByRole('textbox', { name: 'Domaines internes' })
  await domains.fill('fimavi.test\npas un domaine')
  await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
  await domains.fill('Fimavi.test\nfiliale.test')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('2 domaine(s) enregistré(s)').first()).toBeVisible()

  await page.getByPlaceholder('Ex. Fimavi, Filiale X').fill('Fimavi')
  await page.getByPlaceholder('00000000-0000-0000-0000-000000000000').fill('11111111-1111-1111-1111-111111111111')
  await page.getByRole('button', { name: 'Ajouter le tenant' }).click()
  await expect(page.getByText('Tenant principal')).toBeVisible()

  const siteInput = page.getByRole('textbox', { name: 'Adresse du site' })
  await siteInput.fill('https://evil.example.com/sites/x')
  await page.getByRole('button', { name: 'Ajouter le site' }).click()
  await expect(page.getByText('Adresse invalide').first()).toBeVisible()

  await siteInput.fill('https://fimavi.sharepoint.com/sites/Projets/')
  await page.getByRole('button', { name: 'Ajouter le site' }).click()
  await expect(page.getByText('https://fimavi.sharepoint.com/sites/projets')).toBeVisible()

  // Après rechargement, les domaines sont bien enregistrés (normalisés).
  await page.reload()
  await expect(page.getByRole('textbox', { name: 'Domaines internes' })).toHaveValue('filiale.test\nfimavi.test')
})

test('la création de session propose les sites actifs, tous pré-cochés', async ({ page, baseURL }) => {
  await loginAs(page.context(), baseURL!, USERS.admin)
  await page.goto('/admin')
  await page.getByRole('button', { name: 'Nouvelle session' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('checkbox', { name: /fimavi\.sharepoint\.com\/sites\/projets/ })).toBeChecked()
  await dialog.getByRole('checkbox', { name: /fimavi\.sharepoint\.com\/sites\/projets/ }).click()
  await dialog.getByRole('textbox').first().fill('Revue sans site')
  await expect(dialog.getByRole('button', { name: 'Créer et rechercher les partages' })).toBeDisabled()
})

test('la création de session « boîtes partagées » propose les tenants actifs, tous pré-cochés', async ({ page, baseURL }) => {
  await loginAs(page.context(), baseURL!, USERS.admin)
  await page.goto('/admin/settings')
  await expect(page.getByRole('button', { name: 'Tester Exchange' })).toBeVisible()

  // Renommage d'un tenant, puis retour au nom d'origine.
  await page.getByRole('button', { name: 'Renommer le tenant' }).first().click()
  await page.getByRole('textbox', { name: 'Nouveau nom du tenant' }).fill('Fimavi Groupe')
  await page.getByRole('button', { name: 'Enregistrer' }).last().click()
  await expect(page.getByText('Tenant renommé').first()).toBeVisible()
  await expect(page.getByText('Fimavi Groupe')).toBeVisible()
  await page.getByRole('button', { name: 'Renommer le tenant' }).first().click()
  await page.getByRole('textbox', { name: 'Nouveau nom du tenant' }).fill('Fimavi')
  await page.getByRole('button', { name: 'Enregistrer' }).last().click()
  await expect(page.getByText('Fimavi Groupe')).toHaveCount(0)

  await page.goto('/admin')
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: 'Nouvelle session' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Accès aux boîtes partagées' }).click()
  await expect(dialog.getByRole('checkbox', { name: /Fimavi/ })).toBeChecked()
  await dialog.getByRole('textbox').first().fill('Boîtes partagées T4')
  await expect(dialog.getByRole('button', { name: 'Créer et lire les accès' })).toBeEnabled()
  await dialog.getByRole('checkbox', { name: /Fimavi/ }).click()
  await expect(dialog.getByRole('button', { name: 'Créer et lire les accès' })).toBeDisabled()
})

test('modèle « Services Gandi » : jeton Gandi signalé non configuré, session sans site ni tenant', async ({ page, baseURL }) => {
  await loginAs(page.context(), baseURL!, USERS.admin)
  await page.goto('/admin/settings')
  await expect(page.getByText('Jeton non configuré')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Tester Gandi' })).toBeDisabled()

  await page.goto('/admin')
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: 'Nouvelle session' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Services Gandi (domaines, certificats, hébergements)' }).click()
  await dialog.getByRole('textbox').first().fill('Domaines 2027')
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Créer et lire les services Gandi' })).toBeEnabled()
})

test('modèle « Accès Sage » : API signalée non configurée, session sans site ni tenant', async ({ page, baseURL }) => {
  await loginAs(page.context(), baseURL!, USERS.admin)
  await page.goto('/admin/settings')
  await expect(page.getByText('API non configurée')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Tester Sage' })).toBeDisabled()

  await page.goto('/admin')
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: 'Nouvelle session' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Accès Sage' }).click()
  await dialog.getByRole('textbox').first().fill('Accès Sage T4')
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Créer et lire les accès Sage' })).toBeEnabled()
})

test('modèle « Rôles Entra » : tenants à cocher, création possible', async ({ page, baseURL }) => {
  await loginAs(page.context(), baseURL!, USERS.admin)
  await page.goto('/admin')
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: 'Nouvelle session' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Rôles Entra (comptes à privilèges)' }).click()
  await dialog.getByRole('textbox').first().fill('Rôles Entra T4')
  await expect(dialog.getByText('Tenants à analyser')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Créer et lire les rôles Entra' })).toBeVisible()
})

test('modèle « Comptes à privilèges AD » : fichier du script déposé, lignes importées', async ({ page, baseURL }) => {
  await loginAs(page.context(), baseURL!, USERS.admin)
  await page.goto('/admin')
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: 'Nouvelle session' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Comptes à privilèges AD (fichier du script)' }).click()
  await dialog.getByRole('textbox').first().fill('Comptes AD T4')
  const create = dialog.getByRole('button', { name: 'Créer et importer le fichier' })
  await expect(create).toBeDisabled()

  const header = 'Domaine;Groupe;GroupeSid;Compte;Nom;Type;Actif;ViaGroupe;DerniereConnexion;MdpChangeLe;MdpNExpireJamais;AdminCount;Description;DateExport'
  // Fichier refusé par le serveur : message lisible, la fenêtre reste ouverte.
  await dialog.getByLabel('Fichier CSV des comptes à privilèges AD').setInputFiles({ name: 'faux.csv', mimeType: 'text/csv', buffer: Buffer.from('Nom;Prénom\nA;B') })
  await create.click()
  await expect(page.getByText(/Colonnes inattendues/).first()).toBeVisible()

  const csv = [header, 'fimavi.local;Admins du domaine;S-1-5-21-1-2-3-512;jdupont;Jean Dupont;Utilisateur;Non;;2025-04-10;2024-01-08;Non;1;;2026-12-02'].join('\r\n')
  await dialog.getByLabel('Fichier CSV des comptes à privilèges AD').setInputFiles({ name: 'comptes-privilegies-ad.csv', mimeType: 'text/csv', buffer: Buffer.from(`﻿${csv}`) })
  await expect(dialog.getByText('comptes-privilegies-ad.csv · 1 ligne(s) à contrôler')).toBeVisible()
  await create.click()
  await page.waitForURL(/\/admin\/sessions\//)
  await expect(page.getByText('Compte désactivé dans un groupe à privilèges').first()).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('Admins du domaine').first()).toBeVisible()
})
