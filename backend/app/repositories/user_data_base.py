"""Abstract owner-scoped repository interface for Backend Module 4.

Every family, plan, and reminder method requires the verified ``user_id`` so
IDOR protection is enforced at the repository boundary as well as the service layer.

NOTE: Database teammates can implement this ABC against Postgres/Supabase tables
and register it in ``app.repositories.user_data_provider``.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import datetime
from typing import Any

from app.schemas.family_plans import (
    FamilyMember,
    HealthcarePlan,
    PlanStatus,
    Reminder,
    UserProfile,
)


class UserDataRepository(ABC):
    """Owner-scoped repository contract for user profiles, members, plans, and reminders."""

    @abstractmethod
    def get_or_create_user(
        self,
        *,
        google_sub: str,
        name: str | None,
        email: str | None,
        avatar_url: str | None,
    ) -> UserProfile:
        """Fetch user by verified google_sub or create a minimal record."""

    @abstractmethod
    def update_user_preferences(
        self,
        user_id: str,
        updates: dict[str, Any],
    ) -> UserProfile | None:
        """Update allowed preference/consent fields for the authenticated user."""

    # Family members
    @abstractmethod
    def create_member(self, user_id: str, data: dict[str, Any]) -> FamilyMember:
        """Create a family member owned by ``user_id``."""

    @abstractmethod
    def list_members(self, user_id: str) -> list[FamilyMember]:
        """List only members owned by ``user_id``."""

    @abstractmethod
    def get_member(self, user_id: str, member_id: str) -> FamilyMember | None:
        """Return member only if owned by ``user_id``; else None."""

    @abstractmethod
    def update_member(
        self, user_id: str, member_id: str, updates: dict[str, Any]
    ) -> FamilyMember | None:
        """Update member only if owned by ``user_id``; else None."""

    @abstractmethod
    def count_related_records(self, user_id: str, member_id: str) -> tuple[int, int]:
        """Return (plan_count, reminder_count) for a member owned by ``user_id``."""

    @abstractmethod
    def delete_member(self, user_id: str, member_id: str) -> bool:
        """Delete member only if owned by ``user_id``. Returns True if deleted."""

    # Healthcare plans
    @abstractmethod
    def create_plan(
        self, user_id: str, member_id: str, data: dict[str, Any]
    ) -> HealthcarePlan | None:
        """Create a plan for ``member_id`` only if owned by ``user_id``."""

    @abstractmethod
    def list_plans(
        self,
        user_id: str,
        *,
        member_id: str | None = None,
        status: PlanStatus | None = None,
    ) -> list[HealthcarePlan]:
        """List plans belonging to members owned by ``user_id``."""

    @abstractmethod
    def get_plan(self, user_id: str, plan_instance_id: str) -> HealthcarePlan | None:
        """Return plan only if its member is owned by ``user_id``; else None."""

    @abstractmethod
    def update_plan(
        self, user_id: str, plan_instance_id: str, updates: dict[str, Any]
    ) -> HealthcarePlan | None:
        """Update plan only if its member is owned by ``user_id``; else None."""

    @abstractmethod
    def delete_plan(self, user_id: str, plan_instance_id: str) -> bool:
        """Delete plan only if its member is owned by ``user_id``."""

    # Reminders
    @abstractmethod
    def create_reminder(
        self, user_id: str, member_id: str, data: dict[str, Any]
    ) -> Reminder | None:
        """Create a reminder for ``member_id`` only if owned by ``user_id``."""

    @abstractmethod
    def list_reminders(
        self,
        user_id: str,
        *,
        member_id: str | None = None,
        upcoming_only: bool = False,
        is_completed: bool | None = None,
        now: datetime | None = None,
    ) -> list[Reminder]:
        """List reminders belonging to members owned by ``user_id``."""

    @abstractmethod
    def get_reminder(self, user_id: str, reminder_id: str) -> Reminder | None:
        """Return reminder only if its member is owned by ``user_id``; else None."""

    @abstractmethod
    def update_reminder(
        self, user_id: str, reminder_id: str, updates: dict[str, Any]
    ) -> Reminder | None:
        """Update reminder only if its member is owned by ``user_id``; else None."""

    @abstractmethod
    def delete_reminder(self, user_id: str, reminder_id: str) -> bool:
        """Delete reminder only if its member is owned by ``user_id``."""

    def list_users_for_admin(self) -> list[dict[str, Any]]:
        """Return safe account metadata and aggregate counts for admin review.

        Implementations must never include raw auth tokens, OCR text, or
        private medical record payloads.
        """
        raise NotImplementedError("This UserDataRepository adapter does not expose admin user listings.")
