import crypto from 'node:crypto';

export interface TelegramInitDataUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  allows_write_to_pm?: boolean;
}

export interface VerifiedInitData {
  authDate: number;
  queryId?: string;
  chatType?: string;
  chatInstance?: string;
  startParam?: string;
  user: TelegramInitDataUser;
}

interface VerifyResultOk {
  ok: true;
  data: VerifiedInitData;
}

interface VerifyResultFail {
  ok: false;
  reason: string;
}

export type VerifyInitDataResult = VerifyResultOk | VerifyResultFail;

function safeEqualHex(hexA: string, hexB: string): boolean {
  if (hexA.length !== hexB.length) {
    return false;
  }
  const a = Buffer.from(hexA, 'hex');
  const b = Buffer.from(hexB, 'hex');
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export function verifyTelegramInitData(
  initData: string,
  botToken: string,
  maxAgeSec: number,
): VerifyInitDataResult {
  if (!initData) {
    return { ok: false, reason: 'initData is required' };
  }
  if (!botToken) {
    return { ok: false, reason: 'TELEGRAM_BOT_TOKEN is missing on server' };
  }

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) {
    return { ok: false, reason: 'initData hash is missing' };
  }

  const dataCheckString = [...params.entries()]
    .filter(([key]) => key !== 'hash')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expectedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  if (!safeEqualHex(hash, expectedHash)) {
    return { ok: false, reason: 'initData hash mismatch' };
  }

  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate)) {
    return { ok: false, reason: 'auth_date is invalid' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (maxAgeSec > 0 && nowSec - authDate > maxAgeSec) {
    return { ok: false, reason: 'initData is expired' };
  }

  const userRaw = params.get('user');
  if (!userRaw) {
    return { ok: false, reason: 'user payload is missing in initData' };
  }

  let user: TelegramInitDataUser | null = null;
  try {
    user = JSON.parse(userRaw) as TelegramInitDataUser;
  } catch {
    return { ok: false, reason: 'user payload is not valid JSON' };
  }

  if (!user || !Number.isFinite(user.id)) {
    return { ok: false, reason: 'user.id is invalid' };
  }

  return {
    ok: true,
    data: {
      authDate,
      queryId: params.get('query_id') ?? undefined,
      chatType: params.get('chat_type') ?? undefined,
      chatInstance: params.get('chat_instance') ?? undefined,
      startParam: params.get('start_param') ?? params.get('tgWebAppStartParam') ?? undefined,
      user,
    },
  };
}
