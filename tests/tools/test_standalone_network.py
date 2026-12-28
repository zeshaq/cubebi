"""Synthetic runtime metadata. No Docker daemon or live configuration."""
from hashlib import sha256
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch


module = runpy.run_path(str(Path(__file__).resolve().parents[2] / 'scripts/verify-standalone-network.py'))
verify = module['verify']
verify_state = module['verify_state']


class StandaloneNetworkTest(unittest.TestCase):
    def setUp(self):
        self.groups = {
            'cubebi-net': (True, set('db cubestore cube cube-refresh platform keycloak worker proxy'.split())),
            'cubebi_front-link': (True, {'proxy', 'https-entry'}),
            'cubebi_front-port': (False, {'https-entry'}),
            'cubebi_smtp-link': (True, {'worker', 'smtp-egress'}),
            'cubebi_smtp-uplink': (False, {'smtp-egress'}),
            'cubebi_directory-mail': (True, {'keycloak', 'directory-egress'}),
            'cubebi_directory-uplink': (False, {'directory-egress'}),
            'cubebi_agent-local': (True, {'platform', 'worker', 'agent', 'cube'}),
            'cubebi_agent-link': (True, {'agent', 'egress'}),
            'cubebi_uplink': (False, {'egress'}),
        }
        self.services = {}
        for name, (_, members) in self.groups.items():
            for member in members:
                self.services.setdefault(member, (member, set(), {}, {}))[1].add(name)
        for ports in self.services['https-entry'][2:]:
            ports['8443/tcp'] = [{'HostIp': '127.0.0.1', 'HostPort': '18450'}]

    def check(self, directory=True):
        verify('cubebi', self.services, self.groups, smtp=True, directory_smtp=directory, ai=True, port='18450')

    def test_exact_profile(self):
        self.check()
        with self.assertRaises(ValueError):
            self.check(directory=False)

    def test_copy_uses_only_the_bound_port(self):
        groups = {k.replace('cubebi', 'cubebi-rb7'): v for k, v in self.groups.items()}
        services = {k: (cid, {n.replace('cubebi', 'cubebi-rb7') for n in nets}, bindings, ports)
                    for k, (cid, nets, bindings, ports) in self.services.items()}

        def check_copy():
            verify('cubebi-rb7', services, groups, smtp=True, directory_smtp=True, ai=True, port='18620')

        with self.assertRaises(ValueError):
            check_copy()
        for ports in services['https-entry'][2:]:
            ports['8443/tcp'][0]['HostPort'] = '18620'
        check_copy()
        with self.assertRaises(ValueError):
            self.check()
        services['https-entry'][3]['8443/tcp'][0]['HostPort'] = '18630'
        with self.assertRaises(ValueError):
            check_copy()

    def test_unexpected_peer(self):
        self.groups['cubebi_directory-mail'][1].add('extra')
        with self.assertRaises(ValueError):
            self.check()

    def test_base_has_outside_route(self):
        self.groups['cubebi-net'] = (False, self.groups['cubebi-net'][1])
        with self.assertRaises(ValueError):
            self.check()

    def test_missing_forwarder(self):
        del self.services['directory-egress']
        with self.assertRaises(ValueError):
            self.check()

    def test_worker_with_extra_link(self):
        self.services['worker'][1].add('cubebi_smtp-uplink')
        with self.assertRaises(ValueError):
            self.check()

    def test_non_loopback_or_extra_listener(self):
        for name, index in [('https-entry', 2), ('https-entry', 3), ('worker', 3)]:
            with self.subTest(service=name, index=index):
                ports = self.services[name][index]
                original = ports.copy()
                ports['8443/tcp'] = [{'HostIp': '0.0.0.0', 'HostPort': '18450'}]
                with self.assertRaises(ValueError):
                    self.check()
                ports.clear()
                ports.update(original)


class StandaloneStateTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.folder = Path(directory.name)
        (self.folder / '0001_initial.sql').write_bytes(b'select 1;')
        self.ledger = '0001|initial|' + sha256(b'select 1;').hexdigest()
        self.rows = ['a db', 'b migrate', 'c realm', 'd db-setup']
        self.state = {'a': 'running 0 healthy', 'b': 'exited 0 none',
                      'c': 'exited 0 none', 'd': 'exited 0 none'}
        self.image = 'sha256:test'
        self.images = {row.split()[1]: 'local-image' for row in self.rows}

    def docker(self, *args):
        if args[0] == 'ps':
            return '\n'.join(self.rows)
        if args[0] == 'inspect':
            return self.state[args[-1]] + ' sha256:test local-image'
        if args[0] == 'image':
            return self.image
        self.assertEqual(args[:8], ('exec', 'cubebi-rb7-db', 'psql', '-X', '-w', '-U', 'cubebi_ops', '-d'))
        self.assertIn('SELECT version, name, checksum FROM public.schema_migrations ORDER BY version', args)
        return self.ledger

    def check(self):
        with patch.dict(verify_state.__globals__, docker=self.docker):
            verify_state('cubebi-rb7', {'db': ('a',)}, self.folder, self.images)

    def test_success_and_image_drift(self):
        self.check()
        self.image = 'sha256:replaced'
        with self.assertRaises(ValueError):
            self.check()

    def test_old_reference_is_refused_even_if_the_local_id_matches(self):
        self.images['db'] = 'postgres@sha256:target'
        with self.assertRaises(ValueError):
            self.check()

    def test_missing_or_stale_container(self):
        for rows in (self.rows[:-1], self.rows + ['e db'], self.rows + ['e extra'], ['e db', *self.rows[1:]]):
            with patch.object(self, 'rows', rows), self.assertRaises(ValueError):
                self.check()

    def test_unhealthy_or_incomplete(self):
        for cid, value in [('a', 'running 0 none'), ('a', 'running 0 starting'), ('a', 'running 0 unhealthy'),
                           ('c', 'exited 1 none'), ('b', 'running 0 none')]:
            with patch.dict(self.state, {cid: value}), self.assertRaises(ValueError):
                self.check()

    def test_changed_or_unknown_migration(self):
        for ledger in ('', self.ledger[:-1], self.ledger + '\n0002|extra|unknown'):
            with patch.object(self, 'ledger', ledger), self.assertRaises(ValueError):
                self.check()
        (self.folder / '0001_duplicate.sql').write_bytes(b'select 1;')
        with self.assertRaises(ValueError):
            self.check()


if __name__ == '__main__':
    unittest.main()
