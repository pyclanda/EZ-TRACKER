"""Отправляет одно напоминание в Telegram.

Запускается GitHub Actions по расписанию (см. .github/workflows/reminders.yml).
Какое напоминание слать, определяется по строке расписания (SCHEDULE)
или по выбору при ручном запуске (KIND).

Нужны переменные окружения:
  BOT_TOKEN — токен бота от @BotFather (секрет репозитория)
  CHAT_ID   — твой chat id (секрет репозитория)
  APP_URL   — адрес мини-приложения, например https://login.github.io/repo/ (переменная репозитория)
"""

import json
import os
import random
import sys
import urllib.error
import urllib.request

# Строки должны совпадать с cron в .github/workflows/reminders.yml
SCHEDULE_TO_KIND = {
    "33 5 * * *": "weight",       # 08:33 МСК
    "7 9 * * *": "water",         # 12:07 МСК
    "7 13 * * *": "water",        # 16:07 МСК
    "7 16 * * 1,3,5": "workout",  # 19:07 МСК, пн/ср/пт
    "37 18 * * *": "steps",       # 21:37 МСК
}

MESSAGES = {
    "weight": [
        "Доброе утро! ⚖️ Пока не позавтракал — встань на весы и запиши вес.",
        "Утро, весы, трекер. 30 секунд — и ты в курсе, как идут дела ⚖️",
        "Подъём! Сначала туалет, потом весы, потом завтрак. Запиши вес 📉",
        "Взвешивание дня ⚖️ Помни: важен не один день, а среднее за неделю.",
    ],
    "water": [
        "💧 Время воды. Выпей стакан прямо сейчас и отметь в трекере.",
        "Как там вода? 💧 До нормы 2,5 л ещё далеко — стакан сейчас самое то.",
        "💧 Напоминаю: вода вместо сока. Стакан — и плюсик в трекере.",
        "Хочется перекусить? Сначала стакан воды 💧 Часто это просто жажда.",
    ],
    "workout": [
        "💪 Сегодня день тренировки! 5 упражнений, 3 круга, около 20 минут.",
        "Пн/Ср/Пт — значит, сегодня тренируемся 💪 Открывай трекер и погнали.",
        "💪 20 минут — и тренировка засчитана. Отмечай подходы в трекере.",
    ],
    "steps": [
        "🌙 Итоги дня: сколько шагов прошёл? Запиши в трекер, и воду проверь.",
        "👟 Вечерняя проверка: шаги, вода, тренировка. Всё отмечено?",
        "🌙 Не хватает шагов до 10 тысяч? Короткая прогулка ещё успеется. И запиши итог в трекер.",
    ],
}


def main() -> int:
    token = os.environ.get("BOT_TOKEN", "").strip()
    chat_id = os.environ.get("CHAT_ID", "").strip()
    app_url = os.environ.get("APP_URL", "").strip()

    if not token or not chat_id:
        print("Не заданы секреты BOT_TOKEN и/или CHAT_ID в настройках репозитория.")
        return 1

    kind = os.environ.get("KIND", "").strip() or SCHEDULE_TO_KIND.get(os.environ.get("SCHEDULE", "").strip())
    if kind not in MESSAGES:
        print(f"Не понял, какое напоминание слать (SCHEDULE={os.environ.get('SCHEDULE')!r}).")
        return 1

    payload = {"chat_id": chat_id, "text": random.choice(MESSAGES[kind])}
    if app_url:
        payload["reply_markup"] = {
            "inline_keyboard": [[{"text": "📲 Открыть трекер", "web_app": {"url": app_url}}]]
        }

    req = urllib.request.Request(
        f"https://api.telegram.org/bot{token}/sendMessage",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            print(f"Отправлено напоминание «{kind}», ответ {resp.status}")
            return 0
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")
        print(f"Telegram ответил ошибкой {e.code}: {body}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
