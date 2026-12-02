# Audit — Modèle « Comptes à privilèges AD » (2026-12-02)

## Périmètre

Nouveau modèle de contrôle `ad-privileged`. L'application n'a aucun accès à l'Active Directory : un script PowerShell produit un fichier CSV, que l'admin dépose à la création de la session.

- **Script** `public/scripts/comptes-privilegies-ad.ps1`, téléchargeable depuis la fenêtre de création :
  - lecture seule (`Get-AD*`, `Export-Csv`), simple compte du domaine ;
  - groupes à privilèges trouvés par SID, groupes imbriqués développés, groupes maison en paramètre ;
  - comptes `adminCount=1` sans groupe ;
  - un groupe à privilèges imbriqué dans un autre n'est pas redéveloppé.
- **Import** :
  - le navigateur lit le fichier et l'envoie dans le corps JSON de `POST /api/admin/sessions` (`adCsv`) ;
  - le serveur le contrôle (`server/controls/ad-privileged/rows.ts`) : colonnes fixes, Zod par ligne, un seul domaine, 1,5 Mo et 20 000 lignes au plus ;
  - les lignes contrôlées sont rangées dans la configuration de la session, puis la collecte les transforme en lignes à vérifier ;
  - un fichier refusé renvoie une erreur 400 lisible (5 erreurs au plus), et rien n'est écrit.
- **Écran** :
  - colonnes Domaine / Groupe AD / Compte / Dernière connexion ;
  - les quatre groupes qui contrôlent le domaine en rouge ;
  - écarts en tête ;
  - filtres et recherche adaptés.
- **Vocabulaire et email** : « Valider l'appartenance » / « Retirer du groupe », email par défaut propre au modèle.

## Constats de sécurité

La revue a été faite par un agent indépendant sur le diff, avec les angles OWASP Top 10. Il n'a trouvé aucune vulnérabilité critique, élevée ni moyenne.

- **Autorisation** : `requireAdmin` est appelé avant la lecture du corps. Le fichier n'entre que par cette route.
- **Taille et déni de service** :
  - corps limité à 2 Mo (nuxt-security), champ `adCsv` à 1,5 M caractères (Zod) ;
  - analyse du CSV en une seule passe, nombre de lignes contrôlé à chaque fin de ligne ;
  - expressions régulières ancrées, sans retour arrière coûteux.
- **Validation** : Zod sur chaque champ (longueurs, listes fermées, dates, format des SID). La configuration est revérifiée par la collecte : un essai avec une configuration altérée échoue proprement.
- **Injection et XSS** : ORM uniquement. Les valeurs ne sont jamais interprétées et restent affichées par interpolation Vue, sans `v-html`.
- **Exposition des données** :
  - la route de détail de session ne renvoie plus la configuration (qui contient toutes les lignes du fichier) ;
  - l'audit de création résume les lignes par leur nombre ;
  - la création renvoie seulement l'identifiant de la session.
- **Script PowerShell** :
  - aucun secret, aucun droit d'administration nécessaire ;
  - le filtre `-Filter` échappe les apostrophes ;
  - le filtre LDAP ne reçoit qu'un RID numérique.

### Corrections suite à la revue

| Constat | Sévérité | Suite |
|---|---|---|
| Clé de dédoublonnage jusqu'à ~1 700 caractères : risque de dépasser la taille maximale d'une entrée d'index PostgreSQL | Faible | **Corrigé** : empreinte SHA-256 de la clé |
| La description d'un compte AD contient parfois des notes sensibles (mot de passe provisoire) visibles des valideurs | Faible | **Corrigé** : `adDescription` réservée à l'admin (`ADMIN_ONLY_FIELDS`) |
| Caractères de contrôle et bidirectionnels acceptés (noms trompeurs) | Info | **Corrigé** : retirés à l'import |
| Script téléchargeable sans connexion | Info | Accepté : il ne contient aucun secret. Son intégrité repose sur le pipeline de déploiement |
| Une description qui commence par `=` pourrait être interprétée comme une formule si le CSV est ouvert dans Excel | Info | Accepté : l'application ne l'interprète pas. Consigne : ne pas ouvrir le fichier dans Excel, le déposer puis le supprimer du poste |

## TNR

- typecheck OK.
- `npm run test` : 165/165, dont 12 nouveaux tests (unitaires et intégration du modèle).
- `npm run test:e2e` : 29/29. Nouveau test : création d'une session AD, fichier refusé avec son message, puis fichier accepté et ligne d'écart affichée.
- `npm run audit:deps` : aucun avis bloquant.
- Syntaxe du script vérifiée par l'analyseur PowerShell. Le script n'a pas pu être lancé sur ce poste, faute de module ActiveDirectory : premier essai à faire sur un serveur du domaine.

## Complément : comptes désactivés écartés (2026-12-02)

- Demande : ne pas remonter les comptes désactivés.
- **Script** : un compte désactivé (bit 2 de `userAccountControl`) n'est plus écrit dans le fichier, ni comme membre d'un groupe ni comme ancien administrateur (`adminCount`). Le nombre d'appartenances ignorées est affiché à la fin.
- **Import** : la collecte ignore aussi les lignes `Actif = Non`, pour un fichier produit par l'ancienne version du script. L'écart « compte désactivé » et la mention « Compte désactivé » disparaissent de l'écran.
- **Sécurité** : filtre en lecture seule, sans nouvelle route ni donnée.
- **TNR** : typecheck OK, `npm run test` 165/165, `npm run test:e2e` 29/29, `npm run audit:deps` sans avis bloquant, syntaxe du script vérifiée.
