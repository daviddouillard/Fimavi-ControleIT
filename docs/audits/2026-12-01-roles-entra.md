# Audit — Modèle « Rôles Entra » (2026-12-01)

## Périmètre

Nouveau modèle de contrôle `entra-roles` : tout compte qui a un rôle d'annuaire Entra, quel qu'il soit, dans les tenants cochés à la création de la session.

- **Serveur**
  - `server/controls/entra-roles/` : lecture Graph des définitions et attributions de rôles (`$expand=principal`), puis des rôles éligibles PIM si la permission est accordée, et des membres des groupes porteurs d'un rôle ;
  - les groupes partenaires GDAP sont gardés tels quels, les applications Microsoft ignorées ;
  - les écarts sont signalés en tête et le N+1 suggéré comme valideur.
- **Création de session** : `TENANT_TEMPLATES` regroupe les modèles analysés par tenant (boîtes partagées, rôles Entra).
- **Écran** : colonnes Tenant / Rôle Entra / Titulaire / N+1 suggéré ; rôles « privilégiés » au sens Microsoft en rouge ; détail de la ligne côté valideur.
- **Vocabulaire et email** : « Valider le rôle » / « Retirer le rôle », email par défaut propre au modèle.
- **Dépendance** : `cross-spawn` 7.0.6 → 7.1.2 (dépendance indirecte de Nuxt). Corrige GHSA-ghv9-86vm-4v8m (critique, injection de commande sous Windows), publié entre-temps, qui bloquait le contrôle des dépendances.

## Constats de sécurité

La revue a été faite par un agent indépendant sur le diff, avec les angles OWASP Top 10. Aucune vulnérabilité trouvée.

- **Autorisation** : seule la route de création de session change. Elle appelle toujours `requireAdmin`, et chaque tenant est revérifié en base (existant et actif) ; la collecte refiltre les tenants actifs.
- **IDOR** : les lignes passent par les routes d'assignation et de réponse existantes, contrôles inchangés.
- **Validation** : Zod sur l'entrée (`connectionIds` en UUID, au moins un tenant), sur la configuration stockée et sur les réponses Graph.
- **Injection** : chemins Graph fixes. Les identifiants issus de Graph sont échappés (`encodeURIComponent`), aucun filtre OData n'est construit à partir des données. Le jeton n'est envoyé qu'à `https://graph.microsoft.com/v1.0/`, liens de pagination compris.
- **Lecture seule** : aucun appel d'écriture vers Entra.
- **XSS** : interpolation Vue uniquement, pas de `v-html`.
- **Secrets** : les erreurs conservées contiennent le statut HTTP et le code Graph, jamais le corps ni le jeton. Aucune nouvelle variable d'environnement.
- **Moindre privilège** : `RoleManagement.Read.Directory` (lecture), plus `RoleEligibilitySchedule.Read.Directory` facultative. Jamais de permission `ReadWrite`.
- **Remarque non bloquante** : la recherche du N+1 ignore les erreurs (`catch(() => null)`), comme dans le modèle Sage. Ces appels Graph ne peuvent pas lever d'arrêt de collecte, donc rien n'est masqué ; pas de changement.

## Constats sur les données (tenant Fimavi, lecture du 2026-12-01)

100 attributions actives, dont :
- le compte de synchronisation Entra Connect est administrateur général et a 4 autres rôles d'administration ;
- 3 comptes synchronisés depuis l'AD sont administrateurs généraux ;
- des comptes de travail quotidien ont un rôle (facturation, développeur d'applications) ;
- des partenaires GDAP (Be Cloud, Abicom N3) ont les rôles « Administrateur de rôle privilégié » et « Administrateur d'authentification privilégié ».

Ces constats sont à traiter dans la première session du modèle.

## TNR

- typecheck OK.
- `npm run test` : 152/152, dont 11 nouveaux tests (unitaires et intégration du modèle). Un premier passage lancé en même temps que les E2E avait sauté 29 tests ; relancé seul, tout passe.
- `npm run test:e2e` : 28/28. Nouveau test : création d'une session « Rôles Entra » avec tenants à cocher.
- `npm run audit:deps` : aucun avis bloquant après la mise à jour de `cross-spawn`.

## Complément : affichage (2026-12-01)

- Rôles éligibles (PIM) : la réponse 400 de Graph dans un tenant sans licence Entra ID P2 n'est plus affichée comme une erreur, puisqu'aucun rôle n'y peut être éligible. Une permission manquante (401/403) ou une autre erreur reste signalée.
- Filtres de la session adaptés : « Tous les tenants », « Tous les niveaux et écarts », « Tous les types de titulaire », et recherche « rôle, titulaire, valideur ». Le filtre du modèle boîtes partagées dit aussi « Tous les tenants ».
- Sécurité : textes d'affichage et message du compte rendu seulement, sans nouvelle route ni donnée.
- TNR : typecheck OK, `npm run test` 153/153, `npm run test:e2e` 28/28, `npm run audit:deps` sans avis bloquant.