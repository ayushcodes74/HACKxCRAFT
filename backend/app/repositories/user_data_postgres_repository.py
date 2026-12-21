"""PostgreSQL (Supabase) owner-scoped implementation of UserDataRepository."""

from __future__ import annotations

import json
import uuid
from datetime import date, datetime, timezone
from typing import Any

from sqlalchemy import text
from sqlalchemy.engine import Engine, RowMapping
from sqlalchemy.exc import IntegrityError

from app.exceptions import ConflictError, InvalidParametersError
from app.repositories.user_data_base import UserDataRepository
from app.schemas.family_plans import (
    FamilyMember,
    HealthcarePlan,
    PlanStatus,
    Reminder,
    UserProfile,
)


def _parse_uuid(value: str | None) -> str | None:
    if not value:
        return None
    try:
        return str(uuid.UUID(str(value).strip()))
    except (ValueError, AttributeError, TypeError):
        return None


def _encode_known_conditions(value: str | None) -> str:
    if value is None:
        return json.dumps([])
    cleaned = str(value).strip()
    if not cleaned:
        return json.dumps([])
    parts = [p.strip() for p in cleaned.split(",") if p.strip()]
    return json.dumps(parts if parts else [cleaned])


def _decode_known_conditions(raw: Any) -> str | None:
    if raw is None:
        return None
    if isinstance(raw, str):
        stripped = raw.strip()
        if not stripped:
            return None
        try:
            parsed = json.loads(stripped)
            if isinstance(parsed, list):
                items = [str(x).strip() for x in parsed if str(x).strip()]
                return ", ".join(items) or None
        except json.JSONDecodeError:
            return stripped
        return stripped
    if isinstance(raw, list):
        items = [str(x).strip() for x in raw if str(x).strip()]
        return ", ".join(items) or None
    return str(raw).strip() or None


def _decode_json_dict(raw: Any) -> dict[str, Any] | None:
    if raw is None:
        return None
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
            return parsed if isinstance(parsed, dict) else None
        except json.JSONDecodeError:
            return None
    return None


def _to_int_or_none(value: float | int | None) -> int | None:
    if value is None:
        return None
    return int(round(float(value)))


def _row_to_user(row: RowMapping) -> UserProfile:
    created_at = row["created_at"] or datetime.now(timezone.utc)
    lang = str(row.get("preferred_lang") or "en").strip().lower()
    if lang not in ("en", "hi"):
        lang = "en"
    return UserProfile(
        user_id=str(row["user_id"]),
        google_sub=str(row["google_sub"]),
        name=row.get("name"),
        email=row.get("email"),
        avatar_url=row.get("avatar_url"),
        preferred_lang=lang,  # type: ignore[arg-type]
        privacy_consent_accepted=bool(row.get("privacy_consent_accepted", False)),
        consent_timestamp=row.get("consent_timestamp"),
        created_at=created_at,
    )


def _row_to_member(row: RowMapping) -> FamilyMember:
    return FamilyMember(
        member_id=str(row["member_id"]),
        user_id=str(row["user_id"]),
        name=str(row["name"]),
        relation=row["relation"],
        age=row.get("age"),
        blood_group=row.get("blood_group"),
        known_conditions=_decode_known_conditions(row.get("known_conditions")),
    )


def _encode_plan_status_and_breakdown(
    status: str | None,
    breakdown: dict[str, Any] | None,
) -> tuple[str, dict[str, Any]]:
    """Map API PlanStatus onto DB CHECK constraint ('planned' | 'active' | 'completed')."""
    raw = str(status or "planned").strip().lower()
    bd = dict(breakdown or {})
    if raw == "cancelled":
        bd["_api_status"] = "cancelled"
        return ("completed", bd)
    bd.pop("_api_status", None)
    if raw not in ("planned", "active", "completed"):
        raw = "planned"
    return (raw, bd)


def _encode_reminder_type(value: str | None) -> str:
    """Map API ReminderType onto DB CHECK constraint ('appointment' | 'test' | 'medication')."""
    raw = str(value or "appointment").strip().lower()
    if raw in ("appointment", "test", "medication"):
        return raw
    return "appointment"


def _row_to_plan(row: RowMapping) -> HealthcarePlan:
    reg_date = row.get("registered_date") or date.today()
    bd = _decode_json_dict(row.get("itemized_breakdown_json"))
    raw_status = str(row.get("status") or "planned").strip().lower()
    if bd and bd.get("_api_status") == "cancelled":
        status = "cancelled"
        bd = {k: v for k, v in bd.items() if k != "_api_status"}
    elif raw_status in ("planned", "active", "completed", "cancelled"):
        status = raw_status
    else:
        status = "planned"
    return HealthcarePlan(
        plan_instance_id=str(row["plan_instance_id"]),
        member_id=str(row["member_id"]),
        hospital_id=row.get("hospital_id"),
        doctor_id=row.get("doctor_id"),
        treatment_name=str(row["treatment_name"]),
        room_category=row.get("room_category"),
        status=status,  # type: ignore[arg-type]
        registered_date=reg_date,
        budget_min_inr=float(row["budget_min_inr"]) if row.get("budget_min_inr") is not None else None,
        budget_expected_inr=(
            float(row["budget_expected_inr"]) if row.get("budget_expected_inr") is not None else None
        ),
        budget_max_inr=float(row["budget_max_inr"]) if row.get("budget_max_inr") is not None else None,
        estimated_savings_inr=(
            float(row["estimated_savings_inr"]) if row.get("estimated_savings_inr") is not None else None
        ),
        itemized_breakdown_json=bd,
        source="provider_supplied",
        data_status="unverified",
        last_verified=None,
    )


def _row_to_reminder(row: RowMapping) -> Reminder:
    due_dt = row["due_datetime"]
    created_at = row.get("created_at") or due_dt
    return Reminder(
        reminder_id=str(row["reminder_id"]),
        member_id=str(row["member_id"]),
        plan_instance_id=str(row["plan_instance_id"]) if row.get("plan_instance_id") else None,
        title=str(row["title"]),
        reminder_type=row["reminder_type"],
        due_datetime=due_dt,
        is_completed=bool(row.get("is_completed", False)),
        created_at=created_at,
    )


class PostgresUserDataRepository(UserDataRepository):
    """Persistent PostgreSQL repository enforcing strict user ownership on every query."""

    is_persistent: bool = True

    def __init__(self, engine: Engine) -> None:
        self._engine = engine
        self._reminders_has_created_at: bool | None = None

    def _check_reminders_created_at(self, conn: Any) -> bool:
        if self._reminders_has_created_at is None:
            found = conn.execute(
                text(
                    """
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public'
                      AND table_name = 'reminders'
                      AND column_name = 'created_at'
                    LIMIT 1
                    """
                )
            ).first()
            self._reminders_has_created_at = bool(found)
        return self._reminders_has_created_at

    def get_or_create_user(
        self,
        *,
        google_sub: str,
        name: str | None,
        email: str | None,
        avatar_url: str | None,
    ) -> UserProfile:
        with self._engine.begin() as conn:
            existing = conn.execute(
                text(
                    """
                    SELECT user_id, google_sub, name, email, avatar_url,
                           preferred_lang, privacy_consent_accepted, consent_timestamp, created_at
                    FROM users
                    WHERE google_sub = :google_sub
                    """
                ),
                {"google_sub": google_sub},
            ).mappings().first()

            if existing is not None:
                new_name = name if name is not None else existing["name"]
                new_email = email if email is not None else existing["email"]
                new_avatar = avatar_url if avatar_url is not None else existing["avatar_url"]
                if (
                    new_name != existing["name"]
                    or new_email != existing["email"]
                    or new_avatar != existing["avatar_url"]
                ):
                    try:
                        updated = conn.execute(
                            text(
                                """
                                UPDATE users
                                SET name = :name, email = :email, avatar_url = :avatar_url
                                WHERE user_id = :user_id
                                RETURNING user_id, google_sub, name, email, avatar_url,
                                          preferred_lang, privacy_consent_accepted, consent_timestamp, created_at
                                """
                            ),
                            {
                                "user_id": existing["user_id"],
                                "name": new_name,
                                "email": new_email,
                                "avatar_url": new_avatar,
                            },
                        ).mappings().one()
                        return _row_to_user(updated)
                    except IntegrityError as exc:
                        raise ConflictError(
                            code="email_already_registered",
                            message="That email is already linked to another sign-in identity.",
                            details={},
                        ) from exc
                return _row_to_user(existing)

            safe_email = (email or "").strip() or f"{google_sub}@placeholder.local"
            safe_name = (name or "").strip() or safe_email.split("@", 1)[0]
            try:
                created = conn.execute(
                    text(
                        """
                        INSERT INTO users (
                            google_sub, name, email, avatar_url, preferred_lang,
                            privacy_consent_accepted, consent_timestamp
                        )
                        VALUES (:google_sub, :name, :email, :avatar_url, 'en', TRUE, NOW())
                        RETURNING user_id, google_sub, name, email, avatar_url,
                                  preferred_lang, privacy_consent_accepted, consent_timestamp, created_at
                        """
                    ),
                    {
                        "google_sub": google_sub,
                        "name": safe_name,
                        "email": safe_email,
                        "avatar_url": avatar_url,
                    },
                ).mappings().one()
                return _row_to_user(created)
            except IntegrityError as exc:
                raise ConflictError(
                    code="email_already_registered",
                    message="An account with this email already exists under a different identity provider.",
                    details={},
                ) from exc

    def update_user_preferences(
        self,
        user_id: str,
        updates: dict[str, Any],
    ) -> UserProfile | None:
        uid = _parse_uuid(user_id)
        if uid is None:
            return None
        allowed = {"preferred_lang", "privacy_consent_accepted", "consent_timestamp"}
        filtered = {k: v for k, v in updates.items() if k in allowed}
        if not filtered:
            return None
        set_clauses = ", ".join(f"{col} = :{col}" for col in filtered)
        params = {**filtered, "user_id": uid}
        with self._engine.begin() as conn:
            row = conn.execute(
                text(
                    f"""
                    UPDATE users
                    SET {set_clauses}
                    WHERE user_id = CAST(:user_id AS uuid)
                    RETURNING user_id, google_sub, name, email, avatar_url,
                              preferred_lang, privacy_consent_accepted, consent_timestamp, created_at
                    """
                ),
                params,
            ).mappings().first()
            return _row_to_user(row) if row is not None else None

    # ------------------------------------------------------------------
    # Family members
    # ------------------------------------------------------------------

    def create_member(self, user_id: str, data: dict[str, Any]) -> FamilyMember:
        uid = _parse_uuid(user_id)
        if uid is None:
            raise InvalidParametersError(code="invalid_user_id", message="Invalid user identifier.")
        if data.get("age") is not None and not (0 <= int(data["age"]) <= 120):
            raise InvalidParametersError(
                code="validation_error",
                message="age must be between 0 and 120.",
                details={"field": "age"},
            )
        with self._engine.begin() as conn:
            row = conn.execute(
                text(
                    """
                    INSERT INTO family_members (
                        user_id, name, relation, age, blood_group,
                        known_conditions
                    )
                    VALUES (
                        CAST(:user_id AS uuid), :name, :relation, :age, :blood_group,
                        CAST(:known_conditions AS jsonb)
                    )
                    RETURNING member_id, user_id, name, relation, age, blood_group,
                              known_conditions
                    """
                ),
                {
                    "user_id": uid,
                    "name": data["name"],
                    "relation": data["relation"],
                    "age": data.get("age"),
                    "blood_group": data.get("blood_group"),
                    "known_conditions": _encode_known_conditions(data.get("known_conditions")),
                },
            ).mappings().one()
            return _row_to_member(row)

    def list_members(self, user_id: str) -> list[FamilyMember]:
        uid = _parse_uuid(user_id)
        if uid is None:
            return []
        with self._engine.connect() as conn:
            rows = conn.execute(
                text(
                    """
                    SELECT member_id, user_id, name, relation, age, blood_group,
                           known_conditions
                    FROM family_members
                    WHERE user_id = CAST(:user_id AS uuid)
                    ORDER BY created_at ASC, member_id ASC
                    """
                ),
                {"user_id": uid},
            ).mappings().all()
            return [_row_to_member(r) for r in rows]

    def get_member(self, user_id: str, member_id: str) -> FamilyMember | None:
        uid = _parse_uuid(user_id)
        mid = _parse_uuid(member_id)
        if uid is None or mid is None:
            return None
        with self._engine.connect() as conn:
            row = conn.execute(
                text(
                    """
                    SELECT member_id, user_id, name, relation, age, blood_group,
                           known_conditions
                    FROM family_members
                    WHERE member_id = CAST(:member_id AS uuid)
                      AND user_id = CAST(:user_id AS uuid)
                    """
                ),
                {"member_id": mid, "user_id": uid},
            ).mappings().first()
            return _row_to_member(row) if row is not None else None

    def update_member(
        self, user_id: str, member_id: str, updates: dict[str, Any]
    ) -> FamilyMember | None:
        uid = _parse_uuid(user_id)
        mid = _parse_uuid(member_id)
        if uid is None or mid is None:
            return None
        if "age" in updates and updates["age"] is not None and not (0 <= int(updates["age"]) <= 120):
            raise InvalidParametersError(
                code="validation_error",
                message="age must be between 0 and 120.",
                details={"field": "age"},
            )
        allowed = {
            "name",
            "relation",
            "age",
            "blood_group",
            "known_conditions",
        }
        set_parts: list[str] = []
        params: dict[str, Any] = {"member_id": mid, "user_id": uid}
        effective_updates = dict(updates)
        if "status" in effective_updates:
            current_bd = effective_updates.get("itemized_breakdown_json")
            if current_bd is None:
                existing_plan = self.get_plan(user_id, plan_instance_id)
                if existing_plan is None:
                    return None
                current_bd = existing_plan.itemized_breakdown_json
            db_status, db_breakdown = _encode_plan_status_and_breakdown(
                effective_updates["status"], current_bd
            )
            effective_updates["status"] = db_status
            effective_updates["itemized_breakdown_json"] = db_breakdown
        for key, val in effective_updates.items():
            if key not in allowed:
                continue
            if key == "known_conditions":
                set_parts.append("known_conditions = CAST(:known_conditions AS jsonb)")
                params["known_conditions"] = _encode_known_conditions(val)
            else:
                set_parts.append(f"{key} = :{key}")
                params[key] = val
        if not set_parts:
            return self.get_member(user_id, member_id)
        with self._engine.begin() as conn:
            row = conn.execute(
                text(
                    f"""
                    UPDATE family_members
                    SET {", ".join(set_parts)}
                    WHERE member_id = CAST(:member_id AS uuid)
                      AND user_id = CAST(:user_id AS uuid)
                    RETURNING member_id, user_id, name, relation, age, blood_group,
                              known_conditions
                    """
                ),
                params,
            ).mappings().first()
            return _row_to_member(row) if row is not None else None

    def count_related_records(self, user_id: str, member_id: str) -> tuple[int, int]:
        uid = _parse_uuid(user_id)
        mid = _parse_uuid(member_id)
        if uid is None or mid is None:
            return (0, 0)
        with self._engine.connect() as conn:
            owned = conn.execute(
                text(
                    """
                    SELECT 1 FROM family_members
                    WHERE member_id = CAST(:member_id AS uuid)
                      AND user_id = CAST(:user_id AS uuid)
                    """
                ),
                {"member_id": mid, "user_id": uid},
            ).first()
            if owned is None:
                return (0, 0)
            plan_count = conn.execute(
                text("SELECT COUNT(*) FROM healthcare_plans WHERE member_id = CAST(:mid AS uuid)"),
                {"mid": mid},
            ).scalar_one()
            reminder_count = conn.execute(
                text("SELECT COUNT(*) FROM reminders WHERE member_id = CAST(:mid AS uuid)"),
                {"mid": mid},
            ).scalar_one()
            return (int(plan_count), int(reminder_count))

    def delete_member(self, user_id: str, member_id: str) -> bool:
        uid = _parse_uuid(user_id)
        mid = _parse_uuid(member_id)
        if uid is None or mid is None:
            return False
        with self._engine.begin() as conn:
            result = conn.execute(
                text(
                    """
                    DELETE FROM family_members
                    WHERE member_id = CAST(:member_id AS uuid)
                      AND user_id = CAST(:user_id AS uuid)
                    """
                ),
                {"member_id": mid, "user_id": uid},
            )
            return result.rowcount > 0

    # ------------------------------------------------------------------
    # Healthcare plans
    # ------------------------------------------------------------------

    def create_plan(
        self, user_id: str, member_id: str, data: dict[str, Any]
    ) -> HealthcarePlan | None:
        uid = _parse_uuid(user_id)
        mid = _parse_uuid(member_id)
        if uid is None or mid is None:
            return None
        with self._engine.begin() as conn:
            owned = conn.execute(
                text(
                    """
                    SELECT 1 FROM family_members
                    WHERE member_id = CAST(:mid AS uuid) AND user_id = CAST(:uid AS uuid)
                    """
                ),
                {"mid": mid, "uid": uid},
            ).first()
            if owned is None:
                return None
            db_status, db_breakdown = _encode_plan_status_and_breakdown(
                data.get("status"), data.get("itemized_breakdown_json")
            )
            try:
                row = conn.execute(
                    text(
                        """
                        INSERT INTO healthcare_plans (
                            member_id, hospital_id, doctor_id, treatment_name, room_category,
                            status, registered_date, budget_min_inr, budget_expected_inr,
                            budget_max_inr, estimated_savings_inr, itemized_breakdown_json
                        )
                        VALUES (
                            CAST(:member_id AS uuid), :hospital_id, :doctor_id, :treatment_name, :room_category,
                            :status, :registered_date, :budget_min_inr, :budget_expected_inr,
                            :budget_max_inr, :estimated_savings_inr, CAST(:itemized_breakdown_json AS jsonb)
                        )
                        RETURNING plan_instance_id, member_id, hospital_id, doctor_id, treatment_name,
                                  room_category, status, registered_date, budget_min_inr,
                                  budget_expected_inr, budget_max_inr, estimated_savings_inr,
                                  itemized_breakdown_json
                        """
                    ),
                    {
                        "member_id": mid,
                        "hospital_id": data.get("hospital_id"),
                        "doctor_id": data.get("doctor_id"),
                        "treatment_name": data["treatment_name"],
                        "room_category": data.get("room_category"),
                        "status": db_status,
                        "registered_date": data.get("registered_date") or date.today(),
                        "budget_min_inr": _to_int_or_none(data.get("budget_min_inr")),
                        "budget_expected_inr": _to_int_or_none(data.get("budget_expected_inr")),
                        "budget_max_inr": _to_int_or_none(data.get("budget_max_inr")),
                        "estimated_savings_inr": _to_int_or_none(data.get("estimated_savings_inr")),
                        "itemized_breakdown_json": json.dumps(db_breakdown),
                    },
                ).mappings().one()
            except IntegrityError as exc:
                raise InvalidParametersError(
                    code="invalid_reference",
                    message="Referenced hospital_id or doctor_id does not exist in database.",
                    details={},
                ) from exc
            return _row_to_plan(row)

    def list_plans(
        self,
        user_id: str,
        *,
        member_id: str | None = None,
        status: PlanStatus | None = None,
    ) -> list[HealthcarePlan]:
        uid = _parse_uuid(user_id)
        if uid is None:
            return []
        where_parts = ["fm.user_id = CAST(:uid AS uuid)"]
        params: dict[str, Any] = {"uid": uid}
        if member_id is not None:
            mid = _parse_uuid(member_id)
            if mid is None:
                return []
            where_parts.append("hp.member_id = CAST(:mid AS uuid)")
            params["mid"] = mid
        if status is not None:
            if status == "cancelled":
                where_parts.append("hp.itemized_breakdown_json->>'_api_status' = 'cancelled'")
            else:
                where_parts.append("hp.status = :status")
                where_parts.append("COALESCE(hp.itemized_breakdown_json->>'_api_status', '') <> 'cancelled'")
                params["status"] = status
        with self._engine.connect() as conn:
            rows = conn.execute(
                text(
                    f"""
                    SELECT hp.plan_instance_id, hp.member_id, hp.hospital_id, hp.doctor_id,
                           hp.treatment_name, hp.room_category, hp.status, hp.registered_date,
                           hp.budget_min_inr, hp.budget_expected_inr, hp.budget_max_inr,
                           hp.estimated_savings_inr, hp.itemized_breakdown_json
                    FROM healthcare_plans hp
                    JOIN family_members fm ON fm.member_id = hp.member_id
                    WHERE {" AND ".join(where_parts)}
                    ORDER BY hp.registered_date DESC, hp.plan_instance_id DESC
                    """
                ),
                params,
            ).mappings().all()
            return [_row_to_plan(r) for r in rows]

    def get_plan(self, user_id: str, plan_instance_id: str) -> HealthcarePlan | None:
        uid = _parse_uuid(user_id)
        pid = _parse_uuid(plan_instance_id)
        if uid is None or pid is None:
            return None
        with self._engine.connect() as conn:
            row = conn.execute(
                text(
                    """
                    SELECT hp.plan_instance_id, hp.member_id, hp.hospital_id, hp.doctor_id,
                           hp.treatment_name, hp.room_category, hp.status, hp.registered_date,
                           hp.budget_min_inr, hp.budget_expected_inr, hp.budget_max_inr,
                           hp.estimated_savings_inr, hp.itemized_breakdown_json
                    FROM healthcare_plans hp
                    JOIN family_members fm ON fm.member_id = hp.member_id
                    WHERE hp.plan_instance_id = CAST(:pid AS uuid)
                      AND fm.user_id = CAST(:uid AS uuid)
                    """
                ),
                {"pid": pid, "uid": uid},
            ).mappings().first()
            return _row_to_plan(row) if row is not None else None

    def update_plan(
        self, user_id: str, plan_instance_id: str, updates: dict[str, Any]
    ) -> HealthcarePlan | None:
        uid = _parse_uuid(user_id)
        pid = _parse_uuid(plan_instance_id)
        if uid is None or pid is None:
            return None
        allowed = {
            "hospital_id",
            "doctor_id",
            "treatment_name",
            "room_category",
            "status",
            "registered_date",
            "budget_min_inr",
            "budget_expected_inr",
            "budget_max_inr",
            "estimated_savings_inr",
            "itemized_breakdown_json",
        }
        int_cols = {"budget_min_inr", "budget_expected_inr", "budget_max_inr", "estimated_savings_inr"}
        set_parts: list[str] = []
        params: dict[str, Any] = {"pid": pid, "uid": uid}
        effective_updates = dict(updates)
        if "status" in effective_updates:
            current_bd = effective_updates.get("itemized_breakdown_json")
            if current_bd is None:
                existing_plan = self.get_plan(user_id, plan_instance_id)
                if existing_plan is None:
                    return None
                current_bd = existing_plan.itemized_breakdown_json
            db_status, db_breakdown = _encode_plan_status_and_breakdown(
                effective_updates["status"], current_bd
            )
            effective_updates["status"] = db_status
            effective_updates["itemized_breakdown_json"] = db_breakdown
        for key, val in effective_updates.items():
            if key not in allowed:
                continue
            if key == "itemized_breakdown_json":
                set_parts.append("itemized_breakdown_json = CAST(:itemized_breakdown_json AS jsonb)")
                params["itemized_breakdown_json"] = json.dumps(val or {})
            elif key in int_cols:
                set_parts.append(f"{key} = :{key}")
                params[key] = _to_int_or_none(val)
            else:
                set_parts.append(f"{key} = :{key}")
                params[key] = val
        if not set_parts:
            return self.get_plan(user_id, plan_instance_id)
        with self._engine.begin() as conn:
            try:
                row = conn.execute(
                    text(
                        f"""
                        UPDATE healthcare_plans hp
                        SET {", ".join(set_parts)}
                        FROM family_members fm
                        WHERE hp.member_id = fm.member_id
                          AND hp.plan_instance_id = CAST(:pid AS uuid)
                          AND fm.user_id = CAST(:uid AS uuid)
                        RETURNING hp.plan_instance_id, hp.member_id, hp.hospital_id, hp.doctor_id,
                                  hp.treatment_name, hp.room_category, hp.status, hp.registered_date,
                                  hp.budget_min_inr, hp.budget_expected_inr, hp.budget_max_inr,
                                  hp.estimated_savings_inr, hp.itemized_breakdown_json
                        """
                    ),
                    params,
                ).mappings().first()
            except IntegrityError as exc:
                raise InvalidParametersError(
                    code="invalid_reference",
                    message="Referenced hospital_id or doctor_id does not exist in database.",
                    details={},
                ) from exc
            return _row_to_plan(row) if row is not None else None

    def delete_plan(self, user_id: str, plan_instance_id: str) -> bool:
        uid = _parse_uuid(user_id)
        pid = _parse_uuid(plan_instance_id)
        if uid is None or pid is None:
            return False
        with self._engine.begin() as conn:
            conn.execute(
                text(
                    """
                    UPDATE reminders r
                    SET plan_instance_id = NULL
                    FROM family_members fm
                    WHERE r.member_id = fm.member_id
                      AND r.plan_instance_id = CAST(:pid AS uuid)
                      AND fm.user_id = CAST(:uid AS uuid)
                    """
                ),
                {"pid": pid, "uid": uid},
            )
            res = conn.execute(
                text(
                    """
                    DELETE FROM healthcare_plans hp
                    USING family_members fm
                    WHERE hp.member_id = fm.member_id
                      AND hp.plan_instance_id = CAST(:pid AS uuid)
                      AND fm.user_id = CAST(:uid AS uuid)
                    """
                ),
                {"pid": pid, "uid": uid},
            )
            return res.rowcount > 0

    # ------------------------------------------------------------------
    # Reminders
    # ------------------------------------------------------------------

    def create_reminder(
        self, user_id: str, member_id: str, data: dict[str, Any]
    ) -> Reminder | None:
        uid = _parse_uuid(user_id)
        mid = _parse_uuid(member_id)
        if uid is None or mid is None:
            return None
        pid = _parse_uuid(data.get("plan_instance_id")) if data.get("plan_instance_id") else None
        if data.get("plan_instance_id") and pid is None:
            return None
        with self._engine.begin() as conn:
            owned = conn.execute(
                text(
                    """
                    SELECT 1 FROM family_members
                    WHERE member_id = CAST(:mid AS uuid) AND user_id = CAST(:uid AS uuid)
                    """
                ),
                {"mid": mid, "uid": uid},
            ).first()
            if owned is None:
                return None
            has_created = self._check_reminders_created_at(conn)
            ret_cols = (
                "reminder_id, member_id, plan_instance_id, title, reminder_type, "
                "due_datetime, is_completed" + (", created_at" if has_created else "")
            )
            row = conn.execute(
                text(
                    f"""
                    INSERT INTO reminders (
                        member_id, plan_instance_id, title, reminder_type, due_datetime, is_completed
                    )
                    VALUES (
                        CAST(:member_id AS uuid), CAST(:plan_instance_id AS uuid),
                        :title, :reminder_type, :due_datetime, FALSE
                    )
                    RETURNING {ret_cols}
                    """
                ),
                {
                    "member_id": mid,
                    "plan_instance_id": pid,
                    "title": data["title"],
                    "reminder_type": _encode_reminder_type(data["reminder_type"]),
                    "due_datetime": data["due_datetime"],
                },
            ).mappings().one()
            return _row_to_reminder(row)

    def list_reminders(
        self,
        user_id: str,
        *,
        member_id: str | None = None,
        upcoming_only: bool = False,
        is_completed: bool | None = None,
        now: datetime | None = None,
    ) -> list[Reminder]:
        uid = _parse_uuid(user_id)
        if uid is None:
            return []
        where_parts = ["fm.user_id = CAST(:uid AS uuid)"]
        params: dict[str, Any] = {"uid": uid}
        if member_id is not None:
            mid = _parse_uuid(member_id)
            if mid is None:
                return []
            where_parts.append("r.member_id = CAST(:mid AS uuid)")
            params["mid"] = mid
        if is_completed is not None:
            where_parts.append("r.is_completed = :is_completed")
            params["is_completed"] = is_completed
        if upcoming_only:
            where_parts.append("r.due_datetime >= :cutoff")
            params["cutoff"] = now or datetime.now(timezone.utc)
        with self._engine.connect() as conn:
            has_created = self._check_reminders_created_at(conn)
            sel_cols = (
                "r.reminder_id, r.member_id, r.plan_instance_id, r.title, "
                "r.reminder_type, r.due_datetime, r.is_completed"
                + (", r.created_at" if has_created else "")
            )
            rows = conn.execute(
                text(
                    f"""
                    SELECT {sel_cols}
                    FROM reminders r
                    JOIN family_members fm ON fm.member_id = r.member_id
                    WHERE {" AND ".join(where_parts)}
                    ORDER BY r.due_datetime ASC, r.reminder_id ASC
                    """
                ),
                params,
            ).mappings().all()
            return [_row_to_reminder(r) for r in rows]

    def get_reminder(self, user_id: str, reminder_id: str) -> Reminder | None:
        uid = _parse_uuid(user_id)
        rid = _parse_uuid(reminder_id)
        if uid is None or rid is None:
            return None
        with self._engine.connect() as conn:
            has_created = self._check_reminders_created_at(conn)
            sel_cols = (
                "r.reminder_id, r.member_id, r.plan_instance_id, r.title, "
                "r.reminder_type, r.due_datetime, r.is_completed"
                + (", r.created_at" if has_created else "")
            )
            row = conn.execute(
                text(
                    f"""
                    SELECT {sel_cols}
                    FROM reminders r
                    JOIN family_members fm ON fm.member_id = r.member_id
                    WHERE r.reminder_id = CAST(:rid AS uuid)
                      AND fm.user_id = CAST(:uid AS uuid)
                    """
                ),
                {"rid": rid, "uid": uid},
            ).mappings().first()
            return _row_to_reminder(row) if row is not None else None

    def update_reminder(
        self, user_id: str, reminder_id: str, updates: dict[str, Any]
    ) -> Reminder | None:
        uid = _parse_uuid(user_id)
        rid = _parse_uuid(reminder_id)
        if uid is None or rid is None:
            return None
        allowed = {"title", "due_datetime", "is_completed"}
        set_parts: list[str] = []
        params: dict[str, Any] = {"rid": rid, "uid": uid}
        for key, val in updates.items():
            if key not in allowed:
                continue
            set_parts.append(f"{key} = :{key}")
            params[key] = val
        if not set_parts:
            return self.get_reminder(user_id, reminder_id)
        with self._engine.begin() as conn:
            has_created = self._check_reminders_created_at(conn)
            ret_cols = (
                "r.reminder_id, r.member_id, r.plan_instance_id, r.title, "
                "r.reminder_type, r.due_datetime, r.is_completed"
                + (", r.created_at" if has_created else "")
            )
            row = conn.execute(
                text(
                    f"""
                    UPDATE reminders r
                    SET {", ".join(set_parts)}
                    FROM family_members fm
                    WHERE r.member_id = fm.member_id
                      AND r.reminder_id = CAST(:rid AS uuid)
                      AND fm.user_id = CAST(:uid AS uuid)
                    RETURNING {ret_cols}
                    """
                ),
                params,
            ).mappings().first()
            return _row_to_reminder(row) if row is not None else None

    def delete_reminder(self, user_id: str, reminder_id: str) -> bool:
        uid = _parse_uuid(user_id)
        rid = _parse_uuid(reminder_id)
        if uid is None or rid is None:
            return False
        with self._engine.begin() as conn:
            res = conn.execute(
                text(
                    """
                    DELETE FROM reminders r
                    USING family_members fm
                    WHERE r.member_id = fm.member_id
                      AND r.reminder_id = CAST(:rid AS uuid)
                      AND fm.user_id = CAST(:uid AS uuid)
                    """
                ),
                {"rid": rid, "uid": uid},
            )
            return res.rowcount > 0

    def list_users_for_admin(self) -> list[dict[str, Any]]:
        """Return safe account metadata + per-user activity counts (no medical content)."""
        with self._engine.connect() as conn:
            existing_tables = {
                str(r[0])
                for r in conn.execute(
                    text(
                        """
                        SELECT table_name
                        FROM information_schema.tables
                        WHERE table_schema = 'public'
                          AND table_name IN ('health_records', 'record_shares')
                        """
                    )
                ).fetchall()
            }
            records_expr = (
                """
                (SELECT COUNT(*)
                 FROM health_records hr
                 JOIN family_members fm_r ON fm_r.member_id = hr.member_id
                 WHERE fm_r.user_id = u.user_id)
                """
                if "health_records" in existing_tables
                else "0"
            )
            shares_expr = (
                """
                (SELECT COUNT(*)
                 FROM record_shares rs
                 WHERE rs.user_id = u.user_id)
                """
                if "record_shares" in existing_tables
                else "0"
            )
            rows = conn.execute(
                text(
                    f"""
                    SELECT
                        u.user_id,
                        u.google_sub,
                        u.name,
                        u.email,
                        u.preferred_lang,
                        u.privacy_consent_accepted,
                        u.consent_timestamp,
                        u.created_at,
                        (SELECT COUNT(*) FROM family_members fm WHERE fm.user_id = u.user_id) AS members_count,
                        (SELECT COUNT(*) FROM healthcare_plans hp
                         JOIN family_members fm_p ON fm_p.member_id = hp.member_id
                         WHERE fm_p.user_id = u.user_id) AS plans_count,
                        (SELECT COUNT(*) FROM reminders rm
                         JOIN family_members fm_m ON fm_m.member_id = rm.member_id
                         WHERE fm_m.user_id = u.user_id) AS reminders_count,
                        {records_expr} AS records_count,
                        {shares_expr} AS shares_count
                    FROM users u
                    ORDER BY u.created_at DESC NULLS LAST
                    """
                )
            ).mappings().all()

            result: list[dict[str, Any]] = []
            for row in rows:
                sub = str(row.get("google_sub") or "")
                provider = "firebase" if sub.startswith("firebase:") else "google"
                result.append(
                    {
                        "user_id": str(row["user_id"]),
                        "name": row.get("name"),
                        "email": row.get("email"),
                        "auth_provider": provider,
                        "preferred_lang": str(row.get("preferred_lang") or "en").strip().lower(),
                        "privacy_consent_accepted": bool(row.get("privacy_consent_accepted", False)),
                        "consent_timestamp": row.get("consent_timestamp"),
                        "created_at": row.get("created_at"),
                        "members_count": int(row.get("members_count") or 0),
                        "plans_count": int(row.get("plans_count") or 0),
                        "reminders_count": int(row.get("reminders_count") or 0),
                        "records_count": int(row.get("records_count") or 0),
                        "shares_count": int(row.get("shares_count") or 0),
                    }
                )
            return result
