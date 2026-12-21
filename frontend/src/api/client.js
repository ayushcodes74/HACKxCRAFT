/**
 * Unified API client & display helpers for Arogya FastAPI backend.
 * Unwraps the standard { data, meta, error } envelope and surfaces clear errors.
 */

let authTokenProvider = null;

export function getApiBaseUrl() {
  const configured = (import.meta.env.VITE_API_BASE_URL || "").trim();
  return configured ? configured.replace(/\/+$/, "") : "";
}

export function resolveApiUrl(path) {
  if (!path) return path;
  if (/^https?:\/\//i.test(path)) return path;
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) return path;
  return `${baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
}

export function setAuthTokenProvider(providerFn) {
  authTokenProvider = typeof providerFn === "function" ? providerFn : null;
}

export async function getAuthToken(forceRefresh = false) {
  if (!authTokenProvider) return null;
  try {
    const token = await authTokenProvider(forceRefresh);
    return typeof token === "string" && token.trim() ? token.trim() : null;
  } catch {
    return null;
  }
}

const PROTECTED_PREFIXES = ["/api/family", "/api/plans", "/api/reminders", "/api/admin", "/api/shares"];

function shouldAttachAuthToken(path, requireAuth) {
  if (requireAuth) return true;
  if (typeof path !== "string") return false;
  if (path.startsWith("/api/shares/public/")) return false;
  if (path === "/api/admin/login") return false;
  return PROTECTED_PREFIXES.some((prefix) => path.startsWith(prefix));
}

function extractErrorMessage(payload, rawText, res) {
  if (payload && typeof payload === "object") {
    if (typeof payload.error?.message === "string" && payload.error.message.trim()) {
      return payload.error.message.trim();
    }
    if (typeof payload.detail === "string" && payload.detail.trim()) {
      return payload.detail.trim();
    }
    if (Array.isArray(payload.detail) && payload.detail.length > 0) {
      return payload.detail
        .map((d) => (typeof d?.msg === "string" ? d.msg : JSON.stringify(d)))
        .join("; ");
    }
    if (typeof payload.message === "string" && payload.message.trim()) {
      return payload.message.trim();
    }
  }
  const snippet = (rawText || "").replace(/\s+/g, " ").trim();
  if (snippet) {
    return snippet.length > 180 ? `${snippet.slice(0, 180)}…` : snippet;
  }
  return `Request failed with status ${res.status}`;
}

export async function apiFetch(path, options = {}) {
  const { requireAuth = false, ...fetchOptions } = options;
  const callerSuppliedAuth = new Headers(fetchOptions.headers || {}).has("Authorization");
  const needsAuth = shouldAttachAuthToken(path, requireAuth);

  const runFetch = async (forceRefresh) => {
    const headers = new Headers(fetchOptions.headers || {});
    if (!callerSuppliedAuth && needsAuth) {
      const token = await getAuthToken(forceRefresh);
      if (token) {
        headers.set("Authorization", `Bearer ${token}`);
      }
    }
    return fetch(resolveApiUrl(path), { ...fetchOptions, headers });
  };

  let res = await runFetch(false);
  if (res.status === 401 && needsAuth && !callerSuppliedAuth) {
    const refreshedToken = await getAuthToken(true);
    if (refreshedToken) {
      res = await runFetch(true);
    }
  }
  if (res.status === 204) return null;

  const rawText = await res.text();
  let payload = null;
  let isJson = false;
  if (rawText.trim()) {
    try {
      payload = JSON.parse(rawText);
      isJson = true;
    } catch {
      payload = null;
    }
  }

  if (!res.ok) {
    const err = new Error(extractErrorMessage(payload, rawText, res));
    err.status = res.status;
    err.code = payload?.error?.code;
    err.details = payload?.error?.details;
    throw err;
  }

  if (!isJson) {
    const err = new Error(`Expected JSON response from ${path} (HTTP ${res.status}).`);
    err.status = res.status;
    throw err;
  }

  if (payload && payload.error) {
    const err = new Error(payload.error.message || "API returned an error.");
    err.status = res.status;
    err.details = payload.error.details;
    throw err;
  }

  return payload;
}

export function formatInr(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return "—";
  }
  return `₹${Number(value).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

export function formatPercent(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return "";
  }
  return `${Math.round(Number(value))}%`;
}

const SPECIAL_LABELS = {
  opd: "OPD",
  ipd: "IPD",
  ct_scan: "CT Scan",
  mri: "MRI",
  xray: "X-Ray",
  govt: "Govt",
  govt_108: "Govt 108",
  als: "ALS",
  bls: "BLS",
  out_of_stock: "Out of stock",
  full_service: "Full Service",
  compatible_benchmark: "Benchmark",
  exact_hospital: "Hospital rate",
  blood_panel: "Blood Panel",
  semi_private: "Semi-Private",
  general_ward: "General Ward",
  day_care: "Day Care",
  likely_covered: "Likely Covered",
  likely_not_covered: "Likely Not Covered",
  cannot_determine: "Cannot Determine",
  followup: "Follow-up",
};

export function humanizeLabel(raw) {
  if (raw === null || raw === undefined) return "—";
  const str = String(raw).trim();
  if (!str) return "—";
  const low = str.toLowerCase();
  if (SPECIAL_LABELS[low]) return SPECIAL_LABELS[low];
  return str
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function sanitizeTelHref(phone) {
  if (!phone) return null;
  const cleaned = String(phone).replace(/[^+0-9]/g, "");
  return cleaned ? `tel:${cleaned}` : null;
}

export function buildMapsUrl(lat, lng) {
  if (lat === null || lat === undefined || lng === null || lng === undefined) return null;
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return null;
  return `https://www.google.com/maps/search/?api=1&query=${nLat},${nLng}`;
}

export function humanizeReasonText(text) {
  if (!text) return "";
  return String(text)
    .replaceAll("general_ward", "general ward")
    .replaceAll("semi_private", "semi-private")
    .replaceAll("cashless_schemes", "cashless schemes")
    .replaceAll("facility data_status='unverified'", "stored unverified facility data")
    .replaceAll("data_status='unverified'", "unverified status")
    .replaceAll("covers_opd=false", "OPD not covered")
    .replaceAll("covers_hospitalization=false", "hospitalization not covered")
    .replace(/₹(\d+)(?:\.0+)?\b/g, (_, num) => `₹${Number(num).toLocaleString("en-IN")}`);
}
