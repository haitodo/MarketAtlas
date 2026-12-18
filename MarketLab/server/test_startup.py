"""Offline checks for launching a checkout that already has a local build."""
import http.client
import json
from pathlib import Path
import socket
import subprocess
from tempfile import TemporaryDirectory
import threading
import time
import unittest
from unittest.mock import call, patch

import uvicorn

from . import __main__ as launcher, api, maintenance, startup
from .test_earnings import base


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
        (self.root / 'server/api.py').write_text('updated')
        with self.assertRaisesRegex(SystemExit, 'Ctrl\\+C'):
            startup.check_server(running, 8741, allow_restart=True)
        for other in (dict(running, root='another'), dict(running, app='other')):
            with self.assertRaisesRegex(SystemExit, '別の'):
                startup.check_server(dict(other, canRestart=True), 8741, allow_restart=True)

    def test_restart_waits_for_idle_and_rechecks_the_checkout(self):
        def restart():
            server.should_exit = True

        with patch.object(api, 'database_path', return_value=None), \
                patch.object(api, 'market_dataset', return_value=base()):
            app = api.create_app(self.root / 'dist', sec_path=None, on_restart=restart)
        manager = app.state.manager
        sock = self.enterContext(socket.socket())
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
        server = uvicorn.Server(uvicorn.Config(app, access_log=False, log_level='warning'))
        thread = threading.Thread(target=server.run, kwargs={'sockets': [sock]}, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 5)
        self.addCleanup(setattr, server, 'should_exit', True)
        deadline = time.monotonic() + 5
        while not server.started and thread.is_alive() and time.monotonic() < deadline:
            time.sleep(.01)
        self.assertTrue(server.started)
        self.assertTrue(launcher.running(port))
        original = startup.server_identity()
        (self.root / 'server/api.py').write_text('updated')
        target = startup.server_identity()
        with self.assertRaisesRegex(SystemExit, 'Ctrl\\+C'):
            maintenance.remote(port)

        def request(body, **headers):
            conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
            try:
                conn.request('POST', '/api/restart', json.dumps(body),
                             {'Content-Type': 'application/json', 'X-MarketAtlas': 'restart', **headers})
                response = conn.getresponse()
                return response.status, json.loads(response.read())
            finally:
                conn.close()

        self.assertEqual(request(original)[0], 403)
        self.assertEqual(request(dict(target, root='another'))[0], 403)
        self.assertEqual(request(target, Origin='http://localhost')[0], 403)
        self.assertEqual(request(target, **{'X-MarketAtlas': 'operations'})[0], 403)
        manager.stage = 'estimates'
        self.assertEqual(request(target), (200, {'busy': True}))
        self.assertFalse(server.should_exit)

        def finished(_):
            self.assertFalse(server.should_exit)
            self.assertEqual(manager.stage, 'estimates')
            manager.stage = ''

        with patch.object(launcher, 'time') as clock:
            clock.sleep.side_effect = finished
            self.assertFalse(launcher.running(port))
            clock.sleep.assert_called_once()
        self.assertTrue(manager.active())  # No new updates during shutdown.
        thread.join(5)
        self.assertFalse(thread.is_alive())

    def test_scheduled_maintenance_skips_ui(self):
        with patch('sys.argv', ['server', '--open', '--prepare-ui', '--maintain']), \
                patch('server.maintenance.run') as maintain:
            launcher.main()
            maintain.assert_called_once_with(8741)
            self.pnpm.assert_not_called()
