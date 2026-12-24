import crypto from 'node:crypto';
import { getAdminDb } from '../../lib/firebaseAdmin.js';

export const config = { api: { bodyParser: false } };

async function rawBody(req) {
  if (req.rawBody) return Buffer.isBuffer(req.rawBody) ? req.rawBody : Buffer.from(req.rawBody);
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function validSignature(timestamp, body, received, secret) {
  if (!timestamp || !received || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(timestamp + body.toString('utf8')).digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(received));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('Method not allowed');
  try {
    const body = await rawBody(req);
    const timestamp = req.headers['x-webhook-timestamp'];
    const signature = req.headers['x-webhook-signature'];
    if (!validSignature(timestamp, body, signature, process.env.CASHFREE_CLIENT_SECRET)) {
      return res.status(401).send('Invalid webhook signature');
    }

    const event = JSON.parse(body.toString('utf8'));
    const type = String(event.type || event.event_type || '').toUpperCase();
    if (type !== 'SUBSCRIPTION_PAYMENT_SUCCESS') return res.status(200).json({ received: true, processed: false });

    const data = event.data || {};
    const subscriptionId =
      data.subscription_details?.subscription_id ||
      data.subscription?.subscription_id ||
      data.subscription_id ||
      event.subscription_id;
    const payment = data.payment || data.payment_details || {};
    const paymentStatus = String(payment.payment_status || payment.status || 'SUCCESS').toUpperCase();
    if (!subscriptionId || !['SUCCESS', 'PAID'].includes(paymentStatus)) {
      return res.status(200).json({ received: true, processed: false });
    }

    const db = getAdminDb();
    const mapRef = db.doc('cashfreeSubscriptions/' + subscriptionId);
    const mapSnap = await mapRef.get();
    if (!mapSnap.exists) return res.status(200).json({ received: true, processed: false, reason: 'Unknown subscription' });
    const saved = mapSnap.data();
    const paymentId = String(payment.cf_payment_id || payment.payment_id || event.event_id || (subscriptionId + '_' + timestamp));
    const eventRef = db.doc('cashfreeProcessedEvents/' + crypto.createHash('sha256').update(paymentId).digest('hex'));
    const duration = saved.plan === 'brainspark_yearly' ? 365 : 30;
    const expiresAt = Date.now() + duration * 24 * 60 * 60 * 1000;

    await db.runTransaction(async tx => {
      const processed = await tx.get(eventRef);
      if (processed.exists) return;
      tx.create(eventRef, { subscriptionId, paymentId, processedAt: Date.now() });
      tx.set(db.doc('users/' + saved.uid + '/subscription/pro'), {
        active: true,
        plan: saved.plan,
        expiresAt,
        source: 'cashfree',
        cashfreeSubscriptionId: subscriptionId,
        lastCashfreePaymentId: paymentId,
        updatedAt: Date.now()
      }, { merge: true });
      tx.set(mapRef, { status: 'ACTIVE', lastPaymentId: paymentId, expiresAt, lastPaymentAt: Date.now() }, { merge: true });
    });

    return res.status(200).json({ received: true, processed: true });
  } catch (error) {
    console.error('Cashfree webhook processing failed:', error?.message || error);
    return res.status(500).send('Webhook processing failed');
  }
}
