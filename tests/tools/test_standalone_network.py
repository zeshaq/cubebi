"""Synthetic runtime metadata. No Docker daemon or live configuration."""
from pathlib import Path
import runpy
import unittest


verify = runpy.run_path(str(Path(__file__).resolve().parents[2] / 'scripts/verify-standalone-network.py'))['verify']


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
        verify('cubebi', self.services, self.groups, smtp=True, directory_smtp=directory, ai=True)

    def test_exact_profile(self):
        self.check()
        with self.assertRaises(ValueError):
            self.check(directory=False)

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


if __name__ == '__main__':
    unittest.main()
