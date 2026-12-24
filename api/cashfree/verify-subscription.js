import { verifyFirebaseUser, getAdminDb, setActivePro } from '../../lib/firebaseAdmin.js';

function headers() {
  return {
    'x-api-version': '2025-01-01',
    'x-client-id': process.env.CASHFREE_CLIENT_ID,
    'x-client-secret': process.env.CASHFREE_CLIENT_SECRET
  };
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
  const user = await verifyFirebaseUser(req);
  if (!user) return res.status(401).json({ error: 'Sign in required.' });
  const subscriptionId = String(req.method === 'GET' ? req.query.subscription_id || '' : req.body?.subscription_id || '');
  if (!/^BS_[A-Za-z0-9_-]+$/.test(subscriptionId)) return res.status(400).json({ error: 'Invalid subscription reference.' });
  if (!process.env.CASHFREE_CLIENT_ID || !process.env.CASHFREE_CLIENT_SECRET) return res.status(503).json({ error: 'Cashfree is not configured.' });

  try {
    const db = getAdminDb();
    const ref = db.doc('cashfreeSubscriptions/' + subscriptionId);
    const snap = await ref.get();
    if (!snap.exists || snap.data().uid !== user.uid) return res.status(404).json({ error: 'Subscription not found for this account.' });
    const saved = snap.data();

    const [subResponse, payResponse] = await Promise.all([
      fetch('https://sandbox.cashfree.com/pg/subscriptions/' + encodeURIComponent(subscriptionId), { headers: headers() }),
      fetch('https://sandbox.cashfree.com/pg/subscriptions/' + encodeURIComponent(subscriptionId) + '/payments', { headers: headers() })
    ]);
    const sub = await subResponse.json().catch(() => ({}));
    const pay = await payResponse.json().catch(() => ({}));
    if (!subResponse.ok) {
      console.error('Cashfree subscription verification failed:', subResponse.status, sub);
      return res.status(502).json({ error: 'Could not verify subscription with Cashfree.' });
    }

    const list = Array.isArray(pay) ? pay : (pay.payments || pay.data || []);
    const successful = list.find(p => String(p.payment_status || p.status || '').toUpperCase() === 'SUCCESS');
    if (successful) {
      const duration = saved.plan === 'brainspark_yearly' ? 365 : 30;
      const expiresAt = Date.now() + duration * 24 * 60 * 60 * 1000;
      await setActivePro(user.uid, saved.plan, expiresAt, {
        cashfreeSubscriptionId: subscriptionId,
        lastCashfreePaymentId: successful.cf_payment_id || successful.payment_id || null
      });
      await ref.set({ status: 'ACTIVE', verifiedAt: Date.now(), expiresAt }, { merge: true });
      return res.status(200).json({ active: true, expiresAt, plan: saved.plan });
    }

    const authStatus = sub.authorization_details?.authorization_status || 'PENDING';
    await ref.set({ status: sub.subscription_status || authStatus, lastCheckedAt: Date.now() }, { merge: true });
    return res.status(200).json({
      active: false,
      pending: true,
      authorizationStatus: authStatus,
      message: 'Mandate authorization is not the same as a successful subscription payment. Pro will activate after Cashfree confirms the first successful payment.'
    });
  } catch (error) {
    console.error('Cashfree verify error:', error?.message || error);
    return res.status(502).json({ error: 'Unable to verify subscription status.' });
  }
}
