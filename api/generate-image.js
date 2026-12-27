export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Only POST allowed' });
  const origin = req.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.host) return res.status(403).json({ error: 'Forbidden' });
    } catch {
      return res.status(403).json({ error: 'Forbidden' });
    }
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) return res.status(400).json({ error: 'Please enter an image description.' });
  if (prompt.length > 1800) return res.status(400).json({ error: 'Image description must be under 1800 characters.' });

  const apiToken = process.env.CLOUDFLARE_API_TOKEN;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!apiToken || !accountId) {
    return res.status(503).json({ error: 'Image generation is not configured yet. Add CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in Vercel Environment Variables.' });
  }

  try {
    const response = await fetch('https://api.cloudflare.com/client/v4/accounts/' + accountId + '/ai/run/@cf/black-forest-labs/flux-1-schnell', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiToken },
      signal: AbortSignal.timeout(90000),
      body: JSON.stringify({ prompt, steps: 4 })
    });
    const data = await response.json().catch(() => ({}));
    const image = data.result?.image || data.image;
    if (!response.ok || data.success === false || typeof image !== 'string' || !image) {
      console.error('Image generation failed:', data.errors?.[0]?.message || response.statusText);
      return res.status(502).json({ error: 'Image generation failed. Please try a simpler description.' });
    }
    return res.status(200).json({ image: 'data:image/jpeg;base64,' + image, mimeType: 'image/jpeg' });
  } catch (error) {
    console.error('Image generation request failed:', error?.message || error);
    return res.status(502).json({ error: 'Image generation is temporarily unavailable. Please try again.' });
  }
}
