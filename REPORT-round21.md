# Round 21 (test23): Ollama reads the documents

1. **AI document check through local Ollama.** `backend/lib/ollama.js` talks to Ollama on this computer
   (`/api/tags`, `/api/chat` with a JSON schema, temperature 0). `backend/lib/doc-ai.js` now uses only Ollama:
   the cloud providers (Gemini, DeepSeek, OpenRouter, Anthropic) are removed from the document check, because
   documents carry personal data. An `OLLAMA_URL` that is not localhost is refused. The check is on by default
   and runs whenever Ollama answers with the vision model downloaded; otherwise uploads are saved for the
   admissions office ("AI check off"). The server prints the state at start.
2. **Fill UNT results from the certificate.** UNT results page → "Fill in from your UNT certificate" → **Read
   certificate**. A testing-center PDF is read from its text; a photo or scan is read by Ollama. Total score,
   the two profile subjects (Russian and Kazakh names mapped to the project's 13 subjects; the three compulsory
   parts are skipped) and the 9-digit ТЖК/ИКТ are put into the form and highlighted. Nothing is saved until Save.
   Warnings: the subject scores do not add up to the total, the pair is not one SDU accepts, or the certificate is
   from another year.
3. The owner's 13 sample documents were used only to write the prompts. They are **not** in the project or the
   tests (they hold real personal data); the tests use a stand-in Ollama server and generated pictures.

Tests: 77/77. `doc-ai.test.js` and `doc-validation.test.js` now test the Ollama path (structured request, local-only
address, model missing, failure → saved for review, UNT reading and subject mapping). Other test files switch the
AI check off so they never touch a real Ollama on the developer's computer.

## How to run Ollama

1. Install Ollama from https://ollama.com/download and open it.
2. In Terminal: `ollama pull qwen2.5vl:7b` (about 6 GB). On a weaker laptop: `ollama pull qwen2.5vl:3b` and add
   `OLLAMA_VISION_MODEL=qwen2.5vl:3b` to `backend/.env`.
3. Start the project (`bash start.sh`). The terminal shows
   `AI document check + UNT reading: Ollama qwen2.5vl:7b at http://127.0.0.1:11434`.
4. A photo takes roughly 10–60 seconds on a laptop (the first one longer while the model loads).
