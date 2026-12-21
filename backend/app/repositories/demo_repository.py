"""In-memory synthetic demo implementation of FacilityRepository."""

from __future__ import annotations

import threading

from app.repositories.base import FacilityRepository
from app.repositories.demo_data import (
    DEMO_DOCTORS,
    DEMO_HOSPITALS,
    DEMO_LAB_TEST_PRICES,
    DEMO_LABS,
)
from app.schemas.facility import DiagnosticLab, Doctor, Hospital, LabTestPrice


class DemoFacilityRepository(FacilityRepository):
    """Read-only adapter backed by clearly labeled synthetic demo records."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._hospitals: list[Hospital] = list(DEMO_HOSPITALS)
        self._hospitals_by_id: dict[str, Hospital] = {
            h.hospital_id: h for h in self._hospitals
        }
        self._doctors_by_hospital: dict[str, list[Doctor]] = {}
        for doctor in DEMO_DOCTORS:
            self._doctors_by_hospital.setdefault(doctor.hospital_id, []).append(doctor)
        self._labs: list[DiagnosticLab] = list(DEMO_LABS)
        self._test_prices: list[LabTestPrice] = list(DEMO_LAB_TEST_PRICES)
        self._test_prices_by_lab: dict[str, list[LabTestPrice]] = {}
        for test in self._test_prices:
            self._test_prices_by_lab.setdefault(test.lab_id, []).append(test)

    def list_hospitals(self) -> list[Hospital]:
        return [h.model_copy(deep=True) for h in self._hospitals]

    def get_hospital_by_id(self, hospital_id: str) -> Hospital | None:
        hospital = self._hospitals_by_id.get(hospital_id)
        return hospital.model_copy(deep=True) if hospital is not None else None

    def get_hospitals_by_ids(self, hospital_ids: list[str]) -> list[Hospital]:
        return [
            self._hospitals_by_id[hid].model_copy(deep=True)
            for hid in hospital_ids
            if hid in self._hospitals_by_id
        ]

    def list_doctors_for_hospital(self, hospital_id: str) -> list[Doctor]:
        return [
            d.model_copy(deep=True)
            for d in self._doctors_by_hospital.get(hospital_id, [])
        ]

    def list_doctors_for_hospitals(
        self, hospital_ids: list[str]
    ) -> dict[str, list[Doctor]]:
        return {
            hid: self.list_doctors_for_hospital(hid)
            for hid in hospital_ids
        }

    def list_labs(self) -> list[DiagnosticLab]:
        return [lab.model_copy(deep=True) for lab in self._labs]

    def list_lab_test_prices(self, lab_id: str | None = None) -> list[LabTestPrice]:
        if lab_id is not None:
            return [
                t.model_copy(deep=True)
                for t in self._test_prices_by_lab.get(lab_id, [])
            ]
        return [t.model_copy(deep=True) for t in self._test_prices]

    def create_hospital(self, hospital: Hospital) -> Hospital | None:
        with self._lock:
            if hospital.hospital_id in self._hospitals_by_id:
                return None
            copy = hospital.model_copy(deep=True)
            self._hospitals.append(copy)
            self._hospitals_by_id[copy.hospital_id] = copy
            return copy.model_copy(deep=True)

    def update_hospital(
        self, hospital_id: str, hospital: Hospital
    ) -> Hospital | None:
        with self._lock:
            if hospital_id not in self._hospitals_by_id:
                return None
            copy = hospital.model_copy(deep=True)
            self._hospitals_by_id[hospital_id] = copy
            self._hospitals = [
                copy if h.hospital_id == hospital_id else h for h in self._hospitals
            ]
            return copy.model_copy(deep=True)

    def count_doctors(self) -> int:
        with self._lock:
            return sum(len(docs) for docs in self._doctors_by_hospital.values())

    def list_all_doctors(self) -> list[Doctor]:
        with self._lock:
            return [
                d.model_copy(deep=True)
                for docs in self._doctors_by_hospital.values()
                for d in docs
            ]

    def create_lab(self, lab: DiagnosticLab) -> DiagnosticLab | None:
        with self._lock:
            if any(existing.lab_id == lab.lab_id for existing in self._labs):
                return None
            copy = lab.model_copy(deep=True)
            self._labs.append(copy)
            self._test_prices_by_lab.setdefault(copy.lab_id, [])
            return copy.model_copy(deep=True)

    def update_lab(
        self, lab_id: str, lab: DiagnosticLab
    ) -> DiagnosticLab | None:
        with self._lock:
            if not any(existing.lab_id == lab_id for existing in self._labs):
                return None
            copy = lab.model_copy(deep=True)
            self._labs = [
                copy if existing.lab_id == lab_id else existing
                for existing in self._labs
            ]
            return copy.model_copy(deep=True)

    def add_lab_test_price(self, test: LabTestPrice) -> LabTestPrice | None:
        with self._lock:
            if any(existing.test_id == test.test_id for existing in self._test_prices):
                return None
            copy = test.model_copy(deep=True)
            self._test_prices.append(copy)
            self._test_prices_by_lab.setdefault(copy.lab_id, []).append(copy)
            return copy.model_copy(deep=True)
