# Audit — Dépendances `tar` et `ws` (2026-12-02)

## Contexte

Le redéploiement lancé après le changement de la clé de l'API Sage (nouvelle version du secret `controleit-sage-api-key`) a été bloqué par le contrôle des dépendances. De nouveaux avis de sécurité, de sévérité élevée, ont été publiés sur deux dépendances indirectes.

## Constats

- **`tar` 7.5.22**, via `nitropack` → `@vercel/nft` → `@mapbox/node-pre-gyp` :
  - 17 avis élevés, dont GHSA-mpg7-vg3p-wc3m, GHSA-3wwj-8j6r-q339 et GHSA-6wwr-g865-f46r ;
  - il s'agit d'échappements par lien symbolique, d'injections d'en-têtes PAX et de déni de service à l'extraction ;
  - la branche 7.x est touchée en entier (avis jusqu'à 8.0.1), et `node-pre-gyp` 2.0.3, sa dernière version, demande `tar` ^7.
- **`ws` 8.22.1**, via `@nuxt/devtools` et `happy-dom` : GHSA-37g9-w4hg-h9qr (élevé), épuisement mémoire par réponses pong.
- **Exposition réelle faible** : `tar` ne sert qu'au traçage des fichiers à la construction, et l'application n'extrait aucune archive. `ws` n'est utilisé qu'en développement et dans les tests.

## Corrections

- `ws` mis à jour en 8.23.1.
- `tar` forcé en ^8.0.5 par un `overrides` dans `package.json`, puisque `node-pre-gyp` ne propose pas encore de version corrigée.
  - `tar` 8 demande Node ≥ 22 : la CI et l'image Docker sont en Node 24.
  - Il garde une entrée CommonJS.
  - La construction de l'application est vérifiée.
- Aucune exception ajoutée au contrôle des dépendances.
- Aucun changement de code applicatif.

## TNR

- `npm run audit:deps` : aucun avis bloquant.
- typecheck OK.
- `npm run test` : 153/153.
- `npm run build` : OK.
- `npm run test:e2e` : 28/28.
  - Le premier passage, lancé juste après les tests unitaires, a dépassé le délai de démarrage du serveur de test.
  - Relancé seul, tout passe.
