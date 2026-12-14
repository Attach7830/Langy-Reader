import base64
import json
import os
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch


setup = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/setup-demo-tunnel.py"))
demo = "abcdef12-1234-4123-8123-123456789abc"
token = base64.b64encode(json.dumps({"a": "test", "s": "YWJj", "t": demo}).encode()).decode()


class DemoTunnelTests(unittest.TestCase):
    def setUp(self):
        previous = Path.cwd()
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.addCleanup(os.chdir, previous)
        os.chdir(folder.name)
        self.settings = Path(".env.demo")
        self.settings.write_text("READER_DEMO=1\nREADER_PORT=8089\n")
        self.personal = Path(".secrets/tunnel-token")
        self.personal.parent.mkdir(mode=0o700)
        self.personal.write_text("personal")
        self.target = setup["TOKEN"]

    def test_old_and_new_environment_files_keep_separate_tokens(self):
        original = self.settings.read_text()
        for extra in ("", "CLOUDFLARE_TOKEN_FILE=./.secrets/tunnel-token\n"):
            self.settings.write_text(original + extra)
            for expected in (demo, demo[:8]):
                setup["configure"](expected, token)
                self.assertEqual(self.personal.read_text(), "personal")
                self.assertEqual(self.target.read_text().strip(), token)
                self.assertEqual(self.target.stat().st_mode & 0o777, 0o444)
                self.assertEqual(self.settings.read_text(), original + "CLOUDFLARE_TOKEN_FILE=./.secrets/demo-tunnel-token\n")

    def test_invalid_wrong_or_private_setup_stops_before_writing(self):
        for expected, value in ((demo, "invalid"), ("12345678", token), (demo, "e30=")):
            with self.assertRaises(SystemExit):
                setup["configure"](expected, value)
        self.settings.write_text("READER_DEMO=0\n")
        with self.assertRaises(SystemExit):
            setup["configure"](demo, token)
        self.assertFalse(self.target.exists())
        self.assertEqual(self.personal.read_text(), "personal")

    def test_existing_personal_token_cannot_be_overwritten_through_a_symlink(self):
        self.target.symlink_to(self.personal.resolve())
        with self.assertRaises(SystemExit):
            setup["configure"](demo, token)
        self.assertEqual(self.personal.read_text(), "personal")

    def test_only_recreates_demo_connector_after_checking_compose(self):
        for path in (self.personal, self.target):
            config = {"secrets": {"cloudflare_tunnel_token": {"file": str(path.resolve())}}}
            with patch.dict(os.environ, {"CLOUDFLARE_TOKEN_FILE": "wrong"}), patch("os.chdir"), \
                    patch("sys.argv", ["setup-demo-tunnel.py", demo]), patch("sys.stdin.isatty", return_value=True), \
                    patch("getpass.getpass", return_value=token), patch("subprocess.run") as run, \
                    patch("subprocess.check_output", return_value=json.dumps(config)):
                if path == self.personal:
                    with self.assertRaisesRegex(SystemExit, "dedicated"):
                        setup["main"]()
                    self.assertEqual(run.call_count, 1)
                else:
                    setup["main"]()
                    self.assertEqual(run.call_count, 2)
                    cmd = run.call_args.args[0]
                    self.assertEqual(cmd[2:6], ["--env-file", ".env.demo", "-p", "langy-demo"])
                    self.assertEqual(cmd[-6:], ["up", "-d", "--no-deps", "--no-build", "--force-recreate", "tunnel"])
                    self.assertNotIn(token, str(cmd))
                self.assertNotIn("CLOUDFLARE_TOKEN_FILE", os.environ)
