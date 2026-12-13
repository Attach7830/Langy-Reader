import runpy
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch


require_audio_share = runpy.run_path(
    str(Path(__file__).resolve().parents[1] / "scripts/update-reader.py")
)["require_audio_share"]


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
