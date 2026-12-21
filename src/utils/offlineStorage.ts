import { LanguageCode, PdfBrandingProfile, WorkspaceState } from '../types/task';
import { SEED_FOLDERS, SEED_PROJECTS, SEED_TASKS } from '../data/seedTasks';

export const WORKSPACE_STORAGE_KEY = 'kinetix_workspace_offline_v3';
export const STORAGE_KEY = WORKSPACE_STORAGE_KEY;
export const SYNC_META_KEY = 'kinetix_tasks_sync_meta_v3';
export const LANG_STORAGE_KEY = 'kinetix_tasks_lang_v1';
export const THEME_STORAGE_KEY = 'kinetix_tasks_theme_v1';

const WORKSPACE_IDB_NAME = 'masar_workspace_storage_db_v1';
const WORKSPACE_IDB_STORE = 'workspace_snapshots';
const WORKSPACE_IDB_CURRENT_KEY = 'current_workspace';

export interface OfflineSyncMeta {
  lastSyncedAt: string;
  revisionCount: number;
  storageBytes: number;
  simulatedOffline: boolean;
  storedInIndexedDb?: boolean;
}

export interface PersistedWorkspaceSnapshot {
  workspace: WorkspaceState;
  meta: OfflineSyncMeta;
}

export function getDefaultWorkspaceState(): WorkspaceState {
  return {
    folders: SEED_FOLDERS,
    projects: SEED_PROJECTS,
    tasks: SEED_TASKS,
    trash: [],
    notifications: [],
  };
}

function normalizeWorkspaceSnapshot(
  raw: Partial<WorkspaceState> | null | undefined
): WorkspaceState | null {
  if (
    !raw ||
    !Array.isArray(raw.folders) ||
    !Array.isArray(raw.projects) ||
    !Array.isArray(raw.tasks)
  ) {
    return null;
  }
  return {
    folders: raw.folders,
    projects: raw.projects,
    tasks: raw.tasks,
    trash: Array.isArray(raw.trash) ? raw.trash : [],
    notifications: Array.isArray(raw.notifications) ? raw.notifications : [],
    templates: Array.isArray(raw.templates) ? raw.templates : undefined,
  };
}

function openWorkspaceIndexedDB(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window) || !window.indexedDB) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(WORKSPACE_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(WORKSPACE_IDB_STORE)) {
          db.createObjectStore(WORKSPACE_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

// Serialized write chain so rapid workspace edits never overwrite newer snapshots in IndexedDB
let idbWriteQueue: Promise<boolean> = Promise.resolve(true);

export function saveWorkspaceToIndexedDB(
  state: WorkspaceState,
  meta: OfflineSyncMeta
): Promise<boolean> {
  const snapshot: PersistedWorkspaceSnapshot = {
    workspace: state,
    meta,
  };
  const nextWrite = idbWriteQueue
    .catch(() => false)
    .then(async () => {
      const db = await openWorkspaceIndexedDB();
      if (!db) return false;
      return new Promise<boolean>((resolve) => {
        try {
          const tx = db.transaction(WORKSPACE_IDB_STORE, 'readwrite');
          tx.objectStore(WORKSPACE_IDB_STORE).put(
            snapshot,
            WORKSPACE_IDB_CURRENT_KEY
          );
          tx.oncomplete = () => {
            db.close();
            resolve(true);
          };
          tx.onerror = () => {
            db.close();
            resolve(false);
          };
          tx.onabort = () => {
            db.close();
            resolve(false);
          };
        } catch {
          try {
            db.close();
          } catch {
            // ignore
          }
          resolve(false);
        }
      });
    });
  idbWriteQueue = nextWrite;
  return nextWrite;
}

export async function loadWorkspaceFromIndexedDB(): Promise<PersistedWorkspaceSnapshot | null> {
  const db = await openWorkspaceIndexedDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(WORKSPACE_IDB_STORE, 'readonly');
      const req = tx
        .objectStore(WORKSPACE_IDB_STORE)
        .get(WORKSPACE_IDB_CURRENT_KEY);
      req.onsuccess = () => {
        db.close();
        const result = req.result as Partial<PersistedWorkspaceSnapshot> | undefined;
        const normalized = normalizeWorkspaceSnapshot(result?.workspace);
        if (!normalized) {
          resolve(null);
          return;
        }
        const meta: OfflineSyncMeta = {
          lastSyncedAt:
            typeof result?.meta?.lastSyncedAt === 'string'
              ? result.meta.lastSyncedAt
              : new Date().toISOString(),
          revisionCount:
            typeof result?.meta?.revisionCount === 'number'
              ? result.meta.revisionCount
              : 1,
          storageBytes:
            typeof result?.meta?.storageBytes === 'number'
              ? result.meta.storageBytes
              : 0,
          simulatedOffline: Boolean(result?.meta?.simulatedOffline),
          storedInIndexedDb: true,
        };
        resolve({ workspace: normalized, meta });
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve(null);
    }
  });
}

/**
 * Asks the browser (Chrome/Safari/PWA) to mark origin storage as persistent
 * so mobile OS storage pressure does not evict IndexedDB data & files.
 */
export async function requestPersistentBrowserStorage(): Promise<boolean> {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.persist === 'function'
    ) {
      return await navigator.storage.persist();
    }
  } catch {
    // ignore unsupported environments
  }
  return false;
}

/**
 * Pure selector that chooses the most up-to-date workspace snapshot between
 * synchronous localStorage and full-capacity IndexedDB.
 * Always prefers IndexedDB when localStorage hit its ~5MB quota (`storedInIndexedDb`)
 * or when IndexedDB has a newer revision/timestamp.
 */
export function chooseAuthoritativeWorkspace(
  localCandidate: PersistedWorkspaceSnapshot | null,
  idbCandidate: PersistedWorkspaceSnapshot | null
): {
  source: 'indexeddb' | 'localstorage' | 'none';
  snapshot: PersistedWorkspaceSnapshot | null;
} {
  if (!idbCandidate && !localCandidate) {
    return { source: 'none', snapshot: null };
  }
  if (idbCandidate && !localCandidate) {
    return { source: 'indexeddb', snapshot: idbCandidate };
  }
  if (!idbCandidate && localCandidate) {
    return { source: 'localstorage', snapshot: localCandidate };
  }

  const localSnap = localCandidate!;
  const idbSnap = idbCandidate!;

  // If localStorage overflowed its 5MB quota on a previous save, IndexedDB holds the real full data
  if (localSnap.meta.storedInIndexedDb) {
    return { source: 'indexeddb', snapshot: idbSnap };
  }

  const idbRev = idbSnap.meta.revisionCount || 0;
  const localRev = localSnap.meta.revisionCount || 0;
  if (idbRev > localRev) {
    return { source: 'indexeddb', snapshot: idbSnap };
  }
  if (localRev > idbRev) {
    return { source: 'localstorage', snapshot: localSnap };
  }

  const idbTime = new Date(idbSnap.meta.lastSyncedAt || 0).getTime() || 0;
  const localTime = new Date(localSnap.meta.lastSyncedAt || 0).getTime() || 0;
  if (idbTime > localTime) {
    return { source: 'indexeddb', snapshot: idbSnap };
  }
  if (localTime > idbTime) {
    return { source: 'localstorage', snapshot: localSnap };
  }

  // Tie-breaker: prefer the snapshot with larger payload (e.g., includes full attachments/files)
  if ((idbSnap.meta.storageBytes || 0) > (localSnap.meta.storageBytes || 0)) {
    return { source: 'indexeddb', snapshot: idbSnap };
  }
  return { source: 'localstorage', snapshot: localSnap };
}

export function loadWorkspaceFromLocalStorage(): WorkspaceState {
  try {
    const raw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) {
      const initial = getDefaultWorkspaceState();
      // Only seed localStorage if there is no IndexedDB overflow pointer already saved
      const existingMetaRaw = window.localStorage.getItem(SYNC_META_KEY);
      if (!existingMetaRaw) {
        try {
          window.localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(initial));
        } catch {
          // ignore quota errors
        }
      }
      return initial;
    }
    const normalizedRaw = raw.replace(/\/src\/assets\/images\//g, './assets/images/');
    const parsed = JSON.parse(normalizedRaw) as Partial<WorkspaceState>;
    const normalized = normalizeWorkspaceSnapshot(parsed);
    if (normalized) {
      return normalized;
    }
    return getDefaultWorkspaceState();
  } catch {
    return getDefaultWorkspaceState();
  }
}

export function saveWorkspaceToLocalStorage(
  state: WorkspaceState,
  prevMeta?: Partial<OfflineSyncMeta>
): OfflineSyncMeta {
  const serialized = JSON.stringify(state);
  const nowIso = new Date().toISOString();
  const byteLength =
    typeof Blob !== 'undefined'
      ? new Blob([serialized]).size
      : Buffer.byteLength(serialized, 'utf8');

  const nextMeta: OfflineSyncMeta = {
    lastSyncedAt: nowIso,
    revisionCount: (prevMeta?.revisionCount ?? 0) + 1,
    storageBytes: byteLength,
    simulatedOffline: prevMeta?.simulatedOffline ?? false,
    storedInIndexedDb: false,
  };

  try {
    window.localStorage.setItem(WORKSPACE_STORAGE_KEY, serialized);
  } catch {
    // Workspace exceeded browser localStorage ~5MB quota (e.g., due to attached files/photos).
    // Mark storedInIndexedDb so reload always hydrates the complete data & files from IndexedDB.
    nextMeta.storedInIndexedDb = true;
  }

  try {
    window.localStorage.setItem(SYNC_META_KEY, JSON.stringify(nextMeta));
  } catch {
    // ignore metadata storage errors
  }

  // Always persist the complete workspace (including all files & photos) to high-capacity IndexedDB
  void saveWorkspaceToIndexedDB(state, nextMeta);

  return nextMeta;
}

export function loadSyncMeta(): OfflineSyncMeta {
  try {
    const raw = window.localStorage.getItem(SYNC_META_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch {
    // ignore
  }
  const serialized = JSON.stringify(getDefaultWorkspaceState());
  return {
    lastSyncedAt: new Date().toISOString(),
    revisionCount: 1,
    storageBytes:
      typeof Blob !== 'undefined'
        ? new Blob([serialized]).size
        : Buffer.byteLength(serialized, 'utf8'),
    simulatedOffline: false,
    storedInIndexedDb: false,
  };
}

export function loadSavedLanguage(): LanguageCode {
  try {
    const raw = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (raw === 'en' || raw === 'ar' || raw === 'he') {
      return raw;
    }
  } catch {
    // ignore
  }
  return 'en';
}

export function saveLanguage(lang: LanguageCode): void {
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // ignore
  }
}

export const APP_PASSWORD_STORAGE_KEY = 'masar_app_password_v1';
export const APP_UNLOCKED_SESSION_KEY = 'masar_app_unlocked_session_v1';
export const DEFAULT_APP_PASSWORD = 'S@120687h';

export function loadSavedTheme(): boolean {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'dark') return true;
    if (raw === 'light') return false;
  } catch {
    // ignore
  }
  return false;
}

export function saveTheme(isDark: boolean): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
  } catch {
    // ignore
  }
}

export function loadAppPassword(): string {
  try {
    const saved = window.localStorage.getItem(APP_PASSWORD_STORAGE_KEY);
    if (saved && saved.trim().length > 0) {
      return saved;
    }
  } catch {
    // ignore
  }
  return DEFAULT_APP_PASSWORD;
}

export function saveAppPassword(newPassword: string): boolean {
  const cleaned = newPassword.trim();
  if (!cleaned) return false;
  try {
    window.localStorage.setItem(APP_PASSWORD_STORAGE_KEY, cleaned);
    return true;
  } catch {
    return false;
  }
}

export function verifyAppPassword(input: string): boolean {
  return input === loadAppPassword();
}

export function isSessionUnlocked(): boolean {
  try {
    if (window.localStorage?.getItem(APP_UNLOCKED_SESSION_KEY) === 'true') {
      return true;
    }
    return window.sessionStorage?.getItem(APP_UNLOCKED_SESSION_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setSessionUnlocked(unlocked: boolean): void {
  try {
    if (unlocked) {
      window.localStorage?.setItem(APP_UNLOCKED_SESSION_KEY, 'true');
      window.sessionStorage?.setItem(APP_UNLOCKED_SESSION_KEY, 'true');
    } else {
      if (typeof window.localStorage?.removeItem === 'function') {
        window.localStorage.removeItem(APP_UNLOCKED_SESSION_KEY);
      } else {
        window.localStorage?.setItem(APP_UNLOCKED_SESSION_KEY, 'false');
      }
      if (typeof window.sessionStorage?.removeItem === 'function') {
        window.sessionStorage.removeItem(APP_UNLOCKED_SESSION_KEY);
      } else {
        window.sessionStorage?.setItem(APP_UNLOCKED_SESSION_KEY, 'false');
      }
    }
  } catch {
    // ignore
  }
}

export const PDF_BRANDING_STORAGE_KEY = 'masar_pdf_branding_v1';

export const DEFAULT_PDF_BRANDING: PdfBrandingProfile = {
  editorName: '',
  companyName: '',
  phone: '',
  email: '',
  logoDataUrl: '',
};

export function loadPdfBranding(): PdfBrandingProfile {
  try {
    const raw = window.localStorage.getItem(PDF_BRANDING_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PDF_BRANDING };
    const parsed = JSON.parse(raw) as Partial<PdfBrandingProfile>;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_PDF_BRANDING };
    return {
      editorName: typeof parsed.editorName === 'string' ? parsed.editorName : '',
      companyName: typeof parsed.companyName === 'string' ? parsed.companyName : '',
      phone: typeof parsed.phone === 'string' ? parsed.phone : '',
      email: typeof parsed.email === 'string' ? parsed.email : '',
      logoDataUrl: typeof parsed.logoDataUrl === 'string' ? parsed.logoDataUrl : '',
    };
  } catch {
    return { ...DEFAULT_PDF_BRANDING };
  }
}

export function savePdfBranding(profile: PdfBrandingProfile): boolean {
  try {
    const cleaned: PdfBrandingProfile = {
      editorName: (profile.editorName || '').trim(),
      companyName: (profile.companyName || '').trim(),
      phone: (profile.phone || '').trim(),
      email: (profile.email || '').trim(),
      logoDataUrl: profile.logoDataUrl || '',
    };
    window.localStorage.setItem(PDF_BRANDING_STORAGE_KEY, JSON.stringify(cleaned));
    return true;
  } catch {
    return false;
  }
}

export type AiModelId =
  | 'gemini-helium'
  | 'gemini-3.5-flash-lite'
  | 'gemini-4-hydrogen';

export interface AiModelOption {
  id: AiModelId;
  label: string;
  badge?: string;
  isDefault?: boolean;
}

export const AI_MODEL_STORAGE_KEY = 'masar_ai_model_v1';
export const DEFAULT_AI_MODEL: AiModelId = 'gemini-helium';

export const AI_MODEL_OPTIONS: AiModelOption[] = [
  {
    id: 'gemini-helium',
    label: 'Gemini 4 Flash',
    badge: 'gemini-helium',
    isDefault: true,
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    badge: 'gemini-3.5-flash-lite',
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    badge: 'gemini-4-hydrogen',
  },
];

const VALID_AI_MODEL_IDS = new Set<string>(AI_MODEL_OPTIONS.map((m) => m.id));

export function loadAiModel(): AiModelId {
  try {
    const saved = window.localStorage.getItem(AI_MODEL_STORAGE_KEY);
    if (saved && VALID_AI_MODEL_IDS.has(saved)) {
      return saved as AiModelId;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_AI_MODEL;
}

export function saveAiModel(modelId: AiModelId): AiModelId {
  const safeId: AiModelId = VALID_AI_MODEL_IDS.has(modelId)
    ? modelId
    : DEFAULT_AI_MODEL;
  try {
    window.localStorage.setItem(AI_MODEL_STORAGE_KEY, safeId);
  } catch {
    // ignore storage errors
  }
  return safeId;
}



