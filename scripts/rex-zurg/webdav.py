"""Create the Real-Debrid WebDAV config on the Docker host."""
from getpass import getpass
import json
import os
from pathlib import Path
import re
import sys


def require(prompt):
    while True:
        value = getpass(prompt + " (hidden): ")
        if value.strip():
            return value


def configure():
    os.chdir(Path(__file__).resolve().parent)
    os.umask(0o077)
    directory = Path("zurg-rd")
    directory.mkdir(exist_ok=True)
    target = directory / "config.yml"
    if target.exists():
        sys.exit("Keeping the existing zurg-rd/config.yml. Edit it directly.")
    if not sys.stdin.isatty():
        sys.exit("Run setup from an interactive terminal to protect your credentials.")
    template = Path("templates/zurg-rd.yml").read_text(encoding="utf-8")
    fields = {"API_TOKEN": require("Real-Debrid API token from https://real-debrid.com/apitoken")}
    if "@WEBDAV_PASSWORD@" in template:
        print("Create a separate login for the zurg dashboard and WebDAV on your trusted LAN.")
        username = input("New WebDAV username: ").strip()
        while not username or ":" in username:
            username = input("Enter a nonempty WebDAV username without a colon: ").strip()
        fields["WEBDAV_USERNAME"] = username
        fields["WEBDAV_PASSWORD"] = require("New WebDAV password")
    config = re.sub(r"@([A-Z_]+)@", lambda m: json.dumps(fields[m[1]], ensure_ascii=False), template)
    with target.open("x", encoding="utf-8") as out:
        out.write(config)


if __name__ == "__main__":
    configure()
    print("Ready. Run docker compose up -d")
