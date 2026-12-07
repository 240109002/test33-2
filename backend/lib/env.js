// Loads backend/.env (KEY=value lines) into process.env without overriding variables that are
// already set, so `npm start` works without exporting variables by hand. No dependency needed.
const fs = require("fs");
const path = require("path");

const file = process.env.ENV_FILE || path.join(__dirname, "..", ".env");
const fromFile = new Set(); // set by this file, so a later line with a value replaces an earlier empty one
if (fs.existsSync(file)) {
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, "");
    if (process.env[match[1]] === undefined || (fromFile.has(match[1]) && value !== "")) {
      process.env[match[1]] = value;
      fromFile.add(match[1]);
    }
  }
}
