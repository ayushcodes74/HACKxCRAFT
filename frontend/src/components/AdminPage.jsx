import React, { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, formatInr, humanizeLabel } from "../api/client";
import {
  formatFirebaseAuthError,
  isFirebaseConfigured,
  signInWithEmail,
  signInWithFirebaseGoogle,
} from "../lib/firebase";

const ADMIN_TABS = [
  { id: "overview", label: "Overview" },
  { id: "hospitals", label: "Hospitals" },
  { id: "add_hospital", label: "Add / Edit Hospital" },
  { id: "labs", label: "Test Labs" },
  { id: "add_lab", label: "Add / Edit Lab" },
  { id: "doctors", label: "Doctors" },
  { id: "users", label: "Registered Users" },
  { id: "catalog", label: "Catalog & Costs" },
];

const EMPTY_HOSP_FORM = {
  hospital_id: "",
  name: "",
  category: "private",
  address: "",
  latitude: "23.2338",
  longitude: "77.4195",
  phone: "",
  specialties: "General, Orthopedics",
  facilities: "ICU, X-Ray, Pharmacy",
  room_tiers: "General, Semi-Private, Private",
  cashless_schemes: "PM-JAY, Private Insurance",
  rating: "",
  operating_hours: "24x7",
  emergency_available: true,
  abdm_enabled: false,
};

const EMPTY_LAB_FORM = {
  lab_id: "",
  name: "",
  lab_type: "full_service",
  address: "",
  latitude: "23.2338",
  longitude: "77.4195",
  phone: "",
  home_collection: true,
  nabl_accredited: true,
  report_turnaround_hrs: "12",
  operating_hours: "7AM-9PM",
};

const EMPTY_TEST_FORM = {
  test_id: "",
  test_name: "",
  category: "blood_panel",
  lab_price_inr: "",
  avg_hospital_price_inr: "",
  fasting_required: false,
};

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.81-.07-1.6-.21-2.36H12v4.47h6.44a5.51 5.51 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.57-5.15 3.57-8.73Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.11A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.29 14.3a7.21 7.21 0 0 1 0-4.6V6.59H1.29a12 12 0 0 0 0 10.82l4-3.11Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.59l4 3.11c.94-2.84 3.59-4.95 6.71-4.95Z"
      />
    </svg>
  );
}

function nextId(items, key, prefix) {
  let maxNum = 0;
  for (const item of items || []) {
    const m = String(item?.[key] || "").match(/(\d+)$/);
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
  }
  return `${prefix}${String(maxNum + 1).padStart(3, "0")}`;
}

function formatDateTime(val) {
  if (!val) return "—";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function splitCsv(s) {
  return String(s || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

export default function AdminPage({
  onBack,
  onBackToLanding,
  auth,
  isRealAuth = false,
  onFirebaseAuthSuccess,
  onSignOut,
}) {
  const [adminToken, setAdminToken] = useState(
    () => sessionStorage.getItem("arogya_admin_token") || ""
  );
  const [sessionInfo, setSessionInfo] = useState(null);
  const [activeTab, setActiveTab] = useState("overview");
  const [catalogSubTab, setCatalogSubTab] = useState("costs");

  // Data slices
  const [overview, setOverview] = useState(null);
  const [hospitals, setHospitals] = useState([]);
  const [labs, setLabs] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [usersData, setUsersData] = useState({ db_available: false, users: [], message: null });
  const [costs, setCosts] = useState([]);
  const [catalog, setCatalog] = useState({
    insurance_rules: [],
    medicines: [],
    jan_aushadhi_stores: [],
    ambulances: [],
    blood_banks: [],
  });

  // UI feedback
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [authError, setAuthError] = useState("");
  const [loading, setLoading] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);

  // Admin Login ID & Password form
  const [loginId, setLoginId] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  // Optional Firebase / Google Admin login
  const [fbEmail, setFbEmail] = useState("");
  const [fbPassword, setFbPassword] = useState("");

  // Filters
  const [hospSearch, setHospSearch] = useState("");
  const [hospCatFilter, setHospCatFilter] = useState("all");
  const [labSearch, setLabSearch] = useState("");
  const [labTypeFilter, setLabTypeFilter] = useState("all");
  const [expandedLabId, setExpandedLabId] = useState("");
  const [docSearch, setDocSearch] = useState("");
  const [docSpecFilter, setDocSpecFilter] = useState("all");
  const [docHospFilter, setDocHospFilter] = useState("all");
  const [userSearch, setUserSearch] = useState("");
  const [costSearch, setCostSearch] = useState("");

  // Hospital Create/Edit form
  const [editHospId, setEditHospId] = useState("");
  const [hospForm, setHospForm] = useState(EMPTY_HOSP_FORM);

  // Lab Create/Edit form
  const [editLabId, setEditLabId] = useState("");
  const [labForm, setLabForm] = useState(EMPTY_LAB_FORM);

  // Add Test Price inline form (inside Test Labs tab)
  const [addTestLabId, setAddTestLabId] = useState("");
  const [testForm, setTestForm] = useState(EMPTY_TEST_FORM);

  // Cost Edit form
  const [costId, setCostId] = useState("COST_001");
  const [costHospitalId, setCostHospitalId] = useState("");
  const [costCityTier, setCostCityTier] = useState("tier_2");
  const [costTreatment, setCostTreatment] = useState("Total Knee Replacement (Unilateral)");
  const [costType, setCostType] = useState("surgery");
  const [costSpecialty, setCostSpecialty] = useState("Orthopedics");
  const [costCategory, setCostCategory] = useState("private");
  const [costRoom, setCostRoom] = useState("semi_private");
  const [costMin, setCostMin] = useState("145000");
  const [costExpected, setCostExpected] = useState("175000");
  const [costMax, setCostMax] = useState("215000");
  const [costDiag, setCostDiag] = useState("");
  const [costMeds, setCostMeds] = useState("");
  const [costFollowup, setCostFollowup] = useState("");
  const [costConfidence, setCostConfidence] = useState("medium");
  const [costDataSource, setCostDataSource] = useState("admin_portal_update");

  const authHeaders = useCallback(
    (tokenOverride = "") => {
      const headers = { "Content-Type": "application/json" };
      const effective = (tokenOverride || adminToken || "").trim();
      if (effective) {
        headers.Authorization = `Bearer ${effective}`;
      }
      return headers;
    },
    [adminToken]
  );

  const fetchAllAdminData = useCallback(
    async (tokenOverride = "") => {
      setLoading(true);
      setAuthError("");
      setErrorMsg("");
      const headers = authHeaders(tokenOverride);
      const reqOpts = { requireAuth: true, headers };
      try {
        const sessRes = await apiFetch("/api/admin/session", reqOpts);
        setSessionInfo(sessRes.data);

        const [ovRes, hRes, lRes, dRes, uRes, cRes, catRes] = await Promise.all([
          apiFetch("/api/admin/overview", reqOpts),
          apiFetch("/api/admin/hospitals", reqOpts),
          apiFetch("/api/admin/labs", reqOpts),
          apiFetch("/api/admin/doctors", reqOpts),
          apiFetch("/api/admin/users", reqOpts),
          apiFetch("/api/admin/costs", reqOpts),
          apiFetch("/api/admin/catalog", reqOpts),
        ]);

        const hospList = hRes.data || [];
        const labList = lRes.data || [];
        setOverview(ovRes.data);
        setHospitals(hospList);
        setLabs(labList);
        setDoctors(dRes.data || []);
        setUsersData(uRes.data || { db_available: false, users: [], message: null });
        setCosts(cRes.data || []);
        setCatalog(
          catRes.data || {
            insurance_rules: [],
            medicines: [],
            jan_aushadhi_stores: [],
            ambulances: [],
            blood_banks: [],
          }
        );
        setHospForm((prev) =>
          prev.hospital_id ? prev : { ...prev, hospital_id: nextId(hospList, "hospital_id", "HOSP_") }
        );
        setLabForm((prev) =>
          prev.lab_id ? prev : { ...prev, lab_id: nextId(labList, "lab_id", "LAB_") }
        );
        return true;
      } catch (err) {
        setSessionInfo(null);
        setOverview(null);
        setAuthError(err.message);
        return false;
      } finally {
        setLoading(false);
      }
    },
    [authHeaders]
  );

  useEffect(() => {
    const hasToken = Boolean((adminToken || "").trim());
    if (hasToken || isRealAuth) {
      fetchAllAdminData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRealAuth]);

  const handlePasswordLogin = async (e) => {
    e.preventDefault();
    setAuthError("");
    setStatusMsg("");
    if (!loginId.trim() || !loginPassword) {
      setAuthError("Enter both admin login ID and password.");
      return;
    }
    setAuthBusy(true);
    try {
      const res = await apiFetch("/api/admin/login", {
        method: "POST",
        requireAuth: false,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ login_id: loginId.trim(), password: loginPassword }),
      });
      const tok = res.data?.token || "";
      sessionStorage.setItem("arogya_admin_token", tok);
      setAdminToken(tok);
      setLoginPassword("");
      const ok = await fetchAllAdminData(tok);
      if (ok) {
        setStatusMsg(`Signed in as ${res.data?.admin_id || loginId.trim()}.`);
        setActiveTab("overview");
      }
    } catch (err) {
      setAuthError(err.message);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAdminEmailLogin = async (e) => {
    e.preventDefault();
    setAuthError("");
    setStatusMsg("");
    if (!fbEmail.trim() || !fbPassword) {
      setAuthError("Enter both Firebase admin email and password.");
      return;
    }
    setAuthBusy(true);
    try {
      const { user, idToken } = await signInWithEmail(fbEmail, fbPassword);
      onFirebaseAuthSuccess?.(user, idToken);
      setFbPassword("");
      const ok = await fetchAllAdminData(idToken);
      if (ok) {
        setStatusMsg(`Signed in as ${user.email}. Admin access verified.`);
      }
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAdminGoogleLogin = async () => {
    setAuthError("");
    setStatusMsg("");
    setAuthBusy(true);
    try {
      const { user, idToken } = await signInWithFirebaseGoogle();
      onFirebaseAuthSuccess?.(user, idToken);
      const ok = await fetchAllAdminData(idToken);
      if (ok) {
        setStatusMsg(`Signed in as ${user.email}. Admin access verified.`);
      }
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSaveToken = async (e) => {
    e.preventDefault();
    const cleaned = adminToken.trim();
    if (cleaned) {
      sessionStorage.setItem("arogya_admin_token", cleaned);
    } else {
      sessionStorage.removeItem("arogya_admin_token");
    }
    setStatusMsg("");
    await fetchAllAdminData(cleaned);
  };

  const handleAdminSignOut = async () => {
    const wasPasswordAuth = sessionInfo?.auth_provider === "admin_password";
    sessionStorage.removeItem("arogya_admin_token");
    setAdminToken("");
    setSessionInfo(null);
    setOverview(null);
    setAuthError("");
    setStatusMsg("");
    setErrorMsg("");
    setActiveTab("overview");
    if (!wasPasswordAuth) {
      await onSignOut?.();
    }
  };

  // --- Hospital actions ---
  const openNewHospitalForm = () => {
    setEditHospId("");
    setHospForm({ ...EMPTY_HOSP_FORM, hospital_id: nextId(hospitals, "hospital_id", "HOSP_") });
    setStatusMsg("");
    setErrorMsg("");
    setActiveTab("add_hospital");
  };

  const selectHospitalForEdit = (h) => {
    setEditHospId(h.hospital_id);
    setHospForm({
      hospital_id: h.hospital_id,
      name: h.name || "",
      category: h.category || "private",
      address: h.address || "",
      latitude: h.latitude != null ? String(h.latitude) : "",
      longitude: h.longitude != null ? String(h.longitude) : "",
      phone: h.phone || "",
      specialties: (h.specialties || []).join(", "),
      facilities: (h.facilities || []).join(", "),
      room_tiers: (h.room_tiers || []).join(", "),
      cashless_schemes: (h.cashless_schemes || []).join(", "),
      rating: h.rating != null ? String(h.rating) : "",
      operating_hours: h.operating_hours || "",
      emergency_available: Boolean(h.emergency_available),
      abdm_enabled: Boolean(h.abdm_enabled),
    });
    setStatusMsg("");
    setErrorMsg("");
    setActiveTab("add_hospital");
  };

  const handleHospitalSubmit = async (e) => {
    e.preventDefault();
    setStatusMsg("");
    setErrorMsg("");
    if (!hospForm.name.trim() || !hospForm.address.trim()) {
      setErrorMsg("Hospital name and address are required.");
      return;
    }
    const payload = {
      name: hospForm.name.trim(),
      category: hospForm.category,
      address: hospForm.address.trim(),
      latitude: hospForm.latitude !== "" ? Number(hospForm.latitude) : null,
      longitude: hospForm.longitude !== "" ? Number(hospForm.longitude) : null,
      phone: hospForm.phone.trim() || null,
      specialties: splitCsv(hospForm.specialties),
      facilities: splitCsv(hospForm.facilities),
      room_tiers: splitCsv(hospForm.room_tiers),
      emergency_available: hospForm.emergency_available,
      cashless_schemes: splitCsv(hospForm.cashless_schemes),
      abdm_enabled: hospForm.abdm_enabled,
      rating: hospForm.rating !== "" ? Number(hospForm.rating) : null,
      operating_hours: hospForm.operating_hours.trim() || null,
    };
    try {
      if (editHospId) {
        await apiFetch(`/api/admin/hospitals/${encodeURIComponent(editHospId)}`, {
          method: "PUT",
          requireAuth: true,
          headers: authHeaders(),
          body: JSON.stringify(payload),
        });
        setStatusMsg(`Updated hospital ${editHospId} (${payload.name}).`);
      } else {
        const hid = hospForm.hospital_id.trim();
        await apiFetch("/api/admin/hospitals", {
          method: "POST",
          requireAuth: true,
          headers: authHeaders(),
          body: JSON.stringify({ hospital_id: hid, ...payload }),
        });
        setStatusMsg(`Added hospital ${hid} (${payload.name}). Live in discovery.`);
      }
      await fetchAllAdminData();
      setEditHospId("");
      setActiveTab("hospitals");
    } catch (err) {
      setError(err.message || "Unable to save provider.");
    }
  };

  // --- Lab actions ---
  const openNewLabForm = () => {
    setEditLabId("");
    setLabForm({ ...EMPTY_LAB_FORM, lab_id: nextId(labs, "lab_id", "LAB_") });
    setStatusMsg("");
    setErrorMsg("");
    setActiveTab("add_lab");
  };

  const selectLabForEdit = (lab) => {
    setEditLabId(lab.lab_id);
    setLabForm({
      lab_id: lab.lab_id,
      name: lab.name || "",
      lab_type: lab.lab_type || "full_service",
      address: lab.address || "",
      latitude: lab.latitude != null ? String(lab.latitude) : "",
      longitude: lab.longitude != null ? String(lab.longitude) : "",
      phone: lab.phone || "",
      home_collection: Boolean(lab.home_collection),
      nabl_accredited: Boolean(lab.nabl_accredited),
      report_turnaround_hrs:
        lab.report_turnaround_hrs != null ? String(lab.report_turnaround_hrs) : "",
      operating_hours: lab.operating_hours || "",
    });
    setStatusMsg("");
    setErrorMsg("");
    setActiveTab("add_lab");
  };

  const handleLabSubmit = async (e) => {
    e.preventDefault();
    setStatusMsg("");
    setErrorMsg("");
    if (!labForm.name.trim()) {
      setErrorMsg("Lab name is required.");
      return;
    }
    const payload = {
      name: labForm.name.trim(),
      lab_type: labForm.lab_type.trim() || "full_service",
      address: labForm.address.trim() || null,
      latitude: labForm.latitude !== "" ? Number(labForm.latitude) : null,
      longitude: labForm.longitude !== "" ? Number(labForm.longitude) : null,
      phone: labForm.phone.trim() || null,
      home_collection: labForm.home_collection,
      nabl_accredited: labForm.nabl_accredited,
      report_turnaround_hrs:
        labForm.report_turnaround_hrs !== "" ? Number(labForm.report_turnaround_hrs) : null,
      operating_hours: labForm.operating_hours.trim() || null,
    };
    try {
      if (editLabId) {
        await apiFetch(`/api/admin/labs/${encodeURIComponent(editLabId)}`, {
          method: "PUT",
          requireAuth: true,
          headers: authHeaders(),
          body: JSON.stringify(payload),
        });
        setStatusMsg(`Updated diagnostic lab ${editLabId} (${payload.name}).`);
      } else {
        const lid = labForm.lab_id.trim();
        await apiFetch("/api/admin/labs", {
          method: "POST",
          requireAuth: true,
          headers: authHeaders(),
          body: JSON.stringify({ lab_id: lid, ...payload }),
        });
        setStatusMsg(`Added diagnostic lab ${lid} (${payload.name}). Live in labs discovery.`);
      }
      await fetchAllAdminData();
      setEditLabId("");
      setActiveTab("labs");
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const openAddTestForLab = (labId) => {
    const allTests = labs.flatMap((l) => l.tests || []);
    setAddTestLabId(labId);
    setExpandedLabId(labId);
    setTestForm({
      ...EMPTY_TEST_FORM,
      test_id: nextId(allTests, "test_id", "TEST_"),
    });
    setErrorMsg("");
    setStatusMsg("");
  };

  const handleAddTestSubmit = async (e) => {
    e.preventDefault();
    if (!addTestLabId) return;
    setErrorMsg("");
    setStatusMsg("");
    try {
      await apiFetch(`/api/admin/labs/${encodeURIComponent(addTestLabId)}/tests`, {
        method: "POST",
        requireAuth: true,
        headers: authHeaders(),
        body: JSON.stringify({
          test_id: testForm.test_id.trim(),
          test_name: testForm.test_name.trim(),
          category: testForm.category.trim(),
          lab_price_inr: Number(testForm.lab_price_inr),
          avg_hospital_price_inr:
            testForm.avg_hospital_price_inr !== ""
              ? Number(testForm.avg_hospital_price_inr)
              : null,
          fasting_required: testForm.fasting_required,
        }),
      });
      setStatusMsg(`Added test "${testForm.test_name.trim()}" to ${addTestLabId}.`);
      setAddTestLabId("");
      setTestForm(EMPTY_TEST_FORM);
      await fetchAllAdminData();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  // --- Cost actions ---
  const selectCostForEdit = (c) => {
    setCostId(c.cost_id);
    setCostHospitalId(c.hospital_id || "");
    setCostCityTier(c.city_tier || "tier_2");
    setCostTreatment(c.treatment_name || "");
    setCostType(c.treatment_type || "surgery");
    setCostSpecialty(c.specialty || "");
    setCostCategory(c.hospital_category || "private");
    setCostRoom(c.room_category || "semi_private");
    setCostMin(c.cost_min_inr != null ? String(c.cost_min_inr) : "0");
    setCostExpected(c.cost_expected_inr != null ? String(c.cost_expected_inr) : "0");
    setCostMax(c.cost_max_inr != null ? String(c.cost_max_inr) : "0");
    setCostDiag(c.est_diagnostics_inr != null ? String(c.est_diagnostics_inr) : "");
    setCostMeds(c.est_medicines_inr != null ? String(c.est_medicines_inr) : "");
    setCostFollowup(c.est_followup_inr != null ? String(c.est_followup_inr) : "");
    setCostConfidence(c.confidence_level || "medium");
    setCostDataSource(c.data_source || "admin_portal_update");
    setStatusMsg("");
    setErrorMsg("");
    setActiveTab("catalog");
    setCatalogSubTab("costs");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleCostSubmit = async (e) => {
    e.preventDefault();
    setStatusMsg("");
    setErrorMsg("");
    const minV = Number(costMin);
    const expV = Number(costExpected);
    const maxV = Number(costMax);
    if (minV < 0 || expV < minV || maxV < expV) {
      setErrorMsg("Cost range must satisfy 0 <= Min <= Expected <= Max.");
      return;
    }
    if (!window.confirm("Save this change to the indicative treatment-cost record?")) return;
    const optionalNumber = (value) => (value === "" ? null : Number(value));
    try {
      await apiFetch(`/api/admin/costs/${encodeURIComponent(costForm.cost_id)}`, {
        method: "PUT",
        requireAuth: true,
        headers: authHeaders(),
        body: JSON.stringify({
          hospital_id: costForm.hospital_id.trim() || null,
          hospital_category: costForm.hospital_category,
          city_tier: costForm.city_tier.trim() || null,
          specialty: costForm.specialty.trim() || null,
          treatment_name: costForm.treatment_name.trim(),
          treatment_type: costForm.treatment_type,
          room_category: costForm.room_category,
          cost_min_inr: min,
          cost_expected_inr: expected,
          cost_max_inr: max,
          est_diagnostics_inr: optionalNumber(costForm.est_diagnostics_inr),
          est_medicines_inr: optionalNumber(costForm.est_medicines_inr),
          est_followup_inr: optionalNumber(costForm.est_followup_inr),
          confidence_level: costForm.confidence_level,
          data_source: costForm.data_source.trim(),
        }),
      });
      setStatusMsg(`Updated cost record ${costId.trim()} (${formatInr(expV)} expected).`);
      await fetchAllAdminData();
    } catch (err) {
      setError(err.message || "Unable to update treatment cost.");
    }
  };

  // --- Filtered lists ---
  const filteredHospitals = useMemo(() => {
    const q = hospSearch.trim().toLowerCase();
    return hospitals.filter((h) => {
      if (hospCatFilter !== "all" && h.category !== hospCatFilter) return false;
      if (!q) return true;
      return [
        h.hospital_id,
        h.name,
        h.address,
        h.phone,
        ...(h.specialties || []),
        ...(h.cashless_schemes || []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [hospitals, hospSearch, hospCatFilter]);

  const labTypes = useMemo(
    () => Array.from(new Set(labs.map((l) => l.lab_type).filter(Boolean))).sort(),
    [labs]
  );

  const filteredLabs = useMemo(() => {
    const q = labSearch.trim().toLowerCase();
    return labs.filter((l) => {
      if (labTypeFilter !== "all" && l.lab_type !== labTypeFilter) return false;
      if (!q) return true;
      return [
        l.lab_id,
        l.name,
        l.lab_type,
        l.address,
        l.phone,
        ...(l.tests || []).map((t) => t.test_name),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [labs, labSearch, labTypeFilter]);

  const doctorSpecs = useMemo(
    () => Array.from(new Set(doctors.map((d) => d.specialty).filter(Boolean))).sort(),
    [doctors]
  );

  const filteredDoctors = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    return doctors.filter((d) => {
      if (docSpecFilter !== "all" && d.specialty !== docSpecFilter) return false;
      if (docHospFilter !== "all" && d.hospital_id !== docHospFilter) return false;
      if (!q) return true;
      return [
        d.doctor_id,
        d.name,
        d.hospital_name,
        d.specialty,
        d.qualification,
        ...(d.languages || []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [doctors, docSearch, docSpecFilter, docHospFilter]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return (usersData.users || []).filter((u) => {
      if (!q) return true;
      return [u.user_id, u.name, u.email, u.auth_provider, u.preferred_lang]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [usersData.users, userSearch]);

  const filteredCosts = useMemo(() => {
    const q = costSearch.trim().toLowerCase();
    return costs.filter((c) => {
      if (!q) return true;
      return [
        c.cost_id,
        c.hospital_id,
        c.treatment_name,
        c.specialty,
        c.hospital_category,
        c.treatment_type,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [costs, costSearch]);

  const tabCounts = {
    hospitals: hospitals.length,
    labs: labs.length,
    doctors: doctors.length,
    users: usersData.users?.length || 0,
    catalog:
      costs.length +
      (catalog.insurance_rules?.length || 0) +
      (catalog.medicines?.length || 0) +
      (catalog.jan_aushadhi_stores?.length || 0) +
      (catalog.ambulances?.length || 0) +
      (catalog.blood_banks?.length || 0),
  };

  return (
    <div className="app-shell adm-shell">
      <header className="topbar" style={{ marginBottom: 14 }}>
        <div className="brand">
          <div className="brand-mark">A</div>
          <div>
            <h1>Arogya Admin Portal</h1>
            <p>Full directory, hospital/lab management, doctors, users &amp; catalog console</p>
          </div>
        </div>
        <div className="topbar-right">
          {sessionInfo && (
            <span className="pill ok">
              Admin: {sessionInfo.admin_id}
            </span>
          )}
          {(sessionInfo || isRealAuth || adminToken) && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleAdminSignOut}>
              Sign Out
            </button>
          )}
          {onBackToLanding && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onBackToLanding}>
              Landing Page
            </button>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={onBack}>
            ← Back to Workspace
          </button>
        </div>
      </header>

      {!sessionInfo ? (
        <section className="signin-gate-card adm-login-card">
          <div style={{ textAlign: "center", marginBottom: 16 }}>
            <div className="signin-gate-kicker">Restricted · Administrator Access</div>
            <h2>Admin Portal Sign In</h2>
            <p className="muted" style={{ margin: 0 }}>
              Sign in with your server-configured Admin Login ID &amp; password (or an allowlisted Google/Firebase account).
            </p>
          </div>

          {authError && (
            <div className="alert alert-err" style={{ marginBottom: 12 }}>
              {authError}
            </div>
          )}
          {statusMsg && (
            <div className="alert alert-ok" style={{ marginBottom: 12 }}>
              {statusMsg}
            </div>
          )}

          <form onSubmit={handlePasswordLogin}>
            <div className="form-grid-2">
              <label className="field span-all" htmlFor="adm-login-id">
                Admin Login ID
                <input
                  id="adm-login-id"
                  name="admin_login_id"
                  type="text"
                  autoComplete="username"
                  placeholder="admin@arogya.local"
                  value={loginId}
                  onChange={(e) => setLoginId(e.target.value)}
                  required
                />
              </label>
              <label className="field span-all" htmlFor="adm-login-pw">
                Admin Password
                <div className="adm-pw-row">
                  <input
                    id="adm-login-pw"
                    name="admin_login_password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    placeholder="Enter admin password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
              </label>
            </div>
            <div className="actions">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={authBusy || loading}
                style={{ width: "100%" }}
              >
                {authBusy || loading ? "Verifying Admin Login..." : "Sign In to Admin Portal"}
              </button>
            </div>
          </form>

          {isFirebaseConfigured && (
            <details style={{ marginTop: 18 }}>
              <summary className="muted" style={{ cursor: "pointer", fontSize: "0.82rem", fontWeight: 600 }}>
                Alternative: Sign in with Allowlisted Google / Firebase Account
              </summary>
              <div style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="btn btn-google"
                  disabled={authBusy || loading}
                  onClick={handleAdminGoogleLogin}
                >
                  <GoogleIcon />
                  <span>{authBusy ? "Signing in..." : "Continue with Google (Admin)"}</span>
                </button>
                <div className="auth-divider">
                  <span>or Firebase email</span>
                </div>
                <form onSubmit={handleAdminEmailLogin}>
                  <div className="form-grid-2">
                    <label className="field span-all" htmlFor="adm-fb-email">
                      Allowlisted Email
                      <input
                        id="adm-fb-email"
                        type="email"
                        placeholder="ops@example.com"
                        value={fbEmail}
                        onChange={(e) => setFbEmail(e.target.value)}
                      />
                    </label>
                    <label className="field span-all" htmlFor="adm-fb-pw">
                      Password
                      <input
                        id="adm-fb-pw"
                        type="password"
                        value={fbPassword}
                        onChange={(e) => setFbPassword(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="actions">
                    <button type="submit" className="btn btn-lime btn-sm" disabled={authBusy || loading}>
                      Verify Firebase Admin
                    </button>
                  </div>
                </form>
              </div>
            </details>
          )}

          <details style={{ marginTop: 12 }}>
            <summary className="muted" style={{ cursor: "pointer", fontSize: "0.8rem", fontWeight: 600 }}>
              Advanced: Paste Admin / Firebase Bearer Token
            </summary>
            <form onSubmit={handleSaveToken} className="adm-inline-row" style={{ marginTop: 10 }}>
              <input
                aria-label="Bearer Token"
                type="password"
                autoComplete="off"
                value={adminToken}
                onChange={(e) => setAdminToken(e.target.value)}
                placeholder="Paste admin or Firebase ID token"
                style={{ flex: "1 1 240px" }}
              />
              <button type="submit" className="btn btn-secondary btn-sm" disabled={loading}>
                Verify Token
              </button>
            </form>
          </details>
        </section>
      ) : (
        <>
          <div className="adm-nav-wrap">
            <nav className="adm-nav" role="tablist" aria-label="Admin portal sections">
              {ADMIN_TABS.map((tab) => {
                const count = tabCounts[tab.id];
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`adm-tab ${isActive ? "active" : ""}`}
                    onClick={() => {
                      setActiveTab(tab.id);
                      if (tab.id === "add_hospital" && !editHospId) {
                        setHospForm((p) => ({
                          ...p,
                          hospital_id: p.hospital_id || nextId(hospitals, "hospital_id", "HOSP_"),
                        }));
                      }
                      if (tab.id === "add_lab" && !editLabId) {
                        setLabForm((p) => ({
                          ...p,
                          lab_id: p.lab_id || nextId(labs, "lab_id", "LAB_"),
                        }));
                      }
                    }}
                  >
                    <span>{tab.label}</span>
                    {count != null && <span className="adm-tab-count">{count}</span>}
                  </button>
                );
              })}
            </nav>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loading}
              onClick={() => fetchAllAdminData()}
            >
              {loading ? "Refreshing…" : "Refresh All"}
            </button>
          </div>

          {statusMsg && (
            <div className="alert alert-ok" style={{ marginBottom: 12 }}>
              {statusMsg}
            </div>
          )}
          {errorMsg && (
            <div className="alert alert-err" style={{ marginBottom: 12 }}>
              {errorMsg}
            </div>
          )}

          {/* ==================== 1. OVERVIEW ==================== */}
          {activeTab === "overview" && (
            <div className="adm-stack">
              <section className="card">
                <div className="card-header">
                  <div>
                    <h2>Catalog &amp; Platform Overview</h2>
                    <p className="muted">
                      Active backend: <strong>{overview?.repository_backend || "data"}</strong> · Auth:{" "}
                      <strong>{humanizeLabel(sessionInfo.auth_provider)}</strong>
                    </p>
                  </div>
                  <div className="adm-btn-group">
                    <button type="button" className="btn btn-primary btn-sm" onClick={openNewHospitalForm}>
                      + Add Hospital
                    </button>
                    <button type="button" className="btn btn-lime btn-sm" onClick={openNewLabForm}>
                      + Add Test Lab
                    </button>
                  </div>
                </div>

                <div className="adm-kpi-grid">
                  {[
                    { label: "Hospitals", value: overview?.catalog_counts?.total_hospitals ?? hospitals.length, tab: "hospitals" },
                    { label: "24×7 Emergency", value: overview?.catalog_counts?.total_emergency_hospitals ?? "—", tab: "hospitals" },
                    { label: "Doctors", value: overview?.catalog_counts?.total_doctors ?? doctors.length, tab: "doctors" },
                    { label: "Test Labs", value: overview?.catalog_counts?.total_labs ?? labs.length, tab: "labs" },
                    { label: "Lab Test Prices", value: overview?.catalog_counts?.total_lab_tests ?? "—", tab: "labs" },
                    { label: "Cost Benchmarks", value: overview?.catalog_counts?.total_cost_records ?? costs.length, tab: "catalog" },
                    { label: "Insurance Rules", value: overview?.catalog_counts?.total_insurance_rules ?? catalog.insurance_rules.length, tab: "catalog" },
                    { label: "Medicines", value: overview?.catalog_counts?.total_medicines ?? catalog.medicines.length, tab: "catalog" },
                    { label: "Jan Aushadhi Stores", value: overview?.catalog_counts?.total_jan_aushadhi_stores ?? catalog.jan_aushadhi_stores.length, tab: "catalog" },
                    { label: "Ambulances", value: overview?.catalog_counts?.total_ambulances ?? catalog.ambulances.length, tab: "catalog" },
                    { label: "Blood Banks", value: overview?.catalog_counts?.total_blood_banks ?? catalog.blood_banks.length, tab: "catalog" },
                  ].map((kpi) => (
                    <button
                      key={kpi.label}
                      type="button"
                      className="adm-kpi-card"
                      onClick={() => setActiveTab(kpi.tab)}
                    >
                      <span className="adm-kpi-label">{kpi.label}</span>
                      <span className="adm-kpi-val">{kpi.value}</span>
                    </button>
                  ))}
                </div>
              </section>

              <section className="card">
                <div className="card-header">
                  <div>
                    <h2>Registered Users &amp; Activity</h2>
                    <p className="muted">
                      {overview?.user_db_available
                        ? "Live PostgreSQL account totals (medical record contents stay private)."
                        : "User database is currently disconnected; configure DATABASE_URL in backend/.env."}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setActiveTab("users")}
                  >
                    View Users →
                  </button>
                </div>
                <div className="adm-kpi-grid">
                  {[
                    { label: "Registered Users", value: overview?.user_counts?.total_users ?? "—" },
                    { label: "Consented Users", value: overview?.user_counts?.consented_users ?? "—" },
                    { label: "Family Members", value: overview?.user_counts?.total_members ?? "—" },
                    { label: "Healthcare Plans", value: overview?.user_counts?.total_plans ?? "—" },
                    { label: "Reminders", value: overview?.user_counts?.total_reminders ?? "—" },
                    { label: "Health Records", value: overview?.user_counts?.total_records ?? "—" },
                    { label: "QR Doctor Shares", value: overview?.user_counts?.total_shares ?? "—" },
                  ].map((kpi) => (
                    <div key={kpi.label} className="adm-kpi-card static">
                      <span className="adm-kpi-label">{kpi.label}</span>
                      <span className="adm-kpi-val">
                        {overview?.user_db_available ? kpi.value : "—"}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              <div className="grid-2">
                <section className="card">
                  <h3 className="adm-subhead">Hospitals by Category</h3>
                  <div className="chip-list">
                    {Object.entries(overview?.hospital_categories || {}).map(([cat, count]) => (
                      <span className="badge badge-solid" key={cat}>
                        {humanizeLabel(cat)}: {count}
                      </span>
                    ))}
                  </div>
                </section>
                <section className="card">
                  <h3 className="adm-subhead">Diagnostic Labs by Type</h3>
                  <div className="chip-list">
                    {Object.entries(overview?.lab_types || {}).map(([lt, count]) => (
                      <span className="badge badge-ok" key={lt}>
                        {humanizeLabel(lt)}: {count}
                      </span>
                    ))}
                  </div>
                </section>
              </div>

              {(overview?.notes || []).length > 0 && (
                <div className="alert alert-warn">
                  <strong>Environment Notes:</strong>{" "}
                  {(overview.notes || []).join(" · ")}
                </div>
              )}
            </div>
          )}

          {/* ==================== 2. HOSPITALS ==================== */}
          {activeTab === "hospitals" && (
            <section className="card">
              <div className="card-header">
                <div>
                  <h2>Registered Hospitals ({filteredHospitals.length} / {hospitals.length})</h2>
                  <p className="muted">All hospitals across the catalog. Click Edit to update details live.</p>
                </div>
                <button type="button" className="btn btn-primary btn-sm" onClick={openNewHospitalForm}>
                  + Add Hospital
                </button>
              </div>

              <div className="adm-filter-bar">
                <input
                  type="search"
                  placeholder="Search hospital name, ID, address, specialty, scheme…"
                  value={hospSearch}
                  onChange={(e) => setHospSearch(e.target.value)}
                />
                <div className="chip-list">
                  {["all", "govt", "trust", "private", "corporate"].map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      className={`policy-pill ${hospCatFilter === cat ? "active" : ""}`}
                      onClick={() => setHospCatFilter(cat)}
                    >
                      {cat === "all" ? "All" : humanizeLabel(cat)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="table-wrap">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Hospital &amp; Address</th>
                      <th>Category</th>
                      <th>Contact &amp; Hours</th>
                      <th>Specialties &amp; Facilities</th>
                      <th>Rooms &amp; Cashless</th>
                      <th>Flags</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredHospitals.map((h) => (
                      <tr key={h.hospital_id}>
                        <td className="nowrap"><code>{h.hospital_id}</code></td>
                        <td style={{ minWidth: 210 }}>
                          <strong>{h.name}</strong>
                          <div className="muted adm-cell-sub">{h.address || "—"}</div>
                          {h.rating != null && (
                            <span className="badge badge-warn" style={{ marginTop: 4 }}>
                              ★ {Number(h.rating).toFixed(1)}
                            </span>
                          )}
                        </td>
                        <td><span className="badge badge-solid">{humanizeLabel(h.category)}</span></td>
                        <td className="adm-cell-sub" style={{ minWidth: 130 }}>
                          <div>{h.phone || "—"}</div>
                          <div className="muted">{h.operating_hours || "—"}</div>
                        </td>
                        <td style={{ minWidth: 190 }}>
                          <div className="adm-cell-sub">
                            <strong>Spec:</strong> {(h.specialties || []).join(", ") || "—"}
                          </div>
                          <div className="adm-cell-sub muted">
                            <strong>Fac:</strong> {(h.facilities || []).join(", ") || "—"}
                          </div>
                        </td>
                        <td style={{ minWidth: 160 }}>
                          <div className="adm-cell-sub">
                            <strong>Rooms:</strong> {(h.room_tiers || []).join(", ") || "—"}
                          </div>
                          <div className="adm-cell-sub muted">
                            <strong>Cashless:</strong> {(h.cashless_schemes || []).join(", ") || "—"}
                          </div>
                        </td>
                        <td>
                          <div className="adm-flag-col">
                            {h.emergency_available && <span className="badge badge-err">24×7 ER</span>}
                            {h.abdm_enabled && <span className="badge badge-ok">ABDM</span>}
                            {!h.emergency_available && !h.abdm_enabled && <span className="muted">—</span>}
                          </div>
                        </td>
                        <td className="adm-cell-sub">
                          <span className="badge">{h.data_status || "unverified"}</span>
                        </td>
                        <td className="nowrap">
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => selectHospitalForEdit(h)}
                          >
                            Edit
                          </button>
                        </td>
                      </tr>
                    ))}
                    {filteredHospitals.length === 0 && (
                      <tr>
                        <td colSpan={9} className="muted" style={{ textAlign: "center", padding: 20 }}>
                          No hospitals match your filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* ==================== 3. ADD / EDIT HOSPITAL ==================== */}
          {activeTab === "add_hospital" && (
            <section className="card">
              <div className="card-header">
                <div>
                  <h2>{editHospId ? `Edit Hospital (${editHospId})` : "Add New Hospital"}</h2>
                  <p className="muted">
                    Changes are live immediately across Hospital Discovery &amp; Comparison. Note: in-memory catalog edits reset on backend restart.
                  </p>
                </div>
                {editHospId && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={openNewHospitalForm}>
                    Switch to Add New
                  </button>
                )}
              </div>

              <form onSubmit={handleHospitalSubmit}>
                <div className="form-grid-2">
                  {!editHospId && (
                    <label className="field" htmlFor="adm-hosp-id">
                      Hospital ID
                      <input
                        id="adm-hosp-id"
                        value={hospForm.hospital_id}
                        onChange={(e) => setHospForm((p) => ({ ...p, hospital_id: e.target.value }))}
                        required
                      />
                    </label>
                  )}
                  <label className="field" htmlFor="adm-hosp-cat">
                    Ownership Category
                    <select
                      id="adm-hosp-cat"
                      value={hospForm.category}
                      onChange={(e) => setHospForm((p) => ({ ...p, category: e.target.value }))}
                    >
                      <option value="govt">Govt</option>
                      <option value="trust">Trust</option>
                      <option value="private">Private</option>
                      <option value="corporate">Corporate</option>
                    </select>
                  </label>
                  <label className="field span-all" htmlFor="adm-hosp-name">
                    Hospital Name *
                    <input
                      id="adm-hosp-name"
                      value={hospForm.name}
                      onChange={(e) => setHospForm((p) => ({ ...p, name: e.target.value }))}
                      placeholder="e.g. City Care Multispecialty Hospital"
                      required
                    />
                  </label>
                  <label className="field span-all" htmlFor="adm-hosp-addr">
                    Address *
                    <input
                      id="adm-hosp-addr"
                      value={hospForm.address}
                      onChange={(e) => setHospForm((p) => ({ ...p, address: e.target.value }))}
                      placeholder="Street, Area, Bhopal, MP"
                      required
                    />
                  </label>
                  <label className="field" htmlFor="adm-hosp-lat">
                    Latitude
                    <input
                      id="adm-hosp-lat"
                      type="number"
                      step="any"
                      value={hospForm.latitude}
                      onChange={(e) => setHospForm((p) => ({ ...p, latitude: e.target.value }))}
                    />
                  </label>
                  <label className="field" htmlFor="adm-hosp-lng">
                    Longitude
                    <input
                      id="adm-hosp-lng"
                      type="number"
                      step="any"
                      value={hospForm.longitude}
                      onChange={(e) => setHospForm((p) => ({ ...p, longitude: e.target.value }))}
                    />
                  </label>
                  <label className="field" htmlFor="adm-hosp-phone">
                    Phone
                    <input
                      id="adm-hosp-phone"
                      value={hospForm.phone}
                      onChange={(e) => setHospForm((p) => ({ ...p, phone: e.target.value }))}
                      placeholder="+91-755-..."
                    />
                  </label>
                  <label className="field" htmlFor="adm-hosp-hours">
                    Operating Hours
                    <input
                      id="adm-hosp-hours"
                      value={hospForm.operating_hours}
                      onChange={(e) => setHospForm((p) => ({ ...p, operating_hours: e.target.value }))}
                      placeholder="24x7"
                    />
                  </label>
                  <label className="field" htmlFor="adm-hosp-rating">
                    Rating (0–5, optional)
                    <input
                      id="adm-hosp-rating"
                      type="number"
                      step="0.1"
                      min="0"
                      max="5"
                      value={hospForm.rating}
                      onChange={(e) => setHospForm((p) => ({ ...p, rating: e.target.value }))}
                      placeholder="e.g. 4.3"
                    />
                  </label>
                  <label className="field" htmlFor="adm-hosp-specs">
                    Specialties (comma-separated)
                    <input
                      id="adm-hosp-specs"
                      value={hospForm.specialties}
                      onChange={(e) => setHospForm((p) => ({ ...p, specialties: e.target.value }))}
                    />
                  </label>
                  <label className="field" htmlFor="adm-hosp-fac">
                    Facilities (comma-separated)
                    <input
                      id="adm-hosp-fac"
                      value={hospForm.facilities}
                      onChange={(e) => setHospForm((p) => ({ ...p, facilities: e.target.value }))}
                    />
                  </label>
                  <label className="field" htmlFor="adm-hosp-rooms">
                    Room Tiers (comma-separated)
                    <input
                      id="adm-hosp-rooms"
                      value={hospForm.room_tiers}
                      onChange={(e) => setHospForm((p) => ({ ...p, room_tiers: e.target.value }))}
                    />
                  </label>
                  <label className="field span-all" htmlFor="adm-hosp-schemes">
                    Cashless Schemes (comma-separated)
                    <input
                      id="adm-hosp-schemes"
                      value={hospForm.cashless_schemes}
                      onChange={(e) => setHospForm((p) => ({ ...p, cashless_schemes: e.target.value }))}
                    />
                  </label>
                  <label className="check-row" htmlFor="adm-hosp-emerg">
                    <input
                      id="adm-hosp-emerg"
                      type="checkbox"
                      checked={hospForm.emergency_available}
                      onChange={(e) => setHospForm((p) => ({ ...p, emergency_available: e.target.checked }))}
                    />
                    <span>24×7 Emergency Available</span>
                  </label>
                  <label className="check-row" htmlFor="adm-hosp-abdm">
                    <input
                      id="adm-hosp-abdm"
                      type="checkbox"
                      checked={hospForm.abdm_enabled}
                      onChange={(e) => setHospForm((p) => ({ ...p, abdm_enabled: e.target.checked }))}
                    />
                    <span>ABDM Enabled (Stored Flag)</span>
                  </label>
                </div>
                <div className="actions">
                  <button type="submit" className="btn btn-primary">
                    {editHospId ? "Save Hospital Changes" : "Register Hospital"}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => setActiveTab("hospitals")}>
                    Cancel
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* ==================== 4. TEST LABS ==================== */}
          {activeTab === "labs" && (
            <section className="card">
              <div className="card-header">
                <div>
                  <h2>Registered Diagnostic Labs ({filteredLabs.length} / {labs.length})</h2>
                  <p className="muted">Inspect lab accreditation, home collection, and all listed test prices. Add tests or edit any lab.</p>
                </div>
                <button type="button" className="btn btn-primary btn-sm" onClick={openNewLabForm}>
                  + Add Test Lab
                </button>
              </div>

              <div className="adm-filter-bar">
                <input
                  type="search"
                  placeholder="Search lab name, ID, address, or test name…"
                  value={labSearch}
                  onChange={(e) => setLabSearch(e.target.value)}
                />
                <div className="chip-list">
                  <button
                    type="button"
                    className={`policy-pill ${labTypeFilter === "all" ? "active" : ""}`}
                    onClick={() => setLabTypeFilter("all")}
                  >
                    All
                  </button>
                  {labTypes.map((lt) => (
                    <button
                      key={lt}
                      type="button"
                      className={`policy-pill ${labTypeFilter === lt ? "active" : ""}`}
                      onClick={() => setLabTypeFilter(lt)}
                    >
                      {humanizeLabel(lt)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="table-wrap">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Lab &amp; Address</th>
                      <th>Type</th>
                      <th>Contact &amp; Hours</th>
                      <th>Features</th>
                      <th>Turnaround</th>
                      <th>Tests</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLabs.map((lab) => {
                      const isExpanded = expandedLabId === lab.lab_id;
                      const isAddingTest = addTestLabId === lab.lab_id;
                      return (
                        <React.Fragment key={lab.lab_id}>
                          <tr>
                            <td className="nowrap"><code>{lab.lab_id}</code></td>
                            <td style={{ minWidth: 210 }}>
                              <strong>{lab.name}</strong>
                              <div className="muted adm-cell-sub">{lab.address || "—"}</div>
                            </td>
                            <td><span className="badge badge-solid">{humanizeLabel(lab.lab_type)}</span></td>
                            <td className="adm-cell-sub">
                              <div>{lab.phone || "—"}</div>
                              <div className="muted">{lab.operating_hours || "—"}</div>
                            </td>
                            <td>
                              <div className="adm-flag-col">
                                {lab.nabl_accredited && <span className="badge badge-ok">NABL</span>}
                                {lab.home_collection && <span className="badge badge-info">Home Collect</span>}
                                {!lab.nabl_accredited && !lab.home_collection && <span className="muted">—</span>}
                              </div>
                            </td>
                            <td className="nowrap adm-cell-sub">
                              {lab.report_turnaround_hrs != null ? `${lab.report_turnaround_hrs} hrs` : "—"}
                            </td>
                            <td className="nowrap">
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => setExpandedLabId(isExpanded ? "" : lab.lab_id)}
                              >
                                {isExpanded ? "Hide" : "View"} ({lab.test_count})
                              </button>
                            </td>
                            <td className="nowrap">
                              <div className="adm-btn-group">
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => selectLabForEdit(lab)}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-lime btn-sm"
                                  onClick={() => openAddTestForLab(lab.lab_id)}
                                >
                                  + Test
                                </button>
                              </div>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr>
                              <td colSpan={8} className="adm-nested-cell">
                                {isAddingTest && (
                                  <form onSubmit={handleAddTestSubmit} className="adm-inline-form">
                                    <strong>Add Test Price to {lab.name} ({lab.lab_id})</strong>
                                    <div className="adm-inline-form-grid">
                                      <input
                                        placeholder="Test ID"
                                        value={testForm.test_id}
                                        onChange={(e) => setTestForm((p) => ({ ...p, test_id: e.target.value }))}
                                        required
                                      />
                                      <input
                                        placeholder="Test Name (e.g. HbA1c)"
                                        value={testForm.test_name}
                                        onChange={(e) => setTestForm((p) => ({ ...p, test_name: e.target.value }))}
                                        required
                                      />
                                      <input
                                        placeholder="Category (blood_panel / imaging)"
                                        value={testForm.category}
                                        onChange={(e) => setTestForm((p) => ({ ...p, category: e.target.value }))}
                                        required
                                      />
                                      <input
                                        type="number"
                                        min="0"
                                        placeholder="Lab Price (INR)"
                                        value={testForm.lab_price_inr}
                                        onChange={(e) => setTestForm((p) => ({ ...p, lab_price_inr: e.target.value }))}
                                        required
                                      />
                                      <input
                                        type="number"
                                        min="0"
                                        placeholder="Avg Hospital Price (INR)"
                                        value={testForm.avg_hospital_price_inr}
                                        onChange={(e) => setTestForm((p) => ({ ...p, avg_hospital_price_inr: e.target.value }))}
                                      />
                                      <label className="check-row">
                                        <input
                                          type="checkbox"
                                          checked={testForm.fasting_required}
                                          onChange={(e) => setTestForm((p) => ({ ...p, fasting_required: e.target.checked }))}
                                        />
                                        <span>Fasting</span>
                                      </label>
                                    </div>
                                    <div className="adm-btn-group">
                                      <button type="submit" className="btn btn-primary btn-sm">Save Test</button>
                                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAddTestLabId("")}>
                                        Cancel
                                      </button>
                                    </div>
                                  </form>
                                )}

                                {(lab.tests || []).length === 0 ? (
                                  <p className="muted" style={{ margin: 0, fontSize: "0.82rem" }}>
                                    No test prices registered for this lab yet.
                                  </p>
                                ) : (
                                  <table className="adm-subtable">
                                    <thead>
                                      <tr>
                                        <th>Test ID</th>
                                        <th>Test Name</th>
                                        <th>Category</th>
                                        <th>Lab Price</th>
                                        <th>Hospital Avg</th>
                                        <th>Est. Saving</th>
                                        <th>Fasting</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {lab.tests.map((t) => {
                                        const saving =
                                          t.avg_hospital_price_inr != null && t.lab_price_inr != null
                                            ? t.avg_hospital_price_inr - t.lab_price_inr
                                            : null;
                                        return (
                                          <tr key={t.test_id}>
                                            <td><code>{t.test_id}</code></td>
                                            <td><strong>{t.test_name}</strong></td>
                                            <td>{humanizeLabel(t.category)}</td>
                                            <td>{t.lab_price_inr != null ? formatInr(t.lab_price_inr) : "—"}</td>
                                            <td>{t.avg_hospital_price_inr != null ? formatInr(t.avg_hospital_price_inr) : "—"}</td>
                                            <td>
                                              {saving != null && saving > 0 ? (
                                                <span className="badge badge-ok">{formatInr(saving)}</span>
                                              ) : (
                                                "—"
                                              )}
                                            </td>
                                            <td>{t.fasting_required ? "Yes" : "No"}</td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                )}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                    {filteredLabs.length === 0 && (
                      <tr>
                        <td colSpan={8} className="muted" style={{ textAlign: "center", padding: 20 }}>
                          No diagnostic labs match your filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* ==================== 5. ADD / EDIT LAB ==================== */}
          {activeTab === "add_lab" && (
            <section className="card">
              <div className="card-header">
                <div>
                  <h2>{editLabId ? `Edit Diagnostic Lab (${editLabId})` : "Add New Diagnostic Lab"}</h2>
                  <p className="muted">
                    Added labs appear immediately in Diagnostic Labs discovery. Note: in-memory catalog edits reset on backend restart.
                  </p>
                </div>
                {editLabId && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={openNewLabForm}>
                    Switch to Add New
                  </button>
                )}
              </div>

              <form onSubmit={handleLabSubmit}>
                <div className="form-grid-2">
                  {!editLabId && (
                    <label className="field" htmlFor="adm-lab-id">
                      Lab ID
                      <input
                        id="adm-lab-id"
                        value={labForm.lab_id}
                        onChange={(e) => setLabForm((p) => ({ ...p, lab_id: e.target.value }))}
                        required
                      />
                    </label>
                  )}
                  <label className="field" htmlFor="adm-lab-type">
                    Lab Type
                    <select
                      id="adm-lab-type"
                      value={labForm.lab_type}
                      onChange={(e) => setLabForm((p) => ({ ...p, lab_type: e.target.value }))}
                    >
                      <option value="full_service">Full Service</option>
                      <option value="pathology">Pathology</option>
                      <option value="imaging">Imaging / Radiology</option>
                    </select>
                  </label>
                  <label className="field span-all" htmlFor="adm-lab-name">
                    Diagnostic Lab Name *
                    <input
                      id="adm-lab-name"
                      value={labForm.name}
                      onChange={(e) => setLabForm((p) => ({ ...p, name: e.target.value }))}
                      placeholder="e.g. Metro Diagnostics Bhopal"
                      required
                    />
                  </label>
                  <label className="field span-all" htmlFor="adm-lab-addr">
                    Address
                    <input
                      id="adm-lab-addr"
                      value={labForm.address}
                      onChange={(e) => setLabForm((p) => ({ ...p, address: e.target.value }))}
                      placeholder="Street, Area, Bhopal, MP"
                    />
                  </label>
                  <label className="field" htmlFor="adm-lab-lat">
                    Latitude
                    <input
                      id="adm-lab-lat"
                      type="number"
                      step="any"
                      value={labForm.latitude}
                      onChange={(e) => setLabForm((p) => ({ ...p, latitude: e.target.value }))}
                    />
                  </label>
                  <label className="field" htmlFor="adm-lab-lng">
                    Longitude
                    <input
                      id="adm-lab-lng"
                      type="number"
                      step="any"
                      value={labForm.longitude}
                      onChange={(e) => setLabForm((p) => ({ ...p, longitude: e.target.value }))}
                    />
                  </label>
                  <label className="field" htmlFor="adm-lab-phone">
                    Phone
                    <input
                      id="adm-lab-phone"
                      value={labForm.phone}
                      onChange={(e) => setLabForm((p) => ({ ...p, phone: e.target.value }))}
                      placeholder="+91-755-..."
                    />
                  </label>
                  <label className="field" htmlFor="adm-lab-tat">
                    Report Turnaround (hrs)
                    <input
                      id="adm-lab-tat"
                      type="number"
                      min="0"
                      step="0.5"
                      value={labForm.report_turnaround_hrs}
                      onChange={(e) => setLabForm((p) => ({ ...p, report_turnaround_hrs: e.target.value }))}
                    />
                  </label>
                  <label className="field span-all" htmlFor="adm-lab-hours">
                    Operating Hours
                    <input
                      id="adm-lab-hours"
                      value={labForm.operating_hours}
                      onChange={(e) => setLabForm((p) => ({ ...p, operating_hours: e.target.value }))}
                      placeholder="7AM-9PM"
                    />
                  </label>
                  <label className="check-row" htmlFor="adm-lab-home">
                    <input
                      id="adm-lab-home"
                      type="checkbox"
                      checked={labForm.home_collection}
                      onChange={(e) => setLabForm((p) => ({ ...p, home_collection: e.target.checked }))}
                    />
                    <span>Home Sample Collection Available</span>
                  </label>
                  <label className="check-row" htmlFor="adm-lab-nabl">
                    <input
                      id="adm-lab-nabl"
                      type="checkbox"
                      checked={labForm.nabl_accredited}
                      onChange={(e) => setLabForm((p) => ({ ...p, nabl_accredited: e.target.checked }))}
                    />
                    <span>NABL Accredited (Stored Flag)</span>
                  </label>
                </div>
                <div className="actions">
                  <button type="submit" className="btn btn-primary">
                    {editLabId ? "Save Lab Changes" : "Register Diagnostic Lab"}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => setActiveTab("labs")}>
                    Cancel
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* ==================== 6. DOCTORS ==================== */}
          {activeTab === "doctors" && (
            <section className="card">
              <div className="card-header">
                <div>
                  <h2>Registered Doctors ({filteredDoctors.length} / {doctors.length})</h2>
                  <p className="muted">All specialists across registered hospitals with indicative fees and schedules.</p>
                </div>
              </div>

              <div className="adm-filter-bar">
                <input
                  type="search"
                  placeholder="Search doctor name, ID, qualification, hospital, language…"
                  value={docSearch}
                  onChange={(e) => setDocSearch(e.target.value)}
                />
                <select value={docSpecFilter} onChange={(e) => setDocSpecFilter(e.target.value)} aria-label="Filter by specialty">
                  <option value="all">All Specialties</option>
                  {doctorSpecs.map((sp) => (
                    <option key={sp} value={sp}>{sp}</option>
                  ))}
                </select>
                <select value={docHospFilter} onChange={(e) => setDocHospFilter(e.target.value)} aria-label="Filter by hospital">
                  <option value="all">All Hospitals</option>
                  {hospitals.map((h) => (
                    <option key={h.hospital_id} value={h.hospital_id}>{h.name}</option>
                  ))}
                </select>
              </div>

              <div className="table-wrap">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Doctor</th>
                      <th>Hospital</th>
                      <th>Specialty</th>
                      <th>Experience</th>
                      <th>Consult Fee</th>
                      <th>Languages</th>
                      <th>Availability</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDoctors.map((d) => (
                      <tr key={d.doctor_id}>
                        <td className="nowrap"><code>{d.doctor_id}</code></td>
                        <td style={{ minWidth: 170 }}>
                          <strong>{d.name}</strong>
                          <div className="muted adm-cell-sub">{d.qualification || "—"}</div>
                        </td>
                        <td style={{ minWidth: 190 }}>
                          <div>{d.hospital_name || d.hospital_id}</div>
                          {d.hospital_category && (
                            <span className="badge" style={{ marginTop: 3 }}>
                              {humanizeLabel(d.hospital_category)}
                            </span>
                          )}
                        </td>
                        <td><span className="badge badge-soft">{d.specialty}</span></td>
                        <td className="nowrap">
                          {d.experience_years != null ? `${d.experience_years} yrs` : "—"}
                        </td>
                        <td className="nowrap">
                          <strong>{d.consultation_fee_inr != null ? formatInr(d.consultation_fee_inr) : "—"}</strong>
                        </td>
                        <td className="adm-cell-sub">{(d.languages || []).join(", ") || "—"}</td>
                        <td className="adm-cell-sub" style={{ minWidth: 150 }}>
                          <div>{(d.availability_days || []).join(", ") || "—"}</div>
                          <div className="muted">{d.timing_slot || ""}</div>
                        </td>
                        <td><span className="badge">{d.data_status || "unverified"}</span></td>
                      </tr>
                    ))}
                    {filteredDoctors.length === 0 && (
                      <tr>
                        <td colSpan={9} className="muted" style={{ textAlign: "center", padding: 20 }}>
                          No doctors match your filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* ==================== 7. REGISTERED USERS ==================== */}
          {activeTab === "users" && (
            <section className="card">
              <div className="card-header">
                <div>
                  <h2>Registered Users ({filteredUsers.length} / {usersData.users?.length || 0})</h2>
                  <p className="muted">
                    Account metadata and activity counts from the user database. Private medical records, prescriptions, and OCR contents are never exposed here.
                  </p>
                </div>
                <span className={`pill ${usersData.db_available ? "ok" : "err"}`}>
                  {usersData.db_available ? "DB Connected" : "DB Offline"}
                </span>
              </div>

              {usersData.message && !usersData.db_available && (
                <div className="alert alert-warn" style={{ marginBottom: 12 }}>
                  {usersData.message}
                </div>
              )}

              <div className="adm-filter-bar">
                <input
                  type="search"
                  placeholder="Search user name, email, user ID, provider…"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                />
              </div>

              <div className="table-wrap">
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Email</th>
                      <th>Auth</th>
                      <th>Lang</th>
                      <th>Consent</th>
                      <th>Joined</th>
                      <th>Members</th>
                      <th>Plans</th>
                      <th>Reminders</th>
                      <th>Records</th>
                      <th>QR Shares</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUsers.map((u) => (
                      <tr key={u.user_id}>
                        <td style={{ minWidth: 160 }}>
                          <strong>{u.name || "Unnamed User"}</strong>
                          <div className="muted adm-cell-sub">
                            <code>{u.user_id.slice(0, 8)}…</code>
                          </div>
                        </td>
                        <td>{u.email || "—"}</td>
                        <td><span className="badge">{humanizeLabel(u.auth_provider)}</span></td>
                        <td>{String(u.preferred_lang || "en").toUpperCase()}</td>
                        <td>
                          {u.privacy_consent_accepted ? (
                            <span className="badge badge-ok">Granted</span>
                          ) : (
                            <span className="badge badge-warn">Pending</span>
                          )}
                        </td>
                        <td className="nowrap adm-cell-sub">{formatDateTime(u.created_at)}</td>
                        <td className="nowrap">{u.members_count}</td>
                        <td className="nowrap">{u.plans_count}</td>
                        <td className="nowrap">{u.reminders_count}</td>
                        <td className="nowrap">{u.records_count}</td>
                        <td className="nowrap">{u.shares_count}</td>
                      </tr>
                    ))}
                    {filteredUsers.length === 0 && (
                      <tr>
                        <td colSpan={11} className="muted" style={{ textAlign: "center", padding: 20 }}>
                          {usersData.db_available
                            ? "No registered users found."
                            : "Connect PostgreSQL (DATABASE_URL) to view registered users."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* ==================== 8. CATALOG & COSTS ==================== */}
          {activeTab === "catalog" && (
            <div className="adm-stack">
              <div className="chip-list">
                {[
                  { id: "costs", label: `Treatment Costs (${costs.length})` },
                  { id: "rules", label: `Insurance Rules (${catalog.insurance_rules?.length || 0})` },
                  { id: "medicines", label: `Medicines (${catalog.medicines?.length || 0}) & Stores (${catalog.jan_aushadhi_stores?.length || 0})` },
                  { id: "emergency", label: `Emergency: Ambulances (${catalog.ambulances?.length || 0}) & Blood Banks (${catalog.blood_banks?.length || 0})` },
                ].map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    className={`policy-pill ${catalogSubTab === sub.id ? "active" : ""}`}
                    onClick={() => setCatalogSubTab(sub.id)}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>

              {catalogSubTab === "costs" && (
                <>
                  <section className="card">
                    <div className="card-header">
                      <div>
                        <h2>Update Indicative Treatment Cost ({costId})</h2>
                        <p className="muted">Select any row below to load it into this form, then save to update the Cost Estimator.</p>
                      </div>
                    </div>
                    <form onSubmit={handleCostSubmit}>
                      <div className="form-grid-2">
                        <label className="field" htmlFor="adm-cost-id">
                          Cost Record ID
                          <input id="adm-cost-id" value={costId} onChange={(e) => setCostId(e.target.value)} required />
                        </label>
                        <label className="field" htmlFor="adm-cost-hosp">
                          Hospital ID (Optional)
                          <input id="adm-cost-hosp" value={costHospitalId} onChange={(e) => setCostHospitalId(e.target.value)} placeholder="e.g. HOSP_008" />
                        </label>
                        <label className="field" htmlFor="adm-cost-tier">
                          City Tier
                          <select id="adm-cost-tier" value={costCityTier} onChange={(e) => setCostCityTier(e.target.value)}>
                            <option value="tier_1">Tier 1</option>
                            <option value="tier_2">Tier 2</option>
                            <option value="tier_3">Tier 3</option>
                          </select>
                        </label>
                        <label className="field" htmlFor="adm-cost-type">
                          Treatment Type
                          <select id="adm-cost-type" value={costType} onChange={(e) => setCostType(e.target.value)}>
                            <option value="surgery">Surgery</option>
                            <option value="consultation">Consultation</option>
                            <option value="ipd">IPD</option>
                            <option value="day_care">Day Care</option>
                            <option value="diagnostic">Diagnostic</option>
                          </select>
                        </label>
                        <label className="field span-all" htmlFor="adm-cost-name">
                          Treatment Name
                          <input id="adm-cost-name" value={costTreatment} onChange={(e) => setCostTreatment(e.target.value)} required />
                        </label>
                        <label className="field" htmlFor="adm-cost-spec">
                          Specialty
                          <input id="adm-cost-spec" value={costSpecialty} onChange={(e) => setCostSpecialty(e.target.value)} required />
                        </label>
                        <label className="field" htmlFor="adm-cost-cat">
                          Hospital Category
                          <select id="adm-cost-cat" value={costCategory} onChange={(e) => setCostCategory(e.target.value)}>
                            <option value="govt">Govt</option>
                            <option value="trust">Trust</option>
                            <option value="private">Private</option>
                            <option value="corporate">Corporate</option>
                          </select>
                        </label>
                        <label className="field" htmlFor="adm-cost-room">
                          Room Category
                          <select id="adm-cost-room" value={costRoom} onChange={(e) => setCostRoom(e.target.value)}>
                            <option value="opd">OPD</option>
                            <option value="general_ward">General Ward</option>
                            <option value="semi_private">Semi-Private</option>
                            <option value="private">Private</option>
                          </select>
                        </label>
                        <label className="field" htmlFor="adm-cost-min">
                          Min Cost (INR)
                          <input id="adm-cost-min" type="number" min="0" value={costMin} onChange={(e) => setCostMin(e.target.value)} required />
                        </label>
                        <label className="field" htmlFor="adm-cost-exp">
                          Expected Cost (INR)
                          <input id="adm-cost-exp" type="number" min="0" value={costExpected} onChange={(e) => setCostExpected(e.target.value)} required />
                        </label>
                        <label className="field" htmlFor="adm-cost-max">
                          Max Cost (INR)
                          <input id="adm-cost-max" type="number" min="0" value={costMax} onChange={(e) => setCostMax(e.target.value)} required />
                        </label>
                        <label className="field" htmlFor="adm-cost-diag">
                          Est. Diagnostics (INR)
                          <input id="adm-cost-diag" type="number" min="0" value={costDiag} onChange={(e) => setCostDiag(e.target.value)} placeholder="Optional" />
                        </label>
                        <label className="field" htmlFor="adm-cost-meds">
                          Est. Medicines (INR)
                          <input id="adm-cost-meds" type="number" min="0" value={costMeds} onChange={(e) => setCostMeds(e.target.value)} placeholder="Optional" />
                        </label>
                        <label className="field" htmlFor="adm-cost-fup">
                          Est. Follow-up (INR)
                          <input id="adm-cost-fup" type="number" min="0" value={costFollowup} onChange={(e) => setCostFollowup(e.target.value)} placeholder="Optional" />
                        </label>
                        <label className="field" htmlFor="adm-cost-conf">
                          Confidence
                          <select id="adm-cost-conf" value={costConfidence} onChange={(e) => setCostConfidence(e.target.value)}>
                            <option value="low">Low</option>
                            <option value="medium">Medium</option>
                            <option value="high">High</option>
                          </select>
                        </label>
                        <label className="field" htmlFor="adm-cost-src">
                          Data Source Label
                          <input id="adm-cost-src" value={costDataSource} onChange={(e) => setCostDataSource(e.target.value)} required />
                        </label>
                      </div>
                      <div className="actions">
                        <button type="submit" className="btn btn-primary btn-sm">Update Indicative Cost</button>
                      </div>
                    </form>
                  </section>

                  <section className="card">
                    <div className="adm-filter-bar">
                      <input
                        type="search"
                        placeholder="Search cost ID, treatment, specialty, hospital ID…"
                        value={costSearch}
                        onChange={(e) => setCostSearch(e.target.value)}
                      />
                    </div>
                    <div className="table-wrap">
                      <table className="adm-table">
                        <thead>
                          <tr>
                            <th>ID</th>
                            <th>Treatment</th>
                            <th>Specialty / Type</th>
                            <th>Hospital / Cat</th>
                            <th>Room</th>
                            <th>Min – Exp – Max</th>
                            <th>Conf.</th>
                            <th>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredCosts.map((c) => (
                            <tr key={c.cost_id}>
                              <td><code>{c.cost_id}</code></td>
                              <td><strong>{c.treatment_name}</strong></td>
                              <td className="adm-cell-sub">{c.specialty || "—"} / {humanizeLabel(c.treatment_type || "")}</td>
                              <td className="adm-cell-sub">{c.hospital_id || "Benchmark"} · {humanizeLabel(c.hospital_category || "")}</td>
                              <td className="adm-cell-sub">{humanizeLabel(c.room_category || "")}</td>
                              <td className="nowrap adm-cell-sub">
                                {formatInr(c.cost_min_inr)} – <strong>{formatInr(c.cost_expected_inr)}</strong> – {formatInr(c.cost_max_inr)}
                              </td>
                              <td><span className="badge">{humanizeLabel(c.confidence_level)}</span></td>
                              <td>
                                <button type="button" className="btn btn-secondary btn-sm" onClick={() => selectCostForEdit(c)}>
                                  Edit
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </>
              )}

              {catalogSubTab === "rules" && (
                <section className="card">
                  <h3 className="adm-subhead">Insurance &amp; Scheme Coverage Rules ({catalog.insurance_rules.length})</h3>
                  <div className="table-wrap">
                    <table className="adm-table">
                      <thead>
                        <tr>
                          <th>Plan ID</th>
                          <th>Plan Name</th>
                          <th>Type</th>
                          <th>Annual Cap</th>
                          <th>Co-pay</th>
                          <th>OPD / IPD</th>
                          <th>Room Limit</th>
                          <th>Notes</th>
                        </tr>
                      </thead>
                      <tbody>
                        {catalog.insurance_rules.map((r) => (
                          <tr key={r.plan_id}>
                            <td><code>{r.plan_id}</code></td>
                            <td><strong>{r.plan_name}</strong></td>
                            <td><span className="badge">{humanizeLabel(r.provider_type)}</span></td>
                            <td className="nowrap">{r.annual_limit_inr != null ? formatInr(r.annual_limit_inr) : "—"}</td>
                            <td className="nowrap">{r.copay_percent != null ? `${r.copay_percent}%` : "—"}</td>
                            <td className="adm-cell-sub">
                              OPD: {r.covers_opd ? "Yes" : "No"} · IPD: {r.covers_hospitalization ? "Yes" : "No"}
                            </td>
                            <td className="adm-cell-sub">{r.room_rent_limit || "—"}</td>
                            <td className="adm-cell-sub" style={{ minWidth: 200 }}>{r.notes || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {catalogSubTab === "medicines" && (
                <>
                  <section className="card">
                    <h3 className="adm-subhead">Jan Aushadhi Medicines ({catalog.medicines.length})</h3>
                    <div className="table-wrap">
                      <table className="adm-table">
                        <thead>
                          <tr>
                            <th>Code</th>
                            <th>Generic Salt</th>
                            <th>Common Brands</th>
                            <th>Form / Pack</th>
                            <th>Jan Aushadhi MRP</th>
                            <th>Avg Retail Brand</th>
                          </tr>
                        </thead>
                        <tbody>
                          {catalog.medicines.map((m) => (
                            <tr key={m.med_id}>
                              <td><code>{m.jan_aushadhi_code || m.med_id}</code></td>
                              <td><strong>{m.generic_salt}</strong></td>
                              <td className="adm-cell-sub">{(m.common_brands || []).join(", ") || "—"}</td>
                              <td className="adm-cell-sub">{m.dosage_form || "—"} · {m.pack_size || "—"}</td>
                              <td>{m.jan_aushadhi_price_inr != null ? formatInr(m.jan_aushadhi_price_inr) : "—"}</td>
                              <td>{m.avg_retail_brand_price_inr != null ? formatInr(m.avg_retail_brand_price_inr) : "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  <section className="card">
                    <h3 className="adm-subhead">Jan Aushadhi Kendra Stores ({catalog.jan_aushadhi_stores.length})</h3>
                    <div className="table-wrap">
                      <table className="adm-table">
                        <thead>
                          <tr>
                            <th>Store ID</th>
                            <th>Kendra Name</th>
                            <th>Address</th>
                            <th>Phone</th>
                            <th>Hours</th>
                          </tr>
                        </thead>
                        <tbody>
                          {catalog.jan_aushadhi_stores.map((s) => (
                            <tr key={s.store_id}>
                              <td><code>{s.store_id}</code></td>
                              <td><strong>{s.kendra_name}</strong></td>
                              <td className="adm-cell-sub">{s.address || "—"}</td>
                              <td className="nowrap">{s.phone || "—"}</td>
                              <td className="adm-cell-sub">{s.operating_hours || "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </>
              )}

              {catalogSubTab === "emergency" && (
                <>
                  <section className="card">
                    <h3 className="adm-subhead">Ambulance Directory ({catalog.ambulances.length})</h3>
                    <div className="table-wrap">
                      <table className="adm-table">
                        <thead>
                          <tr>
                            <th>ID</th>
                            <th>Service Name</th>
                            <th>Vehicle</th>
                            <th>Area</th>
                            <th>Phone</th>
                            <th>24×7</th>
                            <th>Est. / km</th>
                          </tr>
                        </thead>
                        <tbody>
                          {catalog.ambulances.map((a) => (
                            <tr key={a.ambulance_id}>
                              <td><code>{a.ambulance_id}</code></td>
                              <td><strong>{a.service_name}</strong></td>
                              <td className="adm-cell-sub">{a.vehicle_type || "—"}</td>
                              <td className="adm-cell-sub">{a.service_area || "—"}</td>
                              <td className="nowrap">{a.phone || "—"}</td>
                              <td>{a.available_24x7 ? <span className="badge badge-ok">24×7</span> : "—"}</td>
                              <td className="nowrap">{a.est_charge_per_km_inr != null ? formatInr(a.est_charge_per_km_inr) : "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  <section className="card">
                    <h3 className="adm-subhead">Blood Banks ({catalog.blood_banks.length})</h3>
                    <div className="table-wrap">
                      <table className="adm-table">
                        <thead>
                          <tr>
                            <th>ID</th>
                            <th>Name &amp; Address</th>
                            <th>Phone</th>
                            <th>Type</th>
                            <th>Stored Units Snapshot (Non-live)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {catalog.blood_banks.map((b) => (
                            <tr key={b.blood_bank_id}>
                              <td><code>{b.blood_bank_id}</code></td>
                              <td>
                                <strong>{b.name}</strong>
                                <div className="muted adm-cell-sub">{b.address || "—"}</div>
                              </td>
                              <td className="nowrap">{b.phone || "—"}</td>
                              <td>{b.is_govt ? <span className="badge badge-solid">Govt</span> : <span className="badge">Private</span>}</td>
                              <td className="adm-cell-sub">
                                <div className="chip-list">
                                  {Object.entries(b.stock_by_blood_group || {}).map(([bg, units]) => (
                                    <span className="badge" key={bg}>
                                      {bg}: {units ?? "—"}
                                    </span>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
