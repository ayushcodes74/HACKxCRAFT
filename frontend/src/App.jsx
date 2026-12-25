import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch, getAuthToken, setAuthTokenProvider } from "./api/client";
import {
  firebaseSignOut,
  getFirebaseIdToken,
  isFirebaseConfigured,
  subscribeFirebaseAuth,
} from "./lib/firebase";
import {
  clearDirectGoogleToken,
  decodeJwtPayloadForDisplay,
  getDirectGoogleToken,
} from "./lib/googleOAuth";
import Layout from "./components/Layout";
import HospitalsDiscoveryPage from "./components/HospitalsDiscoveryPage";
import DiagnosticLabsPage from "./components/DiagnosticLabsPage";
import FamilyPlansPage from "./components/FamilyPlansPage";
import CostCoveragePage from "./components/CostCoveragePage";
import MedicinesOcrPage from "./components/MedicinesOcrPage";
import SafetyGuardPage from "./components/SafetyGuardPage";
import EmergencyPage from "./components/EmergencyPage";
import AdminPage from "./components/AdminPage";
import DoctorSharePage from "./components/DoctorSharePage";
import FloatingChatbot from "./components/FloatingChatbot";
import ResultsPopout from "./components/ResultsPopout";
import AuthModal from "./components/AuthModal";
import {
  clearAccountExtras,
  extractLocalDateTime,
  isDemoMember,
  loadAccountExtras,
  loadHealthState,
  makeId,
  mapVaultRecordToReport,
  normalizeVaultRecordType,
  saveAccountExtras,
  saveHealthState,
  todayDateString,
} from "./state/healthStore";

import HeroAndNavigation from "./sections/hero-and-navigation/App.jsx";
import "./sections/hero-and-navigation/style.css";
import YouVeoutgrownGoodEnough from "./sections/you-veoutgrown-good-enough/App.jsx";
import "./sections/you-veoutgrown-good-enough/style.css";
import MasterYourMoney from "./sections/master-your-money/App.jsx";
import "./sections/master-your-money/style.css";
import PayablesThatStayOnTrack from "./sections/payables-that-stay-on-track/App.jsx";
import "./sections/payables-that-stay-on-track/style.css";
import PressRecognition from "./sections/press-recognition/App.jsx";
import "./sections/press-recognition/style.css";
import WhyOwnersChooseRelay from "./sections/why-owners-choose-relay/App.jsx";
import "./sections/why-owners-choose-relay/style.css";
import FooterAndDisclosures from "./sections/footer-and-disclosures/App.jsx";
import "./sections/footer-and-disclosures/style.css";

const parseHash = (hash) => {
  if (typeof hash === "string" && hash.startsWith("#share/")) {
    return { view: "share", tab: null, shareToken: decodeURIComponent(hash.slice(7).split("?")[0] || "") };
  }
  if (hash === "#admin" || (typeof window !== "undefined" && window.location.pathname === "/admin")) {
    return { view: "admin", tab: null, shareToken: "" };
  }
  if (hash === "#app/emergency") return { view: "app", tab: "emergency", shareToken: "" };
  if (hash === "#app/hospitals") return { view: "app", tab: "hospitals", shareToken: "" };
  if (hash === "#app/labs") return { view: "app", tab: "labs", shareToken: "" };
  if (hash === "#app/plans") return { view: "app", tab: "plans", shareToken: "" };
  if (hash === "#app/costs") return { view: "app", tab: "costs", shareToken: "" };
  if (hash === "#app/ocr") return { view: "app", tab: "ocr", shareToken: "" };
  if (hash === "#app/guard") return { view: "app", tab: "guard", shareToken: "" };
  if (hash.startsWith("#app")) return { view: "app", tab: null, shareToken: "" };
  return { view: "landing", tab: null, shareToken: "" };
};

const provideActiveAuthToken = async (forceRefresh = false) => {
  if (isFirebaseConfigured) {
    const fbToken = await getFirebaseIdToken(Boolean(forceRefresh));
    if (fbToken) return fbToken;
  }
  return getDirectGoogleToken();
};

// Register immediately at module load so child mount effects (e.g., #admin) always have a token provider.
setAuthTokenProvider(provideActiveAuthToken);

export default function App() {
  const initialRoute = parseHash(window.location.hash);
  const [view, setView] = useState(initialRoute.view);
  const [shareToken, setShareToken] = useState(initialRoute.shareToken || "");
  const [activeTab, setActiveTab] = useState(initialRoute.tab || "hospitals");
  const [highlightedHospitalId, setHighlightedHospitalId] = useState(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authGateReason, setAuthGateReason] = useState("");
  const [toast, setToast] = useState("");
  const [popoutState, setPopoutState] = useState({
    open: false,
    query: "",
    lang: "hinglish",
    loading: false,
    result: null,
    error: "",
  });
  // Active-chat-only in-memory context (never persisted to storage/DB; clears on New Chat or reload)
  const [chatHistory, setChatHistory] = useState([]);
  const chatHistoryRef = useRef([]);
  chatHistoryRef.current = chatHistory;

  const [store, setStore] = useState(() => loadHealthState());
  const storeRef = useRef(store);
  storeRef.current = store;
  const [authHydrated, setAuthHydrated] = useState(false);
  const [remoteMembers, setRemoteMembers] = useState([]);
  const [selectedRemoteMemberId, setSelectedRemoteMemberId] = useState("");
  const [syncStatus, setSyncStatus] = useState("idle"); // "idle" | "loading" | "synced" | "error"
  const [syncError, setSyncError] = useState("");
  const pendingActionRef = useRef(null);
  const pendingConsentSyncRef = useRef(null);
  const toastTimerRef = useRef(null);

  const remoteMembersRef = useRef(remoteMembers);
  remoteMembersRef.current = remoteMembers;
  const selectedRemoteMemberIdRef = useRef(selectedRemoteMemberId);
  selectedRemoteMemberIdRef.current = selectedRemoteMemberId;

  const [hospitalsMap, setHospitalsMap] = useState({});
  const hospitalsMapRef = useRef(hospitalsMap);
  hospitalsMapRef.current = hospitalsMap;
  const [allMapData, setAllMapData] = useState({
    hospitals: [],
    labs: [],
    stores: [],
    bloodBanks: [],
    ambulances: [],
  });

  const [coords, setCoords] = useState({
    enabled: true,
    lat: "23.2338",
    lng: "77.4195",
  });
  const [healthStatus, setHealthStatus] = useState({
    ok: false,
    label: "Checking API...",
  });
  const [aiHealthStatus, setAiHealthStatus] = useState({
    ok: false,
    label: "Checking AI...",
  });

  useEffect(() => {
    saveHealthState(store);
  }, [store]);

  useEffect(() => {
    if (
      store.auth?.signedIn &&
      (store.auth?.mode === "firebase" || store.auth?.mode === "google") &&
      store.auth?.uid
    ) {
      saveAccountExtras(store.auth.uid, remoteMembers);
    }
  }, [remoteMembers, store.auth?.signedIn, store.auth?.mode, store.auth?.uid]);

  // Provide the active Firebase JWT or direct Google OAuth ID token to apiFetch
  // for protected backend endpoints (/api/family, /api/plans, /api/reminders, /api/admin, /api/shares).
  useEffect(() => {
    setAuthTokenProvider(provideActiveAuthToken);
  }, []);

  // Keep auth state synchronized with Firebase Auth session (email/password JWT or Firebase Google).
  useEffect(() => {
    if (!isFirebaseConfigured) {
      // Restore non-expired direct Google OAuth session on page reload if present; clear stale session otherwise.
      const existingGoogleToken = getDirectGoogleToken();
      if (existingGoogleToken) {
        const payload = decodeJwtPayloadForDisplay(existingGoogleToken);
        if (payload?.email || payload?.sub) {
          setStore((prev) => ({
            ...prev,
            auth: {
              ...prev.auth,
              signedIn: true,
              mode: "google",
              provider: "google.com",
              name: payload.name || payload.email?.split("@")[0] || "Google User",
              email: payload.email || "",
              avatarUrl: payload.picture || null,
              emailVerified: Boolean(payload.email_verified),
              uid: payload.sub || null,
            },
          }));
          setAuthHydrated(true);
          return undefined;
        }
      }
      setStore((prev) =>
        prev.auth?.signedIn || prev.auth?.mode === "firebase" || prev.auth?.mode === "google"
          ? {
              ...prev,
              auth: {
                ...prev.auth,
                signedIn: false,
                mode: null,
                name: "",
                email: "",
                provider: null,
                avatarUrl: null,
                emailVerified: false,
                uid: null,
              },
            }
          : prev
      );
      setAuthHydrated(true);
      return undefined;
    }

    return subscribeFirebaseAuth((fbUser) => {
      if (fbUser) {
        clearDirectGoogleToken();
        setStore((prev) => ({
          ...prev,
          auth: {
            ...prev.auth,
            signedIn: true,
            mode: "firebase",
            provider: fbUser.provider,
            name: fbUser.name,
            email: fbUser.email,
            avatarUrl: fbUser.avatarUrl,
            emailVerified: fbUser.emailVerified,
            uid: fbUser.uid,
          },
        }));
        setAuthHydrated(true);
      } else {
        const googleToken = getDirectGoogleToken();
        if (googleToken) {
          const payload = decodeJwtPayloadForDisplay(googleToken);
          if (payload?.email || payload?.sub) {
            setStore((prev) => ({
              ...prev,
              auth: {
                ...prev.auth,
                signedIn: true,
                mode: "google",
                provider: "google.com",
                name: payload.name || payload.email?.split("@")[0] || "Google User",
                email: payload.email || "",
                avatarUrl: payload.picture || null,
                emailVerified: Boolean(payload.email_verified),
                uid: payload.sub || null,
              },
            }));
            setAuthHydrated(true);
            return;
          }
        }
        setStore((prev) =>
          prev.auth?.signedIn || prev.auth?.mode === "firebase" || prev.auth?.mode === "google"
            ? {
                ...prev,
                auth: {
                  ...prev.auth,
                  signedIn: false,
                  mode: null,
                  name: "",
                  email: "",
                  provider: null,
                  avatarUrl: null,
                  emailVerified: false,
                  uid: null,
                },
              }
            : prev
        );
        setAuthHydrated(true);
      }
    });
  }, []);

  const handleFirebaseAuthSuccess = useCallback((fbUser, _idToken, consentOverride) => {
    clearDirectGoogleToken();
    setAuthHydrated(true);
    const consentVal =
      typeof consentOverride === "boolean" ? consentOverride : true;
    setStore((prev) => ({
      ...prev,
      members: prev.members.filter((m) => !isDemoMember(m)),
      selectedMemberId: "",
      auth: {
        ...prev.auth,
        signedIn: true,
        mode: "firebase",
        provider: fbUser.provider,
        name: fbUser.name,
        email: fbUser.email,
        avatarUrl: fbUser.avatarUrl,
        emailVerified: fbUser.emailVerified,
        uid: fbUser.uid,
        privacyConsent: consentVal,
      },
    }));
    pendingConsentSyncRef.current = apiFetch("/api/family/me/preferences", {
      method: "PATCH",
      requireAuth: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ privacy_consent_accepted: consentVal }),
    })
      .catch(() => {})
      .finally(() => {
        pendingConsentSyncRef.current = null;
      });
  }, []);

  const handleDirectGoogleSuccess = useCallback((gUser, consentOverride) => {
    setAuthHydrated(true);
    const consentVal =
      typeof consentOverride === "boolean" ? consentOverride : true;
    setStore((prev) => ({
      ...prev,
      members: prev.members.filter((m) => !isDemoMember(m)),
      selectedMemberId: "",
      auth: {
        ...prev.auth,
        signedIn: true,
        mode: "google",
        provider: "google.com",
        name: gUser.name,
        email: gUser.email,
        avatarUrl: gUser.avatarUrl,
        emailVerified: gUser.emailVerified,
        uid: gUser.sub,
        privacyConsent: consentVal,
      },
    }));
    pendingConsentSyncRef.current = apiFetch("/api/family/me/preferences", {
      method: "PATCH",
      requireAuth: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ privacy_consent_accepted: consentVal }),
    })
      .catch(() => {})
      .finally(() => {
        pendingConsentSyncRef.current = null;
      });
  }, []);

  const handleSignOut = useCallback(async () => {
    clearDirectGoogleToken();
    chatHistoryRef.current = [];
    setChatHistory([]);
    try {
      sessionStorage.removeItem("arogya_admin_token");
    } catch {
      // Ignore storage errors
    }
    try {
      await firebaseSignOut();
    } catch {
      // Ignore sign-out errors if Firebase isn't configured
    }
    setStore((prev) => ({
      ...prev,
      auth: {
        ...prev.auth,
        signedIn: false,
        mode: null,
        name: "",
        email: "",
        provider: null,
        avatarUrl: null,
        emailVerified: false,
        uid: null,
        privacyConsent: false,
      },
    }));
  }, []);

  useEffect(() => {
    const onHash = () => {
      const route = parseHash(window.location.hash);
      setView(route.view);
      setShareToken(route.shareToken || "");
      if (route.tab) {
        setActiveTab(route.tab);
      }
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    apiFetch("/health")
      .then((res) => {
        const backend = res.data?.repository_backend || "ok";
        setHealthStatus({ ok: true, label: `API Online (${backend})` });
      })
      .catch(() => {
        setHealthStatus({ ok: false, label: "API Offline" });
      });

    apiFetch("/api/ai/health")
      .then((res) => {
        const loaded = res.data?.cost_model_loaded;
        const r2 = res.data?.cost_model_metrics?.selected_metrics?.total_r2;
        setAiHealthStatus({
          ok: Boolean(loaded),
          label: loaded ? `AI Ready (R² ${r2 ?? "ok"})` : "AI Degraded",
        });
      })
      .catch(() => {
        setAiHealthStatus({ ok: false, label: "AI Offline" });
      });
  }, []);

  useEffect(() => {
    const p = new URLSearchParams({ limit: "50" });
    if (coords.enabled && coords.lat !== "" && coords.lng !== "") {
      p.set("lat", coords.lat);
      p.set("lng", coords.lng);
    }
    const qs = p.toString();
    Promise.all([
      apiFetch(`/api/hospitals?${qs}`).catch(() => ({ data: [] })),
      apiFetch(`/api/labs/nearby?${qs}`).catch(() => ({ data: [] })),
      apiFetch(`/api/medicines/jan-aushadhi/stores?${qs}`).catch(() => ({ data: [] })),
      apiFetch(`/api/emergency/blood-banks?${qs}`).catch(() => ({ data: [] })),
      apiFetch(`/api/emergency/ambulances?${qs}`).catch(() => ({ data: [] })),
    ]).then(([hRes, lRes, sRes, bbRes, aRes]) => {
      const hospitals = hRes?.data || [];
      const map = {};
      for (const h of hospitals) map[h.hospital_id] = h;
      setHospitalsMap(map);
      setAllMapData({
        hospitals,
        labs: lRes?.data || [],
        stores: sRes?.data || [],
        bloodBanks: bbRes?.data || [],
        ambulances: aRes?.data || [],
      });
    });
  }, [coords.enabled, coords.lat, coords.lng]);

  const showToast = useCallback((msg) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(""), 3200);
  }, []);

  const isRealAuth = Boolean(
    authHydrated &&
      store.auth?.signedIn &&
      (store.auth?.mode === "firebase" || store.auth?.mode === "google")
  );

  const mapBackendStateToMembers = useCallback(
    (bmList, bpList, brList, extrasMap, hospMap, vaultRecordsList = []) => {
    const plansByMem = {};
    for (const p of bpList || []) {
      if (p.status === "cancelled") continue;
      const mid = p.member_id;
      if (!plansByMem[mid]) plansByMem[mid] = [];
      const b = p.itemized_breakdown_json || {};
      const base = Number(b.baseCostInr ?? p.budget_expected_inr ?? 0);
      const diag = Number(b.diagnosticsCostInr ?? 0);
      const meds = Number(b.medicinesCostInr ?? 0);
      const followup = Number(b.followupCostInr ?? 0);
      plansByMem[mid].push({
        id: p.plan_instance_id,
        hospitalId: p.hospital_id || null,
        hospitalName: b.hospitalName || hospMap[p.hospital_id]?.name || (p.hospital_id ? p.hospital_id : "Care Plan"),
        treatmentName: p.treatment_name,
        specialty: b.specialty || "General Medicine",
        roomCategory: p.room_category || "opd",
        status: p.status || "planned",
        registeredDate: p.registered_date || todayDateString(),
        baseCostInr: base,
        diagnosticsCostInr: diag,
        medicinesCostInr: meds,
        followupCostInr: followup,
        savingsInr: Number(p.estimated_savings_inr || 0),
        source: p.source || "provider_supplied",
      });
    }
    const remsByMem = {};
    for (const r of brList || []) {
      const mid = r.member_id;
      if (!remsByMem[mid]) remsByMem[mid] = [];
      const { dueDate, dueTime } = extractLocalDateTime(r.due_datetime);
      remsByMem[mid].push({
        id: r.reminder_id,
        title: r.title,
        dueDate,
        dueTime,
        type: r.reminder_type || "followup",
        completed: Boolean(r.is_completed),
      });
    }
    const vaultByMem = {};
    for (const vr of vaultRecordsList || []) {
      const mid = vr.member_id;
      if (!vaultByMem[mid]) vaultByMem[mid] = [];
      vaultByMem[mid].push(mapVaultRecordToReport(vr));
    }
    return (bmList || []).map((bm) => {
      const extra = extrasMap[bm.member_id] || {};
      const vaultReps = vaultByMem[bm.member_id] || [];
      const vaultIds = new Set(vaultReps.map((r) => r.vaultRecordId));
      const legacyReps = (Array.isArray(extra.reports) ? extra.reports : []).filter(
        (r) => r && (!r.vaultRecordId || !vaultIds.has(r.vaultRecordId))
      );
      return {
        id: bm.member_id,
        isDemo: false,
        name: bm.name,
        relation: bm.relation,
        age: bm.age ?? "",
        bloodGroup: bm.blood_group || "",
        knownConditions: bm.known_conditions || "",
        policies: Array.isArray(extra.policies) ? extra.policies : [],
        medications: Array.isArray(extra.medications) ? extra.medications : [],
        reports: [...vaultReps, ...legacyReps],
        plans: plansByMem[bm.member_id] || [],
        reminders: remsByMem[bm.member_id] || [],
      };
    });
  }, []);

  const loadRemoteFamilyData = useCallback(
    async (uid) => {
      if (!uid) return;
      setSyncStatus("loading");
      setSyncError("");
      try {
        if (pendingConsentSyncRef.current) {
          await pendingConsentSyncRef.current;
        }
        const token = await getAuthToken();
        if (!token) {
          setSyncStatus("idle");
          setRemoteMembers([]);
          setSelectedRemoteMemberId("");
          setStore((prev) => ({
            ...prev,
            auth: {
              ...prev.auth,
              signedIn: false,
              mode: null,
              name: "",
              email: "",
              provider: null,
              avatarUrl: null,
              emailVerified: false,
              uid: null,
            },
          }));
          return;
        }
        const [meRes, memRes, planRes, remRes, recRes] = await Promise.all([
          apiFetch("/api/family/me", { requireAuth: true }),
          apiFetch("/api/family/members", { requireAuth: true }),
          apiFetch("/api/plans?limit=100", { requireAuth: true }),
          apiFetch("/api/reminders?limit=100", { requireAuth: true }),
          apiFetch("/api/records?limit=100", { requireAuth: true }).catch(() => ({ data: [] })),
        ]);
        const me = meRes?.data;
        if (me && typeof me.privacy_consent_accepted === "boolean") {
          setStore((prev) => ({
            ...prev,
            auth: { ...prev.auth, privacyConsent: me.privacy_consent_accepted },
          }));
        }
        const extrasMap = loadAccountExtras(uid);
        const mapped = mapBackendStateToMembers(
          memRes?.data || [],
          planRes?.data || [],
          remRes?.data || [],
          extrasMap,
          hospitalsMapRef.current,
          recRes?.data || []
        );
        setRemoteMembers(mapped);
        setSelectedRemoteMemberId((curr) =>
          mapped.some((m) => m.id === curr) ? curr : mapped[0]?.id || ""
        );
        setSyncStatus("synced");
      } catch (err) {
        if (err.status === 401) {
          clearDirectGoogleToken();
          setRemoteMembers([]);
          setSelectedRemoteMemberId("");
          setStore((prev) => ({
            ...prev,
            auth: {
              ...prev.auth,
              signedIn: false,
              mode: null,
              name: "",
              email: "",
              provider: null,
              avatarUrl: null,
              emailVerified: false,
              uid: null,
            },
          }));
          setSyncStatus("idle");
          setSyncError("");
          showToast("Session expired — please sign in again.");
          return;
        }
        setSyncStatus("error");
        setSyncError(`Backend sync unavailable: ${err.message}`);
      }
    },
    [mapBackendStateToMembers, showToast]
  );

  useEffect(() => {
    if (!Object.keys(hospitalsMap).length) return;
    setRemoteMembers((prev) =>
      prev.map((m) => ({
        ...m,
        plans: (m.plans || []).map((p) =>
          p.hospitalId && hospitalsMap[p.hospitalId]?.name && p.hospitalName === p.hospitalId
            ? { ...p, hospitalName: hospitalsMap[p.hospitalId].name }
            : p
        ),
      }))
    );
  }, [hospitalsMap]);

  useEffect(() => {
    if (!authHydrated) return;
    if (isRealAuth && store.auth?.uid) {
      loadRemoteFamilyData(store.auth.uid);
    } else {
      setRemoteMembers([]);
      setSelectedRemoteMemberId("");
      setSyncStatus("idle");
      setSyncError("");
    }
  }, [authHydrated, isRealAuth, store.auth?.uid, loadRemoteFamilyData]);

  const requireRealAuth = useCallback(
    (reason, actionFn) => {
      const currentAuth = storeRef.current.auth;
      const signedInReal = Boolean(
        currentAuth?.signedIn &&
          (currentAuth?.mode === "firebase" || currentAuth?.mode === "google")
      );
      if (signedInReal) {
        actionFn?.();
        return true;
      }
      pendingActionRef.current = actionFn || null;
      setAuthGateReason(reason || "Sign in to continue");
      setAuthModalOpen(true);
      return false;
    },
    []
  );

  const handleAuthComplete = useCallback(() => {
    setAuthGateReason("");
    const fn = pendingActionRef.current;
    pendingActionRef.current = null;
    if (fn) {
      setTimeout(() => fn(), 0);
    }
  }, []);

  const activeMembers = isRealAuth ? remoteMembers : store.members;
  const selectedMember = useMemo(() => {
    if (isRealAuth) {
      return remoteMembers.find((m) => m.id === selectedRemoteMemberId) || remoteMembers[0] || null;
    }
    return store.members.find((m) => m.id === store.selectedMemberId) || store.members[0] || null;
  }, [isRealAuth, remoteMembers, selectedRemoteMemberId, store]);

  const updateMember = (memberId, updater) => {
    const fn = (list) =>
      list.map((m) => {
        if (m.id !== memberId) return m;
        return typeof updater === "function" ? updater(m) : { ...m, ...updater };
      });
    if (isRealAuth) {
      setRemoteMembers(fn);
      return;
    }
    setStore((prev) => ({ ...prev, members: fn(prev.members) }));
  };

  const getCurrentActiveMember = () => {
    const currentAuth = storeRef.current.auth;
    const real = Boolean(
      currentAuth?.signedIn && (currentAuth?.mode === "firebase" || currentAuth?.mode === "google")
    );
    if (real) {
      const list = remoteMembersRef.current;
      return list.find((m) => m.id === selectedRemoteMemberIdRef.current) || list[0] || null;
    }
    const list = storeRef.current.members;
    return list.find((m) => m.id === storeRef.current.selectedMemberId) || list[0] || null;
  };

  const createPlanForMember = async (member, planObj) => {
    const currentAuth = storeRef.current.auth;
    const real = Boolean(
      currentAuth?.signedIn && (currentAuth?.mode === "firebase" || currentAuth?.mode === "google")
    );
    if (!real) {
      updateMember(member.id, (m) => ({
        ...m,
        plans: [planObj, ...(m.plans || [])],
      }));
      return true;
    }
    try {
      const totalExp =
        Number(planObj.baseCostInr || 0) +
        Number(planObj.diagnosticsCostInr || 0) +
        Number(planObj.medicinesCostInr || 0) +
        Number(planObj.followupCostInr || 0);
      const validHospId =
        planObj.hospitalId && hospitalsMap[planObj.hospitalId] ? planObj.hospitalId : null;
      const res = await apiFetch("/api/plans", {
        method: "POST",
        requireAuth: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          member_id: member.id,
          hospital_id: validHospId,
          treatment_name: planObj.treatmentName,
          room_category: planObj.roomCategory || "opd",
          status: planObj.status || "planned",
          registered_date: planObj.registeredDate || todayDateString(),
          budget_min_inr: Math.round(totalExp * 0.85),
          budget_expected_inr: Math.round(totalExp),
          budget_max_inr: Math.round(totalExp * 1.15),
          estimated_savings_inr: Math.round(Number(planObj.savingsInr || 0)),
          itemized_breakdown_json: {
            hospitalName: planObj.hospitalName || "",
            specialty: planObj.specialty || "General Medicine",
            baseCostInr: Number(planObj.baseCostInr || 0),
            diagnosticsCostInr: Number(planObj.diagnosticsCostInr || 0),
            medicinesCostInr: Number(planObj.medicinesCostInr || 0),
            followupCostInr: Number(planObj.followupCostInr || 0),
          },
        }),
      });
      const saved = { ...planObj, id: res.data.plan_instance_id };
      setRemoteMembers((prev) =>
        prev.map((m) => (m.id === member.id ? { ...m, plans: [saved, ...(m.plans || [])] } : m))
      );
      return true;
    } catch (err) {
      setSyncError(err.message);
      showToast(`Failed to save plan: ${err.message}`);
      return false;
    }
  };

  const saveHospitalPlan = (hospital, specialtyOverride = null) => {
    const current = storeRef.current;
    const member = getCurrentActiveMember();
    if (!hospital) return false;
    if (!member) {
      showToast("Create a family member in Family & Plans first.");
      return false;
    }
    if (!current.auth?.privacyConsent) {
      showToast("Grant storage consent in Family & Plans to save plans.");
      return false;
    }
    const estCost = Number(hospital.expected_cost_inr || 0);
    const defaultConsult =
      hospital.category === "govt" ? 20 : hospital.category === "trust" ? 150 : 600;
    const baseCost = estCost > 0 ? estCost : defaultConsult;
    const spec =
      specialtyOverride || (hospital.specialties && hospital.specialties[0]) || "General Medicine";
    const plan = {
      id: makeId("plan"),
      hospitalId: hospital.hospital_id,
      hospitalName: hospital.name,
      treatmentName: `${spec} Consultation`,
      specialty: spec,
      roomCategory: "opd",
      status: "active",
      registeredDate: todayDateString(),
      baseCostInr: baseCost,
      diagnosticsCostInr: 0,
      medicinesCostInr: 0,
      followupCostInr: hospital.category === "govt" ? 20 : 250,
      savingsInr: 0,
      source: isRealAuth ? "provider_supplied" : "user_selected_demo",
    };
    createPlanForMember(member, plan).then((ok) => {
      if (ok) showToast(`Added ${hospital.name} to ${member.name.split(" ")[0]}'s care plan.`);
    });
    return {
      ok: true,
      vaulted,
      hasFile: Boolean(reportEntry.hasFile),
    };
  };

  const handleAddHospitalPlan = (hospital, specialtyOverride = null) => {
    return requireRealAuth(
      "Sign in to save hospital visits and manage family expense plans",
      () => saveHospitalPlan(hospital, specialtyOverride)
    );
  };

  const handleAddCostPlan = (planInput) => {
    return requireRealAuth("Sign in to save cost estimates to your expense plan", () => {
      const current = storeRef.current;
      const member = getCurrentActiveMember();
      if (!member) {
        showToast("Create a family member in Family & Plans first.");
        return;
      }
      if (!current.auth?.privacyConsent) {
        showToast("Grant storage consent in Family & Plans to save plans.");
        return;
      }
      const plan = {
        id: makeId("plan"),
        ...planInput,
        status: "planned",
        registeredDate: todayDateString(),
        source: isRealAuth ? "provider_supplied" : "ml_cost_estimate_demo",
      };
      createPlanForMember(member, plan).then((ok) => {
        if (ok) showToast(`Saved "${planInput.treatmentName}" to ${member.name.split(" ")[0]}'s plan.`);
      });
    });
  };

  const handleClearChat = useCallback(() => {
    chatHistoryRef.current = [];
    setChatHistory([]);
    setPopoutState((prev) => ({
      ...prev,
      query: "",
      loading: false,
      result: null,
      error: "",
    }));
  }, []);

  const runGlobalSearch = useCallback(
    async (rawQuery, options = {}) => {
      const msg = String(rawQuery || "").trim();
      if (!msg) return;
      if (window.location.hash !== "#app") {
        window.location.hash = "#app";
      }
      setView("app");
      const baseHistory = options.resetHistory ? [] : chatHistoryRef.current;
      const historyForApi = baseHistory
        .slice(-12)
        .filter((h) => h && (h.role === "user" || h.role === "assistant") && h.content)
        .map((h) => ({ role: h.role, content: String(h.content).slice(0, 1000) }));
      const userTurn = {
        id: makeId("turn"),
        role: "user",
        content: msg,
        lang: options.lang || null,
      };
      const withUser = [...baseHistory, userTurn].slice(-20);
      chatHistoryRef.current = withUser;
      setChatHistory(withUser);

      const nextLang =
        options.lang === "hi" || options.lang === "en" || options.lang === "hinglish"
          ? options.lang
          : null;
      setPopoutState((prev) => ({
        open: true,
        query: msg,
        lang: nextLang || prev.lang || "hinglish",
        loading: true,
        result: null,
        error: "",
      }));
      try {
        const current = storeRef.current;
        const member =
          current.members.find((m) => m.id === current.selectedMemberId) || current.members[0];
        const signedInReal = Boolean(
          current.auth?.signedIn &&
            (current.auth?.mode === "firebase" || current.auth?.mode === "google")
        );
        const payload = {
          message: msg,
          member_id: signedInReal ? member?.id || null : null,
          member_policies: signedInReal ? (member?.policies || []).map((p) => p.planId) : [],
          history: historyForApi,
        };
        if (options.lang === "hi" || options.lang === "en" || options.lang === "hinglish") {
          payload.lang = options.lang;
        }
        if (coords.enabled && coords.lat !== "" && coords.lng !== "") {
          payload.lat = Number(coords.lat);
          payload.lng = Number(coords.lng);
        }
        const res = await apiFetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const replyText = String(res?.data?.reply_text || "").trim();
        if (replyText) {
          const assistantTurn = {
            id: makeId("turn"),
            role: "assistant",
            content: replyText.slice(0, 1000),
            lang: res?.data?.lang || nextLang || null,
            specialty: res?.data?.symptom_routing?.recommended_specialty || null,
          };
          const updated = [...chatHistoryRef.current, assistantTurn].slice(-20);
          chatHistoryRef.current = updated;
          setChatHistory(updated);
        }
        setPopoutState((prev) => ({
          open: true,
          query: msg,
          lang: nextLang || prev.lang || "hinglish",
          loading: false,
          result: res.data,
          error: "",
        }));
      } catch (err) {
        setPopoutState((prev) => ({
          open: true,
          query: msg,
          lang: nextLang || prev.lang || "hinglish",
          loading: false,
          result: null,
          error: err.message,
        }));
      }
    },
    [coords.enabled, coords.lat, coords.lng]
  );

  const openDocumentsGated = useCallback(() => {
    requireRealAuth(
      "Sign in to upload and analyze medical documents, prescriptions, or reports",
      () => {
        setPopoutState((prev) => ({ ...prev, open: false }));
        setActiveTab("ocr");
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    );
  }, [requireRealAuth]);

  const handleSyncOcrToMember = async (memberId, ocrResult, fileName, uploadedFile = null) => {
    if (!storeRef.current.auth?.privacyConsent) {
      return {
        ok: false,
        error: "Storage consent is revoked. Grant storage consent in Family & Plans before syncing.",
      };
    }
    const medMatches = ocrResult?.jan_aushadhi?.matches || [];
    const labMatches = ocrResult?.lab_savings?.matches || [];
    const addMeds = Number(ocrResult?.plan_cost_delta?.add_medicines_inr || 0);
    const addDiag = Number(ocrResult?.plan_cost_delta?.add_diagnostics_inr || 0);
    const savings = Number(ocrResult?.plan_cost_delta?.estimated_total_savings_inr || 0);
    const summaryText =
      ocrResult?.report_summary?.summary_bullets?.join(" ") ||
      `${medMatches.length} medicine(s) and ${labMatches.length} lab test(s) extracted via ${ocrResult?.ocr_engine_used || "RapidOCR"}.`;

    const existingMember = activeMembers.find((m) => m.id === memberId);
    const topPlan = existingMember?.plans?.[0];

    let reportEntry = {
      id: makeId("rep"),
      title: fileName,
      date: todayDateString(),
      type: ocrResult?.record_type || "prescription",
      summary: summaryText,
      rawText: ocrResult?.raw_text ? String(ocrResult.raw_text).slice(0, 6000) : null,
      source: ocrResult?.ocr_engine_used || "rapidocr_local",
      hasFile: false,
    };
    let vaulted = false;

    if (isRealAuth) {
      try {
        const fd = new FormData();
        fd.append("member_id", memberId);
        fd.append("record_type", normalizeVaultRecordType(ocrResult?.record_type));
        fd.append("title", String(fileName || "Scanned Document").slice(0, 200));
        fd.append("record_date", todayDateString());
        if (summaryText) fd.append("summary", String(summaryText).slice(0, 2000));
        if (ocrResult?.raw_text) {
          fd.append("ocr_raw_text", String(ocrResult.raw_text).slice(0, 12000));
        }
        fd.append("extracted_medicines_json", JSON.stringify(medMatches.slice(0, 50)));
        fd.append("extracted_tests_json", JSON.stringify(labMatches.slice(0, 50)));
        fd.append(
          "source_tag",
          String(ocrResult?.ocr_engine_used || "rapidocr_local").slice(0, 120)
        );
        if (uploadedFile) {
          fd.append("file", uploadedFile);
        }
        const recRes = await apiFetch("/api/records", {
          method: "POST",
          requireAuth: true,
          body: fd,
        });
        if (recRes?.data) {
          reportEntry = mapVaultRecordToReport(recRes.data);
          vaulted = true;
        }
      } catch (err) {
        const msg = err.message || "Failed to save document to your vault.";
        setSyncError(`Failed to save medical document: ${msg}`);
        return { ok: false, error: msg };
      }
    }

    updateMember(memberId, (m) => {
      const nextReports = [reportEntry, ...(m.reports || [])];

      const newMeds = medMatches.map((med) => ({
        name: med.matched_term || med.generic_salt,
        dosage: med.pack_size || "Verify dosage with doctor",
        source: "OCR + Jan Aushadhi",
      }));

      // Live-update latest active plan OR create a new plan from OCR delta
      const existingPlans = [...(m.plans || [])];
      if (existingPlans.length > 0 && (addMeds > 0 || addDiag > 0 || savings > 0)) {
        const top = { ...existingPlans[0] };
        top.medicinesCostInr = Number(top.medicinesCostInr || 0) + addMeds;
        top.diagnosticsCostInr = Number(top.diagnosticsCostInr || 0) + addDiag;
        top.savingsInr = Number(top.savingsInr || 0) + savings;
        existingPlans[0] = top;
      } else if (!isRealAuth && (addMeds > 0 || addDiag > 0)) {
        existingPlans.unshift({
          id: makeId("plan"),
          hospitalId: null,
          hospitalName: "From scanned prescription/report",
          treatmentName: `Care update (${fileName})`,
          specialty: "General Medicine",
          roomCategory: "opd",
          status: "active",
          registeredDate: todayDateString(),
          baseCostInr: 0,
          diagnosticsCostInr: addDiag,
          medicinesCostInr: addMeds,
          followupCostInr: 0,
          savingsInr: savings,
          source: "ocr_scan_demo",
        });
      }

      return {
        ...m,
        reports: nextReports,
        medications: [...newMeds, ...(m.medications || [])],
        plans: existingPlans,
      };
    });

    if (isRealAuth && (addMeds > 0 || addDiag > 0 || savings > 0)) {
      if (topPlan) {
        const nextMeds = Number(topPlan.medicinesCostInr || 0) + addMeds;
        const nextDiag = Number(topPlan.diagnosticsCostInr || 0) + addDiag;
        const nextSav = Number(topPlan.savingsInr || 0) + savings;
        const totalExp =
          Number(topPlan.baseCostInr || 0) +
          nextDiag +
          nextMeds +
          Number(topPlan.followupCostInr || 0);
        apiFetch(`/api/plans/${encodeURIComponent(topPlan.id)}`, {
          method: "PATCH",
          requireAuth: true,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            budget_min_inr: Math.round(totalExp * 0.85),
            budget_expected_inr: Math.round(totalExp),
            budget_max_inr: Math.round(totalExp * 1.15),
            estimated_savings_inr: Math.round(nextSav),
            itemized_breakdown_json: {
              hospitalName: topPlan.hospitalName || "",
              specialty: topPlan.specialty || "General Medicine",
              baseCostInr: Number(topPlan.baseCostInr || 0),
              diagnosticsCostInr: nextDiag,
              medicinesCostInr: nextMeds,
              followupCostInr: Number(topPlan.followupCostInr || 0),
            },
          }),
        }).catch((err) => {
          setSyncError(`Failed to sync OCR plan update: ${err.message}`);
        });
      } else if (existingMember) {
        createPlanForMember(existingMember, {
          id: makeId("plan"),
          hospitalId: null,
          hospitalName: "From scanned prescription/report",
          treatmentName: `Care update (${fileName})`,
          specialty: "General Medicine",
          roomCategory: "opd",
          status: "active",
          registeredDate: todayDateString(),
          baseCostInr: 0,
          diagnosticsCostInr: addDiag,
          medicinesCostInr: addMeds,
          followupCostInr: 0,
          savingsInr: savings,
          source: "provider_supplied",
        });
      }
    }
    return {
      ok: true,
      vaulted,
      hasFile: Boolean(reportEntry.hasFile),
    };
  };

  const handleJumpToHospital = (hospitalId) => {
    setHighlightedHospitalId(hospitalId);
    setActiveTab("hospitals");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const openApp = () => {
    window.location.hash = "#app";
    setView("app");
    window.scrollTo({ top: 0 });
  };

  const openLanding = () => {
    window.location.hash = "";
    setView("landing");
    window.scrollTo({ top: 0 });
  };

  const renderAuthModal = (wrapScope = false) => {
    if (!authModalOpen) return null;
    const modal = (
      <AuthModal
        auth={store.auth}
        gateReason={authGateReason}
        onClose={() => {
          setAuthModalOpen(false);
          setAuthGateReason("");
          pendingActionRef.current = null;
        }}
        onFirebaseAuthSuccess={handleFirebaseAuthSuccess}
        onDirectGoogleSuccess={handleDirectGoogleSuccess}
        onAuthComplete={handleAuthComplete}
        onSignOut={handleSignOut}
        onToggleConsent={(val) =>
          setStore((prev) => ({
            ...prev,
            auth: { ...prev.auth, privacyConsent: val },
          }))
        }
      />
    );
    return wrapScope ? (
      <div className="arogya-app" style={{ minHeight: 0, position: "relative", zIndex: 10000 }}>
        {modal}
      </div>
    ) : (
      modal
    );
  };

  if (view === "share") {
    return <DoctorSharePage token={shareToken} />;
  }

  if (view === "admin") {
    return (
      <div className="arogya-app">
        <AdminPage
          auth={store.auth}
          isRealAuth={isRealAuth}
          onFirebaseAuthSuccess={handleFirebaseAuthSuccess}
          onSignOut={handleSignOut}
          onBackToLanding={openLanding}
          onBack={() => {
            window.location.hash = "#app";
            setView("app");
            window.scrollTo({ top: 0 });
          }}
        />
      </div>
    );
  }

  if (view === "app") {
    return (
      <div className="arogya-app">
        <div className="workspace-strip">
          <span>Arogya Live Workspace — Bhopal Demo &amp; Curated Public Data</span>
          <button
            type="button"
            className="workspace-strip-btn"
            onClick={openLanding}
          >
            Back to Landing Page
          </button>
        </div>

        <Layout
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          healthStatus={healthStatus}
          aiHealthStatus={aiHealthStatus}
          coords={coords}
          onCoordsChange={setCoords}
          members={isRealAuth ? activeMembers : []}
          selectedMember={isRealAuth ? selectedMember : null}
          onSelectMember={(id) =>
            isRealAuth
              ? setSelectedRemoteMemberId(id)
              : setStore((prev) => ({ ...prev, selectedMemberId: id }))
          }
          auth={store.auth}
          isRealAuth={isRealAuth}
          onOpenAuth={() => {
            setAuthGateReason("");
            pendingActionRef.current = null;
            setAuthModalOpen(true);
          }}
        >
          {activeTab === "hospitals" && (
            <HospitalsDiscoveryPage
              coords={coords}
              selectedMember={isRealAuth ? selectedMember : null}
              allMapData={allMapData}
              highlightedHospitalId={highlightedHospitalId}
              onClearHighlight={() => setHighlightedHospitalId(null)}
              onAddHospitalPlan={handleAddHospitalPlan}
              onNavigateTab={setActiveTab}
            />
          )}
          {activeTab === "labs" && (
            <DiagnosticLabsPage coords={coords} allMapData={allMapData} />
          )}
          {activeTab === "plans" && (
            <FamilyPlansPage
              members={activeMembers}
              selectedMember={selectedMember}
              hospitalsById={hospitalsMap}
              isRealAuth={isRealAuth}
              syncStatus={syncStatus}
              syncError={syncError}
              onRequireSignIn={(reason) => requireRealAuth(reason)}
              privacyConsent={Boolean(store.auth?.privacyConsent)}
              onGrantConsent={async () => {
                setStore((prev) => ({
                  ...prev,
                  auth: { ...prev.auth, privacyConsent: true },
                }));
                if (isRealAuth) {
                  try {
                    await apiFetch("/api/family/me/preferences", {
                      method: "PATCH",
                      requireAuth: true,
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ privacy_consent_accepted: true }),
                    });
                    setSyncError("");
                  } catch (err) {
                    setSyncError(`Failed to save consent: ${err.message}`);
                  }
                }
              }}
              onRevokeAndClearConsent={async () => {
                setStore((prev) => ({
                  ...prev,
                  auth: { ...prev.auth, privacyConsent: false },
                  members: isRealAuth
                    ? prev.members
                    : prev.members.map((m) => ({
                        id: m.id,
                        isDemo: m.isDemo,
                        name: "Cleared Profile",
                        relation: m.relation || "Self",
                        age: "",
                        bloodGroup: "",
                        knownConditions: "",
                        policies: [],
                        medications: [],
                        reports: [],
                        plans: [],
                        reminders: [],
                      })),
                }));
                if (isRealAuth) {
                  clearAccountExtras(store.auth?.uid);
                  try {
                    await apiFetch("/api/shares/revoke-all", {
                      method: "POST",
                      requireAuth: true,
                    }).catch(() => {});
                    await apiFetch("/api/records", {
                      method: "DELETE",
                      requireAuth: true,
                    }).catch(() => {});
                    await apiFetch("/api/family/me/preferences", {
                      method: "PATCH",
                      requireAuth: true,
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ privacy_consent_accepted: false }),
                    });
                    for (const m of remoteMembersRef.current) {
                      await apiFetch(`/api/family/members/${encodeURIComponent(m.id)}`, {
                        method: "PATCH",
                        requireAuth: true,
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          age: null,
                          blood_group: null,
                          known_conditions: null,
                        }),
                      }).catch(() => {});
                    }
                    setRemoteMembers((prev) =>
                      prev.map((m) => ({
                        ...m,
                        age: "",
                        bloodGroup: "",
                        knownConditions: "",
                        policies: [],
                        medications: [],
                        reports: [],
                      }))
                    );
                    showToast("Consent revoked and sensitive health fields cleared.");
                  } catch (err) {
                    setSyncError(`Consent revocation sync error: ${err.message}`);
                  }
                }
              }}
              onSelectMember={(id) =>
                isRealAuth
                  ? setSelectedRemoteMemberId(id)
                  : setStore((prev) => ({ ...prev, selectedMemberId: id }))
              }
              onAddMember={async (newMem) => {
                if (!store.auth?.privacyConsent) {
                  showToast("Grant storage consent before adding a family member.");
                  return;
                }
                if (isRealAuth) {
                  try {
                    setSyncError("");
                    const res = await apiFetch("/api/family/members", {
                      method: "POST",
                      requireAuth: true,
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        name: newMem.name,
                        relation: newMem.relation,
                        age: newMem.age ? Number(newMem.age) : null,
                        blood_group: newMem.bloodGroup || null,
                        known_conditions: newMem.knownConditions || null,
                      }),
                    });
                    const bm = res.data;
                    const created = {
                      ...newMem,
                      id: bm.member_id,
                      isDemo: false,
                      policies: [],
                      medications: [],
                      reports: [],
                      plans: [],
                      reminders: [],
                    };
                    setRemoteMembers((prev) => [...prev, created]);
                    setSelectedRemoteMemberId(created.id);
                    showToast(`Saved ${created.name} to PostgreSQL.`);
                  } catch (err) {
                    setSyncError(`Failed to create member: ${err.message}`);
                    showToast(`Failed to create member: ${err.message}`);
                  }
                  return;
                }
                setStore((prev) => ({
                  ...prev,
                  selectedMemberId: newMem.id,
                  members: [...prev.members, newMem],
                }));
              }}
              onUpdateMember={updateMember}
              onRemoveMember={async (id) => {
                if (isRealAuth) {
                  try {
                    setSyncError("");
                    await apiFetch(`/api/family/members/${encodeURIComponent(id)}`, {
                      method: "DELETE",
                      requireAuth: true,
                    });
                    setRemoteMembers((prev) => {
                      const next = prev.filter((m) => m.id !== id);
                      setSelectedRemoteMemberId(next[0]?.id || "");
                      return next;
                    });
                    showToast("Member deleted from PostgreSQL.");
                  } catch (err) {
                    setSyncError(`Could not delete member: ${err.message}`);
                    showToast(`Could not delete member: ${err.message}`);
                  }
                  return;
                }
                setStore((prev) => {
                  const next = prev.members.filter((m) => m.id !== id);
                  return {
                    ...prev,
                    members: next,
                    selectedMemberId: next[0]?.id || "",
                  };
                });
              }}
              onAddPolicy={(memId, pol) =>
                updateMember(memId, (m) => ({
                  ...m,
                  policies: [...(m.policies || []), pol],
                }))
              }
              onRemovePolicy={(memId, idx) =>
                updateMember(memId, (m) => ({
                  ...m,
                  policies: (m.policies || []).filter((_, i) => i !== idx),
                }))
              }
              onRemovePlan={async (memId, planId) => {
                if (isRealAuth) {
                  try {
                    await apiFetch(`/api/plans/${encodeURIComponent(planId)}`, {
                      method: "DELETE",
                      requireAuth: true,
                    });
                    setRemoteMembers((prev) =>
                      prev.map((m) =>
                        m.id === memId
                          ? { ...m, plans: (m.plans || []).filter((p) => p.id !== planId) }
                          : m
                      )
                    );
                  } catch (err) {
                    setSyncError(`Failed to remove plan: ${err.message}`);
                  }
                  return;
                }
                updateMember(memId, (m) => ({
                  ...m,
                  plans: (m.plans || []).filter((p) => p.id !== planId),
                }));
              }}
              onToggleReminder={async (memId, remId) => {
                const mem = activeMembers.find((m) => m.id === memId);
                const rem = mem?.reminders?.find((r) => r.id === remId);
                const nextDone = !Boolean(rem?.completed);
                if (isRealAuth) {
                  try {
                    await apiFetch(`/api/reminders/${encodeURIComponent(remId)}`, {
                      method: "PATCH",
                      requireAuth: true,
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ is_completed: nextDone }),
                    });
                    setRemoteMembers((prev) =>
                      prev.map((m) =>
                        m.id === memId
                          ? {
                              ...m,
                              reminders: (m.reminders || []).map((r) =>
                                r.id === remId ? { ...r, completed: nextDone } : r
                              ),
                            }
                          : m
                      )
                    );
                  } catch (err) {
                    setSyncError(`Failed to update reminder: ${err.message}`);
                  }
                  return;
                }
                updateMember(memId, (m) => ({
                  ...m,
                  reminders: (m.reminders || []).map((r) =>
                    r.id === remId ? { ...r, completed: nextDone } : r
                  ),
                }));
              }}
              onAddReminder={async (memId, rem) => {
                if (isRealAuth) {
                  try {
                    const datePart = rem.dueDate || todayDateString();
                    const timePart = /^\d{2}:\d{2}$/.test(rem.dueTime || "") ? rem.dueTime : "09:00";
                    const localDue = new Date(`${datePart}T${timePart}:00`);
                    const dueIso = Number.isNaN(localDue.getTime())
                      ? `${datePart}T${timePart}:00+05:30`
                      : localDue.toISOString();
                    const res = await apiFetch("/api/reminders", {
                      method: "POST",
                      requireAuth: true,
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        member_id: memId,
                        title: rem.title,
                        reminder_type: rem.type || "followup",
                        due_datetime: dueIso,
                      }),
                    });
                    const saved = { ...rem, id: res.data.reminder_id, dueDate: datePart, dueTime: timePart };
                    setRemoteMembers((prev) =>
                      prev.map((m) =>
                        m.id === memId
                          ? { ...m, reminders: [saved, ...(m.reminders || [])] }
                          : m
                      )
                    );
                  } catch (err) {
                    setSyncError(`Failed to save reminder: ${err.message}`);
                    showToast(`Failed to save reminder: ${err.message}`);
                  }
                  return;
                }
                updateMember(memId, (m) => ({
                  ...m,
                  reminders: [rem, ...(m.reminders || [])],
                }));
              }}
              onDeleteReminder={async (memId, remId) => {
                if (isRealAuth) {
                  try {
                    await apiFetch(`/api/reminders/${encodeURIComponent(remId)}`, {
                      method: "DELETE",
                      requireAuth: true,
                    });
                    setRemoteMembers((prev) =>
                      prev.map((m) =>
                        m.id === memId
                          ? { ...m, reminders: (m.reminders || []).filter((r) => r.id !== remId) }
                          : m
                      )
                    );
                  } catch (err) {
                    setSyncError(`Failed to delete reminder: ${err.message}`);
                  }
                  return;
                }
                updateMember(memId, (m) => ({
                  ...m,
                  reminders: (m.reminders || []).filter((r) => r.id !== remId),
                }));
              }}
              onAddReport={(memId, rep) =>
                updateMember(memId, (m) => ({
                  ...m,
                  reports: [rep, ...(m.reports || [])],
                }))
              }
              onReplaceReport={(memId, oldReportId, newRep) =>
                updateMember(memId, (m) => ({
                  ...m,
                  reports: (m.reports || []).map((r) => (r.id === oldReportId ? newRep : r)),
                }))
              }
              onJumpToHospital={handleJumpToHospital}
              onNavigateTab={setActiveTab}
            />
          )}
          {activeTab === "costs" && (
            <CostCoveragePage
              coords={coords}
              selectedMember={isRealAuth ? selectedMember : null}
              onAddCostPlan={handleAddCostPlan}
              onNavigateTab={setActiveTab}
            />
          )}
          {activeTab === "ocr" && (
            <MedicinesOcrPage
              coords={coords}
              selectedMember={isRealAuth ? selectedMember : null}
              isRealAuth={isRealAuth}
              privacyConsent={Boolean(store.auth?.privacyConsent)}
              onRequireSignIn={(reason) => requireRealAuth(reason)}
              onSyncOcrToMember={handleSyncOcrToMember}
              onNavigateTab={setActiveTab}
            />
          )}
          {activeTab === "guard" && (
            <SafetyGuardPage onNavigateTab={setActiveTab} />
          )}
          {activeTab === "emergency" && (
            <EmergencyPage coords={coords} allMapData={allMapData} />
          )}
        </Layout>

        <FloatingChatbot
          open={popoutState.open}
          onOpen={() => setPopoutState((prev) => ({ ...prev, open: true }))}
        />

        <ResultsPopout
          open={popoutState.open}
          query={popoutState.query}
          preferredLang={popoutState.lang}
          result={popoutState.result}
          loading={popoutState.loading}
          error={popoutState.error}
          coords={coords}
          selectedMember={isRealAuth ? selectedMember : null}
          allMapData={allMapData}
          chatHistory={chatHistory}
          onClearChat={handleClearChat}
          onClose={() => setPopoutState((prev) => ({ ...prev, open: false }))}
          onNewSearch={runGlobalSearch}
          onJumpToHospital={handleJumpToHospital}
          onAddHospitalPlan={handleAddHospitalPlan}
          onOpenDocuments={openDocumentsGated}
          onRequireSignIn={(reason) => requireRealAuth(reason)}
          onNavigateTab={setActiveTab}
        />

        {toast && (
          <div className="app-toast" role="status" aria-live="polite">
            {toast}
          </div>
        )}

        {renderAuthModal(false)}
      </div>
    );
  }

  return (
    <div className="arogya-landing">
      <div
        style={{
          position: "fixed",
          bottom: 20,
          right: 20,
          zIndex: 9999,
          display: "flex",
          gap: 8,
          alignItems: "center",
          background: "#043b27",
          color: "#f9f8f1",
          padding: "8px 12px",
          borderRadius: 999,
          boxShadow: "0 10px 25px rgba(4,59,39,0.28)",
          fontFamily: "system-ui, sans-serif",
          fontSize: "0.84rem",
        }}
      >
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: "50%",
            background: healthStatus.ok ? "#dce875" : "#ef4444",
            flexShrink: 0,
          }}
        />
        <span>{healthStatus.label}</span>
        <button
          type="button"
          onClick={openApp}
          style={{
            background: "#dce875",
            color: "#043b27",
            border: "none",
            borderRadius: 999,
            padding: "6px 14px",
            fontWeight: 700,
            cursor: "pointer",
            fontSize: "0.82rem",
            whiteSpace: "nowrap",
          }}
        >
          Open Arogya App
        </button>
      </div>

      <div className="hero-and-navigation-root">
        <HeroAndNavigation
          auth={store.auth}
          onOpenAuth={() => {
            setAuthGateReason("");
            pendingActionRef.current = null;
            setAuthModalOpen(true);
          }}
          onHeroSubmit={(text, opts) => {
            setActiveTab("hospitals");
            runGlobalSearch(text, opts);
          }}
        />
      </div>
      <div className="you-veoutgrown-good-enough-root"><YouVeoutgrownGoodEnough /></div>
      <div className="master-your-money-root"><MasterYourMoney /></div>
      <div className="payables-that-stay-on-track-root"><PayablesThatStayOnTrack /></div>
      <div className="press-recognition-root"><PressRecognition /></div>
      <div className="why-owners-choose-relay-root"><WhyOwnersChooseRelay /></div>
      <div className="footer-and-disclosures-root"><FooterAndDisclosures /></div>
      {renderAuthModal(true)}
    </div>
  );
}
