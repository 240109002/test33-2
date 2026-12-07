// Upload file names. Older uploads stored UTF-8 names (e.g. Cyrillic) decoded as Latin-1,
// which shows as "Ð¿Ð°Ñ..." text. repairMojibake() restores such names and leaves every other name unchanged.
const decoder = new TextDecoder("utf-8", { fatal: true });

function repairMojibake(name) {
  const s = String(name ?? "");
  // Only strings made of single-byte characters with at least one byte >= 0x80 can be mis-decoded UTF-8.
  if (!/[\u0080-ÿ]/.test(s) || /[^\u0000-ÿ]/.test(s)) return s;
  try {
    const fixed = decoder.decode(Buffer.from(s, "latin1"));
    return fixed !== s ? fixed : s;
  } catch {
    return s; // not valid UTF-8, so it was a real Latin-1 name such as "café.pdf"
  }
}

module.exports = { repairMojibake };
