"""Mirror agent-side writes into the App's Supabase tables (best effort, opt-in).

The App (Expo) stores everything in Supabase Postgres. When the server has
`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_USER_MAP` configured,
records created through the agent (confirmed chat writes / REST writes) are also
inserted into the corresponding Supabase tables for the mapped App user, so the
record shows up in the App without any change to the App.

Properties:
- opt-in: with no config, every method is a no-op that returns False;
- best effort: network/HTTP failures are logged and never fail the agent request;
- never trusts input: mapped uuid + mapped enum values only, no SQL is built here;
- identity: `SUPABASE_USER_MAP` maps agent usernames to Supabase auth user ids,
  e.g. `{"demo": "0b0e...-uuid"}` (or `demo=uuid,demo2=uuid2`).

Read direction (App -> agent) is intentionally not done by scraping Postgres:
the App pushes the few fields the agent cannot otherwise see through
`PUT /api/steps`, and profile/meal/weight/exercise reads stay in the agent's own
SQLite store for now (see docs/sdd/02-design.md §12.9).
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

import httpx

from .config import settings

logger = logging.getLogger("weightmate.sync")

MEAL_TYPE_MAP = {"breakfast": "breakfast", "lunch": "lunch", "dinner": "dinner", "snack": "snack", "meal": "snack"}

_EXERCISE_KEYWORDS: tuple[tuple[tuple[str, ...], str], ...] = (
    (("跑", "run", "jog"), "running"),
    (("走", "walk", "散步"), "walking"),
    (("骑车", "骑行", "单车", "bike", "cycl"), "cycling"),
    (("游泳", "swim"), "swimming"),
    (("力量", "深蹲", "举铁", "俯卧撑", "哑铃", "strength", "训练"), "strength"),
    (("瑜伽", "拉伸", "yoga", "stretch"), "yoga"),
    (("太极", "八段锦", "金刚", "气功", "qigong", "taichi", "workout", "操"), "workout"),
)


def _utc_iso(value: Any) -> str:
    if isinstance(value, datetime):
        dt = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).isoformat()
    if isinstance(value, str) and value:
        return value
    return datetime.now(timezone.utc).isoformat()


def map_exercise_type(activity: str) -> str:
    text = (activity or "").lower()
    for keywords, value in _EXERCISE_KEYWORDS:
        if any(keyword in text for keyword in keywords):
            return value
    return "other"


def parse_user_map(raw: str) -> dict[str, str]:
    """Accepts JSON object or `demo=uuid,demo2=uuid2`; ignores malformed entries."""
    raw = (raw or "").strip()
    if not raw:
        return {}
    try:
        import json

        data = json.loads(raw)
        if isinstance(data, dict):
            return {str(k).strip().lower(): str(v).strip() for k, v in data.items() if str(k).strip() and str(v).strip()}
    except Exception:  # noqa: BLE001 - fall back to key=value pairs
        pass
    out: dict[str, str] = {}
    for pair in raw.split(","):
        if "=" in pair:
            key, _, value = pair.partition("=")
            if key.strip() and value.strip():
                out[key.strip().lower()] = value.strip()
    return out


class SupabaseSink:
    def __init__(
        self,
        base_url: str = "",
        service_key: str = "",
        user_map: str | dict[str, str] = "",
        transport: httpx.AsyncBaseTransport | None = None,
        timeout: float = 8.0,
    ) -> None:
        self.base_url = (base_url or "").rstrip("/")
        self.service_key = service_key or ""
        self.user_map: dict[str, str] = user_map if isinstance(user_map, dict) else parse_user_map(user_map)
        # test hook: an httpx.MockTransport can be injected
        self._transport = transport
        self._timeout = timeout

    @property
    def enabled(self) -> bool:
        return bool(self.base_url and self.service_key and self.user_map)

    def resolve(self, username: str) -> str | None:
        if not self.enabled:
            return None
        return self.user_map.get((username or "").strip().lower())

    def _headers(self, prefer: str | None = None) -> dict[str, str]:
        headers = {
            "apikey": self.service_key,
            "Authorization": f"Bearer {self.service_key}",
            "Content-Type": "application/json",
        }
        if prefer:
            headers["Prefer"] = prefer
        return headers

    async def _send(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, str] | None = None,
        json: Any = None,
        prefer: str | None = None,
    ) -> bool:
        if not self.enabled:
            return False
        try:
            async with httpx.AsyncClient(
                base_url=f"{self.base_url}/rest/v1",
                headers=self._headers(prefer),
                timeout=self._timeout,
                transport=self._transport,
            ) as client:
                resp = await client.request(method, path, params=params, json=json)
                resp.raise_for_status()
            return True
        except Exception as exc:  # noqa: BLE001 - mirroring must never break the agent write
            logger.warning("supabase mirror failed [%s %s]: %s", method, path, exc)
            return False

    # -- individual mirrors ------------------------------------------------

    async def push_meal(self, username: str, meal: dict[str, Any]) -> bool:
        uid = self.resolve(username)
        if not uid:
            return False
        row = {
            "user_id": uid,
            "consumed_at": _utc_iso(meal.get("eaten_at") or meal.get("created_at")),
            "meal_type": MEAL_TYPE_MAP.get(str(meal.get("meal_type") or "meal"), "snack"),
            "name": str(meal.get("food_name") or "")[:120],
            "kcal": float(meal.get("kcal") or 0),
            "protein_g": float(meal.get("protein_g") or 0),
            "carbs_g": float(meal.get("carbs_g") or 0),
            "fat_g": float(meal.get("fat_g") or 0),
            "source": "ai_estimate" if meal.get("source") == "vision" else "manual",
        }
        if not row["name"] or row["kcal"] < 0 or row["kcal"] > 20000:
            return False
        return await self._send("POST", "/food_records", json=row, prefer="return=minimal")

    async def push_weight(self, username: str, weight_kg: float, measured_at: Any = None) -> bool:
        uid = self.resolve(username)
        if not uid or not (20 <= float(weight_kg) <= 400):
            return False
        row = {
            "user_id": uid,
            "measured_at": _utc_iso(measured_at),
            "weight_kg": round(float(weight_kg), 1),
            "source": "manual",
        }
        return await self._send("POST", "/weight_records", json=row, prefer="return=minimal")

    async def push_exercise(self, username: str, exercise: dict[str, Any]) -> bool:
        uid = self.resolve(username)
        if not uid:
            return False
        duration = int(exercise.get("duration_min") or 0)
        if duration < 1 or duration > 1440:
            return False
        row = {
            "user_id": uid,
            "started_at": _utc_iso(exercise.get("started_at")),
            "type": map_exercise_type(str(exercise.get("activity") or "")),
            "duration_min": duration,
            "intensity": exercise.get("intensity") if exercise.get("intensity") in ("low", "moderate", "high") else "moderate",
            "kcal_burned": int(round(float(exercise.get("kcal_burned") or 0))),
            "source": "formula" if exercise.get("kcal_estimated") else "manual",
        }
        if row["kcal_burned"] < 0 or row["kcal_burned"] > 10000:
            return False
        return await self._send("POST", "/exercise_records", json=row, prefer="return=minimal")

    async def push_profile(self, username: str, profile: dict[str, Any]) -> bool:
        uid = self.resolve(username)
        if not uid:
            return False
        row: dict[str, Any] = {
            "id": uid,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        if profile.get("activity_level") in ("sedentary", "light", "moderate", "active", "very_active"):
            row["activity_level"] = profile["activity_level"]
        if isinstance(profile.get("timezone"), str) and profile["timezone"]:
            row["timezone"] = profile["timezone"][:64]
        return await self._send("POST", "/user_profiles", params={"on_conflict": "id"}, json=row, prefer="resolution=merge-duplicates,return=minimal")

    async def push_goal(self, username: str, profile: dict[str, Any]) -> bool:
        uid = self.resolve(username)
        if not uid:
            return False
        goal_type = profile.get("goal_type")
        if goal_type not in ("lose", "maintain", "gain"):
            return False
        patch: dict[str, Any] = {"type": goal_type, "updated_at": datetime.now(timezone.utc).isoformat()}
        target = profile.get("target_weight_kg")
        if target is not None and 20 <= float(target) <= 400:
            patch["target_weight_kg"] = round(float(target), 1)
        rate = profile.get("weekly_rate_kg")
        if rate is not None and -1.5 <= float(rate) <= 1.5:
            patch["weekly_rate_kg"] = round(float(rate), 2)
        # update the active goal in place; never create a goal row without a start weight
        return await self._send(
            "PATCH",
            "/health_goals",
            params={"user_id": f"eq.{uid}", "is_active": "eq.true"},
            json=patch,
            prefer="return=minimal",
        )

    # -- dispatcher used after a confirmed tool write -----------------------

    async def push_tool_result(self, username: str, tool_name: str, result: dict[str, Any]) -> None:
        if not self.enabled or not isinstance(result, dict) or not result.get("ok"):
            return
        if result.get("deduplicated"):
            return  # a replayed/deduped write must not create a second App row
        try:
            if tool_name == "log_meal" and result.get("meal"):
                await self.push_meal(username, result["meal"])
            elif tool_name == "log_weight":
                await self.push_weight(username, float(result.get("weight_kg") or 0))
            elif tool_name == "add_exercise_record":
                await self.push_exercise(username, result)
            elif tool_name == "update_user_profile" and isinstance(result.get("profile"), dict):
                profile = result["profile"]
                await self.push_profile(username, profile)
                await self.push_goal(username, profile)
        except Exception:  # noqa: BLE001 - defensive: best effort only
            logger.exception("supabase mirror dispatch failed for tool %s", tool_name)


sync_sink = SupabaseSink(
    base_url=settings.supabase_url,
    service_key=settings.supabase_service_role_key,
    user_map=settings.supabase_user_map,
)
