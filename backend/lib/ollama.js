// Local Ollama (https://ollama.com) used for everything that reads an applicant's documents: the document
// check (lib/doc-ai.js) and reading UNT results from a certificate (lib/unt-extract.js).
// Documents carry personal data (name, IIN, date of birth), so they are sent ONLY to Ollama on this computer:
// an address that is not localhost is refused unless OLLAMA_ALLOW_LAN=1 (another computer you own on your
// own network). Nothing here ever goes to a cloud service.
//
// .env:
//   OLLAMA_URL           default http://127.0.0.1:11434
//   OLLAMA_VISION_MODEL  default qwen2.5vl:7b (smaller: qwen2.5vl:3b, other: llama3.2-vision:11b)
//   OLLAMA_TIMEOUT_SEC   default 180 (a model on a laptop CPU can take a minute per picture)
//   OLLAMA_ALLOW_LAN     1 = also allow a private network address such as 192.168.x.x

const DEFAULT_URL = "http://127.0.0.1:11434";
const DEFAULT_MODEL = "qwen2.5vl:7b";

const env = (name) => String(process.env[name] || "").trim();
const baseUrl = () => (env("OLLAMA_URL") || DEFAULT_URL).replace(/\/+$/, "").replace(/\/v1$/, "");
const model = () => env("OLLAMA_VISION_MODEL") || DEFAULT_MODEL;
const timeoutMs = () => Math.max(10, Number(env("OLLAMA_TIMEOUT_SEC")) || 180) * 1000;

// True when the address is this computer (or, with OLLAMA_ALLOW_LAN=1, a private network address).
function isLocal(url = baseUrl()) {
  let host;
  try {
    host = new URL(url).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    return false;
  }
  if (["localhost", "127.0.0.1", "::1"].includes(host) || /^127\./.test(host)) return true;
  if (env("OLLAMA_ALLOW_LAN") === "1") return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || host.endsWith(".local");
  return false;
}

// Is Ollama running here with the vision model pulled? Cached for 30 seconds so uploads do not wait on it.
let state = { at: 0, value: null };
async function status({ fresh = false } = {}) {
  if (!fresh && state.value && Date.now() - state.at < 30_000) return state.value;
  let value;
  if (!isLocal()) value = { running: false, ready: false, reason: "OLLAMA_URL is not this computer, so documents are not sent to it." };
  else {
    try {
      const res = await fetch(`${baseUrl()}/api/tags`, { signal: AbortSignal.timeout(2500) });
      const json = await res.json();
      const names = (json.models || []).map((m) => m.name || m.model);
      const want = model();
      const have = names.some((n) => n === want || n === `${want}:latest` || (!want.includes(":") && n.startsWith(`${want}:`)));
      value = have
        ? { running: true, ready: true, reason: null }
        : { running: true, ready: false, reason: `Ollama is running but the model ${want} is not downloaded (run: ollama pull ${want}).` };
    } catch {
      value = { running: false, ready: false, reason: "Ollama is not running on this computer." };
    }
  }
  state = { at: Date.now(), value };
  return value;
}

// One chat turn with pictures; returns the parsed JSON object the model answered with.
// format = a JSON schema (Ollama structured outputs), so the answer always has the right shape.
async function askJSON({ system, text, images = [], format }) {
  if (!isLocal()) throw new Error("OLLAMA_URL is not this computer");
  const res = await fetch(`${baseUrl()}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: model(),
      stream: false,
      format: format || "json",
      options: { temperature: 0 },
      keep_alive: "10m",
      messages: [
        { role: "system", content: system },
        { role: "user", content: text, images: images.map((b) => Buffer.from(b).toString("base64")) },
      ],
    }),
    signal: AbortSignal.timeout(timeoutMs()),
  });
  const raw = await res.text();
  let json = {};
  try {
    json = JSON.parse(raw);
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const error = new Error(`Ollama: ${json.error || raw.replace(/\s+/g, " ").slice(0, 200) || `HTTP ${res.status}`}`);
    error.status = res.status;
    throw error;
  }
  const content = json.message && json.message.content;
  if (!content) throw new Error("Ollama: no answer in the response");
  return { answer: parseJSON(content), model: json.model || model() };
}

function parseJSON(text) {
  const raw = String(text || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  const from = raw.indexOf("{");
  const to = raw.lastIndexOf("}");
  if (from === -1 || to < from) throw new Error("no JSON in the answer");
  return JSON.parse(raw.slice(from, to + 1));
}

// Synchronous answer for page data: the last known state (refreshed in the background when it is old).
function cachedReady() {
  if (!state.value || Date.now() - state.at > 30_000) status().catch(() => {});
  return Boolean(state.value && state.value.ready);
}

function resetStatus() {
  state = { at: 0, value: null };
}

module.exports = { baseUrl, model, isLocal, status, cachedReady, askJSON, parseJSON, resetStatus, DEFAULT_MODEL };
