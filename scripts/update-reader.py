"""Rebuild the running reader and its local OCR services with their original Compose files."""
import json
import os
from pathlib import Path
import subprocess
import sys


def output(*args):
    return subprocess.check_output(args, text=True).strip()


def require_audio_share(source):
    # systemd automounts can report both autofs and the mounted share at one path.
    # Ignore only the trigger. An idle automount or a local filesystem is unsafe.
    try:
        types = output("findmnt", "-T", source, "-n", "-r", "-o", "FSTYPE").split()
    except (OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"Stopped. Could not verify the audio filesystem at {source}: {error}")
    backing = set(types) - {"autofs"}
    if len(backing) != 1 or not backing <= {"nfs", "nfs4", "cifs", "smb3"}:
        detected = ", ".join(types) or "none"
        sys.exit(f"Stopped. Expected an NFS or SMB share at {source}. Detected: {detected}.")


def verify_storage(config, mounts):
    volumes = {v["target"]: v for v in config["services"]["reader"].get("volumes", [])}
    for target in ("/data", "/data/narration"):
        current = next((m for m in mounts if m["Destination"] == target), None)
        desired = volumes.get(target)
        if not current and not desired and target == "/data/narration":
            continue
        if not current or not desired or current["Type"] != desired["type"]:
            sys.exit(f"Stopped. Storage for {target} would change.")
        source = desired["source"]
        if current["Type"] == "volume":
            if config["volumes"][source]["name"] != current["Name"]:
                sys.exit(f"Stopped. Volume for {target} would change.")
        elif current["Type"] == "bind":
            if source != current["Source"] or not Path(source).is_dir():
                sys.exit(f"Stopped. Bind mount for {target} changed or is missing.")
            if target == "/data/narration" and "--require-nas" in sys.argv:
                require_audio_share(source)
        else:
            sys.exit(f"Stopped. Unsupported storage for {target}.")
    if "--require-nas" in sys.argv and volumes.get("/data/narration", {}).get("type") != "bind":
        sys.exit("Stopped. No separate NAS audio mount.")


def main():
    os.chdir(Path(__file__).resolve().parents[1])
    os.environ["COMPOSE_REMOVE_ORPHANS"] = "false"
    # Other services can belong to independent Compose overlays in the same project.
    os.environ["COMPOSE_IGNORE_ORPHANS"] = "true"
    project = json.loads(output("docker", "compose", "config", "--format", "json"))["name"]
    plans = {}
    services = ("reader",) if "--reader-only" in sys.argv else ("language", "paddle-ocr", "reader")
    for service in services:
        ids = output("docker", "ps", "-q", "--filter", f"label=com.docker.compose.project={project}",
                     "--filter", f"label=com.docker.compose.service={service}").splitlines()
        if not ids and service != "reader":
            print(f"Skipping {service} (not running locally).", flush=True)
            continue
        if len(ids) != 1:
            sys.exit(f"Stopped. Expected one running {service} container.")
        files = output("docker", "inspect", "-f",
                       '{{index .Config.Labels "com.docker.compose.project.config_files"}}', ids[0]).split(",")
        cmd = ["docker", "compose", "-p", project]
        for file in files:
            if not Path(file).is_file():
                sys.exit(f"Stopped. Missing Compose file for {service}.")
            cmd.extend(["-f", file])
        config = json.loads(output(*cmd, "config", "--format", "json"))
        if not config["services"].get(service, {}).get("build"):
            sys.exit(f"Stopped. No build configured for {service}.")
        if service == "reader":
            mounts = json.loads(output("docker", "inspect", "-f", "{{json .Mounts}}", ids[0]))
            reader_config = config
            verify_storage(reader_config, mounts)
        plans[service] = cmd

    # Finish all builds before replacing any running containers.
    for service, cmd in plans.items():
        subprocess.run([*cmd, "build", service], check=True)
    verify_storage(reader_config, mounts)
    for service, cmd in plans.items():
        subprocess.run([*cmd, "up", "-d", "--no-build", "--no-deps", "--wait", service], check=True)
    subprocess.run([*plans["reader"], "exec", "-T", "reader", "node", "--input-type=module", "-e", r"""
import { createHash } from 'node:crypto';
const page = await fetch('http://127.0.0.1:8080/');
if (!page.ok) throw new Error(`The reader returned HTTP ${page.status} at /.`);
const html = await page.text();
if (!html.includes('id="ocr-reflow"') || !html.includes('id="library-pdf-tools"'))
  throw new Error('The current reader page is missing.');
console.log('PDF tools update verified');
const guard = html.match(/<script id="startup-guard">([\s\S]*?)<\/script>/u)?.[1];
const entry = html.match(/<script\b[^>]*\bsrc="(\/assets\/index-[\w-]+\.js)"/u)?.[1];
if (!guard || !entry) throw new Error('The startup update is missing.');
const hash = createHash('sha256').update(guard.replace(/\r\n?/gu, '\n')).digest('base64');
if (!page.headers.get('content-security-policy')?.includes(`'sha256-${hash}'`)) throw new Error('The startup timer is blocked.');
const script = await fetch(new URL(entry, page.url));
if (!script.ok || !/^(text|application)\/javascript\b/iu.test(script.headers.get('content-type')) || !(await script.text()).trim())
  throw new Error('Could not load the reader startup script.');
console.log('Startup files verified');
const recovery = await fetch(new URL('/?reader-retry=1', page.url));
if (!recovery.ok || !(await recovery.text()).includes(`src="${entry}?langy-retry=`))
  throw new Error('The running reader is missing the library recovery update.');
console.log('Library recovery verified');
"""], check=True)


if __name__ == "__main__":
    main()
