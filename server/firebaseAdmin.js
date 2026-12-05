import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

// En ligne : variable FIREBASE_SERVICE_ACCOUNT (contenu JSON de la clé).
// En local : le fichier de clé téléchargé depuis la console, déposé à la racine du projet (ignoré par git).
function readServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (raw) {
    try {
      return JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
    } catch {
      console.error('FIREBASE_SERVICE_ACCOUNT illisible');
      return null;
    }
  }
  try {
    const file = readdirSync(process.cwd()).find(
      (name) => /firebase-adminsdk.*\.json$/i.test(name) || /^firebase-service-account.*\.json$/i.test(name)
    );
    return file ? JSON.parse(readFileSync(join(process.cwd(), file), 'utf8')) : null;
  } catch {
    return null;
  }
}

let services = null;

/** Renvoie les services Firebase Admin, ou null si aucune clé de service n'est configurée. */
export function getAdmin() {
  if (services) return services;
  const account = readServiceAccount();
  if (!account) return null;
  const bucketName = process.env.VITE_FIREBASE_STORAGE_BUCKET || `${account.project_id}.firebasestorage.app`;
  const app = getApps()[0] || initializeApp({ credential: cert(account), storageBucket: bucketName });
  services = {
    auth: getAuth(app),
    db: getFirestore(app),
    bucket: getStorage(app).bucket(bucketName)
  };
  return services;
}
