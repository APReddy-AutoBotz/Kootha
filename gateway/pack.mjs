// Makes one file that sets up the whole gateway on a new Ubuntu server.
//
//   node gateway/pack.mjs https://your-kootha-address > server-setup.sh
//
// Paste its text into "Launch script" when making the server, or run it there
// with: sudo bash server-setup.sh. Running it again updates the gateway and
// keeps the devices and any waiting locations. It holds no secrets.

import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const address = process.argv[2] ?? "";
if (!/^https:\/\/[a-z0-9.-]+\/?$/i.test(address)) {
  console.error("Use: node gateway/pack.mjs https://your-kootha-address > server-setup.sh");
  process.exit(2);
}
const files = ["docker-compose.yml", "traccar.xml", "bridge.mjs"];
// Packed small, because launch scripts may not be longer than 16 KB.
const written = files.map((name) => "base64 -d <<'END' | gunzip > " + name + "\n"
  + gzipSync(readFileSync(new URL(name, import.meta.url)), { level: 9 }).toString("base64").replace(/.{1,100}/g, "$&\n") + "END\n").join("");

process.stdout.write(`#!/bin/bash
# Kootha GPS gateway, for a new Ubuntu 24.04 server. Made by gateway/pack.mjs.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run it with: sudo bash server-setup.sh"; exit 1; }
if ! docker compose version >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update
  apt-get install -y docker.io docker-compose-v2
fi
# A small server needs some room beside its memory.
if [ "$(free -m | awk '/^Mem/ {print $2}')" -lt 1900 ] && ! swapon --show | grep -q .; then
  fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
mkdir -p /opt/kootha-gateway/config
cd /opt/kootha-gateway
${written}echo 'KOOTHA_URL=${address}' > .env
[ -f config/devices.json ] || echo '{}' > config/devices.json
chmod 600 config/devices.json

cat > /usr/local/bin/kootha-add-device <<'END'
#!/usr/bin/env python3
# Puts the line from Kootha admin into the gateway's devices file.
import json, os, re, sys
if os.geteuid() != 0: sys.exit("Run it with: sudo kootha-add-device")
line = input("Paste the line from Kootha admin and press Enter: ")
found = re.fullmatch(r'\\s*"?(\\d{15})"?\\s*:\\s*"?(kt1\\.[\\w-]+\\.[\\w-]+\\.[\\w-]{43,128})"?\\s*,?\\s*', line)
if not found: sys.exit("That is not a complete device line. Copy it again from Kootha admin.")
path = "/opt/kootha-gateway/config/devices.json"
devices = json.load(open(path))
devices[found[1]] = found[2]
with open(os.open(path + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as file: json.dump(devices, file, indent=2)
os.replace(path + ".new", path)
print("Saved. The gateway now knows", len(devices), "device(s). The old key of this device, if any, was replaced.")
END
cat > /usr/local/bin/kootha-log <<'END'
#!/bin/bash
cd /opt/kootha-gateway && docker compose logs --tail "\${1:-40}" bridge
END
chmod 755 /usr/local/bin/kootha-add-device /usr/local/bin/kootha-log
docker compose up -d --force-recreate
echo "The Kootha gateway is running. Add a device with: sudo kootha-add-device"
`);
