"""Offline checks for launching a checkout that already has a local build."""
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import call, patch

from . import __main__ as launcher, startup


class StartupTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for name in ('src', 'data', 'dist/assets', 'node_modules', 'server'):
            (self.root / name).mkdir(parents=True)
        (self.root / 'dist/index.html').write_text('old')
        self.asset = self.root / 'dist/assets/main.js'
        self.asset.write_text('bundle')
        self.enterContext(patch.object(startup, 'ROOT', self.root))
        self.enterContext(patch.object(launcher, 'ROOT', self.root))
        self.enterContext(patch('shutil.which', return_value='pnpm'))
        self.pnpm = self.enterContext(patch('subprocess.run'))

    def test_existing_build_without_stamp_and_later_changes(self):
        source = self.root / 'src/main.tsx'
        source.write_text('first')
        startup.prepare_ui()
        self.assertEqual(self.pnpm.call_args_list, [
            call(['pnpm', 'install', '--frozen-lockfile'], cwd=self.root, check=True),
            call(['pnpm', 'run', 'build'], cwd=self.root, check=True),
        ])
        source.touch()
        startup.prepare_ui()
        self.assertEqual(self.pnpm.call_count, 2)
        for path in (source, self.root / 'data/entry-barriers.json', self.root / 'pnpm-lock.yaml', self.asset):
            with self.subTest(path=path):
                self.pnpm.reset_mock()
                path.write_text('changed')
                startup.prepare_ui()
                self.assertEqual(self.pnpm.call_count, 2)

    def test_failed_build_never_opens_old_ui_or_marks_it_current(self):
        self.pnpm.side_effect = [None, subprocess.CalledProcessError(1, 'build')]
        with patch.object(launcher, 'running', return_value=True), patch('webbrowser.open') as browser:
            with self.assertRaises(SystemExit):
                launcher.run(8741, True, True)
            browser.assert_not_called()
            self.pnpm.side_effect = None
            launcher.run(8741, True, True)
            self.assertEqual(self.pnpm.call_count, 4)
            browser.assert_called_once_with(launcher.browser_url(8741))

    def test_only_same_server_version_is_reused(self):
        running = startup.server_identity()
        startup.check_server(running, 8741)
        with self.assertRaises(SystemExit):
            startup.check_server(dict(running, root='another'), 8741)
        (self.root / 'server/api.py').write_text('updated')
        with self.assertRaisesRegex(SystemExit, 'Ctrl\\+C'):
            startup.check_server(running, 8741)

    def test_scheduled_maintenance_skips_ui(self):
        with patch('sys.argv', ['server', '--open', '--prepare-ui', '--maintain']), \
                patch('server.maintenance.run') as maintain:
            launcher.main()
            maintain.assert_called_once_with(8741)
            self.pnpm.assert_not_called()
