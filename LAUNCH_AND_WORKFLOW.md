LAUNCH_AND_WORKFLOW.md — Setup, Schema & Demo Guide



1. One-Command Startup (Zero API Keys Required)

```bash

docker compose up --build

```

- Frontend PWA: `http://localhost:3000`

- Backend FastAPI Docs: `http://localhost:8000/docs`

- Zero-Key Behavior: The app boots straight into the main workspace with no `.env` file and displays `"API key not set — using local fallback"`. On first voice capture, `faster-whisper` (`small`, `int8`) downloads into the persistent `hf_cache` volume and transitions from `"Downloading local STT/translation model..."` to `"Local Voice Engine Ready"`.

- Optional Settings Drawer: Click **Settings** in the top header to enter an optional OpenAI or Gemini API key. Clearing the keys immediately reverts to local CPU execution.



---



2. Complete Repository Tree & File Purposes

```text

voice-task-pwa/

├── docker-compose.yml              # Orchestrates backend + frontend + persistent volumes

├── .gitignore                      # Excludes SQLite DB files, caches, node_modules, .env

├── PROJECT_MEMORY.md               # Chronological architectural & debugging log

├── LAUNCH_AND_WORKFLOW.md          # Setup guide, schema, endpoints & 2-window test steps

├── data/                           # Persistent host mount for SQLite (workspace.db)

├── backend/

│   ├── Dockerfile                  # Python 3.11-slim + ffmpeg/libsndfile + pip install

│   ├── requirements.txt            # FastAPI, faster-whisper, metaphone, rapidfuzz, langgraph

│   └── app/

│       ├── main.py                 # FastAPI app, lifespan DB init, health check, /ws/alerts

│       ├── config.py               # Runtime config & zero-key fallback status manager

│       ├── database.py             # SQLite tables (users, aliases, tasks, invites) + seed data

│       ├── models.py               # Pydantic request/response & LangGraph state schemas

│       ├── stt_engine.py           # faster-whisper int8 STT + <0.65 noise guardrail

│       ├── translator.py           # Language detection, two-way translation & TTS templates

│       ├── resolver.py             # Double Metaphone + RapidFuzz alias & 0.15 collision check

│       ├── graph.py                # LangGraph state graph + 6:00 PM default deadline logic

│       └── routes/

│           ├── voice.py            # POST /api/voice/process (audio upload, text turn, completion)

│           ├── tasks.py            # GET/PATCH /api/tasks, POST /api/tasks/confirm + WS events

│           └── roster.py           # GET /api/roster, aliases, 6-digit invites & approvals

└── frontend/

    ├── Dockerfile                  # Node 20-alpine runner for Next.js

    ├── package.json                # Next.js, React, Lucide icons

    ├── next.config.mjs             # Rewrites /api/* to backend:8000

    ├── public/

    │   ├── manifest.json           # PWA manifest

    │   └── sw.js                   # Offline shell service worker

    └── src/

        ├── app/

        │   ├── globals.css         # Flat monochrome wireframe CSS styles

        │   ├── layout.js           # Root HTML/PWA layout

        │   ├── page.js             # Main workspace (PTT/VAD dock, confirm card, task board)

        │   ├── roster/page.js      # Team Roster, colloquial aliases & invite approval

        │   └── join/page.js        # Worker 6-digit invite code onboarding

        ├── components/

        │   ├── StatusHeader.js     # Fallback banner, Manager/Worker quick links, Live Meeting toggle

        │   ├── VoiceController.js  # 80px bottom PTT button, VAD toggle & Noisy Floor checkbox

        │   ├── ConfirmCard.js      # 4s countdown ring, inline editable chips & collision tap-cards

        │   ├── TaskBoard.js        # Two-way language task feed with inline chip editing

        │   └── SettingsDrawer.js   # Optional API key drawer

        └── lib/

            ├── audio.js            # 16kHz mono Web Audio recorder, WebRTC filters & RMS VAD

            ├── tts.js              # Localized browser speechSynthesis wrapper

            └── api.js              # Fetch client, WebSocket alert listener & sessionStorage user ID

```



---



3. SQLite Database Schema (`./data/workspace.db`)

- `users`: `id`, `name`, `role` (`manager` | `worker`), `preferred_lang` (`en`, `hi`, `mr`, `ta`, `es`), `status` (`active` | `pending`), `avatar_tag`

- `aliases`: `id`, `user_id`, `alias` (e.g., `"intern"`, `"chotu"`, `"rahul bhai"`), `phonetic_primary`, `phonetic_secondary`

- `tasks`: `id`, `title_en`, `title_local`, `original_text`, `translated_text`, `source_lang`, `assignee_id`, `created_by`, `deadline`, `deadline_is_default`, `status` (`PENDING` | `IN_PROGRESS` | `COMPLETED`), `confidence`, `created_at`, `updated_at`

- `invites`: `code` (6-digit), `created_by`, `role`, `is_used`, `claimed_by_user_id`, `created_at`



---



4. Key API & WebSocket Endpoints

- `GET /api/health` — Returns local fallback banner text and STT engine initialization state.

- `POST /api/settings/keys` — Updates optional runtime OpenAI/Gemini API keys.

- `POST /api/voice/process` — Accepts 16kHz WAV audio or text transcript, runs noise guardrail + LangGraph resolution, and returns clarification or 4s confirmation draft.

- `POST /api/tasks/confirm` — Commits or cancels a pending draft session into SQLite and broadcasts `task_created`.

- `GET /api/tasks` & `PATCH /api/tasks/{task_id}` — Lists tasks and supports inline chip edits (`title_en`, `title_local`, `assignee_id`, `deadline`, `status`).

- `GET /api/roster`, `POST /api/roster/aliases`, `POST /api/roster/invites`, `POST /api/roster/invites/claim`, `POST /api/roster/users/{user_id}/approve` — Roster, alias, and invite onboarding endpoints.

- `WS /ws/alerts` — Real-time WebSocket stream pushing `task_created`, `task_updated`, and `task_completed` notifications across windows.



---



5. Two-Window Judge Testing Walkthrough

1. Launch: Run `docker compose up --build` and open `http://localhost:3000/?user=manager` in Window 1.

2. Side-by-Side Worker Window: Click **Open Worker View** in the header (or open `http://localhost:3000/?user=rahul` in Window 2). Both tabs keep independent `sessionStorage` profiles.

3. Colloquial Alias & 4-Second Auto-Commit (Manager Window):

   - Hold the **80px PTT button** (or enter in the voice turn bar): *"Tell the intern to check server logs"*.

   - `"intern"` resolves to **Rahul Sharma**, deadline defaults to **Today, 6:00 PM** (highlighted yellow), TTS speaks confirmation, and the 4-second countdown commits the task automatically (or say *"Confirm"* / click **Confirm Now**).

4. Two-Way Language Display (Worker Window):

   - Look at Window 2 (`rahul`, set to `hi`): the newly created task renders in Hindi while displaying both the original spoken phrase and translated text.

5. Double Metaphone Collision (`0.15` Threshold):

   - In Manager Window, say: *"Assign inventory recount to Alex"*.

   - Because `Alex M.` and `Alex R.` score within `0.15`, two tap-cards appear asking **"Which Alex?"**. Tap one to proceed to confirmation.

6. Noisy Floor Guardrail:

   - Check **Simulate Noisy Floor** in the bottom dock and trigger a voice turn. Confidence drops below `0.65`, the mic pulses amber, and TTS announces: *"Audio wasn't clear—could you repeat that?"*.

7. Voice Completion & Live Manager Alert:

   - In Window 2 (Worker), say: *"Pallet audit is done"*.

   - The task updates to `COMPLETED` and immediately triggers an in-app bell alert + browser notification on Window 1 (Manager) via `/ws/alerts`.

8. 6-Digit Invite Onboarding:

   - Open **Team Roster** in Manager view, click **Generate Invite Code** (or use pre-seeded `849201`), open `/join` in a new tab, submit a worker name, and approve the pending worker back in **Team Roster**.