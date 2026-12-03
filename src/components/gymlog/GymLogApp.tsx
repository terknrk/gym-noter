'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, BarChart3, CalendarRange, Dumbbell, Loader2 } from 'lucide-react';
import {
  discardSession,
  fetchActiveSession,
  fetchBootstrap,
  finishWorkout,
  startWorkout,
  updateSettings,
} from '@/lib/gymlog/api';
import { getSupabase, hasSupabaseConfig } from '@/lib/supabase';
import type { AuthUser, Program, Settings, WorkoutSession } from '@/lib/gymlog/types';
import AuthScreen from './AuthScreen';
import SupabaseSetup from './SupabaseSetup';
import WorkoutTab from './WorkoutTab';
import ProgramsTab from './ProgramsTab';
import DashboardTab, { type FinishResult } from './DashboardTab';

type Tab = 'workout' | 'programs' | 'dashboard';

export default function GymLogApp() {
  const [authChecked, setAuthChecked] = useState(false);
  const [pendingUser, setPendingUser] = useState<AuthUser | null>(null);
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [session, setSession] = useState<WorkoutSession | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('workout');
  const [inLogger, setInLogger] = useState(false);
  const [editingProgramId, setEditingProgramId] = useState<string | null>(null);
  const [startingProgramId, setStartingProgramId] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [finishResult, setFinishResult] = useState<FinishResult | null>(null);
  const [dashboardKey, setDashboardKey] = useState(0);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [configVersion, setConfigVersion] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showError = useCallback((message: string) => {
    setErrorMsg(message);
    if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
    errorTimerRef.current = setTimeout(() => setErrorMsg(null), 7000);
  }, []);

  useEffect(() => {
    return () => {
      if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
    };
  }, []);

  // Restore the Supabase auth session on first paint (or show setup gate)
  useEffect(() => {
    if (!hasSupabaseConfig()) {
      setNeedsSetup(true);
      setAuthChecked(true);
      return;
    }
    setNeedsSetup(false);
    let cancelled = false;
    getSupabase()
      .auth.getSession()
      .then(({ data }) => {
        if (cancelled) return;
        const u = data.session?.user;
        if (u && u.email) setPendingUser({ userId: u.id, email: u.email });
        setAuthChecked(true);
      })
      .catch(() => {
        if (!cancelled) setAuthChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [configVersion]);

  // Bootstrap after auth
  useEffect(() => {
    if (!pendingUser) return;
    setBooting(true);
    fetchBootstrap(pendingUser.userId)
      .then((data) => {
        setSettings(data.settings);
        setPrograms(data.programs);
        setSession(data.activeSession);
        setInLogger(false); // launcher shows the Resume banner
        setUser(pendingUser);
      })
      .catch((err) => {
        console.error(err);
        showError(
          err instanceof Error && err.message
            ? `Load failed: ${err.message}`
            : 'Failed to load your data. Please sign in again.'
        );
        // Stale/broken session — clear it so the user can sign in again.
        getSupabase()
          .auth.signOut()
          .catch(() => undefined);
        setUser(null);
      })
      .finally(() => {
        setBooting(false);
        setPendingUser(null);
      });
  }, [pendingUser]);

  const handleAuthed = (u: AuthUser) => {
    // Session persistence is handled by supabase-js (localStorage under the hood).
    setPendingUser(u);
  };

  const handleSetupConfigured = () => {
    setConfigVersion((v) => v + 1);
  };

  const handleSignOut = () => {
    getSupabase()
      .auth.signOut()
      .catch(() => undefined);
    setUser(null);
    setSettings(null);
    setPrograms([]);
    setSession(null);
    setInLogger(false);
    setEditingProgramId(null);
    setActiveTab('workout');
    setFinishResult(null);
  };

  const handleSettingsChange = useCallback(
    (patch: Partial<Settings>) => {
      setSettings((prev) => (prev ? { ...prev, ...patch } : prev));
      if (!user) return;
      updateSettings(user.userId, patch).catch(console.error);
    },
    [user]
  );

  const handleStartProgram = async (programId: string) => {
    if (!user || startingProgramId) return;

    // An active session already exists — resume it instead of failing silently.
    if (session) {
      setInLogger(true);
      setActiveTab('workout');
      return;
    }

    setStartingProgramId(programId);
    setErrorMsg(null);
    try {
      const s = await startWorkout(user.userId, { programId });
      setSession(s);
      setInLogger(true);
      setActiveTab('workout');
      setFinishResult(null);
    } catch (err) {
      console.error(err);
      const msg = err instanceof Error && err.message ? err.message : 'Failed to start workout.';
      // Recover from a stale in-progress session left over from a previous run.
      if (/already have a workout in progress/i.test(msg)) {
        try {
          const active = await fetchActiveSession(user.userId);
          if (active) {
            setSession(active);
            setInLogger(true);
            setActiveTab('workout');
            return;
          }
        } catch {
          /* fall through to the error toast */
        }
      }
      showError(`Could not start workout: ${msg}`);
    } finally {
      setStartingProgramId(null);
    }
  };

  const handleStartFreestyle = async (): Promise<WorkoutSession | null> => {
    if (!user || startingProgramId) {
      if (session && user) {
        setInLogger(true);
        setActiveTab('workout');
      }
      return null;
    }

    // An active session already exists — resume it instead of failing silently.
    if (session) {
      setInLogger(true);
      setActiveTab('workout');
      return session;
    }

    setStartingProgramId('__freestyle__');
    setErrorMsg(null);
    try {
      const s = await startWorkout(user.userId, { freestyle: true });
      setSession(s);
      setInLogger(true);
      setActiveTab('workout');
      setFinishResult(null);
      return s;
    } catch (err) {
      console.error(err);
      const msg = err instanceof Error && err.message ? err.message : 'Failed to start workout.';
      // Recover from a stale in-progress session left over from a previous run.
      if (/already have a workout in progress/i.test(msg)) {
        try {
          const active = await fetchActiveSession(user.userId);
          if (active) {
            setSession(active);
            setInLogger(true);
            setActiveTab('workout');
            return active;
          }
        } catch {
          /* fall through to the error toast */
        }
      }
      showError(`Could not start workout: ${msg}`);
      return null;
    } finally {
      setStartingProgramId(null);
    }
  };

  const handleDiscard = async () => {
    if (!session) return;
    try {
      await discardSession(session.id);
    } catch (err) {
      console.error(err);
      showError(
        err instanceof Error && err.message ? `Could not discard: ${err.message}` : 'Could not discard workout.'
      );
    } finally {
      setSession(null);
      setInLogger(false);
    }
  };

  const handleFinish = async () => {
    if (!session || finishing) return;
    setFinishing(true);
    try {
      const result = await finishWorkout(session.id);
      setSession(null);
      setInLogger(false);
      setFinishResult(result);
      setDashboardKey((k) => k + 1);
      setActiveTab('dashboard');
    } catch (err) {
      console.error(err);
      showError(
        err instanceof Error && err.message ? `Could not finish workout: ${err.message}` : 'Could not finish workout.'
      );
    } finally {
      setFinishing(false);
    }
  };

  // ---------- render ----------

  if (!authChecked || (pendingUser && booting) || (user && !settings)) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[#FFF3E2]">
        <Loader2 className="h-7 w-7 animate-spin text-[#FBAB57]" />
      </div>
    );
  }

  if (needsSetup) {
    return <SupabaseSetup onConfigured={handleSetupConfigured} />;
  }

  if (!user || !settings) {
    return (
      <>
        {errorMsg && <ErrorToast message={errorMsg} onDismiss={() => setErrorMsg(null)} />}
        <AuthScreen onAuthed={handleAuthed} />
      </>
    );
  }

  return (
    <div className="flex min-h-[100dvh] justify-center bg-[#E9DCC6] font-sans text-[#222222] antialiased">
      {errorMsg && <ErrorToast message={errorMsg} onDismiss={() => setErrorMsg(null)} />}
      <div className="no-scrollbar relative flex min-h-[100dvh] w-full max-w-md flex-col bg-[#FFF3E2] shadow-2xl">
        {/* TAB 1: WORKOUT */}
        {activeTab === 'workout' && (
          <WorkoutTab
            userId={user.userId}
            settings={settings}
            onSettingsChange={handleSettingsChange}
            programs={programs}
            session={session}
            setSession={setSession}
            inLogger={inLogger}
            setInLogger={setInLogger}
            startingProgramId={startingProgramId}
            finishing={finishing}
            onStartProgram={handleStartProgram}
            onStartFreestyle={handleStartFreestyle}
            onDiscard={handleDiscard}
            onFinish={handleFinish}
            onSignOut={handleSignOut}
            onError={showError}
          />
        )}

        {/* TAB 2: PROGRAMS */}
        {activeTab === 'programs' && (
          <ProgramsTab
            userId={user.userId}
            programs={programs}
            setPrograms={setPrograms}
            editingProgramId={editingProgramId}
            setEditingProgramId={setEditingProgramId}
            onStartProgram={handleStartProgram}
            onSignOut={handleSignOut}
            onError={showError}
          />
        )}

        {/* TAB 3: DASHBOARD */}
        {activeTab === 'dashboard' && (
          <DashboardTab
            userId={user.userId}
            refreshKey={dashboardKey}
            finishResult={finishResult}
            onDismissFinishBanner={() => setFinishResult(null)}
            onSettingsChange={handleSettingsChange}
            onSignOut={handleSignOut}
          />
        )}

        {/* FIXED BOTTOM NAV */}
        <nav className="fixed inset-x-0 bottom-0 z-40">
          <div className="mx-auto flex h-[72px] max-w-md items-center justify-around border-t border-[#222222]/12 bg-[#FFF3E2]/95 px-6 pb-[env(safe-area-inset-bottom)] backdrop-blur-md">
            <NavButton
              label="Workout"
              icon={<Dumbbell className="h-5 w-5" />}
              active={activeTab === 'workout'}
              onClick={() => {
                setEditingProgramId(null);
                setActiveTab('workout');
              }}
            />
            <NavButton
              label="Programs"
              icon={<CalendarRange className="h-5 w-5" />}
              active={activeTab === 'programs'}
              onClick={() => setActiveTab('programs')}
            />
            <NavButton
              label="Dashboard"
              icon={<BarChart3 className="h-5 w-5" />}
              active={activeTab === 'dashboard'}
              onClick={() => {
                setEditingProgramId(null);
                setActiveTab('dashboard');
              }}
            />
          </div>
        </nav>
      </div>
    </div>
  );
}

/** Fixed, top-center error toast — surfaces Supabase failures that were previously silent. */
function ErrorToast({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex justify-center px-4">
      <div
        role="alert"
        aria-live="assertive"
        className="pointer-events-auto flex max-w-md items-start gap-2.5 rounded-2xl border border-[#222222] bg-[#222222] px-4 py-3 text-[#FFF3E2] shadow-xl"
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FBAB57]" />
        <p className="min-w-0 flex-1 break-words text-xs font-semibold leading-relaxed">{message}</p>
        <button
          type="button"
          onClick={onDismiss}
          className="shrink-0 rounded-lg px-1.5 py-0.5 text-[11px] font-bold text-[#FEC674] transition hover:text-[#FFF3E2] cursor-pointer"
          aria-label="Dismiss error"
        >
          ✕
        </button>
      </div>
    </div>
  );
}

function NavButton({
  label,
  icon,
  active,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex flex-col items-center gap-1 text-[11px] font-bold transition cursor-pointer ${
        active ? 'text-[#222222]' : 'text-[#222222]/45 hover:text-[#222222]'
      }`}
      aria-current={active ? 'page' : undefined}
    >
      <div
        className={`rounded-xl px-3.5 py-1 transition ${
          active ? 'bg-[#222222] text-[#FBAB57]' : 'bg-transparent'
        }`}
      >
        {icon}
      </div>
      <span>{label}</span>
    </button>
  );
}
