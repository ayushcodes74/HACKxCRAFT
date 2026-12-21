/**
 * Client-side state store for Arogya (Family Members, Health Cards/Policies,
 * Active Plans, Scanned Records, Medications, Reminders, and Auth session).
 *
 * Persists user-created state in localStorage under "arogya_state_v1".
 */

const STORAGE_KEY = "arogya_state_v1";
const DEMO_MEMBER_IDS = new Set(["mem_ramesh", "mem_meera"]);

export function isDemoMember(member) {
  return Boolean(member && (member.isDemo === true || DEMO_MEMBER_IDS.has(member.id)));
}

export const AVAILABLE_POLICIES = [
  { id: "pmjay_demo", label: "Ayushman Bharat (PM-JAY)", isInsurance: true },
  { id: "cghs_demo", label: "CGHS", isInsurance: true },
  { id: "lic_health_demo", label: "LIC Health Plan", isInsurance: true },
  { id: "private_floater_demo", label: "Policybazaar / Private Floater", isInsurance: true },
  { id: "bhel_demo", label: "BHEL Employee Health Scheme", isInsurance: true },
];

const HOSPITAL_IMAGE_MAP = {
  HOSP_001: "/images/hosp_govt.jpg",
  HOSP_002: "/images/hosp_bmhrc.jpg",
  HOSP_003: "/images/hosp_jp.jpg",
  HOSP_004: "/images/hosp_hamidia.jpg",
  HOSP_005: "/images/hosp_kamla_nehru.jpg",
  HOSP_006: "/images/hosp_kasturba.jpg",
  HOSP_007: "/images/hosp_trust.jpg",
  HOSP_008: "/images/hosp_corporate.jpg",
  HOSP_009: "/images/hosp_apollo_sage.jpg",
  HOSP_010: "/images/hosp_private.jpg",
};

export function getHospitalImage(hospital) {
  if (!hospital) return "/images/hosp_private.jpg";
  if (HOSPITAL_IMAGE_MAP[hospital.hospital_id]) {
    return HOSPITAL_IMAGE_MAP[hospital.hospital_id];
  }
  const cat = String(hospital.category || "").toLowerCase();
  if (cat === "govt") return "/images/hosp_govt.jpg";
  if (cat === "trust") return "/images/hosp_trust.jpg";
  if (cat === "corporate") return "/images/hosp_corporate.jpg";
  return "/images/hosp_private.jpg";
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function createDefaultState() {
  return {
    auth: {
      signedIn: false,
      mode: null,
      name: "",
      email: "",
      privacyConsent: true,
    },
    selectedMemberId: "",
    members: [],
  };
}

export function loadHealthState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return createDefaultState();
    }
    const members = Array.isArray(parsed.members)
      ? parsed.members
          .filter((m) => m && !isDemoMember(m))
          .map(({ abhaNumberMasked, abhaAddress, abhaConsent, ...m }) => ({
            ...m,
            policies: Array.isArray(m.policies)
              ? m.policies.filter((p) => p && p.planId !== "abha_id")
              : [],
            reports: Array.isArray(m.reports)
              ? m.reports.map(({ syncedToAbha, ...rep }) => rep)
              : [],
          }))
      : [];
    const auth =
      parsed.auth && typeof parsed.auth === "object" && parsed.auth.mode !== "demo"
        ? {
            ...parsed.auth,
            privacyConsent:
              typeof parsed.auth.privacyConsent === "boolean"
                ? parsed.auth.privacyConsent
                : true,
          }
        : createDefaultState().auth;
    const selectedMemberId = members.some((m) => m.id === parsed.selectedMemberId)
      ? parsed.selectedMemberId
      : members[0]?.id || "";
    return {
      ...parsed,
      auth,
      selectedMemberId,
      members,
    };
  } catch {
    return createDefaultState();
  }
}

export function loadAccountExtras(uid) {
  if (!uid) return {};
  try {
    const raw = localStorage.getItem(`arogya_extras_${uid}`);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function saveAccountExtras(uid, members) {
  if (!uid || !Array.isArray(members)) return;
  try {
    const map = {};
    for (const m of members) {
      if (!m?.id || isDemoMember(m)) continue;
      map[m.id] = {
        policies: Array.isArray(m.policies) ? m.policies : [],
        medications: Array.isArray(m.medications) ? m.medications : [],
        reports: Array.isArray(m.reports)
          ? m.reports.filter((r) => r && !r.vaultRecordId)
          : [],
      };
    }
    localStorage.setItem(`arogya_extras_${uid}`, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearAccountExtras(uid) {
  if (!uid) return;
  try {
    localStorage.removeItem(`arogya_extras_${uid}`);
  } catch {
    // Ignore storage errors
  }
}

export function saveHealthState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function computePlanTotals(plan) {
  const base = Number(plan.baseCostInr || 0);
  const diag = Number(plan.diagnosticsCostInr || 0);
  const meds = Number(plan.medicinesCostInr || 0);
  const followup = Number(plan.followupCostInr || 0);
  const total = base + diag + meds + followup;
  const savings = Number(plan.savingsInr || 0);
  return { base, diag, meds, followup, total, savings };
}

export function computeMemberTotals(member) {
  if (!member || !Array.isArray(member.plans)) {
    return { base: 0, diag: 0, meds: 0, followup: 0, total: 0, savings: 0 };
  }
  return member.plans.reduce(
    (acc, p) => {
      const t = computePlanTotals(p);
      acc.base += t.base;
      acc.diag += t.diag;
      acc.meds += t.meds;
      acc.followup += t.followup;
      acc.total += t.total;
      acc.savings += t.savings;
      return acc;
    },
    { base: 0, diag: 0, meds: 0, followup: 0, total: 0, savings: 0 }
  );
}

export function makeId(prefix = "id") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function getPolicyLabel(planId) {
  const found = AVAILABLE_POLICIES.find((p) => p.id === planId);
  return found ? found.label : planId;
}

export function todayDateString() {
  return todayIso();
}

export function normalizeVaultRecordType(rawType) {
  const t = String(rawType || "").toLowerCase();
  if (t === "prescription" || t === "lab_report" || t === "bill") return t;
  return "lab_report";
}

export function mapVaultRecordToReport(rec) {
  return {
    id: rec.record_id,
    vaultRecordId: rec.record_id,
    title: rec.title || rec.original_filename || "Medical Document",
    date: rec.record_date || String(rec.uploaded_at || "").slice(0, 10) || todayIso(),
    type: rec.record_type || "prescription",
    summary: rec.summary || null,
    rawText: rec.ocr_raw_text || null,
    source: rec.source_tag || "User Upload",
    hasFile: Boolean(rec.has_file),
    originalFilename: rec.original_filename || null,
    mimeType: rec.mime_type || null,
    fileSizeBytes: rec.file_size_bytes ?? null,
    fileSha256: rec.file_sha256 || null,
  };
}

export function formatFileSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function fileTypeLabel(mimeType, filename) {
  const mime = String(mimeType || "").toLowerCase();
  if (mime === "application/pdf") return "PDF";
  if (mime === "image/jpeg" || mime === "image/jpg") return "JPG";
  if (mime === "image/png") return "PNG";
  if (mime === "image/webp") return "WebP";
  const ext = String(filename || "").split(".").pop();
  if (ext && ext.length <= 5 && ext !== String(filename || "")) {
    return ext.toUpperCase();
  }
  return "FILE";
}

export function extractLocalDateTime(raw) {
  const s = String(raw || "").trim();
  if (!s) return { dueDate: todayIso(), dueTime: "" };
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { dueDate: s, dueTime: "" };
  const parsed = new Date(s);
  if (Number.isNaN(parsed.getTime())) {
    const timeMatch = s.match(/T(\d{2}:\d{2})/);
    return {
      dueDate: /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : todayIso(),
      dueTime: timeMatch ? timeMatch[1] : "",
    };
  }
  const pad = (n) => String(n).padStart(2, "0");
  return {
    dueDate: `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}`,
    dueTime: `${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`,
  };
}

export function formatReminderTime(timeStr) {
  const m = String(timeStr || "").match(/^(\d{1,2}):(\d{2})/);
  if (!m) return "";
  const h24 = Number(m[1]);
  const mins = m[2];
  if (!Number.isFinite(h24) || h24 < 0 || h24 > 23) return "";
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 || 12;
  return `${h12}:${mins} ${period}`;
}
