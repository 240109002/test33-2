#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
# macOS blocks files from downloaded archives; remove that mark so the site starts without a security popup.
xattr -dr com.apple.quarantine . 2>/dev/null || true
cd backend

if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  echo "Install Node.js 22 or 24 with npm, then run bash start.sh again." >&2
  exit 1
fi

if ! node -e 'const major = Number(process.versions.node.split(".")[0]); process.exit(major >= 20 && major < 27 ? 0 : 1)'; then
  echo "This project requires Node.js 20–26. Use Node.js 22 or 24." >&2
  exit 1
fi

if ! npm run --silent check-sqlite >/dev/null 2>&1; then
  echo "Installing project dependencies…"
  npm ci --no-audit --no-fund
fi

if [ ! -e .env ]; then
  node <<'NODE'
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");

const settings = fs.readFileSync(".env.example", "utf8")
  .replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${randomBytes(48).toString("hex")}`)
  .replace(/^HOST=.*$/m, "HOST=127.0.0.1");
fs.writeFileSync(".env", settings, { mode: 0o600, flag: "wx" });
NODE
fi

exec node server.js
