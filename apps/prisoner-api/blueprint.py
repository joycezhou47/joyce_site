"""
Strict Blueprint Schema Validator & Audition Simulator (mirrors apps/prisoner/js/rule_engine.js).
Ensures every Gemini-compiled strategy is safe, deterministic, bounded, and auditioned
against the 5 classic personas + cross-round rematch + low-energy eco check.
"""

from __future__ import annotations

from typing import Any

ALLOWED_FIELDS = frozenset(
    {
        # Current match
        "subRound",
        "isFirstSubRound",
        "oppLastMove",
        "oppPrevMove",
        "myLastMove",
        "oppFirstMove",
        "oppDefectsInMatch",
        "oppCoopsInMatch",
        "oppDefectRateInMatch",
        "oppConsecutiveDefects",
        "oppConsecutiveCoops",
        "myDefectsInMatch",
        "myConsecutiveDefects",
        "myConsecutiveCoops",
        # Cross-round opponent memory
        "hasMetOpponentBefore",
        "oppPastMatches",
        "oppPastDefects",
        "oppPastCoops",
        "oppTotalDefects",
        "oppTotalDefectRate",
        "oppEverDefectedMe",
        "oppLastMatchLastMove",
        # Self & Eco state
        "macroRound",
        "isEco",
        "myEnergy",
        "myScore",
        "myTotalPlays",
        "myTotalDefectsReceived",
        "myTotalDefectRateReceived",
        "myAgeMacroRounds",
    }
)

ALLOWED_OPS = frozenset({"==", "!=", ">", ">=", "<", "<=", "mod_eq"})
ALLOWED_ACTION_TYPES = frozenset(
    {"C", "D", "COPY_OPP_LAST", "OPPOSITE_OPP_LAST", "RANDOM"}
)

MAX_RULES = 20
MAX_COND_DEPTH = 6


class BlueprintValidationError(ValueError):
    pass


def _validate_action(action: Any) -> dict[str, Any]:
    if not isinstance(action, dict):
        raise BlueprintValidationError("Action must be an object.")
    atype = action.get("type")
    if atype not in ALLOWED_ACTION_TYPES:
        raise BlueprintValidationError(f"Unsupported action type: {atype!r}")

    clean: dict[str, Any] = {"type": atype}
    if atype == "RANDOM":
        prob = action.get("coopProb", 0.5)
        if not isinstance(prob, (int, float)) or isinstance(prob, bool):
            raise BlueprintValidationError("RANDOM action requires numeric coopProb.")
        clean["coopProb"] = round(max(0.0, min(1.0, float(prob))), 4)
    elif atype in ("COPY_OPP_LAST", "OPPOSITE_OPP_LAST"):
        fb = action.get("fallback", "C")
        clean["fallback"] = "D" if fb == "D" else "C"
    return clean


def _validate_condition(cond: Any, depth: int = 0) -> dict[str, Any]:
    if depth > MAX_COND_DEPTH:
        raise BlueprintValidationError("Condition nesting too deep.")
    if not isinstance(cond, dict):
        raise BlueprintValidationError("Condition must be an object.")

    if cond.get("always") is True:
        return {"always": True}

    if "all" in cond:
        items = cond["all"]
        if not isinstance(items, list) or len(items) > 12:
            raise BlueprintValidationError("'all' must be a list of at most 12 conditions.")
        return {"all": [_validate_condition(c, depth + 1) for c in items]}

    if "any" in cond:
        items = cond["any"]
        if not isinstance(items, list) or len(items) > 12:
            raise BlueprintValidationError("'any' must be a list of at most 12 conditions.")
        return {"any": [_validate_condition(c, depth + 1) for c in items]}

    if "not" in cond:
        return {"not": _validate_condition(cond["not"], depth + 1)}

    field = cond.get("field")
    op = cond.get("op")
    if field not in ALLOWED_FIELDS:
        raise BlueprintValidationError(f"Unsupported observable field: {field!r}")
    if op not in ALLOWED_OPS:
        raise BlueprintValidationError(f"Unsupported operator: {op!r}")

    value = cond.get("value")
    if value is not None and not isinstance(value, (bool, int, float, str)):
        raise BlueprintValidationError("Condition value must be primitive or null.")
    if isinstance(value, str) and value not in ("C", "D"):
        raise BlueprintValidationError(f"String condition value must be 'C' or 'D', got {value!r}")

    clean: dict[str, Any] = {"field": field, "op": op, "value": value}
    if op == "mod_eq":
        mod = cond.get("mod")
        if not isinstance(mod, int) or isinstance(mod, bool) or mod <= 0 or mod > 100:
            raise BlueprintValidationError("'mod_eq' requires integer mod in 1..100.")
        clean["mod"] = mod
    return clean


def validate_and_normalize_blueprint(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise BlueprintValidationError("Blueprint must be a JSON object.")

    rules_raw = raw.get("rules", [])
    if not isinstance(rules_raw, list):
        raise BlueprintValidationError("'rules' must be a list.")
    if len(rules_raw) > MAX_RULES:
        raise BlueprintValidationError(f"Too many rules (max {MAX_RULES}).")

    clean_rules: list[dict[str, Any]] = []
    for idx, r in enumerate(rules_raw):
        if not isinstance(r, dict):
            raise BlueprintValidationError(f"Rule #{idx + 1} must be an object.")
        label = str(r.get("label") or f"规则 {idx + 1}").strip()[:120]
        when = _validate_condition(r.get("when"))
        action = _validate_action(r.get("action"))
        clean_rules.append({"label": label, "when": when, "action": action})

    default_action = _validate_action(raw.get("defaultAction", {"type": "C"}))
    tag = str(raw.get("tag") or "社区自创").strip()[:12] or "社区自创"
    summary = str(raw.get("summary") or "").strip()[:160]

    return {
        "tag": tag,
        "summary": summary,
        "rules": clean_rules,
        "defaultAction": default_action,
    }


# ==================== Deterministic Evaluator & Audition ====================


def _mulberry32(seed: int):
    a = seed & 0xFFFFFFFF
    if a == 0:
        a = 1

    def next_rand() -> float:
        nonlocal a
        a = (a + 0x6D2B79F5) & 0xFFFFFFFF
        t = ((a ^ (a >> 15)) * (1 | a)) & 0xFFFFFFFF
        t = (t + (((t ^ (t >> 7)) * (61 | t)) & 0xFFFFFFFF)) ^ t
        t &= 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296.0

    return next_rand


def _count_trailing(arr: list[str], move: str) -> int:
    c = 0
    for m in reversed(arr):
        if m == move:
            c += 1
        else:
            break
    return c


def _extract_observables(ctx: dict[str, Any]) -> dict[str, Any]:
    my_h = ctx["myHistory"]
    opp_h = ctx["opponentHistory"]
    opp_mem = ctx["opponentMemory"]
    self_st = ctx["selfState"]

    opp_d = sum(1 for m in opp_h if m == "D")
    opp_c = len(opp_h) - opp_d
    my_d = sum(1 for m in my_h if m == "D")

    past_d = opp_mem.get("pastOppDefects", 0)
    past_c = opp_mem.get("pastOppCoops", 0)
    total_opp_d = past_d + opp_d
    total_opp_plays = opp_mem.get("pastPlaysCount", 0) + len(opp_h)

    my_total_d_recv = self_st.get("totalDefectsReceived", 0)
    my_total_plays = self_st.get("totalPlays", 0)

    return {
        "subRound": ctx["subRound"],
        "isFirstSubRound": ctx["subRound"] == 1,
        "oppLastMove": opp_h[-1] if opp_h else None,
        "oppPrevMove": opp_h[-2] if len(opp_h) > 1 else None,
        "myLastMove": my_h[-1] if my_h else None,
        "oppFirstMove": opp_h[0] if opp_h else None,
        "oppDefectsInMatch": opp_d,
        "oppCoopsInMatch": opp_c,
        "oppDefectRateInMatch": (opp_d / len(opp_h)) if opp_h else 0.0,
        "oppConsecutiveDefects": _count_trailing(opp_h, "D"),
        "oppConsecutiveCoops": _count_trailing(opp_h, "C"),
        "myDefectsInMatch": my_d,
        "myConsecutiveDefects": _count_trailing(my_h, "D"),
        "myConsecutiveCoops": _count_trailing(my_h, "C"),
        "hasMetOpponentBefore": bool(opp_mem.get("hasMetBefore", False)),
        "oppPastMatches": opp_mem.get("pastMatchesCount", 0),
        "oppPastDefects": past_d,
        "oppPastCoops": past_c,
        "oppTotalDefects": total_opp_d,
        "oppTotalDefectRate": (total_opp_d / total_opp_plays) if total_opp_plays else 0.0,
        "oppEverDefectedMe": bool(opp_mem.get("everDefectedMe", False)),
        "oppLastMatchLastMove": opp_mem.get("lastMatchLastOppMove", None),
        "macroRound": ctx["macroRound"],
        "isEco": bool(self_st.get("isEco", False)),
        "myEnergy": self_st.get("energy", None),
        "myScore": self_st.get("score", 0),
        "myTotalPlays": my_total_plays,
        "myTotalDefectsReceived": my_total_d_recv,
        "myTotalDefectRateReceived": (my_total_d_recv / my_total_plays) if my_total_plays else 0.0,
        "myAgeMacroRounds": self_st.get("ageMacroRounds", 1),
    }


def _eval_cond(cond: dict[str, Any], obs: dict[str, Any]) -> bool:
    if cond.get("always") is True:
        return True
    if "all" in cond:
        return all(_eval_cond(c, obs) for c in cond["all"])
    if "any" in cond:
        return any(_eval_cond(c, obs) for c in cond["any"])
    if "not" in cond:
        return not _eval_cond(cond["not"], obs)

    actual = obs.get(cond["field"])
    target = cond["value"]
    op = cond["op"]

    if op == "==":
        return actual == target
    if op == "!=":
        return actual != target

    if not isinstance(actual, (int, float)) or isinstance(actual, bool):
        return False
    if not isinstance(target, (int, float)) or isinstance(target, bool):
        return False

    if op == ">":
        return actual > target
    if op == ">=":
        return actual >= target
    if op == "<":
        return actual < target
    if op == "<=":
        return actual <= target
    if op == "mod_eq":
        return (actual % cond["mod"]) == target
    return False


def _resolve_action(action: dict[str, Any], obs: dict[str, Any], rng) -> str:
    atype = action["type"]
    if atype == "C":
        return "C"
    if atype == "D":
        return "D"
    if atype == "COPY_OPP_LAST":
        if obs["oppLastMove"] in ("C", "D"):
            return obs["oppLastMove"]
        return action.get("fallback", "C")
    if atype == "OPPOSITE_OPP_LAST":
        if obs["oppLastMove"] == "D":
            return "C"
        if obs["oppLastMove"] == "C":
            return "D"
        return action.get("fallback", "C")
    if atype == "RANDOM":
        return "C" if rng() < action.get("coopProb", 0.5) else "D"
    return "C"


def decide_blueprint(blueprint: dict[str, Any], ctx: dict[str, Any]) -> str:
    obs = _extract_observables(ctx)
    for rule in blueprint["rules"]:
        if _eval_cond(rule["when"], obs):
            return _resolve_action(rule["action"], obs, ctx["rng"])
    return _resolve_action(blueprint["defaultAction"], obs, ctx["rng"])


PAYOFF = {
    ("C", "C"): (3, 3),
    ("D", "D"): (1, 1),
    ("D", "C"): (5, 0),
    ("C", "D"): (0, 5),
}


def run_audition(blueprint: dict[str, Any]) -> dict[str, Any]:
    """Run deterministic 10-round audition matches against the 5 classics + special probes."""
    opponents = [
        ("always_cooperate", "永远合作", lambda my_h, opp_h, rng: "C"),
        ("always_defect", "永远背叛", lambda my_h, opp_h, rng: "D"),
        ("tit_for_tat", "以牙还牙", lambda my_h, opp_h, rng: opp_h[-1] if opp_h else "C"),
        ("grim_trigger", "冷酷触发", lambda my_h, opp_h, rng: "D" if "D" in opp_h else "C"),
        ("random", "随机应变", lambda my_h, opp_h, rng: "C" if rng() < 0.5 else "D"),
    ]

    matches = []
    for idx, (opp_id, opp_name, opp_fn) in enumerate(opponents):
        rng = _mulberry32(20270101 + idx * 97)
        my_h: list[str] = []
        opp_h: list[str] = []
        my_score = 0
        opp_score = 0
        energy = 50.0
        defects_recv = 0
        coops_recv = 0

        for sr in range(1, 11):
            ctx = {
                "myHistory": my_h,
                "opponentHistory": opp_h,
                "subRound": sr,
                "macroRound": 1,
                "rng": rng,
                "opponentMemory": {
                    "hasMetBefore": False,
                    "pastMatchesCount": 0,
                    "pastPlaysCount": 0,
                    "pastOppDefects": 0,
                    "pastOppCoops": 0,
                    "everDefectedMe": "D" in opp_h,
                    "lastMatchLastOppMove": None,
                },
                "selfState": {
                    "isEco": True,
                    "energy": round(energy, 2),
                    "score": my_score,
                    "totalPlays": sr - 1,
                    "totalDefectsReceived": defects_recv,
                    "totalCoopsReceived": coops_recv,
                    "ageMacroRounds": 1,
                },
            }
            m_me = decide_blueprint(blueprint, ctx)
            m_opp = opp_fn(opp_h, my_h, rng)
            p_me, p_opp = PAYOFF[(m_me, m_opp)]

            my_h.append(m_me)
            opp_h.append(m_opp)
            my_score += p_me
            opp_score += p_opp
            energy += p_me - 2.0
            if m_opp == "D":
                defects_recv += 1
            else:
                coops_recv += 1

        matches.append(
            {
                "opponentId": opp_id,
                "opponentName": opp_name,
                "myMoves": "".join(my_h),
                "oppMoves": "".join(opp_h),
                "myAvg": round(my_score / 10.0, 2),
                "oppAvg": round(opp_score / 10.0, 2),
                "myCoopRate": round(sum(1 for m in my_h if m == "C") / 10.0, 2),
            }
        )

    # Probe 1: First move against an unknown opponent at full starting energy (50)
    first_move = decide_blueprint(
        blueprint,
        {
            "myHistory": [],
            "opponentHistory": [],
            "subRound": 1,
            "macroRound": 1,
            "rng": _mulberry32(101),
            "opponentMemory": {
                "hasMetBefore": False,
                "pastMatchesCount": 0,
                "pastPlaysCount": 0,
                "pastOppDefects": 0,
                "pastOppCoops": 0,
                "everDefectedMe": False,
                "lastMatchLastOppMove": None,
            },
            "selfState": {
                "isEco": True,
                "energy": 50.0,
                "score": 0,
                "totalPlays": 0,
                "totalDefectsReceived": 0,
                "totalCoopsReceived": 0,
                "ageMacroRounds": 1,
            },
        },
    )

    # Probe 2: Cross-round rematch against someone who previously defected against us
    rematch_after_betrayal = decide_blueprint(
        blueprint,
        {
            "myHistory": [],
            "opponentHistory": [],
            "subRound": 1,
            "macroRound": 5,
            "rng": _mulberry32(202),
            "opponentMemory": {
                "hasMetBefore": True,
                "pastMatchesCount": 1,
                "pastPlaysCount": 6,
                "pastOppDefects": 4,
                "pastOppCoops": 2,
                "everDefectedMe": True,
                "lastMatchLastOppMove": "D",
            },
            "selfState": {
                "isEco": True,
                "energy": 50.0,
                "score": 60,
                "totalPlays": 24,
                "totalDefectsReceived": 6,
                "totalCoopsReceived": 18,
                "ageMacroRounds": 5,
            },
        },
    )

    # Probe 3: Low energy survival check (energy = 15 in Eco mode against stranger)
    low_energy_move = decide_blueprint(
        blueprint,
        {
            "myHistory": [],
            "opponentHistory": [],
            "subRound": 1,
            "macroRound": 4,
            "rng": _mulberry32(303),
            "opponentMemory": {
                "hasMetBefore": False,
                "pastMatchesCount": 0,
                "pastPlaysCount": 0,
                "pastOppDefects": 0,
                "pastOppCoops": 0,
                "everDefectedMe": False,
                "lastMatchLastOppMove": None,
            },
            "selfState": {
                "isEco": True,
                "energy": 15.0,
                "score": 20,
                "totalPlays": 18,
                "totalDefectsReceived": 8,
                "totalCoopsReceived": 10,
                "ageMacroRounds": 4,
            },
        },
    )

    return {
        "firstMove": first_move,
        "rematchAfterBetrayal": rematch_after_betrayal,
        "lowEnergyMove": low_energy_move,
        "matches": matches,
    }
