import { PRAYER_NAMES, REMINDER_PRAYER_KEYS } from '../shared/prayers.ts';
import { config } from './config.ts';
import {
  listReminderUsers,
  recordNotificationIfNew,
  updateUserSettings,
  type UserRecord,
} from './db.ts';
import { sendTelegramMessage } from './telegram.ts';
import { fetchTimingsForLocation, getNowInTimeZone, hhmmToMinutes, nextIsoDate } from './timings.ts';

let timer: NodeJS.Timeout | null = null;
let isRunning = false;

function normalizeOffset(rawOffset: number): number {
  return Math.max(0, Math.min(60, Math.round(rawOffset)));
}

function shouldTrigger(currentMinute: number, prayerMinute: number, offsetMin: number): boolean {
  let targetMinute = prayerMinute - offsetMin;
  if (targetMinute < 0) {
    targetMinute += 24 * 60;
  }
  return currentMinute === targetMinute;
}

function resolvePrayerDate(nowDate: string, prayerMinute: number, offsetMin: number): string {
  let targetMinute = prayerMinute - offsetMin;
  if (targetMinute < 0) {
    targetMinute += 24 * 60;
  }
  return targetMinute > prayerMinute ? nextIsoDate(nowDate) : nowDate;
}

function formatReminderMessage(user: UserRecord, prayerKey: string, prayerTime: string, offsetMin: number): string {
  const city = user.city_id || 'Toshkent';
  if (offsetMin > 0) {
    return `⏰ ${PRAYER_NAMES[prayerKey]} namoziga ${offsetMin} daqiqa qoldi.\n🕒 ${prayerTime}\n📍 ${city}`;
  }
  return `🕌 ${PRAYER_NAMES[prayerKey]} namozi vaqti kirdi.\n🕒 ${prayerTime}\n📍 ${city}`;
}

async function processUserReminders(user: UserRecord): Promise<void> {
  const timeZone = user.timezone || config.defaultTimeZone;
  const now = getNowInTimeZone(timeZone);
  const currentMinute = now.hour * 60 + now.minute;
  const timings = await fetchTimingsForLocation(user.lat, user.lng, timeZone);

  const offsets = new Set<number>([0, normalizeOffset(user.reminder_offset_min)]);

  for (const prayerKey of REMINDER_PRAYER_KEYS) {
    const prayerTime = timings.timings[prayerKey];
    const prayerMinute = hhmmToMinutes(prayerTime);

    for (const offsetMin of offsets) {
      if (!shouldTrigger(currentMinute, prayerMinute, offsetMin)) {
        continue;
      }

      const prayerDate = resolvePrayerDate(now.date, prayerMinute, offsetMin);
      const isNew = recordNotificationIfNew(user.telegram_user_id, prayerDate, prayerKey, offsetMin);
      if (!isNew) {
        continue;
      }

      try {
        await sendTelegramMessage(
          user.chat_id as number,
          formatReminderMessage(user, prayerKey, prayerTime, offsetMin),
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const isPermanentChatError =
          message.includes('bot was blocked by the user') ||
          message.includes('chat not found') ||
          message.includes('user is deactivated');

        if (isPermanentChatError) {
          updateUserSettings(user.telegram_user_id, {
            remindersEnabled: false,
          });
        }
      }
    }
  }
}

async function tick(): Promise<void> {
  if (isRunning) {
    return;
  }
  isRunning = true;
  try {
    const users = listReminderUsers();
    for (const user of users) {
      await processUserReminders(user);
    }
  } finally {
    isRunning = false;
  }
}

export function startReminderWorker(): void {
  if (!config.botToken) {
    return;
  }
  if (timer) {
    return;
  }
  timer = setInterval(() => {
    void tick();
  }, config.reminderCheckIntervalMs);
  timer.unref();
  void tick();
}

export function stopReminderWorker(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
