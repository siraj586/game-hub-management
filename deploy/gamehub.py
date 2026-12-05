"""GameHub launcher for the delivered (offline) package.

Folder layout of an installed copy (default C:\\GameHub):

    python\\         portable Python with all libraries
    app\\backend\\   Django code
    app\\frontend\\  built React app
    app\\gamehub.py  this file
    data\\           .env, db.sqlite3, backups\\, logs\\   <- the shop's data, never replaced

Commands (run with python\\python.exe app\\gamehub.py <command>):

    setup    create data\\ and .env if missing, back up, migrate, add shortcuts
    serve    run the server (used by start.bat and Windows startup)
    stop     stop a running server
    status   print whether the server is running
    open     wait for the server, then open it in the browser
"""
import datetime
import os
import secrets
import shutil
import socket
import sqlite3
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "app"
BACKEND = APP / "backend"
FRONTEND = APP / "frontend"
DATA = ROOT / "data"
ENV_FILE = DATA / ".env"
DB_FILE = DATA / "db.sqlite3"
BACKUPS = DATA / "backups"
LOGS = DATA / "logs"
PID_FILE = DATA / "server.pid"
DEFAULT_PORT = 8000


def read_env():
    values = {}
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                values[key.strip()] = value.strip().strip("'\"")
    return values


def port():
    return int(os.environ.get("GAMEHUB_PORT") or read_env().get("GAMEHUB_PORT") or DEFAULT_PORT)


def prepare_django():
    sys.path.insert(0, str(BACKEND))
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "gamehub_project.settings")
    os.environ["GAMEHUB_ENV_FILE"] = str(ENV_FILE)
    os.environ["GAMEHUB_DB_PATH"] = str(DB_FILE)
    os.environ["GAMEHUB_FRONTEND_DIR"] = str(FRONTEND)
    import django

    django.setup()


def is_running():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.5)
        return sock.connect_ex(("127.0.0.1", port())) == 0


# --------------------------------------------------------------------------- setup

ENV_TEMPLATE = """# GameHub settings for this shop. Created by the installer.
# Keep this file private: SECRET_KEY protects every login.

DEBUG=False
SECRET_KEY={secret}

# Port the app listens on: http://localhost:{port}
GAMEHUB_PORT={port}

# Let tablets / other PCs on the shop network open the app.
GAMEHUB_ALLOW_LAN=True
GAMEHUB_ALLOWED_HOSTS=localhost,127.0.0.1

# Where database backups go. Better: a USB stick or second disk, e.g. E:\\GameHub-Backups
# (you can also change it from the app: Settings > Backups).
GAMEHUB_BACKUP_DIR={backups}

GAMEHUB_TIME_ZONE=Asia/Beirut
GAMEHUB_LOGIN_RATE=10/min
GAMEHUB_TOKEN_TTL_HOURS=168
"""


def create_env_if_missing():
    if ENV_FILE.exists():
        print("Settings file already exists, keeping it.")
        return
    ENV_FILE.write_text(
        ENV_TEMPLATE.format(
            secret=secrets.token_urlsafe(50),
            port=os.environ.get("GAMEHUB_PORT") or DEFAULT_PORT,
            backups=BACKUPS,
        ),
        encoding="utf-8",
    )
    print("Created settings file with a new secret key.")


def backup_before_update():
    if not DB_FILE.exists():
        return
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    target = Path(read_env().get("GAMEHUB_BACKUP_DIR") or BACKUPS)
    target.mkdir(parents=True, exist_ok=True)
    # Same name pattern the app uses, so this copy appears in Settings > Backups.
    dest = target / f"gamehub-{stamp}-manual.sqlite3"
    temp = dest.with_suffix(".tmp")
    src_conn = sqlite3.connect(str(DB_FILE))
    dst_conn = sqlite3.connect(str(temp))
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()
    temp.replace(dest)
    print(f"Backed up the database to {dest}")


def add_windows_shortcuts():
    if os.environ.get("GAMEHUB_SKIP_SYSTEM"):
        return
    pythonw = ROOT / "python" / "pythonw.exe"
    startup = Path(os.environ["APPDATA"]) / "Microsoft/Windows/Start Menu/Programs/Startup"
    startup.mkdir(parents=True, exist_ok=True)
    (startup / "GameHub Server.cmd").write_text(
        f'@start "" "{pythonw}" "{APP / "gamehub.py"}" serve\r\n', encoding="ascii"
    )
    print("Added GameHub to Windows startup.")

    script = (
        "$s=(New-Object -ComObject WScript.Shell).CreateShortcut("
        "[Environment]::GetFolderPath('Desktop')+'\\GameHub.lnk');"
        f"$s.TargetPath='{ROOT / 'start.bat'}';"
        f"$s.WorkingDirectory='{ROOT}';"
        "$s.WindowStyle=7;$s.Save()"
    )
    result = subprocess.run(
        ["powershell", "-NoProfile", "-Command", script], capture_output=True, text=True
    )
    print("Added GameHub shortcut to the desktop." if result.returncode == 0
          else "Could not create the desktop shortcut (start.bat still works).")

    rule = f"GameHub (port {port()})"
    subprocess.run(
        ["netsh", "advfirewall", "firewall", "delete", "rule", f"name={rule}"],
        capture_output=True,
    )
    result = subprocess.run(
        ["netsh", "advfirewall", "firewall", "add", "rule", f"name={rule}", "dir=in",
         "action=allow", "protocol=TCP", f"localport={port()}", "profile=private,domain"],
        capture_output=True,
    )
    if result.returncode == 0:
        print("Opened the firewall for other devices on the shop network.")
    else:
        print("NOTE: firewall not changed (run install.bat as administrator if tablets "
              "or other PCs must reach this computer).")


def cmd_setup():
    for folder in (DATA, BACKUPS, LOGS):
        folder.mkdir(parents=True, exist_ok=True)
    create_env_if_missing()
    backup_before_update()
    prepare_django()
    from django.core.management import call_command

    print("Updating the database structure...")
    call_command("migrate", interactive=False, verbosity=1)
    add_windows_shortcuts()
    print("Setup finished.")


# --------------------------------------------------------------------------- serve

def cmd_serve():
    if is_running():
        print(f"Already running on port {port()}.")
        return
    LOGS.mkdir(parents=True, exist_ok=True)
    log = open(LOGS / "server.log", "a", encoding="utf-8", buffering=1)
    if sys.stdout is None or os.path.basename(sys.executable).lower() == "pythonw.exe":
        sys.stdout = sys.stderr = log  # pythonw has no console
    import logging

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        handlers=[logging.StreamHandler(log)],
    )
    prepare_django()
    from django.core.wsgi import get_wsgi_application
    from waitress import serve

    PID_FILE.write_text(str(os.getpid()), encoding="ascii")
    logging.info("GameHub starting on port %s", port())
    try:
        serve(get_wsgi_application(), host="0.0.0.0", port=port(), threads=8)
    finally:
        PID_FILE.unlink(missing_ok=True)


def cmd_stop():
    if not PID_FILE.exists():
        print("Server is not running.")
        return
    pid = PID_FILE.read_text(encoding="ascii").strip()
    subprocess.run(["taskkill", "/PID", pid, "/F"], capture_output=True)
    PID_FILE.unlink(missing_ok=True)
    print("Server stopped.")


def cmd_status():
    print(f"running on http://localhost:{port()}" if is_running() else "stopped")


def cmd_open():
    """Wait for the server to answer, then open the app in the default browser."""
    import time
    import webbrowser

    for _ in range(60):
        if is_running():
            if not os.environ.get("GAMEHUB_NO_BROWSER"):
                webbrowser.open(f"http://localhost:{port()}")
            return
        time.sleep(0.5)
    print(f"The server did not start. See {LOGS / 'server.log'}")
    sys.exit(1)


COMMANDS = {
    "setup": cmd_setup,
    "serve": cmd_serve,
    "stop": cmd_stop,
    "status": cmd_status,
    "open": cmd_open,
}

if __name__ == "__main__":
    name = sys.argv[1] if len(sys.argv) > 1 else ""
    if name not in COMMANDS:
        print(__doc__)
        sys.exit(1)
    COMMANDS[name]()
