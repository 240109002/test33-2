// Faculty emblems/photos uploaded by the administrator. Stored next to the other uploads and served
// publicly (they are shown on the applicant pages) through GET /api/faculty-images/:name.
const fs = require("fs");
const path = require("path");

const uploadDir = process.env.UPLOAD_DIR ? path.resolve(__dirname, "..", process.env.UPLOAD_DIR) : path.join(__dirname, "..", "data", "uploads");
const dir = path.join(uploadDir, "faculties");
const MAX_BYTES = 2 * 1024 * 1024;
const TYPES = [
  { mime: "image/jpeg", ext: ".jpg", magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/png", ext: ".png", magic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: "image/webp", ext: ".webp", magic: (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" },
];
const URL_PREFIX = "api/faculty-images/";

function ensureDir() {
  fs.mkdirSync(dir, { recursive: true });
}
const filePath = (name) => path.join(dir, path.basename(String(name || "")));
const typeOf = (buffer) => TYPES.find((t) => t.magic(buffer));
const mimeOf = (name) => (TYPES.find((t) => t.ext === path.extname(name).toLowerCase()) || TYPES[0]).mime;
// Removes a previously uploaded file (built-in emblems under img/ are never touched).
function removeStored(image) {
  if (image && image.startsWith(URL_PREFIX)) fs.unlink(filePath(image.slice(URL_PREFIX.length)), () => {});
}

module.exports = { dir, MAX_BYTES, URL_PREFIX, ensureDir, filePath, typeOf, mimeOf, removeStored };
