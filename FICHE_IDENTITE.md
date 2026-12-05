# MySafeBox

## Présentation en une phrase
MySafeBox permet à une personne de déposer, classer, consulter et retrouver ses fichiers dans un espace personnel en ligne, protégé par un compte.

## Public visé
Toute personne disposant d’une adresse e-mail et souhaitant garder ses fichiers dans un espace qui lui est propre, depuis un ordinateur ou un téléphone.

## Problème résolu
Garder ses documents et autres fichiers au même endroit, les retrouver et les consulter plus tard, et éviter qu’ils se mélangent avec ceux d’un autre compte.

## Fonctionnalités principales
- Créer un compte, se connecter, rester connecté sur son appareil si on le souhaite, et demander un nouveau mot de passe par e-mail.
- Envoyer ses fichiers dans un espace réservé à son compte, dans la limite de 100 Mo par fichier, avec une progression réelle de l’envoi.
- Afficher un fichier directement dans l’application, sans le télécharger : images, PDF, vidéos, sons, textes, documents Word et classeurs Excel.
- Renommer un fichier ou un dossier, et le déplacer vers un autre dossier.
- Créer des dossiers, chercher un nom dans le dossier affiché, et supprimer des fichiers ou des dossiers après confirmation.
- Télécharger un fichier, ou plusieurs fichiers et dossiers d’un coup dans une archive ZIP.
- Imprimer en une fois plusieurs PDF, images et textes, ou les regrouper dans un seul PDF.
- Partager des documents avec une autre personne par un lien temporaire (24 heures, 7 jours ou 30 jours), protégé par un code d’accès. La personne n’a pas besoin de compte. Chaque lien peut être révoqué à tout moment depuis la liste « Partages ».
- Consulter ses fichiers en grille ou en liste, sur un grand écran comme sur un téléphone, et ajouter la page à l’écran d’accueil. Quand une nouvelle version est en ligne, l’application propose de se mettre à jour.

## Statut
En développement.

Le parcours principal fonctionne : compte, liste des fichiers, aperçu, envoi, renommage, déplacement, dossiers, téléchargement, impression, partage et suppression. Chaque compte n’accède qu’à son propre dossier, et la session se ferme après 15 minutes sans activité. Un lien de partage ne donne accès qu’aux documents choisis ; il se bloque après 10 codes incorrects. Quelques finitions manquent encore : la création d’un dossier et la suppression n’expliquent pas la cause d’un échec, et le fonctionnement hors ligne n’est pas fiable. Le renommage, le déplacement et l’aperçu des textes ont été vérifiés en local, et leurs fonctions serveur sont en place sur le site en ligne. D’anciens textes du dépôt parlent d’un coffre-fort sur un serveur NAS ; l’application actuelle enregistre les fichiers chez Firebase et n’utilise plus ce serveur.

## Adresse du site
https://www.mysafebox.fr/
