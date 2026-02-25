import { config } from './config.ts';

interface TelegramApiResponse<T> {
  ok: boolean;
  result: T;
  description?: string;
}

interface TelegramUser {
  id: number;
  username?: string;
  first_name?: string;
  last_name?: string;
}

interface TelegramMessage {
  message_id: number;
  text?: string;
  chat: { id: number; type: string };
  from?: TelegramUser;
}

interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  data?: string;
  message?: TelegramMessage;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

interface SendMessageOptions {
  reply_markup?: unknown;
  parse_mode?: 'HTML' | 'MarkdownV2' | 'Markdown';
  disable_web_page_preview?: boolean;
}

interface TelegramApiOptions {
  timeoutMs?: number;
}

function getApiUrl(method: string): string {
  if (!config.botToken) {
    throw new Error('TELEGRAM_BOT_TOKEN is not configured');
  }
  return `https://api.telegram.org/bot${config.botToken}/${method}`;
}

export async function telegramApi<T>(
  method: string,
  payload: unknown,
  options: TelegramApiOptions = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? config.requestTimeoutMs;
  const response = await fetch(getApiUrl(method), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });

  let json: TelegramApiResponse<T> | null = null;
  try {
    json = (await response.json()) as TelegramApiResponse<T>;
  } catch {
    json = null;
  }

  if (!response.ok) {
    const description = json?.description ? `: ${json.description}` : '';
    throw new Error(`Telegram API ${method} returned HTTP ${response.status}${description}`);
  }

  if (!json) {
    throw new Error(`Telegram API ${method} returned invalid JSON`);
  }

  if (!json.ok) {
    throw new Error(json.description || `Telegram API ${method} returned ok=false`);
  }
  return json.result;
}

export async function sendTelegramMessage(
  chatId: number,
  text: string,
  options: SendMessageOptions = {},
): Promise<void> {
  await telegramApi('sendMessage', {
    chat_id: chatId,
    text,
    ...options,
  });
}

export async function setBotCommands(): Promise<void> {
  await telegramApi('setMyCommands', {
    commands: [
      { command: 'start', description: 'Botni ishga tushirish' },
      { command: 'today', description: "Bugungi namoz vaqtlarini ko'rish" },
      { command: 'settings', description: 'Sozlamalarni boshqarish' },
    ],
  });
}

export async function setChatMenuButton(miniAppUrl: string): Promise<void> {
  await telegramApi('setChatMenuButton', {
    menu_button: {
      type: 'web_app',
      text: 'Namoz Vaqtlari',
      web_app: {
        url: miniAppUrl,
      },
    },
  });
}

export async function setWebhook(webhookUrl: string, secretToken?: string): Promise<void> {
  await telegramApi('setWebhook', {
    url: webhookUrl,
    secret_token: secretToken || undefined,
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: false,
  });
}

export async function deleteWebhook(dropPendingUpdates = false): Promise<void> {
  await telegramApi('deleteWebhook', {
    drop_pending_updates: dropPendingUpdates,
  });
}

export async function getUpdates(offset: number): Promise<TelegramUpdate[]> {
  const longPollingTimeoutSec = 25;
  const httpTimeoutMs = Math.max(config.requestTimeoutMs, (longPollingTimeoutSec + 10) * 1000);

  return telegramApi<TelegramUpdate[]>(
    'getUpdates',
    {
      offset,
      timeout: longPollingTimeoutSec,
      allowed_updates: ['message', 'callback_query'],
    },
    { timeoutMs: httpTimeoutMs },
  );
}

export async function answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
  await telegramApi('answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    text: text || undefined,
    show_alert: false,
  });
}
