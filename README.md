# Pixel Messages Test

Version de test du site Pixel Messages, sinon identique au vrai
site (stories, demandes de message, amis, vocaux…), mais
**reliée au vrai backend** pour tester les messages entre le
site test sur iPhone et l'appli Android réelle :

- même serveur Cloudflare que Pixel Messages Android/iPhone, ancien serveur MantleDB en secours en lecture pendant la transition ;
- un profil créé ici peut écrire à un vrai pseudo, et recevoir
  ses réponses ;
- stockage local préfixé `pmtest_` : identité/historique test
  séparés du vrai site sur le même domaine GitHub Pages ;
- cache service worker `pixel-messages-test-v3`, qui ne supprime
  que ses propres caches ;
- bandeau rouge permanent avec compte à rebours du profil test.

## Expiration : seuls les profils test

Chaque profil créé ici est marqué `test:true` avec
`testExpiresAt = création + 1 heure`. À expiration sont
supprimés : `dir/<pseudo>`, alias numéro pointant vers lui,
ancienne redirection pointant vers lui, `inbox/<pseudo>`,
`ack/<pseudo>`, `friends/<pseudo>`, `stories/<pseudo>` et
morceaux média/story en attente, entrée d'index marquée test.
Ensuite le même pseudo ou numéro peut être recréé.

**Les vrais profils ne sont jamais supprimés** : sans marquage
`test:true` + `testExpiresAt`, un profil n'est jamais considéré
expiré, quelle que soit sa date de création. Le nettoyage
planifié ne traite que les entrées d'index marquées test.
Les messages déjà livrés chez de vrais destinataires ne sont
pas touchés.

Collision : créer un profil test avec un pseudo/numéro déjà
réel est refusé avec un avertissement clair (choisir un autre
pseudo). Se connecter à un vrai profil depuis ce site est
aussi refusé : il faut créer un pseudo test ici, puis écrire
au vrai pseudo.

Déclencheurs de suppression :

1. appli ouverte : compte à rebours, suppression à 0 ;
2. recherche, envoi, demande d'ami, création ou connexion
   touchant un profil test expiré : nettoyage immédiat ;
3. GitHub Actions `cleanup-expired.yml` toutes les 5 minutes :
   `cleanup-expired.mjs` lit `find/index` et supprime les
   profils test expirés même site fermé. GitHub peut retarder
   les tâches planifiées ; la suppression physique peut donc
   dépasser légèrement l'heure, mais le profil est logiquement
   expiré et inutilisable dès l'échéance.

Limite : un compte test créé avec un numéro non affiché n'est
pas mis dans `find/index` (pour ne pas publier le numéro). Il
est supprimé par l'appli ouverte ou au prochain accès à ce
numéro, mais pas par la tâche planifiée.

## Déploiement

Dépôt public `alex-pixel-fr/pixel-messages-test`, tout le
contenu de ce dossier à la racine (y compris
`.github/workflows/cleanup-expired.yml` et
`cleanup-expired.mjs`), GitHub Pages depuis `main`, racine.

URL : `https://alex-pixel-fr.github.io/pixel-messages-test/`

Ne pas déployer dans le dépôt `pixel-messages` du vrai site.

## Tests

```bash
node tests/test-expiry.js
```

Vérifie marquage +1 h, échange test <-> vrai profil,
collision/connexion réelle refusées sans suppression,
expiration du seul profil test, pseudo réutilisable,
nettoyage planifié strictement limité aux profils test.
