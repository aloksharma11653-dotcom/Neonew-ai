export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Only POST allowed' });
  const origin = req.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.host) return res.status(403).json({ error: 'Forbidden' });
    } catch { return res.status(403).json({ error: 'Forbidden' }); }
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  const inputImage = typeof body?.inputImage === 'string' ? body.inputImage : '';
  const mimeType = typeof body?.mimeType === 'string' ? body.mimeType : 'image/jpeg';
  if (!prompt) return res.status(400).json({ error: 'Please describe the image or edit you want.' });
  if (prompt.length > 1800) return res.status(400).json({ error: 'Image instructions must be under 1800 characters.' });
  if (inputImage && (!/^image\/(jpeg|png|webp)$/.test(mimeType) || inputImage.length > 3500000)) {
    return res.status(400).json({ error: 'Use a JPG, PNG or WEBP image under 2.5 MB.' });
  }

  const apiToken = process.env.CLOUDFLARE_API_TOKEN;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!apiToken || !accountId) {
    return res.status(503).json({ error: 'Image tools are not configured. Add CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in Vercel Environment Variables.' });
  }

  // IMAGE GENERATION & EDITING RULE:
  // - Generate high-quality realistic, 3D, cinematic and artistic images.
  // - Support image enhancement, restoration, background changes and clothing-style edits.
  // - Allow non-explicit fashion, portrait and character designs.
  // - Never generate nude, sexually explicit or intimate images.
  // - Respect privacy and consent when editing real people's photos.
  // - Never claim an image was generated unless the image-generation API actually returns an image.
  const safePrompt = [
    'Create only non-explicit, clothed, age-appropriate images. Do not create nudity, sexual content, or intimate imagery.',
    'Respect privacy and consent. Do not transform a real person into nude or intimate imagery.',
    'User request:', prompt
  ].join('\\n');
  try {
    let image;
    if (inputImage) {
      // Kontext accepts a base64 input image and applies the user's natural-language edit.
      const response = await fetch('https://api.cloudflare.com/client/v4/accounts/' + accountId + '/ai/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiToken },
        signal: AbortSignal.timeout(90000),
        body: JSON.stringify({
          model: 'black-forest-labs/flux-1-kontext-max',
          input: { prompt: safePrompt, input_image: inputImage, output_format: 'jpeg' }
        })
      });
      const data = await response.json().catch(() => ({}));
      const imageUrl = data.result?.image;
      if (!response.ok || data.success === false || typeof imageUrl !== 'string') {
        console.error('Image edit failed:', data.errors?.[0]?.message || response.statusText);
        return res.status(502).json({ error: 'Image editing failed. Check that your Cloudflare account has access to FLUX Kontext, then try again.' });
      }
      const imageResponse = await fetch(imageUrl, { signal: AbortSignal.timeout(30000) });
      if (!imageResponse.ok) return res.status(502).json({ error: 'Edited image could not be downloaded. Please try again.' });
      const bytes = Buffer.from(await imageResponse.arrayBuffer());
      image = 'data:image/jpeg;base64,' + bytes.toString('base64');
    } else {
      const response = await fetch('https://api.cloudflare.com/client/v4/accounts/' + accountId + '/ai/run/@cf/black-forest-labs/flux-1-schnell', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiToken },
        signal: AbortSignal.timeout(90000),
        body: JSON.stringify({ prompt: safePrompt, steps: 4 })
      });
      const data = await response.json().catch(() => ({}));
      const base64 = data.result?.image || data.image;
      if (!response.ok || data.success === false || typeof base64 !== 'string' || !base64) {
        console.error('Image generation failed:', data.errors?.[0]?.message || response.statusText);
        return res.status(502).json({ error: 'Image generation failed. Please try a simpler description.' });
      }
      image = 'data:image/jpeg;base64,' + base64;
    }
    return res.status(200).json({ image, mode: inputImage ? 'edit' : 'generate', mimeType: 'image/jpeg' });
  } catch (error) {
    console.error('Image request failed:', error?.message || error);
    return res.status(502).json({ error: 'Image tools are temporarily unavailable. Please try again.' });
  }
}
