export const PRAYER_KEYS = ['Fajr', 'Sunrise', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'] as const;
export type PrayerKey = (typeof PRAYER_KEYS)[number];

export const REMINDER_PRAYER_KEYS = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'] as const;
export type ReminderPrayerKey = (typeof REMINDER_PRAYER_KEYS)[number];

export const PRAYER_NAMES: Record<PrayerKey, string> = {
  Fajr: 'Bomdod',
  Sunrise: 'Quyosh',
  Dhuhr: 'Peshin',
  Asr: 'Asr',
  Maghrib: 'Shom',
  Isha: 'Xufton',
};
