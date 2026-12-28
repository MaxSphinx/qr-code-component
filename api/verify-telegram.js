/**
 * PROJECT 417 // SERVER-SIDE TELEGRAM initData VERIFIER
 *
 * Verifies the HMAC-SHA256 signature of Telegram WebApp initData per the official
 * algorithm (https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app):
 *   secret_key      = HMAC_SHA256(key="WebAppData", data=BOT_TOKEN)
 *   computed_hash   = HMAC_SHA256(key=secret_key, data=data_check_string)
 *
 * The client sends the raw initData string; a matching signature proves the data
 * really came from Telegram and was not tampered with in the webview.
 * Requires the TELEGRAM_BOT_TOKEN environment variable on the Vercel project.
 */

import crypto from 'crypto';

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const MAX_AUTH_AGE_SECONDS = 24 * 60 * 60; // reject replays older than 24h

function parseInitData(initData) {
  const params = new URLSearchParams(initData);
  const hash = params.get('hash') || '';
  const pairs = [];
  for (const [key, value] of params.entries()) {
    if (key === 'hash') continue;
    pairs.push(`${key}=${value}`);
  }
  pairs.sort();
  return { hash, dataCheckString: pairs.join('\n'), params };
}

function verifySignature(initData) {
  const { hash, dataCheckString } = parseInitData(initData);
  if (!hash) return false;

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const computed = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  const a = Buffer.from(computed, 'hex');
  const b = Buffer.from(hash, 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  res.setHeader('Cache-Control', 'no-store');
  if (!BOT_TOKEN) return res.status(503).json({ ok: false, error: 'Authentication is not configured' });
  try {
    const { initData } = req.body || {};
    if (!initData || typeof initData !== 'string' || initData.length > 16384) {
      return res.status(200).json({ ok: false, error: 'initData is required' });
    }

    if (!verifySignature(initData)) {
      return res.status(200).json({ ok: false, error: 'Invalid signature' });
    }

    const { params } = parseInitData(initData);
    const authDate = Number(params.get('auth_date') || 0);
    if (!Number.isSafeInteger(authDate) || authDate <= 0 || authDate > Math.floor(Date.now() / 1000) + 60 || Math.floor(Date.now() / 1000) - authDate > MAX_AUTH_AGE_SECONDS) {
      return res.status(200).json({ ok: false, error: 'initData expired' });
    }

    let user = null;
    try {
      user = JSON.parse(params.get('user') || 'null');
    } catch {
      user = null;
    }

    if (!user || !Number.isSafeInteger(user.id) || user.id <= 0) return res.status(200).json({ok: false, error: 'User is required'});
    return res.status(200).json({
      ok: true,
      user: user ? { id: user.id, username: user.username, first_name: user.first_name } : null,
      verifiedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[verify-telegram] error:', err);
    return res.status(200).json({ ok: false, error: 'Verification failed' });
  }
}
