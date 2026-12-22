# Pixel Messages Test

Version de test du site Pixel Messages, sinon identique au vrai site,
mais **entièrement isolée des vrais utilisateurs** :

- namespace MantleDB séparé : `pixel-messages-test-8313827cb244ff9c6cdaf7f52b1c2faf` ;
- stockage local préfixé `pmtest_` : même domaine GitHub Pages que le
  vrai site, mais aucune identité ni historique partagé ;
- cache service worker `pixel-messages-test-v1`, qui ne supprime que
  ses propres caches ;
- bandeau rouge permanent avec compte à rebours du profil connecté.

## Expiration des profils

Chaque profil est créé avec `testExpiresAt = création + 1 heure`.
À expiration, sont supprimés du namespace test :

- `dir/<pseudo>` (annuaire, clés publiques, nom, photo) ;
- alias numéro et ancienne redirection après changement de pseudo ;
- `inbox/<pseudo>`, `ack/<pseudo>`, `friends/<pseudo>` ;
- morceaux média en attente retrouvés depuis la boîte ;
- copies de messages/demandes envoyées aux destinataires suivis dans
  `testBoxes` (métadonnée propre à la version test) ;
- entrée dans `find/index`.

Ensuite, le même pseudo ou numéro peut être recréé.

Déclencheurs de suppression :

1. appli ouverte : compte à rebours, suppression automatique à 0 ;
2. recherche, envoi, demande d'ami, création ou connexion touchant un
   profil expiré : nettoyage immédiat, pseudo libéré ;
3. GitHub Actions `cleanup-expired.yml` toutes les 5 minutes :
   `cleanup-expired.mjs` lit `find/index` et supprime les profils
   expirés même si personne n'ouvre le site. GitHub peut retarder les
   tâches planifiées ; la suppression physique peut donc dépasser
   légèrement l'heure, mais le profil est logiquement expiré et
   inutilisable dès l'échéance.

Limite : un compte créé avec un numéro non affiché n'est pas mis dans
`find/index` (pour ne pas publier le numéro). Il est supprimé par
l'appli ouverte ou au prochain accès à ce numéro, mais pas par la
tâche planifiée.

## Déploiement

Créer un dépôt public séparé, par exemple `pixel-messages-test`,
déposer **tout le contenu de ce dossier à la racine** (y compris
`.github/workflows/cleanup-expired.yml` et `cleanup-expired.mjs`),
puis activer GitHub Pages depuis `main`, racine.

URL attendue si ce nom est choisi :
`https://alex-pixel-fr.github.io/pixel-messages-test/`

Ne pas déployer dans le dépôt `pixel-messages` du vrai site.

## Tests

```bash
node tests/test-expiry.js
```

Vérifie expiration +1 h, suppression annuaire/boîtes/amis/médias/copies
envoyées, pseudo réutilisable, connexion expirée refusée, nettoyage
planifié, bandeau et isolation locale.
