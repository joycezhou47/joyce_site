"""
Comprehensive unit and integration tests for P1 On-Demand AI Commentary (`commentary.py`)
and its P2 SQLite match cache integration.
"""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

API_DIR = Path(__file__).resolve().parent.parent
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

_BOOTSTRAP_DIR = tempfile.mkdtemp(prefix="prisoner_commentary_test_")
os.environ.setdefault("SQLITE_PATH", str(Path(_BOOTSTRAP_DIR) / "bootstrap.sqlite3"))

import commentary  # noqa: E402
import main  # noqa: E402
import matches  # noqa: E402


def _sample_digest(mode: str = "eco_evolution") -> dict[str, Any]:
    return {
        "mode": mode,
        "isEco": mode == "eco_evolution",
        "macroRounds": 65,
        "subRounds": 10,
        "totalPlays": 2100,
        "initialPrisoners": 18,
        "finalPrisoners": 60 if mode == "eco_evolution" else 18,
        "coopRate": {"overall": 0.71, "early": 0.42, "late": 0.94},
        "eco": (
            {
                "upkeepCost": 2.0,
                "maxPopulation": 90,
                "totalBirths": 55,
                "totalDeaths": 13,
                "verdictType": "order",
                "verdictTitle": "以牙还牙稳住秩序",
                "endedReason": "completed",
                "extinctionMacroRound": None,
            }
            if mode == "eco_evolution"
            else None
        ),
        "lineup": [
            {
                "id": "tit_for_tat",
                "name": "以牙还牙",
                "isCustom": False,
                "tag": "镜像反制",
                "summary": "首回合合作，之后模仿对手上一手",
                "rank": 1,
                "initialCount": 6,
                "finalCount": 42,
                "avgScore": 280.5,
                "avgPerPlay": 2.85,
                "coopRate": 0.88,
            },
            {
                "id": "always_defect",
                "name": "永远背叛",
                "isCustom": False,
                "tag": "冷血掠夺",
                "summary": "永远选择背叛",
                "rank": 2,
                "initialCount": 6,
                "finalCount": 0,
                "avgScore": 95.0,
                "avgPerPlay": 1.6,
                "coopRate": 0.0,
                "extinctMacroRound": 14,
            },
        ],
        "timeline": [
            {"round": 0, "totalAlive": 18, "coopRate": None},
            {"round": 14, "totalAlive": 12, "coopRate": 0.45},
            {"round": 65, "totalAlive": 60, "coopRate": 0.71},
        ],
        "turningPoints": [
            {"type": "extinction", "strategy": "永远背叛", "round": 14},
            {"type": "peak_population", "round": 65, "population": 60, "hitCap": False},
        ],
        "loneSurvivors": [
            {
                "strategy": "随机应变",
                "startRound": 37,
                "endRound": 45,
                "durationRounds": 8,
                "fate": "extinct",
                "killedBy": "冷酷触发",
            }
        ],
        "extinctionEvents": [
            {
                "strategy": "永远背叛",
                "round": 14,
                "killedBy": "以牙还牙",
                "scoreSelf": 10,
                "scoreOpp": 10,
                "postExtinctionGainer": "以牙还牙(+18)",
            }
        ],
        "peakCollapses": [
            {
                "strategy": "永远背叛",
                "peakCount": 15,
                "peakRound": 17,
                "finalCount": 1,
            }
        ],
        "keyH2H": [
            {
                "a": "以牙还牙",
                "b": "永远背叛",
                "aAvg": 0.9,
                "bAvg": 1.4,
                "matches": 12,
                "ccPct": 0,
                "ddPct": 90,
            }
        ],
    }


def _sample_match_payload(seed: int = 101, ai_commentary: str | None = None) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "config": {
            "schemaVersion": 1,
            "mode": "eco_evolution",
            "macroRounds": 65,
            "subRounds": 10,
            "eco": {
                "initialEnergy": 50,
                "upkeepCost": 2.0,
                "killThreshold": 0,
                "reproThreshold": 100,
                "maxPopulation": 90,
            },
            "counts": {
                "always_cooperate": 6,
                "always_defect": 6,
                "tit_for_tat": 6,
            },
            "seed": seed,
        },
        "personasSnapshot": [],
        "summary": {
            "mode": "eco_evolution",
            "verdictTitle": "以牙还牙稳住秩序",
            "totalPrisoners": 18,
            "finalPopulation": 60,
            "macroRounds": 65,
            "subRounds": 10,
            "coopRate": 0.71,
            "participants": [],
        },
    }
    if ai_commentary is not None:
        payload["aiCommentary"] = ai_commentary
    return payload


class _MockResponse:
    def __init__(self, status_code: int = 200, json_data: dict[str, Any] | None = None, text: str = ""):
        self.status_code = status_code
        self._json_data = json_data
        self.text = text

    def json(self) -> dict[str, Any]:
        if self._json_data is None:
            raise ValueError("not json")
        return self._json_data


def _mock_gemini(monkeypatch: pytest.MonkeyPatch, handler):
    calls: list[dict[str, Any]] = []

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def post(self, url: str, params: dict[str, Any] | None = None, json: Any = None):
            calls.append({"url": url, "params": params, "json": json})
            return handler(len(calls), url, params, json)

    monkeypatch.setattr(commentary.httpx, "AsyncClient", _FakeAsyncClient)
    return calls


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    db_file = tmp_path / "test_commentary.sqlite3"
    monkeypatch.setenv("SQLITE_PATH", str(db_file))
    monkeypatch.setenv("GEMINI_API_KEY", "test-gemini-key")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
    monkeypatch.setenv("PRISONER_COMMENTARY_RATE_LIMIT_PER_HOUR", "10")
    monkeypatch.setenv("PRISONER_COMMENTARY_GLOBAL_DAILY_LIMIT", "300")
    monkeypatch.setenv("PRISONER_COMMENTARY_REQUIRE_INVITE", "false")
    monkeypatch.delenv("PRISONER_INVITE_CODE", raising=False)
    monkeypatch.setenv("PRISONER_MAX_MATCH_BYTES", "65536")
    monkeypatch.setenv("PRISONER_MAX_MATCHES", "500")
    monkeypatch.setenv("PRISONER_MAX_MATCHES_TOTAL_BYTES", "16777216")
    monkeypatch.setenv("PRISONER_MATCH_RATE_LIMIT_PER_HOUR", "60")
    matches.init_matches_db()
    commentary.init_commentary_db()
    commentary.reset_commentary_rate_limiter()
    matches.reset_rate_limiter()
    return TestClient(main.app)


def test_generate_commentary_success_and_fence_stripping(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    import json

    sample_json = (
        "```json\n"
        + json.dumps(
            {
                "zh": (
                    "【开局】\n"
                    "- 五族生态混战开场，能量 <= 0 即淘汰。\n\n"
                    "【关键转折】\n"
                    "- 第 14 代：<b>永远背叛</b>被以牙还牙拖死。<script>alert(1)</script>\n"
                    "- 第 37-45 代：**随机应变**孤身苟活 8 代后死于冷酷触发。\n\n"
                    "【最终复盘】\n"
                    "- 反制策略抱团吃下合作红利，彻底清场。"
                ),
                "en": (
                    "[Opening]\n"
                    "- 5-clan ecosystem kicks off with energy <= 0 elimination.\n\n"
                    "[Turning Points]\n"
                    "- Gen 14: <b>Always Defect</b> starved out by Tit-for-Tat.<script>x</script>\n"
                    "- Gen 37-45: **Random** survived solo for 8 gens before falling to Grim Trigger.\n\n"
                    "[Final Verdict]\n"
                    "- Reciprocal strategies captured cooperation dividends and cleared the board."
                ),
            },
            ensure_ascii=False,
        )
        + "\n```"
    )
    calls = _mock_gemini(
        monkeypatch,
        lambda n, url, params, payload: _MockResponse(
            200,
            {"candidates": [{"content": {"parts": [{"text": sample_json}]}}]},
        ),
    )

    resp = client.post("/commentary", json={"digest": _sample_digest()})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["cached"] is False
    assert body["persisted"] is False
    assert body["model"] == "gemini-3.5-flash-lite"
    assert not body["commentary"].startswith("```")
    assert "<b>" not in body["commentary"]
    assert "<script>" not in body["commentary"]
    assert "**" not in body["commentary"]
    assert "<= 0" in body["commentary"]
    assert "【开局】\n- " in body["commentary"]
    assert "【关键转折】\n- 第 14 代：" in body["commentary"]
    assert "【最终复盘】\n- " in body["commentary"]
    assert body["commentaryByLang"]["zh"] == body["commentary"]
    en_text = body["commentaryByLang"]["en"]
    assert "[Opening]\n- " in en_text
    assert "[Turning Points]\n- Gen 14:" in en_text
    assert "[Final Verdict]\n- " in en_text
    assert "<b>" not in en_text and "<script>" not in en_text and "**" not in en_text
    assert "<= 0" in en_text
    assert len(calls) == 1
    assert calls[0]["json"]["generationConfig"]["maxOutputTokens"] == 1400
    assert calls[0]["json"]["generationConfig"]["responseMimeType"] == "application/json"


def test_digest_validation_nan_and_oversized_413(client: TestClient):
    # Invalid mode -> 400
    bad_mode = _sample_digest()
    bad_mode["mode"] = "invalid"
    assert client.post("/commentary", json={"digest": bad_mode}).status_code == 400

    # Empty lineup -> 400
    empty_lineup = _sample_digest()
    empty_lineup["lineup"] = []
    assert client.post("/commentary", json={"digest": empty_lineup}).status_code == 400

    # NaN / Infinity in raw JSON -> 400
    raw_nan = (
        '{"digest":{"mode":"eco_evolution","lineup":[{"id":"tit_for_tat","name":"以牙还牙"}],'
        '"coopRate":{"overall":NaN}}}'
    )
    r_nan = client.post("/commentary", content=raw_nan, headers={"Content-Type": "application/json"})
    assert r_nan.status_code == 400

    # Oversized digest (> 16384 UTF-8 bytes) -> 413
    huge_digest = _sample_digest()
    huge_digest["extraPad"] = "战" * 6000  # 18000 UTF-8 bytes
    r_huge = client.post("/commentary", json={"digest": huge_digest})
    assert r_huge.status_code == 413


def test_p2_cache_is_immutable_and_skips_gemini_and_quotas(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    import json

    # Tighten both per-IP and global daily limits to 1 to prove cached hits burn neither
    monkeypatch.setenv("PRISONER_COMMENTARY_RATE_LIMIT_PER_HOUR", "1")
    monkeypatch.setenv("PRISONER_COMMENTARY_GLOBAL_DAILY_LIMIT", "1")

    calls = _mock_gemini(
        monkeypatch,
        lambda n, url, params, payload: _MockResponse(
            200,
            {
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {
                                    "text": json.dumps(
                                        {
                                            "zh": f"【开局】\n- 第 {n} 版 AI 战报解说。",
                                            "en": f"[Opening]\n- Version {n} AI match commentary.",
                                        },
                                        ensure_ascii=False,
                                    )
                                }
                            ]
                        }
                    }
                ]
            },
        ),
    )

    # Save a P2 match first
    m_resp = client.post("/matches", json=_sample_match_payload(seed=42))
    assert m_resp.status_code == 201
    match_id = m_resp.json()["matchId"]

    # 1st commentary call: generates bilingual via Gemini & persists to SQLite (uses the 1 quota slot)
    r1 = client.post(
        "/commentary",
        json={"digest": _sample_digest(), "matchId": match_id},
        headers={"x-forwarded-for": "198.51.100.1"},
    )
    assert r1.status_code == 200
    b1 = r1.json()
    assert b1["cached"] is False
    assert b1["persisted"] is True
    assert "第 1 版" in b1["commentary"]
    assert "第 1 版" in b1["commentaryByLang"]["zh"]
    assert "Version 1" in b1["commentaryByLang"]["en"]
    assert len(calls) == 1

    # Verify stored bilingual JSON in P2 match & list
    fetched = client.get(f"/matches/{match_id}").json()["match"]
    decoded_stored = commentary.decode_bilingual_commentary(fetched["aiCommentary"])
    assert decoded_stored == b1["commentaryByLang"]
    listed = client.get("/matches").json()["matches"]
    assert listed[0]["hasCommentary"] is True

    # Subsequent calls (even with forceRegenerate=True AND exhausted quotas!) MUST return cached
    for force_flag in (False, True):
        r_cached = client.post(
            "/commentary",
            json={"digest": _sample_digest(), "matchId": match_id, "forceRegenerate": force_flag},
            headers={"x-forwarded-for": "198.51.100.2"},
        )
        assert r_cached.status_code == 200
        bc = r_cached.json()
        assert bc["cached"] is True
        assert bc["persisted"] is True
        assert bc["model"] == "cached"
        assert bc["commentary"] == b1["commentary"]
        assert bc["commentaryByLang"] == b1["commentaryByLang"]

    # Gemini was NEVER called a second time and stored commentary was NEVER overwritten
    assert len(calls) == 1
    assert (
        commentary.decode_bilingual_commentary(
            client.get(f"/matches/{match_id}").json()["match"]["aiCommentary"]
        )
        == b1["commentaryByLang"]
    )


def test_dual_layer_rate_limits_per_ip_and_global_daily(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    # Verify default per-IP hourly limit is 10 and global daily limit is 300
    monkeypatch.delenv("PRISONER_COMMENTARY_RATE_LIMIT_PER_HOUR", raising=False)
    monkeypatch.delenv("PRISONER_COMMENTARY_GLOBAL_DAILY_LIMIT", raising=False)
    assert commentary.get_commentary_rate_limit() == 10
    assert commentary.get_commentary_global_daily_limit() == 300

    calls = _mock_gemini(
        monkeypatch,
        lambda n, url, params, payload: _MockResponse(
            200,
            {"candidates": [{"content": {"parts": [{"text": f"【开局】\n- 第 {n} 次生成。"}]}}]},
        ),
    )

    # Set per-IP limit = 2, global daily limit = 3
    monkeypatch.setenv("PRISONER_COMMENTARY_RATE_LIMIT_PER_HOUR", "2")
    monkeypatch.setenv("PRISONER_COMMENTARY_GLOBAL_DAILY_LIMIT", "3")

    # Missing API key (503) must NOT consume global daily or per-IP quota
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    assert (
        client.post(
            "/commentary",
            json={"digest": _sample_digest()},
            headers={"x-forwarded-for": "203.0.113.1"},
        ).status_code
        == 503
    )
    monkeypatch.setenv("GEMINI_API_KEY", "test-gemini-key")

    # Save a match with pre-cached commentary -> cache hit must NOT consume quota
    m_resp = client.post(
        "/matches", json=_sample_match_payload(seed=91, ai_commentary="【开局】\n- 预缓存战报。")
    )
    cached_id = m_resp.json()["matchId"]
    r_hit = client.post(
        "/commentary",
        json={"digest": _sample_digest(), "matchId": cached_id},
        headers={"x-forwarded-for": "203.0.113.1"},
    )
    assert r_hit.status_code == 200 and r_hit.json()["cached"] is True

    # IP1 succeeds twice (global usage = 2/3, IP1 = 2/2)
    for _ in range(2):
        r = client.post(
            "/commentary",
            json={"digest": _sample_digest()},
            headers={"x-forwarded-for": "203.0.113.1"},
        )
        assert r.status_code == 200

    # IP1 3rd request hits per-IP 429 (and must NOT burn the 3rd global daily slot!)
    r_ip_429 = client.post(
        "/commentary",
        json={"digest": _sample_digest()},
        headers={"x-forwarded-for": "203.0.113.1"},
    )
    assert r_ip_429.status_code == 429
    assert r_ip_429.json()["detail"] == "作者用的是免费的API_TOKEN，所以你被限流了！（每小时上限2次）"

    # Same IP1 with lang="en" returns English rate-limit message
    r_ip_429_en = client.post(
        "/commentary",
        json={"digest": _sample_digest(), "lang": "en"},
        headers={"x-forwarded-for": "203.0.113.1"},
    )
    assert r_ip_429_en.status_code == 429
    assert (
        r_ip_429_en.json()["detail"]
        == "The author is using a free API token, so you got rate-limited! (Limit: 2/hour)"
    )

    # IP2 takes the 3rd global daily slot -> succeeds (global usage = 3/3)
    r_ip2 = client.post(
        "/commentary",
        json={"digest": _sample_digest()},
        headers={"x-forwarded-for": "203.0.113.2"},
    )
    assert r_ip2.status_code == 200

    # IP3 (brand new IP!) hits global daily limit 429
    r_global_429 = client.post(
        "/commentary",
        json={"digest": _sample_digest()},
        headers={"x-forwarded-for": "203.0.113.3"},
    )
    assert r_global_429.status_code == 429
    assert "今日全站 AI 战报解说额度已用完（每日上限 3 次）" in r_global_429.json()["detail"]
    assert len(calls) == 3

    # Cached match STILL works even when global daily quota is exhausted!
    r_still_cached = client.post(
        "/commentary",
        json={"digest": _sample_digest(), "matchId": cached_id},
        headers={"x-forwarded-for": "203.0.113.4"},
    )
    assert r_still_cached.status_code == 200
    assert r_still_cached.json()["cached"] is True
    assert len(calls) == 3


def test_comment_then_save_via_post_matches_caches_for_commentary(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    calls = _mock_gemini(
        monkeypatch,
        lambda n, url, params, payload: _MockResponse(
            200,
            {"candidates": [{"content": {"parts": [{"text": "不应被调用"}]}}]},
        ),
    )

    pre_commentary = "【开局格局】先解说后保存的战报。\n\n【关键转折】以牙还牙逆风翻盘。\n\n【终局复盘】合作秩序胜出。"
    r_save = client.post(
        "/matches", json=_sample_match_payload(seed=88, ai_commentary=pre_commentary)
    )
    assert r_save.status_code == 201
    mid = r_save.json()["matchId"]

    assert client.get(f"/matches/{mid}").json()["match"]["aiCommentary"] == pre_commentary

    # Requesting commentary for that matchId returns cached immediately without calling Gemini
    r_com = client.post("/commentary", json={"digest": _sample_digest(), "matchId": mid})
    assert r_com.status_code == 200
    assert r_com.json()["cached"] is True
    assert r_com.json()["commentary"] == pre_commentary
    assert len(calls) == 0


def test_nonexistent_match_and_storage_cap_graceful_fallback(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    _mock_gemini(
        monkeypatch,
        lambda n, url, params, payload: _MockResponse(
            200,
            {"candidates": [{"content": {"parts": [{"text": "战报内容：" + "评" * 200}]}}]},
        ),
    )

    # Non-existent matchId still returns generated commentary with persisted=False
    r_missing = client.post(
        "/commentary", json={"digest": _sample_digest(), "matchId": "missing99"}
    )
    assert r_missing.status_code == 200
    assert r_missing.json()["persisted"] is False
    assert r_missing.json()["cached"] is False

    # Save a match, then tighten PRISONER_MAX_MATCH_BYTES so commentary won't fit:
    # commentary response still succeeds with persisted=False and match stays intact
    m_resp = client.post("/matches", json=_sample_match_payload(seed=77))
    assert m_resp.status_code == 201
    mid = m_resp.json()["matchId"]
    base_bytes = m_resp.json()["storage"]["totalBytes"]

    monkeypatch.setenv("PRISONER_MAX_MATCH_BYTES", str(base_bytes + 50))
    r_tight = client.post("/commentary", json={"digest": _sample_digest(), "matchId": mid})
    assert r_tight.status_code == 200
    assert r_tight.json()["persisted"] is False
    assert client.get(f"/matches/{mid}").status_code == 200
    assert client.get(f"/matches/{mid}").json()["match"]["aiCommentary"] is None


def test_invite_gate_optional_and_error_handling(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    _mock_gemini(
        monkeypatch,
        lambda n, url, params, payload: _MockResponse(
            200,
            {"candidates": [{"content": {"parts": [{"text": "【开局格局】测试通过。"}]}}]},
        ),
    )

    # By default PRISONER_COMMENTARY_REQUIRE_INVITE=false even if PRISONER_INVITE_CODE is set
    monkeypatch.setenv("PRISONER_INVITE_CODE", "topsecret")
    assert client.post("/commentary", json={"digest": _sample_digest()}).status_code == 200

    # Enable invite requirement -> 403 without/wrong code, 200 with valid code
    monkeypatch.setenv("PRISONER_COMMENTARY_REQUIRE_INVITE", "true")
    assert client.post("/commentary", json={"digest": _sample_digest()}).status_code == 403
    assert (
        client.post(
            "/commentary", json={"digest": _sample_digest(), "inviteCode": "wrong"}
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/commentary", json={"digest": _sample_digest(), "inviteCode": "topsecret"}
        ).status_code
        == 200
    )

    # Missing GEMINI_API_KEY -> 503
    monkeypatch.setenv("PRISONER_COMMENTARY_REQUIRE_INVITE", "false")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    r_503 = client.post("/commentary", json={"digest": _sample_digest()})
    assert r_503.status_code == 503

    # Upstream 500 -> 502; Timeout -> 504
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    _mock_gemini(
        monkeypatch,
        lambda n, url, params, payload: _MockResponse(
            500, {"error": {"message": "internal error"}}
        ),
    )
    assert client.post("/commentary", json={"digest": _sample_digest()}).status_code == 502

    def _raise_timeout(n, url, params, payload):
        raise httpx.TimeoutException("timeout")

    _mock_gemini(monkeypatch, _raise_timeout)
    assert client.post("/commentary", json={"digest": _sample_digest()}).status_code == 504

    # Safety-blocked candidate with content=None must return clean 502 (never 500)
    _mock_gemini(
        monkeypatch,
        lambda n, url, params, payload: _MockResponse(
            200,
            {"candidates": [{"finishReason": "SAFETY", "content": None}]},
        ),
    )
    assert client.post("/commentary", json={"digest": _sample_digest()}).status_code == 502
