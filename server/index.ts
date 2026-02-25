import express, { type NextFunction, type Request, type Response } from 'express';
import { CITIES, DEFAULT_CITY, findCityById } from '../shared/cities.ts';
import { PRAYER_KEYS, PRAYER_NAMES } from '../shared/prayers.ts';
import { config, hasTelegramBot } from './config.ts';
import {
  closeDb,
  getUserByTelegramId,
  updateUserSettings,
  upsertTelegramUser,
  type UserRecord,
} from './db.ts';
import { verifyTelegramInitData } from './initData.ts';
import { startReminderWorker, stopReminderWorker } from './reminder.ts';
import { createSessionToken, verifySessionToken } from './session.ts';
import {
  answerCallbackQuery,
  deleteWebhook,
  getUpdates,
  sendTelegramMessage,
  setBotCommands,
  setChatMenuButton,
  setWebhook,
  type TelegramUpdate,
} from './telegram.ts';
import { fetchTimingsForLocation } from './timings.ts';

const app = express();
app.use(express.json({ limit: '512kb' }));

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function wildcardPatternToRegExp(pattern: string): RegExp {
  const normalized = escapeRegExp(pattern).replace(/\\\*/g, '.*');
  return new RegExp(`^${normalized}$`, 'i');
}

function isOriginAllowed(origin: string, allowedOrigins: string[]): boolean {
  if (allowedOrigins.includes('*')) {
    return true;
  }

  return allowedOrigins.some((allowedOrigin) => {
    if (!allowedOrigin.includes('*')) {
      return allowedOrigin === origin;
    }
    return wildcardPatternToRegExp(allowedOrigin).test(origin);
  });
}

app.use((req, res, next) => {
  const allowedOrigins = config.corsOrigins;
  const requestOrigin = req.header('origin');

  if (allowedOrigins.includes('*')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  } else if (requestOrigin && isOriginAllowed(requestOrigin, allowedOrigins)) {
    res.setHeader('Access-Control-Allow-Origin', requestOrigin);
    res.setHeader('Vary', 'Origin');
  }

  if (allowedOrigins.length > 0) {
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, ngrok-skip-browser-warning',
    );
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,OPTIONS');
  }

  if (req.method === 'OPTIONS') {
    if (requestOrigin && !isOriginAllowed(requestOrigin, allowedOrigins) && !allowedOrigins.includes('*')) {
      res.status(403).end();
      return;
    }
    res.status(204).end();
    return;
  }
  next();
});

interface AuthenticatedRequest extends Request {
  authUser?: UserRecord;
}

function getBearerToken(req: Request): string | null {
  const value = req.headers.authorization;
  if (!value || !value.startsWith('Bearer ')) {
    return null;
  }
  return value.slice('Bearer '.length).trim();
}

function toPublicUser(user: UserRecord) {
  return {
    telegramUserId: user.telegram_user_id,
    chatId: user.chat_id,
    cityId: user.city_id,
    lat: user.lat,
    lng: user.lng,
    timezone: user.timezone,
    remindersEnabled: Boolean(user.reminders_enabled),
    reminderOffsetMin: user.reminder_offset_min,
    canReceiveReminders: user.chat_id !== null,
    firstName: user.first_name,
    username: user.username,
  };
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = getBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Missing bearer token' });
    return;
  }

  const payload = verifySessionToken(token, config.sessionSecret);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired token' });
    return;
  }

  const user = getUserByTelegramId(payload.telegramUserId);
  if (!user) {
    res.status(401).json({ error: 'User is not found' });
    return;
  }

  req.authUser = user;
  next();
}

function parseOptionalNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function isValidLatLng(lat: number, lng: number): boolean {
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

function isValidTimeZone(timeZone: string): boolean {
  try {
    Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

function parseCommand(text: string): { command: string; arg: string } {
  const [rawCommand = '', ...rest] = text.trim().split(/\s+/);
  return {
    command: rawCommand.split('@')[0].toLowerCase(),
    arg: rest.join(' ').trim(),
  };
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

function buildBotInlineKeyboard(): unknown {
  const inlineKeyboard: Array<Array<Record<string, unknown>>> = [
    [
      { text: 'Bugungi vaqtlar', callback_data: 'today' },
      { text: 'Sozlamalar', callback_data: 'settings' },
    ],
  ];

  if (config.miniAppUrl && isHttpsUrl(config.miniAppUrl)) {
    inlineKeyboard.push([
      {
        text: 'Mini Appni ochish',
        web_app: {
          url: config.miniAppUrl,
        },
      },
    ]);
  }

  return {
    inline_keyboard: inlineKeyboard,
  };
}

async function sendTodayMessage(chatId: number, user: UserRecord): Promise<void> {
  const timingData = await fetchTimingsForLocation(user.lat, user.lng, user.timezone || config.defaultTimeZone);
  const cityLabel = findCityById(user.city_id)?.name ?? user.city_id ?? 'Mening joylashuvim';

  const lines = [
    `Location: ${cityLabel}`,
    '',
    ...PRAYER_KEYS.map((key) => `${PRAYER_NAMES[key]}: ${timingData.timings[key]}`),
  ];

  if (timingData.hijriDate) {
    lines.push('');
    lines.push(`Hijriy sana: ${timingData.hijriDate}`);
  }

  await sendTelegramMessage(chatId, lines.join('\n'), {
    reply_markup: buildBotInlineKeyboard(),
  });
}

async function sendSettingsMessage(chatId: number, user: UserRecord): Promise<void> {
  const cityLabel = findCityById(user.city_id)?.name ?? user.city_id ?? DEFAULT_CITY.name;
  const lines = [
    'Sozlamalar',
    `Shahar: ${cityLabel}`,
    `Eslatmalar: ${user.reminders_enabled ? 'Yoqilgan' : "O'chirilgan"}`,
    `Oldindan xabar: ${user.reminder_offset_min} daqiqa`,
    '',
    "To'liq boshqaruv uchun Mini Appni oching.",
  ];

  await sendTelegramMessage(chatId, lines.join('\n'), {
    reply_markup: buildBotInlineKeyboard(),
  });
}

async function safeAnswerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
  try {
    await answerCallbackQuery(callbackQueryId, text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn('[bot][callback]', message);
  }
}

async function handleMessageUpdate(message: NonNullable<TelegramUpdate['message']>): Promise<void> {
  if (!message?.text || !message.from) {
    return;
  }

  const { command, arg } = parseCommand(message.text);
  const chatId = message.chat.id;
  const from = message.from;

  const user =
    upsertTelegramUser({
      telegramUserId: from.id,
      chatId,
      username: from.username,
      firstName: from.first_name,
      lastName: from.last_name,
    }) ?? getUserByTelegramId(from.id);

  if (!user) {
    return;
  }

  if (command === '/start') {
    const lines = [
      'Assalomu alaykum.',
      'Namoz vaqtlarini Mini App orqali ko\'rishingiz va Telegram bot eslatmalarini yoqishingiz mumkin.',
      '',
      arg ? `Start param: ${arg}` : '',
      'Buyruqlar: /today, /settings',
    ].filter(Boolean);

    await sendTelegramMessage(chatId, lines.join('\n'), {
      reply_markup: buildBotInlineKeyboard(),
    });
    return;
  }

  if (command === '/today') {
    await sendTodayMessage(chatId, user);
    return;
  }

  if (command === '/settings') {
    await sendSettingsMessage(chatId, user);
    return;
  }

  if (command.startsWith('/')) {
    await sendTelegramMessage(chatId, 'Noma\'lum buyruq. Mavjudlari: /start, /today, /settings', {
      reply_markup: buildBotInlineKeyboard(),
    });
  }
}

async function handleCallbackQueryUpdate(
  callbackQuery: NonNullable<TelegramUpdate['callback_query']>,
): Promise<void> {
  const chatId = callbackQuery.message?.chat.id;
  if (!chatId) {
    await safeAnswerCallbackQuery(callbackQuery.id, 'Iltimos bot chatida foydalaning.');
    return;
  }

  const from = callbackQuery.from;
  const user =
    upsertTelegramUser({
      telegramUserId: from.id,
      chatId,
      username: from.username,
      firstName: from.first_name,
      lastName: from.last_name,
    }) ?? getUserByTelegramId(from.id);

  if (!user) {
    await safeAnswerCallbackQuery(callbackQuery.id, 'Foydalanuvchi topilmadi.');
    return;
  }

  const action = (callbackQuery.data || '').trim().toLowerCase();
  await safeAnswerCallbackQuery(callbackQuery.id);

  if (action === 'today') {
    await sendTodayMessage(chatId, user);
    return;
  }

  if (action === 'settings') {
    await sendSettingsMessage(chatId, user);
    return;
  }
}

async function handleTelegramUpdate(update: TelegramUpdate): Promise<void> {
  if (update.callback_query) {
    await handleCallbackQueryUpdate(update.callback_query);
    return;
  }

  if (update.message) {
    await handleMessageUpdate(update.message);
  }
}

let pollingActive = false;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function startLongPolling(): Promise<void> {
  if (!hasTelegramBot || pollingActive) {
    return;
  }
  pollingActive = true;
  let offset = 0;

  while (pollingActive) {
    try {
      const updates = await getUpdates(offset);
      for (const update of updates) {
        offset = Math.max(offset, update.update_id + 1);
        await handleTelegramUpdate(update);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[bot][polling]', message);
      await wait(2500);
    }
  }
}

async function configureBot(): Promise<void> {
  if (!hasTelegramBot) {
    console.warn('[bot] TELEGRAM_BOT_TOKEN topilmadi. Bot funksiyalari o\'chiq.');
    return;
  }

  try {
    await setBotCommands();
  } catch (error) {
    console.error('[bot] setMyCommands xatosi:', error);
  }

  if (config.miniAppUrl) {
    if (!isHttpsUrl(config.miniAppUrl)) {
      console.warn('[bot] MINI_APP_URL HTTPS bo\'lishi kerak. Hozirgi qiymat skip qilindi.');
    } else {
      try {
        await setChatMenuButton(config.miniAppUrl);
      } catch (error) {
        console.error('[bot] setChatMenuButton xatosi:', error);
      }
    }
  }

  if (config.webhookUrl) {
    await setWebhook(config.webhookUrl, config.webhookSecret || undefined);
    console.info(`[bot] Webhook sozlandi: ${config.webhookUrl}`);
    return;
  }

  await deleteWebhook(false);
  if (config.useLongPollingWithoutWebhook) {
    console.info('[bot] Webhook yo\'q, long polling ishga tushiriladi.');
    void startLongPolling();
  }
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    botConfigured: hasTelegramBot,
    hasMiniAppUrl: Boolean(config.miniAppUrl),
    webhook: config.webhookUrl || null,
    now: new Date().toISOString(),
  });
});

app.post('/api/session', (req: Request, res: Response) => {
  const initData = String(req.body?.initData ?? '');
  if (!hasTelegramBot) {
    res.status(500).json({ error: 'TELEGRAM_BOT_TOKEN serverda sozlanmagan' });
    return;
  }

  const verified = verifyTelegramInitData(initData, config.botToken, config.initDataMaxAgeSec);
  if (!verified.ok) {
    const reason = 'reason' in verified ? verified.reason : 'initData verification failed';
    res.status(401).json({ error: reason });
    return;
  }

  const tgUser = verified.data.user;
  const user = upsertTelegramUser({
    telegramUserId: tgUser.id,
    username: tgUser.username,
    firstName: tgUser.first_name,
    lastName: tgUser.last_name,
  });

  if (!user) {
    res.status(500).json({ error: 'Foydalanuvchi yaratib bo\'lmadi' });
    return;
  }

  const token = createSessionToken(user.telegram_user_id, config.sessionSecret, config.sessionTtlSec);
  res.json({
    token,
    user: toPublicUser(user),
  });
});

app.get('/api/settings', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json({
    user: toPublicUser(req.authUser as UserRecord),
    cities: CITIES,
  });
});

app.put('/api/settings', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const currentUser = req.authUser as UserRecord;
  const payload = req.body ?? {};

  const patch: {
    cityId?: string;
    lat?: number;
    lng?: number;
    timezone?: string;
    remindersEnabled?: boolean;
    reminderOffsetMin?: number;
  } = {};

  if (typeof payload.cityId === 'string' && payload.cityId.trim()) {
    const city = findCityById(payload.cityId.trim());
    if (!city) {
      res.status(400).json({ error: 'cityId noto\'g\'ri' });
      return;
    }
    patch.cityId = city.id;
    patch.lat = city.lat;
    patch.lng = city.lng;
  }

  const lat = parseOptionalNumber(payload.lat);
  const lng = parseOptionalNumber(payload.lng);
  if ((lat !== null || lng !== null) && !(lat !== null && lng !== null)) {
    res.status(400).json({ error: 'lat va lng birga yuborilishi kerak' });
    return;
  }
  if (lat !== null && lng !== null) {
    if (!isValidLatLng(lat, lng)) {
      res.status(400).json({ error: 'lat/lng noto\'g\'ri qiymat' });
      return;
    }
    patch.lat = lat;
    patch.lng = lng;
    patch.cityId = 'custom';
  }

  if (typeof payload.timezone === 'string' && payload.timezone.trim()) {
    const timezone = payload.timezone.trim();
    if (!isValidTimeZone(timezone)) {
      res.status(400).json({ error: 'timezone noto\'g\'ri' });
      return;
    }
    patch.timezone = timezone;
  }

  if (typeof payload.remindersEnabled === 'boolean') {
    patch.remindersEnabled = payload.remindersEnabled;
  }
  const reminderOffsetMin = parseOptionalNumber(payload.reminderOffsetMin);
  if (reminderOffsetMin !== null) {
    patch.reminderOffsetMin = reminderOffsetMin;
  }

  const updatedUser = updateUserSettings(currentUser.telegram_user_id, patch);
  if (!updatedUser) {
    res.status(500).json({ error: 'Sozlamalar yangilanmadi' });
    return;
  }

  res.json({
    user: toPublicUser(updatedUser),
    warning:
      updatedUser.reminders_enabled && updatedUser.chat_id === null
        ? 'Botdan xabar olish uchun avval /start bosing.'
        : undefined,
  });
});

app.get('/api/today', async (req: Request, res: Response) => {
  const token = getBearerToken(req);
  const authPayload = token ? verifySessionToken(token, config.sessionSecret) : null;
  const authUser = authPayload ? getUserByTelegramId(authPayload.telegramUserId) : null;

  let lat = parseOptionalNumber(req.query.lat);
  let lng = parseOptionalNumber(req.query.lng);
  let timezone =
    typeof req.query.timezone === 'string' && req.query.timezone.trim()
      ? req.query.timezone.trim()
      : undefined;

  if (lat === null || lng === null) {
    lat = authUser?.lat ?? DEFAULT_CITY.lat;
    lng = authUser?.lng ?? DEFAULT_CITY.lng;
  }
  if (!isValidLatLng(lat, lng)) {
    res.status(400).json({ error: 'lat/lng noto\'g\'ri' });
    return;
  }

  if (!timezone) {
    timezone = authUser?.timezone || config.defaultTimeZone;
  }
  if (!isValidTimeZone(timezone)) {
    res.status(400).json({ error: 'timezone noto\'g\'ri' });
    return;
  }

  try {
    const timingData = await fetchTimingsForLocation(lat, lng, timezone);
    res.json({
      lat,
      lng,
      timezone,
      timings: timingData.timings,
      hijriDate: timingData.hijriDate,
      gregorianDate: timingData.gregorianDate,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(502).json({ error: `Timing API xatosi: ${message}` });
  }
});

app.post('/bot/webhook', async (req: Request, res: Response) => {
  if (config.webhookSecret) {
    const secret = req.header('x-telegram-bot-api-secret-token');
    if (secret !== config.webhookSecret) {
      res.status(403).json({ error: 'Webhook secret token noto\'g\'ri' });
      return;
    }
  }
  try {
    await handleTelegramUpdate(req.body as TelegramUpdate);
    res.status(200).json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[bot][webhook]', message);
    res.status(500).json({ error: 'Webhook update qayta ishlanmadi' });
  }
});

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error('[server][unhandled]', message);
  res.status(500).json({ error: 'Internal server error' });
});

async function start(): Promise<void> {
  app.listen(config.port, config.host, () => {
    console.info(`[server] http://${config.host}:${config.port}`);
  });

  await configureBot();
  startReminderWorker();
}

function shutdown(): void {
  pollingActive = false;
  stopReminderWorker();
  closeDb();
}

process.on('SIGINT', () => {
  shutdown();
  process.exit(0);
});
process.on('SIGTERM', () => {
  shutdown();
  process.exit(0);
});

void start();
