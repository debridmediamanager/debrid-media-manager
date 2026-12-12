"""Run in the unpacked project on the Docker host. Requires Python 3.8+."""
import getpass
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import socket
import sys
from urllib.parse import urlencode

LAN = "@LAN@"
PORT = int("@PORT@")
FEED = Path("feed.env")


def ask(label):
    while True:
        value = getpass.getpass(label + " (hidden): ")
        if value.strip():
            return value


def configure():
    templates = sorted(Path("templates").glob("*.yml"))
    if not templates:
        sys.exit("Extract the entire ZIP including templates/ before running setup.")
    pending = [p for p in templates if not (Path(p.stem) / "config.yml").exists()]
    if len(pending) != len(templates) and not FEED.exists():
        sys.exit("Restore the original feed.env for your existing configs.")
    with socket.socket() as sock:
        try:
            sock.bind((LAN, 0))
        except OSError:
            sys.exit(f"{LAN} is not a local address. Check the LAN IP and run on the Docker host.")
    # Keep one feed secret for this catalog, including after an interrupted setup.
    if not FEED.exists():
        with FEED.open("x") as out:
            out.write("REX_FEED_TOKEN=" + secrets.token_hex(32) + "\n")
    token = feed_token()
    addon = Path("templates/zurg.json")
    if addon.exists():
        config = Path("rex-addons/addons/zurg/config.json")
        if not config.exists():
            config.parent.mkdir(parents=True, exist_ok=True)
            with config.open("x", encoding="utf-8") as out:
                out.write(addon.read_text(encoding="utf-8"))
    if not pending:
        print("Configs already exist. Edit each zurg-*/config.yml directly.")
        return
    if addon.exists():
        dmm = ""
    elif any("@WANTED_DMM@" in p.read_text(encoding="utf-8") for p in pending):
        dmm = ask("DMM API key for automatic Wanted imports")
    else:
        dmm = getpass.getpass("DMM API key for title matching (optional, Enter to skip): ")
    for template in pending:
        directory = Path(template.stem)
        directory.mkdir(exist_ok=True)
        # Create the watch folder as the operator before Docker creates it as root.
        if template.stem in ("zurg-usenet", "zurg-tbnzb"):
            (directory / "nzbs").mkdir(exist_ok=True)
        print(f"\n{directory}")
        values = {"FEED": token, "DMM": dmm, "WANTED_DMM": dmm}

        def field(match):
            key = match.group(1)
            if key not in values:
                values[key] = ask(key.replace("_", " "))
            # JSON double-quoted strings are valid YAML, including punctuation
            # in passwords. Replace only template fields, never user input.
            return json.dumps(values[key], ensure_ascii=False)

        config = re.sub(r"@([A-Z_]+)@", field, template.read_text(encoding="utf-8"))
        with (directory / "config.yml").open("x", encoding="utf-8") as out:
            out.write(config)
    Path("rex").mkdir(exist_ok=True)
    print("Ready. Run docker compose up -d")


def feed_token():
    if FEED.exists():
        match = re.fullmatch(r"REX_FEED_TOKEN=([0-9a-f]{64})", FEED.read_text().strip())
        if match:
            return match.group(1)
    sys.exit("Missing or invalid feed.env. Run python3 setup.py or restore your backup.")


def request(method, path):
    conn = http.client.HTTPConnection("127.0.0.1", PORT, timeout=30)
    try:
        conn.request(method, path, headers={"Authorization": "Bearer " + feed_token()})
        response = conn.getresponse()
        if response.status != 200:
            sys.exit(f"rex returned HTTP {response.status}. Check docker compose logs rex.")
        return response.read()
    except (OSError, http.client.HTTPException):
        sys.exit("Could not reach rex. Check docker compose ps and try check again.")
    finally:
        conn.close()


def check():
    claimed = b'claimed="1"' in request("GET", "/identity")
    print("Plex account:", "claimed" if claimed else "unclaimed")
    sources = json.loads(request("GET", "/rex/sources")).get("sources", [])
    registered = {s["name"] for s in sources}
    missing = []
    names = [p.stem[len("zurg-"):] for p in sorted(Path("templates").glob("*.yml"))]
    if Path("templates/zurg.json").exists():
        names = ["addon-zurg"]
    for name in names:
        print(name, "registered" if name in registered else "waiting for zurg")
        if name not in registered:
            missing.append(name)
    if missing:
        sys.exit("A large library can take time. Check docker compose logs and run check again.")


if __name__ == "__main__":
    os.chdir(Path(__file__).resolve().parent)
    os.umask(0o077)
    if not sys.stdin.isatty() and sys.argv[1:] != ["check"]:
        sys.exit("Run setup from an interactive terminal to protect your credentials.")
    if not sys.argv[1:]:
        configure()
    elif sys.argv[1:] == ["claim"]:
        code = ask("Fresh code from https://www.plex.tv/claim").strip()
        if not re.fullmatch(r"claim-[\w-]+", code):
            sys.exit("Expected a code beginning with claim-")
        request("POST", "/myplex/claim?" + urlencode({"token": code}))
        print("Claim submitted. Run python3 setup.py check to verify.")
    elif sys.argv[1:] == ["check"]:
        check()
    else:
        sys.exit("Usage: python3 setup.py [claim|check]")
