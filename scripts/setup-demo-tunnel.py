"""Give the running langy-demo project its own Cloudflare Tunnel connector."""
import base64
import getpass
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import uuid
import warnings


DEMO_ENV = Path(".env.demo")
TOKEN = Path(".secrets/demo-tunnel-token")
COMPOSE = ["docker", "compose", "--env-file", str(DEMO_ENV), "-p", "langy-demo",
           "-f", "compose.yaml", "-f", "compose.tunnel.yaml"]


def tunnel_id(token):
    # cloudflared's TunnelToken is a base64 JSON object. Never log its contents.
    try:
        data = json.loads(base64.b64decode(token, validate=True))
        if data["a"] and base64.b64decode(data["s"], validate=True):
            return str(uuid.UUID(str(data["t"])))
    except (KeyError, TypeError, ValueError):
        pass
    raise SystemExit("Stopped. Paste only the tunnel token from Cloudflare, without the install command.")


def replace_file(path, contents, mode):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        try:
            tmp.write(contents.encode())
            tmp.flush()
            if path.exists():
                old = path.stat()
                os.fchown(tmp.fileno(), old.st_uid, old.st_gid)
            os.fchmod(tmp.fileno(), mode)
            os.replace(tmp.name, path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)


def configure(expected, token):
    actual = tunnel_id(token)
    if actual != expected and actual.split("-")[0] != expected:
        sys.exit("Stopped. The token does not belong to the expected demo tunnel.")
    if DEMO_ENV.is_symlink() or TOKEN.parent.is_symlink() or TOKEN.is_symlink():
        sys.exit("Stopped. Use a regular demo environment file and token path.")
    settings = DEMO_ENV.read_text()
    if not re.search(r"(?m)^\s*READER_DEMO\s*=\s*[\"']?1[\"']?\s*(?:#.*)?$", settings):
        sys.exit("Stopped. Expected READER_DEMO=1 in .env.demo.")
    # Use a dedicated path, including for installations created with the old shared default.
    line = "CLOUDFLARE_TOKEN_FILE=./" + str(TOKEN)
    setting = r"(?m)^[ \t]*(?:export[ \t]+)?CLOUDFLARE_TOKEN_FILE[ \t]*=.*$"
    updated = re.sub(setting, line, settings) if re.search(setting, settings) else settings.rstrip("\n") + "\n" + line + "\n"
    TOKEN.parent.mkdir(mode=0o700, exist_ok=True)
    if TOKEN.parent.stat().st_mode & 0o077:
        sys.exit("Stopped. Protect the token directory with chmod 700 .secrets and try again.")
    # The non-root cloudflared process needs read access inside the bind mount.
    replace_file(TOKEN, token + "\n", 0o444)
    if updated != settings:
        replace_file(DEMO_ENV, updated, DEMO_ENV.stat().st_mode & 0o600)


def main():
    os.chdir(Path(__file__).resolve().parents[1])
    if len(sys.argv) != 2 or not re.fullmatch(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})?", sys.argv[1]):
        sys.exit("Usage: python3 scripts/setup-demo-tunnel.py DEMO_TUNNEL_ID_OR_FIRST_8_HEX_DIGITS")
    if not DEMO_ENV.is_file() or not sys.stdin.isatty():
        sys.exit("Stopped. Run from a terminal after setting up .env.demo.")
    os.environ.pop("CLOUDFLARE_TOKEN_FILE", None)
    os.environ["COMPOSE_REMOVE_ORPHANS"] = "false"
    os.environ["COMPOSE_IGNORE_ORPHANS"] = "true"
    # Check the actual running reader, even when the env file was changed recently.
    subprocess.run([*COMPOSE, "exec", "-T", "reader", "node", "-e",
                    "if (process.env.READER_DEMO !== '1') process.exit(1)"], check=True)
    warnings.simplefilter("error", getpass.GetPassWarning)
    configure(sys.argv[1].lower(), getpass.getpass("Paste the demo tunnel token (hidden): ").strip())
    # A rotated connector must remain attached to the isolated reader network.
    isolated = subprocess.check_output([*COMPOSE, "exec", "-T", "reader", "node", "-p",
                                        "Boolean(process.env.READER_DEMO_HOST)"], text=True).strip() == "true"
    compose = [*COMPOSE[:6], "-f", "compose.public-demo.yaml"] if isolated else COMPOSE
    config = json.loads(subprocess.check_output([*compose, "config", "--format", "json"]))
    if Path(config["secrets"]["cloudflare_tunnel_token"]["file"]).resolve() != TOKEN.resolve():
        sys.exit("Stopped. Compose did not select the dedicated demo token.")
    subprocess.run([*compose, "up", "-d", "--no-deps", "--no-build", "--force-recreate", "tunnel"], check=True)
    print("Demo connector started. Verify both public hostnames.")


if __name__ == "__main__":
    main()
