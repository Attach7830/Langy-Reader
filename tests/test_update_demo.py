from pathlib import Path
import runpy
import unittest
from unittest.mock import patch

update = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts/update-demo.py'))


def container(name, mounts, networks):
    labels = {'com.docker.compose.project': 'langy-demo', 'com.docker.compose.service': name}
    return {'Config': {'Labels': labels, 'Env': ['READER_DEMO=1', 'READER_DEMO_HOST=langy.srtw.win',
                                                 'READER_DEMO_AUDIO_PREVIEW=1']},
            'Mounts': mounts, 'NetworkSettings': {'Networks': ['langy-demo_' + n for n in networks]},
            'HostConfig': {'PortBindings': {}}}


class DemoUpgradeTests(unittest.TestCase):
    def test_reader_requires_demo_data_and_networks(self):
        mount = {'Type': 'volume', 'Name': 'langy-demo_library', 'Destination': '/data'}
        reader = container('reader', [mount], ['default', 'inference'])
        check = update['validate_container']
        check('reader', reader)
        with self.assertRaises(SystemExit):
            check('reader', reader, strict=True)
        reader['NetworkSettings']['Networks'] = ['langy-demo_front', 'langy-demo_back']
        check('reader', reader, strict=True)
        for key, value in ((mount, {'Name': 'langy_library'}), (mount, {'Type': 'bind'}),
                           (reader['Config'], {'Env': ['READER_DEMO=0']}),
                           (reader['HostConfig'], {'PortBindings': {'8080/tcp': [{}]}}),
                           (reader['NetworkSettings'], {'Networks': ['langy_default']}),
                           (reader, {'Mounts': [mount, {'Type': 'bind'}]})):
            with patch.dict(key, value), self.assertRaises(SystemExit):
                check('reader', reader, strict=True)

    def test_only_dedicated_read_only_tunnel_secret(self):
        mount = {'Type': 'bind', 'RW': False, 'Source': str(update['TOKEN']),
                 'Destination': '/run/secrets/cloudflare_tunnel_token'}
        tunnel = container('tunnel', [mount], ['default', 'front'])
        update['validate_container']('tunnel', tunnel, strict=True)
        for change in ({'RW': True}, {'Source': str(update['TOKEN'].with_name('tunnel-token'))}):
            with patch.dict(mount, change), self.assertRaises(SystemExit):
                update['validate_container']('tunnel', tunnel)

    def test_model_must_be_cpu_only_and_bounded(self):
        model = container('ollama', [], ['back'])
        model['Config']['Env'] = ['OLLAMA_NO_CLOUD=1', 'OLLAMA_NUM_PARALLEL=1']
        model['HostConfig'].update(NanoCpus=3_000_000_000, Memory=6 * 1024 ** 3)
        update['validate_container']('ollama', model, strict=True)
        for bad in ({'DeviceRequests': [{}]}, {'NanoCpus': 0}, {'Memory': 0}, {'Devices': [{}]}):
            with patch.dict(model['HostConfig'], bad), self.assertRaises(SystemExit):
                update['validate_container']('ollama', model, strict=True)

    def test_internal_bridges_must_be_isolated(self):
        check = update['check_network']
        network = {'Driver': 'bridge', 'Internal': True, 'Options': {update['BRIDGE']: 'isolated'}}
        with patch.dict(check.__globals__, {'inspect': lambda *_: network}):
            check('back')
            for change in ({'Internal': False}, {'Options': {}}, {'EnableIPv6': True},
                           {'Containers': {'1': {'Name': 'langy-reader-1'}}}):
                with patch.dict(network, change), self.assertRaises(SystemExit):
                    check('back')
