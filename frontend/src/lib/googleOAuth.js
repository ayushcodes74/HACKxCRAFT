/**
 * Optional direct Google OAuth 2.0 (Google Identity Services) helper.
 * Used when VITE_GOOGLE_CLIENT_ID is configured so users can obtain a direct
 * Google ID token verified by the FastAPI backend via GOOGLE_CLIENT_ID.
 *
 * NOTE: Decoding JWT payload on the client is strictly for display metadata
 * (name/email/avatar). All authorization decisions happen server-side after
 * cryptographic signature verification in FastAPI.
 */

const GOOGLE_TOKEN_STORAGE_KEY = "arogya_google_id_token";
const GSI_SCRIPT_SRC = "https://accounts.google.com/gsi/client";

export const googleClientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID || "").trim();
export const isDirectGoogleOAuthConfigured = Boolean(googleClientId);

let gsiLoadPromise = null;

export function loadGoogleIdentityScript() {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Google Sign-In requires a browser environment."));
  }
  if (window.google?.accounts?.id) {
    return Promise.resolve(window.google);
  }
  if (gsiLoadPromise) return gsiLoadPromise;

  gsiLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${GSI_SCRIPT_SRC}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve(window.google));
      existing.addEventListener("error", () => {
        gsiLoadPromise = null;
        reject(new Error("Failed to load Google Identity Services script."));
      });
      return;
    }

    const script = document.createElement("script");
    script.src = GSI_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(window.google);
    script.onerror = () => {
      gsiLoadPromise = null;
      reject(new Error("Failed to load Google Identity Services script."));
    };
    document.head.appendChild(script);
  });

  return gsiLoadPromise;
}

export function decodeJwtPayloadForDisplay(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const json = atob(padded);
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function isJwtExpiredForDisplay(token) {
  const payload = decodeJwtPayloadForDisplay(token);
  if (!payload || typeof payload.exp !== "number") return false;
  return Date.now() >= payload.exp * 1000 - 10_000;
}

export function saveDirectGoogleToken(token) {
  try {
    if (token) {
      sessionStorage.setItem(GOOGLE_TOKEN_STORAGE_KEY, token);
    } else {
      sessionStorage.removeItem(GOOGLE_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getDirectGoogleToken() {
  try {
    const token = sessionStorage.getItem(GOOGLE_TOKEN_STORAGE_KEY);
    if (!token) return null;
    if (isJwtExpiredForDisplay(token)) {
      sessionStorage.removeItem(GOOGLE_TOKEN_STORAGE_KEY);
      return null;
    }
    return token;
  } catch {
    return null;
  }
}

export function clearDirectGoogleToken() {
  try {
    sessionStorage.removeItem(GOOGLE_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
