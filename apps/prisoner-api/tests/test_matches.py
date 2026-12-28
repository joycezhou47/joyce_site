"""
Comprehensive unit and integration tests for P2 Match Persistence API (`matches.py`).
"""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

# Ensure apps/prisoner-api is importable and SQLITE_PATH points to a temp file before importing main
API_DIR = Path(__file__).resolve().parent.parent
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

_BOOTSTRAP_DIR = tempfile.mkdtemp(prefix="prisoner_test_bootstrap_")
os.environ.setdefault("SQLITE_PATH", str(Path(_BOOTSTRAP_DIR) / "bootstrap.sqlite3"))

import main  # noqa: E402
import matches  # noqa: E402


def _sample_blueprint() -> dict[str, Any]:
    return {
        "tag": "记仇测试",
        "summary": "只要对方背叛过就一直背叛",
        "rules": [
            {
                "label": "对手曾背叛过则永远背叛",
                "when": {"field": "oppEverDefectedMe", "op": "==", "value": True},
                "action": {"type": "D"},
            }
        ],
        "defaultAction": {"type": "C"},
    }


def _sample_match_payload(
    *,
    seed: int = 123456,
    mode: str = "eco_evolution",
    with_custom: bool = False,
    extra_note: str = "",
) -> dict[str, Any]:
    counts: dict[str, int] = {
        "always_cooperate": 6,
        "always_defect": 6,
        "tit_for_tat": 6,
    }
    pool_order = ["always_cooperate", "always_defect", "tit_for_tat"]
    strategy_order = ["always_cooperate", "always_defect", "tit_for_tat"]
    color_slots = {"always_cooperate": 0, "always_defect": 1, "tit_for_tat": 2}
    personas_snapshot: list[dict[str, Any]] = []

    if with_custom:
        counts["custom_grudge01"] = 4
        pool_order.append("custom_grudge01")
        strategy_order.append("custom_grudge01")
        color_slots["custom_grudge01"] = 3
        personas_snapshot.append(
            {
                "id": "custom_grudge01",
                "name": "跨轮记仇者",
                "author": "Alice",
                "tag": "记仇",
                "summary": "记住每一次背叛",
                "prompt": "对方只要背叛过我一次，我以后永远背叛他。" + extra_note,
                "blueprint": _sample_blueprint(),
                "createdAt": "2026-12-20T00:00:00+00:00",
            }
        )

    config: dict[str, Any] = {
        "schemaVersion": 1,
        "mode": mode,
        "macroRounds": 65 if mode == "eco_evolution" else 15,
        "subRounds": 10,
        "eco": (
            {
                "initialEnergy": 50,
                "upkeepCost": 2.0,
                "killThreshold": 0,
                "reproThreshold": 100,
                "maxPopulation": 90,
            }
            if mode == "eco_evolution"
            else None
        ),
        "counts": counts,
        "seed": seed,
        "poolOrder": pool_order,
        "strategyOrder": strategy_order,
        "colorSlots": color_slots,
    }

    summary = {
        "mode": mode,
        "verdictTitle": "以牙还牙稳住秩序" + extra_note[:20],
        "verdictType": "order",
        "winnerName": "以牙还牙",
        "winnerColor": "#38bdf8",
        "winnerDetail": "存活 42 人（占 70%）",
        "totalPrisoners": sum(counts.values()),
        "finalPopulation": 60 if mode == "eco_evolution" else None,
        "macroRounds": 65 if mode == "eco_evolution" else 15,
        "subRounds": 10,
        "coopRate": 0.742,
        "participants": [
            {
                "id": "tit_for_tat",
                "name": "以牙还牙",
                "color": "#38bdf8",
                "initialCount": 6,
                "finalCount": 42,
                "survived": True,
            },
            {
                "id": "always_cooperate",
                "name": "永远合作",
                "color": "#10b981",
                "initialCount": 6,
                "finalCount": 18,
                "survived": True,
            },
            {
                "id": "always_defect",
                "name": "永远背叛",
                "color": "#f43f5e",
                "initialCount": 6,
                "finalCount": 0,
                "survived": False,
            },
        ],
    }

    return {
        "config": config,
        "personasSnapshot": personas_snapshot,
        "summary": summary,
    }


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    db_file = tmp_path / "test_matches.sqlite3"
    monkeypatch.setenv("SQLITE_PATH", str(db_file))
    monkeypatch.setenv("PRISONER_MAX_MATCH_BYTES", "65536")
    monkeypatch.setenv("PRISONER_MAX_MATCHES", "500")
    monkeypatch.setenv("PRISONER_MAX_MATCHES_TOTAL_BYTES", "16777216")
    monkeypatch.setenv("PRISONER_MATCH_RATE_LIMIT_PER_HOUR", "60")
    monkeypatch.delenv("PRISONER_ADMIN_KEY", raising=False)
    matches.reset_rate_limiter()
    matches.init_matches_db()
    return TestClient(main.app)


def test_create_get_and_list_matches_roundtrip(client: TestClient):
    payload = _sample_match_payload(seed=20270101, with_custom=True)
    resp = client.post("/matches", json=payload)
    assert resp.status_code == 201, resp.text
    body = resp.json()

    match_id = body["matchId"]
    assert 8 <= len(match_id) <= 10
    assert body["evictedCount"] == 0
    assert body["storage"]["count"] == 1
    assert body["storage"]["maxCount"] == 500
    assert body["storage"]["totalBytes"] > 0

    # Fetch by ID
    get_resp = client.get(f"/matches/{match_id}")
    assert get_resp.status_code == 200
    fetched = get_resp.json()["match"]
    assert fetched["id"] == match_id
    assert fetched["config"]["seed"] == 20270101
    assert fetched["config"]["strategyOrder"] == [
        "always_cooperate",
        "always_defect",
        "tit_for_tat",
        "custom_grudge01",
    ]
    assert fetched["config"]["colorSlots"]["custom_grudge01"] == 3
    assert len(fetched["personasSnapshot"]) == 1
    assert fetched["personasSnapshot"][0]["id"] == "custom_grudge01"
    assert fetched["personasSnapshot"][0]["blueprint"]["defaultAction"] == {"type": "C"}
    assert fetched["aiCommentary"] is None

    # List matches
    list_resp = client.get("/matches?limit=30")
    assert list_resp.status_code == 200
    listed = list_resp.json()
    assert len(listed["matches"]) == 1
    assert listed["matches"][0]["id"] == match_id
    assert listed["matches"][0]["hasCommentary"] is False
    assert listed["storage"]["count"] == 1


def test_list_matches_ordering_and_limit_clamping(client: TestClient):
    ids = []
    for i in range(5):
        r = client.post("/matches", json=_sample_match_payload(seed=100 + i))
        assert r.status_code == 201
        ids.append(r.json()["matchId"])

    # Newest first
    r_all = client.get("/matches?limit=10")
    assert r_all.status_code == 200
    got_ids = [m["id"] for m in r_all.json()["matches"]]
    assert got_ids == list(reversed(ids))

    # Clamp minimum to 1
    r_zero = client.get("/matches?limit=0")
    assert r_zero.status_code == 200
    assert len(r_zero.json()["matches"]) == 1
    assert r_zero.json()["matches"][0]["id"] == ids[-1]

    # Clamp maximum to 100 (does not fail)
    r_big = client.get("/matches?limit=999")
    assert r_big.status_code == 200
    assert len(r_big.json()["matches"]) == 5


def test_validation_rejects_bad_config_and_invalid_blueprint(client: TestClient):
    # Invalid mode
    bad_mode = _sample_match_payload()
    bad_mode["config"]["mode"] = "unknown_mode"
    assert client.post("/matches", json=bad_mode).status_code == 400

    # Too few prisoners
    too_few = _sample_match_payload()
    too_few["config"]["counts"] = {"always_cooperate": 1}
    assert client.post("/matches", json=too_few).status_code == 400

    # Missing custom persona snapshot
    missing_snap = _sample_match_payload(with_custom=True)
    missing_snap["personasSnapshot"] = []
    resp = client.post("/matches", json=missing_snap)
    assert resp.status_code == 400
    assert "custom_grudge01" in resp.json()["detail"]

    # Invalid custom persona blueprint (bad observable field)
    bad_bp = _sample_match_payload(with_custom=True)
    bad_bp["personasSnapshot"][0]["blueprint"]["rules"][0]["when"]["field"] = "evilField"
    resp_bp = client.post("/matches", json=bad_bp)
    assert resp_bp.status_code == 400
    assert "规则蓝图校验失败" in resp_bp.json()["detail"]

    # Spoofing a built-in strategy inside personasSnapshot
    spoof = _sample_match_payload(with_custom=True)
    spoof["personasSnapshot"][0]["id"] = "always_cooperate"
    assert client.post("/matches", json=spoof).status_code == 400


def test_single_match_size_limit_returns_413_without_evicting(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    # Seed 1 valid match first
    r1 = client.post("/matches", json=_sample_match_payload(seed=1))
    assert r1.status_code == 201
    existing_id = r1.json()["matchId"]

    # Tighten per-match limit below payload size
    monkeypatch.setenv("PRISONER_MAX_MATCH_BYTES", "200")
    r2 = client.post("/matches", json=_sample_match_payload(seed=2))
    assert r2.status_code == 413
    assert "单场上限" in r2.json()["detail"]

    # Existing match must remain untouched
    assert client.get(f"/matches/{existing_id}").status_code == 200


def test_fifo_eviction_by_max_matches(client: TestClient, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("PRISONER_MAX_MATCHES", "3")

    ids = []
    for i in range(5):
        r = client.post("/matches", json=_sample_match_payload(seed=10 + i))
        assert r.status_code == 201
        body = r.json()
        ids.append(body["matchId"])
        if i < 3:
            assert body["evictedCount"] == 0
        else:
            assert body["evictedCount"] == 1
        assert body["storage"]["count"] == min(i + 1, 3)

    # First two evicted (404), last three remain
    assert client.get(f"/matches/{ids[0]}").status_code == 404
    assert client.get(f"/matches/{ids[1]}").status_code == 404
    for keep_id in ids[2:]:
        assert client.get(f"/matches/{keep_id}").status_code == 200


def test_fifo_eviction_by_max_total_bytes_and_oversized_rejection(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    # Measure exact size of a baseline match
    r0 = client.post("/matches", json=_sample_match_payload(seed=1))
    assert r0.status_code == 201
    id0 = r0.json()["matchId"]
    unit_bytes = r0.json()["storage"]["totalBytes"]

    # Set total byte budget to hold at most 2 baseline matches
    monkeypatch.setenv("PRISONER_MAX_MATCHES_TOTAL_BYTES", str(unit_bytes * 2 + 20))

    r1 = client.post("/matches", json=_sample_match_payload(seed=2))
    assert r1.status_code == 201
    id1 = r1.json()["matchId"]
    assert r1.json()["evictedCount"] == 0
    assert r1.json()["storage"]["count"] == 2

    # Third match should evict id0 so totalBytes stays <= budget
    r2 = client.post("/matches", json=_sample_match_payload(seed=3))
    assert r2.status_code == 201
    id2 = r2.json()["matchId"]
    assert r2.json()["evictedCount"] == 1
    assert r2.json()["storage"]["count"] == 2
    assert r2.json()["storage"]["totalBytes"] <= unit_bytes * 2 + 20
    assert client.get(f"/matches/{id0}").status_code == 404
    assert client.get(f"/matches/{id1}").status_code == 200
    assert client.get(f"/matches/{id2}").status_code == 200

    # Now set total byte budget SMALLER than a single match -> must reject 413 WITHOUT evicting id1 or id2
    monkeypatch.setenv("PRISONER_MAX_MATCHES_TOTAL_BYTES", str(unit_bytes - 10))
    r_too_big = client.post("/matches", json=_sample_match_payload(seed=4))
    assert r_too_big.status_code == 413
    assert client.get(f"/matches/{id1}").status_code == 200
    assert client.get(f"/matches/{id2}").status_code == 200


def test_patch_commentary_and_eviction_never_evicts_target(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    # Insert 2 matches: m1 (oldest), m2 (newest)
    r1 = client.post("/matches", json=_sample_match_payload(seed=1))
    r2 = client.post("/matches", json=_sample_match_payload(seed=2))
    assert r1.status_code == 201 and r2.status_code == 201
    m1 = r1.json()["matchId"]
    m2 = r2.json()["matchId"]
    total_two = r2.json()["storage"]["totalBytes"]

    # Reject empty commentary (400) and > 8000 chars (413)
    assert client.patch(f"/matches/{m1}/commentary", json={"aiCommentary": "   "}).status_code == 400
    assert (
        client.patch(f"/matches/{m1}/commentary", json={"aiCommentary": "A" * 8001}).status_code
        == 413
    )
    assert client.patch("/matches/nonexistent1/commentary", json={"aiCommentary": "ok"}).status_code == 404

    # Set total budget to barely fit both matches without commentary
    monkeypatch.setenv("PRISONER_MAX_MATCHES_TOTAL_BYTES", str(total_two + 10))

    # Patch the OLDEST match (m1) with commentary (~120 bytes):
    # Must evict m2 (the other match), NEVER evicting m1 itself!
    commentary_text = "这是一段精彩的赛后博弈战报解说：" + "合作与背叛的博弈演替跌宕起伏。" * 4
    patch_resp = client.patch(
        f"/matches/{m1}/commentary", json={"aiCommentary": commentary_text}
    )
    assert patch_resp.status_code == 200, patch_resp.text
    pbody = patch_resp.json()
    assert pbody["matchId"] == m1
    assert pbody["aiCommentary"] == commentary_text
    assert pbody["evictedCount"] == 1
    assert pbody["storage"]["count"] == 1
    assert pbody["storage"]["totalBytes"] <= total_two + 10

    # m1 still exists with commentary; m2 was evicted
    m1_resp = client.get(f"/matches/{m1}")
    assert m1_resp.status_code == 200
    assert m1_resp.json()["match"]["aiCommentary"] == commentary_text
    assert client.get(f"/matches/{m2}").status_code == 404

    # List endpoint reflects hasCommentary = True
    listed = client.get("/matches").json()["matches"]
    assert len(listed) == 1
    assert listed[0]["id"] == m1
    assert listed[0]["hasCommentary"] is True

    # Commentary pushing single match past maxTotalBytes rejects with 413 without deleting m1
    huge_commentary = "解" * 1000
    r_over = client.patch(f"/matches/{m1}/commentary", json={"aiCommentary": huge_commentary})
    assert r_over.status_code == 413
    assert client.get(f"/matches/{m1}").json()["match"]["aiCommentary"] == commentary_text


def test_per_ip_write_rate_limit(client: TestClient, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("PRISONER_MATCH_RATE_LIMIT_PER_HOUR", "3")

    for i in range(3):
        r = client.post(
            "/matches",
            json=_sample_match_payload(seed=50 + i),
            headers={"x-forwarded-for": "203.0.113.10"},
        )
        assert r.status_code == 201

    # 4th write from same IP hits 429
    r_blocked = client.post(
        "/matches",
        json=_sample_match_payload(seed=99),
        headers={"x-forwarded-for": "203.0.113.10"},
    )
    assert r_blocked.status_code == 429

    # Different IP is still allowed
    r_other = client.post(
        "/matches",
        json=_sample_match_payload(seed=100),
        headers={"x-forwarded-for": "203.0.113.20"},
    )
    assert r_other.status_code == 201


def test_delete_match_admin_protected(client: TestClient, monkeypatch: pytest.MonkeyPatch):
    r = client.post("/matches", json=_sample_match_payload(seed=777))
    assert r.status_code == 201
    match_id = r.json()["matchId"]

    # Without PRISONER_ADMIN_KEY configured -> 403
    assert client.delete(f"/matches/{match_id}").status_code == 403

    # Configure admin key
    monkeypatch.setenv("PRISONER_ADMIN_KEY", "super-secret-key")
    assert client.delete(f"/matches/{match_id}").status_code == 403
    assert (
        client.delete(f"/matches/{match_id}", headers={"x-admin-key": "wrong"}).status_code == 403
    )

    # Correct key -> 200
    del_resp = client.delete(
        f"/matches/{match_id}", headers={"x-admin-key": "super-secret-key"}
    )
    assert del_resp.status_code == 200
    assert del_resp.json()["deleted"] == match_id
    assert del_resp.json()["storage"]["count"] == 0

    # Deleting again -> 404
    assert (
        client.delete(
            f"/matches/{match_id}", headers={"x-admin-key": "super-secret-key"}
        ).status_code
        == 404
    )


def test_cors_allows_patch(client: TestClient):
    resp = client.options(
        "/matches/abc123456/commentary",
        headers={
            "Origin": "https://joycezhou.here",
            "Access-Control-Request-Method": "PATCH",
        },
    )
    assert resp.status_code == 200
    allow_methods = resp.headers.get("access-control-allow-methods", "")
    assert "PATCH" in allow_methods


def test_rejects_nan_infinity_and_hardened_inputs(client: TestClient):
    # Raw JSON with NaN in eco.upkeepCost must return 400 (never 500)
    raw_nan = (
        '{"config":{"schemaVersion":1,"mode":"eco_evolution","macroRounds":10,'
        '"subRounds":5,"seed":1,"counts":{"always_cooperate":4,"always_defect":4},'
        '"eco":{"upkeepCost":NaN,"maxPopulation":40}},"personasSnapshot":[],"summary":{}}'
    )
    r_nan = client.post("/matches", content=raw_nan, headers={"Content-Type": "application/json"})
    assert r_nan.status_code == 400

    # Raw JSON with Infinity in summary.participants[0].avgScore must not poison SQLite
    raw_inf = (
        '{"config":{"schemaVersion":1,"mode":"round_robin","macroRounds":5,'
        '"subRounds":5,"seed":2,"counts":{"always_cooperate":4,"always_defect":4}},'
        '"personasSnapshot":[],"summary":{"participants":[{"id":"always_cooperate",'
        '"name":"永远合作","initialCount":-5,"finalCount":-3,"avgScore":Infinity}]}}'
    )
    r_inf = client.post("/matches", content=raw_inf, headers={"Content-Type": "application/json"})
    assert r_inf.status_code == 201
    mid = r_inf.json()["matchId"]
    fetched = client.get(f"/matches/{mid}").json()["match"]
    part = fetched["summary"]["participants"][0]
    assert part["initialCount"] == 0
    assert "finalCount" not in part
    assert "avgScore" not in part

    # Zero-count key spam (>100 keys in counts) rejected with 400
    spam = _sample_match_payload(seed=3)
    for i in range(105):
        spam["config"]["counts"][f"spam_{i}"] = 0
    assert client.post("/matches", json=spam).status_code == 400

    # Unused custom persona snapshot not referenced in counts is dropped before storing
    unused = _sample_match_payload(seed=4, with_custom=False)
    unused["personasSnapshot"] = [
        {
            "id": "custom_unused99",
            "name": "未参战人格",
            "author": "Bob",
            "prompt": "不应该被存进去",
            "blueprint": _sample_blueprint(),
        }
    ]
    r_unused = client.post("/matches", json=unused)
    assert r_unused.status_code == 201
    uid = r_unused.json()["matchId"]
    assert client.get(f"/matches/{uid}").json()["match"]["personasSnapshot"] == []

