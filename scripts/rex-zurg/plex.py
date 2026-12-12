"""Create a fresh public zurg + Plex Media Server project on Linux."""
from getpass import getpass
import os
from pathlib import Path
import re
import subprocess
import sys

import webdav


def compose(*args):
    subprocess.run(["docker", "compose", *args], check=True)


def start_plex(code):
    if not re.fullmatch(r"claim-[\w-]+", code):
        sys.exit("Get a fresh claim code beginning with claim- from https://www.plex.tv/claim")
    claim = Path("claim/code")
    with claim.open("x", encoding="utf-8") as out:
        out.write(code)
    try:
        # The official image exchanges the claim only on first container start.
        compose("up", "-d", "--wait", "--wait-timeout", "240", "--no-deps", "--force-recreate", "plex")
    finally:
        claim.unlink()


def prepare():
    # The parent must be traversable by the Plex UID inside its container.
    media = Path("media")
    if not media.exists():
        media.mkdir()
        media.chmod(0o755)
    Path("claim").mkdir(exist_ok=True)
    # Disable emptying the trash before the first scan. Never edit an existing server.
    if not Path("plex").exists():
        prefs = Path("plex/Library/Application Support/Plex Media Server/Preferences.xml")
        prefs.parent.mkdir(parents=True)
        with prefs.open("x", encoding="utf-8") as out:
            out.write('<Preferences autoEmptyTrash="0"/>\n')


def main():
    os.chdir(Path(__file__).resolve().parent)
    os.umask(0o077)
    if not sys.stdin.isatty():
        sys.exit("Run setup from an interactive terminal.")
    if sys.argv[1:] not in ([], ["claim"]):
        sys.exit("Usage: python3 setup.py [claim]")
    if not Path("/dev/fuse").exists():
        sys.exit("This project requires /dev/fuse on Linux.")
    if not Path("zurg-rd/config.yml").exists():
        webdav.configure()
    elif not sys.argv[1:]:
        sys.exit("Keeping the existing configuration. Use docker compose up -d or python3 setup.py claim.")
    prepare()
    compose("up", "-d", "--wait", "--wait-timeout", "240", "zurg-rd")
    code = getpass("Fresh Plex claim code from https://www.plex.tv/claim (hidden): ").strip()
    start_plex(code)
    print("Open Plex Web and verify the server is claimed. See README.txt for library paths.")


if __name__ == "__main__":
    main()
