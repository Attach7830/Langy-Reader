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

class RecoveryTests(unittest.TestCase):
    def test_space_uses_unprivileged_blocks_and_both_filesystems(self):
        from types import SimpleNamespace
        check = update['check_space']
        def disk(gib, files=1000):
            return SimpleNamespace(f_bavail=gib * 1024, f_bfree=40*1024, f_frsize=1024**2,
                                   f_files=4000, f_favail=files)
        for library, docker in ((disk(0), disk(40)), (disk(20), disk(0)), (disk(20, 0), disk(20))):
            with patch('os.statvfs', side_effect=[library, docker]), self.assertRaises(SystemExit):
                check('volume', 'docker')
        with patch('os.statvfs', return_value=disk(4)):
            check('volume', 'docker')
            with self.assertRaises(SystemExit):
                check('volume', 'docker', build_gib=4)

    def test_only_reuse_matching_isolated_language_image(self):
        reuse = update['reuse_image']
        instance = container('language', [], ['back'])
        instance['Config']['Image'] = 'langy-demo-language:public'
        instance['Image'] = 'existing'
        def inspect(kind, name):
            return instance if kind == 'container' else {'Id': 'existing'}
        with patch.dict(reuse.__globals__, {'inspect': inspect}):
            reuse('language')
            with patch.dict(instance, {'Image': 'different'}), self.assertRaises(SystemExit):
                reuse('language')
            with patch.dict(instance['Config'], {'Image': 'langy-language:latest'}), self.assertRaises(SystemExit):
                reuse('language')

    def test_cpu_target_comes_before_optional_gpu_downloads(self):
        dockerfile = (update['ROOT'] / 'language/Dockerfile').read_text()
        self.assertLess(dockerfile.index(' AS language-base'), dockerfile.index(' AS cuda-libraries'))
        with patch('subprocess.check_output', return_value=b'archive'), patch('subprocess.run') as run:
            update['build']('rev:language', 'language')
            args = run.call_args.args[0]
            self.assertEqual(args[args.index('--target') + 1], 'language-base')
