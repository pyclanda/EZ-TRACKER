"""Одноразовая настройка бота. Запускать у себя на компьютере:

    python bot/setup_bot.py

Что делает:
  1. проверяет токен бота;
  2. узнаёт твой chat id (после того как ты нажмёшь Start в боте);
  3. ставит в боте кнопку меню «Трекер», которая открывает мини-приложение;
  4. присылает приветственное сообщение;
  5. подсказывает, что вписать в настройки GitHub.

Токен никуда не сохраняется и не выводится на экран.
"""

import getpass
import json
import re
import sys
import time
import urllib.error
import urllib.request

API = "https://api.telegram.org/bot{token}/{method}"


class TgError(Exception):
    pass


# токен Telegram: id бота, двоеточие и ровно 35 символов секрета
TOKEN_RE = re.compile(r"\d{5,12}:[A-Za-z0-9_-]{35}")


def read_token() -> str | None:
    """Просит токен. Переживает двойную вставку и мусорные символы."""
    for _ in range(3):
        raw = getpass.getpass(
            "Вставь токен бота от @BotFather ОДИН раз (Ctrl+V или правая кнопка мыши) и нажми Enter.\n"
            "Символы при вводе не видны — так и задумано: "
        )
        # берём первый кусок, похожий на токен; повторная вставка и служебные символы отбрасываются
        m = TOKEN_RE.search(raw)
        if m:
            return m.group(0)
        print("Это не похоже на токен (он выглядит как 123456789:AAH...). Попробуй ещё раз.\n")
    return None


def call(token: str, method: str, payload: dict | None = None) -> dict:
    req = urllib.request.Request(
        API.format(token=token, method=method),
        data=json.dumps(payload or {}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            data = json.loads(e.read().decode("utf-8"))
        except Exception:
            raise TgError(f"HTTP {e.code}") from None
    except urllib.error.URLError as e:
        raise TgError(f"нет связи с Telegram: {e.reason}") from None
    except Exception as e:  # текст таких ошибок может содержать токен — не печатаем его
        raise TgError(f"не удалось отправить запрос ({type(e).__name__})") from None
    if not data.get("ok"):
        raise TgError(data.get("description", "неизвестная ошибка"))
    return data["result"]


def find_chat(token: str) -> dict | None:
    updates = call(token, "getUpdates", {"timeout": 0, "allowed_updates": ["message"]})
    for upd in reversed(updates):
        msg = upd.get("message") or {}
        chat = msg.get("chat") or {}
        if chat.get("type") == "private":
            return chat
    return None


def main() -> int:
    print("=== Настройка бота для трекера похудения ===\n")

    token = read_token()
    if not token:
        print("Не получилось прочитать токен. Запусти скрипт ещё раз.")
        return 1
    try:
        me = call(token, "getMe")
    except TgError as e:
        print(f"Не получилось проверить токен: {e}")
        return 1
    username = me.get("username", "")
    print(f"\n✓ Бот найден: @{username}\n")

    print(f"Теперь открой в Телеге https://t.me/{username} и нажми «Запустить» (Start).")
    chat = None
    for attempt in range(5):
        input("Когда нажмёшь — вернись сюда и нажми Enter... ")
        try:
            chat = find_chat(token)
        except TgError as e:
            print(f"Ошибка: {e}")
            return 1
        if chat:
            break
        print("Пока не вижу сообщения от тебя. Напиши боту /start или любое слово и попробуй ещё раз.")
        time.sleep(1)
    if not chat:
        print("Так и не нашёл чат. Проверь, что пишешь именно этому боту.")
        return 1
    chat_id = chat["id"]
    print(f"\n✓ Нашёл тебя: {chat.get('first_name', '')} (chat id {chat_id})\n")

    while True:
        app_url = input("Адрес мини-приложения, например https://ЛОГИН.github.io/РЕПОЗИТОРИЙ/ : ").strip()
        if app_url.startswith("https://"):
            break
        print("Адрес должен начинаться с https://")
    if not app_url.endswith("/") and not app_url.endswith(".html"):
        app_url += "/"

    try:
        call(token, "setChatMenuButton", {
            "menu_button": {"type": "web_app", "text": "Трекер", "web_app": {"url": app_url}},
        })
        call(token, "setMyShortDescription", {
            "short_description": "Трекер похудения: вес, вода, шаги и тренировки.",
        })
        call(token, "setMyDescription", {
            "description": "Личный трекер похудения. Записывай вес, воду и шаги, отмечай тренировки "
                           "и смотри график. Напоминания приходят сами.",
        })
        call(token, "sendMessage", {
            "chat_id": chat_id,
            "text": "Привет! 👋 Я твой трекер похудения.\n\n"
                    "Кнопка «Трекер» внизу слева открывает приложение: вес, вода, шаги, тренировки и график.\n"
                    "Каждый день буду напоминать взвеситься, попить воды и записать шаги, "
                    "а по пн/ср/пт — про тренировку.\n\nПогнали! 💪",
            "reply_markup": {"inline_keyboard": [[{"text": "📲 Открыть трекер", "web_app": {"url": app_url}}]]},
        })
    except TgError as e:
        print(f"Ошибка при настройке бота: {e}")
        return 1

    print("\n✓ Готово! В боте появилась кнопка «Трекер» и пришло приветствие.\n")
    print("Последний шаг — впиши в GitHub (репозиторий → Settings → Secrets and variables → Actions):")
    print("  вкладка Secrets   → New repository secret:")
    print("      BOT_TOKEN = тот же токен от @BotFather")
    print(f"      CHAT_ID   = {chat_id}")
    print("  вкладка Variables → New repository variable:")
    print(f"      APP_URL   = {app_url}")
    print("\nПотом во вкладке Actions → «Напоминания» → Run workflow можно проверить, что напоминание приходит.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print("\nОтменено.")
        sys.exit(1)
