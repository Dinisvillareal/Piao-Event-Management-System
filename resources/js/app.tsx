// import React, { useEffect, useState } from "react";
// import ReactDOM from "react-dom/client";
// import MemberDashboard from "./pages/members/Members";
// import LoginPage from "./pages/login/Login";


// const rootElement = document.getElementById("app");

// if (rootElement) {
//   ReactDOM.createRoot(rootElement).render(<App />);
// }


// export default function App() {
//   const [currentPath, setCurrentPath] = useState(window.location.pathname);

//   // Listen for browser navigation (like the Back button)
//   useEffect(() => {
//     const handleLocationChange = () => {
//       setCurrentPath(window.location.pathname);
//     };

//     window.addEventListener("popstate", handleLocationChange);
//     return () => window.removeEventListener("popstate", handleLocationChange);
//   }, []);

//   // 1. If the URL is exactly "/" or "/login", show the Login Page
//   if (currentPath === "/" || currentPath === "/login") {
//     return <LoginPage />;
//   }
//   // 2. If it's anything else (like "/dashboard", "/qr", "/events"), show the Member Portal
//   return <MemberDashboard />;
// }

import React, { useEffect, useState, useCallback, useRef } from "react";
import ReactDOM from "react-dom/client";
import MemberDashboard from "./pages/members/Members";
import { MEMBER_BASE, memberKeyFromPath, memberUrlFor } from "./lib/memberRoutes";
import { staffUrlFor } from "./lib/staffRoutes";
import StaffDashboard from "./pages/staff/Staff";
import LoginPage from "./pages/login/Login";
import SplashScreen from "./components/ui/SplashScreen";
import ForcedPasswordChange from "./components/auth/ForcedPasswordChange";
import { LanguageProvider } from "./i18n/LanguageContext";
import { loadContentTranslations } from "./lib/contentTranslations";
import { startResponsiveTables } from "./lib/responsiveTables";
import { startScrollReveal } from "./lib/scrollReveal";

// Fire-and-forget; components will show English until it resolves.
loadContentTranslations();
startResponsiveTables();
startScrollReveal();

const rootElement = document.getElementById("app");

if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <LanguageProvider>
      <App />
    </LanguageProvider>
  );
}

// UC (offline access): let the app shell open with no internet connection.
// Only registered against a production build — Vite's dev server streams
// modules live and cannot be usefully cached, so this is a no-op under
// `npm run dev`. Build with `npm run build` for offline opening to work.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((err) => {
      console.error("Service worker registration failed:", err);
    });
  });
}

// ─── PORTAL MODE HELPERS ──────────────────────────────────────────────────────
// "portalMode" is stored in sessionStorage so it survives a refresh but clears
// when the browser tab is closed. Use "member" | "staff" as values.

function getPortalMode(): string | null {
  return sessionStorage.getItem("portalMode") || localStorage.getItem("portalMode");
}

export function setPortalMode(mode: "member" | "staff") {
  sessionStorage.setItem("portalMode", mode);
  localStorage.setItem("portalMode", mode);
}

export function clearPortalMode() {
  sessionStorage.removeItem("portalMode");
  localStorage.removeItem("portalMode");
}
// ─────────────────────────────────────────────────────────────────────────────

export default function App() {
  const [userRole, setUserRole] = useState<string | null>(() => {
    const sessionUser = sessionStorage.getItem("user");
    if (sessionUser) {
      try { return JSON.parse(sessionUser).role; } catch { return null; }
    }
    const localUser = localStorage.getItem("user");
    if (localUser) {
      try { return JSON.parse(localUser).role; } catch { return null; }
    }
    return null;
  });

  // portalMode tracks which dashboard a Staff member chose.
  // Non-staff users are always "member", so this only matters for Staff.
  const [portalMode, setPortalModeState] = useState<string | null>(getPortalMode);

  const [loading, setLoading] = useState(true);
  const authCalledRef = useRef(false);

  // Branded splash, shown for every full page load/refresh of the app
  // (login, staff dashboard, member dashboard -- wherever the browser
  // reloads) while the auth check above is in flight, instead of just a
  // blank navy screen. Two-stage like Login.tsx's own portal-transition
  // splash: `splashVisible` drives the fade, `splashMounted` keeps the
  // overlay in the DOM a little longer so the 700ms fade-out actually gets
  // to play over the real page (which is already mounted underneath by the
  // time it starts) instead of vanishing instantly.
  //
  // The splash's own build-in animation (logo assembling, then three lines
  // of text staggering in) takes about 1.55s to finish playing -- see
  // SplashScreen.tsx's keyframes. `loading` can resolve much faster than
  // that (an unauthenticated visit skips the `/me` network call entirely),
  // so the fade is never started before MIN_SPLASH_MS has actually elapsed
  // since the splash first appeared, however quickly `loading` itself
  // settles. The auth check can still take *longer* than that with no
  // issue -- the splash simply keeps showing until it's done either way.
  // No saved session at load time = the login page is what will show, so use
  // the logo-less PIAOCONNECT wordmark splash there.
  const MIN_SPLASH_MS = 3700; // the shine is done by ~4s; start fading just before it ends so there is no empty dark gap
  // An account holding a staff-issued temporary password must choose its own first.
  const [forcedPwUser, setForcedPwUser] = useState<{ id: number; head: boolean } | null>(null);
  useEffect(() => {
    const onForced = () => {
      try {
        const u = JSON.parse(sessionStorage.getItem("user") || localStorage.getItem("user") || "null");
        if (u?.id) setForcedPwUser({ id: u.id, head: !!u.is_head_staff });
      } catch { /* ignore */ }
    };
    window.addEventListener("auth:password-change-required", onForced);
    return () => window.removeEventListener("auth:password-change-required", onForced);
  }, []);
  const [splashVisible, setSplashVisible] = useState(true);
  const [splashMounted, setSplashMounted] = useState(true);
  const splashStartRef = useRef(Date.now());

  useEffect(() => {
    if (loading) return;
    // The wordmark splash needs time for one full, unhurried pass of the
    // mirror shine across the logo and letters before it fades out.
    const remaining = Math.max(0, MIN_SPLASH_MS - (Date.now() - splashStartRef.current));
    const startFade = setTimeout(() => setSplashVisible(false), remaining);
    const unmount = setTimeout(() => setSplashMounted(false), remaining + 500);
    return () => {
      clearTimeout(startFade);
      clearTimeout(unmount);
    };
  }, [loading]);

  const checkAuth = useCallback(async () => {
    if (authCalledRef.current) return;
    authCalledRef.current = true;

    const storedUser = sessionStorage.getItem("user") || localStorage.getItem("user");
    if (!storedUser) {
      setUserRole(null);
      setLoading(false);
      return;
    }

    try {
      const token = document.cookie
        .split("; ")
        .find((row) => row.startsWith("XSRF-TOKEN="))
        ?.split("=")[1];

      const response = await fetch("/me", {
        credentials: "include",
        headers: {
          Accept: "application/json",
          "X-Requested-With": "XMLHttpRequest",
          ...(token && { "X-XSRF-TOKEN": decodeURIComponent(token) }),
        },
      });

      if (response.ok) {
        const user = await response.json();
        setUserRole(user.role);
        if (user.must_change_password) {
          setForcedPwUser({ id: user.id, head: !!user.is_head_staff });
        }

        // If this is a Staff user and no portalMode is saved yet, default to
        // "staff" so a fresh login lands on the Staff dashboard.
        if (user.role === "Staff" && !getPortalMode()) {
          setPortalMode("staff");
          setPortalModeState("staff");
        }
      } else {
        // Session expired or invalid — clear everything and go to login.
        localStorage.removeItem("user");
        localStorage.removeItem("isAuthenticated");
        sessionStorage.removeItem("user");
        sessionStorage.removeItem("isAuthenticated");
        clearPortalMode();
        setUserRole(null);
      }
    } catch (error) {
      console.error("Auth error:", error);
      // Network error — keep whatever role we have from storage so the user
      // doesn't get kicked out just because the server hiccuped.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  // ── Listen for portal-switch events dispatched by the login modal or any
  //    "Switch portal" button elsewhere in the app. ──────────────────────────
  useEffect(() => {
    const handleSwitch = (e: Event) => {
      const mode = (e as CustomEvent<"member" | "staff">).detail;
      setPortalMode(mode);
      setPortalModeState(mode);
    };
    window.addEventListener("switchPortal", handleSwitch);
    return () => window.removeEventListener("switchPortal", handleSwitch);
  }, []);

  // ── Keep the address bar honest ───────────────────────────────────────────
  // Login redirects (and a plain "/") don't know the eventual destination
  // ahead of time, so they land on a generic path. Once auth has settled,
  // make sure the URL actually matches what's on screen: unauthenticated
  // always shows "/login", and an authenticated user sitting on "/" or
  // "/login" gets bounced to their real dashboard root instead of the
  // address bar silently disagreeing with the page.
  useEffect(() => {
    if (loading) return;
    const path = window.location.pathname;

    if (!userRole) {
      if (path !== "/login") {
        window.history.replaceState({}, "", "/login");
      }
      return;
    }

    const isStaffPortal = userRole === "Staff" && portalMode !== "member";
    if (path === "/login" || path === "/") {
      window.history.replaceState({}, "", isStaffPortal ? staffUrlFor("dashboard") : memberUrlFor("dashboard"));
    } else if (!isStaffPortal && !path.startsWith(MEMBER_BASE + "/")) {
      // Resident portal: normalise old bare URLs ("/attendance", "/dashboard",
      // a leftover "/admin/..." link) to the same "/member/<page>" scheme the
      // staff portal uses with "/admin/<page>".
      window.history.replaceState({}, "", memberUrlFor(memberKeyFromPath(path)));
    }
  }, [loading, userRole, portalMode]);

  // ── Decide what's underneath the splash ───────────────────────────────────
  // Auth check happens on every full page load (including right after the
  // staff/member portal transition redirects here, right after the dark
  // branded splash screen). While it's in flight there's nothing to decide
  // yet, so the splash overlay below is the only thing on screen; once it
  // resolves, the real page underneath is already mounted and ready by the
  // time the splash finishes fading out.
  let content: React.ReactNode = null;
  if (!loading) {
    if (userRole && forcedPwUser) {
      // ── Must choose a new password before anything else ───────────────
      content = <ForcedPasswordChange userId={forcedPwUser.id} minLength={8} />;
    } else if (!userRole) {
      // ── Not authenticated → Login ──────────────────────────────────────
      content = <LoginPage />;
    } else if (userRole !== "Staff") {
      // ── Non-staff users always see the Member dashboard ────────────────
      content = <MemberDashboard />;
    } else if (portalMode === "member") {
      // ── Staff: route based on persisted portalMode, not the URL ────────
      // If a Staff member chose "Member Portal" from the login modal,
      // portalMode will be "member" and will remain "member" across
      // refreshes until they explicitly switch back or log out.
      content = <MemberDashboard />;
    } else {
      // Default for Staff: Staff dashboard.
      content = <StaffDashboard />;
    }
  }

  return (
    <>
      {content}
      {splashMounted && <SplashScreen visible={splashVisible} />}
    </>
  );
}
