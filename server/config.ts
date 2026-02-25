import dotenv from 'dotenv';

dotenv.config();

function readString(name: string, fallback = ''): string {
  return (process.env[name] ?? fallback).trim();
}

function readNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readBoolean(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }
  const normalized = raw.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
}

const botToken = readString('TELEGRAM_BOT_TOKEN');
const sessionSecret = readString('SESSION_SECRET', botToken || 'nomoz-dev-session-secret');
const corsOriginRaw = readString('CORS_ORIGIN', '*');
const corsOrigins = corsOriginRaw
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

export const config = {
  nodeEnv: readString('NODE_ENV', 'development'),
  host: readString('BACKEND_HOST', '127.0.0.1'),
  port: readNumber('BACKEND_PORT', 8787),
  dbPath: readString('DB_PATH', './data/nomoz.db'),
  corsOriginRaw,
  corsOrigins,
  botToken,
  miniAppUrl: readString('MINI_APP_URL'),
  webhookUrl: readString('TELEGRAM_WEBHOOK_URL'),
  webhookSecret: readString('TELEGRAM_WEBHOOK_SECRET'),
  initDataMaxAgeSec: readNumber('INIT_DATA_MAX_AGE_SEC', 86400),
  reminderCheckIntervalMs: readNumber('REMINDER_CHECK_INTERVAL_MS', 30000),
  reminderDefaultOffsetMin: readNumber('REMINDER_DEFAULT_OFFSET_MIN', 10),
  requestTimeoutMs: readNumber('HTTP_REQUEST_TIMEOUT_MS', 12000),
  sessionSecret,
  sessionTtlSec: readNumber('SESSION_TTL_SEC', 60 * 60 * 24 * 7),
  useLongPollingWithoutWebhook: readBoolean('USE_LONG_POLLING_WITHOUT_WEBHOOK', true),
  defaultTimeZone: readString('DEFAULT_TIMEZONE', 'Asia/Tashkent'),
};

export const hasTelegramBot = Boolean(config.botToken);
