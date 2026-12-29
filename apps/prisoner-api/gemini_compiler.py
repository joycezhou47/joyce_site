"""
Gemini Natural Language -> Deterministic Strategy Blueprint Compiler.
Uses Google Gemini REST API directly via httpx with structured JSON output.
"""

from __future__ import annotations

import json
import os
import re
from typing import Any

import httpx

from blueprint import BlueprintValidationError, validate_and_normalize_blueprint

DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"

SYSTEM_PROMPT = """你是一个「囚徒困境博弈策略编译器」。
用户会用自然语言描述一个囚徒人格的决策逻辑，你需要将其精准翻译成严格符合下方 JSON Schema 的「确定性规则蓝图」。

【世界观与 v1 感知边界（严禁超出以下字段）】
1. 本局记忆：
   - subRound (整数，从 1 开始；注意：囚徒不知道本局一共打几小回合)
   - isFirstSubRound (布尔值)
   - oppLastMove / oppPrevMove / myLastMove / oppFirstMove ("C" | "D" | null)
   - oppDefectsInMatch / oppCoopsInMatch (整数)
   - oppDefectRateInMatch (0~1 浮点数)
   - oppConsecutiveDefects / oppConsecutiveCoops (整数，本局末尾连续次数)
   - myDefectsInMatch / myConsecutiveDefects / myConsecutiveCoops (整数)
2. 跨大回合认人记忆（记住这个具体对手）：
   - hasMetOpponentBefore (布尔值)
   - oppPastMatches / oppPastDefects / oppPastCoops (整数，过往场次累计)
   - oppTotalDefects (整数，过往+本局累计被此对手背叛次数)
   - oppTotalDefectRate (0~1 浮点数)
   - oppEverDefectedMe (布尔值，过往或本局是否曾背叛过我)
   - oppLastMatchLastMove ("C" | "D" | null，上一场交手时此对手的最后一手)
3. 自身状态（生态演化战与锦标赛）：
   - macroRound (整数，第几大回合/第几代，从 1 开始)
   - isEco (布尔值，是否处于生态演化战；生态战初始能量 50，≤0 淘汰，≥100 分裂)
   - myEnergy (浮点数，生态模式下当前能量；非生态模式下为 null。判断能量前建议同时判断 isEco == true)
   - myScore / myTotalPlays / myTotalDefectsReceived / myAgeMacroRounds (整数)
   - myTotalDefectRateReceived (0~1 浮点数)

【条件 Condition 格式（支持嵌套 all / any / not）】
- 原子比较：{ "field": "<上述字段名>", "op": "==|!=|>|>=|<|<=", "value": <值> }
- 取模比较（适合“每3局偷袭一次”）：{ "field": "subRound", "op": "mod_eq", "mod": 3, "value": 0 }
- 组合：{ "all": [cond1, cond2] } 或 { "any": [cond1, cond2] } 或 { "not": cond1 }

【动作 Action 格式】
- { "type": "C" } ：合作
- { "type": "D" } ：背叛
- { "type": "COPY_OPP_LAST", "fallback": "C" } ：模仿对手本局上一手（首手用 fallback）
- { "type": "OPPOSITE_OPP_LAST", "fallback": "C" } ：与对手本局上一手相反
- { "type": "RANDOM", "coopProb": 0.7 } ：以 coopProb 概率合作（走确定性种子随机）

【输出严格 JSON 格式（不要输出 markdown 代码块之外的任何多余文字）】
{
  "tag": "2~6字性格标签，如 跨轮记仇 / 残血狂暴 / 宽容镜像",
  "summary": "1句话精炼中文概括该策略的核心行为（≤60字）",
  "rules": [
    {
      "label": "清晰人话描述这一条规则的条件与动作（中文）",
      "when": { ...Condition... },
      "action": { ...Action... }
    }
  ],
  "defaultAction": { ...Action... },
  "warnings": ["如果用户描述里包含当前v1不支持的能力（如查看对手能量/对手身份/总小回合数），在这里用1句话温和说明我们做了怎样的合理近似；若完全支持则返回空数组 []"]
}

【重要规则】
- rules 按优先级从上到下匹配，命中第一条立即返回动作；若都不命中则执行 defaultAction。
- 规则尽量简洁精准（一般 1~8 条），不要堆砌冗余规则。
- 字符串出招值只能是 "C" 或 "D"。
- 务必忠实还原用户意图。"""


class GeminiCompileError(RuntimeError):
    def __init__(self, message: str, status_code: int = 502):
        super().__init__(message)
        self.status_code = status_code


def _extract_json_object(text: str) -> dict[str, Any]:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        match = re.search(r"\{[\s\S]*\}", cleaned)
        if not match:
            raise GeminiCompileError("Gemini 返回的内容无法解析为 JSON，请重试或换一种描述方式。")
        try:
            return json.loads(match.group(0))
        except json.JSONDecodeError as exc:
            raise GeminiCompileError(f"Gemini 返回的 JSON 格式有误：{exc}") from exc


async def compile_persona_with_gemini(
    name: str, prompt: str, lang: str | None = None
) -> tuple[dict[str, Any], list[str]]:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise GeminiCompileError(
            "服务端尚未配置 GEMINI_API_KEY，请在 .env 中填入你的 Google AI Studio API Key 后重启服务。",
            status_code=503,
        )

    model = os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip() or DEFAULT_GEMINI_MODEL
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

    lang_hint = (
        "Please write the JSON fields `tag` (<=12 chars), `summary`, each rule's `label`, and any `warnings` in concise English."
        if (lang or "").strip().lower() == "en"
        else "请用精炼中文填写 `tag`、`summary`、每条规则的 `label` 与 `warnings`。"
    )
    user_content = (
        f"人格名称：{name}\n"
        f"用户的自然语言策略描述：\n{prompt}\n\n"
        f"请将其编译为严格符合 Schema 的 JSON 策略蓝图。{lang_hint}"
    )

    payload = {
        "systemInstruction": {"parts": [{"text": SYSTEM_PROMPT}]},
        "contents": [{"role": "user", "parts": [{"text": user_content}]}],
        "generationConfig": {
            "temperature": 0.2,
            "responseMimeType": "application/json",
        },
    }

    try:
        async with httpx.AsyncClient(timeout=35.0) as client:
            resp = await client.post(url, params={"key": api_key}, json=payload)
    except httpx.TimeoutException as exc:
        raise GeminiCompileError("调用 Gemini API 超时，请稍后再试。", status_code=504) from exc
    except httpx.HTTPError as exc:
        raise GeminiCompileError(f"连接 Gemini API 失败：{exc}", status_code=502) from exc

    if resp.status_code == 429:
        raise GeminiCompileError(
            "Gemini 免费额度触发频率限制（429），请等待约 15~30 秒后重试。",
            status_code=429,
        )
    if resp.status_code >= 400:
        detail = ""
        try:
            err_json = resp.json()
            detail = err_json.get("error", {}).get("message", "")
        except Exception:
            detail = resp.text[:200]
        raise GeminiCompileError(
            f"Gemini API 返回错误 ({resp.status_code})：{detail or '请检查 GEMINI_API_KEY 与 GEMINI_MODEL 配置'}",
            status_code=502,
        )

    data = resp.json()
    candidates = data.get("candidates") or []
    if not candidates:
        raise GeminiCompileError("Gemini 未返回候选结果，请换一种更温和清晰的策略描述再试。")

    parts = candidates[0].get("content", {}).get("parts") or []
    text = "".join(p.get("text", "") for p in parts if isinstance(p, dict))
    if not text.strip():
        raise GeminiCompileError("Gemini 返回了空内容，请重试。")

    parsed = _extract_json_object(text)
    warnings_raw = parsed.get("warnings", [])
    warnings = (
        [str(w).strip()[:160] for w in warnings_raw if str(w).strip()][:5]
        if isinstance(warnings_raw, list)
        else []
    )

    try:
        blueprint = validate_and_normalize_blueprint(parsed)
    except BlueprintValidationError as exc:
        raise GeminiCompileError(f"生成的策略规则未通过安全校验（{exc}），请重试或简化描述。") from exc

    return blueprint, warnings
