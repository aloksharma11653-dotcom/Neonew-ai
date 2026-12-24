import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

function getAdminApp() {
  if (getApps().length) return getApps()[0];
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not configured.');
  let serviceAccount;
  try { serviceAccount = JSON.parse(raw); }
  catch { throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.'); }
  return initializeApp({ credential: cert(serviceAccount) });
}

export async function verifyFirebaseUser(req) {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return null;
  try {
    const decoded = await getAuth(getAdminApp()).verifyIdToken(match[1]);
    return { uid: decoded.uid, email: decoded.email || null, name: decoded.name || null, phone: decoded.phone_number || null };
  } catch {
    return null;
  }
}

export async function getActivePro(uid) {
  const db = getFirestore(getAdminApp());
  const snap = await db.doc('users/' + uid + '/subscription/pro').get();
  if (!snap.exists) return null;
  const data = snap.data() || {};
  const expiresAt = Number(data.expiresAt || 0);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
  return { active: true, expiresAt, plan: data.plan || 'promo' };
}

export function getAdminDb() {
  return getFirestore(getAdminApp());
}

export async function setActivePro(uid, plan, expiresAt, extra = {}) {
  const db = getAdminDb();
  await db.doc('users/' + uid + '/subscription/pro').set({
    active: true,
    plan,
    expiresAt,
    source: 'cashfree',
    updatedAt: Date.now(),
    ...extra
  }, { merge: true });
}
