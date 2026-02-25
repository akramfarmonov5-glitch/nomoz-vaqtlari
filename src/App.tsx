import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Calendar, ChevronDown, Moon, Sun, BellRing, BellOff, Navigation, TriangleAlert } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { CITIES, DEFAULT_CITY, findCityById, type City } from '../shared/cities.ts';
import { PRAYER_KEYS, PRAYER_NAMES, type PrayerKey } from '../shared/prayers.ts';

interface TelegramWebAppLike {
  initData?: string;
  colorScheme?: 'light' | 'dark';
  ready?: () => void;
  expand?: () => void;
  close?: () => void;
  requestWriteAccess?: () => unknown;
  onEvent?: (event: string, callback: (...args: unknown[]) => void) => void;
  offEvent?: (event: string, callback: (...args: unknown[]) => void) => void;
  MainButton?: {
    setText: (text: string) => void;
    show: () => void;
    hide: () => void;
  };
  BackButton?: {
    show: () => void;
    hide: () => void;
  };
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebAppLike;
    };
  }
}

interface TelegramSessionUser {
  telegramUserId: number;
  chatId: number | null;
  cityId: string;
  lat: number;
  lng: number;
  timezone: string;
  remindersEnabled: boolean;
  reminderOffsetMin: number;
  canReceiveReminders: boolean;
}

interface SessionResponse {
  token: string;
  user: TelegramSessionUser;
}

interface SettingsResponse {
  user: TelegramSessionUser;
  warning?: string;
}

interface TodayResponse {
  timings: Record<PrayerKey, string>;
  hijriDate: string;
}

type SelectedCity =
  | City
  | {
      id: 'custom';
      name: string;
      lat: number;
      lng: number;
    };

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

function apiUrl(pathname: string): string {
  return `${API_BASE_URL}${pathname}`;
}

function buildApiHeaders(): Record<string, string> | undefined {
  if (!API_BASE_URL.includes('ngrok')) {
    return undefined;
  }

  // ngrok free tunnel shows an interstitial page for browser requests unless this header is present.
  return {
    'ngrok-skip-browser-warning': 'true',
  };
}

function mergeApiHeaders(headers?: Record<string, string>): Record<string, string> | undefined {
  const ngrokHeaders = buildApiHeaders();
  if (!ngrokHeaders && !headers) {
    return undefined;
  }
  return {
    ...(ngrokHeaders || {}),
    ...(headers || {}),
  };
}

function getTelegramWebApp(): TelegramWebAppLike | undefined {
  return window.Telegram?.WebApp;
}

function isCity(value: unknown): value is SelectedCity {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.name === 'string' &&
    typeof candidate.lat === 'number' &&
    typeof candidate.lng === 'number'
  );
}

function readSavedCity(): SelectedCity {
  const rawValue = localStorage.getItem('selectedCity');
  if (!rawValue) {
    return DEFAULT_CITY;
  }
  try {
    const parsed = JSON.parse(rawValue);
    if (isCity(parsed)) {
      return parsed;
    }
  } catch {
    return DEFAULT_CITY;
  }
  return DEFAULT_CITY;
}

async function fetchDirectTimings(selectedCity: SelectedCity): Promise<TodayResponse> {
  const params = new URLSearchParams({
    lat: String(selectedCity.lat),
    lng: String(selectedCity.lng),
    timezone: 'Asia/Tashkent',
  });

  const response = await fetch(apiUrl(`/api/today?${params.toString()}`), {
    headers: mergeApiHeaders(),
  });
  if (!response.ok) {
    throw new Error(`timings fetch failed: ${response.status}`);
  }

  return (await response.json()) as TodayResponse;
}

function useTelegramTheme() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    const tg = getTelegramWebApp();
    if (!tg) {
      return;
    }

    tg.ready?.();
    tg.expand?.();
    setTheme(tg.colorScheme === 'dark' ? 'dark' : 'light');

    const handleThemeChange = () => {
      setTheme(tg.colorScheme === 'dark' ? 'dark' : 'light');
    };

    tg.onEvent?.('themeChanged', handleThemeChange);
    return () => {
      tg.offEvent?.('themeChanged', handleThemeChange);
    };
  }, []);

  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);
}

export default function App() {
  useTelegramTheme();

  const [selectedCity, setSelectedCity] = useState<SelectedCity>(readSavedCity);
  const [timings, setTimings] = useState<Record<PrayerKey, string> | null>(null);
  const [hijriDate, setHijriDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [statusMessage, setStatusMessage] = useState('');
  const [timingError, setTimingError] = useState('');
  const [nextPrayer, setNextPrayer] = useState<{
    key: PrayerKey;
    name: string;
    time: string;
    diff: string;
    progress: number;
  } | null>(null);

  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  const [isTelegramMode, setIsTelegramMode] = useState(false);
  const [canReceiveReminders, setCanReceiveReminders] = useState(true);
  const [notificationsEnabled, setNotificationsEnabled] = useState(() => {
    return localStorage.getItem('notifications') === 'true';
  });
  const notifiedRef = useRef('');
  const sessionInitRef = useRef(false);

  useEffect(() => {
    localStorage.setItem('selectedCity', JSON.stringify(selectedCity));
  }, [selectedCity]);

  const updateSettings = useCallback(
    async (payload: Record<string, unknown>): Promise<SettingsResponse> => {
      if (!sessionToken) {
        throw new Error('session token is missing');
      }

      const response = await fetch(apiUrl('/api/settings'), {
        method: 'PUT',
        headers: mergeApiHeaders({
          'content-type': 'application/json',
          authorization: `Bearer ${sessionToken}`,
        }),
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        throw new Error(`settings update failed with ${response.status}`);
      }
      return (await response.json()) as SettingsResponse;
    },
    [sessionToken],
  );

  useEffect(() => {
    if (sessionInitRef.current) {
      return;
    }
    sessionInitRef.current = true;

    const tg = getTelegramWebApp();
    const initData = tg?.initData?.trim();
    if (!initData) {
      setSessionReady(true);
      return;
    }

    setIsTelegramMode(true);

    const bootstrap = async () => {
      try {
        const response = await fetch(apiUrl('/api/session'), {
          method: 'POST',
          headers: mergeApiHeaders({
            'content-type': 'application/json',
          }),
          body: JSON.stringify({ initData }),
        });

        if (!response.ok) {
          throw new Error(`session init failed with ${response.status}`);
        }

        const data = (await response.json()) as SessionResponse;
        setSessionToken(data.token);
        setNotificationsEnabled(Boolean(data.user.remindersEnabled));
        setCanReceiveReminders(Boolean(data.user.canReceiveReminders));

        const knownCity = findCityById(data.user.cityId);
        if (knownCity) {
          setSelectedCity(knownCity);
        } else {
          setSelectedCity({
            id: 'custom',
            name: "Mening joylashuvim",
            lat: data.user.lat,
            lng: data.user.lng,
          });
        }
      } catch (error) {
        console.error(error);
        setStatusMessage(
          "Telegram sessiyasini serverda tekshirib bo'lmadi. Local rejimda ishlash davom etadi.",
        );
      } finally {
        setSessionReady(true);
      }
    };

    void bootstrap();
  }, []);

  const toggleNotifications = useCallback(async () => {
    if (isTelegramMode && sessionToken) {
      const nextValue = !notificationsEnabled;
      if (nextValue) {
        try {
          getTelegramWebApp()?.requestWriteAccess?.();
        } catch {
          // requestWriteAccess may be unsupported by some clients; ignore silently.
        }
      }

      try {
        const data = await updateSettings({
          remindersEnabled: nextValue,
        });
        setNotificationsEnabled(Boolean(data.user.remindersEnabled));
        setCanReceiveReminders(Boolean(data.user.canReceiveReminders));
        setStatusMessage(data.warning || '');
      } catch (error) {
        console.error(error);
        setStatusMessage("Serverga reminder sozlamasini saqlab bo'lmadi.");
      }
      return;
    }

    if (!notificationsEnabled) {
      if (!('Notification' in window)) {
        alert("Brauzeringiz bildirishnomalarni qo'llab-quvvatlamaydi.");
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission === 'granted') {
        setNotificationsEnabled(true);
        localStorage.setItem('notifications', 'true');
      } else {
        alert("Bildirishnomalarga ruxsat berilmadi.");
      }
    } else {
      setNotificationsEnabled(false);
      localStorage.setItem('notifications', 'false');
    }
  }, [isTelegramMode, notificationsEnabled, sessionToken, updateSettings]);

  useEffect(() => {
    if (!sessionReady || !sessionToken) {
      return;
    }

    const payload =
      selectedCity.id === 'custom'
        ? {
            cityId: 'custom',
            lat: selectedCity.lat,
            lng: selectedCity.lng,
            timezone: 'Asia/Tashkent',
          }
        : {
            cityId: selectedCity.id,
            timezone: 'Asia/Tashkent',
          };

    void updateSettings(payload)
      .then((data) => {
        if (data.warning) {
          setStatusMessage(data.warning);
        }
        setCanReceiveReminders(Boolean(data.user.canReceiveReminders));
      })
      .catch((error) => {
        console.error(error);
      });
  }, [selectedCity, sessionReady, sessionToken, updateSettings]);

  useEffect(() => {
    const tg = getTelegramWebApp();
    if (!tg) {
      return;
    }

    const handleMain = () => {
      void toggleNotifications();
    };
    const handleBack = () => {
      tg.close?.();
    };

    tg.MainButton?.setText(
      notificationsEnabled ? "Eslatmalarni o'chirish" : "Eslatmalarni yoqish",
    );
    tg.MainButton?.show();
    tg.BackButton?.show();
    tg.onEvent?.('mainButtonClicked', handleMain);
    tg.onEvent?.('backButtonClicked', handleBack);

    return () => {
      tg.offEvent?.('mainButtonClicked', handleMain);
      tg.offEvent?.('backButtonClicked', handleBack);
      tg.MainButton?.hide();
      tg.BackButton?.hide();
    };
  }, [notificationsEnabled, toggleNotifications]);

  useEffect(() => {
    let cancelled = false;

    const loadTimings = async () => {
      setLoading(true);
      setTimingError('');
      try {
        const data = await fetchDirectTimings(selectedCity);
        if (cancelled) {
          return;
        }
        setTimings(data.timings);
        setHijriDate(data.hijriDate || '');
      } catch (error) {
        console.error(error);
        if (!cancelled) {
          setTimings(null);
          setHijriDate('');
          setTimingError("Aniq vaqtlarni serverdan olib bo'lmadi. Iltimos, keyinroq qayta urinib ko'ring.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadTimings().finally(() => {
      if (!cancelled) {
        setLoading(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [selectedCity, sessionToken]);

  useEffect(() => {
    if (!timings) {
      return;
    }

    const updateCountdown = () => {
      const now = new Date();
      const timeString = now.toLocaleTimeString('en-US', {
        timeZone: 'Asia/Tashkent',
        hour12: false,
      });
      let [hourRaw, minuteRaw, secondRaw] = timeString.split(':');
      let hour = Number(hourRaw);
      let minute = Number(minuteRaw);
      let second = Number(secondRaw);
      if (hour === 24) {
        hour = 0;
      }

      const currentTime = hour * 60 + minute;
      const prayerTimes = PRAYER_KEYS.map((key) => {
        const [hours, minutes] = timings[key].split(':').map(Number);
        return { key, time: timings[key], minutes: hours * 60 + minutes };
      });

      let next = prayerTimes.find((item) => item.minutes > currentTime);
      let previous = prayerTimes
        .slice()
        .reverse()
        .find((item) => item.minutes <= currentTime);
      let isTomorrow = false;

      if (!next) {
        next = prayerTimes[0];
        isTomorrow = true;
      }
      if (!previous) {
        previous = prayerTimes[prayerTimes.length - 1];
      }

      let diffMinutes = next.minutes - currentTime;
      if (isTomorrow) {
        diffMinutes += 24 * 60;
      }

      let segmentTotal = next.minutes - previous.minutes;
      if (segmentTotal <= 0) {
        segmentTotal += 24 * 60;
      }

      const passed = segmentTotal - diffMinutes;
      const progress = Math.max(0, Math.min(100, (passed / segmentTotal) * 100));
      const diffSeconds = diffMinutes * 60 - second;
      const diffH = Math.floor(diffSeconds / 3600);
      const diffM = Math.floor((diffSeconds % 3600) / 60);
      const diffS = diffSeconds % 60;
      const currentHM = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

      if (!isTelegramMode && notificationsEnabled && Notification.permission === 'granted') {
        PRAYER_KEYS.forEach((key) => {
          if (timings[key] === currentHM && notifiedRef.current !== `${key}-${timings[key]}`) {
            new Notification('Namoz vaqti', {
              body: `${PRAYER_NAMES[key]} namozi vaqti kirdi.`,
              icon: '/vite.svg',
            });
            notifiedRef.current = `${key}-${timings[key]}`;
          }
        });
      }

      setNextPrayer({
        key: next.key,
        name: PRAYER_NAMES[next.key],
        time: next.time,
        diff: `${String(diffH).padStart(2, '0')}:${String(diffM).padStart(2, '0')}:${String(
          diffS,
        ).padStart(2, '0')}`,
        progress,
      });
    };

    updateCountdown();
    const interval = setInterval(updateCountdown, 1000);
    return () => clearInterval(interval);
  }, [isTelegramMode, notificationsEnabled, timings]);

  const detectLocation = () => {
    if (!('geolocation' in navigator)) {
      alert("Brauzeringiz joylashuvni aniqlashni qo'llab-quvvatlamaydi.");
      return;
    }

    setLoading(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setSelectedCity({
          id: 'custom',
          name: 'Mening joylashuvim',
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        });
      },
      () => {
        setLoading(false);
        alert("Joylashuvni aniqlab bo'lmadi. Iltimos, ruxsat bering.");
      },
    );
  };

  const getIcon = (key: PrayerKey) => {
    if (key === 'Fajr' || key === 'Isha' || key === 'Maghrib') {
      return <Moon className="w-5 h-5" />;
    }
    return <Sun className="w-5 h-5" />;
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100 font-sans transition-colors duration-200 pb-10">
      <div className="max-w-md mx-auto p-4 flex flex-col gap-6">
        <header className="flex items-center justify-between pt-4">
          <div>
            <h1 className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">Namoz Vaqtlari</h1>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-1 flex items-center gap-1">
              <Calendar className="w-4 h-4" />
              {new Date().toLocaleDateString('uz-UZ', {
                timeZone: 'Asia/Tashkent',
                weekday: 'long',
                year: 'numeric',
                month: 'long',
                day: 'numeric',
              })}
              {hijriDate && (
                <span className="ml-2 pl-2 border-l border-gray-300 dark:border-gray-600 font-medium">
                  {hijriDate}
                </span>
              )}
            </p>
          </div>
        </header>

        {(statusMessage || (isTelegramMode && !canReceiveReminders)) && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 text-amber-800 px-4 py-3 text-sm flex gap-2 items-start dark:bg-amber-900/20 dark:border-amber-700 dark:text-amber-200">
            <TriangleAlert className="w-4 h-4 mt-0.5 shrink-0" />
            <p>
              {statusMessage ||
                "Bot eslatmalari uchun avval bot chatida /start yuboring, so'ng eslatmani yoqing."}
            </p>
          </div>
        )}

        {timingError && (
          <div className="rounded-xl border border-red-200 bg-red-50 text-red-800 px-4 py-3 text-sm flex gap-2 items-start dark:bg-red-900/20 dark:border-red-700 dark:text-red-200">
            <TriangleAlert className="w-4 h-4 mt-0.5 shrink-0" />
            <p>{timingError}</p>
          </div>
        )}

        <div className="flex flex-col gap-3">
          <div className="relative">
            <select
              className="w-full appearance-none bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl py-3 px-4 pr-10 text-lg font-medium shadow-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 transition-colors"
              value={selectedCity.id}
              onChange={(event) => {
                if (event.target.value === 'custom') {
                  return;
                }
                setSelectedCity(findCityById(event.target.value) || DEFAULT_CITY);
              }}
            >
              {selectedCity.id === 'custom' && <option value="custom">Mening joylashuvim</option>}
              {CITIES.map((city) => (
                <option key={city.id} value={city.id}>
                  {city.name}
                </option>
              ))}
            </select>
            <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-gray-500">
              <ChevronDown className="w-5 h-5" />
            </div>
          </div>

          <div className="flex gap-3">
            <button
              onClick={detectLocation}
              className="flex-1 flex items-center justify-center gap-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl py-3 px-4 text-sm font-medium shadow-sm hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
            >
              <Navigation className="w-4 h-4 text-emerald-500" />
              Joylashuvni aniqlash
            </button>
            <button
              onClick={() => void toggleNotifications()}
              className={`flex-1 flex items-center justify-center gap-2 border rounded-xl py-3 px-4 text-sm font-medium shadow-sm transition-colors ${
                notificationsEnabled
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-900/30 dark:border-emerald-800 dark:text-emerald-400'
                  : 'bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700'
              }`}
            >
              {notificationsEnabled ? (
                <>
                  <BellRing className="w-4 h-4" />
                  Eslatmalar yoniq
                </>
              ) : (
                <>
                  <BellOff className="w-4 h-4 text-gray-400" />
                  Eslatmalar o'chiq
                </>
              )}
            </button>
          </div>
        </div>

        <AnimatePresence mode="wait">
          {nextPrayer && (
            <motion.div
              initial={{ opacity: 0, y: 20, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -20, scale: 0.95 }}
              transition={{ duration: 0.4, ease: 'easeOut' }}
              className="bg-gradient-to-br from-emerald-500 to-teal-600 rounded-2xl p-6 text-white shadow-lg relative overflow-hidden"
            >
              <div className="absolute top-0 right-0 opacity-10 transform translate-x-1/4 -translate-y-1/4">
                <Moon className="w-48 h-48" />
              </div>
              <div className="relative z-10">
                <p className="text-emerald-100 text-sm font-medium uppercase tracking-wider mb-1">
                  Keyingi namoz
                </p>
                <div className="flex items-end justify-between mb-5">
                  <div>
                    <h2 className="text-4xl font-bold mb-1">{nextPrayer.name}</h2>
                    <p className="text-2xl font-medium opacity-90">{nextPrayer.time}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-emerald-100 text-xs uppercase tracking-wider mb-1">Qolgan vaqt</p>
                    <p className="text-3xl font-mono font-bold tabular-nums">{nextPrayer.diff}</p>
                  </div>
                </div>
                <div className="h-1.5 w-full bg-emerald-900/30 rounded-full overflow-hidden">
                  <motion.div
                    className="h-full bg-white rounded-full"
                    initial={{ width: 0 }}
                    animate={{ width: `${nextPrayer.progress}%` }}
                    transition={{ duration: 0.5 }}
                  />
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 overflow-hidden transition-colors">
          {loading ? (
            <div className="p-8 flex justify-center">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-emerald-500"></div>
            </div>
          ) : timings ? (
            <div className="divide-y divide-gray-100 dark:divide-gray-700">
              {PRAYER_KEYS.map((key, index) => {
                const isNext = nextPrayer?.key === key;
                return (
                  <motion.div
                    key={key}
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: index * 0.1, duration: 0.3 }}
                    className={`flex items-center justify-between p-4 transition-colors ${
                      isNext ? 'bg-emerald-50 dark:bg-emerald-900/20' : ''
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`p-2 rounded-lg ${
                          isNext
                            ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-800 dark:text-emerald-300'
                            : 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400'
                        }`}
                      >
                        {getIcon(key)}
                      </div>
                      <span
                        className={`text-lg font-medium ${
                          isNext ? 'text-emerald-700 dark:text-emerald-400' : 'text-gray-700 dark:text-gray-300'
                        }`}
                      >
                        {PRAYER_NAMES[key]}
                      </span>
                    </div>
                    <span
                      className={`text-xl font-bold ${
                        isNext ? 'text-emerald-700 dark:text-emerald-400' : 'text-gray-900 dark:text-gray-100'
                      }`}
                    >
                      {timings[key]}
                    </span>
                  </motion.div>
                );
              })}
            </div>
          ) : (
            <div className="p-8 text-center text-gray-500">Ma'lumot topilmadi</div>
          )}
        </div>
      </div>
    </div>
  );
}
