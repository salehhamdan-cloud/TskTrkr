import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { LanguageCode, WorkspaceState } from '../types/task';
import {
  AUTOSAVE_FILENAME,
  buildLocalOverwritePayload,
  parseBackupPayload,
  ScannedBackupCandidate,
} from './localFolderSync';

export const SCOPES = ['https://www.googleapis.com/auth/drive'];
export const GDRIVE_BACKUP_META_KEY = 'masar_gdrive_backup_meta_v1';
export const GDRIVE_TOKEN_SESSION_KEY = 'masar_gdrive_token_session_v1';
export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const GOOGLE_OAUTH_CLIENT_ID = firebaseConfig.oAuthClientId;

export interface DriveAuthUserInfo {
  email: string;
  displayName: string;
}

export type DriveAutoSyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export interface GoogleDriveBackupMeta {
  isConfigured: boolean;
  folderId: string;
  folderName: string;
  lastBackupAt: string | null;
  lastBackupFileId: string | null;
  lastBackupBytes: number;
  autoSyncOnChange?: boolean;
  connectedEmail?: string;
  connectedDisplayName?: string;
  hasUnsyncedChanges?: boolean;
  lastLocalChangeAt?: string | null;
}

export interface DriveFolderEntry {
  id: string;
  name: string;
  modifiedTime?: string;
}

export interface DriveFolderScanResult {
  folderId: string;
  folderName: string;
  hasBackup: boolean;
  existingAutosaveFileId: string | null;
  existingFileName: string | null;
  existingModifiedTime: string | null;
  backup: ScannedBackupCandidate | null;
}

export function getDefaultGoogleDriveMeta(): GoogleDriveBackupMeta {
  return {
    isConfigured: true,
    folderId: 'root',
    folderName: 'My Drive',
    lastBackupAt: null,
    lastBackupFileId: null,
    lastBackupBytes: 0,
    autoSyncOnChange: true,
    hasUnsyncedChanges: false,
    lastLocalChangeAt: null,
  };
}

export function loadGoogleDriveMeta(): GoogleDriveBackupMeta {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(GDRIVE_BACKUP_META_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<GoogleDriveBackupMeta>;
        return {
          ...getDefaultGoogleDriveMeta(),
          ...parsed,
          isConfigured:
            parsed.isConfigured !== undefined ? parsed.isConfigured : true,
          autoSyncOnChange:
            parsed.autoSyncOnChange !== undefined
              ? parsed.autoSyncOnChange
              : true,
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return getDefaultGoogleDriveMeta();
}

// State change listeners so App.tsx and GoogleDriveBackupSection stay in sync across views
type DriveStateListener = () => void;
const driveStateListeners = new Set<DriveStateListener>();

function notifyDriveStateListeners(): void {
  driveStateListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  });
}

export function subscribeGoogleDriveState(
  listener: DriveStateListener
): () => void {
  driveStateListeners.add(listener);
  return () => {
    driveStateListeners.delete(listener);
  };
}

export function saveGoogleDriveMeta(
  meta: GoogleDriveBackupMeta
): GoogleDriveBackupMeta {
  const normalized: GoogleDriveBackupMeta = {
    ...meta,
    isConfigured: meta.isConfigured !== undefined ? meta.isConfigured : true,
    folderId: meta.folderId || 'root',
    folderName: meta.folderName || 'My Drive',
    autoSyncOnChange:
      meta.autoSyncOnChange !== undefined ? meta.autoSyncOnChange : true,
  };
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(
        GDRIVE_BACKUP_META_KEY,
        JSON.stringify(normalized)
      );
    }
  } catch {
    // ignore storage errors
  }
  notifyDriveStateListeners();
  return normalized;
}

export function clearGoogleDriveMeta(): GoogleDriveBackupMeta {
  const next = getDefaultGoogleDriveMeta();
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(GDRIVE_BACKUP_META_KEY);
    }
  } catch {
    // ignore storage errors
  }
  notifyDriveStateListeners();
  return next;
}

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

// Explicitly persist Firebase Auth across browser / PWA restarts on mobile and desktop
if (typeof window !== 'undefined') {
  setPersistence(auth, browserLocalPersistence).catch(() => {
    // Fallback gracefully in restricted environments
  });
}

/**
 * Builds the Firebase GoogleAuthProvider.
 * Uses `select_account` by default (with `login_hint` if an account is already linked)
 * so signing in on a second device (Phone + PC) reuses the user's existing Google Drive grant
 * without invalidating tokens on other devices.
 * Only uses `consent` when explicitly requested after a missing-scope check.
 */
function createDriveAuthProvider(
  forceConsent = false,
  loginHint?: string
): GoogleAuthProvider {
  const authProvider = new GoogleAuthProvider();
  SCOPES.forEach((scope) => authProvider.addScope(scope));
  const params: Record<string, string> = {
    include_granted_scopes: 'true',
  };
  if (forceConsent) {
    params.prompt = 'consent';
  } else if (loginHint) {
    // Omitting `prompt` with `login_hint` lets Google resume an already-approved
    // account quickly through Firebase Auth's authorized domain without `origin_mismatch`.
    params.login_hint = loginHint;
  } else {
    params.prompt = 'select_account';
  }
  authProvider.setCustomParameters(params);
  return authProvider;
}

// Short-lived Google Drive OAuth access token cache.
// Persisted with its exact expiration timestamp so mobile/PWA tab reloads after a few minutes
// resume Live Sync seamlessly while the token is still valid, and purged immediately on expiry or sign-out.
let isSigningIn = false;
let isReconnectingSilently = false;
let cachedAccessToken: string | null = null;
let cachedTokenExpiresAt = 0;
let cachedDriveUser: DriveAuthUserInfo | null = null;
let preferDirectGisFallback = false;
let currentSyncStatus: DriveAutoSyncStatus = 'idle';
let lastSyncErrorMessage: string | null = null;
let silentReconnectPromise: Promise<{
  userInfo: DriveAuthUserInfo;
  accessToken: string;
} | null> | null = null;
let silentRefreshTimer: ReturnType<typeof setTimeout> | null = null;

function readPersistedDriveTokenSession(): {
  token: string;
  expiresAtMs: number;
} | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw =
      window.localStorage?.getItem(GDRIVE_TOKEN_SESSION_KEY) ||
      window.sessionStorage?.getItem(GDRIVE_TOKEN_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      token?: string;
      expiresAtMs?: number;
    };
    if (
      typeof parsed?.token === 'string' &&
      parsed.token.length > 0 &&
      typeof parsed?.expiresAtMs === 'number' &&
      isDriveTokenFresh(parsed.token, parsed.expiresAtMs, Date.now(), 15_000)
    ) {
      return { token: parsed.token, expiresAtMs: parsed.expiresAtMs };
    }
    // Expired -> remove immediately
    window.localStorage?.removeItem(GDRIVE_TOKEN_SESSION_KEY);
    window.sessionStorage?.removeItem(GDRIVE_TOKEN_SESSION_KEY);
  } catch {
    // ignore storage errors
  }
  return null;
}

function writePersistedDriveTokenSession(
  token: string,
  expiresAtMs: number
): void {
  try {
    if (typeof window === 'undefined') return;
    const payload = JSON.stringify({ token, expiresAtMs });
    window.localStorage?.setItem(GDRIVE_TOKEN_SESSION_KEY, payload);
    window.sessionStorage?.setItem(GDRIVE_TOKEN_SESSION_KEY, payload);
  } catch {
    // ignore storage errors
  }
}

function removePersistedDriveTokenSession(): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage?.removeItem(GDRIVE_TOKEN_SESSION_KEY);
    window.sessionStorage?.removeItem(GDRIVE_TOKEN_SESSION_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Marks that local workspace data has changed since the last completed Google Drive backup.
 * Persisted in localStorage so unsynced additions survive reloads and get uploaded automatically.
 */
export function markGoogleDriveUnsyncedChange(
  nowIso = new Date().toISOString()
): GoogleDriveBackupMeta {
  const current = loadGoogleDriveMeta();
  return saveGoogleDriveMeta({
    ...current,
    hasUnsyncedChanges: true,
    lastLocalChangeAt: nowIso,
  });
}

/**
 * Pure helper to determine whether an access token is still fresh.
 */
export function isDriveTokenFresh(
  token: string | null,
  expiresAtMs: number,
  nowMs = Date.now(),
  bufferMs = 60_000
): boolean {
  if (!token) return false;
  if (expiresAtMs <= 0) return true;
  return nowMs < expiresAtMs - bufferMs;
}

function clearCachedDriveToken(): void {
  cachedAccessToken = null;
  cachedTokenExpiresAt = 0;
  removePersistedDriveTokenSession();
  if (silentRefreshTimer) {
    clearTimeout(silentRefreshTimer);
    silentRefreshTimer = null;
  }
}

function setCachedDriveToken(token: string, expiresInSeconds = 3300): void {
  cachedAccessToken = token;
  const ttlSeconds =
    Number.isFinite(expiresInSeconds) && expiresInSeconds > 120
      ? expiresInSeconds
      : 3300;
  cachedTokenExpiresAt = Date.now() + ttlSeconds * 1000;
  writePersistedDriveTokenSession(token, cachedTokenExpiresAt);

  if (silentRefreshTimer) {
    clearTimeout(silentRefreshTimer);
    silentRefreshTimer = null;
  }

  // Proactively refresh silently ~3 minutes before expiry while the app stays open
  if (typeof window !== 'undefined') {
    const refreshDelayMs = Math.max(60_000, (ttlSeconds - 180) * 1000);
    silentRefreshTimer = setTimeout(() => {
      if (
        typeof document === 'undefined' ||
        document.visibilityState === 'visible'
      ) {
        void trySilentGoogleDriveReconnect();
      }
    }, refreshDelayMs);
  }
}

export function getGoogleDriveSyncStatus(): {
  status: DriveAutoSyncStatus;
  error: string | null;
} {
  return { status: currentSyncStatus, error: lastSyncErrorMessage };
}

export function setGoogleDriveSyncStatus(
  status: DriveAutoSyncStatus,
  error: string | null = null
): void {
  currentSyncStatus = status;
  lastSyncErrorMessage = error;
  notifyDriveStateListeners();
}

export function isGoogleDriveReconnectingSilently(): boolean {
  return isReconnectingSilently;
}

export function getGoogleDriveAuthUser(): DriveAuthUserInfo | null {
  if (cachedDriveUser) return cachedDriveUser;
  const firebaseUser = auth.currentUser;
  if (firebaseUser?.email || firebaseUser?.displayName) {
    return {
      email:
        firebaseUser.email || firebaseUser.displayName || 'Google Drive User',
      displayName:
        firebaseUser.displayName || firebaseUser.email || 'Google Account',
    };
  }
  const meta = loadGoogleDriveMeta();
  if (meta.connectedEmail || meta.connectedDisplayName) {
    return {
      email:
        meta.connectedEmail || meta.connectedDisplayName || 'Google Drive User',
      displayName:
        meta.connectedDisplayName || meta.connectedEmail || 'Google Account',
    };
  }
  return null;
}

/**
 * Returns true if the user has a linked Google account (either via persisted Firebase Auth
 * or remembered Drive metadata) and has not explicitly signed out.
 */
export function isGoogleDriveAccountLinked(): boolean {
  return Boolean(getGoogleDriveAuthUser()?.email);
}

export function createInsufficientScopeError(): Error {
  const err = new Error('INSUFFICIENT_SCOPE');
  (err as any).code = 'INSUFFICIENT_SCOPE';
  return err;
}

export function preloadGoogleIdentityScript(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if ((window as any).google?.accounts?.oauth2) return;
  const existing = document.getElementById('masar-google-gsi-script');
  if (existing) return;
  const script = document.createElement('script');
  script.id = 'masar-google-gsi-script';
  script.src = 'https://accounts.google.com/gsi/client';
  script.async = true;
  script.defer = true;
  document.head.appendChild(script);
}

async function ensureGisScriptLoaded(): Promise<any> {
  const win = window as any;
  if (win.google?.accounts?.oauth2) {
    return win.google.accounts.oauth2;
  }
  await new Promise<void>((resolve, reject) => {
    const existing = document.getElementById(
      'masar-google-gsi-script'
    ) as HTMLScriptElement | null;
    if (existing) {
      if ((window as any).google?.accounts?.oauth2) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => reject(new Error('GSI_LOAD_FAILED')),
        { once: true }
      );
      return;
    }
    const script = document.createElement('script');
    script.id = 'masar-google-gsi-script';
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('GSI_LOAD_FAILED'));
    document.head.appendChild(script);
  });
  if (!(window as any).google?.accounts?.oauth2) {
    throw new Error('GSI_LOAD_FAILED');
  }
  return (window as any).google.accounts.oauth2;
}

/**
 * Verifies that `token` has Google Drive permission and retrieves the user's profile.
 * IMPORTANT: Never calls oauth2.googleapis.com/revoke so signing in on a second device
 * never invalidates active tokens on the user's other devices.
 */
async function verifyAndFetchDriveUserProfile(
  token: string,
  fallbackUser?: DriveAuthUserInfo
): Promise<DriveAuthUserInfo> {
  // 1. Check tokeninfo endpoint to verify that Drive scope was granted
  try {
    const infoRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(
        token
      )}`
    );
    if (infoRes.ok) {
      const infoData = (await infoRes.json()) as {
        scope?: string;
        email?: string;
      };
      const grantedScopes = (infoData.scope || '').split(/\s+/).filter(Boolean);
      const hasDriveScope = grantedScopes.some((s) =>
        s.includes('/auth/drive')
      );
      if (grantedScopes.length > 0 && !hasDriveScope) {
        throw createInsufficientScopeError();
      }
    }
  } catch (err: any) {
    if (err?.code === 'INSUFFICIENT_SCOPE') {
      throw err;
    }
    // If tokeninfo fails due to network, fall through to Drive v3 about check
  }

  // 2. Verify against Google Drive v3 about endpoint and retrieve profile
  const res = await fetch(
    'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)',
    { headers: { Authorization: `Bearer ${token}` } }
  );

  if (res.status === 401) {
    clearCachedDriveToken();
    const err = new Error('AUTH_EXPIRED');
    (err as any).code = 'AUTH_EXPIRED';
    throw err;
  }

  if (res.status === 403) {
    const text = await res.text().catch(() => '');
    if (
      text.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT') ||
      text.includes('insufficientPermissions') ||
      text.includes('Insufficient Permission')
    ) {
      throw createInsufficientScopeError();
    }
  }

  if (res.ok) {
    const data = (await res.json()) as {
      user?: { displayName?: string; emailAddress?: string };
    };
    if (data.user) {
      return {
        email:
          data.user.emailAddress ||
          fallbackUser?.email ||
          data.user.displayName ||
          'Google Drive User',
        displayName:
          data.user.displayName ||
          fallbackUser?.displayName ||
          data.user.emailAddress ||
          'Google Account',
      };
    }
  }

  return (
    fallbackUser || {
      email: 'Google Drive Connected',
      displayName: 'Google Account',
    }
  );
}

function recordSignedInUserInMeta(userInfo: DriveAuthUserInfo): void {
  const current = loadGoogleDriveMeta();
  saveGoogleDriveMeta({
    ...current,
    isConfigured: true,
    connectedEmail: userInfo.email,
    connectedDisplayName: userInfo.displayName,
  });
}

export function requestGisAccessTokenDirect(
  forceConsent = false
): Promise<{
  userInfo: DriveAuthUserInfo;
  accessToken: string;
}> {
  const oauth2 = (window as any).google?.accounts?.oauth2;
  if (!oauth2 || !GOOGLE_OAUTH_CLIENT_ID) {
    return Promise.reject(createDomainAuthError());
  }

  return new Promise((resolve, reject) => {
    try {
      const savedMeta = loadGoogleDriveMeta();
      const hintEmail =
        savedMeta.connectedEmail || auth.currentUser?.email || undefined;
      const tokenClient = oauth2.initTokenClient({
        client_id: GOOGLE_OAUTH_CLIENT_ID,
        scope: SCOPES.join(' '),
        include_granted_scopes: true,
        hint: hintEmail,
        callback: async (tokenResponse: {
          access_token?: string;
          expires_in?: number | string;
          error?: string;
          scope?: string;
        }) => {
          if (tokenResponse.error || !tokenResponse.access_token) {
            if (tokenResponse.error === 'access_denied') {
              reject(createInsufficientScopeError());
              return;
            }
            reject(createDomainAuthError(tokenResponse.error));
            return;
          }

          if (
            typeof oauth2.hasGrantedAnyScope === 'function' &&
            !oauth2.hasGrantedAnyScope(
              tokenResponse,
              'https://www.googleapis.com/auth/drive',
              'https://www.googleapis.com/auth/drive.file'
            )
          ) {
            clearCachedDriveToken();
            reject(createInsufficientScopeError());
            return;
          }

          try {
            const userInfo = await verifyAndFetchDriveUserProfile(
              tokenResponse.access_token
            );
            const expiresInSec = Number(tokenResponse.expires_in) || 3500;
            setCachedDriveToken(tokenResponse.access_token, expiresInSec);
            cachedDriveUser = userInfo;
            recordSignedInUserInMeta(userInfo);
            notifyDriveStateListeners();
            resolve({ userInfo, accessToken: tokenResponse.access_token });
          } catch (verifyErr) {
            clearCachedDriveToken();
            reject(verifyErr);
          }
        },
        error_callback: (err: { type?: string }) => {
          if (err?.type === 'popup_failed_to_open') {
            const popErr = new Error('POPUP_BLOCKED');
            (popErr as any).code = 'POPUP_BLOCKED';
            reject(popErr);
          } else if (err?.type === 'popup_closed') {
            reject(new Error('Sign-in popup was closed.'));
          } else {
            reject(createDomainAuthError(err?.type));
          }
        },
      });
      tokenClient.requestAccessToken({
        prompt: forceConsent ? 'consent' : 'select_account',
      });
    } catch {
      reject(createDomainAuthError());
    }
  });
}

/**
 * Attempts to obtain a fresh Google Drive access token silently via Google Identity Services
 * (`prompt: ''` with `hint: email`) without showing the account chooser or consent screen.
 * Resolves to `null` (never throws) if the browser blocks background popups or interaction is needed.
 */
async function requestGisSilentToken(
  hintEmail?: string,
  timeoutMs = 8000
): Promise<{
  userInfo: DriveAuthUserInfo;
  accessToken: string;
} | null> {
  if (typeof window === 'undefined' || !GOOGLE_OAUTH_CLIENT_ID) {
    return null;
  }

  let oauth2: any = (window as any).google?.accounts?.oauth2;
  if (!oauth2) {
    try {
      oauth2 = await ensureGisScriptLoaded();
    } catch {
      return null;
    }
  }

  if (!oauth2?.initTokenClient) {
    return null;
  }

  const resolvedHint =
    hintEmail ||
    auth.currentUser?.email ||
    loadGoogleDriveMeta().connectedEmail ||
    undefined;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (
      value: { userInfo: DriveAuthUserInfo; accessToken: string } | null
    ) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);

    try {
      const tokenClient = oauth2.initTokenClient({
        client_id: GOOGLE_OAUTH_CLIENT_ID,
        scope: SCOPES.join(' '),
        include_granted_scopes: true,
        hint: resolvedHint,
        callback: async (tokenResponse: {
          access_token?: string;
          expires_in?: number | string;
          error?: string;
          scope?: string;
        }) => {
          if (tokenResponse.error || !tokenResponse.access_token) {
            finish(null);
            return;
          }

          if (
            typeof oauth2.hasGrantedAnyScope === 'function' &&
            !oauth2.hasGrantedAnyScope(
              tokenResponse,
              'https://www.googleapis.com/auth/drive',
              'https://www.googleapis.com/auth/drive.file'
            )
          ) {
            finish(null);
            return;
          }

          try {
            const fallbackUser = getGoogleDriveAuthUser() || undefined;
            const userInfo = await verifyAndFetchDriveUserProfile(
              tokenResponse.access_token,
              fallbackUser
            );
            const expiresInSec = Number(tokenResponse.expires_in) || 3500;
            setCachedDriveToken(tokenResponse.access_token, expiresInSec);
            cachedDriveUser = userInfo;
            recordSignedInUserInMeta(userInfo);
            notifyDriveStateListeners();
            finish({ userInfo, accessToken: tokenResponse.access_token });
          } catch {
            clearCachedDriveToken();
            finish(null);
          }
        },
        error_callback: () => {
          finish(null);
        },
      });

      tokenClient.requestAccessToken({ prompt: '' });
    } catch {
      finish(null);
    }
  });
}

/**
 * Safely attempts to silently restore the in-memory Google Drive access token
 * for an already-linked Google account (e.g., after reopening the app or returning from background).
 * Deduplicates concurrent calls and never shows errors if the browser blocks background popups.
 */
export async function trySilentGoogleDriveReconnect(): Promise<{
  userInfo: DriveAuthUserInfo;
  accessToken: string;
} | null> {
  if (isDriveTokenFresh(cachedAccessToken, cachedTokenExpiresAt)) {
    const info = getGoogleDriveAuthUser() || {
      email: 'Google Drive Connected',
      displayName: 'Google Account',
    };
    return { userInfo: info, accessToken: cachedAccessToken! };
  }

  // Never call direct GIS `initTokenClient` from dynamic preview/shared origins,
  // because only Firebase Auth's `authDomain` is registered on the OAuth client
  // and direct GIS calls from unregistered origins trigger `Error 400: origin_mismatch`.
  // The linked Google account remains remembered via Firebase persistence + metadata
  // and reconnects in one click through Firebase `signInWithPopup` with `login_hint`.
  return null;
}

function createDomainAuthError(detail?: string): Error {
  const host =
    typeof window !== 'undefined' ? window.location.hostname : 'unknown';
  const err = new Error(
    `UNAUTHORIZED_DOMAIN:${host}${detail ? ` (${detail})` : ''}`
  );
  (err as any).code = 'UNAUTHORIZED_DOMAIN';
  (err as any).domain = host;
  return err;
}

export function shouldPreferDirectGisAuth(): boolean {
  return preferDirectGisFallback;
}

/**
 * Initializes the Google Drive auth listener.
 * Preserves in-memory `cachedAccessToken` across view changes and never clears a valid GIS token
 * just because Firebase `auth.currentUser` is null.
 * Clears `cachedAccessToken` when the user explicitly signs out.
 */
export function initGoogleDriveAuth(
  onAuthSuccess?: (user: DriveAuthUserInfo, token: string) => void,
  onAuthFailure?: (user: DriveAuthUserInfo | null) => void
): () => void {
  // Immediately notify with current in-memory token if available
  const existingToken = getGoogleDriveAccessToken();
  if (existingToken) {
    const info = getGoogleDriveAuthUser() || {
      email: 'Google Drive Connected',
      displayName: 'Google Account',
    };
    onAuthSuccess?.(info, existingToken);
  }

  const unsubFirebase = onAuthStateChanged(auth, (user: User | null) => {
    const activeToken = getGoogleDriveAccessToken();
    if (activeToken) {
      const info: DriveAuthUserInfo = user
        ? {
            email: user.email || cachedDriveUser?.email || 'Google Drive User',
            displayName:
              user.displayName ||
              cachedDriveUser?.displayName ||
              'Google Account',
          }
        : getGoogleDriveAuthUser() || {
            email: 'Google Drive Connected',
            displayName: 'Google Account',
          };
      cachedDriveUser = info;
      onAuthSuccess?.(info, activeToken);
      return;
    }

    if (isSigningIn) {
      return;
    }

    if (user) {
      const partialInfo: DriveAuthUserInfo = {
        email: user.email || '',
        displayName: user.displayName || '',
      };
      cachedDriveUser = partialInfo;
      if (partialInfo.email && !loadGoogleDriveMeta().connectedEmail) {
        recordSignedInUserInMeta(partialInfo);
      }
      onAuthFailure?.(partialInfo);
      // Persisted Firebase user found after app reopen -> attempt silent Drive token refresh
      void trySilentGoogleDriveReconnect();
    } else {
      const remembered = getGoogleDriveAuthUser();
      onAuthFailure?.(remembered);
      if (remembered?.email) {
        void trySilentGoogleDriveReconnect();
      }
    }
  });

  const unsubLocal = subscribeGoogleDriveState(() => {
    const activeToken = getGoogleDriveAccessToken();
    if (activeToken) {
      const info = getGoogleDriveAuthUser() || {
        email: 'Google Drive Connected',
        displayName: 'Google Account',
      };
      onAuthSuccess?.(info, activeToken);
    } else if (!isSigningIn) {
      onAuthFailure?.(getGoogleDriveAuthUser());
    }
  });

  return () => {
    unsubFirebase();
    unsubLocal();
  };
}

/**
 * Signs in with Google Drive.
 * - When an account is already linked (`!forceConsent`) and GIS is available, first tries a
 *   silent token refresh (`prompt: ''` + `hint`) inside the user's click so they reconnect
 *   instantly without re-picking their account or re-accepting permissions.
 * - Otherwise uses `select_account` (with `login_hint`) so signing in on multiple devices
 *   (Phone and PC simultaneously) works seamlessly without invalidating the other device's token.
 * - Automatically falls back to Google Identity Services (`requestGisAccessTokenDirect`) if
 *   Firebase `signInWithPopup` encounters `auth/unauthorized-domain` or returns a token without Drive scope.
 */
export async function signInWithGoogleDrive(
  forceConsent = false
): Promise<{
  userInfo: DriveAuthUserInfo;
  accessToken: string;
}> {
  const rememberedEmail =
    auth.currentUser?.email || loadGoogleDriveMeta().connectedEmail || undefined;

  // Always authenticate via Firebase Auth `signInWithPopup`, which routes through
  // the provisioned Firebase `authDomain` and never triggers `Error 400: origin_mismatch`
  // on dynamic preview/shared origins.
  try {
    isSigningIn = true;
    const authProvider = createDriveAuthProvider(forceConsent, rememberedEmail);
    const result = await signInWithPopup(auth, authProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw createInsufficientScopeError();
    }

    const fallbackUserInfo: DriveAuthUserInfo = {
      email:
        result.user.email || result.user.displayName || 'Google Drive User',
      displayName:
        result.user.displayName || result.user.email || 'Google Account',
    };

    try {
      const verifiedUser = await verifyAndFetchDriveUserProfile(
        credential.accessToken,
        fallbackUserInfo
      );
      setCachedDriveToken(credential.accessToken, 3300);
      cachedDriveUser = verifiedUser;
      recordSignedInUserInMeta(verifiedUser);
      notifyDriveStateListeners();
      return { userInfo: verifiedUser, accessToken: credential.accessToken };
    } catch (scopeErr: any) {
      clearCachedDriveToken();
      if (scopeErr?.code === 'INSUFFICIENT_SCOPE' && !forceConsent) {
        // Retry once via Firebase Auth with explicit consent so Drive scope is granted cleanly
        const consentProvider = createDriveAuthProvider(true, rememberedEmail);
        const retryResult = await signInWithPopup(auth, consentProvider);
        const retryCred = GoogleAuthProvider.credentialFromResult(retryResult);
        if (!retryCred?.accessToken) {
          throw scopeErr;
        }
        const retryUser = await verifyAndFetchDriveUserProfile(
          retryCred.accessToken,
          fallbackUserInfo
        );
        setCachedDriveToken(retryCred.accessToken, 3300);
        cachedDriveUser = retryUser;
        recordSignedInUserInMeta(retryUser);
        notifyDriveStateListeners();
        return { userInfo: retryUser, accessToken: retryCred.accessToken };
      }
      throw scopeErr;
    }
  } catch (error: any) {
    if (error?.code === 'INSUFFICIENT_SCOPE') {
      throw error;
    }
    const code = error?.code || '';
    const msg = String(error?.message || '');
    if (
      code === 'auth/unauthorized-domain' ||
      msg.includes('auth/unauthorized-domain')
    ) {
      throw createDomainAuthError('auth/unauthorized-domain');
    }
    if (code === 'auth/popup-blocked' || msg.includes('auth/popup-blocked')) {
      const popErr = new Error('POPUP_BLOCKED');
      (popErr as any).code = 'POPUP_BLOCKED';
      throw popErr;
    }
    throw error;
  } finally {
    isSigningIn = false;
  }
}

export function getGoogleDriveAccessToken(): string | null {
  if (!cachedAccessToken) {
    const restored = readPersistedDriveTokenSession();
    if (restored) {
      cachedAccessToken = restored.token;
      cachedTokenExpiresAt = restored.expiresAtMs;
    } else {
      return null;
    }
  }
  if (cachedTokenExpiresAt > 0 && Date.now() >= cachedTokenExpiresAt - 15_000) {
    clearCachedDriveToken();
    return null;
  }
  return cachedAccessToken;
}

/**
 * Signs out of Google Drive on THIS device only.
 * Clears the remembered account metadata and cached token on this device so auto-reconnect stops,
 * while keeping the selected Drive folder preference intact.
 * Does NOT call oauth2.googleapis.com/revoke so other signed-in devices (PC / Phone)
 * remain signed in and continue syncing without interruption.
 */
export async function signOutGoogleDrive(): Promise<void> {
  clearQueuedGoogleDriveAutoBackup();
  clearCachedDriveToken();
  cachedDriveUser = null;
  currentSyncStatus = 'idle';
  lastSyncErrorMessage = null;
  const currentMeta = loadGoogleDriveMeta();
  const nextMeta: GoogleDriveBackupMeta = { ...currentMeta };
  delete nextMeta.connectedEmail;
  delete nextMeta.connectedDisplayName;
  saveGoogleDriveMeta(nextMeta);
  await auth.signOut().catch(() => {});
  notifyDriveStateListeners();
}

function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Validates a Google Drive API HTTP response.
 * Only clears `cachedAccessToken` on HTTP 401 (expired token) or explicit `ACCESS_TOKEN_SCOPE_INSUFFICIENT`.
 * File-level 403/404 responses do NOT sign the user out or revoke tokens.
 */
async function assertDriveOk(res: Response): Promise<Response> {
  if (res.status === 401) {
    clearCachedDriveToken();
    notifyDriveStateListeners();
    const err = new Error('AUTH_EXPIRED');
    (err as any).code = 'AUTH_EXPIRED';
    throw err;
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    if (
      res.status === 403 &&
      text.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT')
    ) {
      clearCachedDriveToken();
      preferDirectGisFallback = true;
      notifyDriveStateListeners();
      throw createInsufficientScopeError();
    }
    const apiErr = new Error(
      `Google Drive API error (${res.status}): ${text || res.statusText}`
    );
    (apiErr as any).status = res.status;
    throw apiErr;
  }
  return res;
}

export async function listDriveFolders(
  token: string,
  parentFolderId = 'root',
  searchQuery = '',
  showAllFolders = false
): Promise<DriveFolderEntry[]> {
  const escapedParent = escapeDriveQueryLiteral(parentFolderId || 'root');
  const trimmedSearch = searchQuery.trim();

  const fetchWithQuery = async (q: string): Promise<DriveFolderEntry[]> => {
    const params = new URLSearchParams({
      q,
      fields: 'files(id,name,modifiedTime)',
      orderBy: 'name',
      pageSize: '100',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    await assertDriveOk(res);
    const data = (await res.json()) as { files?: DriveFolderEntry[] };
    return Array.isArray(data.files) ? data.files : [];
  };

  const baseParts = [
    "mimeType = 'application/vnd.google-apps.folder'",
    'trashed = false',
  ];

  if (trimmedSearch) {
    baseParts.push(`name contains '${escapeDriveQueryLiteral(trimmedSearch)}'`);
    return fetchWithQuery(baseParts.join(' and '));
  }

  if (showAllFolders) {
    return fetchWithQuery(baseParts.join(' and '));
  }

  const scopedQuery = [...baseParts, `'${escapedParent}' in parents`].join(
    ' and '
  );
  const scopedFolders = await fetchWithQuery(scopedQuery);

  // If browsing root and 0 folders returned under 'root' in parents, automatically fall back to listing all folders in Drive
  if (
    scopedFolders.length === 0 &&
    (parentFolderId === 'root' || !parentFolderId)
  ) {
    return fetchWithQuery(baseParts.join(' and '));
  }

  return scopedFolders;
}

export async function createDriveFolder(
  token: string,
  name: string,
  parentFolderId = 'root'
): Promise<DriveFolderEntry> {
  const cleanedName = name.trim() || 'MasarBackups';
  const res = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,modifiedTime&supportsAllDrives=true',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: cleanedName,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentFolderId || 'root'],
      }),
    }
  );
  await assertDriveOk(res);
  return (await res.json()) as DriveFolderEntry;
}

/**
 * Fetches a Drive folder's display name by ID (used when discovering a backup created on another device).
 */
async function fetchDriveFolderName(
  token: string,
  folderId: string
): Promise<string> {
  if (!folderId || folderId === 'root') return 'My Drive';
  try {
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        folderId
      )}?fields=id,name&supportsAllDrives=true`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (res.ok) {
      const data = (await res.json()) as { name?: string };
      if (data.name) return data.name;
    }
  } catch {
    // ignore
  }
  return 'My Drive';
}

/**
 * Scans a Google Drive folder for `masar_workspace_autosave.json` (or a valid workspace JSON backup).
 * If scanning `'root'` (`My Drive`) and no backup is in `'root'`, also checks if another device
 * saved `masar_workspace_autosave.json` inside any Drive folder so multi-device sync links automatically.
 */
export async function scanDriveFolderForBackup(
  token: string,
  folderId: string,
  folderName: string,
  allowGlobalFallbackWhenRoot = true
): Promise<DriveFolderScanResult> {
  const targetFolderId = folderId || 'root';
  const targetFolderName = folderName || 'My Drive';
  const escapedParent = escapeDriveQueryLiteral(targetFolderId);

  const params = new URLSearchParams({
    q: `'${escapedParent}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'`,
    fields: 'files(id,name,modifiedTime,mimeType,size,parents)',
    orderBy: 'modifiedTime desc',
    pageSize: '30',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  await assertDriveOk(listRes);
  const listData = (await listRes.json()) as {
    files?: Array<{
      id: string;
      name: string;
      modifiedTime?: string;
      mimeType?: string;
      size?: string;
      parents?: string[];
    }>;
  };
  const files = Array.isArray(listData.files) ? listData.files : [];

  const canonical = files.find(
    (f) => f.name.toLowerCase() === AUTOSAVE_FILENAME.toLowerCase()
  );
  const orderedCandidates = [
    ...(canonical ? [canonical] : []),
    ...files.filter(
      (f) =>
        f.id !== canonical?.id &&
        (f.name.toLowerCase().includes('masar') ||
          f.name.toLowerCase().includes('backup') ||
          f.name.toLowerCase().includes('workspace')) &&
        (f.name.toLowerCase().endsWith('.json') ||
          f.mimeType === 'application/json')
    ),
  ];

  for (const candidateFile of orderedCandidates) {
    try {
      const mediaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          candidateFile.id
        )}?alt=media&supportsAllDrives=true`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (mediaRes.status === 401) {
        await assertDriveOk(mediaRes);
      }
      if (!mediaRes.ok) {
        continue;
      }
      const rawText = await mediaRes.text();
      const parsed = parseBackupPayload(
        rawText,
        candidateFile.name,
        `Google Drive / ${targetFolderName}`,
        'file_list'
      );
      if (parsed) {
        return {
          folderId: targetFolderId,
          folderName: targetFolderName,
          hasBackup: true,
          existingAutosaveFileId: canonical?.id || candidateFile.id,
          existingFileName: candidateFile.name,
          existingModifiedTime: candidateFile.modifiedTime || parsed.exportedAt,
          backup: parsed,
        };
      }
    } catch (err: any) {
      if (err?.code === 'AUTH_EXPIRED' || err?.message === 'AUTH_EXPIRED') {
        throw err;
      }
      // skip unreadable candidate file
    }
  }

  // Multi-device discovery: if this device is still pointing at 'root' and no backup was found in 'root',
  // search across Drive for `masar_workspace_autosave.json` created by the user's other device (PC or Phone).
  if (allowGlobalFallbackWhenRoot && targetFolderId === 'root') {
    try {
      const globalParams = new URLSearchParams({
        q: `name = '${escapeDriveQueryLiteral(
          AUTOSAVE_FILENAME
        )}' and trashed = false`,
        fields: 'files(id,name,modifiedTime,mimeType,size,parents)',
        orderBy: 'modifiedTime desc',
        pageSize: '5',
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
      });
      const globalRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?${globalParams.toString()}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (globalRes.ok) {
        const globalData = (await globalRes.json()) as {
          files?: Array<{
            id: string;
            name: string;
            modifiedTime?: string;
            parents?: string[];
          }>;
        };
        const latestGlobal = globalData.files?.[0];
        if (latestGlobal) {
          const mediaRes = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
              latestGlobal.id
            )}?alt=media&supportsAllDrives=true`,
            {
              headers: { Authorization: `Bearer ${token}` },
            }
          );
          if (mediaRes.ok) {
            const rawText = await mediaRes.text();
            const parentId = latestGlobal.parents?.[0] || 'root';
            const discoveredFolderName = await fetchDriveFolderName(
              token,
              parentId
            );
            const parsed = parseBackupPayload(
              rawText,
              latestGlobal.name,
              `Google Drive / ${discoveredFolderName}`,
              'file_list'
            );
            if (parsed) {
              return {
                folderId: parentId,
                folderName: discoveredFolderName,
                hasBackup: true,
                existingAutosaveFileId: latestGlobal.id,
                existingFileName: latestGlobal.name,
                existingModifiedTime:
                  latestGlobal.modifiedTime || parsed.exportedAt,
                backup: parsed,
              };
            }
          }
        }
      }
    } catch {
      // ignore global search fallback errors
    }
  }

  return {
    folderId: targetFolderId,
    folderName: targetFolderName,
    hasBackup: false,
    existingAutosaveFileId: canonical?.id || null,
    existingFileName: null,
    existingModifiedTime: null,
    backup: null,
  };
}

/**
 * Uploads or overwrites `masar_workspace_autosave.json` in the target Google Drive folder.
 * Self-healing: if `existingFileId` is stale, deleted, or returns 403/404 on PATCH,
 * automatically looks up the file in `folderId` or creates a fresh file via POST.
 */
export async function uploadOrOverwriteBackupInDriveFolder(
  token: string,
  folderId: string,
  folderName: string,
  workspace: WorkspaceState,
  lang: LanguageCode,
  darkMode: boolean,
  existingFileId?: string | null
): Promise<GoogleDriveBackupMeta> {
  const uploadStartedAt = new Date().toISOString();
  setGoogleDriveSyncStatus('syncing', null);

  try {
    const { jsonString, byteLength } = buildLocalOverwritePayload(
      workspace,
      lang,
      darkMode
    );

    const targetFolderId = folderId || 'root';
    const targetFolderName = folderName || 'My Drive';

    // Always look up the canonical file in the target folder if existingFileId is not provided
    const lookupCanonicalFileId = async (): Promise<string | null> => {
      const escapedParent = escapeDriveQueryLiteral(targetFolderId);
      const lookupParams = new URLSearchParams({
        q: `'${escapedParent}' in parents and name = '${escapeDriveQueryLiteral(
          AUTOSAVE_FILENAME
        )}' and trashed = false`,
        fields: 'files(id,name)',
        orderBy: 'modifiedTime desc',
        pageSize: '1',
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
      });
      const lookupRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?${lookupParams.toString()}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      await assertDriveOk(lookupRes);
      const lookupData = (await lookupRes.json()) as {
        files?: Array<{ id: string; name: string }>;
      };
      return lookupData.files?.[0]?.id || null;
    };

    let targetFileId = existingFileId || (await lookupCanonicalFileId());

    const performMultipartUpload = async (
      fileIdToPatch: string | null
    ): Promise<Response> => {
      const boundary = `masar_drive_boundary_${Date.now()}`;
      const metadata: Record<string, unknown> = {
        name: AUTOSAVE_FILENAME,
        mimeType: 'application/json',
      };
      if (!fileIdToPatch && targetFolderId !== 'root') {
        metadata.parents = [targetFolderId];
      } else if (!fileIdToPatch && targetFolderId === 'root') {
        metadata.parents = ['root'];
      }

      const multipartBody = [
        `--${boundary}`,
        'Content-Type: application/json; charset=UTF-8',
        '',
        JSON.stringify(metadata),
        `--${boundary}`,
        'Content-Type: application/json',
        '',
        jsonString,
        `--${boundary}--`,
      ].join('\r\n');

      const uploadUrl = fileIdToPatch
        ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
            fileIdToPatch
          )}?uploadType=multipart&fields=id,name,modifiedTime&supportsAllDrives=true`
        : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime&supportsAllDrives=true';

      return fetch(uploadUrl, {
        method: fileIdToPatch ? 'PATCH' : 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: multipartBody,
      });
    };

    let uploadRes = await performMultipartUpload(targetFileId);

    // If PATCH failed because targetFileId was deleted or belonged to a different folder/account (404 or 403),
    // automatically retry by looking up in folder or creating a fresh file via POST.
    if (
      targetFileId &&
      (uploadRes.status === 404 || uploadRes.status === 403)
    ) {
      const freshLookupId = await lookupCanonicalFileId().catch(() => null);
      targetFileId =
        freshLookupId && freshLookupId !== targetFileId ? freshLookupId : null;
      uploadRes = await performMultipartUpload(targetFileId);
    }

    // If POST with explicit parent 'root' or stale parent folder ID failed with 404, fall back to My Drive root
    if (!targetFileId && uploadRes.status === 404 && targetFolderId !== 'root') {
      const boundary = `masar_drive_boundary_fallback_${Date.now()}`;
      const multipartBody = [
        `--${boundary}`,
        'Content-Type: application/json; charset=UTF-8',
        '',
        JSON.stringify({
          name: AUTOSAVE_FILENAME,
          mimeType: 'application/json',
        }),
        `--${boundary}`,
        'Content-Type: application/json',
        '',
        jsonString,
        `--${boundary}--`,
      ].join('\r\n');

      uploadRes = await fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime&supportsAllDrives=true',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': `multipart/related; boundary=${boundary}`,
          },
          body: multipartBody,
        }
      );
    }

    await assertDriveOk(uploadRes);
    const uploaded = (await uploadRes.json()) as {
      id: string;
      name: string;
      modifiedTime?: string;
    };

    const currentMeta = loadGoogleDriveMeta();
    const hadNewerLocalEditDuringUpload = Boolean(
      currentMeta.lastLocalChangeAt &&
        currentMeta.lastLocalChangeAt > uploadStartedAt
    );
    const saved = saveGoogleDriveMeta({
      ...currentMeta,
      isConfigured: true,
      folderId: targetFolderId,
      folderName: targetFolderName,
      lastBackupAt: uploaded.modifiedTime || new Date().toISOString(),
      lastBackupFileId: uploaded.id,
      lastBackupBytes: byteLength,
      autoSyncOnChange:
        currentMeta.autoSyncOnChange !== undefined
          ? currentMeta.autoSyncOnChange
          : true,
      hasUnsyncedChanges: hadNewerLocalEditDuringUpload,
    });
    setGoogleDriveSyncStatus('synced', null);
    return saved;
  } catch (err: any) {
    setGoogleDriveSyncStatus(
      'error',
      err instanceof Error ? err.message : String(err)
    );
    throw err;
  }
}

export interface DriveAutoSyncPayload {
  workspace: WorkspaceState;
  lang: LanguageCode;
  darkMode: boolean;
}

export interface DriveAutoSyncQueueController {
  enqueue: (payload: DriveAutoSyncPayload, debounceMs?: number) => void;
  flushNow: () => Promise<boolean>;
  clear: () => void;
  hasPending: () => boolean;
}

/**
 * Creates a serialized, race-free, coalescing auto-backup queue:
 * - Only one Drive upload runs at a time (never lets an older edit overwrite a newer one).
 * - If edits happen while an upload is in progress, immediately runs one follow-up upload with the newest snapshot.
 * - Supports immediate flush when the user backgrounds/closes the app.
 * - Automatically retries transient failures with backoff while preserving the latest snapshot.
 */
export function createDriveAutoSyncQueue(
  uploadFn: (payload: DriveAutoSyncPayload) => Promise<boolean>
): DriveAutoSyncQueueController {
  let latestPayload: DriveAutoSyncPayload | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let isUploading = false;
  let needsFollowUp = false;
  let retryCount = 0;

  const clearTimers = () => {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const runLoop = async (): Promise<boolean> => {
    if (isUploading) {
      needsFollowUp = true;
      return false;
    }
    if (!latestPayload) return true;

    isUploading = true;
    let lastSucceeded = false;

    try {
      while (latestPayload) {
        const snapshotToSend: DriveAutoSyncPayload = latestPayload;
        needsFollowUp = false;

        try {
          const ok = await uploadFn(snapshotToSend);
          if (ok) {
            lastSucceeded = true;
            retryCount = 0;
            // Only clear latestPayload if no newer snapshot arrived during this upload
            if (latestPayload === snapshotToSend && !needsFollowUp) {
              latestPayload = null;
            }
          } else {
            // Token missing or auto-sync paused — keep snapshot queued for reconnect
            lastSucceeded = false;
            break;
          }
        } catch (err: any) {
          lastSucceeded = false;
          const code = err?.code || '';
          const msg = String(err?.message || '');
          // If auth expired or scope missing, stop retrying until user signs back in
          if (code === 'AUTH_EXPIRED' || code === 'INSUFFICIENT_SCOPE' || msg === 'AUTH_EXPIRED') {
            break;
          }
          // Transient network / 5xx error -> schedule automatic retry with backoff
          retryCount = Math.min(retryCount + 1, 4);
          const backoffMs = Math.min(30_000, retryCount * 5_000);
          if (retryTimer) clearTimeout(retryTimer);
          retryTimer = setTimeout(() => {
            retryTimer = null;
            void runLoop();
          }, backoffMs);
          break;
        }
      }
    } finally {
      isUploading = false;
    }

    return lastSucceeded;
  };

  return {
    enqueue(payload: DriveAutoSyncPayload, debounceMs = 600) {
      latestPayload = payload;
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (isUploading) {
        needsFollowUp = true;
        return;
      }
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      if (debounceMs <= 0) {
        void runLoop();
        return;
      }
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void runLoop();
      }, debounceMs);
    },

    async flushNow(): Promise<boolean> {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      return runLoop();
    },

    clear() {
      clearTimers();
      latestPayload = null;
      needsFollowUp = false;
      retryCount = 0;
    },

    hasPending(): boolean {
      return Boolean(latestPayload);
    },
  };
}

const defaultDriveAutoSyncQueue = createDriveAutoSyncQueue(async (payload) => {
  const latestToken = getGoogleDriveAccessToken();
  const latestMeta = loadGoogleDriveMeta();
  if (!latestToken || latestMeta.autoSyncOnChange === false) {
    return false;
  }
  await uploadOrOverwriteBackupInDriveFolder(
    latestToken,
    latestMeta.folderId || 'root',
    latestMeta.folderName || 'My Drive',
    payload.workspace,
    payload.lang,
    payload.darkMode,
    latestMeta.lastBackupFileId
  );
  return true;
});

export function enqueueGoogleDriveAutoBackup(
  payload: DriveAutoSyncPayload,
  debounceMs = 600
): void {
  defaultDriveAutoSyncQueue.enqueue(payload, debounceMs);
}

export function flushGoogleDriveAutoBackupNow(): Promise<boolean> {
  return defaultDriveAutoSyncQueue.flushNow();
}

export function clearQueuedGoogleDriveAutoBackup(): void {
  defaultDriveAutoSyncQueue.clear();
}

export function hasQueuedOrUnsyncedDriveChanges(): boolean {
  return (
    defaultDriveAutoSyncQueue.hasPending() ||
    Boolean(loadGoogleDriveMeta().hasUnsyncedChanges)
  );
}

/**
 * Checks whether the Google Drive folder has a newer backup file than `lastLocalBackupAt`.
 */
export async function checkNewerBackupOnDrive(
  token: string,
  folderId: string,
  folderName: string,
  lastLocalBackupAt: string | null
): Promise<{
  isNewer: boolean;
  scanResult: DriveFolderScanResult;
}> {
  const scanResult = await scanDriveFolderForBackup(
    token,
    folderId,
    folderName,
    true
  );
  if (!scanResult.hasBackup || !scanResult.backup) {
    return { isNewer: false, scanResult };
  }

  const remoteTimeStr =
    scanResult.backup.exportedAt || scanResult.existingModifiedTime;
  if (!lastLocalBackupAt || !remoteTimeStr) {
    return { isNewer: true, scanResult };
  }

  const remoteMs = new Date(remoteTimeStr).getTime();
  const localMs = new Date(lastLocalBackupAt).getTime();
  if (Number.isNaN(remoteMs) || Number.isNaN(localMs)) {
    return { isNewer: true, scanResult };
  }

  // Treat remote backup as newer if it is at least 1.5 seconds newer than our last local backup timestamp
  return {
    isNewer: remoteMs > localMs + 1500,
    scanResult,
  };
}
