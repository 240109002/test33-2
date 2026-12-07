// Instant checks on an uploaded file that need no AI: is the file complete, big enough to read, not
// password-protected, and not a file the applicant already uploaded for another document. Each failed
// check returns a message the applicant can act on.
const crypto = require("crypto");

const sha256 = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");

// Width and height from the PNG header or the JPEG frame header, without decoding the picture.
function imageSize(buffer, type) {
  if (type === "png" && buffer.length >= 24) return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  if (type === "jpg") {
    let i = 2;
    while (i + 9 < buffer.length) {
      if (buffer[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buffer[i + 1];
      if (marker === 0xff) {
        i++;
        continue;
      }
      // SOF0-SOF15, except DHT (C4), JPG (C8) and DAC (CC)
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: buffer.readUInt16BE(i + 5), width: buffer.readUInt16BE(i + 7) };
      }
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        i += 2;
        continue;
      }
      i += 2 + buffer.readUInt16BE(i + 2);
    }
  }
  return null;
}

// A file cut off during copying or sending has no end marker.
function isComplete(buffer, type) {
  const tail = buffer.subarray(Math.max(0, buffer.length - 4096));
  if (type === "png") return tail.includes(Buffer.from("IEND", "latin1"));
  if (type === "jpg") return tail.includes(Buffer.from([0xff, 0xd9]));
  if (type === "pdf") return tail.includes(Buffer.from("%%EOF", "latin1"));
  return true;
}

const isEncryptedPdf = (buffer) => /\/Encrypt\s/.test(buffer.toString("latin1"));

// Smallest side in pixels below which text on a document cannot be read.
const MIN_SIDE = { photo: 200, default: 400 };

// Returns null when everything is fine, or { check, error } for the applicant.
// others: the applicant's other current files as [{ name, sha256 }].
function run({ buffer, type, code, others = [], previous = null }) {
  if (!isComplete(buffer, type)) {
    return { check: "incomplete", error: "The file seems to be cut off or damaged (it does not end properly). Save or export it again and upload the new copy." };
  }
  if (type === "pdf" && isEncryptedPdf(buffer)) {
    return { check: "encrypted", error: "This PDF is protected with a password, so nobody can open it for review. Save a copy without the password and upload that." };
  }
  if (type !== "pdf") {
    const size = imageSize(buffer, type);
    if (!size || !size.width || !size.height) return { check: "damaged", error: "The picture could not be read. Take or export the photo again and upload the new file." };
    const min = MIN_SIDE[code] || MIN_SIDE.default;
    if (Math.min(size.width, size.height) < min) {
      return {
        check: "too_small",
        error: `The picture is too small to read (${size.width}×${size.height} pixels). Upload the original photo or scan, at least ${min} pixels on the shorter side.`,
      };
    }
  }
  const hash = sha256(buffer);
  const same = others.find((o) => o.sha256 === hash);
  if (same) return { check: "duplicate", error: `This is the same file you already uploaded as “${same.name}”. Choose the right document.` };
  if (previous && ["correction_required", "rejected"].includes(previous.status) && previous.sha256 === hash) {
    return { check: "same_as_rejected", error: "This is the same file that was sent back for correction. Upload a new, corrected file." };
  }
  return null;
}

module.exports = { run, imageSize, isComplete, isEncryptedPdf, sha256, MIN_SIDE };
