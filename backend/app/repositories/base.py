"""Abstract repository interface for Facility Discovery (Module 1).

Database teammates can implement this Protocol/ABC (e.g., Postgres/SQLAlchemy/Supabase)
and wire it in ``app.repositories.provider`` without changing any routers or services.
"""

from __future__ import annotations

from abc import ABC, abstractmethod

from app.schemas.facility import DiagnosticLab, Doctor, Hospital, LabTestPrice


class FacilityRepository(ABC):
    """Read-only repository contract for Module 1 facility discovery."""

    @abstractmethod
    def list_hospitals(self) -> list[Hospital]:
        """Return all hospital records."""

    @abstractmethod
    def get_hospital_by_id(self, hospital_id: str) -> Hospital | None:
        """Return a single hospital by ID, or None if not found."""

    @abstractmethod
    def get_hospitals_by_ids(self, hospital_ids: list[str]) -> list[Hospital]:
        """Return hospitals matching the supplied IDs."""

    @abstractmethod
    def list_doctors_for_hospital(self, hospital_id: str) -> list[Doctor]:
        """Return all doctors associated with a given hospital ID."""

    @abstractmethod
    def list_doctors_for_hospitals(
        self, hospital_ids: list[str]
    ) -> dict[str, list[Doctor]]:
        """Return doctors grouped by hospital_id for the supplied hospital IDs."""

    @abstractmethod
    def list_labs(self) -> list[DiagnosticLab]:
        """Return all diagnostic lab records."""

    @abstractmethod
    def list_lab_test_prices(self, lab_id: str | None = None) -> list[LabTestPrice]:
        """Return lab test price records, optionally filtered by lab_id."""

    def create_hospital(self, hospital: Hospital) -> Hospital | None:
        """Insert a new hospital record; return None if hospital_id already exists.

        Optional mutation hook for Module 5 admin endpoints; read-only adapters
        may leave this unimplemented.
        """
        raise NotImplementedError("This FacilityRepository adapter is read-only.")

    def update_hospital(
        self, hospital_id: str, hospital: Hospital
    ) -> Hospital | None:
        """Replace an existing hospital record; return None if hospital_id is missing.

        Optional mutation hook for Module 5 admin endpoints; read-only adapters
        may leave this unimplemented.
        """
        raise NotImplementedError("This FacilityRepository adapter is read-only.")

    def count_doctors(self) -> int:
        """Return aggregate count of doctors without exposing personal records."""
        return sum(
            len(self.list_doctors_for_hospital(h.hospital_id))
            for h in self.list_hospitals()
        )

    def list_all_doctors(self) -> list[Doctor]:
        """Return all doctors across all hospitals."""
        docs: list[Doctor] = []
        for h in self.list_hospitals():
            docs.extend(self.list_doctors_for_hospital(h.hospital_id))
        return docs

    def create_lab(self, lab: DiagnosticLab) -> DiagnosticLab | None:
        """Insert a new diagnostic lab; return None if lab_id already exists."""
        raise NotImplementedError("This FacilityRepository adapter is read-only.")

    def update_lab(
        self, lab_id: str, lab: DiagnosticLab
    ) -> DiagnosticLab | None:
        """Replace an existing diagnostic lab; return None if lab_id is missing."""
        raise NotImplementedError("This FacilityRepository adapter is read-only.")

    def add_lab_test_price(self, test: LabTestPrice) -> LabTestPrice | None:
        """Insert a new test price record; return None if test_id already exists."""
        raise NotImplementedError("This FacilityRepository adapter is read-only.")
