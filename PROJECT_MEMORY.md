PROJECT_MEMORY.md — Architectural Log & Engineering Decisions



Overview

Multilingual, voice-first Progressive Web App (PWA) designed for zero-key local execution via Docker Compose. Built for engineering standups and deskless frontline teams with a plain JavaScript + CSS frontend and Python FastAPI + LangGraph backend.



---



Chronological Decision Log



[2026-11-28] Phase 1 — Skeleton & Zero-Key Docker Architecture

- Zero-Key Local Boot: `docker-compose.yml` launches `backend` (port `8000`) and `frontend` (port `3000`) with zero `.env` keys required.

- Volume Separation:

  - `./data:/app/data` persists `workspace.db` outside Git.

  - `hf_cache:/root/.cache/huggingface` caches quantized `faster-whisper` (`small`, `int8`) weights across rebuilds so the repository stays lightweight (<10MB).



[2026-11-28] Phase 2 — Backend State Graph, Phonetic Resolution & Guardrails

- Explicit LangGraph State Machine (`backend/app/graph.py`):

  `IDLE -> LISTENING -> TRANSCRIBING -> PARSING -> CLARIFYING -> CONFIRMING -> COMMITTED`

- Audio Confidence & Noise Guardrail (`backend/app/stt_engine.py`):

  - Combines audio RMS energy estimation with `faster-whisper` `avg_logprob` confidence.

  - Any turn scoring `< 0.65` (or triggered via the UI `"Simulate Noisy Floor"` toggle) aborts task creation, pulses the mic amber, and returns localized feedback (`"Audio wasn't clear—could you repeat that?"`).

- Double Metaphone + RapidFuzz Alias Resolution (`backend/app/resolver.py`):

  - Matches spoken phrases against active users and colloquial aliases (`"intern"`, `"chotu"`, `"rahul bhai"` -> `Rahul Sharma`).

  - Enforces a `0.15` collision window: when two distinct users score within `0.15` (e.g., `Alex M.` vs `Alex R.`), the graph enters `CLARIFYING` (`name_collision`) and renders tap-cards asking `"Which Alex?"`.

- Two-Way Language Persistence (`backend/app/translator.py` & `database.py`):

  - Stores both `original_text` (exact spoken transcript, including Hinglish/Spanglish code-switching) and `translated_text` (`title_en` and `title_local`).

  - Uses a fast deterministic phrase/template translator on CPU so two-way rendering works reliably without memory spikes.

- Defaults & Auto-Commit (`backend/app/graph.py` & `routes/tasks.py`):

  - Omitted deadlines automatically default to `Today, 6:00 PM` (`deadline_is_default = True`, highlighted yellow in the UI).

  - Missing assignees ask `"Who should own this task?"` once via TTS and route to `Unassigned` after 5 seconds of silence.



[2026-11-28] Phase 3 — Plain JS + CSS PWA Frontend & Real-Time Loop

- Tech Choice: Built the frontend with plain JavaScript (`.js`) and plain CSS (`globals.css`) plus `lucide-react` icons in a flat monochrome wireframe layout.

- 16kHz Mono Capture & VAD (`frontend/src/lib/audio.js`):

  - Uses `navigator.mediaDevices.getUserMedia` with `channelCount: 1`, `sampleRate: 16000`, `noiseSuppression: true`, and `echoCancellation: true`.

  - Supports both hold-to-talk (80px bottom PTT button) and continuous RMS Voice Activity Detection (Live Meeting Mode).

- Side-by-Side Single-PC Testing (`frontend/src/lib/api.js`):

  - Stores the active profile in per-tab `sessionStorage` synced with URL query parameters (`?user=manager` and `?user=rahul`) so two browser windows never overwrite each other's session.

- Real-Time Alerts (`/ws/alerts`):

  - Voice completion phrases (e.g., *"Pallet audit is done"*) mark the matching task `COMPLETED` and broadcast a WebSocket event that triggers an in-app banner alert and browser notification on the Manager's window.