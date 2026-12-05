# Déploiement MySafeBox sur Vercel + Firebase

## Configuration Firebase

1. **Créer un projet Firebase**

   - Allez sur [Firebase Console](https://console.firebase.google.com/)
   - Créez un nouveau projet
   - Activez Authentication (Email/Password)
   - Activez Storage

2. **Configuration Authentication**

   ```
   Authentication > Sign-in method > Email/Password > Activer
   ```

3. **Configuration Storage**

   Les règles sont dans `storage.rules` à la racine du dépôt. Elles n’autorisent chaque compte qu’à lire et écrire dans `users/{son identifiant}/`. Pour les publier avec un compte Firebase qui a accès au projet :

   ```bash
   firebase deploy --only storage --project <identifiant-du-projet>
   ```

   On peut aussi coller le contenu de `storage.rules` dans la console : Storage > Règles.

   **CORS du stockage (téléchargement en ZIP, impression groupée).** Pour assembler un ZIP ou un PDF regroupé, le navigateur doit lire lui-même le contenu des fichiers. Le bucket doit donc autoriser les adresses du site, listées dans `storage.cors.json`. Ce réglage ne rend aucun fichier public : chaque lecture exige toujours le lien secret du fichier, et les règles ci-dessus s’appliquent. Il se fait une seule fois, dans Cloud Shell (console Google Cloud, bouton « Activer Cloud Shell »), avec un compte qui a accès au projet :

   ```bash
   cat > cors.json <<'EOF'
   [{"origin":["https://www.mysafebox.fr","https://mysafebox.fr","http://127.0.0.1:5173","http://localhost:5173"],"method":["GET"],"responseHeader":["Content-Type","Content-Length"],"maxAgeSeconds":3600}]
   EOF
   gcloud storage buckets update gs://<identifiant-du-projet>.firebasestorage.app --cors-file=cors.json
   ```

   Si l’adresse du site change, il faut ajouter la nouvelle adresse à `storage.cors.json` et relancer la commande.

   **Partage par lien temporaire.** Les liens de partage demandent trois éléments :
   - **Une base Firestore,** qui sert de registre des partages. Dans la console Firebase : Firestore Database > Créer une base de données, en mode production. Les règles de `firestore.rules` interdisent tout accès depuis le navigateur ; seul le serveur lit et écrit.
   - **Une clé de service :** Paramètres du projet > Comptes de service > Générer une nouvelle clé privée.
     - **En local,** déposer le fichier JSON téléchargé à la racine du projet. Les fichiers `*firebase-adminsdk*.json` sont ignorés par git.
     - **Sur Vercel,** coller tout le contenu du fichier dans la variable d’environnement `FIREBASE_SERVICE_ACCOUNT`.
     - **Ce fichier donne un accès complet au projet :** il ne doit jamais être commité ni partagé.
   - **Une variable `CRON_SECRET` sur Vercel :** une longue chaîne aléatoire. Vercel l’envoie à la tâche quotidienne `/api/share-cleanup` (déclarée dans `vercel.json`), qui coupe l’accès des partages expirés et efface ceux expirés depuis plus de 30 jours.

4. **Récupérer la configuration**
   - Project Settings > General > Your apps > Web app
   - Copiez les valeurs de `firebaseConfig`

## Variables d'environnement Vercel

Dans votre projet Vercel, ajoutez ces variables d'environnement :

```
VITE_FIREBASE_API_KEY=your_api_key_here
VITE_FIREBASE_AUTH_DOMAIN=your_project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your_project_id
VITE_FIREBASE_STORAGE_BUCKET=your_project.appspot.com
VITE_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
VITE_FIREBASE_APP_ID=your_app_id
```

## Déploiement

1. **Connecter le repository à Vercel**

   - Importez votre projet GitHub dans Vercel
   - La configuration `vercel.json` sera automatiquement détectée

2. **Configuration automatique**

   - Framework: Vite (détecté automatiquement)
   - Build Command: `npm run build`
   - Output Directory: `dist`
   - Install Command: `npm install`

3. **Variables d'environnement**
   - Ajoutez toutes les variables Firebase dans l'onglet "Environment Variables"
   - Pour chaque environnement : Production, Preview, Development

4. **Fonctions serveur**
   - Le dossier `api/` contient six fonctions Vercel :
     - `rename-storage` : renommage et déplacement.
     - `preview-text`, `preview-docx` et `preview-sheet` : aperçus texte, Word et Excel.
     - `share` : création, liste, révocation et ouverture des liens de partage.
     - `share-cleanup` : tâche quotidienne de nettoyage des partages.
   - Elles sont nécessaires, car Firebase empêche le navigateur de lire directement le contenu d’un fichier stocké.
   - `vercel.json` renvoie toutes les adresses vers `index.html`, sauf celles qui commencent par `/api/`.
   - Après un déploiement, vérifiez qu’un renommage et l’aperçu d’un fichier texte fonctionnent sur le site en ligne.

## Structure des données Firebase

Les fichiers sont organisés comme suit dans Firebase Storage :

```
users/
  ├── {userId}/
  │   ├── documents/
  │   ├── images/
  │   └── autres_fichiers...
```

Chaque utilisateur ne peut accéder qu'à ses propres fichiers grâce aux règles de sécurité.

## Fonctionnalités

Implémenté :

- Authentification Firebase (connexion, inscription, « Se souvenir de moi », déconnexion après inactivité)
- Stockage Firebase Storage
- Envoi de fichiers avec progression réelle
- Navigation dans les dossiers
- Aperçu des fichiers dans l’application
- Renommage et déplacement de fichiers et de dossiers
- Création de dossiers
- Suppression de fichiers et de dossiers
- Téléchargement de fichiers
- Interface adaptée au téléphone
- Isolation des données par utilisateur (règles `storage.rules`)

Les limites connues sont décrites dans `README.md`.
