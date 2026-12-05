import { randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAdmin } from './firebaseAdmin.js';
import { isSafePath } from './storageGuards.js';

const COLLECTION = 'shares';
const ALLOWED_DAYS = [1, 7, 30];
const MAX_FILES = 200;
const MAX_CODE_ATTEMPTS = 10;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const ID_PATTERN = /^[A-Za-z0-9_-]{24}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
// Un partage expiré reste visible dans « Mes partages » pendant ce délai, puis il est effacé.
const KEEP_EXPIRED_MS = 30 * DAY_MS;

const NOT_CONFIGURED = { status: 503, body: { error: 'Le partage n\'est pas encore configuré sur le serveur' } };
const INVALID_LINK = 'Ce lien de partage n\'existe pas ou n\'est plus valide';

function fail(status, error, extra = {}) {
  return { status, body: { error, ...extra } };
}

function newCode() {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

function normalizeCode(value) {
  return typeof value === 'string' ? value.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
}

function sameCode(expected, given) {
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

function shareStatus(data, now = Date.now()) {
  if (data.revoked) return 'revoked';
  if (data.expiresAt.toMillis() <= now) return 'expired';
  if ((data.failedAttempts || 0) >= MAX_CODE_ATTEMPTS) return 'locked';
  return 'active';
}

async function verifyOwner(admin, idToken) {
  if (typeof idToken !== 'string' || !idToken) return null;
  try {
    return await admin.auth.verifyIdToken(idToken);
  } catch {
    return null;
  }
}

function mediaUrl(bucketName, path, token) {
  return `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
}

function tokenList(metadata) {
  const raw = metadata?.metadata?.firebaseStorageDownloadTokens;
  return typeof raw === 'string' && raw ? raw.split(',') : [];
}

async function addDownloadToken(file, token) {
  const [metadata] = await file.getMetadata();
  const tokens = [...tokenList(metadata), token];
  await file.setMetadata({ metadata: { firebaseStorageDownloadTokens: tokens.join(',') } });
  return metadata;
}

// Retirer le jeton propre au partage coupe l'accès, même pour quelqu'un qui aurait gardé l'adresse du fichier.
async function removeDownloadTokens(bucket, files) {
  await Promise.all(files.map(async ({ path, token }) => {
    const file = bucket.file(path);
    try {
      const [metadata] = await file.getMetadata();
      const remaining = tokenList(metadata).filter((value) => value !== token);
      await file.setMetadata({ metadata: { firebaseStorageDownloadTokens: remaining.join(',') || null } });
    } catch (error) {
      if (error?.code !== 404) throw error;
    }
  }));
}

/** Liste les fichiers visés : un chemin de fichier, ou tout le contenu d'un dossier. */
async function expandSelection(bucket, uid, relativePaths) {
  const root = `users/${uid}/`;
  const found = [];
  for (const relative of relativePaths) {
    if (typeof relative !== 'string') return { error: 'Chemin invalide' };
    const clean = relative.replace(/^\/+/, '').replace(/\/+$/, '');
    const full = `${root}${clean}`;
    if (!clean || !isSafePath(full)) return { error: 'Chemin invalide' };

    const file = bucket.file(full);
    const [exists] = await file.exists();
    if (exists) {
      found.push({ path: full, name: clean.split('/').pop() });
      continue;
    }
    const folderName = clean.split('/').pop();
    const [inside] = await bucket.getFiles({ prefix: `${full}/` });
    const real = inside.filter((item) => !item.name.endsWith('/.keep'));
    if (real.length === 0) return { error: `« ${folderName} » est introuvable ou vide` };
    for (const item of real) {
      found.push({ path: item.name, name: `${folderName}/${item.name.slice(full.length + 1)}` });
    }
  }
  return { files: found };
}

async function createShare(admin, owner, { paths, days }) {
  const duration = Number(days);
  if (!ALLOWED_DAYS.includes(duration)) return fail(400, 'Durée de validité invalide');
  if (!Array.isArray(paths) || paths.length === 0) return fail(400, 'Aucun document sélectionné');

  const selection = await expandSelection(admin.bucket, owner.uid, paths);
  if (selection.error) return fail(400, selection.error);
  if (selection.files.length > MAX_FILES) return fail(400, `Un partage est limité à ${MAX_FILES} fichiers`);

  const files = [];
  for (const item of selection.files) {
    const token = randomUUID();
    const metadata = await addDownloadToken(admin.bucket.file(item.path), token);
    files.push({
      path: item.path,
      name: item.name,
      size: Number(metadata.size || 0),
      contentType: metadata.contentType || 'application/octet-stream',
      token
    });
  }

  const id = randomBytes(18).toString('base64url');
  const code = newCode();
  const expiresAt = Timestamp.fromMillis(Date.now() + duration * DAY_MS);
  await admin.db.collection(COLLECTION).doc(id).set({
    ownerUid: owner.uid,
    ownerName: owner.name || owner.email || '',
    files,
    code,
    createdAt: Timestamp.now(),
    expiresAt,
    revoked: false,
    cleaned: false,
    failedAttempts: 0
  });
  return { status: 200, body: { id, code, expiresAt: expiresAt.toDate().toISOString(), fileCount: files.length } };
}

async function listShares(admin, owner) {
  const snapshot = await admin.db.collection(COLLECTION).where('ownerUid', '==', owner.uid).get();
  const now = Date.now();
  const shares = snapshot.docs
    .map((doc) => ({ doc, data: doc.data() }))
    .sort((a, b) => b.data.createdAt.toMillis() - a.data.createdAt.toMillis())
    .map(({ doc, data }) => ({
      id: doc.id,
      code: data.code,
      status: shareStatus(data, now),
      createdAt: data.createdAt.toDate().toISOString(),
      expiresAt: data.expiresAt.toDate().toISOString(),
      files: data.files.map((file) => file.name)
    }));
  return { status: 200, body: { shares } };
}

async function revokeShare(admin, owner, { id }) {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) return fail(400, 'Partage inconnu');
  const ref = admin.db.collection(COLLECTION).doc(id);
  const snapshot = await ref.get();
  if (!snapshot.exists || snapshot.data().ownerUid !== owner.uid) return fail(404, 'Partage inconnu');
  await removeDownloadTokens(admin.bucket, snapshot.data().files);
  await ref.update({ revoked: true, cleaned: true });
  return { status: 200, body: { ok: true } };
}

async function openShare(admin, { id, code }) {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) return fail(404, INVALID_LINK);
  const ref = admin.db.collection(COLLECTION).doc(id);
  const snapshot = await ref.get();
  if (!snapshot.exists) return fail(404, INVALID_LINK);
  const data = snapshot.data();
  const status = shareStatus(data);
  if (status === 'revoked' || status === 'expired') return fail(410, INVALID_LINK);
  if (status === 'locked') {
    return fail(423, 'Trop de codes incorrects : ce lien est bloqué. Demandez un nouveau partage à son auteur.');
  }

  if (!sameCode(data.code, normalizeCode(code))) {
    await ref.update({ failedAttempts: FieldValue.increment(1) });
    const left = Math.max(0, MAX_CODE_ATTEMPTS - (data.failedAttempts || 0) - 1);
    return fail(401, left > 0 ? `Code incorrect. Il reste ${left} essai(s).` : 'Code incorrect. Ce lien est maintenant bloqué.', { attemptsLeft: left });
  }

  const files = await Promise.all(data.files.map(async (file) => {
    const [exists] = await admin.bucket.file(file.path).exists();
    return {
      name: file.name,
      size: file.size,
      contentType: file.contentType,
      available: exists,
      url: exists ? mediaUrl(admin.bucket.name, file.path, file.token) : null
    };
  }));
  return {
    status: 200,
    body: { ownerName: data.ownerName || '', expiresAt: data.expiresAt.toDate().toISOString(), files }
  };
}

/** Point d'entrée de /api/share : { action, idToken?, ... }. */
export async function handleShareRequest(body) {
  const admin = getAdmin();
  if (!admin) return NOT_CONFIGURED;
  const action = body?.action;

  try {
    if (action === 'open') return await openShare(admin, body);

    const owner = await verifyOwner(admin, body?.idToken);
    if (!owner) return fail(401, 'Session expirée, reconnectez-vous');
    if (action === 'create') return await createShare(admin, owner, body);
    if (action === 'list') return await listShares(admin, owner);
    if (action === 'revoke') return await revokeShare(admin, owner, body);
    return fail(400, 'Action inconnue');
  } catch (error) {
    console.error('Erreur partage:', error);
    if (error?.code === 5 || /NOT_FOUND/.test(String(error?.message))) {
      return fail(503, 'La base Firestore du projet n\'est pas encore créée');
    }
    return fail(500, 'Le partage a échoué');
  }
}

/** Tâche quotidienne : coupe l'accès des partages expirés, puis efface les plus anciens. */
export async function cleanupShares() {
  const admin = getAdmin();
  if (!admin) return NOT_CONFIGURED;
  const now = Date.now();
  const pending = await admin.db.collection(COLLECTION).where('cleaned', '==', false).get();
  let closed = 0;
  for (const doc of pending.docs) {
    const data = doc.data();
    if (shareStatus(data, now) === 'active') continue;
    await removeDownloadTokens(admin.bucket, data.files);
    await doc.ref.update({ cleaned: true });
    closed += 1;
  }
  const old = await admin.db.collection(COLLECTION)
    .where('expiresAt', '<', Timestamp.fromMillis(now - KEEP_EXPIRED_MS))
    .get();
  for (const doc of old.docs) {
    if (!doc.data().cleaned) await removeDownloadTokens(admin.bucket, doc.data().files);
    await doc.ref.delete();
  }
  return { status: 200, body: { closed, deleted: old.size } };
}
