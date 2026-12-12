"""Run with python3 scripts/rex-zurg/test_setup.py (standard library only)."""
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent


class SetupTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(tmp.name)
        source = (HERE / "setup.py").read_text().replace("@LAN@", "127.0.0.1").replace("@PORT@", "32500")
        self.helper = {"__name__": "helper"}
        exec(compile(source, "setup.py", "exec"), self.helper)
        Path("templates").mkdir()
        Path("templates/zurg-usenet.yml").write_text("password: @NNTP_PASSWORD@\n")

    def test_check_during_first_sync(self):
        # GET /rex/sources on rex 0.7.0 before the first registration on zen.
        empty = (HERE / "empty-sources.json").read_bytes()
        self.helper["request"] = lambda method, path: empty if path == "/rex/sources" else b""
        with self.assertRaisesRegex(SystemExit, "large library"):
            self.helper["check"]()

    def test_config_preserves_password_and_writable_inbox_on_rerun(self):
        with patch("getpass.getpass", side_effect=["", 'a:"@FEED@#']):
            self.helper["configure"]()
            token = Path("feed.env").read_bytes()
            self.helper["configure"]()
        self.assertEqual(Path("feed.env").read_bytes(), token)
        self.assertEqual(Path("zurg-usenet/config.yml").read_text(), 'password: "a:\\"@FEED@#"\n')
        self.assertTrue(Path("zurg-usenet/nzbs").is_dir())


if __name__ == "__main__":
    unittest.main()
