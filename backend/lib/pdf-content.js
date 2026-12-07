// What an AI that reads only pictures and text can see in a PDF: the scanned pages (JPEG pictures
// stored inside the PDF, the usual result of a phone scanner app) and the text layer (PDFs made by
// eGov, the testing center or a word processor).
const MAX_IMAGES = 3;
const MAX_TEXT = 6000;

// JPEG pictures stored with /DCTDecode, largest first.
function jpegImages(buffer) {
  const text = buffer.toString("latin1");
  const found = [];
  let at = 0;
  while ((at = text.indexOf("/DCTDecode", at)) !== -1) {
    const streamAt = text.indexOf("stream", at);
    at += 10;
    if (streamAt === -1) break;
    let start = streamAt + 6;
    if (text[start] === "\r") start++;
    if (text[start] === "\n") start++;
    let end = text.indexOf("endstream", start);
    if (end === -1) break;
    while (end > start && (text[end - 1] === "\n" || text[end - 1] === "\r")) end--;
    const jpeg = buffer.subarray(start, end);
    if (jpeg[0] === 0xff && jpeg[1] === 0xd8) found.push(jpeg);
  }
  return found.sort((a, b) => b.length - a.length).slice(0, MAX_IMAGES);
}

async function textLayer(buffer) {
  try {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const { text } = await extractText(pdf, { mergePages: true });
    return String(text || "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_TEXT);
  } catch {
    return "";
  }
}

async function extract(buffer) {
  const images = jpegImages(buffer);
  const text = await textLayer(buffer);
  return { images, text: text.length >= 30 ? text : "" };
}

module.exports = { extract, jpegImages, textLayer };
