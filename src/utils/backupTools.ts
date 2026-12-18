import {
  LanguageCode,
  PdfBrandingProfile,
  TaskAttachment,
  TaskItem,
  WorkspaceState,
} from '../types/task';

export const BACKUP_HEALTH_STORAGE_KEY = 'masar_backup_health_v1';
export const ESTIMATED_LOCAL_STORAGE_QUOTA_BYTES = 5 * 1024 * 1024; // 5 MB standard browser quota

export interface BackupHealthMeta {
  lastBackupAt: string | null;
  lastBackupKind: 'full' | 'lite' | null;
  editsSinceLastBackup: number;
}

export interface StorageQuotaStatus {
  usedBytes: number;
  quotaBytes: number;
  percentUsed: number;
  level: 'ok' | 'warning' | 'critical';
}

export interface ParsedBackupPreview {
  workspace: WorkspaceState;
  preferences?: {
    lang?: LanguageCode;
    darkMode?: boolean;
    appPassword?: string;
    pdfBranding?: PdfBrandingProfile;
  };
  exportedAt: string | null;
  backupKind: 'full' | 'lite';
  folderCount: number;
  projectCount: number;
  taskCount: number;
  photoCount: number;
  fileCount: number;
}

export interface MergeWorkspaceStats {
  addedFolders: number;
  addedProjects: number;
  addedTasks: number;
  updatedTasks: number;
}

export function loadBackupHealth(): BackupHealthMeta {
  try {
    const raw = window.localStorage.getItem(BACKUP_HEALTH_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<BackupHealthMeta>;
      return {
        lastBackupAt: typeof parsed.lastBackupAt === 'string' ? parsed.lastBackupAt : null,
        lastBackupKind:
          parsed.lastBackupKind === 'full' || parsed.lastBackupKind === 'lite'
            ? parsed.lastBackupKind
            : null,
        editsSinceLastBackup:
          typeof parsed.editsSinceLastBackup === 'number' && parsed.editsSinceLastBackup >= 0
            ? parsed.editsSinceLastBackup
            : 0,
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    lastBackupAt: null,
    lastBackupKind: null,
    editsSinceLastBackup: 0,
  };
}

export function saveBackupHealth(meta: BackupHealthMeta): BackupHealthMeta {
  try {
    window.localStorage.setItem(BACKUP_HEALTH_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // ignore
  }
  return meta;
}

export function recordManualBackup(
  kind: 'full' | 'lite',
  nowIso: string = new Date().toISOString()
): BackupHealthMeta {
  return saveBackupHealth({
    lastBackupAt: nowIso,
    lastBackupKind: kind,
    editsSinceLastBackup: 0,
  });
}

export function incrementEditsSinceBackup(): BackupHealthMeta {
  const prev = loadBackupHealth();
  return saveBackupHealth({
    ...prev,
    editsSinceLastBackup: prev.editsSinceLastBackup + 1,
  });
}

export function computeLocalStorageHealth(
  usedBytes: number,
  quotaBytes: number = ESTIMATED_LOCAL_STORAGE_QUOTA_BYTES
): StorageQuotaStatus {
  const safeUsed = Math.max(0, usedBytes);
  const safeQuota = Math.max(1, quotaBytes);
  const percentUsed = Math.min(100, Math.round((safeUsed / safeQuota) * 100));
  const level: 'ok' | 'warning' | 'critical' =
    percentUsed >= 85 ? 'critical' : percentUsed >= 65 ? 'warning' : 'ok';
  return {
    usedBytes: safeUsed,
    quotaBytes: safeQuota,
    percentUsed,
    level,
  };
}

function isInlineDataUrl(url?: string): boolean {
  return typeof url === 'string' && url.startsWith('data:');
}

/**
 * Produces a lightweight workspace copy without embedded base64 data URLs so
 * users can share structure, checklists, and updates instantly over chat/email.
 */
export function stripMediaForLiteBackup(state: WorkspaceState): WorkspaceState {
  const keepNonInline = (items?: TaskAttachment[]): TaskAttachment[] =>
    (items || []).filter((item) => !isInlineDataUrl(item.url));

  return {
    ...state,
    tasks: state.tasks.map((task) => ({
      ...task,
      attachments: keepNonInline(task.attachments),
      todos: task.todos.map((todo) => ({
        ...todo,
        photos: keepNonInline(todo.photos),
      })),
      updates: task.updates.map((upd) => ({
        ...upd,
        photos: keepNonInline(upd.photos),
      })),
    })),
    trash: (state.trash || []).map((entry) => ({ ...entry })),
  };
}

export function countWorkspaceMedia(state: WorkspaceState): {
  photoCount: number;
  fileCount: number;
} {
  let photoCount = 0;
  let fileCount = 0;

  for (const task of state.tasks) {
    for (const att of task.attachments || []) {
      if (att.type === 'photo') photoCount += 1;
      else fileCount += 1;
    }
    for (const todo of task.todos || []) {
      photoCount += (todo.photos || []).length;
    }
    for (const upd of task.updates || []) {
      photoCount += (upd.photos || []).length;
    }
  }
  return { photoCount, fileCount };
}

/**
 * Parses and validates an uploaded JSON backup string, returning entity counts
 * and metadata so the user can review before choosing Merge or Replace.
 */
export function parseAndInspectBackupJson(rawJson: string): ParsedBackupPreview | null {
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object') return null;

    const candidate = parsed.workspace ? parsed.workspace : parsed;
    if (
      !candidate ||
      !Array.isArray(candidate.folders) ||
      !Array.isArray(candidate.projects) ||
      !Array.isArray(candidate.tasks)
    ) {
      return null;
    }

    const workspace: WorkspaceState = {
      folders: candidate.folders,
      projects: candidate.projects,
      tasks: candidate.tasks,
      trash: Array.isArray(candidate.trash) ? candidate.trash : [],
      notifications: Array.isArray(candidate.notifications) ? candidate.notifications : [],
      templates: Array.isArray(candidate.templates) ? candidate.templates : undefined,
    };

    const { photoCount, fileCount } = countWorkspaceMedia(workspace);
    const backupKind: 'full' | 'lite' =
      parsed.backupKind === 'lite' ? 'lite' : 'full';

    return {
      workspace,
      preferences:
        parsed.preferences && typeof parsed.preferences === 'object'
          ? parsed.preferences
          : undefined,
      exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null,
      backupKind,
      folderCount: workspace.folders.length,
      projectCount: workspace.projects.length,
      taskCount: workspace.tasks.length,
      photoCount,
      fileCount,
    };
  } catch {
    return null;
  }
}

function parseTimestampMs(ts?: string): number {
  if (!ts) return 0;
  const parsed = Date.parse(ts);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Safely merges an incoming backup workspace into the current workspace by ID:
 * - Preserves all existing folders, projects, and tasks.
 * - Appends any folders, projects, tasks, or templates not already present.
 * - For matching task IDs, keeps the version with the newer updatedAt timestamp.
 */
export function mergeWorkspaces(
  current: WorkspaceState,
  incoming: WorkspaceState
): { merged: WorkspaceState; stats: MergeWorkspaceStats } {
  const folderMap = new Map(current.folders.map((f) => [f.id, f]));
  const mergedFolders = [...current.folders];
  let addedFolders = 0;

  for (const incFolder of incoming.folders) {
    if (!folderMap.has(incFolder.id)) {
      folderMap.set(incFolder.id, incFolder);
      mergedFolders.push(incFolder);
      addedFolders += 1;
    }
  }

  const projectMap = new Map(current.projects.map((p) => [p.id, p]));
  const mergedProjects = [...current.projects];
  let addedProjects = 0;

  for (const incProject of incoming.projects) {
    if (!projectMap.has(incProject.id)) {
      projectMap.set(incProject.id, incProject);
      mergedProjects.push(incProject);
      addedProjects += 1;
    }
  }

  const taskIndexById = new Map<string, number>();
  const mergedTasks: TaskItem[] = current.tasks.map((t, idx) => {
    taskIndexById.set(t.id, idx);
    return t;
  });

  let addedTasks = 0;
  let updatedTasks = 0;

  for (const incTask of incoming.tasks) {
    const existingIdx = taskIndexById.get(incTask.id);
    if (existingIdx === undefined) {
      taskIndexById.set(incTask.id, mergedTasks.length);
      mergedTasks.push(incTask);
      addedTasks += 1;
    } else {
      const existingTask = mergedTasks[existingIdx];
      const incMs = parseTimestampMs(incTask.updatedAt);
      const curMs = parseTimestampMs(existingTask.updatedAt);
      if (incMs > curMs) {
        mergedTasks[existingIdx] = incTask;
        updatedTasks += 1;
      }
    }
  }

  const currentTemplates = current.templates || [];
  const templateIds = new Set(currentTemplates.map((tpl) => tpl.id));
  const mergedTemplates = [...currentTemplates];
  for (const incTpl of incoming.templates || []) {
    if (!templateIds.has(incTpl.id)) {
      templateIds.add(incTpl.id);
      mergedTemplates.push(incTpl);
    }
  }

  return {
    merged: {
      folders: mergedFolders,
      projects: mergedProjects,
      tasks: mergedTasks,
      trash: current.trash || [],
      notifications: current.notifications || [],
      templates: mergedTemplates.length > 0 ? mergedTemplates : current.templates,
    },
    stats: {
      addedFolders,
      addedProjects,
      addedTasks,
      updatedTasks,
    },
  };
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return dataUrl.length;
  const base64Len = dataUrl.length - commaIdx - 1;
  return Math.round((base64Len * 3) / 4);
}

/**
 * Downscales and compresses an image data URL on an offscreen canvas so field
 * photos stay crisp while consuming a fraction of localStorage space.
 */
export async function compressImageDataUrl(
  dataUrl: string,
  options?: { maxDimension?: number; quality?: number; minBytesToCompress?: number }
): Promise<{ dataUrl: string; sizeBytes: number; compressed: boolean }> {
  const originalBytes = estimateDataUrlBytes(dataUrl);
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    !dataUrl.startsWith('data:image/') ||
    dataUrl.startsWith('data:image/svg')
  ) {
    return { dataUrl, sizeBytes: originalBytes, compressed: false };
  }

  const maxDimension = options?.maxDimension ?? 1400;
  const quality = options?.quality ?? 0.78;
  const minBytesToCompress = options?.minBytesToCompress ?? 180 * 1024;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const { width, height } = img;
        const needsResize = width > maxDimension || height > maxDimension;
        if (!needsResize && originalBytes < minBytesToCompress) {
          resolve({ dataUrl, sizeBytes: originalBytes, compressed: false });
          return;
        }

        const scale = needsResize
          ? Math.min(maxDimension / width, maxDimension / height)
          : 1;
        const targetW = Math.max(1, Math.round(width * scale));
        const targetH = Math.max(1, Math.round(height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl, sizeBytes: originalBytes, compressed: false });
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const nextDataUrl = canvas.toDataURL('image/jpeg', quality);
        const nextBytes = estimateDataUrlBytes(nextDataUrl);
        if (nextBytes < originalBytes) {
          resolve({ dataUrl: nextDataUrl, sizeBytes: nextBytes, compressed: true });
        } else {
          resolve({ dataUrl, sizeBytes: originalBytes, compressed: false });
        }
      } catch {
        resolve({ dataUrl, sizeBytes: originalBytes, compressed: false });
      }
    };
    img.onerror = () => {
      resolve({ dataUrl, sizeBytes: originalBytes, compressed: false });
    };
    img.src = dataUrl;
  });
}

export async function readAndCompressFileForUpload(file: File): Promise<{
  dataUrl: string;
  sizeBytes: number;
  mimeType: string;
}> {
  const rawDataUrl = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });

  if (!rawDataUrl) {
    return {
      dataUrl: '',
      sizeBytes: file.size || 0,
      mimeType: file.type || 'application/octet-stream',
    };
  }

  if (file.type.startsWith('image/') && !file.type.includes('svg')) {
    const result = await compressImageDataUrl(rawDataUrl);
    return {
      dataUrl: result.dataUrl,
      sizeBytes: result.sizeBytes,
      mimeType: result.compressed ? 'image/jpeg' : file.type,
    };
  }

  return {
    dataUrl: rawDataUrl,
    sizeBytes: file.size || estimateDataUrlBytes(rawDataUrl),
    mimeType: file.type || 'application/octet-stream',
  };
}

/**
 * Compresses all oversized base64 photos across task attachments, checklist
 * photos, and update photos to reclaim browser localStorage capacity.
 */
export async function optimizeWorkspacePhotos(state: WorkspaceState): Promise<{
  state: WorkspaceState;
  optimizedCount: number;
  bytesSaved: number;
}> {
  let optimizedCount = 0;
  let bytesSaved = 0;

  const optimizeAttachment = async (att: TaskAttachment): Promise<TaskAttachment> => {
    if (!att.url || !att.url.startsWith('data:image/') || att.url.startsWith('data:image/svg')) {
      return att;
    }
    const beforeBytes = estimateDataUrlBytes(att.url);
    const res = await compressImageDataUrl(att.url, {
      maxDimension: 1280,
      quality: 0.74,
      minBytesToCompress: 100 * 1024,
    });
    if (res.compressed && res.sizeBytes < beforeBytes) {
      optimizedCount += 1;
      bytesSaved += beforeBytes - res.sizeBytes;
      return {
        ...att,
        url: res.dataUrl,
        sizeBytes: res.sizeBytes,
        mimeType: 'image/jpeg',
      };
    }
    return att;
  };

  const nextTasks: TaskItem[] = [];
  for (const task of state.tasks) {
    const nextAttachments = await Promise.all(
      (task.attachments || []).map(optimizeAttachment)
    );
    const nextTodos = await Promise.all(
      (task.todos || []).map(async (todo) => ({
        ...todo,
        photos: todo.photos
          ? await Promise.all(todo.photos.map(optimizeAttachment))
          : todo.photos,
      }))
    );
    const nextUpdates = await Promise.all(
      (task.updates || []).map(async (upd) => ({
        ...upd,
        photos: upd.photos
          ? await Promise.all(upd.photos.map(optimizeAttachment))
          : upd.photos,
      }))
    );
    nextTasks.push({
      ...task,
      attachments: nextAttachments,
      todos: nextTodos,
      updates: nextUpdates,
    });
  }

  return {
    state: {
      ...state,
      tasks: nextTasks,
    },
    optimizedCount,
    bytesSaved,
  };
}
