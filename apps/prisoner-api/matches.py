"""
Match Persistence & Share-by-ID Router (P2) for Prisoner's Dilemma Simulator.

Provides:
- SQLite `matches` table with deterministic replay recipe snapshots
- Strict payload validation (config + custom persona blueprints via blueprint.py)
- Configurable per-match byte cap, max match count, and max total byte cap
- Atomic FIFO eviction inside SQLite transactions (BEGIN IMMEDIATE)
- Per-IP sliding-window write rate limiting on POST /matches
- Clean P1 commentary hook via PATCH /matches/{match_id}/commentary
- Admin-protected DELETE /matches/{match_id}
"""

from __future__ import annotations

import json
import math
import os
import re
import secrets
import sqlite3
import time
from collections import defaultdict, deque
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Header, HTTPException, Query, Request
from pydantic import BaseModel, Field

from blueprint import BlueprintValidationError, validate_and_normalize_blueprint

DEFAULT_SQLITE_PATH = "/app/data/prisoner.sqlite3"
DEFAULT_MAX_MATCH_BYTES = 65536  # 64 KB
DEFAULT_MAX_MATCHES = 500
DEFAULT_MAX_MATCHES_TOTAL_BYTES = 16777216  # 16 MB
DEFAULT_MATCH_RATE_LIMIT_PER_HOUR = 60
MAX_COMMENTARY_CHARS = 8000

BUILTIN_STRATEGY_IDS = frozenset(
    {
        "always_cooperate",
        "always_defect",
        "tit_for_tat",
        "grim_trigger",
        "random",
    }
)
ALLOWED_MODES = frozenset({"eco_evolution", "round_robin", "random_matching"})
ID_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"
MATCH_ID_LEN = 9
MATCH_ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,32}$")
STRATEGY_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{3,8}$")

router = APIRouter(tags=["matches"])

# Sliding-window per-IP rate limiter for POST /matches
_match_write_hits: dict[str, deque[float]] = defaultdict(deque)


def _env_int(name: str, default: int, minimum: int = 1) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        val = int(raw)
    except ValueError:
        return default
    return max(minimum, val)


def get_sqlite_path() -> str:
    return os.getenv("SQLITE_PATH", "").strip() or DEFAULT_SQLITE_PATH


def get_admin_key() -> str:
    return os.getenv("PRISONER_ADMIN_KEY", "").strip()


def get_storage_limits() -> dict[str, int]:
    return {
        "max_match_bytes": _env_int("PRISONER_MAX_MATCH_BYTES", DEFAULT_MAX_MATCH_BYTES, minimum=1),
        "max_matches": _env_int("PRISONER_MAX_MATCHES", DEFAULT_MAX_MATCHES, minimum=1),
        "max_total_bytes": _env_int(
            "PRISONER_MAX_MATCHES_TOTAL_BYTES", DEFAULT_MAX_MATCHES_TOTAL_BYTES, minimum=1
        ),
        "rate_limit_per_hour": _env_int(
            "PRISONER_MATCH_RATE_LIMIT_PER_HOUR", DEFAULT_MATCH_RATE_LIMIT_PER_HOUR, minimum=1
        ),
    }


def reset_rate_limiter() -> None:
    """Clear in-memory write rate-limit buckets (useful in automated tests)."""
    _match_write_hits.clear()


def _ensure_matches_table(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS matches (
            id TEXT PRIMARY KEY,
            created_at TEXT NOT NULL,
            config_json TEXT NOT NULL,
            personas_snapshot_json TEXT NOT NULL,
            summary_json TEXT NOT NULL,
            ai_commentary TEXT,
            payload_bytes INTEGER NOT NULL
        )
        """
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_matches_created_at ON matches (created_at)"
    )


@contextmanager
def get_matches_db(transactional: bool = False):
    """
    Open SQLite connection for matches operations.
    When `transactional=True`, uses isolation_level=None and executes `BEGIN IMMEDIATE`
    so eviction + insert/update execute atomically without writer races.
    """
    db_path = get_sqlite_path()
    os.makedirs(os.path.dirname(db_path) or ".", exist_ok=True)
    if transactional:
        conn = sqlite3.connect(db_path, isolation_level=None, timeout=15.0)
    else:
        conn = sqlite3.connect(db_path, timeout=15.0)
    conn.row_factory = sqlite3.Row
    try:
        _ensure_matches_table(conn)
        if transactional:
            conn.execute("BEGIN IMMEDIATE")
        yield conn
        if transactional:
            conn.execute("COMMIT")
        else:
            conn.commit()
    except Exception:
        if transactional and conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()


def init_matches_db() -> None:
    with get_matches_db(transactional=False):
        pass


def _client_ip(request: Request) -> str:
    xff = request.headers.get("x-forwarded-for", "")
    if xff:
        return xff.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _check_match_write_rate_limit(ip: str, limit_per_hour: int) -> None:
    now = time.time()
    window = _match_write_hits[ip]
    cutoff = now - 3600.0
    while window and window[0] < cutoff:
        window.popleft()
    if len(window) >= limit_per_hour:
        raise HTTPException(
            status_code=429,
            detail=f"保存对局频率过高（每小时上限 {limit_per_hour} 次），请稍后再试。",
        )
    window.append(now)


def _compact_json(obj: Any) -> str:
    try:
        return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    except ValueError as exc:
        raise HTTPException(
            status_code=400, detail="请求数据包含非有限数值（NaN 或 Infinity）。"
        ) from exc


def compute_payload_bytes(
    config_json: str,
    personas_snapshot_json: str,
    summary_json: str,
    ai_commentary: str | None = None,
) -> int:
    total = (
        len(config_json.encode("utf-8"))
        + len(personas_snapshot_json.encode("utf-8"))
        + len(summary_json.encode("utf-8"))
    )
    if ai_commentary:
        total += len(ai_commentary.encode("utf-8"))
    return total


def _generate_unique_match_id(conn: sqlite3.Connection) -> str:
    for _ in range(16):
        candidate = "".join(secrets.choice(ID_ALPHABET) for _ in range(MATCH_ID_LEN))
        exists = conn.execute("SELECT 1 FROM matches WHERE id = ?", (candidate,)).fetchone()
        if exists is None:
            return candidate
    raise HTTPException(status_code=500, detail="无法生成唯一对局 ID，请重试。")


def _storage_stats(conn: sqlite3.Connection, limits: dict[str, int]) -> dict[str, int]:
    row = conn.execute(
        "SELECT COUNT(*) AS cnt, COALESCE(SUM(payload_bytes), 0) AS total_bytes FROM matches"
    ).fetchone()
    return {
        "count": int(row["cnt"]),
        "maxCount": limits["max_matches"],
        "totalBytes": int(row["total_bytes"]),
        "maxTotalBytes": limits["max_total_bytes"],
    }


def _is_int(val: Any) -> bool:
    return isinstance(val, int) and not isinstance(val, bool)


def _is_number(val: Any) -> bool:
    return isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(val)


def _validate_and_normalize_config(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise HTTPException(status_code=400, detail="对局配置 config 必须为 JSON 对象。")

    schema_version = raw.get("schemaVersion", 1)
    if not _is_int(schema_version) or schema_version != 1:
        raise HTTPException(status_code=400, detail="不支持的对局配置版本 schemaVersion（仅支持 1）。")

    mode = raw.get("mode")
    if mode not in ALLOWED_MODES:
        raise HTTPException(
            status_code=400,
            detail="无效的玩法模式 mode，必须为 eco_evolution、round_robin 或 random_matching。",
        )

    macro_rounds = raw.get("macroRounds")
    if not _is_int(macro_rounds) or macro_rounds < 1 or macro_rounds > 200:
        raise HTTPException(status_code=400, detail="macroRounds 必须为 1 到 200 之间的整数。")

    sub_rounds = raw.get("subRounds")
    if not _is_int(sub_rounds) or sub_rounds < 1 or sub_rounds > 100:
        raise HTTPException(status_code=400, detail="subRounds 必须为 1 到 100 之间的整数。")

    seed = raw.get("seed")
    if not _is_int(seed) or seed < 0 or seed > 4294967295:
        raise HTTPException(status_code=400, detail="seed 必须为 0 到 4294967295 之间的整数。")

    raw_counts = raw.get("counts")
    if not isinstance(raw_counts, dict) or not raw_counts:
        raise HTTPException(status_code=400, detail="counts 必须为非空的人格人数映射。")
    if len(raw_counts) > 100:
        raise HTTPException(status_code=400, detail="counts 键数量超出上限（最多 100 项）。")

    counts: dict[str, int] = {}
    total_prisoners = 0
    for sid, cnt in raw_counts.items():
        if not isinstance(sid, str) or not STRATEGY_ID_RE.match(sid):
            raise HTTPException(status_code=400, detail=f"非法的人格 ID：{sid!r}。")
        if not _is_int(cnt) or cnt < 0 or cnt > 120:
            raise HTTPException(status_code=400, detail=f"人格 {sid} 的人数必须为 0 到 120 之间的整数。")
        if cnt > 0:
            counts[sid] = cnt
            total_prisoners += cnt

    if total_prisoners < 2 or total_prisoners > 120:
        raise HTTPException(status_code=400, detail="参战囚徒总数必须在 2 到 120 人之间。")

    if len(counts) > 30:
        raise HTTPException(status_code=400, detail="单场对局最多支持 30 种人格。")

    eco_clean: dict[str, Any] | None = None
    raw_eco = raw.get("eco")
    if mode == "eco_evolution":
        if raw_eco is None:
            raw_eco = {}
        if not isinstance(raw_eco, dict):
            raise HTTPException(status_code=400, detail="生态演化战的 eco 参数必须为对象。")

        upkeep = raw_eco.get("upkeepCost", 2.0)
        if not _is_number(upkeep) or upkeep < 0.0 or upkeep > 5.0:
            raise HTTPException(status_code=400, detail="eco.upkeepCost 必须在 0.0 到 5.0 之间。")

        max_pop = raw_eco.get("maxPopulation", 90)
        if not _is_int(max_pop) or max_pop < 4 or max_pop > 200:
            raise HTTPException(status_code=400, detail="eco.maxPopulation 必须为 4 到 200 之间的整数。")

        init_energy = raw_eco.get("initialEnergy", 50)
        if not _is_number(init_energy) or init_energy < 1 or init_energy > 500:
            raise HTTPException(status_code=400, detail="eco.initialEnergy 必须在 1 到 500 之间。")

        kill_th = raw_eco.get("killThreshold", 0)
        if not _is_number(kill_th) or kill_th < -100 or kill_th > 100:
            raise HTTPException(status_code=400, detail="eco.killThreshold 必须在 -100 到 100 之间。")

        repro_th = raw_eco.get("reproThreshold", 100)
        if not _is_number(repro_th) or repro_th < 10 or repro_th > 1000:
            raise HTTPException(status_code=400, detail="eco.reproThreshold 必须在 10 到 1000 之间。")

        eco_clean = {
            "initialEnergy": round(float(init_energy), 2),
            "upkeepCost": round(float(upkeep), 2),
            "killThreshold": round(float(kill_th), 2),
            "reproThreshold": round(float(repro_th), 2),
            "maxPopulation": max_pop,
        }
    elif raw_eco is not None and not isinstance(raw_eco, dict):
        raise HTTPException(status_code=400, detail="eco 参数必须为对象或 null。")

    active_ids = list(counts.keys())

    # Optional deterministic ordering & palette slot preservation
    def _clean_order(field_name: str) -> list[str]:
        val = raw.get(field_name)
        if val is None:
            return active_ids.copy()
        if not isinstance(val, list):
            raise HTTPException(status_code=400, detail=f"{field_name} 必须为字符串数组。")
        seen: set[str] = set()
        ordered: list[str] = []
        for item in val:
            if not isinstance(item, str):
                raise HTTPException(status_code=400, detail=f"{field_name} 中包含非法元素。")
            if item in counts and item not in seen:
                ordered.append(item)
                seen.add(item)
        for sid in active_ids:
            if sid not in seen:
                ordered.append(sid)
        return ordered

    pool_order = _clean_order("poolOrder")
    strategy_order = _clean_order("strategyOrder")

    color_slots: dict[str, int] = {}
    raw_slots = raw.get("colorSlots")
    if raw_slots is not None:
        if not isinstance(raw_slots, dict):
            raise HTTPException(status_code=400, detail="colorSlots 必须为映射对象。")
        for sid, slot in raw_slots.items():
            if sid in counts:
                if not _is_int(slot) or slot < 0 or slot > 64:
                    raise HTTPException(status_code=400, detail=f"colorSlots[{sid}] 必须为 0 到 64 之间的整数。")
                color_slots[sid] = slot

    normalized: dict[str, Any] = {
        "schemaVersion": 1,
        "mode": mode,
        "macroRounds": macro_rounds,
        "subRounds": sub_rounds,
        "eco": eco_clean,
        "counts": counts,
        "seed": seed,
        "poolOrder": pool_order,
        "strategyOrder": strategy_order,
    }
    if color_slots:
        normalized["colorSlots"] = color_slots
    return normalized


def _validate_and_normalize_personas_snapshot(
    raw_snapshots: Any, counts: dict[str, int]
) -> list[dict[str, Any]]:
    if raw_snapshots is None:
        raw_snapshots = []
    if not isinstance(raw_snapshots, list):
        raise HTTPException(status_code=400, detail="personasSnapshot 必须为数组。")
    if len(raw_snapshots) > 30:
        raise HTTPException(status_code=400, detail="personasSnapshot 数量超出上限（最多 30 个）。")

    cleaned: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for idx, item in enumerate(raw_snapshots):
        if not isinstance(item, dict):
            raise HTTPException(status_code=400, detail=f"personasSnapshot[{idx}] 必须为对象。")

        pid = item.get("id")
        if not isinstance(pid, str) or not STRATEGY_ID_RE.match(pid):
            raise HTTPException(status_code=400, detail=f"自定义人格快照缺少合法的 id：{pid!r}。")
        if pid in BUILTIN_STRATEGY_IDS:
            raise HTTPException(status_code=400, detail=f"内置经典人格 {pid} 无需也不允许覆盖快照。")
        if pid not in counts:
            # Drop unused persona snapshots so unreferenced blueprints cannot pad stored matches
            continue
        if pid in seen_ids:
            continue

        name = str(item.get("name") or "").strip()[:32]
        if not name:
            raise HTTPException(status_code=400, detail=f"自定义人格 {pid} 缺少名称 name。")

        author = str(item.get("author") or "匿名").strip()[:32] or "匿名"
        prompt = str(item.get("prompt") or "").strip()[:600]

        try:
            blueprint = validate_and_normalize_blueprint(item.get("blueprint"))
        except BlueprintValidationError as exc:
            raise HTTPException(
                status_code=400,
                detail=f"自定义人格 {pid} 规则蓝图校验失败：{exc}",
            ) from exc

        tag = str(item.get("tag") or blueprint.get("tag") or "社区自创").strip()[:16] or "社区自创"
        summary = str(item.get("summary") or blueprint.get("summary") or prompt[:80]).strip()[:160]
        created_at = item.get("createdAt")
        if created_at is not None and not isinstance(created_at, str):
            created_at = None
        elif isinstance(created_at, str):
            created_at = created_at.strip()[:48] or None

        cleaned.append(
            {
                "id": pid,
                "name": name,
                "author": author,
                "tag": tag,
                "summary": summary,
                "prompt": prompt,
                "blueprint": blueprint,
                "createdAt": created_at,
            }
        )
        seen_ids.add(pid)

    # Every custom strategy participating in counts MUST have a snapshot so replay never breaks
    missing_custom = [
        sid for sid in counts if sid not in BUILTIN_STRATEGY_IDS and sid not in seen_ids
    ]
    if missing_custom:
        raise HTTPException(
            status_code=400,
            detail=f"缺少参战自定义人格快照：{', '.join(missing_custom)}，无法保证历史回放完整性。",
        )

    return cleaned


def _validate_and_normalize_summary(
    raw: Any, config: dict[str, Any]
) -> dict[str, Any]:
    if raw is None:
        raw = {}
    if not isinstance(raw, dict):
        raise HTTPException(status_code=400, detail="summary 必须为 JSON 对象。")

    mode = config["mode"]
    total_prisoners = sum(config["counts"].values())

    macro_rounds = raw.get("macroRounds", config["macroRounds"])
    if not _is_int(macro_rounds) or macro_rounds < 0 or macro_rounds > 200:
        macro_rounds = config["macroRounds"]

    sub_rounds = raw.get("subRounds", config["subRounds"])
    if not _is_int(sub_rounds) or sub_rounds < 1 or sub_rounds > 100:
        sub_rounds = config["subRounds"]

    coop_rate = raw.get("coopRate", 0.0)
    if not _is_number(coop_rate):
        coop_rate = 0.0
    coop_rate = round(max(0.0, min(1.0, float(coop_rate))), 4)

    final_pop = raw.get("finalPopulation")
    if final_pop is not None:
        if not _is_int(final_pop) or final_pop < 0 or final_pop > 500:
            final_pop = None

    raw_participants = raw.get("participants", [])
    if not isinstance(raw_participants, list):
        raise HTTPException(status_code=400, detail="summary.participants 必须为数组。")

    def _clean_color(val: Any) -> str:
        s = str(val or "").strip()
        return s if HEX_COLOR_RE.match(s) else ""

    participants: list[dict[str, Any]] = []
    for item in raw_participants[:30]:
        if not isinstance(item, dict):
            continue
        pid = str(item.get("id") or "").strip()[:64]
        pname = str(item.get("name") or pid).strip()[:32]
        if not pid and not pname:
            continue
        raw_init_c = item.get("initialCount")
        p_entry: dict[str, Any] = {
            "id": pid,
            "name": pname,
            "color": _clean_color(item.get("color")),
            "initialCount": int(raw_init_c) if _is_int(raw_init_c) and raw_init_c >= 0 else 0,
        }
        raw_final_c = item.get("finalCount")
        if _is_int(raw_final_c) and raw_final_c >= 0:
            p_entry["finalCount"] = int(raw_final_c)
        if _is_number(item.get("avgScore")):
            p_entry["avgScore"] = round(float(item["avgScore"]), 2)
        if isinstance(item.get("survived"), bool):
            p_entry["survived"] = item["survived"]
        participants.append(p_entry)

    clean: dict[str, Any] = {
        "mode": mode,
        "verdictTitle": str(raw.get("verdictTitle") or "").strip()[:80],
        "verdictType": str(raw.get("verdictType") or "").strip()[:32],
        "winnerName": str(raw.get("winnerName") or "").strip()[:40],
        "winnerColor": _clean_color(raw.get("winnerColor")),
        "winnerDetail": str(raw.get("winnerDetail") or "").strip()[:120],
        "totalPrisoners": total_prisoners,
        "macroRounds": macro_rounds,
        "subRounds": sub_rounds,
        "coopRate": coop_rate,
        "participants": participants,
    }
    if final_pop is not None:
        clean["finalPopulation"] = final_pop
    return clean


class SaveMatchRequest(BaseModel):
    config: dict[str, Any]
    personasSnapshot: list[dict[str, Any]] = Field(default_factory=list)
    summary: dict[str, Any] = Field(default_factory=dict)
    aiCommentary: str | None = None


class PatchCommentaryRequest(BaseModel):
    aiCommentary: str


@router.post("/matches", status_code=201)
def create_match(body: SaveMatchRequest, request: Request):
    limits = get_storage_limits()
    _check_match_write_rate_limit(_client_ip(request), limits["rate_limit_per_hour"])

    config = _validate_and_normalize_config(body.config)
    personas_snapshot = _validate_and_normalize_personas_snapshot(
        body.personasSnapshot, config["counts"]
    )
    summary = _validate_and_normalize_summary(body.summary, config)

    config_json = _compact_json(config)
    personas_snapshot_json = _compact_json(personas_snapshot)
    summary_json = _compact_json(summary)

    initial_commentary: str | None = None
    if body.aiCommentary is not None:
        stripped = body.aiCommentary.strip()
        if stripped:
            if len(stripped) > MAX_COMMENTARY_CHARS:
                raise HTTPException(
                    status_code=413,
                    detail=f"AI 解说内容过长（{len(stripped)} 字符），超出上限 {MAX_COMMENTARY_CHARS} 字符。",
                )
            initial_commentary = stripped

    payload_bytes = compute_payload_bytes(
        config_json, personas_snapshot_json, summary_json, initial_commentary
    )

    # Reject oversized payload BEFORE touching or evicting any existing matches
    if payload_bytes > limits["max_match_bytes"]:
        raise HTTPException(
            status_code=413,
            detail=(
                f"单场对局数据过大（{payload_bytes} 字节），超出单场上限 "
                f"{limits['max_match_bytes']} 字节，无法保存。"
            ),
        )
    if payload_bytes > limits["max_total_bytes"]:
        raise HTTPException(
            status_code=413,
            detail=(
                f"单场对局数据过大（{payload_bytes} 字节），超出总存储上限 "
                f"{limits['max_total_bytes']} 字节，无法保存。"
            ),
        )

    created_at = datetime.now(timezone.utc).isoformat()
    evicted_count = 0

    with get_matches_db(transactional=True) as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS cnt, COALESCE(SUM(payload_bytes), 0) AS total_bytes FROM matches"
        ).fetchone()
        cur_count = int(row["cnt"])
        cur_bytes = int(row["total_bytes"])

        if (
            cur_count + 1 > limits["max_matches"]
            or cur_bytes + payload_bytes > limits["max_total_bytes"]
        ):
            oldest_rows = conn.execute(
                "SELECT id, payload_bytes FROM matches ORDER BY created_at ASC, rowid ASC"
            ).fetchall()
            to_evict: list[str] = []
            for old in oldest_rows:
                if (
                    cur_count - len(to_evict) + 1 <= limits["max_matches"]
                    and cur_bytes + payload_bytes <= limits["max_total_bytes"]
                ):
                    break
                to_evict.append(old["id"])
                cur_bytes -= int(old["payload_bytes"])

            if to_evict:
                placeholders = ",".join("?" for _ in to_evict)
                conn.execute(f"DELETE FROM matches WHERE id IN ({placeholders})", to_evict)
                evicted_count = len(to_evict)

        match_id = _generate_unique_match_id(conn)
        conn.execute(
            """
            INSERT INTO matches (
                id, created_at, config_json, personas_snapshot_json,
                summary_json, ai_commentary, payload_bytes
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                match_id,
                created_at,
                config_json,
                personas_snapshot_json,
                summary_json,
                initial_commentary,
                payload_bytes,
            ),
        )
        storage = _storage_stats(conn, limits)

    return {
        "matchId": match_id,
        "createdAt": created_at,
        "summary": summary,
        "evictedCount": evicted_count,
        "storage": storage,
    }


@router.get("/matches")
def list_matches(limit: int = Query(default=30)):
    clamped_limit = max(1, min(100, limit))
    limits = get_storage_limits()

    with get_matches_db(transactional=False) as conn:
        rows = conn.execute(
            """
            SELECT id, created_at, summary_json, ai_commentary
            FROM matches
            ORDER BY created_at DESC, rowid DESC
            LIMIT ?
            """,
            (clamped_limit,),
        ).fetchall()
        storage = _storage_stats(conn, limits)

    matches = [
        {
            "id": r["id"],
            "createdAt": r["created_at"],
            "summary": json.loads(r["summary_json"]),
            "hasCommentary": bool(r["ai_commentary"]),
        }
        for r in rows
    ]
    return {"matches": matches, "storage": storage}


@router.get("/matches/{match_id}")
def get_match(match_id: str):
    clean_id = match_id.strip()
    if not MATCH_ID_RE.match(clean_id):
        raise HTTPException(status_code=404, detail="未找到该对局记录，ID 格式无效或对局已被清理。")

    with get_matches_db(transactional=False) as conn:
        row = conn.execute(
            """
            SELECT id, created_at, config_json, personas_snapshot_json,
                   summary_json, ai_commentary
            FROM matches
            WHERE id = ?
            """,
            (clean_id,),
        ).fetchone()

    if row is None:
        raise HTTPException(status_code=404, detail="未找到该对局记录，可能因存储轮转已被清理或 ID 不存在。")

    return {
        "match": {
            "id": row["id"],
            "createdAt": row["created_at"],
            "config": json.loads(row["config_json"]),
            "personasSnapshot": json.loads(row["personas_snapshot_json"]),
            "summary": json.loads(row["summary_json"]),
            "aiCommentary": row["ai_commentary"],
        }
    }


def get_cached_match_commentary(match_id: str) -> str | None:
    """Return non-empty cached ai_commentary for match_id, or None if absent."""
    clean_id = (match_id or "").strip()
    if not MATCH_ID_RE.match(clean_id):
        return None
    with get_matches_db(transactional=False) as conn:
        row = conn.execute(
            "SELECT ai_commentary FROM matches WHERE id = ?",
            (clean_id,),
        ).fetchone()
    if row is None:
        return None
    text = (row["ai_commentary"] or "").strip()
    return text or None


def persist_match_commentary(match_id: str, raw_commentary: str) -> dict[str, Any]:
    """
    Atomically persist ai_commentary on an existing match, updating payload_bytes
    and evicting oldest OTHER matches if needed to respect storage caps.
    Never evicts the target match itself.
    """
    clean_id = (match_id or "").strip()
    if not MATCH_ID_RE.match(clean_id):
        raise HTTPException(status_code=404, detail="未找到该对局记录。")

    commentary = (raw_commentary or "").strip()
    if not commentary:
        raise HTTPException(status_code=400, detail="AI 解说内容不能为空。")
    if len(commentary) > MAX_COMMENTARY_CHARS:
        raise HTTPException(
            status_code=413,
            detail=f"AI 解说内容过长（{len(commentary)} 字符），超出上限 {MAX_COMMENTARY_CHARS} 字符。",
        )

    limits = get_storage_limits()
    evicted_count = 0

    with get_matches_db(transactional=True) as conn:
        row = conn.execute(
            """
            SELECT config_json, personas_snapshot_json, summary_json, payload_bytes
            FROM matches
            WHERE id = ?
            """,
            (clean_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="未找到该对局记录，无法保存 AI 解说。")

        old_bytes = int(row["payload_bytes"])
        new_bytes = compute_payload_bytes(
            row["config_json"],
            row["personas_snapshot_json"],
            row["summary_json"],
            commentary,
        )

        # Reject oversized combined payload without evicting anything
        if new_bytes > limits["max_match_bytes"]:
            raise HTTPException(
                status_code=413,
                detail=(
                    f"写入 AI 解说后该对局总大小（{new_bytes} 字节）超出单场上限 "
                    f"{limits['max_match_bytes']} 字节。"
                ),
            )
        if new_bytes > limits["max_total_bytes"]:
            raise HTTPException(
                status_code=413,
                detail=(
                    f"写入 AI 解说后该对局总大小（{new_bytes} 字节）超出总存储上限 "
                    f"{limits['max_total_bytes']} 字节。"
                ),
            )

        delta = new_bytes - old_bytes
        if delta > 0:
            total_row = conn.execute(
                "SELECT COALESCE(SUM(payload_bytes), 0) AS total_bytes FROM matches"
            ).fetchone()
            cur_bytes = int(total_row["total_bytes"])

            if cur_bytes + delta > limits["max_total_bytes"]:
                # Evict oldest OTHER matches only — never evict the target match itself
                other_rows = conn.execute(
                    """
                    SELECT id, payload_bytes
                    FROM matches
                    WHERE id != ?
                    ORDER BY created_at ASC, rowid ASC
                    """,
                    (clean_id,),
                ).fetchall()
                to_evict: list[str] = []
                for old in other_rows:
                    if cur_bytes + delta <= limits["max_total_bytes"]:
                        break
                    to_evict.append(old["id"])
                    cur_bytes -= int(old["payload_bytes"])

                if to_evict:
                    placeholders = ",".join("?" for _ in to_evict)
                    conn.execute(f"DELETE FROM matches WHERE id IN ({placeholders})", to_evict)
                    evicted_count = len(to_evict)

        conn.execute(
            "UPDATE matches SET ai_commentary = ?, payload_bytes = ? WHERE id = ?",
            (commentary, new_bytes, clean_id),
        )
        storage = _storage_stats(conn, limits)

    return {
        "matchId": clean_id,
        "aiCommentary": commentary,
        "evictedCount": evicted_count,
        "storage": storage,
    }


@router.patch("/matches/{match_id}/commentary")
def patch_match_commentary(match_id: str, body: PatchCommentaryRequest):
    return persist_match_commentary(match_id, body.aiCommentary)


@router.delete("/matches/{match_id}")
def delete_match(match_id: str, x_admin_key: str | None = Header(default=None)):
    admin_key = get_admin_key()
    if not admin_key:
        raise HTTPException(status_code=403, detail="未配置管理员密钥。")
    if (x_admin_key or "").strip() != admin_key:
        raise HTTPException(status_code=403, detail="管理员密钥错误。")

    clean_id = match_id.strip()
    if not MATCH_ID_RE.match(clean_id):
        raise HTTPException(status_code=404, detail="未找到该对局记录。")

    limits = get_storage_limits()
    with get_matches_db(transactional=True) as conn:
        cur = conn.execute("DELETE FROM matches WHERE id = ?", (clean_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="未找到该对局记录。")
        storage = _storage_stats(conn, limits)

    return {"deleted": clean_id, "storage": storage}
