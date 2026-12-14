"""Upgrade an existing langy-demo without reading personal Compose settings."""
import argparse
import json
import os
from pathlib import Path
import re
import runpy
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
PROJECT = 'langy-demo'
MANIFEST = 'compose.public-demo.yaml'
TOKEN = ROOT / '.secrets/demo-tunnel-token'
VOLUME = PROJECT + '_library'
BRIDGE = 'com.docker.network.bridge.gateway_mode_ipv4'
SERVICES = {'tunnel': {'front', 'default'}, 'reader': {'front', 'back'},
            'ollama': {'back'}, 'language': {'back'}}


def require(condition, message):
    if not condition:
        sys.exit('Stopped. ' + message)


def output(*command):
    return subprocess.check_output(command, text=True).strip()


def inspect(kind, name):
    return json.loads(output('docker', 'inspect', '--type', kind, name))[0]


def validate_container(service, instance, strict=False):
    labels = instance['Config'].get('Labels') or {}
    require(labels.get('com.docker.compose.project') == PROJECT and
            labels.get('com.docker.compose.service') == service,
            'Unexpected Docker project or service.')
    networks = set(instance['NetworkSettings']['Networks'])
    expected = {PROJECT + '_' + key for key in SERVICES[service]}
    require(networks == expected if strict else networks <= expected | {PROJECT + '_default', PROJECT + '_inference'},
            'Unexpected network on demo ' + service + '.')
    mounts = [m for m in instance['Mounts'] if m['Type'] != 'tmpfs']
    env = dict(item.split('=', 1) for item in instance['Config']['Env'] if '=' in item)
    if service == 'reader':
        require(env.get('READER_DEMO') == '1' and len(mounts) == 1 and
                mounts[0]['Type'] == 'volume' and mounts[0]['Name'] == VOLUME and
                mounts[0]['Destination'] == '/data', 'Expected only the dedicated demo library.')
        if strict:
            require(env.get('READER_DEMO_HOST') == 'langy.srtw.win' and
                    env.get('READER_DEMO_AUDIO_PREVIEW') == '1', 'Demo settings do not match.')
    elif service == 'tunnel':
        require(len(mounts) == 1 and mounts[0]['Type'] == 'bind' and not mounts[0]['RW']
                and mounts[0]['Destination'] == '/run/secrets/cloudflare_tunnel_token'
                and Path(mounts[0]['Source']).resolve() == TOKEN,
                'Set up the dedicated demo token first.')
    else:
        require(not mounts, 'Unexpected storage on demo ' + service + '.')
    if strict:
        host = instance['HostConfig']
        require(not host['PortBindings'], 'Unexpected published port.')
        if service == 'ollama':
            require(0 < host['NanoCpus'] <= 3_000_000_000 and 0 < host['Memory'] <= 6 * 1024 ** 3
                    and not host.get('DeviceRequests') and not host.get('Devices')
                    and env.get('OLLAMA_NUM_PARALLEL') == '1' and env.get('OLLAMA_NO_CLOUD') == '1',
                    'Demo model resource limits could not be verified.')
    return env


def check_network(key):
    network = inspect('network', PROJECT + '_' + key)
    require(network['Driver'] == 'bridge' and all(
        c['Name'] in {PROJECT + '-' + s + '-1' for s in SERVICES}
        for c in (network.get('Containers') or {}).values()),
        'Unexpected containers or driver on demo network.')
    if key != 'default':
        require(network['Internal'] and not network.get('EnableIPv6') and
                network['Options'].get(BRIDGE) == 'isolated', 'Expected an isolated bridge.')


def check_space(volume_path, docker_path, build_gib=0):
    # Check space available to the unprivileged reader. ext4 can still show
    # several GiB free for root after SQLite has run out of writable blocks.
    for path, label, minimum in ((volume_path, 'Demo storage', 2),
                                 (docker_path, 'Docker storage', 2 + build_gib)):
        fs = os.statvfs(path)
        available = fs.f_bavail * fs.f_frsize / 1024 ** 3
        require(available >= minimum and (not fs.f_files or fs.f_favail > 0),
                f'{label} has {available:.1f} GiB available. Allow {minimum} GiB and free file slots '
                'for this step. Check disk usage before continuing.')


def reuse_image(service):
    name = PROJECT + '-' + service
    instance = inspect('container', name + '-1')
    validate_container(service, instance, strict=True)
    tag = name + ':public'
    require(instance['Config']['Image'] == tag and instance['Image'] == inspect('image', tag)['Id'],
            'Expected the existing public demo ' + service + ' image.')
    print('Reusing demo ' + service + ' image.', flush=True)


def build(ref, name, paths=()):
    # The Docker daemon receives only committed files, never this checkout, host
    # overrides, credentials, or a local data directory.
    print('Building demo ' + name + ' from Git…', flush=True)
    data = subprocess.check_output(['git', 'archive', '--format=tar', ref, *paths])
    # Classic Docker builders also execute unused stages before the target.
    target = ['--target', 'language-base'] if name == 'language' else []
    subprocess.run(['docker', 'build', *target, '-t', PROJECT + '-' + name + ':public', '-'],
                   input=data, check=True)


PROBE = """
const http = require('node:http');
function get(host) {
  return new Promise((resolve, reject) => {
    http.get('http://127.0.0.1:8080/api/library', {headers: {host}, timeout: 12000}, res => {
      let body = '';
      res.on('data', part => body += part).on('end', () => resolve([res.statusCode, body]));
    }).on('timeout', function () {this.destroy()}).on('error', reject);
  });
}
(async () => {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync('/data/library.sqlite', {readOnly: true, timeout: 5000});
  try {
    if (db.prepare('PRAGMA quick_check(1)').get()?.quick_check !== 'ok') {
      throw new Error('Database check failed');
    }
  } finally {
    db.close();
  }
  if ((await get('unexpected.invalid'))[0] !== 421) process.exit(1);
  const [status, body] = await get(process.env.READER_DEMO_HOST);
  const d = JSON.parse(body);
  if (status !== 200 || !d.demo || !d.localOnly || d.storage?.scope !== 'demo') process.exit(1);
  const limits = d.demoAiLimits;
  if (limits?.perMinute !== 8 || limits.perVisitor !== 3 || limits.concurrent !== 1) {
    console.error('The demo reader lacks the expected AI limits. Run the updater with --reader-only.');
    process.exit(1);
  }
  const r = await fetch('http://language:8000/healthz', {signal:AbortSignal.timeout(5000)});
  if (!r.ok) process.exit(1);
})().catch(() => {
  console.error('Could not verify the demo database and local services.');
  process.exit(1);
});
"""


def update(expected, empty_env, *, reader_only=False, resume=False):
    os.chdir(ROOT)
    for name in list(os.environ):
        if name.startswith('COMPOSE_'):
            del os.environ[name]
    os.environ['COMPOSE_IGNORE_ORPHANS'] = 'true'
    os.environ['COMPOSE_REMOVE_ORPHANS'] = 'false'
    compose = ['docker', 'compose', '--env-file', empty_env, '-p', PROJECT, '-f', MANIFEST]
    revision = output('git', 'rev-parse', 'HEAD')
    require(not Path(MANIFEST).is_symlink() and
            Path(MANIFEST).read_bytes() == subprocess.check_output(['git', 'show', revision + ':' + MANIFEST]),
            'Use the unmodified public demo manifest.')
    require(int(output('docker', 'version', '--format', '{{.Server.Version}}').split('.')[0]) >= 28,
            'This isolation mode needs Docker Engine 28 or later.')
    require(TOKEN.resolve() == TOKEN and TOKEN.is_file() and not TOKEN.parent.stat().st_mode & 0o077,
            'Check the dedicated demo secret directory.')
    actual = runpy.run_path(str(ROOT / 'scripts/setup-demo-tunnel.py'))['tunnel_id'](TOKEN.read_text().strip())
    require(expected in (actual, actual[:8]), 'Demo tunnel ID does not match.')
    volume = inspect('volume', VOLUME)
    require(volume['Driver'] == 'local' and not volume.get('Options') and
            (volume.get('Labels') or {}).get('com.docker.compose.project') == PROJECT,
            'The existing local demo volume could not be verified.')
    paths = (volume['Mountpoint'], output('docker', 'info', '--format', '{{.DockerRootDir}}'))
    reuse_language = reader_only or resume
    check_space(*paths, build_gib=0 if resume else 4 if reader_only else 14)
    check_network('default')
    current = {}
    for service in ('reader', 'ollama', 'tunnel'):
        current[service] = inspect('container', PROJECT + '-' + service + '-1')
        env = validate_container(service, current[service])
        if service == 'reader':
            model = env.get('READER_MODEL') or 'qwen3:4b-instruct-2507-q4_K_M'
            require(re.fullmatch(r'[a-zA-Z0-9_:./-]{1,128}', model), 'Invalid local demo model name.')
            os.environ['LANGY_DEMO_MODEL'] = model
    config = json.loads(output(*compose, 'config', '--format', 'json'))
    require(config['name'] == PROJECT and set(config['services']) == set(SERVICES) and
            all(not s.get('ports') and not s.get('extra_hosts') and set(s['networks']) == SERVICES[k]
                for k, s in config['services'].items()) and
            Path(config['secrets']['cloudflare_tunnel_token']['file']).resolve() == TOKEN,
            'Unexpected resolved public demo configuration.')
    print('Demo volume and connector verified. Preparing ' + revision[:8], flush=True)
    if reuse_language:
        reuse_image('language')
    if resume:
        reuse_image('reader')
    else:
        build(revision, 'reader', ['Dockerfile', '.dockerignore', 'package.json', 'package-lock.json',
                                   'server', 'shared', 'src', 'public', 'scripts', 'licenses', 'index.html'])
    if not reuse_language:
        check_space(*paths, build_gib=10)
        build(revision + ':language', 'language')
    check_space(*paths)
    subprocess.run(['docker', 'image', 'tag', current['ollama']['Image'], 'langy-demo-ollama:public'], check=True)
    inspect('image', config['services']['tunnel']['image'])
    up = [*compose, 'up', '-d', '--no-deps', '--no-build', '--pull', 'never', '--wait', '--wait-timeout', '150']
    for key in ('front', 'back'):
        if PROJECT + '_' + key in output('docker', 'network', 'ls', '--format', '{{.Name}}').splitlines():
            check_network(key)
    subprocess.run([*up, 'language'], check=True)
    check_network('back')
    check_space(*paths)
    print('Switching the demo reader…', flush=True)
    subprocess.run([*up, 'reader', 'ollama'], check=True)
    check_network('front')
    for service in ('reader', 'language', 'ollama'):
        validate_container(service, inspect('container', PROJECT + '-' + service + '-1'), strict=True)
    subprocess.run([*compose, 'exec', '-T', 'reader', 'node', '-e', PROBE], check=True)
    subprocess.run([*up, 'tunnel'], check=True)
    validate_container('tunnel', inspect('container', PROJECT + '-tunnel-1'), strict=True)
    result = 'Demo resumed with existing images' if resume else 'Demo updated to ' + revision[:8]
    print(result + '. Local checks passed. Verify the public address.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('demo_tunnel_id', help='ID of the dedicated demo tunnel or its first eight hex digits')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--reader-only', action='store_true', help='Build the reader and reuse the isolated language image')
    mode.add_argument('--resume', action='store_true', help='Finish an interrupted switch with both existing demo images')
    args = parser.parse_args()
    try:
        with tempfile.NamedTemporaryFile() as empty:
            update(args.demo_tunnel_id.lower(), empty.name, reader_only=args.reader_only, resume=args.resume)
    except subprocess.CalledProcessError as error:
        sys.exit('Stopped. Check the preceding output. Command failed: ' + ' '.join(error.cmd[:2]))
    except (KeyError, ValueError, OSError) as error:
        sys.exit('Stopped. Could not verify the demo configuration (' + type(error).__name__ + ').')
