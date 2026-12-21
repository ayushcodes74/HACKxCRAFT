/**
 * Firebase Auth client helper (Email/Password JWT + optional Google popup sign-in).
 * Configured strictly via Vite environment variables (VITE_FIREBASE_*).
 * When env vars are unset, helpers degrade gracefully without crashing the app.
 */

import { getApps, initializeApp } from "firebase/app";
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from "firebase/auth";

const firebaseConfig = {
  apiKey: (import.meta.env.VITE_FIREBASE_API_KEY || "").trim(),
  authDomain: (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "").trim(),
  projectId: (import.meta.env.VITE_FIREBASE_PROJECT_ID || "").trim(),
  storageBucket: (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "").trim(),
  messagingSenderId: (import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "").trim(),
  appId: (import.meta.env.VITE_FIREBASE_APP_ID || "").trim(),
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.projectId &&
    firebaseConfig.appId
);

let cachedAuth = null;

function getFirebaseAuth() {
  if (!isFirebaseConfigured) return null;
  if (cachedAuth) return cachedAuth;
  const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
  cachedAuth = getAuth(app);
  return cachedAuth;
}

function requireFirebaseAuth() {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error(
      "Firebase Auth is not configured yet. Add VITE_FIREBASE_* keys to frontend/.env and restart Vite."
    );
  }
  return auth;
}

function mapFirebaseUser(user) {
  if (!user) return null;
  const providerIds = (user.providerData || []).map((p) => p.providerId);
  const primaryProvider = providerIds.includes("google.com") ? "google.com" : "password";
  return {
    uid: user.uid,
    name: user.displayName || (user.email ? user.email.split("@")[0] : "Arogya User"),
    email: user.email || "",
    avatarUrl: user.photoURL || null,
    emailVerified: Boolean(user.emailVerified),
    provider: primaryProvider,
  };
}

export async function signUpWithEmail(name, email, password) {
  const auth = requireFirebaseAuth();
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  const cleanName = (name || "").trim();
  if (cleanName) {
    await updateProfile(cred.user, { displayName: cleanName });
  }
  // Best-effort email verification (required by backend before matching ADMIN_EMAILS).
  try {
    await sendEmailVerification(cred.user);
  } catch {
    // Non-fatal; user can resend verification email from the profile modal.
  }
  const idToken = await cred.user.getIdToken(true);
  return { user: mapFirebaseUser(cred.user), idToken };
}

export async function signInWithEmail(email, password) {
  const auth = requireFirebaseAuth();
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  const idToken = await cred.user.getIdToken();
  return { user: mapFirebaseUser(cred.user), idToken };
}

export async function signInWithFirebaseGoogle() {
  const auth = requireFirebaseAuth();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const cred = await signInWithPopup(auth, provider);
  const idToken = await cred.user.getIdToken();
  return { user: mapFirebaseUser(cred.user), idToken };
}

export async function sendPasswordReset(email) {
  const auth = requireFirebaseAuth();
  await sendPasswordResetEmail(auth, email.trim());
}

export async function resendVerificationEmail() {
  const auth = requireFirebaseAuth();
  if (!auth.currentUser) {
    throw new Error("No signed-in Firebase user found.");
  }
  await sendEmailVerification(auth.currentUser);
}

export async function firebaseSignOut() {
  const auth = getFirebaseAuth();
  if (auth) {
    await signOut(auth);
  }
}

async function waitForFirebaseAuthReady() {
  const auth = getFirebaseAuth();
  if (!auth) return null;
  if (typeof auth.authStateReady === "function") {
    try {
      await auth.authStateReady();
      return auth.currentUser || null;
    } catch {
      return auth.currentUser || null;
    }
  }
  return new Promise((resolve) => {
    const unsub = onAuthStateChanged(
      auth,
      (u) => {
        unsub();
        resolve(u || null);
      },
      () => {
        unsub();
        resolve(null);
      }
    );
  });
}

export async function getFirebaseIdToken(forceRefresh = false) {
  const auth = getFirebaseAuth();
  if (!auth) return null;
  if (!auth.currentUser) {
    await waitForFirebaseAuthReady();
  }
  if (!auth.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export function subscribeFirebaseAuth(callback) {
  const auth = getFirebaseAuth();
  if (!auth) return () => {};
  return onAuthStateChanged(auth, (fbUser) => {
    callback(mapFirebaseUser(fbUser));
  });
}

export function formatFirebaseAuthError(err) {
  const code = err?.code || "";
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Invalid email or password. Please check your credentials and try again.";
    case "auth/email-already-in-use":
      return "An account with this email already exists. Try signing in instead.";
    case "auth/weak-password":
      return "Password is too weak. Use at least 6 characters.";
    case "auth/invalid-email":
      return "Please enter a valid email address.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a moment and try again.";
    case "auth/popup-closed-by-user":
      return "Sign-in popup was closed before completing.";
    case "auth/popup-blocked":
      return "Browser blocked the sign-in popup. Please allow popups for this site.";
    case "auth/operation-not-allowed":
      return "This sign-in method is not enabled in your Firebase Console (Authentication → Sign-in method).";
    case "auth/unauthorized-domain":
      return "This domain is not authorized in Firebase Console (Authentication → Settings → Authorized domains).";
    case "auth/network-request-failed":
      return "Network error while contacting Firebase Auth. Check your connection.";
    default:
      return err?.message || "Authentication failed. Please try again.";
  }
}
