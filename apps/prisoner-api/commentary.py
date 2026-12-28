"""
On-Demand / Auto-Triggered AI Post-Match Commentary Router (P1) for Prisoner's Dilemma Simulator.

Provides:
- POST /commentary (mounted behind Caddy as /prisoner/api/commentary)
- Strict digest validation (rejects NaN/Infinity with 400 and >16KB with 413)
- Immutable P2 SQLite cache lookup (cached matches ALWAYS return cached commentary, zero regeneration)
- Dual-layer rate limiting:
  1. Per-IP sliding-window hourly cap: PRISONER_COMMENTARY_RATE_LIMIT_PER_HOUR (default 10)
  2. Global UTC daily cap persisted in SQLite: PRISONER_COMMENTARY_GLOBAL_DAILY_LIMIT (default 300)
- Optional invite-code gate via PRISONER_COMMENTARY_REQUIRE_INVITE (default false)
- Automatic persistence onto existing P2 match records respecting bounded storage caps
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
import time
from collections import defaultdict, deque
from datetime import datetime, timezone
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from gemini_compiler import DEFAULT_GEMINI_MODEL
from matches import (
    ALLOWED_MODES,
    MAX_COMMENTARY_CHARS,
    get_cached_match_commentary,
    get_sqlite_path,
    persist_match_commentary,
)

DEFAULT_COMMENTARY_RATE_LIMIT_PER_HOUR = 10
DEFAULT_COMMENTARY_GLOBAL_DAILY_LIMIT = 300
MAX_DIGEST_BYTES = 16384  # 16 KB
TRUTHY_VALUES = frozenset({"1", "true", "yes", "on"})

COMMENTARY_SYSTEM_PROMPT = """你是囚徒困境模拟赛的高能战报速评官。你会收到一场模拟赛的结构化战报摘要 JSON（含赛制阵容、自定义人格、时间线、turningPoints、loneSurvivors 孤狼苟活、extinctionEvents 灭绝与斩杀者、peakCollapses 冲高崩盘、以及 keyH2H）。

你的任务是写出极度精炼、一眼扫完、有画面感的中文高光要点，总字数严格控制在 150~260 字之间。

【强制输出格式】
【开局】
- <1句≤30字：点明赛制、核心阵容或自定义人格入场看点>

【关键转折】
- 第X代：<≤38字高能短句>
- 第X-Y代：<≤38字高能短句>
（共 3~5 条，严格按时间顺序，优先挑最具戏剧性的真实事件：孤狼苟活多少代及死于谁手、某人格灭绝与谁收割暴涨、撞满环境上限后的清扫、冲高崩盘、自定义人格高光或翻车、锦标赛领跑易主）

【最终复盘】
- <1~2条犀利博弈论金句，每条≤38字，一针见血点出胜负或团灭逻辑>

【严格禁忌】
- 严禁大段散文、教科书式说教、废话铺垫或重复报流水账。
- 严禁输出 Markdown 代码块（```）、加粗星号（**）、JSON 或 HTML 标签。
- 严禁编造摘要中不存在的人格名称、代数或击杀关系；所有数字与因果必须忠实于摘要。
- 直接按上述三段与 `- ` 短句格式输出纯文本。"""

router = APIRouter(tags=["commentary"])

# Layer 1: Sliding-window per-IP hourly rate limiter for live Gemini commentary generations
_commentary_hits: dict[str, deque[float]] = defaultdict(deque)


def _env_int(name: str, default: int, minimum: int = 1) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        val = int(raw)
    except ValueError:
        return default
    return max(minimum, val)


def get_commentary_rate_limit() -> int:
    return _env_int(
        "PRISONER_COMMENTARY_RATE_LIMIT_PER_HOUR",
        DEFAULT_COMMENTARY_RATE_LIMIT_PER_HOUR,
        minimum=1,
    )


def get_commentary_global_daily_limit() -> int:
    return _env_int(
        "PRISONER_COMMENTARY_GLOBAL_DAILY_LIMIT",
        DEFAULT_COMMENTARY_GLOBAL_DAILY_LIMIT,
        minimum=1,
    )


def is_commentary_invite_required() -> bool:
    raw = os.getenv("PRISONER_COMMENTARY_REQUIRE_INVITE", "").strip().lower()
    return raw in TRUTHY_VALUES


def _ensure_daily_usage_table(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS commentary_daily_usage (
            day_utc TEXT PRIMARY KEY,
            count INTEGER NOT NULL
        )
        """
    )


def init_commentary_db() -> None:
    db_path = get_sqlite_path()
    os.makedirs(os.path.dirname(db_path) or ".", exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=15.0)
    try:
        _ensure_daily_usage_table(conn)
        conn.commit()
    finally:
        conn.close()


def reset_commentary_rate_limiter() -> None:
    """Clear in-memory per-IP hits and SQLite daily usage counters (for automated tests)."""
    _commentary_hits.clear()
    db_path = get_sqlite_path()
    if os.path.exists(db_path):
        conn = sqlite3.connect(db_path, timeout=15.0)
        try:
            _ensure_daily_usage_table(conn)
            conn.execute("DELETE FROM commentary_daily_usage")
            conn.commit()
        finally:
            conn.close()


def _client_ip(request: Request) -> str:
    xff = request.headers.get("x-forwarded-for", "")
    if xff:
        return xff.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _check_invite_if_required(invite_code: str | None) -> None:
    if not is_commentary_invite_required():
        return
    expected = os.getenv("PRISONER_INVITE_CODE", "").strip()
    if expected and (invite_code or "").strip() != expected:
        raise HTTPException(
            status_code=403, detail="生成 AI 战报需要有效邀请口令，请联系站长获取。"
        )


def _prune_ip_window(ip: str, now: float) -> deque[float]:
    window = _commentary_hits[ip]
    cutoff = now - 3600.0
    while window and window[0] < cutoff:
        window.popleft()
    return window


def _assert_ip_quota_available(ip: str, limit_per_hour: int) -> None:
    now = time.time()
    window = _prune_ip_window(ip, now)
    if len(window) >= limit_per_hour:
        raise HTTPException(
            status_code=429,
            detail=f"AI 战报解说生成过于频繁（每小时上限 {limit_per_hour} 次），请稍后再试。",
        )


def _record_ip_hit(ip: str) -> None:
    now = time.time()
    window = _prune_ip_window(ip, now)
    window.append(now)


def _reserve_global_daily_quota(daily_limit: int) -> None:
    """
    Atomically check and increment today's UTC global commentary usage in SQLite.
    Raises HTTP 429 without incrementing when daily_limit is reached.
    """
    day_utc = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    db_path = get_sqlite_path()
    os.makedirs(os.path.dirname(db_path) or ".", exist_ok=True)
    conn = sqlite3.connect(db_path, isolation_level=None, timeout=15.0)
    try:
        _ensure_daily_usage_table(conn)
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            "SELECT count FROM commentary_daily_usage WHERE day_utc = ?",
            (day_utc,),
        ).fetchone()
        cur = int(row[0]) if row is not None else 0
        if cur >= daily_limit:
            conn.execute("ROLLBACK")
            raise HTTPException(
                status_code=429,
                detail=(
                    f"今日全站 AI 战报解说额度已用完（每日上限 {daily_limit} 次），"
                    "已保存的历史战报仍可正常查看，明日自动重置。"
                ),
            )
        conn.execute(
            """
            INSERT INTO commentary_daily_usage (day_utc, count)
            VALUES (?, 1)
            ON CONFLICT(day_utc) DO UPDATE SET count = count + 1
            """,
            (day_utc,),
        )
        conn.execute("COMMIT")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()


def _validate_and_serialize_digest(raw_digest: Any) -> str:
    if not isinstance(raw_digest, dict) or not raw_digest:
        raise HTTPException(status_code=400, detail="战报摘要 digest 必须为非空 JSON 对象。")

    mode = raw_digest.get("mode")
    if mode not in ALLOWED_MODES:
        raise HTTPException(
            status_code=400,
            detail="digest.mode 无效，必须为 eco_evolution、round_robin 或 random_matching。",
        )

    lineup = raw_digest.get("lineup")
    if not isinstance(lineup, list) or len(lineup) == 0:
        raise HTTPException(status_code=400, detail="digest.lineup 必须为非空参赛人格数组。")
    if len(lineup) > 30:
        raise HTTPException(status_code=400, detail="digest.lineup 人格数量超出上限（最多 30 种）。")

    for idx, item in enumerate(lineup):
        if not isinstance(item, dict) or not (
            str(item.get("name") or "").strip() or str(item.get("id") or "").strip()
        ):
            raise HTTPException(
                status_code=400, detail=f"digest.lineup[{idx}] 缺少有效的人格名称或 ID。"
            )

    try:
        serialized = json.dumps(
            raw_digest, ensure_ascii=False, separators=(",", ":"), allow_nan=False
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=400, detail="战报摘要包含非法数值（NaN 或 Infinity）。"
        ) from exc

    byte_len = len(serialized.encode("utf-8"))
    if byte_len > MAX_DIGEST_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"战报摘要过大（{byte_len} 字节），超出上限 {MAX_DIGEST_BYTES} 字节。",
        )
    return serialized


def _clean_commentary_text(raw_text: str) -> str:
    text = (raw_text or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z0-9_-]*\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    # Strip stray HTML tags without touching math comparisons like "<0"
    text = re.sub(r"</?[a-zA-Z][^>\n]*>", "", text)
    # Normalize line endings and trim trailing whitespace while preserving bullet newlines
    text = re.sub(r"\r\n?", "\n", text)
    lines = [line.rstrip() for line in text.split("\n")]
    text = "\n".join(lines)
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if len(text) > MAX_COMMENTARY_CHARS:
        text = text[: MAX_COMMENTARY_CHARS - 1].rstrip() + "…"
    return text


async def generate_commentary_with_gemini(digest_json: str) -> tuple[str, str]:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise HTTPException(
            status_code=503,
            detail="服务端尚未配置 GEMINI_API_KEY，暂时无法生成 AI 战报解说。",
        )

    model = os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip() or DEFAULT_GEMINI_MODEL
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

    user_content = (
        "以下是一场囚徒困境模拟赛的结构化战报摘要（JSON）：\n"
        f"{digest_json}\n\n"
        "请严格按【开局】【关键转折】【最终复盘】与 `- ` 短句格式输出精炼高光速评。"
    )

    payload = {
        "systemInstruction": {"parts": [{"text": COMMENTARY_SYSTEM_PROMPT}]},
        "contents": [{"role": "user", "parts": [{"text": user_content}]}],
        "generationConfig": {
            "temperature": 0.6,
            "maxOutputTokens": 600,
        },
    }

    try:
        async with httpx.AsyncClient(timeout=35.0) as client:
            resp = await client.post(url, params={"key": api_key}, json=payload)
    except httpx.TimeoutException as exc:
        raise HTTPException(
            status_code=504, detail="调用 Gemini 生成战报超时，请稍后再试。"
        ) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=502, detail=f"连接 Gemini 服务失败：{exc}"
        ) from exc

    if resp.status_code == 429:
        raise HTTPException(
            status_code=429,
            detail="Gemini 免费额度触发频率限制（429），请等待约 15~30 秒后重试。",
        )
    if resp.status_code >= 400:
        detail = ""
        try:
            err_json = resp.json()
            detail = err_json.get("error", {}).get("message", "")
        except Exception:
            detail = resp.text[:200]
        raise HTTPException(
            status_code=502,
            detail=f"Gemini 服务返回错误 ({resp.status_code})：{detail or '请检查模型或密钥配置'}",
        )

    try:
        data = resp.json()
    except ValueError as exc:
        raise HTTPException(
            status_code=502, detail="Gemini 返回了无法解析的响应数据，请重试。"
        ) from exc

    candidates = data.get("candidates") or []
    if not isinstance(candidates, list) or not candidates:
        raise HTTPException(
            status_code=502, detail="Gemini 未返回战报候选内容，请稍后重试。"
        )

    first = candidates[0] if isinstance(candidates[0], dict) else {}
    content = first.get("content") if isinstance(first.get("content"), dict) else {}
    parts = content.get("parts") or []
    if not isinstance(parts, list):
        parts = []
    raw_text = "".join(p.get("text", "") for p in parts if isinstance(p, dict))
    commentary = _clean_commentary_text(raw_text)
    if not commentary:
        raise HTTPException(
            status_code=502, detail="Gemini 返回了空战报内容，请稍后重试。"
        )

    return commentary, model


class CommentaryRequest(BaseModel):
    digest: dict[str, Any]
    matchId: str | None = None
    forceRegenerate: bool = False  # Ignored: cached match commentary is immutable
    inviteCode: str | None = None


@router.post("/commentary")
async def create_commentary(body: CommentaryRequest, request: Request):
    digest_json = _validate_and_serialize_digest(body.digest)
    clean_match_id = (body.matchId or "").strip()

    # 1. Immutable cache lookup: ALWAYS serve cached commentary if match already has one
    # (zero Gemini call, zero per-IP or global daily quota consumed, even if forceRegenerate=true)
    if clean_match_id:
        cached_text = get_cached_match_commentary(clean_match_id)
        if cached_text:
            return {
                "commentary": cached_text,
                "model": "cached",
                "cached": True,
                "persisted": True,
            }

    # 2. Optional invite gate & API key check before consuming any quota
    _check_invite_if_required(body.inviteCode)
    if not os.getenv("GEMINI_API_KEY", "").strip():
        raise HTTPException(
            status_code=503,
            detail="服务端尚未配置 GEMINI_API_KEY，暂时无法生成 AI 战报解说。",
        )

    # 3. Dual-layer rate limit: check Layer 1 (per-IP hourly), reserve Layer 2 (global UTC daily),
    # then record Layer 1 hit so neither layer leaks quota when the other rejects.
    ip = _client_ip(request)
    _assert_ip_quota_available(ip, get_commentary_rate_limit())
    _reserve_global_daily_quota(get_commentary_global_daily_limit())
    _record_ip_hit(ip)

    # 4. Generate fresh commentary via Gemini
    commentary, model = await generate_commentary_with_gemini(digest_json)

    # 5. Best-effort persist onto existing P2 match record (respecting storage caps)
    persisted = False
    if clean_match_id:
        try:
            persist_match_commentary(clean_match_id, commentary)
            persisted = True
        except HTTPException as exc:
            if exc.status_code not in (404, 413):
                raise
            persisted = False

    return {
        "commentary": commentary,
        "model": model,
        "cached": False,
        "persisted": persisted,
    }
