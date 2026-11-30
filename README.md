# EchoCrew — Multilingual Voice Task Workspace

EchoCrew is a full-stack Progressive Web App (PWA) for assigning, translating, and tracking tasks across multilingual teams. A manager can speak or type instructions once—even in mixed languages or compound sentences—and the system splits the work into individual tasks, resolves nicknames or partial names, translates each task into the assigned employee's preferred language, and updates all open sessions in real time.

The application runs with a single Docker Compose command and boots straight to its main login screen even when no `.env` file or API keys are present.

---

## Table of Contents

1. [Quick Start](#quick-start)
2. [Test Accounts](#test-accounts)
3. [Environment Variables and API Providers](#environment-variables-and-api-providers)
4. [How the System Works](#how-the-system-works)
5. [Role Separation (Manager vs. Employee)](#role-separation-manager-vs-employee)
6. [Two-Way Task Chat](#two-way-task-chat)
7. [Database Schema](#database-schema)
8. [API and WebSocket Endpoints](#api-and-websocket-endpoints)
9. [Project Structure](#project-structure)

---

## Quick Start

### Prerequisites

Before running EchoCrew on a fresh machine, make sure you have:

- **Docker** with **Docker Compose v2** installed and running (Docker Desktop on Windows/macOS, or Docker Engine + Compose plugin on Linux)
- **Git** to clone or download the repository
- **Internet connection** for the first-time Docker build (to pull base images and install Python/Node packages)
- **Available local ports:** `3000` (frontend) and `8000` (backend)
- **A modern web browser** (Chrome, Edge, or Firefox) opened on `http://localhost:3000` (microphone recording requires `localhost` or HTTPS)
- **Optional:** An API key for a supported LLM and/or Speech-to-Text provider in `.env`

### Start with Docker Compose (Recommended)

```bash
docker compose up --build
```

**Expected Startup Time:**

- **First-time fresh build:** About **3 to 4 minutes** (observed ~190s to build both images cleanly without cache, plus downloading base layers depending on your internet speed).
- **Container creation and launch:** About **1 to 2 seconds** after images are built.
- **Subsequent restarts (`docker compose up`):** A few seconds using cached images.

- **Web App (Login & Workspace):** `http://localhost:3000`
- **Backend API & Swagger Docs:** `http://localhost:8000/docs`
- **Health Check:** `http://localhost:8000/api/health`

No `.env` file is required to start the containers. If `.env` is missing or keys are blank, the application starts normally in local test mode and displays dismissible `"LLM key not set"` and `"STT key not set"` corner notifications in the workspace.

### Optional `.env` Setup for Cloud LLM and Speech-to-Text

Copy the example file and add one or more API keys:

```bash
cp .env.example .env
```

After updating `.env`, recreate the containers so Docker loads the new environment variables:

```bash
docker compose up --build -d
```

---

## Test Accounts

The home page (`/`) is a role-based login screen with pre-filled tester accounts. Separate browser windows or tabs maintain independent sessions using per-tab `sessionStorage`.

| Role | Name | Username | Password | Preferred Language | Spoken Nicknames / Aliases |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Manager | Vikram (Manager) | `manager` | `password123` | English (`en`) | `manager`, `boss`, `vikram` |
| Employee | Rahul Sharma | `rahul` | `password123` | Hindi (`hi`) | `rahul`, `intern`, `chotu`, `rahul bhai` |
| Employee | Priya Patil | `priya` | `password123` | Marathi (`mr`) | `priya`, `priya tai`, `lead` |
| Employee | Alex M. | `alex_m` | `password123` | English (`en`) | `alex`, `alex m` |
| Employee | Alex R. | `alex_r` | `password123` | Spanish (`es`) | `alex`, `alex r` |

- **New Employee Onboarding:** Visit `/join`, enter the pre-seeded 6-digit invite code `849201` (or generate a new one in **Team & Invites** as a manager), choose a preferred language (`en`, `hi`, `mr`, `ta`, `es`), and approve the pending employee from `/roster`.

---

## Environment Variables and API Providers

API keys are read strictly from `.env` / environment variables on the backend. There is no runtime key input in the user interface, and `.env` is ignored by Git (`.gitignore`) while `.env.example` is tracked with empty placeholder variables.

### Supported Variables

| Variable | Purpose | Default / Notes |
| :--- | :--- | :--- |
| `LLM_API_KEY` | Universal LLM key | Auto-detects Groq (`gsk_`), OpenRouter (`sk-or-`), Gemini (`AIza`), or OpenAI (`sk-`) |
| `LLM_BASE_URL` | Custom OpenAI-compatible chat endpoint | Optional override for `LLM_API_KEY` |
| `LLM_MODEL` | Explicit model ID for `LLM_API_KEY` | Optional; auto-discovered if omitted |
| `GROQ_API_KEY` | Groq Cloud LLM + Whisper STT | Powers both chat completions and `whisper-large-v3-turbo` STT |
| `GROQ_MODEL` | Groq chat model ID | `auto` (queries `/models` to pick the best available model on your key) |
| `GEMINI_API_KEY` | Google Gemini API key | Uses Gemini OpenAI-compatible endpoint (`gemini-2.5-flash`) |
| `OPENAI_API_KEY` | OpenAI API key | Uses `gpt-4o-mini` for LLM and `whisper-1` for STT |
| `OPENROUTER_API_KEY` | OpenRouter API key | Uses `OPENROUTER_MODEL` |
| `OPENROUTER_MODEL` | OpenRouter model ID | `openrouter/free` |
| `SARVAM_API_KEY` | Sarvam AI Speech-to-Text key | Used for Indian-language audio transcription |
| `DATABASE_URL` | SQLite file path | `/app/data/workspace.db` |
| `NEXT_PUBLIC_API_URL` | Browser-facing backend URL | `http://localhost:8000` |
| `INTERNAL_API_URL` | Next.js server rewrite target | `http://backend:8000` |

### Provider Behavior

- **Universal Provider Chain (`backend/app/llm_client.py`):** Configured LLM keys are tried in order (`LLM_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`). If a key is configured and the provider returns an API error (for example `429` rate limits), the backend returns the provider error directly instead of hiding it behind a silent fallback.
- **Zero-Key Mode:** When no LLM key is set, the backend uses deterministic rule-based parsing (`local_format_voice_turn_json`) and phrase translation (`backend/app/translator.py`) so the UI remains testable.
- **Cloud STT vs. Browser Fallback (`backend/app/stt_engine.py` & `frontend/src/lib/audio.js`):**
  - When `GROQ_API_KEY`, `OPENAI_API_KEY`, or `SARVAM_API_KEY` is set, the browser captures mono audio via Web Audio API, downsamples it to 16 kHz PCM WAV, and uploads it to the backend for Cloud STT transcription.
  - When no STT key is set, the backend does not download local Whisper or HuggingFace weights; instead, the browser falls back to the browser's built-in `SpeechRecognition` API (or typed input) and shows the `"STT key not set"` corner notice.

---

## How the System Works

### 1. Voice and Text Task Capture Pipeline

1. **Input:** The manager speaks using the bottom microphone button (click to start/stop, or hold-and-release) or types a command into the input bar.
2. **Immediate Feedback:** The UI immediately displays what was heard (`"Preparing & translating assignment..."`) while the backend processes the request.
3. **JSON Formatting, Task Splitting & Translation:** A single-pass LLM prompt in `backend/app/llm_client.py` parses intent (`create_task`, `complete_task`, or `clarify`), divides compound sentences into separate tasks (for example, assigning one part to Rahul and another to Alex R.), extracts deadlines, and translates each task into the target employee's `preferred_lang`.
4. **Phonetic Alias & Collision Resolution (`backend/app/resolver.py`):**
   - Matches spoken names and colloquial aliases (`"intern"`, `"chotu"`, `"rahul bhai"`) using Double Metaphone and RapidFuzz token matching.
   - Multi-word exact aliases (`"alex r"`) outrank single-word partial matches (`"alex"`).
   - If two distinct employees score within the `0.15` collision threshold (for example, saying only `"Alex"` when both `Alex M.` and `Alex R.` exist), the LangGraph workflow (`backend/app/graph.py`) enters `CLARIFYING` and displays selection cards.
   - If no assignee is detected, it asks `"Who should own this task?"` and lists active team members.
5. **Default Deadline & 10-Second Auto-Assign:**
   - If no time is mentioned in the command, the deadline defaults to `Today, 6:00 PM` (highlighted in amber).
   - Once ready (`CONFIRMING`), a 10-second countdown starts (`Auto-assigning in 10s`). The manager can edit any chip (which pauses the timer), click **Assign Now**, click **Cancel**, or let the timer auto-assign after 10 seconds.

### 2. Multilingual Voice Completion

Employees can mark their assigned tasks complete by clicking **Mark Completed** or by speaking/typing a completion phrase in English, Hindi, Marathi, Tamil, or Spanish—such as `"Pallet audit is done"`, `"Bay 4 ho gaya"`, or `"task jhala"`. The backend matches words against both `title_en` and `title_local` on the employee's active tasks, sets the status to `COMPLETED`, and broadcasts a WebSocket alert to the manager.

---

## Role Separation (Manager vs. Employee)

Permissions are enforced in both the UI and FastAPI endpoints (`user_id` role checks):

- **Manager Capabilities:**
  - View all team tasks across every employee.
  - Filter between **New & Active Tasks** (`PENDING`, `IN_PROGRESS`) and **Completed & Terminated** (`COMPLETED`, `TERMINATED`).
  - Create single or divided multi-tasks via voice or text.
  - Inline-edit task title, `To:` assignee, and due time, or click **Terminate** to cancel an active task.
  - Toggle **Meeting Mode** (continuous Voice Activity Detection).
  - Manage team members, spoken nicknames/aliases, and 6-digit invite approvals on `/roster`.
- **Employee Capabilities:**
  - View only tasks assigned to them (`WHERE assignee_id = ?`), displayed prominently in their preferred language (`title_local`) with the English title and original spoken quote underneath.
  - View `From: <Manager> -> To: <Employee>` attribution.
  - Mark their own tasks completed or reopen them (via click or voice), and view closed tasks clearly marked as **Completed** or **Terminated**.
  - Cannot create/assign tasks, edit deadlines/assignees, terminate tasks, or access `/roster`.
- **Account Switching:** There is no in-header user switcher; changing accounts requires clicking **Sign Out** and logging in on `/`.

---

## Two-Way Task Chat

Every task card includes a **Chat** drawer (`frontend/src/components/TaskComments.js`) for direct manager-to-employee communication on that task:

- Supports both typed messages and a dedicated per-task **voice mic button**.
- On submission (`POST /api/tasks/{task_id}/comments`), the backend translates the message into the other party's preferred language (`Manager <-> Employee`)—including Romanized Hindi/Marathi phrases like `"Bay 4 task jhala sir"`—and stores both `message` and `translated_text`.
- Receivers see the translated message prominently with the original text shown underneath; senders see their original message along with the translated preview.
- New messages broadcast immediately across open tabs via `/ws/alerts`.

---

## Database Schema

Data is stored persistently in SQLite at `./data/workspace.db` (`backend/app/database.py`):

- **`users`:** `id`, `username`, `password`, `name`, `role` (`manager` | `worker`), `preferred_lang`, `status` (`active` | `pending`), `avatar_tag`
- **`aliases`:** `id`, `user_id`, `alias`, `phonetic_primary`, `phonetic_secondary`
- **`tasks`:** `id`, `title_en`, `title_local`, `original_text`, `translated_text`, `source_lang`, `assignee_id`, `created_by`, `deadline`, `deadline_is_default`, `status` (`PENDING` | `IN_PROGRESS` | `COMPLETED` | `TERMINATED`), `confidence`, `created_at`, `updated_at`
- **`task_comments`:** `id`, `task_id`, `user_id`, `message`, `original_text`, `translated_text`, `source_lang`, `target_lang`, `created_at`
- **`invites`:** `code`, `created_by`, `role`, `is_used`, `claimed_by_user_id`, `created_at`

---

## API and WebSocket Endpoints

| Method & Path | Description |
| :--- | :--- |
| `GET /api/health` | Returns LLM/STT key status, active provider/model info, and engine readiness |
| `GET /api/auth/demo-accounts` | Lists active seeded accounts for the login screen |
| `POST /api/auth/login` | Authenticates `username`, `password`, and `role` |
| `POST /api/voice/format-json` | Formats and splits a transcript into structured task JSON |
| `POST /api/voice/process` | Processes uploaded WAV audio or text transcript through the LangGraph pipeline |
| `POST /api/tasks/confirm` | Commits (or cancels) pending primary and divided task drafts |
| `GET /api/tasks` | Lists all tasks (managers) or assigned tasks only (employees via `user_id`) |
| `PATCH /api/tasks/{task_id}` | Updates task status (`COMPLETED`, `TERMINATED`, `PENDING`), title, assignee, or deadline |
| `GET /api/tasks/{task_id}/comments` | Lists chronological chat messages for a task |
| `POST /api/tasks/{task_id}/comments` | Posts a text or voice chat comment and translates it for the recipient |
| `GET /api/roster` | Lists team members, aliases, and invite codes |
| `POST /api/roster/aliases` | Adds a colloquial alias and computes its Double Metaphone codes |
| `POST /api/roster/invites` | Generates a 6-digit employee invite code |
| `POST /api/roster/invites/claim` | Claims an invite code and creates a pending employee account |
| `POST /api/roster/users/{user_id}/approve` | Approves a pending employee account |
| `WS /ws/alerts` | Streams `task_created`, `task_updated`, `task_completed`, `task_terminated`, and `comment_created` events |

---

## Project Structure

```text
hackathon/
├── docker-compose.yml              # Orchestrates backend (8000) and frontend (3000)
├── .env.example                    # Environment variable template (tracked in Git)
├── .gitignore                      # Ignores .env, caches, node_modules, build artifacts
├── data/                           # Host mount for SQLite database (workspace.db)
├── backend/
│   ├── Dockerfile                  # Python 3.11-slim + ffmpeg/libsndfile
│   ├── requirements.txt            # FastAPI, LangGraph, RapidFuzz, Metaphone, httpx, aiosqlite
│   └── app/
│       ├── main.py                 # FastAPI app, lifespan DB init, auth, health, /ws/alerts
│       ├── config.py               # Strict .env config manager & provider auto-detection
│       ├── database.py             # SQLite schema, safe migrations, and seed data
│       ├── models.py               # Pydantic request/response schemas
│       ├── llm_client.py           # Universal provider-agnostic LLM formatter & translator
│       ├── stt_engine.py           # Cloud STT client (Groq Whisper, OpenAI Whisper, Sarvam)
│       ├── translator.py           # Zero-key local translation fallback & TTS templates
│       ├── resolver.py             # Double Metaphone + RapidFuzz alias & collision resolver
│       ├── graph.py                # LangGraph task resolution & deadline state machine
│       └── routes/
│           ├── voice.py            # /api/voice/format-json and /api/voice/process
│           ├── tasks.py            # /api/tasks CRUD, terminate, voice completion & comments
│           └── roster.py           # /api/roster aliases & 6-digit invite onboarding
└── frontend/
    ├── Dockerfile                  # Node 20-alpine Next.js dev server
    ├── package.json                # Next.js 16, React 19, lucide-react
    ├── next.config.mjs             # Rewrites /api/* to backend:8000
    ├── public/
    │   ├── manifest.json           # PWA manifest
    │   └── sw.js                   # Service worker
    └── src/
        ├── app/
        │   ├── globals.css         # Application styling
        │   ├── layout.js           # Root HTML & PWA metadata
        │   ├── page.js             # Role-based Login home page
        │   ├── workspace/page.js   # Manager & Employee workspace + corner toast notices
        │   ├── roster/page.js      # Manager-only team & invite management
        │   └── join/page.js        # Employee 6-digit invite onboarding
        ├── components/
        │   ├── StatusHeader.js     # Role-scoped header & session sign-out
        │   ├── VoiceController.js  # Microphone capture, audio meter, and text turn input
        │   ├── ConfirmCard.js      # Loading preview, clarification cards, 10s auto-assign
        │   ├── TaskBoard.js        # Active/Completed tabs, From->To chips, Terminate, Chat toggle
        │   └── TaskComments.js     # Per-task two-way translated chat with voice mic
        └── lib/
            ├── api.js              # Fetch client, WebSocket listener & sessionStorage helpers
            ├── audio.js            # 16 kHz mono WAV recorder + SpeechRecognition workaround
            └── tts.js              # Browser speechSynthesis audio reply helper
```

