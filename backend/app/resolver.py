import re
from metaphone import doublemetaphone
from rapidfuzz import fuzz
import aiosqlite
from app.config import config_manager
from app.models import CandidateUser


ROLE_KEYWORDS = {"intern", "chotu", "boss", "manager"}


def _phonetic_similarity(a: str, b: str) -> float:
    p1_a, p2_a = doublemetaphone(a)
    p1_b, p2_b = doublemetaphone(b)

    codes_a = {c for c in (p1_a, p2_a) if c}
    codes_b = {c for c in (p1_b, p2_b) if c}

    phonetic_hit = 1.0 if (codes_a and codes_b and (codes_a & codes_b)) else 0.0
    fuzzy_score = fuzz.token_sort_ratio(a.lower(), b.lower()) / 100.0
    return round(0.55 * phonetic_hit + 0.45 * fuzzy_score, 4)


async def find_assignee_candidates(db: aiosqlite.Connection, text: str) -> tuple[list[CandidateUser], bool]:
    """
    Returns (candidates, has_collision).
    A collision occurs when the top two distinct users score within `collision_threshold` (0.15).
    """
    query = (
        """
        SELECT a.user_id, a.alias, u.name, u.role, u.preferred_lang
        FROM aliases a
        JOIN users u ON u.id = a.user_id
        WHERE u.status = 'active'
        """
    )
    cursor = await db.execute(query)
    rows = await cursor.fetchall()

    cleaned_text = re.sub(r"[^\w\s]", " ", text.lower()).strip()
    all_tokens = cleaned_text.split()
    tokens = [t for t in all_tokens if len(t) > 1]
    ngrams = set(tokens)
    for i in range(len(all_tokens) - 1):
        ngrams.add(f"{all_tokens[i]} {all_tokens[i + 1]}")

    best_by_user: dict[str, CandidateUser] = {}

    for row in rows:
        alias = row["alias"].lower().strip()
        if not alias:
            continue

        # Direct whole-word/phrase match; multi-word aliases (e.g. "alex r") outrank 1-word matches
        direct_match = bool(re.search(rf"\b{re.escape(alias)}\b", cleaned_text)) or (alias in ngrams)
        if direct_match:
            best_phrase_score = 1.0 if len(alias.split()) >= 2 else 0.82
        else:
            best_phrase_score = 0.0
            for phrase in ngrams:
                score = min(0.80, _phonetic_similarity(alias, phrase))
                if score > best_phrase_score:
                    best_phrase_score = score

        # Require reasonable relevance unless exact/phonetic match is strong
        if best_phrase_score < 0.58 and not direct_match:
            continue

        candidate = CandidateUser(
            user_id=row["user_id"],
            name=row["name"],
            role=row["role"],
            preferred_lang=row["preferred_lang"],
            matched_alias=row["alias"],
            score=round(best_phrase_score, 3),
        )

        existing = best_by_user.get(row["user_id"])
        if existing is None or candidate.score > existing.score:
            best_by_user[row["user_id"]] = candidate

    ranked = sorted(best_by_user.values(), key=lambda c: c.score, reverse=True)
    if not ranked:
        return [], False

    collision_window = config_manager.settings.collision_threshold  # 0.15
    has_collision = False

    if len(ranked) >= 2:
        top_score = ranked[0].score
        second_score = ranked[1].score
        if (top_score - second_score) <= collision_window:
            has_collision = True
            # Keep candidates within the collision window (plus top 2 minimum)
            colliding = [c for c in ranked if (top_score - c.score) <= collision_window]
            return colliding[:3], True

    return [ranked[0]], False