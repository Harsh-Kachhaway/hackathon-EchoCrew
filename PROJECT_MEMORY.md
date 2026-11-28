# PROJECT_MEMORY.md

## Purpose
Living log of architecture choices, state graph behavior, local AI fallbacks, and runtime fixes for the Voice Task PWA.

## Entries

### [2026-11-28] Step 1 & Step 2 — Skeleton & Zero-Key Docker Setup
- Initialized folder structure separating persistent SQLite data (`./data`) and cached model weights (`hf_cache`) from source code.
- Configured `docker-compose.yml` to boot without `.env` API keys, defaulting to `faster-whisper` (`small`, `int8`) on CPU.

### [2026-11-28] Step 3 — SQLite Schema & Seed Roster
- Defined `users`, `aliases`, `tasks`, and `invites` tables in `backend/app/database.py`.
- Pre-computed Double Metaphone primary and secondary keys for aliases (`"intern"`, `"chotu"`, `"rahul bhai"`, `"alex m"`, `"alex r"`) so collision testing (`Alex M.` vs `Alex R.`) works out of the box.
- Stored both `original_text` and `translated_text` (`title_en` and `title_local`) on tasks to support two-way language views.