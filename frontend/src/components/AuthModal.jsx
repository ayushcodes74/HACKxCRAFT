import React, { useEffect, useRef, useState } from "react";
import {
  formatFirebaseAuthError,
  isFirebaseConfigured,
  resendVerificationEmail,
  sendPasswordReset,
  signInWithEmail,
  signInWithFirebaseGoogle,
  signUpWithEmail,
} from "../lib/firebase";
import {
  decodeJwtPayloadForDisplay,
  googleClientId,
  isDirectGoogleOAuthConfigured,
  loadGoogleIdentityScript,
  saveDirectGoogleToken,
} from "../lib/googleOAuth";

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

function getInitials(name, email) {
  const source = (name || email || "U").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export default function AuthModal({
  auth,
  gateReason = "",
  onClose,
  onFirebaseAuthSuccess,
  onDirectGoogleSuccess,
  onSignOut,
  onToggleConsent,
  onAuthComplete,
}) {
  const [tab, setTab] = useState("signin");
  const [forgotMode, setForgotMode] = useState(false);

  // Sign In / Create Account fields
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [consentChoice, setConsentChoice] = useState(
    typeof auth?.privacyConsent === "boolean" ? auth.privacyConsent : true
  );
  const [gsiReady, setGsiReady] = useState(false);
  const gsiContainerRef = useRef(null);
  const gsiCallbacksRef = useRef({ onDirectGoogleSuccess, onClose, onAuthComplete, consentChoice });
  gsiCallbacksRef.current = { onDirectGoogleSuccess, onClose, onAuthComplete, consentChoice };

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const isRealSession =
    Boolean(auth?.signedIn) && (auth?.mode === "firebase" || auth?.mode === "google");

  // Render direct Google OAuth (GSI) button when VITE_GOOGLE_CLIENT_ID is configured
  // and user isn't currently signed in with a real account.
  useEffect(() => {
    if (!isDirectGoogleOAuthConfigured || isRealSession) {
      setGsiReady(false);
      return undefined;
    }
    let cancelled = false;
    loadGoogleIdentityScript()
      .then((google) => {
        if (cancelled || !google?.accounts?.id || !gsiContainerRef.current) return;
        gsiContainerRef.current.innerHTML = "";
        google.accounts.id.initialize({
          client_id: googleClientId,
          callback: (response) => {
            const credential = response?.credential;
            if (!credential) {
              setErrorMsg("Google Sign-In did not return an ID token.");
              return;
            }
            const payload = decodeJwtPayloadForDisplay(credential) || {};
            saveDirectGoogleToken(credential);
            const {
              onDirectGoogleSuccess: handleSuccess,
              onClose: closeModal,
              onAuthComplete: handleComplete,
              consentChoice: consent,
            } = gsiCallbacksRef.current;
            handleSuccess?.(
              {
                name: payload.name || payload.email?.split("@")[0] || "Google User",
                email: payload.email || "",
                avatarUrl: payload.picture || null,
                emailVerified: Boolean(payload.email_verified),
                provider: "google.com",
                sub: payload.sub || null,
              },
              consent
            );
            setStatusMsg("Signed in with Google OAuth.");
            setErrorMsg("");
            closeModal();
            handleComplete?.();
          },
        });
        google.accounts.id.renderButton(gsiContainerRef.current, {
          theme: "outline",
          size: "large",
          width: 340,
          text: "continue_with",
        });
        setGsiReady(true);
      })
      .catch((err) => {
        if (!cancelled) {
          setGsiReady(false);
          if (!isFirebaseConfigured) {
            setErrorMsg(err.message);
          }
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isRealSession]);

  const handleEmailSignIn = async (e) => {
    e.preventDefault();
    setErrorMsg("");
    setStatusMsg("");
    if (!email.trim() || !password) {
      setErrorMsg("Enter both email and password.");
      return;
    }
    setBusy(true);
    try {
      const { user, idToken } = await signInWithEmail(email, password);
      onFirebaseAuthSuccess?.(user, idToken);
      onClose();
      onAuthComplete?.();
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAccount = async (e) => {
    e.preventDefault();
    setErrorMsg("");
    setStatusMsg("");
    if (!fullName.trim()) {
      setErrorMsg("Please enter your full name.");
      return;
    }
    if (!email.trim()) {
      setErrorMsg("Please enter a valid email address.");
      return;
    }
    if (password.length < 6) {
      setErrorMsg("Password must be at least 6 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const { user, idToken } = await signUpWithEmail(fullName, email, password);
      onFirebaseAuthSuccess?.(user, idToken, consentChoice, { isNewAccount: true });
      setStatusMsg("Account created! A verification link has been sent to your email.");
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordReset = async (e) => {
    e.preventDefault();
    setErrorMsg("");
    setStatusMsg("");
    if (!email.trim()) {
      setErrorMsg("Enter your account email first.");
      return;
    }
    setBusy(true);
    try {
      await sendPasswordReset(email);
      setStatusMsg("Password reset email sent. Check your inbox (and spam folder).");
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleFirebaseGoogle = async () => {
    setErrorMsg("");
    setStatusMsg("");
    setBusy(true);
    try {
      const { user, idToken } = await signInWithFirebaseGoogle();
      onFirebaseAuthSuccess?.(user, idToken);
      onClose();
      onAuthComplete?.();
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleResendVerification = async () => {
    setErrorMsg("");
    setStatusMsg("");
    setBusy(true);
    try {
      await resendVerificationEmail();
      setStatusMsg("Verification email sent again. Refresh after clicking the link.");
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Account Sign-In & Registration"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card">
        <div className="card-header">
          <div>
            <h2>{isRealSession ? "Your Account" : "Sign In to Arogya"}</h2>
            <p className="muted">
              {isRealSession
                ? "Active JWT session verified by the FastAPI backend on protected endpoints."
                : "Sign in with Google or create an account with Email & Password (Firebase JWT)."}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
            aria-label="Close sign-in dialog"
          >
            ✕
          </button>
        </div>

        {gateReason && !isRealSession && (
          <div className="auth-gate-banner" role="note">
            <strong>Sign in required for this action</strong>
            <div>{gateReason}. Browsing hospitals, maps, costs, medicines, and emergency services stays open without signing in.</div>
          </div>
        )}

        {errorMsg && <div className="alert alert-err" style={{ marginBottom: 12 }}>{errorMsg}</div>}
        {statusMsg && <div className="alert alert-ok" style={{ marginBottom: 12 }}>{statusMsg}</div>}

        {isRealSession ? (
          <div className="auth-profile-card">
            <div className="auth-profile-head">
              {auth.avatarUrl ? (
                <img
                  src={auth.avatarUrl}
                  alt={auth.name || "Account avatar"}
                  className="auth-avatar"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="auth-avatar auth-avatar-fallback">
                  {getInitials(auth.name, auth.email)}
                </div>
              )}
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="auth-profile-name">{auth.name}</div>
                <div className="muted" style={{ wordBreak: "break-word" }}>
                  {auth.email}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                  <span className="badge badge-info">
                    {auth.mode === "google"
                      ? "Google OAuth ID Token"
                      : auth.provider === "google.com"
                      ? "Firebase Google JWT"
                      : "Firebase Email/Password JWT"}
                  </span>
                  <span className={`badge ${auth.emailVerified ? "badge-ok" : "badge-warn"}`}>
                    {auth.emailVerified ? "Email Verified" : "Email Unverified"}
                  </span>
                </div>
              </div>
            </div>

            {auth.mode === "firebase" && !auth.emailVerified && (
              <div className="alert alert-warn" style={{ marginTop: 12 }}>
                Please verify your email address before using email-allowlisted Admin access.
                <div style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy}
                    onClick={handleResendVerification}
                  >
                    {busy ? "Sending..." : "Resend Verification Email"}
                  </button>
                </div>
              </div>
            )}

            <div className="actions">
              <button type="button" className="btn btn-primary" onClick={onClose}>
                Done
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await onSignOut();
                    onClose();
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Sign Out
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "signin"}
                className={`auth-tab ${tab === "signin" ? "active" : ""}`}
                onClick={() => {
                  setTab("signin");
                  setForgotMode(false);
                  setErrorMsg("");
                  setStatusMsg("");
                }}
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "signup"}
                className={`auth-tab ${tab === "signup" ? "active" : ""}`}
                onClick={() => {
                  setTab("signup");
                  setForgotMode(false);
                  setErrorMsg("");
                  setStatusMsg("");
                }}
              >
                Create Account
              </button>
            </div>

            {!isFirebaseConfigured && !isDirectGoogleOAuthConfigured && (
              <div className="alert alert-info" style={{ marginBottom: 12 }}>
                Add <code>VITE_FIREBASE_*</code> keys (and optional{" "}
                <code>VITE_GOOGLE_CLIENT_ID</code>) to <code>frontend/.env</code> and restart
                Vite to enable live Sign-In.
              </div>
            )}

            {isFirebaseConfigured && (
              <button
                type="button"
                className="btn btn-google"
                disabled={busy}
                onClick={handleFirebaseGoogle}
              >
                <GoogleIcon />
                <span>Continue with Google (Firebase)</span>
              </button>
            )}

            {isDirectGoogleOAuthConfigured && (
              <div
                className="gsi-button-wrap"
                style={{ marginTop: isFirebaseConfigured ? 8 : 0 }}
              >
                <div ref={gsiContainerRef} />
                {!gsiReady && !errorMsg && (
                  <div className="muted" style={{ fontSize: "0.78rem", textAlign: "center" }}>
                    Loading Google OAuth button...
                  </div>
                )}
              </div>
            )}

            {(isFirebaseConfigured || isDirectGoogleOAuthConfigured) && (
              <div className="auth-divider">
                <span>or continue with email &amp; password (JWT)</span>
              </div>
            )}

            {tab === "signin" && !forgotMode && (
              <form onSubmit={handleEmailSignIn}>
                <div className="form-grid-2">
                  <label className="field span-all" htmlFor="signin-email">
                    Email
                    <input
                      id="signin-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </label>
                  <label className="field span-all" htmlFor="signin-password">
                    Password
                    <input
                      id="signin-password"
                      name="password"
                      type="password"
                      autoComplete="current-password"
                      placeholder="Enter your password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                    />
                  </label>
                </div>
                <div className="auth-helper-row">
                  <button
                    type="button"
                    className="auth-link-btn"
                    onClick={() => {
                      setForgotMode(true);
                      setErrorMsg("");
                      setStatusMsg("");
                    }}
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="actions">
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={busy || !isFirebaseConfigured}
                    style={{ width: "100%" }}
                  >
                    {busy ? "Signing in..." : "Sign In with Email"}
                  </button>
                </div>
              </form>
            )}

            {tab === "signin" && forgotMode && (
              <form onSubmit={handlePasswordReset}>
                <div className="form-grid-2">
                  <label className="field span-all" htmlFor="reset-email">
                    Account Email
                    <input
                      id="reset-email"
                      name="reset_email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </label>
                </div>
                <div className="actions">
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={busy || !isFirebaseConfigured}
                  >
                    {busy ? "Sending..." : "Send Reset Link"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setForgotMode(false);
                      setErrorMsg("");
                      setStatusMsg("");
                    }}
                  >
                    Back to Sign In
                  </button>
                </div>
              </form>
            )}

            {tab === "signup" && (
              <form onSubmit={handleCreateAccount}>
                <div className="form-grid-2">
                  <label className="field span-all" htmlFor="signup-name">
                    Full Name
                    <input
                      id="signup-name"
                      name="full_name"
                      type="text"
                      autoComplete="name"
                      placeholder="Meera Verma"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      required
                    />
                  </label>
                  <label className="field span-all" htmlFor="signup-email">
                    Email
                    <input
                      id="signup-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </label>
                  <label className="field" htmlFor="signup-password">
                    Password
                    <input
                      id="signup-password"
                      name="password"
                      type="password"
                      autoComplete="new-password"
                      placeholder="Min 6 characters"
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                    />
                  </label>
                  <label className="field" htmlFor="signup-confirm">
                    Confirm Password
                    <input
                      id="signup-confirm"
                      name="confirm_password"
                      type="password"
                      autoComplete="new-password"
                      placeholder="Re-enter password"
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      required
                    />
                  </label>
                  <label className="check-row span-all" htmlFor="signup-consent">
                    <input
                      id="signup-consent"
                      name="privacy_consent"
                      type="checkbox"
                      checked={consentChoice}
                      onChange={(e) => setConsentChoice(e.target.checked)}
                    />
                    <span>I consent to storing my family health profile data</span>
                  </label>
                </div>
                <div className="actions">
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={busy || !isFirebaseConfigured}
                    style={{ width: "100%" }}
                  >
                    {busy ? "Creating account..." : "Create Account & Sign In"}
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}
