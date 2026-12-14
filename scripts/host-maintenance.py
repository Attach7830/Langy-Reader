"""Install or remove local disk warnings and a weekly Docker builder cleanup on Ubuntu."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


SOURCE = Path(__file__).resolve().with_name('maintenance')
UNITS = Path('/etc/systemd/system')
LOGIN = Path('/etc/update-motd.d/95-langy-disk')
JOBS = ('langy-disk-check', 'langy-build-cache')
TIMERS = tuple(name + '.timer' for name in JOBS)
MANAGED = b'# Managed by Langy host maintenance'
DOCKER = '/usr/bin/docker'


def targets():
    for job in JOBS:
        for suffix in ('.service', '.timer'):
            yield UNITS / (job + suffix), 0o644
    yield LOGIN, 0o755


def verify_target(path):
    if path.is_symlink() or (path.exists() and
            (not path.is_file() or MANAGED not in path.read_bytes().splitlines()[:2])):
        raise SystemExit(f'Stopped. {path} is not managed by Langy.')


def write(path, data, mode):
    # Keep the installed copies independent of the user-writable checkout.
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        try:
            stream.write(data)
            stream.flush()
            os.fchmod(stream.fileno(), mode)
            os.replace(stream.name, path)
        finally:
            Path(stream.name).unlink(missing_ok=True)


def systemctl(*args):
    subprocess.run(['/usr/bin/systemctl', '--no-pager', *args], check=True)


def install():
    files = {}
    for path, mode in targets():
        verify_target(path)
        src = SOURCE / path.name
        if src.is_symlink() or not src.is_file() or not path.parent.is_dir():
            raise SystemExit(f'Stopped. Check {src} and {path.parent}.')
        files[path] = (src.read_bytes(), mode)
    subprocess.run([DOCKER, '--host', 'unix:///var/run/docker.sock', 'version',
                    '--format', 'Docker Engine {{.Server.Version}}'], check=True)
    for path, (data, mode) in files.items():
        write(path, data, mode)
    systemctl('daemon-reload')
    systemctl('start', 'langy-disk-check.service')
    systemctl('enable', '--now', *TIMERS)
    for timer in TIMERS:
        systemctl('is-enabled', '--quiet', timer)
        systemctl('is-active', '--quiet', timer)
    systemctl('list-timers', '--all', *TIMERS)
    print('Disk checks and weekly Docker build cache cleanup enabled.')


def remove():
    paths = [path for path, _ in targets()]
    for path in paths:
        verify_target(path)
    for timer in TIMERS:
        if (UNITS / timer).exists():
            systemctl('disable', '--now', timer)
    for path in paths:
        path.unlink(missing_ok=True)
    systemctl('daemon-reload')
    print('Langy host maintenance removed.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('install', 'remove'))
    args = parser.parse_args()
    if os.geteuid() != 0 or not Path('/run/systemd/system').is_dir():
        parser.error('Run with sudo on the Ubuntu server running systemd.')
    try:
        (install if args.action == 'install' else remove)()
    except (OSError, subprocess.CalledProcessError) as error:
        raise SystemExit(f'Host maintenance setup failed. {error}') from error
