"""Добавить человека в напоминания. Запускать у себя на компьютере:

    python bot/add_user.py

Что делает:
  1. просит токен бота (он никуда не сохраняется);
  2. показывает людей, которые нажали «Запустить» в боте;
  3. добавляет выбранных в список bot/chat_ids.txt;
  4. записывает весь список в секрет CHAT_ID на GitHub (через GitHub CLI);
  5. присылает новичкам приветствие.

Убрать человека: удали его строку из bot/chat_ids.txt и запусти
    python bot/add_user.py --sync
"""

import re
import shutil
import subprocess
import sys
from pathlib import Path

from setup_bot import TgError, call, read_token

HERE = Path(__file__).resolve().parent
IDS_FILE = HERE / "chat_ids.txt"
GH = shutil.which("gh") or r"C:\Program Files\GitHub CLI\gh.exe"


def load_ids() -> dict[str, str]:
    """chat id -> подпись (имя)."""
    ids: dict[str, str] = {}
    if IDS_FILE.exists():
        for line in IDS_FILE.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            cid, _, label = line.partition(" ")
            if re.fullmatch(r"-?\d+", cid):
                ids[cid] = label.strip()
    return ids


def save_ids(ids: dict[str, str]) -> None:
    lines = ["# Кому приходят напоминания: chat id и имя. Файл не попадает на GitHub."]
    lines += [f"{cid} {label}".rstrip() for cid, label in ids.items()]
    IDS_FILE.write_text("\n".join(lines) + "\n", encoding="utf-8")


def repo_info() -> tuple[str, str]:
    """('owner/repo', 'https://owner.github.io/repo/') из адреса origin."""
    url = subprocess.run(["git", "remote", "get-url", "origin"], cwd=HERE, capture_output=True, text=True).stdout.strip()
    m = re.search(r"github\.com[:/]([^/]+)/([^/.]+)", url)
    if not m:
        raise SystemExit("Не нашёл репозиторий GitHub (git remote origin).")
    owner, repo = m.group(1), m.group(2)
    return f"{owner}/{repo}", f"https://{owner.lower()}.github.io/{repo}/"


def push_secret(repo: str, ids: dict[str, str]) -> bool:
    value = ",".join(ids)
    if not Path(GH).exists() and not shutil.which("gh"):
        print("\nGitHub CLI не найден. Впиши секрет CHAT_ID вручную:")
        print(f"  {value}")
        return False
    r = subprocess.run([GH, "secret", "set", "CHAT_ID", "--repo", repo, "--body", value], capture_output=True, text=True)
    if r.returncode != 0:
        print(f"\nНе удалось обновить секрет CHAT_ID: {r.stderr.strip()}")
        print(f"Впиши его вручную: {value}")
        return False
    return True


def main() -> int:
    repo, app_url = repo_info()
    ids = load_ids()

    if "--sync" in sys.argv:
        if not ids:
            print("Список пуст — нечего отправлять.")
            return 1
        ok = push_secret(repo, ids)
        print(f"✓ Секрет CHAT_ID обновлён: {len(ids)} получ." if ok else "")
        return 0 if ok else 1

    print("=== Добавить человека в напоминания ===\n")
    print(f"Сейчас в списке: {', '.join(l or c for c, l in ids.items()) or 'никого'}\n")

    token = read_token()
    if not token:
        return 1
    try:
        me = call(token, "getMe")
    except TgError as e:
        print(f"Не получилось проверить токен: {e}")
        return 1
    bot = me.get("username", "")
    print(f"\n✓ Бот: @{bot}")
    print(f"Попроси человека открыть https://t.me/{bot} и нажать «Запустить» (Start).\n")

    found: dict[str, str] = {}
    last_update = None
    for _ in range(10):
        input("Когда нажмёт — нажми здесь Enter... ")
        try:
            updates = call(token, "getUpdates", {"timeout": 0, "allowed_updates": ["message"]})
        except TgError as e:
            print(f"Ошибка: {e}")
            return 1
        for upd in updates:
            last_update = upd["update_id"]
            chat = (upd.get("message") or {}).get("chat") or {}
            if chat.get("type") == "private" and str(chat["id"]) not in ids:
                name = " ".join(x for x in (chat.get("first_name"), chat.get("last_name")) if x)
                if chat.get("username"):
                    name += f" (@{chat['username']})"
                found[str(chat["id"])] = name or "без имени"
        if found:
            break
        print("Новых людей пока не вижу. Пусть нажмёт «Запустить» или напишет боту любое слово.\n")
    if not found:
        print("Так никого и не нашёл.")
        return 1

    items = list(found.items())
    print("\nНашёл:")
    for i, (cid, name) in enumerate(items, 1):
        print(f"  {i}. {name}")
    answer = input("\nКого добавить? Номера через пробел, Enter — всех: ").strip()
    if answer:
        chosen = [items[int(x) - 1] for x in re.findall(r"\d+", answer) if 0 < int(x) <= len(items)]
    else:
        chosen = items
    if not chosen:
        print("Никого не выбрано.")
        return 1

    for cid, name in chosen:
        ids[cid] = name
    save_ids(ids)
    if not push_secret(repo, ids):
        return 1

    for cid, name in chosen:
        try:
            call(token, "sendMessage", {
                "chat_id": cid,
                "text": "Привет! 👋 Я трекер похудения.\n\n"
                        "Нажми «Открыть трекер» — сначала я задам пару вопросов, чтобы посчитать твою норму.\n"
                        "Каждый день буду напоминать взвеситься, попить воды и записать шаги, "
                        "а по пн/ср/пт — про тренировку. Погнали! 💪",
                "reply_markup": {"inline_keyboard": [[{"text": "📲 Открыть трекер", "web_app": {"url": app_url}}]]},
            })
        except TgError as e:
            print(f"Не смог отправить приветствие ({name}): {e}")

    # отмечаем прочитанные обновления, чтобы в следующий раз не показывать их снова
    if last_update is not None:
        try:
            call(token, "getUpdates", {"offset": last_update + 1, "timeout": 0})
        except TgError:
            pass

    print(f"\n✓ Готово! Добавлено: {', '.join(n for _, n in chosen)}. Всего получателей: {len(ids)}.")
    print("Напоминания начнут приходить по расписанию.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print("\nОтменено.")
        sys.exit(1)
