# ControleIT — Spécification projet

Application web de **contrôles IT** : l'équipe IT (droit Entra spécifique) ouvre des **sessions de contrôle**, dont les lignes sont collectées automatiquement (ex. partages externes SharePoint via Graph), assigne ces **vérifications** à des collaborateurs du groupe (plusieurs tenants Entra) et les prévient par email. Chaque valideur valide, demande l'arrêt ou signale une mauvaise attribution, toujours avec un commentaire. Les demandes d'arrêt génèrent des **actions de remédiation** pour l'IT. Tout est historisé.

> Les points marqués **[À CONFIRMER]** sont en attente de réponse métier — ne pas les figer dans le code sans validation.

---

## 1. Pré-requis obligatoires (toutes sessions)

1. **Documentation à jour via Context7** : avant d'écrire du code utilisant une librairie (Nuxt, Vue, Nuxt UI, Drizzle, Microsoft Graph, Zod, Vitest, Playwright…), interroger Context7 (`resolve-library-id` puis `get-library-docs`) pour la version utilisée. Si Context7 n'est pas disponible dans la session, lire la doc et les types embarqués dans `node_modules/<paquet>` (README, `.d.ts`) ou la doc officielle. Ne pas se fier à la mémoire pour les API de framework.
2. **Aucun secret en dur** : client secrets, tenant/client IDs, URL de BDD, clés de session, tokens → **uniquement variables d'environnement** (`runtimeConfig` Nuxt, surchargé par `NUXT_*`).
   - `.env` jamais commité (dans `.gitignore`) ; maintenir un **`.env.example`** à jour avec des valeurs factices.
   - En production : secrets injectés depuis **GCP Secret Manager** dans Cloud Run.
   - Les clés `runtimeConfig.public` ne doivent contenir **aucune** donnée sensible.
3. **Audit de sécurité + TNR systématiques après chaque grosse livraison** (nouvelle fonctionnalité, nouveau modèle de contrôle, changement auth/données) :
   - Audit : `/security-review` sur le diff + `npm audit --omit=dev` + revue OWASP Top 10 (authz par route, IDOR, injection, upload, XSS, CSRF, en-têtes).
   - TNR : `npm run typecheck`, `npm run test` (unitaires + intégration) **et** `npm run test:e2e` (Playwright) doivent passer intégralement.
   - Consigner le résultat dans `docs/audits/AAAA-MM-JJ-<sujet>.md` (périmètre, constats, corrections, résultat TNR).
4. Langue : code et identifiants en anglais, UI et documentation en français.

---

## 2. Stack technique

| Couche | Choix | Remarque |
|---|---|---|
| Framework | **Nuxt 4** (Vue 3, TypeScript strict) | SSR + routes serveur Nitro (`server/api`) |
| UI | **Nuxt UI** (Tailwind) | Tableaux, formulaires, modales prêts à l'emploi |
| Auth | **Microsoft Entra ID (OIDC)** : flux maison `server/utils/entraOidc.ts` (state + nonce + PKCE, signature id_token vérifiée via `jose`) ; session via `nuxt-auth-utils` | Ne pas revenir au gestionnaire Microsoft de nuxt-auth-utils (pas de PKCE ni de nonce). Session 1 h, compte revérifié en base à chaque requête. **Multi-tenant** : tenant principal (`NUXT_OAUTH_MICROSOFT_TENANT`) + tenants raccordés actifs (paramètres) ; autorité `organizations` dès qu'un tenant filiale est raccordé, émetteur vérifié par tenant (`tid`). Seuls les comptes du tenant principal peuvent être administrateurs |
| Rôles | **App roles Entra** définis sur l'app registration, attribués au groupe Entra `GCP-FIMAVI-ControleIT-Admin` (gestion des admins par ce groupe) | Lu dans le claim `roles` du token. **Accès** : comptes dont l'email ou l'identifiant est dans un domaine interne du groupe (paramètres) ; les administrateurs sont toujours acceptés (`server/services/access.ts`). **Noms de l'app registration et des rôles : imposés par la nomenclature interne, à fournir par l'IT — ne pas inventer, utiliser des variables d'environnement** |
| Annuaire et SharePoint | **Microsoft Graph** (client credentials, une seule app registration **multi-locataire**) : `User.Read.All` + `RoleManagement.Read.Directory` (rôles Entra) + `Sites.Read.All` + `Sites.Selected` + `AuditLogsQuery-SharePoint.Read.All` (auteur des partages via le journal d'audit, 180 jours), consentement administrateur dans chaque tenant. **Contrôle total accordé site par site** (`infra/grant-site-fullcontrol.ps1`, par un admin SharePoint) : requis par Graph pour détecter tous les éléments à permissions propres (delta `Prefer: hierarchicalsharing`) ; le bouton « Tester » et la collecte signalent un site en lecture seule. L'application n'écrit jamais dans SharePoint | Synchro des collaborateurs de chaque tenant (`users` unique par tenant + object ID) ; collecte des partages externes |
| Boîtes partagées | Exchange Online en **lecture seule** : commandes `Get-Mailbox`, `Get-MailboxPermission`, `Get-RecipientPermission` via le service `InvokeCommand` (`server/utils/exchange.ts`, liste fermée de commandes), permission `Exchange.ManageAsApp` + rôle Entra **Lecteur général** attribué à l'application dans chaque tenant | Point d'accès non documenté publiquement (celui du module PowerShell officiel) : bouton « Tester Exchange » par tenant dans les paramètres |
| Services Gandi | **API Gandi v5** en lecture (`server/utils/gandi.ts`) : domaines (`domain/domains`, `dates.registry_ends_at`), certificats SSL (`certificate/issued-certs`, `dates.ends_at`) et hébergements web (`simplehosting/instances`, `expire_at`) de l'organisation. GandiCloud (OpenStack) non couvert. Jeton d'accès personnel Gandi en `NUXT_GANDI_TOKEN` (secret `controleit-gandi-token`, ajouté au déploiement si la variable GitHub `GANDI_TOKEN_SECRET` est posée) | Le jeton expire (1 an au plus) : bouton « Tester Gandi » dans les paramètres |
| Accès Sage | **API interne A3SreportingSage** sur fimapi2 (`server/utils/sageApi.ts`), route `DroitAcces/Get_DroitAccesGroupe` : comptes Sage par personne et par dossier (`GROUPE.dbo.LOGINS_SAGE`, sans les mots de passe Sage). Adresse en `NUXT_SAGE_API_URL`, clé `X-API-KEY` en `NUXT_SAGE_API_KEY` (secret `controleit-sage-api-key`). Groupes Entra `NUXT_SAGE_GROUPS` lus avec `GroupMember.Read.All` | fimapi2 filtre les IP : sortie par le VPC `controleit-vpc` + Cloud NAT à IP fixe **34.155.236.109** (`infra/gcp-nat.ps1`, variable GitHub `VPC_EGRESS_NETWORK`), à autoriser sur fimapi2 |
| Emails | Graph `sendMail` depuis `NUXT_MAIL_SENDER` (helpdesk@fimavi.com) | `Mail.Send` **non accordé dans Entra** : limité à la seule boîte helpdesk par Exchange « RBAC for Applications » (un consentement Entra non restreint annulerait cette limite) |
| BDD | **PostgreSQL** (Cloud SQL) + **Drizzle ORM** (migrations versionnées) | Deux rôles : propriétaire (migrations) et applicatif restreint, voir `docs/base-de-donnees.md`. Tests d'intégration avec PGlite |
| Validation | **Zod** sur toutes les entrées serveur | Body, query, params, lignes de fichier importé |
| Sécurité HTTP | module `nuxt-security` | CSP, HSTS, rate limiting, limite taille requête |
| Tests | **Vitest** + `@nuxt/test-utils` ; **Playwright** (E2E) | |
| Déploiement | **GCP** : Cloud Run (service `controleit` + Job `controleit-collect` pour les collectes) + Cloud SQL + Secret Manager | Projet GCP `Fimavi-ControleIT` (n° 445174732770). **Un seul environnement : la prod** |
| CI/CD | GitHub Actions (`.github/workflows/deploy.yml`) → Artifact Registry → Cloud Run, authentification par Workload Identity Federation (aucune clé de compte de service) | Déploiement automatique sur push vers `main`, après TNR verts. Infra créée une fois par `infra/gcp-setup.ps1`. Région `europe-west9` (Paris), Cloud SQL `controleit-db`, service `controleit` sur l'URL `*.run.app` |
| gcloud local | Lancer via **PowerShell** (le shim bash ne trouve pas Python). Toujours passer `--project fimavi-controleit` : la config par défaut pointe sur un autre projet, ne pas la modifier | |
| Source | GitHub `daviddouillard/Fimavi-ControleIT`, branche `main` | Claude est autorisé à pousser sur GitHub et à déployer sur GCP, après l'audit de sécurité et des TNR verts |

### Points de vigilance (versions actuelles)
- **Nuxt ≥ 4.6** : les helpers serveur s'importent depuis `nuxt/server` (`defineEventHandler`, `readValidatedBody`, `getValidatedQuery`, `createError({ status })`…). Pour un upload, utiliser `event.req.formData()`.
- **nuxt-auth-utils 0.6** : la session est scellée avec `NUXT_APP_SECRET` (l'ancien `NUXT_SESSION_PASSWORD` est obsolète).
- **Zod 4** (`z.uuid()`, `z.iso.datetime()`), **Nuxt UI 4** (`UTable` avec colonnes TanStack, `UModal v-model:open`).

### Commandes
| Commande | Rôle |
|---|---|
| `npm run dev` | Serveur de dev (nécessite un `.env`) |
| `npm run typecheck` | Vérification TypeScript (serveur + pages) |
| `npm run test` | Tests unitaires Vitest |
| `npm run test:e2e` | Build + E2E Playwright. Base PGlite exposée en TCP (`tests/e2e/support/db-server.ts`, données fixes dans `fixtures.ts`) ; utilisateurs connectés via un cookie scellé par le test (`support/session.ts`, à réaligner si Nuxt change son format de session). **Aucune route de test dans l'application** |
| `npm run db:generate` / `db:migrate` | Migrations Drizzle |
| `npm run audit:deps` | Audit des dépendances de production |

---

## 3. Modèle fonctionnel

### Rôles
- **Administrateur IT** : crée/clôture les sessions, importe les fichiers, assigne les vérifications, traite les actions de remédiation, consulte tout l'historique.
- **Utilisateur** : voit uniquement **ses** vérifications, répond Oui/Non + commentaire.

### Concepts
- **Modèle de contrôle** (`control_template`) : type de contrôle extensible. Premier modèle : **Droits SharePoint externes**. Chaque modèle définit son parseur d'import, ses colonnes affichées et ses règles de remédiation → architecture **plugin par modèle** (`server/controls/<template>/`).
- **Session de contrôle** : instance d'un modèle (nom, période, statut `brouillon → ouverte → clôturée`).
- **Élément à vérifier** (`check_item`) : une ligne extraite du fichier importé (données brutes en JSONB + champs normalisés).
  - Modèle **Accès aux boîtes partagées** (`server/controls/exchange-shared-mailboxes/`) : lecture des tenants cochés à la création de la session. Une ligne par boîte partagée, titulaire et droit : **Accès total** (FullAccess explicite, hors hérité et refus), **Envoyer en tant que** (SendAs autorisé), **Envoyer de la part de** (GrantSendOnBehalfTo). Comptes système (NT AUTHORITY) ignorés. Pas de valideur suggéré : l'admin choisit.
  - Modèle **Services Gandi** (`server/controls/gandi-domains/`, clé `gandi-domains` inchangée) : domaines, certificats SSL actifs et hébergements web de l'organisation Gandi du jeton, une ligne par service (type, échéance, renouvellement automatique, offre), échéances les plus proches d'abord. Un type refusé par le jeton est signalé sans bloquer les autres. Réponses « Renouveler » / « Ne plus renouveler » (l'IT désactive alors le renouvellement à la main dans Gandi).
  - Modèle **Accès Sage** (`server/controls/sage-access/`) : une ligne par compte Sage et par dossier, triées par société ; dossiers de test et d'archive compris. Le tableau affiche le type de compte (`shared/sageAccounts.ts`) : `<Administrateur>` et `ComptaAdm` en rouge, tous les autres (`Interne`, `Externe`, compte personnel) « Compte classique » ; le nom réel du compte reste dans le détail de la ligne et dans la recherche, personne retrouvée dans Entra par son identifiant Windows (`id_ad` = `onPremisesSamAccountName`), avec ses groupes Entra Sage (COMPTA_USER, MDP_USER, GESTCOM_USER) et son N+1 suggéré. Écart signalé en tête : compte Sage d'une personne hors de ces groupes (jamais signalé si un groupe est illisible). Réponses « Valider l'accès » / « Retirer l'accès » (retrait manuel dans Sage par l'IT).
  - Modèle **Rôles Entra** (`server/controls/entra-roles/`) : tenants cochés à la création. Tout compte qui a un rôle d'annuaire Entra, quel qu'il soit (plus de droits qu'un utilisateur standard) : une ligne par titulaire et par rôle (actif, et éligible PIM si `RoleEligibilitySchedule.Read.Directory` est accordée). Groupes du tenant développés en leurs membres, groupes partenaires GDAP gardés tels quels, applications Microsoft ignorées. Rôles « privilégiés » au sens Microsoft en rouge ; écarts en tête (compte de synchronisation AD avec un rôle d'admin, compte désactivé, invité, compte synchronisé AD avec un rôle privilégié, compte de travail quotidien avec un rôle). N+1 suggéré. Permission Graph `RoleManagement.Read.Directory`. Réponses « Valider le rôle » / « Retirer le rôle » (retrait manuel dans Entra par l'IT).
  - Modèle **Comptes à privilèges AD** (`server/controls/ad-privileged/`, clé `ad-privileged`) : l'application n'a **aucun accès à l'AD**. Le script `public/scripts/comptes-privilegies-ad.ps1` (lecture seule, simple compte du domaine, module ActiveDirectory), téléchargeable depuis la fenêtre de création, produit un CSV (`;`, UTF-8) qu'on dépose à la création de la session. Un seul domaine par fichier. Le serveur contrôle chaque ligne (colonnes fixes, Zod, 1,5 Mo et 20 000 lignes au plus) et range les lignes dans la configuration de la session (jamais renvoyée au navigateur, résumée dans l'audit) ; la collecte les transforme en lignes. Groupes trouvés par SID (Admins du domaine, Administrateurs de l'entreprise et du schéma, Administrateurs, Opérateurs de compte/serveur/impression/sauvegarde, Propriétaires créateurs de stratégie de groupe, Administrateurs de clés, DnsAdmins, plus groupes maison en paramètre), groupes imbriqués développés (« via »), plus comptes adminCount=1 sans groupe. **Comptes désactivés non remontés** (écartés par le script, et à l'import pour un ancien fichier). Une ligne par compte et par groupe ; les quatre groupes qui contrôlent le domaine en rouge ; écarts en tête (adminCount sans groupe, aucune connexion depuis 90 jours, mot de passe sans expiration ou inchangé depuis un an, compte de travail quotidien). Pas de valideur suggéré. Colonne « Dernière connexion » à la place de l'auteur. Réponses « Valider l'appartenance » / « Retirer du groupe » (retrait manuel dans l'AD par l'IT).
  - Le vocabulaire des réponses dépend du modèle (`shared/decisions.ts`).
  - Modèle SharePoint externe : **collecte directe via Microsoft Graph** (pas d'import CSV) des sites cochés à la création de la session. Est externe : un lien « Tout le monde », ou une personne **non membre du tenant** (invité) dont le domaine n'est pas dans la **liste des domaines internes du groupe** (paramètres). Un compte membre du tenant (nom de connexion « membership » sans #ext#, ou présent dans l'annuaire synchronisé) n'est jamais externe, quel que soit son domaine (comptes admin en onmicrosoft.com…). Option de session « Inclure les invités des domaines du groupe » (`includeGroupGuests`) : tous les invités remontent, même d'un domaine interne. La liste des domaines internes reste obligatoire, car elle autorise aussi la connexion des valideurs. Les partages de dossiers et de fichiers comptent ; les groupes SharePoint et liens « organisation » sont ignorés. Seuls la racine des bibliothèques et les éléments marqués partagés sont interrogés ; un partage présent sur un dossier parent analysé est considéré comme hérité.
  - La collecte démarre **à la création de la session** (exécutée dans le **Job Cloud Run `controleit-collect`**, lancé par l'application avec `NUXT_COLLECTION_RUN_ID` : elle va au bout même si plus personne n'utilise l'application ; avancement affiché, relance possible tant que la session est en brouillon). Sans `NUXT_COLLECTION_JOB` (dev, tests), elle tourne dans le processus du serveur.
  - **Les doublons sont supprimés** : une même combinaison ressource + bénéficiaire + droit ne crée qu'une ligne (clé `dedup_key`, unique par session). Le nombre de doublons écartés est affiché et tracé dans l'audit.
- **Paramètres** (roue crantée, admin) : domaines internes du groupe (liste enregistrée en bloc), tenants raccordés (nom + ID ; lien de consentement administrateur à ouvrir par un admin de la filiale), sites SharePoint par tenant (ajout manuel par URL, bouton « Tester », activation).
- **Assignation** : élément → collaborateur (issu de l'annuaire Entra), **choisie manuellement par l'admin**, avec **sélection multiple** pour assigner plusieurs lignes d'un coup. Le valideur est généralement le **N+1** du collaborateur concerné, pas le collaborateur lui-même. L'application peut **suggérer** un valideur, mais l'admin décide toujours. Le valideur se choisit aussi **directement dans le tableau** (colonne Valideur, recherche dans l'annuaire) ou d'un clic sur l'auteur du partage ou le N+1 suggéré ; si la ligne est cochée, le choix s'applique à toutes les lignes cochées.
- **Clôture d'une ligne sans validation** : l'admin peut clôturer une ligne sans l'assigner, quand l'accès est déjà connu comme légitime et qu'aucune validation n'est nécessaire. C'est tracé dans l'audit.
- **Réponse** : **Valider le partage** / **Arrêter le partage** / **Mauvaise attribution**. **Commentaire toujours obligatoire** (justification ; pour une mauvaise attribution, qui devrait répondre).
  - « Mauvaise attribution » rend la ligne à l'admin (« À réattribuer », sans valideur, commentaire visible) ; elle disparaît de la liste du valideur. À la réassignation, la ligne repart sans réponse (le signalement reste dans l'audit).
  - Il peut **changer d'avis** tant que la session est ouverte. Chaque changement est tracé ; si une demande d'arrêt est abandonnée, l'action de retrait encore « à faire » est annulée.
  - Il ne voit **que les lignes que l'admin lui a assignées**.
- **Emails** : bouton « Préparer l'email » (toujours cliquable ; l'envoi n'est possible que sur une session **ouverte**). Il ouvre une fenêtre avec l'objet et le message modifiables ; un **seul corps** contient la salutation, le message, la signature et la bannière Fimavi (pré-remplis, modifiables à volonté, sans aperçu séparé ; champs `[Prénom]` (prénom Entra `givenName`, à défaut premier mot du nom) et `[Vérifications en attente]` remplacés pour chaque destinataire ; seules les images de la liste fermée `INLINE_IMAGES` sont envoyées, en pièce jointe intégrée cid) et se met en forme (gras, italique, souligné, couleur, surlignage, listes). Il circule en JSON de l'éditeur, jamais en HTML : le serveur produit le HTML (`shared/richText.ts`, liste fermée de styles). Par défaut, tous les valideurs ayant des lignes en attente sont cochés ; chacun reçoit un email avec son nombre de lignes et le lien. L'admin peut ajouter d'autres personnes en les cherchant dans l'annuaire : elles reçoivent le même email, sans nombre de lignes. Renvoyable pour relancer ; chaque envoi (réussi ou en échec) est historisé.
- **Action de remédiation** : créée automatiquement sur « Arrêter le partage ». Elle va dans un **pot commun de l'IT** (pas d'attribution nominative), statut `à faire → fait`. **V1 : retrait de l'accès fait manuellement par l'IT**, puis marqué « fait » dans l'application. Une action faite **disparaît de la liste à faire** et reste consultable dans l'historique, avec qui l'a traitée et quand.
- **Pas d'échéance**, **pas d'export** et **pas de lien entre sessions** : chaque session repose la question, même pour un accès déjà validé auparavant.
- **Un seul rôle admin** (pas de rôle lecture seule).
- **Journal d'audit** : table **append-only** de toutes les actions (qui, quoi, quand, avant/après). Jamais de UPDATE/DELETE dessus.
- **Rétention** : tout est conservé en base indéfiniment (sessions, réponses, audit). Pas de purge automatique.
- **Notifications** : uniquement l'email manuel ci-dessus (pas de relance automatique ni de Teams).

### Écrans
- **Accueil admin** : sessions en cours, avancement (% répondu), réponses en attente, liste des accès à retirer (pot commun IT, bouton « Fait »).
- **Détail session** : éléments, assignations, réponses, filtres, export.
- **Historique** : navigation dans toutes les sessions (y compris clôturées) et dans le journal d'audit.
- **Espace utilisateur** : liste de mes vérifications à faire / faites.

---

## 4. Règles de sécurité applicatives

- **Autorisation vérifiée côté serveur sur chaque route** (middleware + contrôle d'appartenance de la ressource) — jamais seulement côté client.
- Un utilisateur ne peut lire/modifier que ses propres assignations (anti-IDOR).
- Graph : jeton envoyé uniquement à `https://graph.microsoft.com/v1.0/` (liens de pagination compris) ; URL de site validée (`*.sharepoint.com`, `/sites|/teams/<nom>`) avant usage.
- Emails : contenu HTML échappé ; destinataires limités aux valideurs ayant des lignes en attente dans la session, plus au plus 20 personnes de l'annuaire (comptes actifs) ajoutées à la main par l'admin.
- Requêtes BDD uniquement via l'ORM / requêtes paramétrées.
- Pas de `v-html` sur des données importées ou saisies.
- Logs applicatifs sans secrets ni tokens.

---

## 5. Conventions

- Structure Nuxt 4 : `app/` (front), `server/` (API, utils, controls), `shared/` (types et schémas Zod partagés).
- Variables d'environnement préfixées `NUXT_` et déclarées dans `nuxt.config.ts > runtimeConfig`.
- Toute nouvelle variable d'environnement doit être ajoutée à `.env.example` dans le même changement.
- Migrations Drizzle commitées ; jamais de modification manuelle du schéma en base.
- Logique métier dans `server/services/` (fonctions prenant `db`, testées sur PGlite) ; les routes API ne font qu'authentifier, valider et déléguer.
- Concurrence : verrouiller dans l'ordre session (`FOR SHARE`) → ligne → remédiation (`FOR UPDATE`), et conditionner les UPDATE au statut attendu.

---

## 6. Feuille de route

- **Livré** : modèle « Comptes à privilèges AD » (script PowerShell + import CSV), modèle « Rôles Entra » (comptes à privilèges, partenaires GDAP compris), modèle « Accès Sage » (API A3SreportingSage + groupes Entra), modèle « Services Gandi » (domaines, certificats, hébergements), modèle « Accès aux boîtes partagées » (Exchange, lecture seule), auteur des partages (journal d'audit M365, `server/controls/sharepoint-external/authors.ts`) et N+1 suggéré comme valideur, auth Entra multi-tenant et rôles, synchro de l'annuaire de chaque tenant, sessions, collecte Graph des partages SharePoint externes, paramètres (tenants, sites, domaines), assignation manuelle, réponses à trois choix, emails aux valideurs, remédiation manuelle, journal d'audit, accueil admin, historique.
- **Pistes** :
  - Membres externes des sites via leurs groupes (SharePoint ou Microsoft 365) : non couverts par la collecte actuelle.
  - Relances automatiques, notifications Teams.
  - Retrait automatique de l'accès via Graph, avec validation de l'IT.
  - Autres modèles de contrôle, définis au fur et à mesure : garder l'architecture plugin par modèle générique.
