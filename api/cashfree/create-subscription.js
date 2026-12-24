import { verifyFirebaseUser, getAdminDb } from '../../lib/firebaseAdmin.js';

const PLANS = {
  brainspark_monthly: { amount: 49, label: 'BrainSpark Pro Monthly' },
  brainspark_yearly: { amount: 499, label: 'BrainSpark Pro Yearly' }
};

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Only POST allowed.' });
  const user = await verifyFirebaseUser(req);
  if (!user) return res.status(401).json({ error: 'Sign in required.' });

  const { planId, phone } = req.body || {};
  const plan = PLANS[planId];
  const normalizedPhone = String(phone || user.phone || '').replace(/[^0-9]/g, '').slice(-10);
  if (!plan) return res.status(400).json({ error: 'Invalid subscription plan.' });
  if (!user.email) return res.status(400).json({ error: 'Your account needs a verified email address.' });
  if (!/^[6-9][0-9]{9}$/.test(normalizedPhone)) {
    return res.status(400).json({ error: 'Enter a valid 10-digit Indian mobile number.' });
  }
  if (!process.env.CASHFREE_CLIENT_ID || !process.env.CASHFREE_CLIENT_SECRET) {
    return res.status(503).json({ error: 'Cashfree credentials are not configured on the server.' });
  }

  const subscriptionId = 'BS_' + user.uid.slice(0, 8) + '_' + Date.now();
  const returnUrl = 'https://neonew-ai.vercel.app/?cashfree_return=1&subscription_id=' + encodeURIComponent(subscriptionId);
  const payload = {
    subscription_id: subscriptionId,
    customer_details: {
      customer_email: user.email,
      customer_phone: normalizedPhone,
      ...(user.name ? { customer_name: user.name } : {})
    },
    plan_details: { plan_id: planId },
    authorization_details: { payment_methods: ['upi', 'card', 'enach'] },
    subscription_meta: { return_url: returnUrl }
  };

  try {
    const cf = await fetch('https://sandbox.cashfree.com/pg/subscriptions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-version': '2025-01-01',
        'x-client-id': process.env.CASHFREE_CLIENT_ID,
        'x-client-secret': process.env.CASHFREE_CLIENT_SECRET,
        'x-idempotency-key': subscriptionId
      },
      body: JSON.stringify(payload)
    });
    const data = await cf.json().catch(() => ({}));
    if (!cf.ok || !data.subscription_session_id) {
      console.error('Cashfree subscription create failed:', cf.status, data);
      return res.status(502).json({ error: data.message || data.type || 'Cashfree could not start checkout. Check Sandbox plan and activation.' });
    }

    const db = getAdminDb();
    await db.doc('cashfreeSubscriptions/' + subscriptionId).set({
      uid: user.uid,
      plan: planId,
      amount: plan.amount,
      phone: normalizedPhone,
      status: 'INITIALIZED',
      createdAt: Date.now(),
      cfSubscriptionId: data.cf_subscription_id || null
    });
    return res.status(200).json({
      subscription_id: subscriptionId,
      subscription_session_id: data.subscription_session_id,
      environment: 'sandbox'
    });
  } catch (error) {
    console.error('Cashfree create subscription error:', error?.message || error);
    return res.status(502).json({ error: 'Unable to start Cashfree Sandbox checkout.' });
  }
}
