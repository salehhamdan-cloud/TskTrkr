import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  Calendar,
  CheckSquare,
  Folder,
  FolderKanban,
  FolderOpen,
  Layers,
  Menu,
  Plus,
  Search,
  Settings,
  Wifi,
  X,
} from 'lucide-react';
import {
  AppNotification,
  LanguageCode,
  PhotoTargetRef,
  SelectedSidebarNode,
  TagColor,
  TaskAttachment,
  TaskItem,
  TaskPriority,
  TaskRecurrenceRule,
  TaskStatus,
  TrashItem,
  WorkspaceState,
} from './types/task';
import { resolveLocalizedText, TRANSLATIONS } from './i18n/translations';
import {
  addAttachmentToTask,
  addPhotoToTodoInTask,
  addPhotoToUpdateInTask,
  addSubTodoToTask,
  addTagToTask,
  addTodoToTask,
  addUpdateToTask,
  annotatePhotoInTask,
  appendNotification,
  batchMoveTasksToTrash,
  batchUpdateTasks,
  clearAllNotifications,
  completeAndSpawnRecurringTask,
  computeProjectMetrics,
  createAttachmentFolderInTask,
  createFolder,
  createProject,
  createTemplateFromTask,
  deleteAttachmentFolderInTask,
  deleteRenewalArchiveEntry,
  deleteTaskTemplate,
  deleteTrashItemPermanently,
  deriveTaskStatus,
  duplicateFolder,
  duplicateProject,
  duplicateTask,
  editAttachmentInTask,
  editSubTodoInTask,
  editTodoInTask,
  editUpdateInTask,
  emptyTrash,
  ensureCompletedTaskFilesSubfolder,
  generateDueTaskReminders,
  markAllNotificationsRead,
  markNotificationRead,
  moveAttachmentToFolderInTask,
  moveAttachmentToTrash,
  moveFolderToTrash,
  moveProjectToFolder,
  moveProjectToTrash,
  moveSelectedTasks,
  moveSubTodoToTrash,
  moveTaskToGroup,
  moveTaskToTrash,
  moveTodoToTrash,
  moveUpdateToTrash,
  removeTagFromTask,
  renameAttachmentFolderInTask,
  reorderFolders,
  reorderProjects,
  reorderTasks,
  reorderTodosInTask,
  rescheduleTaskDueDate,
  restoreTrashItem,
  searchWorkspace,
  togglePinProject,
  togglePinTask,
  toggleSubTodoInTask,
  toggleTaskDone,
  toggleTodoInTask,
  updateFolder,
  updateProject,
} from './utils/taskLogic';
import {
  chooseAuthoritativeWorkspace,
  getDefaultWorkspaceState,
  isSessionUnlocked,
  loadSavedLanguage,
  loadSavedTheme,
  loadSyncMeta,
  loadWorkspaceFromIndexedDB,
  loadWorkspaceFromLocalStorage,
  OfflineSyncMeta,
  requestPersistentBrowserStorage,
  saveLanguage,
  saveTheme,
  saveWorkspaceToIndexedDB,
  saveWorkspaceToLocalStorage,
  setSessionUnlocked,
} from './utils/offlineStorage';
import {
  loadLocalFolderMeta,
  LocalFolderSyncMeta,
  overwriteLocalSaveFile,
} from './utils/localFolderSync';
import {
  enqueueGoogleDriveAutoBackup,
  flushGoogleDriveAutoBackupNow,
  getGoogleDriveAccessToken,
  hasQueuedOrUnsyncedDriveChanges,
  initGoogleDriveAuth,
  isGoogleDriveAccountLinked,
  loadGoogleDriveMeta,
  markGoogleDriveUnsyncedChange,
  preloadGoogleIdentityScript,
  trySilentGoogleDriveReconnect,
} from './utils/googleDriveBackup';
import { incrementEditsSinceBackup } from './utils/backupTools';
import { SidebarTree } from './components/SidebarTree';
import { FolderDetailView } from './components/FolderDetailView';
import { ProjectDetailView } from './components/ProjectDetailView';
import { TaskDetailPanel } from './components/TaskDetailPanel';
import { DashboardView } from './components/DashboardView';
import { CalendarTimelineView } from './components/CalendarTimelineView';
import { SettingsView } from './components/SettingsView';
import { NewTaskModal } from './components/NewTaskModal';
import { PriorityBadge } from './components/PriorityBadge';
import { AppLockScreen } from './components/AppLockScreen';
import { ConfirmDeleteModal, ConfirmDeleteState } from './components/ConfirmDeleteModal';
import { TrashView } from './components/TrashView';
import { NotificationCenter } from './components/NotificationCenter';
import { MoveItemModal, MoveModalTarget } from './components/MoveItemModal';
import { OfflineIndicator } from './components/PWAInstallButton';
import { FilesLibraryView } from './components/FilesLibraryView';
import { PdfExportModal, PdfExportTarget } from './components/PdfExportModal';
import {
  ImportTasksModal,
  ImportTasksModalContext,
} from './components/ImportTasksModal';
import {
  applyExtractedTasksToWorkspace,
  ApplyImportOptions,
  ExtractedImportPlan,
} from './utils/taskImport';

export default function App() {
  const [lang, setLangState] = useState<LanguageCode>(() => loadSavedLanguage());
  const t = TRANSLATIONS[lang];
  const isRtl = lang === 'ar' || lang === 'he';

  const [workspace, setWorkspace] = useState<WorkspaceState>(() => {
    const initial = loadWorkspaceFromLocalStorage();
    return generateDueTaskReminders(initial, new Date(), {
      overdueTitle: TRANSLATIONS[loadSavedLanguage()].overdueReminderTitle,
      dueTodayTitle: TRANSLATIONS[loadSavedLanguage()].dueTodayReminderTitle,
      dueTomorrowTitle: TRANSLATIONS[loadSavedLanguage()].dueTomorrowReminderTitle,
    });
  });

  const [syncMeta, setSyncMeta] = useState<OfflineSyncMeta>(() => loadSyncMeta());
  const [localFolderMeta, setLocalFolderMeta] = useState<LocalFolderSyncMeta>(() =>
    loadLocalFolderMeta()
  );

  const [selectedNode, setSelectedNode] = useState<SelectedSidebarNode>(() => {
    const initial = loadWorkspaceFromLocalStorage();
    if (initial.projects[0]) {
      return { type: 'project', id: initial.projects[0].id };
    }
    return { type: 'dashboard' };
  });

  const [isDarkMode, setIsDarkModeState] = useState<boolean>(() => loadSavedTheme());
  const [isUnlocked, setIsUnlocked] = useState<boolean>(() => isSessionUnlocked());
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);
  const [globalSearchQuery, setGlobalSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [newTaskContext, setNewTaskContext] = useState<{
    isOpen: boolean;
    folderId?: string;
    projectId?: string;
  }>({ isOpen: false });

  // Confirmation modal state for all deletions across the app
  const [confirmDeleteState, setConfirmDeleteState] =
    useState<ConfirmDeleteState | null>(null);

  // Move Task / Group modal state
  const [moveModalTarget, setMoveModalTarget] = useState<MoveModalTarget>(null);

  // Customizable PDF Export modal state
  const [pdfExportTarget, setPdfExportTarget] = useState<PdfExportTarget | null>(
    null
  );

  // Smart Task Import modal state (Text / PDF / Excel)
  const [importModalContext, setImportModalContext] =
    useState<ImportTasksModalContext>({ isOpen: false });

  // Live toast notification banner state
  const [liveToast, setLiveToast] = useState<{
    id: string;
    title: string;
    message: string;
    targetNode?: SelectedSidebarNode;
  } | null>(null);

  const showToast = (
    title: string,
    message: string,
    targetNode?: SelectedSidebarNode
  ) => {
    const toastId = `toast-${Date.now()}`;
    setLiveToast({ id: toastId, title, message, targetNode });
    if (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      window.Notification.permission === 'granted'
    ) {
      try {
        new window.Notification(title, { body: message, icon: './pwa-192x192.png' });
      } catch {
        // ignore
      }
    }
  };

  useEffect(() => {
    if (!liveToast) return;
    const timer = window.setTimeout(() => {
      setLiveToast(null);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [liveToast]);

  const setLang = (nextLang: LanguageCode) => {
    saveLanguage(nextLang);
    setLangState(nextLang);
  };

  const setIsDarkMode = (updater: boolean | ((prev: boolean) => boolean)) => {
    setIsDarkModeState((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      saveTheme(next);
      return next;
    });
  };

  // Sync HTML dir and lang attributes and persist language
  useEffect(() => {
    document.documentElement.dir = isRtl ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
    saveLanguage(lang);
  }, [lang, isRtl]);

  // Sync dark mode class on <html> and persist theme
  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    saveTheme(isDarkMode);
  }, [isDarkMode]);

  // Periodic background due-date & due-time reminder check every 60 seconds
  useEffect(() => {
    const interval = window.setInterval(() => {
      setWorkspace((prev) => {
        const scanned = generateDueTaskReminders(prev, new Date(), {
          overdueTitle: t.overdueReminderTitle,
          dueTodayTitle: t.dueTodayReminderTitle,
          dueTomorrowTitle: t.dueTomorrowReminderTitle,
        });
        if (
          (scanned.notifications?.length || 0) !==
          (prev.notifications?.length || 0)
        ) {
          saveWorkspaceToLocalStorage(scanned, syncMeta);
          return scanned;
        }
        return prev;
      });
    }, 60000);
    return () => window.clearInterval(interval);
  }, [t.overdueReminderTitle, t.dueTodayReminderTitle, t.dueTomorrowReminderTitle, syncMeta]);

  // Close global search dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(event.target as Node)
      ) {
        setIsSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const isIdbHydratedRef = useRef<boolean>(false);
  const hasUserEditedSinceMountRef = useRef<boolean>(false);
  const latestStateRef = useRef<{
    workspace: WorkspaceState;
    lang: LanguageCode;
    darkMode: boolean;
  }>({
    workspace,
    lang,
    darkMode: isDarkMode,
  });

  useEffect(() => {
    latestStateRef.current = { workspace, lang, darkMode: isDarkMode };
  }, [workspace, lang, isDarkMode]);

  // Hydrate full-capacity IndexedDB workspace (including all attached files & photos)
  // on startup so data exceeding localStorage's ~5MB quota is NEVER lost after leaving the app.
  useEffect(() => {
    let cancelled = false;
    void requestPersistentBrowserStorage();

    (async () => {
      try {
        const idbSnap = await loadWorkspaceFromIndexedDB();
        if (cancelled) return;

        const localSnap = {
          workspace: latestStateRef.current.workspace,
          meta: loadSyncMeta(),
        };
        const chosen = chooseAuthoritativeWorkspace(localSnap, idbSnap);

        if (
          chosen.source === 'indexeddb' &&
          chosen.snapshot &&
          !hasUserEditedSinceMountRef.current
        ) {
          const currentLang = loadSavedLanguage();
          const hydratedWithReminders = generateDueTaskReminders(
            chosen.snapshot.workspace,
            new Date(),
            {
              overdueTitle: TRANSLATIONS[currentLang].overdueReminderTitle,
              dueTodayTitle: TRANSLATIONS[currentLang].dueTodayReminderTitle,
              dueTomorrowTitle: TRANSLATIONS[currentLang].dueTomorrowReminderTitle,
            }
          );
          latestStateRef.current = {
            ...latestStateRef.current,
            workspace: hydratedWithReminders,
          };
          setWorkspace(hydratedWithReminders);
          setSyncMeta(chosen.snapshot.meta);
          setSelectedNode((prevNode) => {
            if (
              prevNode.type === 'project' &&
              !hydratedWithReminders.projects.some((p) => p.id === prevNode.id)
            ) {
              return hydratedWithReminders.projects[0]
                ? { type: 'project', id: hydratedWithReminders.projects[0].id }
                : { type: 'dashboard' };
            }
            if (
              prevNode.type === 'folder' &&
              !hydratedWithReminders.folders.some((f) => f.id === prevNode.id)
            ) {
              return hydratedWithReminders.projects[0]
                ? { type: 'project', id: hydratedWithReminders.projects[0].id }
                : { type: 'dashboard' };
            }
            if (
              prevNode.type === 'task' &&
              !hydratedWithReminders.tasks.some((tsk) => tsk.id === prevNode.id)
            ) {
              return hydratedWithReminders.projects[0]
                ? { type: 'project', id: hydratedWithReminders.projects[0].id }
                : { type: 'dashboard' };
            }
            return prevNode;
          });
        } else if (!idbSnap && !hasUserEditedSinceMountRef.current) {
          // Ensure IndexedDB always has a mirror of the current local workspace
          void saveWorkspaceToIndexedDB(localSnap.workspace, localSnap.meta);
        }
      } finally {
        if (!cancelled) {
          isIdbHydratedRef.current = true;
          // If a valid Drive token was restored across reload and there are unsynced local changes, flush them now
          const driveMeta = loadGoogleDriveMeta();
          if (
            driveMeta.autoSyncOnChange !== false &&
            isGoogleDriveAccountLinked() &&
            getGoogleDriveAccessToken() &&
            hasQueuedOrUnsyncedDriveChanges()
          ) {
            enqueueGoogleDriveAutoBackup(latestStateRef.current, 0);
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    preloadGoogleIdentityScript();
    const unsubDriveAuth = initGoogleDriveAuth();

    if (isGoogleDriveAccountLinked()) {
      void trySilentGoogleDriveReconnect();
    }

    const flushPendingDriveChangesIfReady = () => {
      const latestMeta = loadGoogleDriveMeta();
      if (
        !isIdbHydratedRef.current ||
        latestMeta.autoSyncOnChange === false ||
        !isGoogleDriveAccountLinked() ||
        !getGoogleDriveAccessToken() ||
        !hasQueuedOrUnsyncedDriveChanges()
      ) {
        return;
      }
      enqueueGoogleDriveAutoBackup(latestStateRef.current, 0);
      void flushGoogleDriveAutoBackupNow();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        // User is leaving / switching apps — flush queued Drive changes immediately before OS suspends tab
        flushPendingDriveChangesIfReady();
      } else if (document.visibilityState === 'visible') {
        if (isGoogleDriveAccountLinked() && !getGoogleDriveAccessToken()) {
          void trySilentGoogleDriveReconnect();
        } else {
          flushPendingDriveChangesIfReady();
        }
      }
    };

    const handlePageHide = () => {
      flushPendingDriveChangesIfReady();
    };

    const handleOnline = () => {
      flushPendingDriveChangesIfReady();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('online', handleOnline);
    return () => {
      unsubDriveAuth();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  const triggerAutomaticBackups = (
    targetWorkspace: WorkspaceState,
    targetLang: LanguageCode,
    targetDarkMode: boolean,
    options?: { skipLocalFolderOverwrite?: boolean; skipGoogleDriveAutoSync?: boolean }
  ) => {
    // Automatically overwrite the single file (`masar_workspace_autosave.json`) in the chosen local folder
    const currentFolderMeta = loadLocalFolderMeta();
    if (!options?.skipLocalFolderOverwrite && currentFolderMeta.isConnected) {
      overwriteLocalSaveFile(targetWorkspace, targetLang, targetDarkMode, false).then(
        (updatedFolderMeta) => {
          setLocalFolderMeta(updatedFolderMeta);
        }
      );
    }

    // Serialized, race-free Google Drive Auto-Backup on Change
    if (!options?.skipGoogleDriveAutoSync) {
      const updatedMeta = markGoogleDriveUnsyncedChange();
      if (
        updatedMeta.autoSyncOnChange !== false &&
        isGoogleDriveAccountLinked()
      ) {
        enqueueGoogleDriveAutoBackup(
          {
            workspace: targetWorkspace,
            lang: targetLang,
            darkMode: targetDarkMode,
          },
          600
        );
        if (!getGoogleDriveAccessToken()) {
          void trySilentGoogleDriveReconnect();
        }
      }
    }
  };

  const handleSettingsChanged = (overrides?: {
    lang?: LanguageCode;
    darkMode?: boolean;
  }) => {
    const nextLang = overrides?.lang ?? lang;
    const nextDark = overrides?.darkMode ?? isDarkMode;
    hasUserEditedSinceMountRef.current = true;
    latestStateRef.current = {
      workspace: latestStateRef.current.workspace,
      lang: nextLang,
      darkMode: nextDark,
    };
    incrementEditsSinceBackup();
    triggerAutomaticBackups(latestStateRef.current.workspace, nextLang, nextDark);
  };

  const handleConfirmTaskImport = (
    plan: ExtractedImportPlan,
    options: ApplyImportOptions
  ) => {
    const result = applyExtractedTasksToWorkspace(workspace, plan, options);
    commitWorkspace(() => result.state);
    setImportModalContext({ isOpen: false });
    if (result.targetNode) {
      setSelectedNode(result.targetNode);
    }
    showToast(
      t.importTasksButton,
      t.importSuccessToast.replace('{count}', String(result.importedCount)),
      result.targetNode
    );
  };

  const commitWorkspace = (
    updater: (prev: WorkspaceState) => WorkspaceState,
    options?: { skipLocalFolderOverwrite?: boolean; skipGoogleDriveAutoSync?: boolean }
  ) => {
    hasUserEditedSinceMountRef.current = true;
    setWorkspace((prev) => {
      const updated = updater(prev);
      const withReminders = generateDueTaskReminders(updated, new Date(), {
        overdueTitle: t.overdueReminderTitle,
        dueTodayTitle: t.dueTodayReminderTitle,
        dueTomorrowTitle: t.dueTomorrowReminderTitle,
      });
      const nextMeta = saveWorkspaceToLocalStorage(withReminders, syncMeta);
      setSyncMeta(nextMeta);
      latestStateRef.current = {
        workspace: withReminders,
        lang,
        darkMode: isDarkMode,
      };

      // Track edits since last manual backup for backup health indicator
      incrementEditsSinceBackup();

      triggerAutomaticBackups(withReminders, lang, isDarkMode, options);

      return withReminders;
    });
  };

  const metrics = useMemo(
    () => computeProjectMetrics(workspace.tasks),
    [workspace.tasks]
  );

  const searchResults = useMemo(
    () => searchWorkspace(workspace, globalSearchQuery, lang),
    [workspace, globalSearchQuery, lang]
  );

  const trashItems = workspace.trash || [];
  const notifications = workspace.notifications || [];
  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  // ============================================================================
  // FOLDER CRUD (WITH NOTIFICATION & CONFIRM DELETE -> TRASH)
  // ============================================================================
  const handleCreateFolder = (name: string) => {
    commitWorkspace((prev) => {
      const res = createFolder(prev, name);
      if (res.createdFolder) {
        setSelectedNode({ type: 'folder', id: res.createdFolder.id });
        showToast(
          `${t.notifCreatedLabel}: ${t.folderTypeLabel}`,
          res.createdFolder.name,
          { type: 'folder', id: res.createdFolder.id }
        );
        return appendNotification(res.state, {
          category: 'change',
          section: 'folder',
          title: `${t.notifCreatedLabel}: ${t.folderTypeLabel}`,
          message: res.createdFolder.name,
          targetNode: { type: 'folder', id: res.createdFolder.id },
        });
      }
      return res.state;
    });
  };

  const handleUpdateFolder = (folderId: string, name: string) => {
    commitWorkspace((prev) => {
      const next = updateFolder(prev, folderId, name);
      showToast(`${t.notifUpdatedLabel}: ${t.folderTypeLabel}`, name, {
        type: 'folder',
        id: folderId,
      });
      return appendNotification(next, {
        category: 'change',
        section: 'folder',
        title: `${t.notifUpdatedLabel}: ${t.folderTypeLabel}`,
        message: name,
        targetNode: { type: 'folder', id: folderId },
      });
    });
  };

  const handleDeleteFolder = (folderId: string) => {
    const folder = workspace.folders.find((f) => f.id === folderId);
    if (!folder) return;
    const folderName = resolveLocalizedText(folder.name, folder.localizedName, lang);

    setConfirmDeleteState({
      isOpen: true,
      itemName: folderName,
      itemTypeBadge: t.folderTypeLabel,
      isPermanent: false,
      onConfirm: () => {
        commitWorkspace((prev) => {
          const next = moveFolderToTrash(prev, folderId);
          if (selectedNode.type === 'folder' && selectedNode.id === folderId) {
            if (next.folders[0]) {
              setSelectedNode({ type: 'folder', id: next.folders[0].id });
            } else {
              setSelectedNode({ type: 'dashboard' });
            }
          }
          showToast(t.notifMovedToTrashLabel, folderName, { type: 'trash' });
          return appendNotification(next, {
            category: 'trash',
            section: 'folder',
            title: `${t.notifMovedToTrashLabel}: ${t.folderTypeLabel}`,
            message: folderName,
            targetNode: { type: 'trash' },
          });
        });
      },
    });
  };

  // ============================================================================
  // PROJECT CRUD (WITH NOTIFICATION & CONFIRM DELETE -> TRASH)
  // ============================================================================
  const handleCreateProject = (
    folderId: string,
    name: string,
    description = ''
  ) => {
    commitWorkspace((prev) => {
      const res = createProject(prev, folderId, name, description);
      if (res.createdProject) {
        setSelectedNode({ type: 'project', id: res.createdProject.id });
        showToast(
          `${t.notifCreatedLabel}: ${t.projectTypeLabel}`,
          res.createdProject.name,
          { type: 'project', id: res.createdProject.id }
        );
        return appendNotification(res.state, {
          category: 'change',
          section: 'project',
          title: `${t.notifCreatedLabel}: ${t.projectTypeLabel}`,
          message: res.createdProject.name,
          targetNode: { type: 'project', id: res.createdProject.id },
        });
      }
      return res.state;
    });
  };

  const handleUpdateProject = (
    projectId: string,
    patch: { name?: string; description?: string }
  ) => {
    commitWorkspace((prev) => {
      const next = updateProject(prev, projectId, patch);
      const proj = next.projects.find((p) => p.id === projectId);
      const label = proj
        ? resolveLocalizedText(proj.name, proj.localizedName, lang)
        : patch.name || '';
      showToast(`${t.notifUpdatedLabel}: ${t.projectTypeLabel}`, label, {
        type: 'project',
        id: projectId,
      });
      return appendNotification(next, {
        category: 'change',
        section: 'project',
        title: `${t.notifUpdatedLabel}: ${t.projectTypeLabel}`,
        message: label,
        targetNode: { type: 'project', id: projectId },
      });
    });
  };

  const handleDeleteProject = (projectId: string) => {
    const targetProj = workspace.projects.find((p) => p.id === projectId);
    if (!targetProj) return;
    const projName = resolveLocalizedText(
      targetProj.name,
      targetProj.localizedName,
      lang
    );

    setConfirmDeleteState({
      isOpen: true,
      itemName: projName,
      itemTypeBadge: t.projectTypeLabel,
      isPermanent: false,
      onConfirm: () => {
        commitWorkspace((prev) => {
          const next = moveProjectToTrash(prev, projectId);
          if (selectedNode.type === 'project' && selectedNode.id === projectId) {
            setSelectedNode({ type: 'folder', id: targetProj.folderId });
          }
          showToast(t.notifMovedToTrashLabel, projName, { type: 'trash' });
          return appendNotification(next, {
            category: 'trash',
            section: 'project',
            title: `${t.notifMovedToTrashLabel}: ${t.projectTypeLabel}`,
            message: projName,
            targetNode: { type: 'trash' },
          });
        });
      },
    });
  };

  // ============================================================================
  // TASK CRUD (WITH NOTIFICATION, REMINDER & CONFIRM DELETE -> TRASH)
  // ============================================================================
  const handleCreateTask = (newTask: TaskItem) => {
    commitWorkspace((prev) => {
      const withTask: WorkspaceState = {
        ...prev,
        tasks: [newTask, ...prev.tasks],
      };
      showToast(
        `${t.notifCreatedLabel}: ${t.taskTypeLabel}`,
        `${newTask.title} (${newTask.dueDate}${newTask.dueTime ? ` · ${newTask.dueTime}` : ''})`,
        { type: 'task', id: newTask.id }
      );
      return appendNotification(withTask, {
        category: 'change',
        section: 'task',
        title: `${t.notifCreatedLabel}: ${t.taskTypeLabel}`,
        message: `${newTask.title} — ${t.dueDateLabel}: ${newTask.dueDate}${
          newTask.dueTime ? ` (${newTask.dueTime})` : ''
        }`,
        targetNode: { type: 'task', id: newTask.id },
      });
    });
    setSelectedNode({ type: 'task', id: newTask.id });
  };

  const handleUpdateTaskMeta = (
    taskId: string,
    patch: Partial<
      Pick<
        TaskItem,
        | 'status'
        | 'priority'
        | 'manualProgress'
        | 'simpleCompletion'
        | 'dueDate'
        | 'dueTime'
        | 'title'
        | 'description'
        | 'recurrence'
      >
    >
  ) => {
    commitWorkspace((prev) => {
      const existingTask = prev.tasks.find((tsk) => tsk.id === taskId);
      const wasCompleted = existingTask?.status === 'completed';

      // If transitioning to completed and task has a recurrence rule, auto-spawn next occurrence
      if (
        existingTask &&
        !wasCompleted &&
        (patch.status === 'completed' ||
          (patch.manualProgress === 100 && existingTask.todos.length === 0)) &&
        existingTask.recurrence &&
        existingTask.recurrence.frequency !== 'none'
      ) {
        const res = completeAndSpawnRecurringTask(prev, taskId);
        const taskTitle = resolveLocalizedText(
          existingTask.title,
          existingTask.localizedTitle,
          lang
        );
        if (res.spawnedTask) {
          showToast(
            t.renewalArchivedToast,
            `${taskTitle} (${res.spawnedTask.dueDate})`,
            { type: 'task', id: res.spawnedTask.id }
          );
          return appendNotification(res.state, {
            category: 'reminder',
            section: 'task',
            title: t.renewalArchivedToast,
            message: `${taskTitle} — ${t.dueDateLabel}: ${res.spawnedTask.dueDate}`,
            targetNode: { type: 'task', id: res.spawnedTask.id },
          });
        }
      }

      let updatedTaskTitle = '';
      const nextTasks = prev.tasks.map((tsk) => {
        if (tsk.id !== taskId) return tsk;
        const nowIso = new Date().toISOString();
        const updated: TaskItem = {
          ...tsk,
          ...patch,
          localizedTitle: patch.title !== undefined ? undefined : tsk.localizedTitle,
          localizedDescription:
            patch.description !== undefined ? undefined : tsk.localizedDescription,
          updatedAt: nowIso,
        };
        if (
          !updated.simpleCompletion &&
          patch.manualProgress !== undefined &&
          updated.todos.length === 0
        ) {
          updated.status = deriveTaskStatus(updated.status, patch.manualProgress);
        }
        updatedTaskTitle = resolveLocalizedText(
          updated.title,
          updated.localizedTitle,
          lang
        );
        if (!wasCompleted && updated.status === 'completed') {
          return ensureCompletedTaskFilesSubfolder(updated, nowIso, {
            resolvedTitle: updatedTaskTitle,
          }).task;
        }
        return updated;
      });

      const isDueChanged = patch.dueDate !== undefined || patch.dueTime !== undefined;
      const notifTitle = isDueChanged
        ? `${t.notifUpdatedLabel}: ${t.dueDateLabel}`
        : `${t.notifUpdatedLabel}: ${t.taskTypeLabel}`;
      showToast(notifTitle, updatedTaskTitle, { type: 'task', id: taskId });

      return appendNotification(
        { ...prev, tasks: nextTasks },
        {
          category: isDueChanged ? 'reminder' : 'change',
          section: 'task',
          title: notifTitle,
          message: updatedTaskTitle,
          targetNode: { type: 'task', id: taskId },
        }
      );
    });
  };

  const handleToggleTaskDone = (taskId: string) => {
    commitWorkspace((prev) => {
      const res = toggleTaskDone(prev, taskId);
      if (!res.toggledTask) return prev;
      const taskTitle = resolveLocalizedText(
        res.toggledTask.title,
        res.toggledTask.localizedTitle,
        lang
      );

      if (res.spawnedTask) {
        showToast(
          t.renewalArchivedToast,
          `${taskTitle} (${res.spawnedTask.dueDate})`,
          { type: 'task', id: res.spawnedTask.id }
        );
        return appendNotification(res.state, {
          category: 'reminder',
          section: 'task',
          title: t.renewalArchivedToast,
          message: `${taskTitle} — ${t.dueDateLabel}: ${res.spawnedTask.dueDate}`,
          targetNode: { type: 'task', id: res.spawnedTask.id },
        });
      }

      const statusText =
        res.toggledTask.status === 'completed'
          ? t.taskStatusDoneShort
          : t.taskStatusNotDoneShort;
      const notifTitle = `${t.notifUpdatedLabel}: ${statusText}`;
      showToast(notifTitle, taskTitle, { type: 'task', id: taskId });
      return appendNotification(res.state, {
        category: 'change',
        section: 'task',
        title: notifTitle,
        message: taskTitle,
        targetNode: { type: 'task', id: taskId },
      });
    });
  };

  const handleDeleteTask = (taskId: string) => {
    const targetTask = workspace.tasks.find((tsk) => tsk.id === taskId);
    if (!targetTask) return;
    const taskTitle = resolveLocalizedText(
      targetTask.title,
      targetTask.localizedTitle,
      lang
    );

    setConfirmDeleteState({
      isOpen: true,
      itemName: taskTitle,
      itemTypeBadge: t.taskTypeLabel,
      isPermanent: false,
      onConfirm: () => {
        commitWorkspace((prev) => {
          const next = moveTaskToTrash(prev, taskId);
          showToast(t.notifMovedToTrashLabel, taskTitle, { type: 'trash' });
          return appendNotification(next, {
            category: 'trash',
            section: 'task',
            title: `${t.notifMovedToTrashLabel}: ${t.taskTypeLabel}`,
            message: taskTitle,
            targetNode: { type: 'trash' },
          });
        });
        if (selectedNode.type === 'task' && selectedNode.id === taskId) {
          if (targetTask.projectId) {
            setSelectedNode({ type: 'project', id: targetTask.projectId });
          } else {
            setSelectedNode({ type: 'dashboard' });
          }
        }
      },
    });
  };

  const handleDuplicateTask = (taskId: string, openAfter = false) => {
    const sourceTask = workspace.tasks.find((tsk) => tsk.id === taskId);
    if (!sourceTask) return;
    const resolvedTitle = resolveLocalizedText(
      sourceTask.title,
      sourceTask.localizedTitle,
      lang
    );

    commitWorkspace((prev) => {
      const res = duplicateTask(prev, taskId, {
        resolvedTitle,
        copySuffix: t.taskCopySuffix,
      });
      if (!res.duplicatedTask) return prev;
      if (openAfter) {
        setSelectedNode({ type: 'task', id: res.duplicatedTask.id });
      }
      showToast(t.taskDuplicatedToast, res.duplicatedTask.title, {
        type: 'task',
        id: res.duplicatedTask.id,
      });
      return appendNotification(res.state, {
        category: 'change',
        section: 'task',
        title: `${t.taskDuplicatedToast}: ${t.taskTypeLabel}`,
        message: res.duplicatedTask.title,
        targetNode: { type: 'task', id: res.duplicatedTask.id },
      });
    });
  };

  const handleReorderFolders = (sourceFolderId: string, targetFolderId: string) => {
    commitWorkspace((prev) => reorderFolders(prev, sourceFolderId, targetFolderId));
  };

  const handleReorderProjects = (sourceProjectId: string, targetProjectId: string) => {
    commitWorkspace((prev) => reorderProjects(prev, sourceProjectId, targetProjectId));
  };

  const handleReorderTasks = (sourceTaskId: string, targetTaskId: string) => {
    commitWorkspace((prev) => reorderTasks(prev, sourceTaskId, targetTaskId));
  };

  const handleMoveSelectedTasks = (
    orderedScopeIds: string[],
    selectedIds: string[],
    direction: 'up' | 'down'
  ) => {
    commitWorkspace((prev) =>
      moveSelectedTasks(prev, orderedScopeIds, selectedIds, direction)
    );
  };

  const handleDuplicateFolder = (folderId: string, openAfter = false) => {
    const sourceFolder = workspace.folders.find((f) => f.id === folderId);
    if (!sourceFolder) return;
    const resolvedName = resolveLocalizedText(
      sourceFolder.name,
      sourceFolder.localizedName,
      lang
    );

    commitWorkspace((prev) => {
      const res = duplicateFolder(prev, folderId, {
        resolvedName,
        copySuffix: t.taskCopySuffix,
      });
      if (!res.duplicatedFolder) return prev;
      if (openAfter) {
        setSelectedNode({ type: 'folder', id: res.duplicatedFolder.id });
      }
      showToast(t.folderDuplicatedToast, res.duplicatedFolder.name, {
        type: 'folder',
        id: res.duplicatedFolder.id,
      });
      return appendNotification(res.state, {
        category: 'change',
        section: 'folder',
        title: `${t.folderDuplicatedToast}: ${t.folderTypeLabel}`,
        message: res.duplicatedFolder.name,
        targetNode: { type: 'folder', id: res.duplicatedFolder.id },
      });
    });
  };

  const handleDuplicateProject = (projectId: string, openAfter = false) => {
    const sourceProject = workspace.projects.find((p) => p.id === projectId);
    if (!sourceProject) return;
    const resolvedName = resolveLocalizedText(
      sourceProject.name,
      sourceProject.localizedName,
      lang
    );

    commitWorkspace((prev) => {
      const res = duplicateProject(prev, projectId, {
        resolvedName,
        copySuffix: t.taskCopySuffix,
      });
      if (!res.duplicatedProject) return prev;
      if (openAfter) {
        setSelectedNode({ type: 'project', id: res.duplicatedProject.id });
      }
      showToast(t.projectDuplicatedToast, res.duplicatedProject.name, {
        type: 'project',
        id: res.duplicatedProject.id,
      });
      return appendNotification(res.state, {
        category: 'change',
        section: 'project',
        title: `${t.projectDuplicatedToast}: ${t.projectTypeLabel}`,
        message: res.duplicatedProject.name,
        targetNode: { type: 'project', id: res.duplicatedProject.id },
      });
    });
  };

  // ============================================================================
  // MOVE TASKS & GROUPS BETWEEN PROJECTS / FOLDERS
  // ============================================================================
  const handleConfirmMoveTask = (taskId: string, targetProjectId: string) => {
    const task = workspace.tasks.find((tsk) => tsk.id === taskId);
    const destProject = workspace.projects.find((p) => p.id === targetProjectId);
    if (!task || !destProject) return;

    const taskLabel = resolveLocalizedText(task.title, task.localizedTitle, lang);
    const destLabel = resolveLocalizedText(
      destProject.name,
      destProject.localizedName,
      lang
    );

    commitWorkspace((prev) => {
      const next = moveTaskToGroup(prev, taskId, targetProjectId);
      showToast(
        `${t.notifMovedLabel}: ${t.taskTypeLabel}`,
        `${taskLabel} → ${destLabel}`,
        { type: 'task', id: taskId }
      );
      return appendNotification(next, {
        category: 'change',
        section: 'task',
        title: `${t.notifMovedLabel}: ${t.taskTypeLabel}`,
        message: `${taskLabel} → ${destLabel}`,
        targetNode: { type: 'task', id: taskId },
      });
    });
  };

  const handleConfirmMoveProject = (projectId: string, targetFolderId: string) => {
    const proj = workspace.projects.find((p) => p.id === projectId);
    const destFolder = workspace.folders.find((f) => f.id === targetFolderId);
    if (!proj || !destFolder) return;

    const projLabel = resolveLocalizedText(proj.name, proj.localizedName, lang);
    const destLabel = resolveLocalizedText(
      destFolder.name,
      destFolder.localizedName,
      lang
    );

    commitWorkspace((prev) => {
      const next = moveProjectToFolder(prev, projectId, targetFolderId);
      showToast(
        `${t.notifMovedLabel}: ${t.projectTypeLabel}`,
        `${projLabel} → ${destLabel}`,
        { type: 'project', id: projectId }
      );
      return appendNotification(next, {
        category: 'change',
        section: 'project',
        title: `${t.notifMovedLabel}: ${t.projectTypeLabel}`,
        message: `${projLabel} → ${destLabel}`,
        targetNode: { type: 'project', id: projectId },
      });
    });
  };

  // ============================================================================
  // CALENDAR RESCHEDULE, PINNING, TEMPLATES, TAGS & BATCH ACTIONS
  // ============================================================================
  const handleRescheduleTask = (taskId: string, newDueDate: string) => {
    const targetTask = workspace.tasks.find((tsk) => tsk.id === taskId);
    if (!targetTask) return;
    const taskTitle = resolveLocalizedText(
      targetTask.title,
      targetTask.localizedTitle,
      lang
    );
    commitWorkspace((prev) => {
      const next = rescheduleTaskDueDate(prev, taskId, newDueDate);
      showToast(
        `${t.calendarTaskRescheduledToast}: ${newDueDate}`,
        taskTitle,
        { type: 'task', id: taskId }
      );
      return appendNotification(next, {
        category: 'reminder',
        section: 'task',
        title: `${t.calendarTaskRescheduledToast}: ${newDueDate}`,
        message: taskTitle,
        targetNode: { type: 'task', id: taskId },
      });
    });
  };

  const handleTogglePinProject = (projectId: string) => {
    commitWorkspace((prev) => togglePinProject(prev, projectId));
  };

  const handleTogglePinTask = (taskId: string) => {
    commitWorkspace((prev) => togglePinTask(prev, taskId));
  };

  const handleSaveTaskAsTemplate = (
    taskOrId: TaskItem | string,
    customName?: string
  ) => {
    const targetTask =
      typeof taskOrId === 'string'
        ? workspace.tasks.find((tsk) => tsk.id === taskOrId)
        : taskOrId;
    if (!targetTask) return;
    commitWorkspace((prev) => {
      const res = createTemplateFromTask(prev, targetTask, customName);
      showToast(t.templateSavedToast, res.createdTemplate.name, {
        type: 'task',
        id: targetTask.id,
      });
      return res.state;
    });
  };

  const handleDeleteTemplate = (templateId: string) => {
    commitWorkspace((prev) => deleteTaskTemplate(prev, templateId));
  };

  const handleAddTagToTask = (taskId: string, label: string, color: TagColor) => {
    commitWorkspace((prev) => ({
      ...prev,
      tasks: prev.tasks.map((tsk) =>
        tsk.id === taskId ? addTagToTask(tsk, label, color) : tsk
      ),
    }));
  };

  const handleRemoveTagFromTask = (taskId: string, tagId: string) => {
    commitWorkspace((prev) => ({
      ...prev,
      tasks: prev.tasks.map((tsk) =>
        tsk.id === taskId ? removeTagFromTask(tsk, tagId) : tsk
      ),
    }));
  };

  const handleBatchUpdateTasks = (
    taskIds: string[],
    patch: {
      status?: TaskStatus;
      priority?: TaskPriority;
      dueDate?: string;
      projectId?: string;
      targetProjectId?: string;
    }
  ) => {
    if (taskIds.length === 0) return;
    commitWorkspace((prev) => {
      const next = batchUpdateTasks(prev, taskIds, {
        status: patch.status,
        priority: patch.priority,
        dueDate: patch.dueDate,
        targetProjectId: patch.targetProjectId || patch.projectId,
      });
      showToast(
        `${t.notifUpdatedLabel} (${taskIds.length})`,
        `${taskIds.length} ${t.selectedTasksCountLabel}`
      );
      return next;
    });
  };

  const handleBatchDeleteTasks = (taskIds: string[]) => {
    if (taskIds.length === 0) return;
    setConfirmDeleteState({
      isOpen: true,
      itemName: `${taskIds.length} ${t.selectedTasksCountLabel}`,
      itemTypeBadge: t.taskTypeLabel,
      isPermanent: false,
      onConfirm: () => {
        commitWorkspace((prev) => {
          const next = batchMoveTasksToTrash(prev, taskIds);
          showToast(
            t.notifMovedToTrashLabel,
            `${taskIds.length} ${t.selectedTasksCountLabel}`,
            { type: 'trash' }
          );
          return next;
        });
      },
    });
  };

  // ============================================================================
  // TO-DO & SUB-TO-DO CRUD (WITH NOTIFICATION & CONFIRM DELETE -> TRASH)
  // ============================================================================
  const handleAddTodo = (
    taskId: string,
    title: string,
    photos?: Omit<TaskAttachment, 'id' | 'addedAt'>[]
  ) => {
    commitWorkspace((prev) => {
      const nextTasks = prev.tasks.map((tsk) =>
        tsk.id === taskId ? addTodoToTask(tsk, title, photos) : tsk
      );
      showToast(`${t.notifCreatedLabel}: ${t.todoTypeLabel}`, title, {
        type: 'task',
        id: taskId,
      });
      return appendNotification(
        { ...prev, tasks: nextTasks },
        {
          category: 'change',
          section: 'todo',
          title: `${t.notifCreatedLabel}: ${t.todoTypeLabel}`,
          message: title,
          targetNode: { type: 'task', id: taskId },
        }
      );
    });
  };

  const handleAddPhotoToTodo = (
    taskId: string,
    todoId: string,
    photo: Omit<TaskAttachment, 'id' | 'addedAt'>
  ) => {
    commitWorkspace((prev) => {
      const nextTasks = prev.tasks.map((tsk) =>
        tsk.id === taskId ? addPhotoToTodoInTask(tsk, todoId, photo) : tsk
      );
      showToast(`${t.notifCreatedLabel}: ${t.attachmentTypeLabel}`, photo.name, {
        type: 'task',
        id: taskId,
      });
      return appendNotification(
        { ...prev, tasks: nextTasks },
        {
          category: 'update',
          section: 'attachment',
          title: `${t.notifCreatedLabel}: ${t.attachmentTypeLabel}`,
          message: photo.name,
          targetNode: { type: 'task', id: taskId },
        }
      );
    });
  };

  const handleDeletePhotoFromTodo = (
    taskId: string,
    todoId: string,
    photoId: string
  ) => {
    const task = workspace.tasks.find((t) => t.id === taskId);
    const todo = task?.todos.find((td) => td.id === todoId);
    const photo = todo?.photos?.find((p) => p.id === photoId);
    if (!photo) return;

    setConfirmDeleteState({
      isOpen: true,
      itemName: photo.name,
      itemTypeBadge: t.attachmentTypeLabel,
      isPermanent: false,
      onConfirm: () => {
        commitWorkspace((prev) => {
          const next = moveAttachmentToTrash(prev, taskId, 'todo', photoId, todoId);
          showToast(t.notifMovedToTrashLabel, photo.name, { type: 'trash' });
          return appendNotification(next, {
            category: 'trash',
            section: 'attachment',
            title: `${t.notifMovedToTrashLabel}: ${t.attachmentTypeLabel}`,
            message: photo.name,
            targetNode: { type: 'trash' },
          });
        });
      },
    });
  };

  const handleEditTodo = (taskId: string, todoId: string, newTitle: string) => {
    commitWorkspace((prev) => {
      const nextTasks = prev.tasks.map((tsk) =>
        tsk.id === taskId ? editTodoInTask(tsk, todoId, newTitle) : tsk
      );
      return appendNotification(
        { ...prev, tasks: nextTasks },
        {
          category: 'change',
          section: 'todo',
          title: `${t.notifUpdatedLabel}: ${t.todoTypeLabel}`,
          message: newTitle,
          targetNode: { type: 'task', id: taskId },
        }
      );
    });
  };

  const handleReorderTodos = (
    taskId: string,
    sourceTodoId: string,
    targetTodoId: string
  ) => {
    commitWorkspace((prev) => ({
      ...prev,
      tasks: prev.tasks.map((tsk) =>
        tsk.id === taskId
          ? reorderTodosInTask(tsk, sourceTodoId, targetTodoId)
          : tsk
      ),
    }));
  };

  const handleToggleTodo = (taskId: string, todoId: string) => {
    commitWorkspace((prev) => {
      const oldTask = prev.tasks.find((t) => t.id === taskId);
      const wasCompleted = oldTask?.status === 'completed';
      const nextTasks = prev.tasks.map((tsk) =>
        tsk.id === taskId ? toggleTodoInTask(tsk, todoId) : tsk
      );
      const targetTask = nextTasks.find((t) => t.id === taskId);
      const targetTodo = targetTask?.todos.find((td) => td.id === todoId);
      const todoTitle = targetTodo
        ? resolveLocalizedText(targetTodo.title, targetTodo.localizedTitle, lang)
        : '';

      let nextState: WorkspaceState = { ...prev, tasks: nextTasks };
      if (
        targetTask &&
        !wasCompleted &&
        targetTask.status === 'completed' &&
        targetTask.recurrence &&
        targetTask.recurrence.frequency !== 'none'
      ) {
        const spawnedRes = completeAndSpawnRecurringTask(nextState, taskId);
        nextState = spawnedRes.state;
        if (spawnedRes.spawnedTask) {
          showToast(
            t.renewalArchivedToast,
            `${targetTask.title} (${spawnedRes.spawnedTask.dueDate})`,
            { type: 'task', id: spawnedRes.spawnedTask.id }
          );
        }
      }

      return appendNotification(nextState, {
        category: 'change',
        section: 'todo',
        title: `${
          targetTodo?.completed ? t.notifCompletedLabel : t.notifUpdatedLabel
        }: ${t.todoTypeLabel}`,
        message: todoTitle,
        targetNode: { type: 'task', id: taskId },
      });
    });
  };

  const handleDeleteTodo = (taskId: string, todoId: string) => {
    const task = workspace.tasks.find((t) => t.id === taskId);
    const todo = task?.todos.find((td) => td.id === todoId);
    if (!todo) return;
    const todoTitle = resolveLocalizedText(todo.title, todo.localizedTitle, lang);

    setConfirmDeleteState({
      isOpen: true,
      itemName: todoTitle,
      itemTypeBadge: t.todoTypeLabel,
      isPermanent: false,
      onConfirm: () => {
        commitWorkspace((prev) => {
          const next = moveTodoToTrash(prev, taskId, todoId);
          showToast(t.notifMovedToTrashLabel, todoTitle, { type: 'trash' });
          return appendNotification(next, {
            category: 'trash',
            section: 'todo',
            title: `${t.notifMovedToTrashLabel}: ${t.todoTypeLabel}`,
            message: todoTitle,
            targetNode: { type: 'trash' },
          });
        });
      },
    });
  };

  const handleAddSubTodo = (taskId: string, todoId: string, title: string) => {
    commitWorkspace((prev) => {
      const nextTasks = prev.tasks.map((tsk) =>
        tsk.id === taskId ? addSubTodoToTask(tsk, todoId, title) : tsk
      );
      showToast(`${t.notifCreatedLabel}: ${t.subTodoTypeLabel}`, title, {
        type: 'task',
        id: taskId,
      });
      return appendNotification(
        { ...prev, tasks: nextTasks },
        {
          category: 'change',
          section: 'subtodo',
          title: `${t.notifCreatedLabel}: ${t.subTodoTypeLabel}`,
          message: title,
          targetNode: { type: 'task', id: taskId },
        }
      );
    });
  };

  const handleToggleSubTodo = (taskId: string, todoId: string, subTodoId: string) => {
    commitWorkspace((prev) => {
      const existingTask = prev.tasks.find((t) => t.id === taskId);
      const wasCompleted = existingTask?.status === 'completed';
      const nextTasks = prev.tasks.map((tsk) =>
        tsk.id === taskId ? toggleSubTodoInTask(tsk, todoId, subTodoId) : tsk
      );
      const targetTask = nextTasks.find((t) => t.id === taskId);
      const targetSub = targetTask?.todos
        .find((td) => td.id === todoId)
        ?.subTodos?.find((s) => s.id === subTodoId);
      const subTitle = targetSub
        ? resolveLocalizedText(targetSub.title, targetSub.localizedTitle, lang)
        : '';

      let nextState: WorkspaceState = { ...prev, tasks: nextTasks };
      if (
        targetTask &&
        !wasCompleted &&
        targetTask.status === 'completed' &&
        targetTask.recurrence &&
        targetTask.recurrence.frequency !== 'none'
      ) {
        const spawnedRes = completeAndSpawnRecurringTask(nextState, taskId);
        nextState = spawnedRes.state;
        if (spawnedRes.spawnedTask) {
          showToast(
            t.renewalArchivedToast,
            `${targetTask.title} (${spawnedRes.spawnedTask.dueDate})`,
            { type: 'task', id: spawnedRes.spawnedTask.id }
          );
        }
      }

      return appendNotification(nextState, {
        category: 'change',
        section: 'subtodo',
        title: `${
          targetSub?.completed ? t.notifCompletedLabel : t.notifUpdatedLabel
        }: ${t.subTodoTypeLabel}`,
        message: subTitle,
        targetNode: { type: 'task', id: taskId },
      });
    });
  };

  const handleEditSubTodo = (
    taskId: string,
    todoId: string,
    subTodoId: string,
    newTitle: string
  ) => {
    commitWorkspace((prev) => {
      const nextTasks = prev.tasks.map((tsk) =>
        tsk.id === taskId ? editSubTodoInTask(tsk, todoId, subTodoId, newTitle) : tsk
      );
      return appendNotification(
        { ...prev, tasks: nextTasks },
        {
          category: 'change',
          section: 'subtodo',
          title: `${t.notifUpdatedLabel}: ${t.subTodoTypeLabel}`,
          message: newTitle,
          targetNode: { type: 'task', id: taskId },
        }
      );
    });
  };

  const handleDeleteSubTodo = (taskId: string, todoId: string, subTodoId: string) => {
    const task = workspace.tasks.find((t) => t.id === taskId);
    const todo = task?.todos.find((td) => td.id === todoId);
    const sub = todo?.subTodos?.find((s) => s.id === subTodoId);
    if (!sub) return;
    const subTitle = resolveLocalizedText(sub.title, sub.localizedTitle, lang);

    setConfirmDeleteState({
      isOpen: true,
      itemName: subTitle,
      itemTypeBadge: t.subTodoTypeLabel,
      isPermanent: false,
      onConfirm: () => {
        commitWorkspace((prev) => {
          const next = moveSubTodoToTrash(prev, taskId, todoId, subTodoId);
          showToast(t.notifMovedToTrashLabel, subTitle, { type: 'trash' });
          return appendNotification(next, {
            category: 'trash',
            section: 'subtodo',
            title: `${t.notifMovedToTrashLabel}: ${t.subTodoTypeLabel}`,
            message: subTitle,
            targetNode: { type: 'trash' },
          });
        });
      },
    });
  };

  // ============================================================================
  // TASK UPDATES & ATTACHMENTS CRUD (WITH NOTIFICATION & CONFIRM DELETE -> TRASH)
  // ============================================================================
  const handleAddUpdate = (
    taskId: string,
    update: {
      content: string;
      timestamp: string;
      author: string;
      photos?: Omit<TaskAttachment, 'id' | 'addedAt'>[];
    }
  ) => {
    commitWorkspace((prev) => {
      const nextTasks = prev.tasks.map((tsk) =>
        tsk.id === taskId ? addUpdateToTask(tsk, update) : tsk
      );
      showToast(`${t.notifCreatedLabel}: ${t.updateTypeLabel}`, update.content, {
        type: 'task',
        id: taskId,
      });
      return appendNotification(
        { ...prev, tasks: nextTasks },
        {
          category: 'update',
          section: 'update',
          title: `${t.notifCreatedLabel}: ${t.updateTypeLabel}`,
          message: update.content,
          targetNode: { type: 'task', id: taskId },
        }
      );
    });
  };

  const handleAddPhotoToUpdate = (
    taskId: string,
    updateId: string,
    photo: Omit<TaskAttachment, 'id' | 'addedAt'>
  ) => {
    commitWorkspace((prev) => {
      const nextTasks = prev.tasks.map((tsk) =>
        tsk.id === taskId ? addPhotoToUpdateInTask(tsk, updateId, photo) : tsk
      );
      showToast(`${t.notifCreatedLabel}: ${t.attachmentTypeLabel}`, photo.name, {
        type: 'task',
        id: taskId,
      });
      return appendNotification(
        { ...prev, tasks: nextTasks },
        {
          category: 'update',
          section: 'attachment',
          title: `${t.notifCreatedLabel}: ${t.attachmentTypeLabel}`,
          message: photo.name,
          targetNode: { type: 'task', id: taskId },
        }
      );
    });
  };

  const handleDeletePhotoFromUpdate = (
    taskId: string,
    updateId: string,
    photoId: string
  ) => {
    const task = workspace.tasks.find((t) => t.id === taskId);
    const upd = task?.updates.find((u) => u.id === updateId);
    const photo = upd?.photos?.find((p) => p.id === photoId);
    if (!photo) return;

    setConfirmDeleteState({
      isOpen: true,
      itemName: photo.name,
      itemTypeBadge: t.attachmentTypeLabel,
      isPermanent: false,
      onConfirm: () => {
        commitWorkspace((prev) => {
          const next = moveAttachmentToTrash(prev, taskId, 'update', photoId, updateId);
          showToast(t.notifMovedToTrashLabel, photo.name, { type: 'trash' });
          return appendNotification(next, {
            category: 'trash',
            section: 'attachment',
            title: `${t.notifMovedToTrashLabel}: ${t.attachmentTypeLabel}`,
            message: photo.name,
            targetNode: { type: 'trash' },
          });
        });
      },
    });
  };

  const handleEditUpdate = (
    taskId: string,
    updateId: string,
    patch: { content: string; timestamp?: string; author?: string }
  ) => {
    commitWorkspace((prev) => {
      const nextTasks = prev.tasks.map((tsk) =>
        tsk.id === taskId ? editUpdateInTask(tsk, updateId, patch) : tsk
      );
      return appendNotification(
        { ...prev, tasks: nextTasks },
        {
          category: 'update',
          section: 'update',
          title: `${t.notifUpdatedLabel}: ${t.updateTypeLabel}`,
          message: patch.content,
          targetNode: { type: 'task', id: taskId },
        }
      );
    });
  };

  const handleDeleteUpdate = (taskId: string, updateId: string) => {
    const task = workspace.tasks.find((t) => t.id === taskId);
    const upd = task?.updates.find((u) => u.id === updateId);
    if (!upd) return;
    const updText = resolveLocalizedText(upd.content, upd.localizedContent, lang);

    setConfirmDeleteState({
      isOpen: true,
      itemName: updText,
      itemTypeBadge: t.updateTypeLabel,
      isPermanent: false,
      onConfirm: () => {
        commitWorkspace((prev) => {
          const next = moveUpdateToTrash(prev, taskId, updateId);
          showToast(t.notifMovedToTrashLabel, updText, { type: 'trash' });
          return appendNotification(next, {
            category: 'trash',
            section: 'update',
            title: `${t.notifMovedToTrashLabel}: ${t.updateTypeLabel}`,
            message: updText,
            targetNode: { type: 'trash' },
          });
        });
      },
    });
  };

  const handleAddAttachment = (
    taskId: string,
    attachment: Omit<TaskAttachment, 'id' | 'addedAt'>
  ) => {
    commitWorkspace((prev) => {
      const nextTasks = prev.tasks.map((tsk) =>
        tsk.id === taskId ? addAttachmentToTask(tsk, attachment) : tsk
      );
      showToast(`${t.notifCreatedLabel}: ${t.attachmentTypeLabel}`, attachment.name, {
        type: 'task',
        id: taskId,
      });
      return appendNotification(
        { ...prev, tasks: nextTasks },
        {
          category: 'update',
          section: 'attachment',
          title: `${t.notifCreatedLabel}: ${t.attachmentTypeLabel}`,
          message: attachment.name,
          targetNode: { type: 'task', id: taskId },
        }
      );
    });
  };

  const handleEditAttachment = (
    taskId: string,
    attachmentId: string,
    patch: { name?: string; caption?: string; folderId?: string | null }
  ) => {
    commitWorkspace((prev) => {
      const nextTasks = prev.tasks.map((tsk) =>
        tsk.id === taskId ? editAttachmentInTask(tsk, attachmentId, patch) : tsk
      );
      return appendNotification(
        { ...prev, tasks: nextTasks },
        {
          category: 'update',
          section: 'attachment',
          title: `${t.notifUpdatedLabel}: ${t.attachmentTypeLabel}`,
          message: patch.name || patch.caption || '',
          targetNode: { type: 'task', id: taskId },
        }
      );
    });
  };

  const handleCreateAttachmentFolder = (
    taskId: string,
    name: string,
    parentFolderId?: string | null
  ) => {
    commitWorkspace((prev) => ({
      ...prev,
      tasks: prev.tasks.map((tsk) =>
        tsk.id === taskId
          ? createAttachmentFolderInTask(tsk, name, undefined, parentFolderId).task
          : tsk
      ),
    }));
  };

  const handleRenameAttachmentFolder = (
    taskId: string,
    folderId: string,
    newName: string
  ) => {
    commitWorkspace((prev) => ({
      ...prev,
      tasks: prev.tasks.map((tsk) =>
        tsk.id === taskId
          ? renameAttachmentFolderInTask(tsk, folderId, newName)
          : tsk
      ),
    }));
  };

  const handleDeleteAttachmentFolder = (taskId: string, folderId: string) => {
    commitWorkspace((prev) => ({
      ...prev,
      tasks: prev.tasks.map((tsk) =>
        tsk.id === taskId ? deleteAttachmentFolderInTask(tsk, folderId) : tsk
      ),
    }));
  };

  const handleMoveAttachmentToFolder = (
    taskId: string,
    attachmentId: string,
    folderId?: string | null
  ) => {
    commitWorkspace((prev) => ({
      ...prev,
      tasks: prev.tasks.map((tsk) =>
        tsk.id === taskId
          ? moveAttachmentToFolderInTask(tsk, attachmentId, folderId)
          : tsk
      ),
    }));
  };

  const handleRenewRecurringTask = (taskId: string) => {
    commitWorkspace((prev) => {
      const existing = prev.tasks.find((tsk) => tsk.id === taskId);
      if (!existing) return prev;
      const res = completeAndSpawnRecurringTask(prev, taskId);
      if (!res.spawnedTask) return res.state;
      const taskTitle = resolveLocalizedText(
        existing.title,
        existing.localizedTitle,
        lang
      );
      showToast(
        t.renewalArchivedToast,
        `${taskTitle} (${res.spawnedTask.dueDate})`,
        { type: 'task', id: res.spawnedTask.id }
      );
      return appendNotification(res.state, {
        category: 'reminder',
        section: 'task',
        title: t.renewalArchivedToast,
        message: `${taskTitle} — ${t.dueDateLabel}: ${res.spawnedTask.dueDate}`,
        targetNode: { type: 'task', id: res.spawnedTask.id },
      });
    });
  };

  const handleDeleteRenewalArchive = (taskId: string, archiveId: string) => {
    commitWorkspace((prev) => ({
      ...prev,
      tasks: prev.tasks.map((tsk) =>
        tsk.id === taskId ? deleteRenewalArchiveEntry(tsk, archiveId) : tsk
      ),
    }));
  };

  const handleDeleteAttachment = (taskId: string, attachmentId: string) => {
    const task = workspace.tasks.find((t) => t.id === taskId);
    const att = task?.attachments.find((a) => a.id === attachmentId);
    if (!att) return;

    setConfirmDeleteState({
      isOpen: true,
      itemName: att.name,
      itemTypeBadge: t.attachmentTypeLabel,
      isPermanent: false,
      onConfirm: () => {
        commitWorkspace((prev) => {
          const next = moveAttachmentToTrash(prev, taskId, 'attachment', attachmentId);
          showToast(t.notifMovedToTrashLabel, att.name, { type: 'trash' });
          return appendNotification(next, {
            category: 'trash',
            section: 'attachment',
            title: `${t.notifMovedToTrashLabel}: ${t.attachmentTypeLabel}`,
            message: att.name,
            targetNode: { type: 'trash' },
          });
        });
      },
    });
  };

  const handleAnnotatePhoto = (
    taskId: string,
    target: PhotoTargetRef,
    annotatedDataUrl: string,
    caption?: string
  ) => {
    commitWorkspace((prev) => {
      const nextTasks = prev.tasks.map((tsk) =>
        tsk.id === taskId
          ? annotatePhotoInTask(tsk, target, annotatedDataUrl, caption)
          : tsk
      );
      showToast(
        `${t.notifUpdatedLabel}: ${t.annotatedBadge}`,
        caption || t.annotatedBadge,
        { type: 'task', id: taskId }
      );
      return appendNotification(
        { ...prev, tasks: nextTasks },
        {
          category: 'update',
          section: 'attachment',
          title: `${t.notifUpdatedLabel}: ${t.annotatedBadge}`,
          message: caption || t.annotatedBadge,
          targetNode: { type: 'task', id: taskId },
        }
      );
    });
  };

  // ============================================================================
  // TRASH RESTORE, PERMANENT DELETE & EMPTY TRASH HANDLERS
  // ============================================================================
  const handleRestoreTrashItem = (trashId: string) => {
    const item = trashItems.find((tr) => tr.id === trashId);
    if (!item) return;
    commitWorkspace((prev) => {
      const restored = restoreTrashItem(prev, trashId);
      showToast(t.notifRestoredLabel, item.title);
      return appendNotification(restored, {
        category: 'trash',
        section: 'trash',
        title: t.notifRestoredLabel,
        message: item.title,
      });
    });
  };

  const handleDeleteTrashItemPermanently = (trashItem: TrashItem) => {
    setConfirmDeleteState({
      isOpen: true,
      itemName: trashItem.title,
      itemTypeBadge: trashItem.itemType,
      isPermanent: true,
      onConfirm: () => {
        commitWorkspace((prev) => deleteTrashItemPermanently(prev, trashItem.id));
      },
    });
  };

  const handleEmptyTrash = () => {
    setConfirmDeleteState({
      isOpen: true,
      title: t.confirmEmptyTrashTitle,
      description: t.confirmEmptyTrashDesc,
      itemName: `${trashItems.length} ${t.trashNav}`,
      isPermanent: true,
      confirmButtonLabel: t.emptyTrashButton,
      onConfirm: () => {
        commitWorkspace((prev) => emptyTrash(prev));
      },
    });
  };

  const handleResetDefaultWorkspaceWithConfirm = () => {
    setConfirmDeleteState({
      isOpen: true,
      title: t.confirmResetDemoTitle,
      description: t.confirmResetDemoDesc,
      itemName: t.resetDefaultDataButton,
      isPermanent: true,
      confirmButtonLabel: t.resetDefaultDataButton,
      onConfirm: () => {
        commitWorkspace(() => getDefaultWorkspaceState());
      },
    });
  };

  // ============================================================================
  // NOTIFICATION CENTER HANDLERS
  // ============================================================================
  const handleSelectNotification = (notif: AppNotification) => {
    commitWorkspace((prev) => markNotificationRead(prev, notif.id));
    if (notif.targetNode) {
      setSelectedNode(notif.targetNode);
    }
  };

  const handleMarkAllNotificationsRead = () => {
    commitWorkspace((prev) => markAllNotificationsRead(prev));
  };

  const handleClearAllNotifications = () => {
    commitWorkspace((prev) => clearAllNotifications(prev));
  };

  const handleScanRemindersNow = () => {
    commitWorkspace((prev) =>
      generateDueTaskReminders(prev, new Date(), {
        overdueTitle: t.overdueReminderTitle,
        dueTodayTitle: t.dueTodayReminderTitle,
        dueTomorrowTitle: t.dueTomorrowReminderTitle,
      })
    );
    showToast(t.checkRemindersNowButton, t.notificationsTitle, {
      type: 'notifications',
    });
  };

  // Resolve active item for main canvas
  const activeFolder =
    selectedNode.type === 'folder'
      ? workspace.folders.find((f) => f.id === selectedNode.id) || workspace.folders[0]
      : undefined;

  const activeProject =
    selectedNode.type === 'project'
      ? workspace.projects.find((p) => p.id === selectedNode.id) ||
        workspace.projects[0]
      : undefined;

  const activeTask =
    selectedNode.type === 'task'
      ? workspace.tasks.find((tsk) => tsk.id === selectedNode.id) || workspace.tasks[0]
      : undefined;

  const handleUnlockApp = () => {
    setSessionUnlocked(true);
    setIsUnlocked(true);
  };

  const handleLockApp = () => {
    setSessionUnlocked(false);
    setIsUnlocked(false);
  };

  if (!isUnlocked) {
    return (
      <AppLockScreen
        t={t}
        isRtl={isRtl}
        onUnlock={handleUnlockApp}
      />
    );
  }

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      className="h-dvh w-full max-w-[100vw] overflow-hidden flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
    >
      {/* CLEAN MODERN SINGLE-ROW TOP HEADER WITH EXPANDABLE MOBILE SEARCH */}
      <header className="shrink-0 z-30 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 w-full max-w-[100vw]">
        <div className="px-2.5 sm:px-4 xl:px-6 h-13 sm:h-14 flex flex-nowrap items-center justify-between gap-2 sm:gap-3 w-full">
          {/* Start: Mobile menu button + App Brand (uses all available width without wrapping) */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1 sm:flex-initial">
            <button
              type="button"
              data-testid="mobile-menu-btn"
              onClick={() => setIsMobileSidebarOpen(true)}
              aria-label={t.openMenu}
              title={t.openMenu}
              className="lg:hidden h-9 w-9 -ms-1 shrink-0 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 min-w-0 flex-1 sm:flex-initial">
              <button
                type="button"
                onClick={() => setSelectedNode({ type: 'dashboard' })}
                className="text-[15px] sm:text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 truncate min-w-0 whitespace-nowrap cursor-pointer font-display hover:text-blue-600 dark:hover:text-blue-400 transition-colors text-start"
              >
                {t.appName}
              </button>
              <span className="hidden xl:inline-block text-slate-300 dark:text-slate-700 shrink-0">|</span>
              <span className="hidden xl:inline-block text-xs text-slate-500 dark:text-slate-400 font-normal truncate max-w-[200px] 2xl:max-w-none">
                {t.appSubtitle}
              </span>
            </div>

            <span className="hidden 2xl:inline-flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400 ms-1 shrink-0">
              {localFolderMeta.isConnected ? (
                <>
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>{localFolderMeta.folderName}</span>
                </>
              ) : (
                <>
                  <Wifi className="w-3.5 h-3.5" />
                  <span>{t.offlineSyncBadge}</span>
                </>
              )}
            </span>
          </div>

          {/* Center: Inline Search on >=640px */}
          <div
            ref={isMobileSearchOpen ? undefined : searchContainerRef}
            className="hidden sm:block flex-1 max-w-md mx-auto relative min-w-0"
          >
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-slate-400 absolute start-3 pointer-events-none" />
              <input
                ref={isMobileSearchOpen ? undefined : searchInputRef}
                type="search"
                value={globalSearchQuery}
                onFocus={() => setIsSearchOpen(true)}
                onChange={(e) => {
                  setGlobalSearchQuery(e.target.value);
                  setIsSearchOpen(true);
                }}
                placeholder={t.globalSearchPlaceholder}
                aria-label={t.globalSearchPlaceholder}
                className="w-full h-9 ps-9 pe-8 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:bg-white dark:focus:bg-slate-900 transition-colors"
              />
              {globalSearchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setGlobalSearchQuery('');
                    setIsSearchOpen(false);
                  }}
                  aria-label={t.cancel}
                  className="absolute end-2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {isSearchOpen && globalSearchQuery.trim().length > 0 && (
              <div className="absolute start-0 end-0 top-11 z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {searchResults.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                    {t.noSearchResults}
                  </div>
                ) : (
                  searchResults.map((res) => (
                    <button
                      key={res.id}
                      type="button"
                      onClick={() => {
                        setSelectedNode(res.node);
                        setIsSearchOpen(false);
                        setIsMobileSearchOpen(false);
                        setGlobalSearchQuery('');
                      }}
                      className="w-full px-3.5 py-2.5 text-start hover:bg-slate-50 dark:hover:bg-slate-800/60 flex items-start gap-2.5 transition-colors cursor-pointer"
                    >
                      <div className="mt-0.5 text-blue-600 dark:text-blue-400 shrink-0">
                        {res.type === 'folder' ? (
                          <Folder className="w-4 h-4" />
                        ) : res.type === 'project' ? (
                          <Layers className="w-4 h-4" />
                        ) : (
                          <CheckSquare className="w-4 h-4" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {res.priority && (
                              <PriorityBadge priority={res.priority} t={t} size="xs" />
                            )}
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {res.title}
                            </span>
                          </div>
                          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 shrink-0">
                            {res.type === 'folder'
                              ? t.folderTypeLabel
                              : res.type === 'project'
                                ? t.projectTypeLabel
                                : t.taskTypeLabel}
                          </span>
                        </div>
                        {res.subtitle && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {res.subtitle}
                          </p>
                        )}
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {/* End: Mobile Search Toggle + Install + Lock + New Task */}
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            {/* Mobile Search Toggle (< 640px) */}
            <button
              type="button"
              data-testid="mobile-search-toggle-btn"
              onClick={() => {
                setIsMobileSearchOpen((prev) => {
                  const next = !prev;
                  if (next) {
                    window.setTimeout(() => searchInputRef.current?.focus(), 20);
                  } else {
                    setGlobalSearchQuery('');
                    setIsSearchOpen(false);
                  }
                  return next;
                });
              }}
              aria-label={t.searchToggleButton}
              title={t.searchToggleButton}
              className={`sm:hidden h-8 w-8 rounded-lg border inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                isMobileSearchOpen
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
              }`}
            >
              <Search className="w-4 h-4 shrink-0" />
            </button>

            {/* Settings Button */}
            <button
              type="button"
              data-testid="header-settings-btn"
              onClick={() => {
                setIsMobileSidebarOpen(false);
                setSelectedNode({ type: 'settings' });
              }}
              aria-label={t.settingsNav}
              title={t.settingsNav}
              className={`h-8 w-8 sm:h-9 sm:w-9 xl:w-auto xl:px-2.5 rounded-lg border inline-flex items-center justify-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors shrink-0 cursor-pointer ${
                selectedNode.type === 'settings'
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Settings className="w-4 h-4 shrink-0" />
              <span className="hidden xl:inline">{t.mobileNavSettings}</span>
            </button>

            {/* Primary Action: New Task */}
            <button
              type="button"
              data-testid="header-new-task-btn"
              onClick={() =>
                setNewTaskContext({
                  isOpen: true,
                  folderId: activeFolder?.id || activeProject?.folderId,
                  projectId: activeProject?.id || activeTask?.projectId,
                })
              }
              aria-label={t.newTaskButton}
              title={t.newTaskButton}
              className="h-8 w-8 sm:h-9 sm:w-9 xl:w-auto xl:px-3.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span className="hidden xl:inline">{t.newTaskButton}</span>
            </button>
          </div>
        </div>

        {/* Expandable Mobile Search Bar (< 640px, shown only when toggled) */}
        {isMobileSearchOpen && (
          <div
            ref={searchContainerRef}
            className="sm:hidden px-2.5 pb-2.5 pt-0.5 relative w-full"
          >
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-slate-400 absolute start-3 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="search"
                value={globalSearchQuery}
                onFocus={() => setIsSearchOpen(true)}
                onChange={(e) => {
                  setGlobalSearchQuery(e.target.value);
                  setIsSearchOpen(true);
                }}
                placeholder={t.globalSearchPlaceholder}
                aria-label={t.globalSearchPlaceholder}
                className="w-full h-9 ps-9 pe-8 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:bg-white dark:focus:bg-slate-900 transition-colors"
              />
              <button
                type="button"
                onClick={() => {
                  setGlobalSearchQuery('');
                  setIsSearchOpen(false);
                  setIsMobileSearchOpen(false);
                }}
                aria-label={t.cancel}
                className="absolute end-2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {isSearchOpen && globalSearchQuery.trim().length > 0 && (
              <div className="absolute start-2.5 end-2.5 top-10 z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {searchResults.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                    {t.noSearchResults}
                  </div>
                ) : (
                  searchResults.map((res) => (
                    <button
                      key={res.id}
                      type="button"
                      onClick={() => {
                        setSelectedNode(res.node);
                        setIsSearchOpen(false);
                        setIsMobileSearchOpen(false);
                        setGlobalSearchQuery('');
                      }}
                      className="w-full px-3.5 py-2.5 text-start hover:bg-slate-50 dark:hover:bg-slate-800/60 flex items-start gap-2.5 transition-colors cursor-pointer"
                    >
                      <div className="mt-0.5 text-blue-600 dark:text-blue-400 shrink-0">
                        {res.type === 'folder' ? (
                          <Folder className="w-4 h-4" />
                        ) : res.type === 'project' ? (
                          <Layers className="w-4 h-4" />
                        ) : (
                          <CheckSquare className="w-4 h-4" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {res.priority && (
                              <PriorityBadge priority={res.priority} t={t} size="xs" />
                            )}
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {res.title}
                            </span>
                          </div>
                          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 shrink-0">
                            {res.type === 'folder'
                              ? t.folderTypeLabel
                              : res.type === 'project'
                                ? t.projectTypeLabel
                                : t.taskTypeLabel}
                          </span>
                        </div>
                        {res.subtitle && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {res.subtitle}
                          </p>
                        )}
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        )}
      </header>

      {/* BODY: SIDE LIST + SINGLE FOCUSED MAIN VIEW */}
      <div className="flex-1 flex min-h-0 min-w-0 w-full overflow-hidden">
        {/* Desktop Persistent Side List (288px) */}
        <div className="hidden lg:block w-72 shrink-0 h-full overflow-hidden">
          <div className="h-full">
            <SidebarTree
              folders={workspace.folders}
              projects={workspace.projects}
              tasks={workspace.tasks}
              selectedNode={selectedNode}
              overallProgress={metrics.overallProgressPercent}
              trashCount={trashItems.length}
              unreadNotificationsCount={unreadNotificationsCount}
              lang={lang}
              t={t}
              onSelectNode={(node) => setSelectedNode(node)}
              onCreateFolder={handleCreateFolder}
              onUpdateFolder={handleUpdateFolder}
              onDuplicateFolder={(folderId) => handleDuplicateFolder(folderId, false)}
              onReorderFolders={handleReorderFolders}
              onDeleteFolder={handleDeleteFolder}
              onCreateProject={handleCreateProject}
              onUpdateProject={handleUpdateProject}
              onDuplicateProject={(projectId) => handleDuplicateProject(projectId, false)}
              onReorderProjects={handleReorderProjects}
              onDeleteProject={handleDeleteProject}
              onOpenNewTaskForProject={(folderId, projectId) =>
                setNewTaskContext({ isOpen: true, folderId, projectId })
              }
              onMoveProject={(projectId) =>
                setMoveModalTarget({ type: 'project', projectId })
              }
              onMoveTask={(taskId) =>
                setMoveModalTarget({ type: 'task', taskId })
              }
              onDuplicateTask={(taskId) => handleDuplicateTask(taskId, false)}
              onReorderTasks={handleReorderTasks}
              onDeleteTask={handleDeleteTask}
              onTogglePinProject={handleTogglePinProject}
              onTogglePinTask={handleTogglePinTask}
              onToggleTaskDone={handleToggleTaskDone}
              onOpenImportModal={() =>
                setImportModalContext({
                  isOpen: true,
                  defaultFolderId:
                    activeFolder?.id ||
                    activeProject?.folderId ||
                    activeTask?.folderId,
                  defaultProjectId: activeProject?.id || activeTask?.projectId,
                  defaultTaskId: activeTask?.id,
                })
              }
            />
          </div>
        </div>

        {/* Mobile Slide-Over Side List Drawer */}
        {isMobileSidebarOpen && (
          <div className="lg:hidden fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex">
            <div className="w-80 max-w-[85vw] h-full bg-white dark:bg-slate-900 flex flex-col">
              <div className="h-12 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  {t.sidebarTitle}
                </span>
                <button
                  type="button"
                  onClick={() => setIsMobileSidebarOpen(false)}
                  aria-label={t.closeMenu}
                  className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded-lg"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0">
                <SidebarTree
                  folders={workspace.folders}
                  projects={workspace.projects}
                  tasks={workspace.tasks}
                  selectedNode={selectedNode}
                  overallProgress={metrics.overallProgressPercent}
                  trashCount={trashItems.length}
                  unreadNotificationsCount={unreadNotificationsCount}
                  lang={lang}
                  t={t}
                  onSelectNode={(node) => {
                    setSelectedNode(node);
                    setIsMobileSidebarOpen(false);
                  }}
                  onCreateFolder={handleCreateFolder}
                  onUpdateFolder={handleUpdateFolder}
                  onDuplicateFolder={(folderId) => {
                    setIsMobileSidebarOpen(false);
                    handleDuplicateFolder(folderId, false);
                  }}
                  onReorderFolders={handleReorderFolders}
                  onDeleteFolder={handleDeleteFolder}
                  onCreateProject={handleCreateProject}
                  onUpdateProject={handleUpdateProject}
                  onDuplicateProject={(projectId) => {
                    setIsMobileSidebarOpen(false);
                    handleDuplicateProject(projectId, false);
                  }}
                  onReorderProjects={handleReorderProjects}
                  onDeleteProject={handleDeleteProject}
                  onOpenNewTaskForProject={(folderId, projectId) => {
                    setIsMobileSidebarOpen(false);
                    setNewTaskContext({ isOpen: true, folderId, projectId });
                  }}
                  onMoveProject={(projectId) => {
                    setIsMobileSidebarOpen(false);
                    setMoveModalTarget({ type: 'project', projectId });
                  }}
                  onMoveTask={(taskId) => {
                    setIsMobileSidebarOpen(false);
                    setMoveModalTarget({ type: 'task', taskId });
                  }}
                  onOpenImportModal={() => {
                    setIsMobileSidebarOpen(false);
                    setImportModalContext({
                      isOpen: true,
                      defaultFolderId:
                        activeFolder?.id ||
                        activeProject?.folderId ||
                        activeTask?.folderId,
                      defaultProjectId: activeProject?.id || activeTask?.projectId,
                      defaultTaskId: activeTask?.id,
                    });
                  }}
                  onDuplicateTask={(taskId) => {
                    setIsMobileSidebarOpen(false);
                    handleDuplicateTask(taskId, false);
                  }}
                  onReorderTasks={handleReorderTasks}
                  onDeleteTask={handleDeleteTask}
                  onTogglePinProject={handleTogglePinProject}
                  onTogglePinTask={handleTogglePinTask}
                  onToggleTaskDone={handleToggleTaskDone}
                />
              </div>
            </div>
          </div>
        )}

        {/* FOCUSED MAIN CANVAS */}
        <main
          key={`${selectedNode.type}-${'id' in selectedNode ? selectedNode.id : 'root'}`}
          className="flex-1 min-w-0 min-h-0 w-full max-w-full px-3 sm:px-6 lg:px-8 pt-3.5 sm:pt-6 pb-20 lg:pb-8 overflow-y-auto overflow-x-hidden overscroll-y-contain"
        >
          {selectedNode.type === 'settings' && (
            <SettingsView
              workspace={workspace}
              lang={lang}
              t={t}
              darkMode={isDarkMode}
              syncMeta={syncMeta}
              localFolderMeta={localFolderMeta}
              onUpdateLocalFolderMeta={setLocalFolderMeta}
              onSelectLanguage={setLang}
              onToggleDarkMode={() => setIsDarkMode((d) => !d)}
              onSetDarkMode={(dark) => setIsDarkMode(dark)}
              onRestoreWorkspace={(nextState, options) => {
                const normalizedReplacement: WorkspaceState = {
                  folders: nextState.folders,
                  projects: nextState.projects,
                  tasks: nextState.tasks,
                  trash: Array.isArray(nextState.trash) ? nextState.trash : [],
                  notifications: Array.isArray(nextState.notifications)
                    ? nextState.notifications
                    : [],
                  templates: Array.isArray(nextState.templates)
                    ? nextState.templates
                    : [],
                };
                commitWorkspace(() => normalizedReplacement, options);
              }}
              onResetDefaultWorkspace={handleResetDefaultWorkspaceWithConfirm}
              onLockApp={handleLockApp}
              onSettingsChanged={handleSettingsChanged}
            />
          )}

          {selectedNode.type === 'trash' && (
            <TrashView
              trashItems={trashItems}
              t={t}
              onRestoreItem={handleRestoreTrashItem}
              onDeleteItemPermanently={handleDeleteTrashItemPermanently}
              onEmptyTrash={handleEmptyTrash}
            />
          )}

          {selectedNode.type === 'notifications' && (
            <NotificationCenter
              notifications={notifications}
              t={t}
              onSelectNotification={handleSelectNotification}
              onMarkAllRead={handleMarkAllNotificationsRead}
              onClearAll={handleClearAllNotifications}
              onScanRemindersNow={handleScanRemindersNow}
              onNavigate={setSelectedNode}
            />
          )}

          {selectedNode.type === 'calendar' && (
            <CalendarTimelineView
              tasks={workspace.tasks}
              projects={workspace.projects}
              folders={workspace.folders}
              lang={lang}
              t={t}
              onSelectNode={setSelectedNode}
              onRescheduleTask={handleRescheduleTask}
              onOpenNewTaskModal={() =>
                setNewTaskContext({
                  isOpen: true,
                  folderId: activeFolder?.id || activeProject?.folderId,
                  projectId: activeProject?.id || activeTask?.projectId,
                })
              }
            />
          )}

          {selectedNode.type === 'files' && (
            <FilesLibraryView
              folders={workspace.folders}
              tasks={workspace.tasks}
              projects={workspace.projects}
              lang={lang}
              t={t}
              onSelectNode={setSelectedNode}
            />
          )}

          {selectedNode.type === 'dashboard' && (
            <DashboardView
              projects={workspace.projects}
              tasks={workspace.tasks}
              metrics={metrics}
              lang={lang}
              t={t}
              onSelectNode={setSelectedNode}
              onTogglePinProject={handleTogglePinProject}
              onTogglePinTask={handleTogglePinTask}
              onOpenPdfExport={(preset) =>
                setPdfExportTarget({
                  mode: 'workspace',
                  folders: workspace.folders,
                  projects: workspace.projects,
                  tasks: workspace.tasks,
                  initialPreset: preset,
                })
              }
            />
          )}

          {selectedNode.type === 'folder' && activeFolder && (
            <FolderDetailView
              folder={activeFolder}
              projects={workspace.projects.filter(
                (p) => p.folderId === activeFolder.id
              )}
              tasks={workspace.tasks}
              lang={lang}
              t={t}
              onSelectNode={setSelectedNode}
              onUpdateFolder={handleUpdateFolder}
              onDuplicateFolder={(folderId) => handleDuplicateFolder(folderId, true)}
              onDeleteFolder={handleDeleteFolder}
              onCreateProject={handleCreateProject}
              onUpdateProject={handleUpdateProject}
              onDuplicateProject={(projectId) => handleDuplicateProject(projectId, false)}
              onReorderProjects={handleReorderProjects}
              onMoveProject={(projectId) =>
                setMoveModalTarget({ type: 'project', projectId })
              }
              onDeleteProject={handleDeleteProject}
              onTogglePinProject={handleTogglePinProject}
              onOpenPdfExport={(preset) => {
                const folderProjects = workspace.projects.filter(
                  (p) => p.folderId === activeFolder.id
                );
                const folderTasks = workspace.tasks.filter(
                  (tsk) =>
                    tsk.folderId === activeFolder.id ||
                    folderProjects.some((p) => p.id === tsk.projectId)
                );
                setPdfExportTarget({
                  mode: 'folder',
                  folder: activeFolder,
                  projects: folderProjects,
                  tasks: folderTasks,
                  initialPreset: preset,
                });
              }}
            />
          )}

          {selectedNode.type === 'project' && activeProject && (
            <ProjectDetailView
              project={activeProject}
              parentFolder={workspace.folders.find(
                (f) => f.id === activeProject.folderId
              )}
              allProjects={workspace.projects}
              allFolders={workspace.folders}
              tasks={workspace.tasks.filter(
                (tsk) => tsk.projectId === activeProject.id
              )}
              lang={lang}
              t={t}
              onSelectNode={setSelectedNode}
              onUpdateProject={handleUpdateProject}
              onDeleteProject={handleDeleteProject}
              onOpenNewTaskModal={() =>
                setNewTaskContext({
                  isOpen: true,
                  folderId: activeProject.folderId,
                  projectId: activeProject.id,
                })
              }
              onOpenImportModal={() =>
                setImportModalContext({
                  isOpen: true,
                  defaultMode: 'existing_group',
                  defaultFolderId: activeProject.folderId,
                  defaultProjectId: activeProject.id,
                })
              }
              onDuplicateProject={(projectId) => handleDuplicateProject(projectId, true)}
              onMoveProject={(projectId) =>
                setMoveModalTarget({ type: 'project', projectId })
              }
              onMoveTask={(taskId) =>
                setMoveModalTarget({ type: 'task', taskId })
              }
              onDuplicateTask={(taskId) => handleDuplicateTask(taskId, false)}
              onReorderTasks={handleReorderTasks}
              onMoveSelectedTasks={handleMoveSelectedTasks}
              onUpdateTaskMeta={handleUpdateTaskMeta}
              onDeleteTask={handleDeleteTask}
              onTogglePinProject={handleTogglePinProject}
              onTogglePinTask={handleTogglePinTask}
              onToggleTaskDone={handleToggleTaskDone}
              onBatchUpdateTasks={handleBatchUpdateTasks}
              onBatchDeleteTasks={handleBatchDeleteTasks}
              onOpenPdfExport={(preset) =>
                setPdfExportTarget({
                  mode: 'project',
                  project: activeProject,
                  tasks: workspace.tasks.filter(
                    (tsk) => tsk.projectId === activeProject.id
                  ),
                  initialPreset: preset,
                })
              }
            />
          )}

          {selectedNode.type === 'task' && activeTask && (
            <TaskDetailPanel
              task={activeTask}
              parentProject={workspace.projects.find(
                (p) => p.id === activeTask.projectId
              )}
              lang={lang}
              t={t}
              onBackToProject={
                activeTask.projectId
                  ? () =>
                      setSelectedNode({
                        type: 'project',
                        id: activeTask.projectId!,
                      })
                  : undefined
              }
              onAddTodo={handleAddTodo}
              onEditTodo={handleEditTodo}
              onReorderTodos={handleReorderTodos}
              onToggleTodo={handleToggleTodo}
              onDeleteTodo={handleDeleteTodo}
              onAddSubTodo={handleAddSubTodo}
              onToggleSubTodo={handleToggleSubTodo}
              onEditSubTodo={handleEditSubTodo}
              onDeleteSubTodo={handleDeleteSubTodo}
              onAddPhotoToTodo={handleAddPhotoToTodo}
              onDeletePhotoFromTodo={handleDeletePhotoFromTodo}
              onAddUpdate={handleAddUpdate}
              onEditUpdate={handleEditUpdate}
              onDeleteUpdate={handleDeleteUpdate}
              onAddPhotoToUpdate={handleAddPhotoToUpdate}
              onDeletePhotoFromUpdate={handleDeletePhotoFromUpdate}
              onAddAttachment={handleAddAttachment}
              onEditAttachment={handleEditAttachment}
              onDeleteAttachment={handleDeleteAttachment}
              onCreateAttachmentFolder={handleCreateAttachmentFolder}
              onRenameAttachmentFolder={handleRenameAttachmentFolder}
              onDeleteAttachmentFolder={handleDeleteAttachmentFolder}
              onMoveAttachmentToFolder={handleMoveAttachmentToFolder}
              onRenewRecurringTask={handleRenewRecurringTask}
              onDeleteRenewalArchive={handleDeleteRenewalArchive}
              onAnnotatePhoto={handleAnnotatePhoto}
              onUpdateTaskMeta={handleUpdateTaskMeta}
              onToggleTaskDone={handleToggleTaskDone}
              onOpenImportModal={() =>
                setImportModalContext({
                  isOpen: true,
                  defaultMode: 'existing_task_subtasks',
                  defaultFolderId: activeTask.folderId,
                  defaultProjectId: activeTask.projectId,
                  defaultTaskId: activeTask.id,
                })
              }
              onOpenPdfExport={(preset) =>
                setPdfExportTarget({
                  mode: 'task',
                  task: activeTask,
                  initialPreset: preset,
                })
              }
              onMoveTask={(taskId) =>
                setMoveModalTarget({ type: 'task', taskId })
              }
              onDuplicateTask={(taskId) => handleDuplicateTask(taskId, true)}
              onDeleteTask={handleDeleteTask}
              onTogglePinTask={handleTogglePinTask}
              onSaveTaskAsTemplate={handleSaveTaskAsTemplate}
              onAddTagToTask={handleAddTagToTask}
              onRemoveTagFromTask={handleRemoveTagFromTask}
            />
          )}
        </main>
      </div>

      {/* LIVE FLOATING NOTIFICATION TOAST BANNER */}
      {liveToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-18 lg:bottom-5 inset-x-3 sm:inset-x-auto sm:end-4 z-40 sm:max-w-sm bg-slate-900 dark:bg-slate-800 text-white border border-slate-700 rounded-xl shadow-xl p-3 flex items-start gap-3"
        >
          <div className="w-7 h-7 rounded-lg bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400 shrink-0 mt-0.5">
            <Bell className="w-4 h-4" />
          </div>
          <div
            onClick={() => {
              if (liveToast.targetNode) {
                setSelectedNode(liveToast.targetNode);
              }
              setLiveToast(null);
            }}
            className="min-w-0 flex-1 cursor-pointer"
          >
            <div className="text-xs font-bold text-white truncate">
              {liveToast.title}
            </div>
            <div className="text-[11px] text-slate-300 truncate mt-0.5">
              {liveToast.message}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setLiveToast(null)}
            aria-label={t.cancel}
            className="p-1 text-slate-400 hover:text-white rounded"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* MOBILE & TABLET FIXED BOTTOM THUMB-ZONE NAVIGATION BAR (< 1024px) */}
      <nav
        aria-label={t.sidebarTitle}
        className="lg:hidden shrink-0 z-40 h-14 w-full max-w-[100vw] bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 items-center px-1"
      >
        <button
          type="button"
          data-testid="mobile-nav-dashboard"
          onClick={() => {
            setIsMobileSidebarOpen(false);
            setSelectedNode({ type: 'dashboard' });
          }}
          className={`flex flex-col items-center justify-center min-h-[44px] rounded-xl transition-colors cursor-pointer ${
            selectedNode.type === 'dashboard' && !isMobileSidebarOpen
              ? 'text-blue-600 dark:text-blue-400 font-semibold'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <BarChart3 className="w-5 h-5" />
          <span className="text-[10px] mt-0.5 truncate max-w-[64px]">{t.mobileNavHome}</span>
        </button>

        <button
          type="button"
          data-testid="mobile-nav-workspace"
          onClick={() => setIsMobileSidebarOpen((v) => !v)}
          className={`flex flex-col items-center justify-center min-h-[44px] rounded-xl transition-colors cursor-pointer ${
            isMobileSidebarOpen ||
            selectedNode.type === 'folder' ||
            selectedNode.type === 'project' ||
            selectedNode.type === 'task'
              ? 'text-blue-600 dark:text-blue-400 font-semibold'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <FolderKanban className="w-5 h-5" />
          <span className="text-[10px] mt-0.5 truncate max-w-[64px]">{t.mobileNavLists}</span>
        </button>

        <button
          type="button"
          data-testid="mobile-nav-new-task"
          onClick={() => {
            setIsMobileSidebarOpen(false);
            setNewTaskContext({
              isOpen: true,
              folderId: activeFolder?.id || activeProject?.folderId,
              projectId: activeProject?.id || activeTask?.projectId,
            });
          }}
          className="flex flex-col items-center justify-center min-h-[44px] rounded-xl text-blue-600 dark:text-blue-400 font-semibold cursor-pointer"
        >
          <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center shadow-xs">
            <Plus className="w-4 h-4" />
          </div>
          <span className="text-[10px] mt-0.5 truncate max-w-[64px]">{t.navNewTask}</span>
        </button>

        <button
          type="button"
          data-testid="mobile-nav-calendar"
          aria-label={t.calendarNav}
          title={t.calendarNav}
          onClick={() => {
            setIsMobileSidebarOpen(false);
            setSelectedNode({ type: 'calendar' });
          }}
          className={`flex flex-col items-center justify-center min-h-[44px] rounded-xl transition-colors cursor-pointer ${
            selectedNode.type === 'calendar' && !isMobileSidebarOpen
              ? 'text-blue-600 dark:text-blue-400 font-semibold'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Calendar className="w-5 h-5" />
          <span className="text-[10px] mt-0.5 truncate max-w-[64px]">{t.mobileNavCalendar}</span>
        </button>

        <button
          type="button"
          data-testid="mobile-nav-files"
          aria-label={t.filesLibraryNav}
          title={t.filesLibraryNav}
          onClick={() => {
            setIsMobileSidebarOpen(false);
            setSelectedNode({ type: 'files' });
          }}
          className={`flex flex-col items-center justify-center min-h-[44px] rounded-xl transition-colors cursor-pointer ${
            selectedNode.type === 'files' && !isMobileSidebarOpen
              ? 'text-blue-600 dark:text-blue-400 font-semibold'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <FolderOpen className="w-5 h-5" />
          <span className="text-[10px] mt-0.5 truncate max-w-[64px]">{t.mobileNavFiles}</span>
        </button>
      </nav>

      {/* New Task Modal */}
      <NewTaskModal
        isOpen={newTaskContext.isOpen}
        folders={workspace.folders}
        projects={workspace.projects}
        templates={workspace.templates || []}
        defaultFolderId={newTaskContext.folderId}
        defaultProjectId={newTaskContext.projectId}
        lang={lang}
        t={t}
        onClose={() => setNewTaskContext({ isOpen: false })}
        onCreateTask={handleCreateTask}
        onDeleteTemplate={handleDeleteTemplate}
      />

      {/* Smart Task Import Modal (Text / PDF / Excel) */}
      <ImportTasksModal
        context={importModalContext}
        workspace={workspace}
        lang={lang}
        t={t}
        onClose={() => setImportModalContext({ isOpen: false })}
        onConfirmImport={handleConfirmTaskImport}
      />

      {/* Move Task / Group Modal */}
      <MoveItemModal
        target={moveModalTarget}
        folders={workspace.folders}
        projects={workspace.projects}
        tasks={workspace.tasks}
        lang={lang}
        t={t}
        onClose={() => setMoveModalTarget(null)}
        onConfirmMoveTask={handleConfirmMoveTask}
        onConfirmMoveProject={handleConfirmMoveProject}
      />

      {/* Customizable PDF Export Modal */}
      <PdfExportModal
        target={pdfExportTarget}
        lang={lang}
        t={t}
        onClose={() => setPdfExportTarget(null)}
      />

      {/* Global Confirm Delete Modal for all app items */}
      <ConfirmDeleteModal
        state={confirmDeleteState}
        t={t}
        onCancel={() => setConfirmDeleteState(null)}
      />

      {/* Offline Status Indicator */}
      <OfflineIndicator t={t} />
    </div>
  );
}
