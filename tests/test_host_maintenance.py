from contextlib import redirect_stdout
from datetime import date
from io import StringIO
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch


SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
check = runpy.run_path(str(SCRIPTS / 'maintenance/95-langy-disk'))['check']
setup = runpy.run_path(str(SCRIPTS / 'host-maintenance.py'))


def message(used, free, **kwargs):
    stream = StringIO()
    with redirect_stdout(stream):
        check(used, free, **kwargs)
    return stream.getvalue()


class DiskCheckTests(unittest.TestCase):
    def test_login_matches_df_and_leaves_reserved_blocks_out(self):
        self.assertEqual(message(296, 316), '')
        self.assertEqual(message(79, 21), '')
        self.assertIn('80% full', message(791, 209))
        self.assertIn('80% full', message(80, 20))
        self.assertIn('100% full', message(100, 0))

    def test_journal_reports_crossings_daily_and_recovery_once(self):
        with tempfile.TemporaryDirectory() as folder:
            marker = Path(folder) / 'state'
            def journal(used, day):
                return message(used, 100 - used, marker=marker, today=date(2026, 12, day))
            self.assertEqual(journal(49, 13), '')
            self.assertIn('<4>', journal(80, 13))
            self.assertEqual(journal(82, 13), '')
            self.assertIn('<4>', journal(90, 14))
            self.assertIn('<6>', journal(60, 14))
            self.assertEqual(journal(40, 14), '')
            self.assertIn('<4>', journal(81, 14))


class HostInstallTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.login = self.root / '95-langy-disk'
        self.enterContext(patch.dict(setup['install'].__globals__, UNITS=self.root, LOGIN=self.login))
        self.run = self.enterContext(patch('subprocess.run'))

    def test_install_twice_verify_timers_and_remove(self):
        setup['install']()
        setup['install']()
        self.assertEqual(self.login.stat().st_mode & 0o777, 0o755)
        for path, mode in setup['targets']():
            self.assertEqual(path.stat().st_mode & 0o777, mode)
            self.assertEqual(path.read_bytes(), (setup['SOURCE'] / path.name).read_bytes())
        commands = [c.args[0] for c in self.run.call_args_list]
        self.assertTrue(all('prune' not in cmd and 'restart' not in cmd for cmd in commands))
        for timer in setup['TIMERS']:
            for action in ('enable', 'is-active', 'is-enabled'):
                self.assertTrue(any(action in cmd and timer in cmd for cmd in commands))
        setup['remove']()
        self.assertEqual(list(self.root.iterdir()), [])

    def test_foreign_files_and_symlinks_stop_before_changes(self):
        other = self.root / 'unrelated'
        other.write_text('keep')
        for target in (other, self.root / 'missing'):
            self.login.symlink_to(target)
            with self.assertRaises(SystemExit):
                setup['install']()
            self.login.unlink()
        self.login.write_text('custom')
        for method in ('install', 'remove'):
            with self.assertRaises(SystemExit):
                setup[method]()
        self.run.assert_not_called()
        self.assertEqual(self.login.read_text(), 'custom')
        self.assertEqual(other.read_text(), 'keep')

    def test_only_old_local_builder_cache_is_pruned(self):
        files = setup['SOURCE']
        commands = [line for line in (files / 'langy-build-cache.service').read_text().splitlines()
                    if line.startswith('ExecStart')]
        self.assertEqual(commands, ['ExecStart=/usr/bin/docker --host unix:///var/run/docker.sock '
                                     'builder prune --all --filter until=168h --force'])
        self.assertIn('OnCalendar=Sun *-*-* 03:30:00', (files / 'langy-build-cache.timer').read_text())
        self.assertIn('OnCalendar=*-*-* *:00/15:00', (files / 'langy-disk-check.timer').read_text())
