import { LanguageCode, PdfBrandingProfile, WorkspaceState } from '../types/task';
import { SEED_FOLDERS, SEED_PROJECTS, SEED_TASKS } from '../data/seedTasks';

export const WORKSPACE_STORAGE_KEY = 'kinetix_workspace_offline_v3';
export const STORAGE_KEY = WORKSPACE_STORAGE_KEY;
export const SYNC_META_KEY = 'kinetix_tasks_sync_meta_v3';
export const LANG_STORAGE_KEY = 'kinetix_tasks_lang_v1';
export const THEME_STORAGE_KEY = 'kinetix_tasks_theme_v1';

export interface OfflineSyncMeta {
  lastSyncedAt: string;
  revisionCount: number;
  storageBytes: number;
  simulatedOffline: boolean;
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

export function loadWorkspaceFromLocalStorage(): WorkspaceState {
  try {
    const raw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) {
      const initial = getDefaultWorkspaceState();
      window.localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(initial));
      return initial;
    }
    const normalizedRaw = raw.replace(/\/src\/assets\/images\//g, './assets/images/');
    const parsed = JSON.parse(normalizedRaw) as Partial<WorkspaceState>;
    if (
      parsed &&
      Array.isArray(parsed.folders) &&
      Array.isArray(parsed.projects) &&
      Array.isArray(parsed.tasks)
    ) {
      return {
        folders: parsed.folders,
        projects: parsed.projects,
        tasks: parsed.tasks,
        trash: Array.isArray(parsed.trash) ? parsed.trash : [],
        notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
      };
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
  const byteLength = new Blob([serialized]).size;

  const nextMeta: OfflineSyncMeta = {
    lastSyncedAt: nowIso,
    revisionCount: (prevMeta?.revisionCount ?? 0) + 1,
    storageBytes: byteLength,
    simulatedOffline: prevMeta?.simulatedOffline ?? false,
  };

  try {
    window.localStorage.setItem(WORKSPACE_STORAGE_KEY, serialized);
    window.localStorage.setItem(SYNC_META_KEY, JSON.stringify(nextMeta));
  } catch {
    // Fallback if quota exceeded
  }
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
    storageBytes: new Blob([serialized]).size,
    simulatedOffline: false,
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
    return window.sessionStorage.getItem(APP_UNLOCKED_SESSION_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setSessionUnlocked(unlocked: boolean): void {
  try {
    if (unlocked) {
      window.sessionStorage.setItem(APP_UNLOCKED_SESSION_KEY, 'true');
    } else {
      window.sessionStorage.removeItem(APP_UNLOCKED_SESSION_KEY);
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



