from datetime import datetime
import os
import aiosqlite
from metaphone import doublemetaphone

DB_PATH = os.getenv("DATABASE_URL", "/app/data/workspace.db")


async def get_db():
    db = await aiosqlite.connect(DB_PATH)
    db.row_factory = aiosqlite.Row
    try:
        yield db
    finally:
        await db.close()


async def _ensure_auth_columns(db: aiosqlite.Connection):
    cur = await db.execute("PRAGMA table_info(users)")
    cols = {row[1] for row in await cur.fetchall()}
    if "username" not in cols:
        await db.execute("ALTER TABLE users ADD COLUMN username TEXT")
    if "password" not in cols:
        await db.execute("ALTER TABLE users ADD COLUMN password TEXT NOT NULL DEFAULT 'password123'")

    # Backfill username for existing seeded users if NULL
    await db.execute("UPDATE users SET username = id WHERE username IS NULL OR username = ''")


async def _ensure_terminated_status_allowed(db: aiosqlite.Connection):
    cur = await db.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tasks'")
    row = await cur.fetchone()
    if row and row[0] and "TERMINATED" not in row[0]:
        await db.executescript(
            """
            PRAGMA foreign_keys=OFF;
            CREATE TABLE tasks_new (
                id TEXT PRIMARY KEY,
                title_en TEXT NOT NULL,
                title_local TEXT NOT NULL,
                original_text TEXT NOT NULL,
                translated_text TEXT NOT NULL,
                source_lang TEXT NOT NULL DEFAULT 'en',
                assignee_id TEXT,
                created_by TEXT NOT NULL,
                deadline TEXT NOT NULL,
                deadline_is_default INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'TERMINATED')),
                confidence REAL NOT NULL DEFAULT 1.0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (assignee_id) REFERENCES users(id) ON DELETE SET NULL
            );
            INSERT INTO tasks_new SELECT * FROM tasks;
            DROP TABLE tasks;
            ALTER TABLE tasks_new RENAME TO tasks;
            PRAGMA foreign_keys=ON;
            """
        )


async def _ensure_comment_translation_columns(db: aiosqlite.Connection):
    cur = await db.execute("PRAGMA table_info(task_comments)")
    cols = {row[1] for row in await cur.fetchall()}
    if "translated_text" not in cols:
        await db.execute("ALTER TABLE task_comments ADD COLUMN translated_text TEXT NOT NULL DEFAULT ''")
    if "target_lang" not in cols:
        await db.execute("ALTER TABLE task_comments ADD COLUMN target_lang TEXT NOT NULL DEFAULT 'en'")


async def init_db():
    db_dir = os.path.dirname(DB_PATH)
    if db_dir:
        os.makedirs(db_dir, exist_ok=True)

    async with aiosqlite.connect(DB_PATH) as db:
        await db.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                username TEXT UNIQUE,
                password TEXT NOT NULL DEFAULT 'password123',
                name TEXT NOT NULL,
                role TEXT NOT NULL CHECK(role IN ('manager', 'worker')),
                preferred_lang TEXT NOT NULL DEFAULT 'en',
                status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'pending')),
                avatar_tag TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS aliases (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id TEXT NOT NULL,
                alias TEXT NOT NULL,
                phonetic_primary TEXT NOT NULL,
                phonetic_secondary TEXT,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS tasks (
                id TEXT PRIMARY KEY,
                title_en TEXT NOT NULL,
                title_local TEXT NOT NULL,
                original_text TEXT NOT NULL,
                translated_text TEXT NOT NULL,
                source_lang TEXT NOT NULL DEFAULT 'en',
                assignee_id TEXT,
                created_by TEXT NOT NULL,
                deadline TEXT NOT NULL,
                deadline_is_default INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'TERMINATED')),
                confidence REAL NOT NULL DEFAULT 1.0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (assignee_id) REFERENCES users(id) ON DELETE SET NULL
            );

            CREATE TABLE IF NOT EXISTS task_comments (
                id TEXT PRIMARY KEY,
                task_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                message TEXT NOT NULL,
                original_text TEXT NOT NULL,
                translated_text TEXT NOT NULL DEFAULT '',
                source_lang TEXT NOT NULL DEFAULT 'en',
                target_lang TEXT NOT NULL DEFAULT 'en',
                created_at TEXT NOT NULL,
                FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS invites (
                code TEXT PRIMARY KEY,
                created_by TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'worker',
                is_used INTEGER NOT NULL DEFAULT 0,
                claimed_by_user_id TEXT,
                created_at TEXT NOT NULL
            );
            """
        )

        await _ensure_auth_columns(db)
        await _ensure_terminated_status_allowed(db)
        await _ensure_comment_translation_columns(db)

        cursor = await db.execute("SELECT COUNT(*) FROM users")
        count = (await cursor.fetchone())[0]
        if count > 0:
            await db.commit()
            return

        now = datetime.now()
        today_6pm = now.replace(hour=18, minute=0, second=0, microsecond=0).strftime("%Y-%m-%d %H:%M")
        iso_now = now.isoformat()

        users = [
            ("manager", "manager", "password123", "Vikram (Manager)", "manager", "en", "active", "VK"),
            ("rahul", "rahul", "password123", "Rahul Sharma", "worker", "hi", "active", "RS"),
            ("alex_m", "alex_m", "password123", "Alex M.", "worker", "en", "active", "AM"),
            ("alex_r", "alex_r", "password123", "Alex R.", "worker", "es", "active", "AR"),
        ]
        await db.executemany(
            "INSERT INTO users (id, username, password, name, role, preferred_lang, status, avatar_tag) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            users,
        )

        raw_aliases = [
            ("manager", "manager"),
            ("manager", "boss"),
            ("manager", "vikram"),
            ("rahul", "rahul"),
            ("rahul", "intern"),
            ("rahul", "chotu"),
            ("rahul", "rahul bhai"),
            ("alex_m", "alex"),
            ("alex_m", "alex m"),
            ("alex_r", "alex"),
            ("alex_r", "alex r"),
        ]
        alias_rows = []
        for uid, term in raw_aliases:
            p1, p2 = doublemetaphone(term)
            alias_rows.append((uid, term.lower(), p1, p2 or ""))

        await db.executemany(
            "INSERT INTO aliases (user_id, alias, phonetic_primary, phonetic_secondary) VALUES (?, ?, ?, ?)",
            alias_rows,
        )

        sample_tasks = [
            (
                "task-101",
                "Complete pallet audit in Bay 4",
                "Bay 4 mein pallet audit poora karein",
                "Rahul ko bolo Bay 4 ka pallet audit khatam kare",
                "Complete pallet audit in Bay 4",
                "hi",
                "rahul",
                "manager",
                today_6pm,
                1,
                "PENDING",
                0.94,
                iso_now,
                iso_now,
            ),
            (
                "task-102",
                "Check API gateway error logs",
                "API gateway error logs check karein",
                "Tell the intern to check logs",
                "Check API gateway error logs",
                "en",
                "rahul",
                "manager",
                today_6pm,
                1,
                "IN_PROGRESS",
                0.91,
                iso_now,
                iso_now,
            ),
            (
                "task-103",
                "Inspect cold storage temperature seal",
                "Revisar el sello de temperatura del cuarto frío",
                "Alex R check cold storage seal",
                "Inspect cold storage temperature seal",
                "en",
                "alex_r",
                "manager",
                today_6pm,
                0,
                "PENDING",
                0.89,
                iso_now,
                iso_now,
            ),
        ]
        await db.executemany(
            """
            INSERT INTO tasks (
                id, title_en, title_local, original_text, translated_text,
                source_lang, assignee_id, created_by, deadline, deadline_is_default,
                status, confidence, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            sample_tasks,
        )

        await db.execute(
            "INSERT INTO invites (code, created_by, role, is_used, created_at) VALUES (?, ?, ?, 0, ?)",
            ("849201", "manager", "worker", iso_now),
        )

        await db.commit()
