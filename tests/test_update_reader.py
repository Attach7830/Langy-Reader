import json
import os
import runpy
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


updater = runpy.run_path(
    str(Path(__file__).resolve().parents[1] / "scripts/update-reader.py")
)
require_audio_share = updater["require_audio_share"]


class AudioMountTests(unittest.TestCase):
    def test_active_shares_with_and_without_automount(self):
        for listing in ("autofs\nnfs\n", "nfs4\nautofs", "nfs", "cifs", "autofs\nsmb3"):
            with self.subTest(listing=listing), patch("subprocess.check_output", return_value=listing):
                require_audio_share("/mnt/audio")

    def test_idle_missing_local_and_ambiguous_mounts_stop_update(self):
        for listing in ("autofs", "", "ext4", "autofs\next4", "nfs\next4", "autofs\nnfs\ncifs"):
            with self.subTest(listing=listing), patch("subprocess.check_output", return_value=listing):
                with self.assertRaisesRegex(SystemExit, "Expected an NFS or SMB share"):
                    require_audio_share("/mnt/audio")

    def test_failed_lookup_stops_update(self):
        with patch("subprocess.check_output", side_effect=subprocess.CalledProcessError(1, "findmnt")):
            with self.assertRaisesRegex(SystemExit, "Could not verify"):
                require_audio_share("/mnt/audio")

    def test_reader_only_retains_compose_overlay_and_checks_nas_before_restart(self):
        with tempfile.TemporaryDirectory() as folder:
            overlay = Path(folder) / "audio.yaml"
            overlay.touch()
            volumes = [{"target": "/data", "type": "bind", "source": folder},
                       {"target": "/data/narration", "type": "bind", "source": folder}]
            config = json.dumps({"name": "test", "services": {"reader": {"build": ".", "volumes": volumes}}})
            mounts = json.dumps([{"Destination": volume["target"], "Type": "bind", "Source": folder} for volume in volumes])
            for backing in ("nfs", "ext4"):
                with self.subTest(backing=backing), patch.dict(os.environ), patch("os.chdir"), \
                        patch("sys.argv", ["update-reader.py", "--require-nas", "--reader-only"]), \
                        patch("subprocess.check_output", side_effect=[config, "id", str(overlay), config, mounts, "autofs\nnfs", backing]) as get, \
                        patch("subprocess.run") as run:
                    if backing == "nfs":
                        updater["main"]()
                    else:
                        with self.assertRaisesRegex(SystemExit, "Expected an NFS or SMB share"):
                            updater["main"]()
                    self.assertIn("com.docker.compose.service=reader", get.call_args_list[1].args[0][-1])
                    commands = [call.args[0] for call in run.call_args_list]
                    self.assertTrue(all(str(overlay) in cmd for cmd in commands))
                    self.assertEqual(commands[0][-2:], ["build", "reader"])
                    self.assertEqual(len(commands), 3 if backing == "nfs" else 1)
                    if backing == "nfs":
                        self.assertIn("--no-deps", commands[1])
                        self.assertEqual(commands[1][-1], "reader")
