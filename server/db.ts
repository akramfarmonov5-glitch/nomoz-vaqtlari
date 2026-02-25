import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { DEFAULT_CITY } from '../shared/cities.ts';
import { config } from './config.ts';

export interface UserRecord {
  telegram_user_id: number;
  chat_id: number | null;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  city_id: string;
  lat: number;
  lng: number;
  timezone: string;
  reminders_enabled: number;
  reminder_offset_min: number;
  created_at: string;
  updated_at: string;
  last_active_at: string | null;
}

export interface UserSettingsPatch {
  cityId?: string | null;
  lat?: number | null;
  lng?: number | null;
  timezone?: string | null;
  remindersEnabled?: boolean | null;
  reminderOffsetMin?: number | null;
}

interface UpsertTelegramUserInput {
  telegramUserId: number;
  chatId?: number | null;
  username?: string | null;
  firstName?: string | null;
  lastName?: string | null;
}

function nowIso(): string {
  return new Date().toISOString();
}

function clampReminderOffset(value: number | null | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const rounded = Math.round(value);
  return Math.max(0, Math.min(60, rounded));
}

function ensureDbDir(rawPath: string): string {
  const absolutePath = path.resolve(rawPath);
  const dir = path.dirname(absolutePath);
  fs.mkdirSync(dir, { recursive: true });
  return absolutePath;
}

const db = new Database(ensureDbDir(config.dbPath));

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    telegram_user_id INTEGER PRIMARY KEY,
    chat_id INTEGER,
    username TEXT,
    first_name TEXT,
    last_name TEXT,
    city_id TEXT NOT NULL DEFAULT '${DEFAULT_CITY.id}',
    lat REAL NOT NULL DEFAULT ${DEFAULT_CITY.lat},
    lng REAL NOT NULL DEFAULT ${DEFAULT_CITY.lng},
    timezone TEXT NOT NULL DEFAULT '${config.defaultTimeZone}',
    reminders_enabled INTEGER NOT NULL DEFAULT 0,
    reminder_offset_min INTEGER NOT NULL DEFAULT ${config.reminderDefaultOffsetMin},
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_active_at TEXT
  );

  CREATE TABLE IF NOT EXISTS notification_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_user_id INTEGER NOT NULL,
    prayer_date TEXT NOT NULL,
    prayer_key TEXT NOT NULL,
    offset_min INTEGER NOT NULL,
    sent_at TEXT NOT NULL,
    FOREIGN KEY (telegram_user_id) REFERENCES users(telegram_user_id) ON DELETE CASCADE,
    UNIQUE (telegram_user_id, prayer_date, prayer_key, offset_min)
  );

  CREATE INDEX IF NOT EXISTS idx_users_reminders ON users(reminders_enabled, chat_id);
`);

const upsertUserStmt = db.prepare(`
  INSERT INTO users (
    telegram_user_id,
    chat_id,
    username,
    first_name,
    last_name,
    city_id,
    lat,
    lng,
    timezone,
    reminders_enabled,
    reminder_offset_min,
    created_at,
    updated_at,
    last_active_at
  ) VALUES (
    @telegramUserId,
    @chatId,
    @username,
    @firstName,
    @lastName,
    @cityId,
    @lat,
    @lng,
    @timezone,
    0,
    @reminderOffsetMin,
    @now,
    @now,
    @now
  )
  ON CONFLICT(telegram_user_id) DO UPDATE SET
    chat_id = COALESCE(excluded.chat_id, users.chat_id),
    username = COALESCE(excluded.username, users.username),
    first_name = COALESCE(excluded.first_name, users.first_name),
    last_name = COALESCE(excluded.last_name, users.last_name),
    updated_at = excluded.updated_at,
    last_active_at = excluded.last_active_at
`);

const getUserByTelegramIdStmt = db.prepare('SELECT * FROM users WHERE telegram_user_id = ?');
const getUserByChatIdStmt = db.prepare('SELECT * FROM users WHERE chat_id = ?');

const updateUserSettingsStmt = db.prepare(`
  UPDATE users SET
    city_id = COALESCE(@cityId, city_id),
    lat = COALESCE(@lat, lat),
    lng = COALESCE(@lng, lng),
    timezone = COALESCE(@timezone, timezone),
    reminders_enabled = COALESCE(@remindersEnabled, reminders_enabled),
    reminder_offset_min = COALESCE(@reminderOffsetMin, reminder_offset_min),
    updated_at = @updatedAt
  WHERE telegram_user_id = @telegramUserId
`);

const reminderUsersStmt = db.prepare(`
  SELECT * FROM users
  WHERE reminders_enabled = 1 AND chat_id IS NOT NULL
`);

const notificationInsertStmt = db.prepare(`
  INSERT OR IGNORE INTO notification_log (
    telegram_user_id,
    prayer_date,
    prayer_key,
    offset_min,
    sent_at
  ) VALUES (?, ?, ?, ?, ?)
`);

export function upsertTelegramUser(input: UpsertTelegramUserInput): UserRecord | undefined {
  const now = nowIso();
  upsertUserStmt.run({
    telegramUserId: input.telegramUserId,
    chatId: input.chatId ?? null,
    username: input.username ?? null,
    firstName: input.firstName ?? null,
    lastName: input.lastName ?? null,
    cityId: DEFAULT_CITY.id,
    lat: DEFAULT_CITY.lat,
    lng: DEFAULT_CITY.lng,
    timezone: config.defaultTimeZone,
    reminderOffsetMin: config.reminderDefaultOffsetMin,
    now,
  });
  return getUserByTelegramId(input.telegramUserId);
}

export function getUserByTelegramId(telegramUserId: number): UserRecord | undefined {
  return getUserByTelegramIdStmt.get(telegramUserId) as UserRecord | undefined;
}

export function getUserByChatId(chatId: number): UserRecord | undefined {
  return getUserByChatIdStmt.get(chatId) as UserRecord | undefined;
}

export function listReminderUsers(): UserRecord[] {
  return reminderUsersStmt.all() as UserRecord[];
}

export function updateUserSettings(
  telegramUserId: number,
  patch: UserSettingsPatch,
): UserRecord | undefined {
  const reminderOffsetMin = clampReminderOffset(patch.reminderOffsetMin);
  updateUserSettingsStmt.run({
    telegramUserId,
    cityId: patch.cityId ?? null,
    lat: patch.lat ?? null,
    lng: patch.lng ?? null,
    timezone: patch.timezone ?? null,
    remindersEnabled:
      patch.remindersEnabled === null || patch.remindersEnabled === undefined
        ? null
        : patch.remindersEnabled
          ? 1
          : 0,
    reminderOffsetMin,
    updatedAt: nowIso(),
  });
  return getUserByTelegramId(telegramUserId);
}

export function recordNotificationIfNew(
  telegramUserId: number,
  prayerDate: string,
  prayerKey: string,
  offsetMin: number,
): boolean {
  const result = notificationInsertStmt.run(
    telegramUserId,
    prayerDate,
    prayerKey,
    offsetMin,
    nowIso(),
  );
  return result.changes > 0;
}

export function closeDb(): void {
  db.close();
}
