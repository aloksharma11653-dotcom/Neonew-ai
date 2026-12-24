import { verifyFirebaseUser } from '../lib/firebaseAdmin.js';
import { getFirestore } from 'firebase-admin/firestore';
import { initializeApp, getApps, cert } from 'firebase-admin/app';

function db() {
  if (!getApps().length) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!raw) throw new Error('Firebase Admin is not configured.');
    initializeApp({ credential: cert(JSON.parse(raw)) });
  }
  return getFirestore();
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; }
  catch { return false; }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Only POST allowed.' });
  if (!sameOrigin(req)) return res.status(403).json({ error: 'Forbidden.' });
  const user = await verifyFirebaseUser(req);
  if (!user) return res.status(401).json({ error: 'Sign in to redeem this code.' });

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : '';
  const expectedCode = process.env.PROMO_CODE;
  if (!expectedCode) return res.status(503).json({ error: 'Promo redemption is not configured.' });
  if (!code || code.length > 40 || code !== expectedCode) {
    return res.status(400).json({ error: 'That promo code is invalid.' });
  }

  try {
    const store = db();
    const ref = store.doc('users/' + user.uid + '/subscription/pro');
    const result = await store.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (snap.exists) {
        const existing = snap.data() || {};
        const expiresAt = Number(existing.expiresAt || 0);
        if (expiresAt > Date.now()) return { alreadyActive: true, expiresAt };
        return { alreadyUsed: true };
      }
      const now = Date.now();
      const expiresAt = now + 7 * 24 * 60 * 60 * 1000;
      tx.create(ref, {
        plan: 'promo',
        status: 'active',
        redeemedAt: now,
        expiresAt,
        uid: user.uid,
        email: user.email,
        codeLabel: 'BRAINSPARK99'
      });
      return { expiresAt };
    });
    if (result.alreadyUsed) return res.status(409).json({ error: 'This account has already used its promotional code.' });
    return res.status(200).json({ active: true, expiresAt: result.expiresAt, durationDays: 7 });
  } catch (error) {
    console.error('Promo redemption failed:', error?.message || error);
    return res.status(503).json({ error: 'Subscription service is temporarily unavailable. Check Firebase Admin setup.' });
  }
}
