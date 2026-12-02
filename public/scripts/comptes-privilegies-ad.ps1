<#
.SYNOPSIS
  Liste les comptes à privilèges de l'Active Directory pour ControleIT (modèle « Comptes à privilèges AD »).

.DESCRIPTION
  Lecture seule : le script ne modifie rien dans l'AD. Un simple compte du domaine suffit (aucun droit d'administration).
  À lancer sur un serveur du domaine qui a le module ActiveDirectory (RSAT), puis déposer le fichier CSV produit
  à la création de la session dans ControleIT.

  Comptes listés :
  - membres (groupes imbriqués développés) des groupes à privilèges, trouvés par leur SID (AD en français ou en anglais) :
    Admins du domaine, Administrateurs de l'entreprise, Administrateurs du schéma, Administrateurs,
    Opérateurs de compte, de serveur, d'impression et de sauvegarde, Propriétaires créateurs de stratégie de groupe,
    Administrateurs de clés, Administrateurs de clés de l'entreprise, DnsAdmins ;
  - membres des groupes ajoutés dans $GroupesSupplementaires ;
  - comptes marqués adminCount=1 qui ne sont plus dans aucun de ces groupes (anciens administrateurs).

  Les comptes désactivés ne sont pas remontés : leur nombre est seulement affiché à la fin.

  Un groupe à privilèges imbriqué dans un autre (ex. Admins du domaine dans Administrateurs) n'est pas redéveloppé :
  ses membres sont listés sous son propre nom.

.PARAMETER Fichier
  Chemin du fichier CSV produit (par défaut : comptes-privilegies-ad.csv dans le dossier courant).

.PARAMETER GroupesSupplementaires
  Groupes maison qui donnent des droits sur l'AD ou les serveurs (nom ou SID), en plus des groupes intégrés.

.EXAMPLE
  .\comptes-privilegies-ad.ps1
  .\comptes-privilegies-ad.ps1 -GroupesSupplementaires 'GG_Admins_Serveurs','GG_Support_N2'
#>
[CmdletBinding()]
param(
  [string]$Fichier = (Join-Path (Get-Location) 'comptes-privilegies-ad.csv'),
  [string[]]$GroupesSupplementaires = @()
)

$ErrorActionPreference = 'Stop'
Import-Module ActiveDirectory

$domaine = Get-ADDomain
$sidDomaine = $domaine.DomainSID.Value
$dateExport = (Get-Date).ToString('yyyy-MM-dd')

# Groupes à privilèges intégrés, par SID (indépendant de la langue de l'AD).
$sidsGroupes = @(
  "$sidDomaine-512",  # Admins du domaine
  "$sidDomaine-519",  # Administrateurs de l'entreprise (domaine racine de la forêt)
  "$sidDomaine-518",  # Administrateurs du schéma (domaine racine de la forêt)
  'S-1-5-32-544',     # Administrateurs
  'S-1-5-32-548',     # Opérateurs de compte
  'S-1-5-32-549',     # Opérateurs de serveur
  'S-1-5-32-550',     # Opérateurs d'impression
  'S-1-5-32-551',     # Opérateurs de sauvegarde
  "$sidDomaine-520",  # Propriétaires créateurs de la stratégie de groupe
  "$sidDomaine-526",  # Administrateurs de clés
  "$sidDomaine-527"   # Administrateurs de clés de l'entreprise
)

$proprietes = @('objectClass', 'objectSid', 'sAMAccountName', 'displayName', 'name', 'description', 'userAccountControl',
  'lastLogonTimestamp', 'pwdLastSet', 'adminCount', 'member', 'primaryGroupToken')

function Get-Objet([string]$identite) {
  try { Get-ADObject -Identity $identite -Properties $proprietes } catch { $null }
}

function Get-Groupe([string]$identite) {
  try { return Get-ADGroup -Identity $identite -Properties $proprietes } catch { }
  try { return Get-ADGroup -Filter "Name -eq '$($identite.Replace("'", "''"))'" -Properties $proprietes | Select-Object -First 1 } catch { }
  $null
}

# Groupes racines : intégrés, DnsAdmins (sans SID fixe) et groupes maison.
$racines = @()
foreach ($sid in $sidsGroupes) { $g = Get-Groupe $sid; if ($g) { $racines += $g } }
$dns = Get-Groupe 'DnsAdmins'; if ($dns) { $racines += $dns }
foreach ($nom in $GroupesSupplementaires) {
  $g = Get-Groupe $nom
  if ($g) { $racines += $g } else { Write-Warning "Groupe introuvable : $nom" }
}
$racines = $racines | Sort-Object { $_.objectSid.Value } -Unique
$sidsRacines = @{}
foreach ($g in $racines) { $sidsRacines[$g.objectSid.Value] = $true }

function Format-Date($fileTime) {
  if (-not $fileTime -or [int64]$fileTime -le 0 -or [int64]$fileTime -eq [int64]::MaxValue) { return '' }
  [DateTime]::FromFileTimeUtc([int64]$fileTime).ToString('yyyy-MM-dd')
}

function Get-Type($objet) {
  $classes = @($objet.objectClass)
  if ($classes -contains 'msDS-GroupManagedServiceAccount' -or $classes -contains 'msDS-ManagedServiceAccount') { return 'Compte de service géré' }
  if ($classes -contains 'computer') { return 'Ordinateur' }
  if ($classes -contains 'foreignSecurityPrincipal') { return 'Principal externe' }
  'Utilisateur'
}

function New-Ligne($groupe, $objet, [string]$via) {
  $uac = [int]($objet.userAccountControl | Select-Object -First 1)
  $type = Get-Type $objet
  $externe = $type -eq 'Principal externe'
  [pscustomobject][ordered]@{
    Domaine           = $domaine.DNSRoot
    Groupe            = if ($groupe) { $groupe.Name } else { '' }
    GroupeSid         = if ($groupe) { $groupe.objectSid.Value } else { '' }
    Compte            = if ($objet.sAMAccountName) { $objet.sAMAccountName } else { $objet.name }
    Nom               = if ($objet.displayName) { $objet.displayName } else { $objet.name }
    Type              = $type
    Actif             = if ($externe -or -not ($uac -band 2)) { 'Oui' } else { 'Non' }
    ViaGroupe         = $via
    DerniereConnexion = if ($externe) { '' } else { Format-Date $objet.lastLogonTimestamp }
    MdpChangeLe       = if ($externe) { '' } else { Format-Date $objet.pwdLastSet }
    MdpNExpireJamais  = if ($uac -band 0x10000) { 'Oui' } else { 'Non' }
    AdminCount        = if ($objet.adminCount -eq 1) { '1' } else { '0' }
    Description       = (($objet.description | Select-Object -First 1) -replace '[\r\n]+', ' ')
    DateExport        = $dateExport
  }
}

# Comptes désactivés : non remontés (ils ne peuvent pas se connecter), seulement comptés.
function Test-Desactive($objet) {
  if (@($objet.objectClass) -contains 'foreignSecurityPrincipal') { return $false }
  [bool]([int]($objet.userAccountControl | Select-Object -First 1) -band 2)
}
$desactives = 0

$lignes = New-Object System.Collections.Generic.List[object]
$sidsListes = @{}

function Expand-Groupe($racine, $groupe, [string]$via, $vus) {
  if ($vus.ContainsKey($groupe.DistinguishedName)) { return }
  $vus[$groupe.DistinguishedName] = $true
  $membres = @($groupe.member | ForEach-Object { Get-Objet $_ } | Where-Object { $_ })
  # Membres par groupe principal (primaryGroupID) : absents de l'attribut member.
  if ($groupe.objectSid.Value -like "$sidDomaine-*") {
    $rid = $groupe.objectSid.Value.Split('-')[-1]
    $membres += @(Get-ADObject -LDAPFilter "(&(objectClass=user)(primaryGroupID=$rid))" -Properties $proprietes)
  }
  foreach ($m in $membres) {
    if (@($m.objectClass) -contains 'group') {
      # Autre groupe à privilèges : ses membres sont listés sous son propre nom.
      if ($sidsRacines.ContainsKey($m.objectSid.Value)) { continue }
      $chemin = if ($via) { "$via > $($m.name)" } else { $m.name }
      Expand-Groupe $racine (Get-Groupe $m.DistinguishedName) $chemin $vus
    } elseif (Test-Desactive $m) {
      $script:desactives++
    } else {
      $lignes.Add((New-Ligne $racine $m $via))
      if ($m.objectSid) { $sidsListes[$m.objectSid.Value] = $true }
    }
  }
}

foreach ($racine in $racines) {
  Write-Host "Lecture du groupe $($racine.Name)…"
  Expand-Groupe $racine $racine '' @{}
}

# Anciens administrateurs : adminCount=1 sans groupe à privilèges actuel (krbtgt exclu, toujours marqué).
$orphelins = Get-ADObject -LDAPFilter '(&(objectClass=user)(adminCount=1))' -Properties $proprietes |
  Where-Object { -not $sidsListes.ContainsKey($_.objectSid.Value) -and $_.objectSid.Value -ne "$sidDomaine-502" -and -not (Test-Desactive $_) }
foreach ($o in $orphelins) { $lignes.Add((New-Ligne $null $o '')) }

$lignes | Export-Csv -Path $Fichier -Delimiter ';' -NoTypeInformation -Encoding UTF8
Write-Host ''
Write-Host "$($lignes.Count) ligne(s) écrite(s) dans $Fichier ($desactives appartenance(s) de comptes désactivés ignorée(s))" -ForegroundColor Green
Write-Host 'Déposez ce fichier à la création de la session « Comptes à privilèges AD » dans ControleIT.'
