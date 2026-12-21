"""LOCAL DEMO-ONLY in-memory implementation of UserDataRepository.

WARNING:
- NOT persistent, NOT multi-worker safe, and NOT production safe.
- Blocked automatically when ``APP_ENV=production`` in ``user_data_provider.py``.
- Intended solely for local development and unit testing until database teammates
  plug in a persistent owner-scoped adapter.
"""

from __future__ import annotations

import threading
import uuid
from datetime import datetime, timezone
from typing import Any

from app.repositories.user_data_base import UserDataRepository
from app.schemas.family_plans import (
    FamilyMember,
    HealthcarePlan,
    PlanStatus,
    Reminder,
    UserProfile,
)


class InMemoryDemoUserDataRepository(UserDataRepository):
    """Thread-safe local demo-only store enforcing strict owner scoping."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._users_by_id: dict[str, UserProfile] = {}
        self._user_id_by_sub: dict[str, str] = {}
        self._members: dict[str, FamilyMember] = {}
        self._plans: dict[str, HealthcarePlan] = {}
        self._reminders: dict[str, Reminder] = {}

    def get_or_create_user(
        self,
        *,
        google_sub: str,
        name: str | None,
        email: str | None,
        avatar_url: str | None,
    ) -> UserProfile:
        with self._lock:
            existing_id = self._user_id_by_sub.get(google_sub)
            if existing_id is not None:
                user = self._users_by_id[existing_id]
                updated = user.model_copy(
                    update={
                        "name": name if name is not None else user.name,
                        "email": email if email is not None else user.email,
                        "avatar_url": (
                            avatar_url if avatar_url is not None else user.avatar_url
                        ),
                    }
                )
                self._users_by_id[existing_id] = updated
                return updated.model_copy(deep=True)

            user_id = str(uuid.uuid4())
            user = UserProfile(
                user_id=user_id,
                google_sub=google_sub,
                name=name,
                email=email,
                avatar_url=avatar_url,
                preferred_lang="en",
                privacy_consent_accepted=False,
                consent_timestamp=None,
                created_at=datetime.now(timezone.utc),
            )
            self._users_by_id[user_id] = user
            self._user_id_by_sub[google_sub] = user_id
            return user.model_copy(deep=True)

    def update_user_preferences(
        self,
        user_id: str,
        updates: dict[str, Any],
    ) -> UserProfile | None:
        with self._lock:
            user = self._users_by_id.get(user_id)
            if user is None:
                return None
            updated = user.model_copy(update=updates)
            self._users_by_id[user_id] = updated
            return updated.model_copy(deep=True)

    def _owned_member_ids(self, user_id: str) -> set[str]:
        return {m.member_id for m in self._members.values() if m.user_id == user_id}

    def create_member(self, user_id: str, data: dict[str, Any]) -> FamilyMember:
        with self._lock:
            member_id = str(uuid.uuid4())
            member = FamilyMember(member_id=member_id, user_id=user_id, **data)
            self._members[member_id] = member
            return member.model_copy(deep=True)

    def list_members(self, user_id: str) -> list[FamilyMember]:
        with self._lock:
            return [
                m.model_copy(deep=True)
                for m in self._members.values()
                if m.user_id == user_id
            ]

    def get_member(self, user_id: str, member_id: str) -> FamilyMember | None:
        with self._lock:
            member = self._members.get(member_id)
            if member is None or member.user_id != user_id:
                return None
            return member.model_copy(deep=True)

    def update_member(
        self, user_id: str, member_id: str, updates: dict[str, Any]
    ) -> FamilyMember | None:
        with self._lock:
            member = self._members.get(member_id)
            if member is None or member.user_id != user_id:
                return None
            updated = member.model_copy(update=updates)
            self._members[member_id] = updated
            return updated.model_copy(deep=True)

    def count_related_records(self, user_id: str, member_id: str) -> tuple[int, int]:
        with self._lock:
            member = self._members.get(member_id)
            if member is None or member.user_id != user_id:
                return (0, 0)
            plan_count = sum(1 for p in self._plans.values() if p.member_id == member_id)
            reminder_count = sum(
                1 for r in self._reminders.values() if r.member_id == member_id
            )
            return (plan_count, reminder_count)

    def delete_member(self, user_id: str, member_id: str) -> bool:
        with self._lock:
            member = self._members.get(member_id)
            if member is None or member.user_id != user_id:
                return False
            del self._members[member_id]
            return True

    def create_plan(
        self, user_id: str, member_id: str, data: dict[str, Any]
    ) -> HealthcarePlan | None:
        with self._lock:
            member = self._members.get(member_id)
            if member is None or member.user_id != user_id:
                return None
            plan_instance_id = str(uuid.uuid4())
            plan = HealthcarePlan(
                plan_instance_id=plan_instance_id,
                member_id=member_id,
                source="synthetic_demo",
                data_status="synthetic",
                last_verified=None,
                **data,
            )
            self._plans[plan_instance_id] = plan
            return plan.model_copy(deep=True)

    def list_plans(
        self,
        user_id: str,
        *,
        member_id: str | None = None,
        status: PlanStatus | None = None,
    ) -> list[HealthcarePlan]:
        with self._lock:
            owned = self._owned_member_ids(user_id)
            items: list[HealthcarePlan] = []
            for plan in self._plans.values():
                if plan.member_id not in owned:
                    continue
                if member_id is not None and plan.member_id != member_id:
                    continue
                if status is not None and plan.status != status:
                    continue
                items.append(plan.model_copy(deep=True))
            items.sort(key=lambda p: (p.registered_date, p.plan_instance_id), reverse=True)
            return items

    def get_plan(self, user_id: str, plan_instance_id: str) -> HealthcarePlan | None:
        with self._lock:
            plan = self._plans.get(plan_instance_id)
            if plan is None:
                return None
            member = self._members.get(plan.member_id)
            if member is None or member.user_id != user_id:
                return None
            return plan.model_copy(deep=True)

    def update_plan(
        self, user_id: str, plan_instance_id: str, updates: dict[str, Any]
    ) -> HealthcarePlan | None:
        with self._lock:
            plan = self._plans.get(plan_instance_id)
            if plan is None:
                return None
            member = self._members.get(plan.member_id)
            if member is None or member.user_id != user_id:
                return None
            updated = plan.model_copy(update=updates)
            self._plans[plan_instance_id] = updated
            return updated.model_copy(deep=True)

    def delete_plan(self, user_id: str, plan_instance_id: str) -> bool:
        with self._lock:
            plan = self._plans.get(plan_instance_id)
            if plan is None:
                return False
            member = self._members.get(plan.member_id)
            if member is None or member.user_id != user_id:
                return False
            del self._plans[plan_instance_id]
            return True

    def create_reminder(
        self, user_id: str, member_id: str, data: dict[str, Any]
    ) -> Reminder | None:
        with self._lock:
            member = self._members.get(member_id)
            if member is None or member.user_id != user_id:
                return None
            reminder_id = str(uuid.uuid4())
            reminder = Reminder(
                reminder_id=reminder_id,
                member_id=member_id,
                is_completed=False,
                created_at=datetime.now(timezone.utc),
                **data,
            )
            self._reminders[reminder_id] = reminder
            return reminder.model_copy(deep=True)

    def list_reminders(
        self,
        user_id: str,
        *,
        member_id: str | None = None,
        upcoming_only: bool = False,
        is_completed: bool | None = None,
        now: datetime | None = None,
    ) -> list[Reminder]:
        with self._lock:
            owned = self._owned_member_ids(user_id)
            cutoff = now or datetime.now(timezone.utc)
            items: list[Reminder] = []
            for reminder in self._reminders.values():
                if reminder.member_id not in owned:
                    continue
                if member_id is not None and reminder.member_id != member_id:
                    continue
                if is_completed is not None and reminder.is_completed is not is_completed:
                    continue
                if upcoming_only and reminder.due_datetime < cutoff:
                    continue
                items.append(reminder.model_copy(deep=True))
            items.sort(key=lambda r: (r.due_datetime, r.reminder_id))
            return items

    def get_reminder(self, user_id: str, reminder_id: str) -> Reminder | None:
        with self._lock:
            reminder = self._reminders.get(reminder_id)
            if reminder is None:
                return None
            member = self._members.get(reminder.member_id)
            if member is None or member.user_id != user_id:
                return None
            return reminder.model_copy(deep=True)

    def update_reminder(
        self, user_id: str, reminder_id: str, updates: dict[str, Any]
    ) -> Reminder | None:
        with self._lock:
            reminder = self._reminders.get(reminder_id)
            if reminder is None:
                return None
            member = self._members.get(reminder.member_id)
            if member is None or member.user_id != user_id:
                return None
            updated = reminder.model_copy(update=updates)
            self._reminders[reminder_id] = updated
            return updated.model_copy(deep=True)

    def delete_reminder(self, user_id: str, reminder_id: str) -> bool:
        with self._lock:
            reminder = self._reminders.get(reminder_id)
            if reminder is None:
                return False
            member = self._members.get(reminder.member_id)
            if member is None or member.user_id != user_id:
                return False
            del self._reminders[reminder_id]
            return True

    def list_users_for_admin(self) -> list[dict[str, Any]]:
        with self._lock:
            rows: list[dict[str, Any]] = []
            for user in sorted(
                self._users_by_id.values(), key=lambda u: u.created_at, reverse=True
            ):
                member_ids = [
                    m.member_id for m in self._members.values() if m.user_id == user.user_id
                ]
                member_set = set(member_ids)
                plans_count = sum(
                    1 for p in self._plans.values() if p.member_id in member_set
                )
                reminders_count = sum(
                    1 for r in self._reminders.values() if r.member_id in member_set
                )
                provider = (
                    "firebase" if str(user.google_sub).startswith("firebase:") else "google"
                )
                rows.append(
                    {
                        "user_id": user.user_id,
                        "name": user.name,
                        "email": user.email,
                        "auth_provider": provider,
                        "preferred_lang": user.preferred_lang,
                        "privacy_consent_accepted": user.privacy_consent_accepted,
                        "consent_timestamp": user.consent_timestamp,
                        "created_at": user.created_at,
                        "members_count": len(member_ids),
                        "plans_count": plans_count,
                        "reminders_count": reminders_count,
                        "records_count": 0,
                        "shares_count": 0,
                    }
                )
            return rows
