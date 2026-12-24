import { verifyFirebaseUser, getActivePro } from '../lib/firebaseAdmin.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Only GET allowed.' });
  const user = await verifyFirebaseUser(req);
  if (!user) return res.status(401).json({ active: false, error: 'Sign in required.' });
  try {
    const pro = await getActivePro(user.uid);
    return res.status(200).json(pro || { active: false });
  } catch (error) {
    console.error('Subscription lookup failed:', error?.message || error);
    return res.status(503).json({ active: false, error: 'Subscription service is unavailable.' });
  }
}
