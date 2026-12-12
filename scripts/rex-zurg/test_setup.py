"""Run with python3 scripts/rex-zurg/test_setup.py (standard library only)."""
import os
from pathlib import Path
import runpy
import shutil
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

    def test_plex_preserves_preferences_and_removes_claim_code_on_failure(self):
        helper = runpy.run_path(str(HERE / "plex.py"))
        self.addCleanup(os.umask, os.umask(0o077))
        helper["prepare"]()
        prefs = Path("plex/Library/Application Support/Plex Media Server/Preferences.xml")
        self.assertIn('autoEmptyTrash="0"', prefs.read_text())
        self.assertEqual(Path("media").stat().st_mode & 0o777, 0o755)
        prefs.write_text("<Preferences/>")
        helper["prepare"]()
        self.assertEqual(prefs.read_text(), "<Preferences/>")
        code = Path("claim/code")
        with self.assertRaisesRegex(SystemExit, "fresh claim code"):
            helper["start_plex"]("wrong")
        self.assertFalse(code.exists())

        def fail_start(cmd, check):
            self.assertTrue(check)
            self.assertIn("--wait", cmd)
            self.assertEqual(cmd[-1], "plex")
            self.assertNotIn("claim-example", cmd)
            self.assertEqual(code.read_text(), "claim-example")
            self.assertEqual(code.stat().st_mode & 0o777, 0o600)
            raise RuntimeError("interrupted")

        with patch("subprocess.run", side_effect=fail_start):
            with self.assertRaisesRegex(RuntimeError, "interrupted"):
                helper["start_plex"]("claim-example")
        self.assertFalse(code.exists())
        with patch("subprocess.run"):
            helper["start_plex"]("claim-example")
        self.assertFalse(code.exists())

    def test_public_rex_stack_sets_up_and_checks_the_addon(self):
        Path("templates/zurg-usenet.yml").unlink()
        Path("templates/zurg-rd.yml").write_text("token: @API_TOKEN@")
        template = Path("templates/zurg.json")
        template.write_text('{"server":"http://zurg-rd:9999"}')
        with patch("getpass.getpass", side_effect=["example"]) as prompts:
            self.helper["configure"]()
            self.assertIn("API TOKEN", prompts.call_args[0][0])
            self.assertEqual(Path("zurg-rd/config.yml").read_text(), 'token: "example"')
            config = Path("rex-addons/addons/zurg/config.json")
            self.assertEqual(config.read_text(), template.read_text())
            config.write_text("{}")
            self.helper["configure"]()
            self.assertEqual(config.read_text(), "{}")
        self.helper["request"] = lambda method, path: b'{"sources":[{"name":"rd"}]}'
        with self.assertRaisesRegex(SystemExit, "large library"):
            self.helper["check"]()
        self.helper["request"] = lambda method, path: b'{"sources":[{"name":"addon-zurg"}]}'
        self.helper["check"]()

    def test_wanted_requires_a_nonempty_dmm_key(self):
        Path("templates/zurg-usenet.yml").write_text("dmm_api_key: @WANTED_DMM@\n")
        with patch("getpass.getpass", side_effect=[" ", "example-key"]):
            self.helper["configure"]()
        self.assertEqual(Path("zurg-usenet/config.yml").read_text(), 'dmm_api_key: "example-key"\n')

    def test_lan_webdav_has_separate_login_and_preserves_existing_config(self):
        shutil.copy(HERE / "webdav.py", "setup.py")
        Path("templates/zurg-rd.yml").write_text(
            "token: @API_TOKEN@\nusername: @WEBDAV_USERNAME@\npassword: @WEBDAV_PASSWORD@\n"
        )
        self.addCleanup(os.umask, os.umask(0o077))
        with patch("sys.stdin.isatty", return_value=True), patch(
            "getpass.getpass", side_effect=["api", "", "a@API_TOKEN@#"]
        ), patch("builtins.input", side_effect=["", "bad:name", "reader"]):
            runpy.run_path("setup.py", run_name="__main__")
            with self.assertRaisesRegex(SystemExit, "Keeping the existing"):
                runpy.run_path("setup.py", run_name="__main__")
        config = Path("zurg-rd/config.yml")
        self.assertEqual(config.stat().st_mode & 0o777, 0o600)
        self.assertEqual(config.read_text(), 'token: "api"\nusername: "reader"\npassword: "a@API_TOKEN@#"\n')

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
