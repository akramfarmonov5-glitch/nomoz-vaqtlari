import { CITIES } from '../shared/cities.ts';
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
const PRAYTIME_BASE_URL = 'https://praytime.uz/';
const PRAYTIME_LANGUAGE = 'uz';
const MAX_REGION_MATCH_DISTANCE_KM = 80;

const formatters = new Map<string, Intl.DateTimeFormat>();
const PRAYTIME_LABEL_PATTERNS: Record<PrayerKey, string> = {
  Fajr: '(?:Saharlik\\s*\\(Tong\\)|Saharlik|Tong|Bomdod)',
  Sunrise: 'Quyosh',
  Dhuhr: 'Peshin',
  Asr: 'Asr',
  Maghrib: '(?:Iftorlik\\s*\\(Shom\\)|Iftorlik|Shom)',
  Isha: 'Xufton',
};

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

function buildCacheKey(sourceKey: string, timeZone: string, date: string): string {
  return `${sourceKey}:${timeZone}:${date}`;
}

function degreesToRadians(value: number): number {
  return (value * Math.PI) / 180;
}

function haversineDistanceKm(latA: number, lngA: number, latB: number, lngB: number): number {
  const earthRadiusKm = 6371;
  const dLat = degreesToRadians(latB - latA);
  const dLng = degreesToRadians(lngB - lngA);
  const radLatA = degreesToRadians(latA);
  const radLatB = degreesToRadians(latB);

  const value =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radLatA) * Math.cos(radLatB) * Math.sin(dLng / 2) ** 2;

  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

function resolvePraytimeRegionId(lat: number, lng: number): number | null {
  let bestRegionId: number | null = null;
  let bestDistanceKm = Number.POSITIVE_INFINITY;

  for (const city of CITIES) {
    if (!city.praytimeRegionId) {
      continue;
    }
    const distance = haversineDistanceKm(lat, lng, city.lat, city.lng);
    if (distance < bestDistanceKm) {
      bestDistanceKm = distance;
      bestRegionId = city.praytimeRegionId;
    }
  }

  if (bestDistanceKm > MAX_REGION_MATCH_DISTANCE_KM) {
    return null;
  }
  return bestRegionId;
}

function extractPraytimeValue(html: string, labelPattern: string): string | null {
  const standardPattern = new RegExp(
    `<b[^>]*>\\s*${labelPattern}\\s*<\\/b>\\s*<div class=\"time\">\\s*([0-9]{1,2}:[0-9]{2})\\s*<\\/div>`,
    'i',
  );
  const standardMatch = html.match(standardPattern);
  if (standardMatch?.[1]) {
    return normalizeTiming(standardMatch[1]);
  }

  const activePattern = new RegExp(
    `<div class=\"countdown-time\">\\s*([0-9]{1,2}:[0-9]{2})\\s*<\\/div>\\s*<div class=\"time\">\\s*${labelPattern}\\s*<\\/div>`,
    'i',
  );
  const activeMatch = html.match(activePattern);
  if (activeMatch?.[1]) {
    return normalizeTiming(activeMatch[1]);
  }

  return null;
}

function parsePraytimeTimings(html: string): Record<PrayerKey, string> {
  const timings = {} as Record<PrayerKey, string>;

  for (const prayerKey of PRAYER_KEYS) {
    const labelPattern = PRAYTIME_LABEL_PATTERNS[prayerKey];
    const value = extractPraytimeValue(html, labelPattern);
    if (!value) {
      throw new Error(`praytime parser could not find ${prayerKey}`);
    }
    timings[prayerKey] = value;
  }

  return timings;
}

function parsePraytimeHijriDate(html: string): string {
  const match = html.match(/<div class="date">[\s\S]*?<b>\s*([^<]+)\s*<\/b>/i);
  return match?.[1]?.trim() || '';
}

async function fetchTimingsFromPraytime(regionId: number, timeZone: string): Promise<TimingResult> {
  const date = getNowInTimeZone(timeZone).date;
  const cacheKey = buildCacheKey(`praytime:${regionId}`, timeZone, date);
  const now = Date.now();
  const cached = timingCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const url = new URL(PRAYTIME_BASE_URL);
  url.searchParams.set('region_id', String(regionId));
  url.searchParams.set('lng', PRAYTIME_LANGUAGE);

  const response = await fetch(url.toString(), {
    signal: AbortSignal.timeout(config.requestTimeoutMs),
    headers: {
      accept: 'text/html,application/xhtml+xml',
      'user-agent': 'Mozilla/5.0',
    },
  });

  if (!response.ok) {
    throw new Error(`Praytime request failed with status ${response.status}`);
  }

  const html = await response.text();
  const result: TimingResult = {
    timings: parsePraytimeTimings(html),
    hijriDate: parsePraytimeHijriDate(html),
    gregorianDate: date,
  };

  timingCache.set(cacheKey, {
    expiresAt: now + CACHE_TTL_MS,
    value: result,
  });

  return result;
}

async function fetchTimingsFromAladhan(
  lat: number,
  lng: number,
  timeZone: string,
): Promise<TimingResult> {
  const date = getNowInTimeZone(timeZone).date;
  const cacheKey = buildCacheKey(`aladhan:${lat.toFixed(5)}:${lng.toFixed(5)}`, timeZone, date);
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
  const praytimeRegionId = resolvePraytimeRegionId(lat, lng);
  if (praytimeRegionId !== null) {
    try {
      return await fetchTimingsFromPraytime(praytimeRegionId, timeZone);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[timings] praytime failed, fallback to aladhan: ${message}`);
    }
  }

  return fetchTimingsFromAladhan(lat, lng, timeZone);
}
