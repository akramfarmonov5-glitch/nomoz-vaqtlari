import { PRAYER_KEYS, type PrayerKey } from '../shared/prayers.ts';
import { config } from './config.ts';

interface CachedTimingItem {
  expiresAt: number;
  value: TimingResult;
}

interface AladhanResponse {
  code: number;
  data?: {
    timings?: Record<string, string>;
    date?: {
      gregorian?: { date?: string };
      hijri?: {
        day?: string;
        year?: string;
        month?: { en?: string };
      };
    };
  };
}

export interface TimingResult {
  timings: Record<PrayerKey, string>;
  hijriDate: string;
  gregorianDate: string;
}

export interface TimeParts {
  date: string;
  hour: number;
  minute: number;
  second: number;
}

const timingCache = new Map<string, CachedTimingItem>();
const CACHE_TTL_MS = 5 * 60 * 1000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  const existing = formatters.get(timeZone);
  if (existing) {
    return existing;
  }
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  formatters.set(timeZone, formatter);
  return formatter;
}

function parseNumberPart(value: string | undefined, fallback = 0): number {
  if (!value) {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeTiming(rawValue: string | undefined): string {
  if (!rawValue) {
    return '00:00';
  }
  const match = rawValue.match(/(\d{1,2}):(\d{2})/);
  if (!match) {
    return '00:00';
  }
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

function buildTimingMap(rawTimings: Record<string, string> | undefined): Record<PrayerKey, string> {
  return PRAYER_KEYS.reduce(
    (acc, key) => {
      acc[key] = normalizeTiming(rawTimings?.[key]);
      return acc;
    },
    {} as Record<PrayerKey, string>,
  );
}

function buildHijriLabel(data: AladhanResponse['data']): string {
  const day = data?.date?.hijri?.day;
  const month = data?.date?.hijri?.month?.en;
  const year = data?.date?.hijri?.year;
  if (day && month && year) {
    return `${day} ${month} ${year}`;
  }
  return '';
}

function buildCacheKey(lat: number, lng: number, timeZone: string, date: string): string {
  return `${lat.toFixed(5)}:${lng.toFixed(5)}:${timeZone}:${date}`;
}

export function getNowInTimeZone(timeZone: string): TimeParts {
  const parts = getFormatter(timeZone).formatToParts(new Date());
  const mapped = Object.fromEntries(parts.map((part) => [part.type, part.value]));

  const year = parseNumberPart(mapped.year, 1970);
  const month = parseNumberPart(mapped.month, 1);
  const day = parseNumberPart(mapped.day, 1);
  const hour = parseNumberPart(mapped.hour, 0);
  const minute = parseNumberPart(mapped.minute, 0);
  const second = parseNumberPart(mapped.second, 0);

  return {
    date: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    hour,
    minute,
    second,
  };
}

export function hhmmToMinutes(value: string): number {
  const [hourRaw, minuteRaw] = value.split(':');
  const hour = Number(hourRaw);
  const minute = Number(minuteRaw);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) {
    return 0;
  }
  return Math.max(0, Math.min(23, hour)) * 60 + Math.max(0, Math.min(59, minute));
}

export function nextIsoDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export async function fetchTimingsForLocation(
  lat: number,
  lng: number,
  timeZone: string,
): Promise<TimingResult> {
  const date = getNowInTimeZone(timeZone).date;
  const cacheKey = buildCacheKey(lat, lng, timeZone, date);
  const now = Date.now();
  const cached = timingCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const url = new URL('https://api.aladhan.com/v1/timings');
  url.searchParams.set('latitude', String(lat));
  url.searchParams.set('longitude', String(lng));
  url.searchParams.set('method', '99');
  url.searchParams.set('methodSettings', '18,null,15');
  url.searchParams.set('school', '1');
  url.searchParams.set('tune', '0,13,-1,5,0,1,0,0,0');
  url.searchParams.set('timezonestring', timeZone);

  const response = await fetch(url.toString(), {
    signal: AbortSignal.timeout(config.requestTimeoutMs),
  });

  if (!response.ok) {
    throw new Error(`Timing API request failed with status ${response.status}`);
  }

  const payload = (await response.json()) as AladhanResponse;
  if (payload.code !== 200 || !payload.data) {
    throw new Error('Timing API returned an unexpected payload');
  }

  const result: TimingResult = {
    timings: buildTimingMap(payload.data.timings),
    hijriDate: buildHijriLabel(payload.data),
    gregorianDate: payload.data.date?.gregorian?.date ?? '',
  };

  timingCache.set(cacheKey, {
    expiresAt: now + CACHE_TTL_MS,
    value: result,
  });

  return result;
}
