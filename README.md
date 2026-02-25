# Nomoz Vaqtlari - Telegram Mini App + Bot

Bu loyiha 2 qismdan iborat:

1. `frontend` (React + Vite) - Telegram ichida ochiladigan Mini App.
2. `backend` (Express + SQLite) - Telegram bot, `initData` verifikatsiyasi, reminder worker.

## Nimalar qo'shildi

1. Telegram `initData` xavfsiz tekshiruvi (`/api/session`)
2. Session token asosida Mini App settings API (`/api/settings`)
3. Namoz vaqtlari API (`/api/today`)
4. Bot komandalar:
   1. `/start`
   2. `/today`
   3. `/settings`
5. Reminder worker:
   1. oldindan eslatma (default: 10 daqiqa)
   2. namoz vaqti kirganda eslatma
6. `setChatMenuButton` orqali Mini App button
7. Webhook yoki long polling rejimi

## 1) O'rnatish

```bash
npm install
```

## 2) Environment sozlash

`.env.example`dan nusxa oling:

```bash
cp .env.example .env
```

Majburiy minimum:

1. `TELEGRAM_BOT_TOKEN`
2. `MINI_APP_URL` (HTTPS bo'lishi kerak)
3. `SESSION_SECRET`

## 3) Ishga tushirish (local)

1-terminal:

```bash
npm run dev:server
```

2-terminal:

```bash
npm run dev
```

Frontend: `http://localhost:3001`  
Backend health: `http://127.0.0.1:8787/api/health`

## 4) Botni tayyorlash (BotFather)

1. `@BotFather`da bot token oling (`/newbot`).
2. Tokenni `.env`ga qo'ying (`TELEGRAM_BOT_TOKEN`).
3. Mini App URLni `.env`ga qo'ying (`MINI_APP_URL`).
4. Bot chatida `/start` yuboring.
5. Server ishga tushganda komandalar va chat menu button avtomatik sozlanadi.

## 5) Webhook (production)

Agar webhook ishlatmoqchi bo'lsangiz:

1. `TELEGRAM_WEBHOOK_URL=https://your-domain.com/bot/webhook`
2. `TELEGRAM_WEBHOOK_SECRET=<random-secret>`
3. `USE_LONG_POLLING_WITHOUT_WEBHOOK=false` (ixtiyoriy)

Agar webhook berilmasa, server avtomatik long pollingga o'tadi.

## 6) Mini App auth oqimi

1. Frontend `Telegram.WebApp.initData`ni `/api/session`ga yuboradi.
2. Backend HMAC orqali `hash`ni tekshiradi.
3. Session token qaytaradi.
4. Frontend keyingi API chaqiriqlarda `Bearer token` yuboradi.

## 7) Reminder qanday ishlaydi

1. Worker har `REMINDER_CHECK_INTERVAL_MS` da ishlaydi.
2. Reminder yoqilgan userlar bo'yicha bugungi timinglar olinadi.
3. 2 ta trigger tekshiriladi:
   1. oldindan (`reminder_offset_min`)
   2. vaqtida (`offset 0`)
4. Duplicate yuborish `notification_log` jadvali bilan bloklanadi.

## 8) Asosiy endpointlar

1. `GET /api/health`
2. `POST /api/session`
3. `GET /api/settings`
4. `PUT /api/settings`
5. `GET /api/today`
6. `POST /bot/webhook`

## 9) Muhim eslatmalar

1. Telegram Mini App URL HTTPS bo'lishi kerak.
2. Bot userga yozishi uchun user bot chatida kamida bir marta `/start` bosgan bo'lishi kerak.
3. Local testda Telegram ichida ochish uchun `ngrok` yoki shunga o'xshash HTTPS tunnel kerak bo'ladi.

## 10) Vercel frontend + Docker backend (kompyuteringizda)

Bu eng ko'p ishlatiladigan sxema:

1. Frontend Vercel'da.
2. Backend Docker konteyner sifatida lokal kompyuteringizda.
3. Backend uchun internetga ochiq HTTPS tunnel (`ngrok` yoki `cloudflared`).

### 10.1 Frontendni Vercel'ga deploy qiling

1. Repo'ni Vercel'ga ulang.
2. `Production` env qo'shing:
   1. `VITE_API_BASE_URL=https://<backend-tunnel-url>`
3. Deploy qiling va frontend URL ni oling:
   1. `https://your-app.vercel.app`

### 10.2 Backend `.env` ni to'g'rilang

`.env` ichida:

1. `TELEGRAM_BOT_TOKEN=<bot-token>`
2. `MINI_APP_URL=https://your-app.vercel.app`
3. `CORS_ORIGIN=https://your-app.vercel.app,https://*.vercel.app`
4. `SESSION_SECRET=<long-random-secret>`

`TELEGRAM_WEBHOOK_URL` bo'sh bo'lsa bot long polling bilan ishlaydi.

### 10.3 Backendni Docker'da ishga tushiring

```bash
npm run docker:build
npm run docker:up
```

Health check:

```bash
curl http://127.0.0.1:8787/api/health
```

### 10.4 Backend uchun tunnel oching

`ngrok` misoli:

```bash
ngrok http 8787
```

Chiqqan `https://...` URL ni:

1. Vercel `VITE_API_BASE_URL` ga qo'ying.
2. Xohlasangiz webhook uchun ham qo'llang:
   1. `TELEGRAM_WEBHOOK_URL=https://<tunnel-url>/bot/webhook`

`TELEGRAM_WEBHOOK_URL` ni o'zgartirsangiz konteynerni restart qiling:

```bash
npm run docker:down
npm run docker:up
```

### 10.5 Telegram tomoni

1. Bot chatida `/start` yuboring.
2. Menu button orqali Mini Appni oching.
3. Mini App ichida eslatmani yoqing.

## 11) Tezkor Docker buyruqlar

1. Build: `npm run docker:build`
2. Start: `npm run docker:up`
3. Stop: `npm run docker:down`
4. Loglar: `npm run docker:logs`
