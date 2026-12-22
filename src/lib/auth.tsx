/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useState, ReactNode } from 'react';
import { AUTH_SESSION_STORAGE_KEYS, closeLocalAuthTab, getLocalProfile, localAuthHeartbeat, localDb, localGetSession, localSignIn, localSignOut, localSignUp, SESSION_EXPIRED_EVENT, storedUserId } from '@/lib/local-db';
import { getSnapshot, isServerOnline, noteUnreachable, OFFLINE_EVENT, startConnectionMonitor } from '@/lib/offline';
import { Profile, DispenserPermission, AdminPermission, Settings, isBlocked, type OwnerArea, staffPermsFor, adminPermsFor } from '@/lib/types';
import { setDisplayPreferences } from '@/lib/displayPreferences';
import { setGlobalFeedbackSoundsEnabled } from '@/lib/sound';

type LocalUser = { id: string; email: string; username: string };
type LocalSession = { user: LocalUser };
interface AuthContextValue {
  session: LocalSession | null;
  user: LocalUser | null;
  profile: Profile | null;
  settings: Partial<Settings>;
  loading: boolean;
  connectionError: string | null;
  /** True when the app was opened while the main computer was unreachable (POS only, from this device's copy). */
  offlineStart: boolean;
  hasPermission: (perm: DispenserPermission) => boolean;
  /** Administrator abilities the main administrator can switch off for other administrators. */
  adminCan: (perm: AdminPermission) => boolean;
  /** True for the main administrator (the account that set the system up). */
  isOwner: boolean;
  /** May use a private Main Admin page (main administrator only). */
  ownerArea: (area: OwnerArea) => boolean;
  /** May use selected-invoice EFRIS submission (owner, granted administrator, or enabled staff). */
  canViewEfris: boolean;
  /** May process Glovo orders (owner, granted administrator, or enabled staff). */
  canViewGlovo: boolean;
  /** Is the main administrator and may open Main Admin. */
  hasMainAdmin: boolean;
  /** True when the app runs as the hosted SaaS deployment (owner sign-in at /tenant). */
  hosted: boolean;
  signUp: (email: string, username: string, password: string, fullName: string) => Promise<{ error: string | null }>;
  signIn: (pharmacyId: string, username: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  refreshSettings: () => Promise<void>;
  retry: () => void;
}
const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<LocalSession | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [settings, setSettings] = useState<Partial<Settings>>({});
  const [loading, setLoading] = useState(true);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [offlineStart, setOfflineStart] = useState(false);
  const [hosted, setHosted] = useState(false);

  const refreshSettings = useCallback(async () => {
    const { data } = await localDb.from('settings').select('*').eq('id', 1).maybeSingle();
    if (data) setSettings(data as Settings);
    setGlobalFeedbackSoundsEnabled(typeof data?.feedback_sounds === 'boolean' ? data.feedback_sounds : undefined);
    setDisplayPreferences(data?.date_format, data?.use_abbreviations);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await localGetSession();
      setSession(next as LocalSession | null);
      setHosted(next?.hosted === true);
      const nextProfile = next?.user ? await getLocalProfile(next.user.id) : null;
      setProfile(nextProfile as Profile | null);
      if (next?.user) await refreshSettings();
      setConnectionError(null); setOfflineStart(false);
    } catch (error) {
      // The main computer is off or unreachable: if this device has a copy for the signed-in
      // person, open the Point of Sale from it instead of a dead end.
      const snap = getSnapshot(); const uid = storedUserId();
      if (snap?.profile && uid && snap.profile.id === uid) {
        setSession({ user: { id: uid, email: snap.profile.email || '', username: snap.profile.username || '' } });         setProfile(snap.profile); setSettings(snap.settings || {});
        setGlobalFeedbackSoundsEnabled(typeof snap.settings?.feedback_sounds === 'boolean' ? snap.settings.feedback_sounds : undefined);
        setDisplayPreferences(snap.settings?.date_format, snap.settings?.use_abbreviations);
        setOfflineStart(true); setConnectionError(null); noteUnreachable();
      } else setConnectionError(error instanceof Error ? error.message : String(error));
    } finally { setLoading(false); }
  }, [refreshSettings]);

  useEffect(() => { startConnectionMonitor(); void refresh(); }, [refresh]);
  // Opened offline: reload everything properly as soon as the main computer answers again.
  useEffect(() => {
    if (!offlineStart) return;
    const h = () => { if (isServerOnline()) void refresh(); };
    window.addEventListener(OFFLINE_EVENT, h);
    return () => window.removeEventListener(OFFLINE_EVENT, h);
  }, [offlineStart, refresh]);
  useEffect(() => {
    const expired = () => { setSession(null); setProfile(null); };
    const settingsChanged = () => { void refreshSettings(); };
    const authStorageChanged = (event: StorageEvent) => {
      if (event.key && !(AUTH_SESSION_STORAGE_KEYS as readonly string[]).includes(event.key)) return;
      void refresh();
    };
    const pageHidden = (event: PageTransitionEvent) => { if (!event.persisted) closeLocalAuthTab(); };
    window.addEventListener(SESSION_EXPIRED_EVENT, expired);
    window.addEventListener('pharmacy-settings-updated', settingsChanged);
    window.addEventListener('storage', authStorageChanged);
    window.addEventListener('pagehide', pageHidden);
    return () => {
      window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
      window.removeEventListener('pharmacy-settings-updated', settingsChanged);
      window.removeEventListener('storage', authStorageChanged);
      window.removeEventListener('pagehide', pageHidden);
    };
  }, [refresh, refreshSettings]);

  useEffect(() => {
    if (!session || offlineStart) return;
    const heartbeat = window.setInterval(() => { void localAuthHeartbeat().catch(() => undefined); }, hosted ? 300_000 : 60_000);
    return () => window.clearInterval(heartbeat);
  }, [session, offlineStart, hosted]);

  useEffect(() => {
    if (!session || offlineStart) return;
    const refreshVisibleSettings = () => {
      if (document.visibilityState === 'visible') void refreshSettings();
    };
    const interval = window.setInterval(refreshVisibleSettings, hosted ? 60_000 : 15_000);
    return () => window.clearInterval(interval);
  }, [session, offlineStart, refreshSettings, hosted]);

  useEffect(() => {
    if (!session) return;
    const minutes = Math.max(1, Number(settings.session_timeout_minutes) || 15);
    let timer = 0;
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        localSignOut();
        setSession(null);
        setProfile(null);
      }, minutes * 60_000);
    };
    const activity = ['pointerdown', 'keydown', 'scroll', 'touchstart', 'mousemove'];
    activity.forEach((event) => window.addEventListener(event, reset, { passive: true }));
    reset();
    return () => {
      window.clearTimeout(timer);
      activity.forEach((event) => window.removeEventListener(event, reset));
    };
  }, [session, settings.session_timeout_minutes]);

  const afterLogin = async (user: LocalUser) => {
    setSession({ user });
    setProfile(await getLocalProfile(user.id) as Profile | null);
    await refreshSettings();
    setLoading(false);
  };
  const signUp = async (email: string, username: string, password: string, fullName: string) => {
    try { await afterLogin(await localSignUp(email, username, password, fullName)); return { error: null }; }
    catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
  };
  const signIn = async (pharmacyId: string, username: string, password: string) => {
    try { await afterLogin(await localSignIn(pharmacyId, username, password)); return { error: null }; }
    catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
  };
  const signOut = async () => { localSignOut(); setProfile(null); setSession(null); };
  const refreshProfile = async () => { if (session?.user?.id) setProfile(await getLocalProfile(session.user.id) as Profile | null); };

  // Restrictions model: in dispenser_permissions, `true` means the feature is BLOCKED.
  // Anything not blocked is allowed. Administrators are never restricted.
  const isOwner = profile?.role === 'admin' && profile.is_owner === true;
  // Host-only areas (program updates, Retail & Wholesale administration, test data) are
  // managed by the platform in hosted mode, not by a tenant owner.
  const ownerArea = (area: OwnerArea) => isOwner && !(hosted && (area === 'updates' || area === 'wholesale_page' || area === 'test_data'));
  const canViewEfris = !hosted && (isOwner || (profile?.role === 'admin' && profile.active !== false && profile.efris_visible === true)
    || (profile?.role === 'dispenser' && profile.active !== false && !isBlocked(staffPermsFor(profile, 'can_submit_efris'), 'can_submit_efris')));
  const canViewGlovo = !hosted && (isOwner || (profile?.role === 'admin' && profile.active !== false && profile.glovo_visible === true)
    || (profile?.role === 'dispenser' && profile.active !== false && !isBlocked(staffPermsFor(profile, 'can_process_glovo_orders'), 'can_process_glovo_orders')));
  // Main Admin is a host/self-hosted control surface. Hosted pharmacy owners use the
  // platform control panel at /platform for platform-level controls instead.
  const hasMainAdmin = isOwner && !hosted;
  const adminCan = (perm: AdminPermission) => {
    if (!profile || profile.role !== 'admin') return false;
    if (profile.is_owner) return true;
    return adminPermsFor(profile, perm)?.[perm] !== true;
  };
  const hasPermission = (perm: DispenserPermission) => {
    if (!profile) return false;
    if (profile.role === 'admin') return perm === 'can_view_profits' || perm === 'can_view_costs' ? adminCan('admin_view_profits') : true;
    if (perm === 'can_view_profits' || perm === 'can_view_net_profit') return false;
    if (perm === 'can_edit_purchases' && isBlocked(staffPermsFor(profile, 'can_view_purchases'), 'can_view_purchases')) return false;
    return !isBlocked(staffPermsFor(profile, perm), perm);
  };

  return (
    <AuthContext.Provider value={{ session, user: session?.user ?? null, profile, settings, loading, connectionError, offlineStart, hasPermission, adminCan, isOwner, ownerArea, canViewEfris, canViewGlovo, hasMainAdmin, hosted, signUp, signIn, signOut, refreshProfile, refreshSettings, retry: () => void refresh() }}>
      {children}
    </AuthContext.Provider>
  );
}
export function useAuth() { const ctx = useContext(AuthContext); if (!ctx) throw new Error('useAuth must be used within AuthProvider'); return ctx; }
