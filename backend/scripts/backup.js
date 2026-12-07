// Writes a consistent copy of the database to data/backups/ (safe while the server runs).
const fs = require("fs");
const path = require("path");
process.env.QUIET_MIGRATIONS = "1";
const db = require("../db");

const dir = path.join(path.dirname(db.DB_PATH), "backups");
fs.mkdirSync(dir, { recursive: true });
const target = path.join(dir, `university-${new Date().toISOString().replace(/[:.]/g, "-")}.db`);
db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
console.log(`Backup written to ${target}`);
console.log("Uploaded files are in data/uploads/ — copy that folder too.");
