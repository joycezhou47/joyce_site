"""
FastAPI + SQLite Backend for Custom Prisoner Personas.
Mounted behind Caddy at /prisoner/api/* (stripping /prisoner/api prefix).
"""

from __future__ import annotations

import json
import os
import secrets
import sqlite3
import time
from collections import defaultdict, deque
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from blueprint import (
    BlueprintValidationError,
    run_audition,
    validate_and_normalize_blueprint,
)
from commentary import init_commentary_db, router as commentary_router
from gemini_compiler import (
    DEFAULT_GEMINI_MODEL,
    GeminiCompileError,
    compile_persona_with_gemini,
)
from matches import init_matches_db, router as matches_router

SQLITE_PATH = os.getenv("SQLITE_PATH", "/app/data/prisoner.sqlite3")
INVITE_CODE = os.getenv("PRISONER_INVITE_CODE", "").strip()
ADMIN_KEY = os.getenv("PRISONER_ADMIN_KEY", "").strip()
RATE_LIMIT_PER_HOUR = max(1, int(os.getenv("PRISONER_RATE_LIMIT_PER_HOUR", "20")))

app = FastAPI(title="Prisoner's Dilemma Custom Persona API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

app.include_router(matches_router)
app.include_router(commentary_router)

# Simple sliding-window per-IP rate limiter for LLM compile calls
_compile_hits: dict[str, deque[float]] = defaultdict(deque)


@contextmanager
def get_db():
    os.makedirs(os.path.dirname(SQLITE_PATH) or ".", exist_ok=True)
    conn = sqlite3.connect(SQLITE_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db():
    with get_db() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS custom_personas (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                author TEXT NOT NULL,
                tag TEXT NOT NULL,
                summary TEXT NOT NULL,
                prompt TEXT NOT NULL,
                blueprint_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
    init_matches_db()
    init_commentary_db()


init_db()


def _client_ip(request: Request) -> str:
    xff = request.headers.get("x-forwarded-for", "")
    if xff:
        return xff.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _check_invite(code: str | None):
    if INVITE_CODE and (code or "").strip() != INVITE_CODE:
        raise HTTPException(status_code=403, detail="邀请口令不正确，请联系站长获取口令。")


def _check_rate_limit(ip: str):
    now = time.time()
    window = _compile_hits[ip]
    cutoff = now - 3600.0
    while window and window[0] < cutoff:
        window.popleft()
    if len(window) >= RATE_LIMIT_PER_HOUR:
        raise HTTPException(
            status_code=429,
            detail=f"编译频率过高（每小时上限 {RATE_LIMIT_PER_HOUR} 次），请稍后再试。",
        )
    window.append(now)


def _row_to_persona(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "author": row["author"],
        "tag": row["tag"],
        "summary": row["summary"],
        "prompt": row["prompt"],
        "blueprint": json.loads(row["blueprint_json"]),
        "createdAt": row["created_at"],
    }


class CompileRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=24)
    author: str = Field(..., min_length=1, max_length=20)
    prompt: str = Field(..., min_length=4, max_length=600)
    inviteCode: str | None = None
    lang: str | None = None


class PublishRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=24)
    author: str = Field(..., min_length=1, max_length=20)
    prompt: str = Field(..., min_length=4, max_length=600)
    blueprint: dict[str, Any]
    inviteCode: str | None = None


@app.get("/health")
def health():
    return {
        "status": "ok",
        "geminiConfigured": bool(os.getenv("GEMINI_API_KEY", "").strip()),
        "inviteRequired": bool(INVITE_CODE),
        "model": os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip() or DEFAULT_GEMINI_MODEL,
    }


@app.get("/personas")
def list_personas():
    with get_db() as conn:
        rows = conn.execute(
            "SELECT id, name, author, tag, summary, prompt, blueprint_json, created_at "
            "FROM custom_personas ORDER BY created_at DESC LIMIT 200"
        ).fetchall()
    return {"personas": [_row_to_persona(r) for r in rows]}


@app.post("/personas/compile")
async def compile_persona(body: CompileRequest, request: Request):
    _check_invite(body.inviteCode)
    _check_rate_limit(_client_ip(request))

    name = body.name.strip()
    prompt = body.prompt.strip()
    if not name or not prompt:
        raise HTTPException(status_code=400, detail="请填写人格名称和策略描述。")

    try:
        blueprint, warnings = await compile_persona_with_gemini(
            name=name, prompt=prompt, lang=body.lang
        )
    except GeminiCompileError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    audition = run_audition(blueprint)
    return {
        "blueprint": blueprint,
        "audition": audition,
        "warnings": warnings,
    }


@app.post("/personas", status_code=201)
def publish_persona(body: PublishRequest):
    _check_invite(body.inviteCode)

    name = body.name.strip()
    author = body.author.strip()
    prompt = body.prompt.strip()
    if not name or not author or not prompt:
        raise HTTPException(status_code=400, detail="昵称、人格名称和描述均不能为空。")

    try:
        blueprint = validate_and_normalize_blueprint(body.blueprint)
    except BlueprintValidationError as exc:
        raise HTTPException(status_code=400, detail=f"策略规则校验失败：{exc}") from exc

    persona_id = f"custom_{secrets.token_hex(5)}"
    created_at = datetime.now(timezone.utc).isoformat()
    summary = blueprint["summary"] or prompt[:80]
    tag = blueprint["tag"] or "社区自创"

    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO custom_personas (id, name, author, tag, summary, prompt, blueprint_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                persona_id,
                name,
                author,
                tag,
                summary,
                prompt,
                json.dumps(blueprint, ensure_ascii=False),
                created_at,
            ),
        )

    return {
        "persona": {
            "id": persona_id,
            "name": name,
            "author": author,
            "tag": tag,
            "summary": summary,
            "prompt": prompt,
            "blueprint": blueprint,
            "createdAt": created_at,
        }
    }


@app.delete("/personas/{persona_id}")
def delete_persona(persona_id: str, x_admin_key: str | None = Header(default=None)):
    if not ADMIN_KEY:
        raise HTTPException(status_code=403, detail="未配置管理员密钥。")
    if (x_admin_key or "").strip() != ADMIN_KEY:
        raise HTTPException(status_code=403, detail="管理员密钥错误。")

    with get_db() as conn:
        cur = conn.execute("DELETE FROM custom_personas WHERE id = ?", (persona_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="未找到该人格。")
    return {"deleted": persona_id}
