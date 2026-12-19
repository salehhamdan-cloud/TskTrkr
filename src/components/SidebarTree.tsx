import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  Bell,
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  Folder,
  FolderOpen,
  FolderPlus,
  GripVertical,
  Layers,
  MoreVertical,
  Pencil,
  Pin,
  Plus,
  Settings,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  FolderItem,
  LanguageCode,
  ProjectGroupItem,
  SelectedSidebarNode,
  TaskItem,
} from '../types/task';
import {
  resolveLocalizedText,
  TranslationDictionary,
} from '../i18n/translations';
import {
  calculateTaskProgress,
  collectWorkspaceFilesAndFolders,
} from '../utils/taskLogic';

interface SidebarTreeProps {
  folders: FolderItem[];
  projects: ProjectGroupItem[];
  tasks: TaskItem[];
  selectedNode: SelectedSidebarNode;
  overallProgress: number;
  trashCount?: number;
  unreadNotificationsCount?: number;
  lang: LanguageCode;
  t: TranslationDictionary;
  onSelectNode: (node: SelectedSidebarNode) => void;
  onCreateFolder: (name: string) => void;
  onUpdateFolder: (folderId: string, name: string) => void;
  onDuplicateFolder?: (folderId: string) => void;
  onReorderFolders?: (sourceFolderId: string, targetFolderId: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onCreateProject: (folderId: string, name: string, description?: string) => void;
  onUpdateProject: (projectId: string, patch: { name?: string; description?: string }) => void;
  onDuplicateProject?: (projectId: string) => void;
  onReorderProjects?: (sourceProjectId: string, targetProjectId: string) => void;
  onDeleteProject: (projectId: string) => void;
  onOpenNewTaskForProject: (folderId: string, projectId: string) => void;
  onMoveProject?: (projectId: string) => void;
  onMoveTask?: (taskId: string) => void;
  onDuplicateTask?: (taskId: string) => void;
  onReorderTasks?: (sourceTaskId: string, targetTaskId: string) => void;
  onTogglePinProject?: (projectId: string) => void;
  onTogglePinTask?: (taskId: string) => void;
  onToggleTaskDone?: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
}

type SidebarTaskVisualState = 'completed' | 'in_progress' | 'new';

function getSidebarTaskVisualState(
  task: TaskItem,
  prog: number
): SidebarTaskVisualState {
  if (task.status === 'completed' || (!task.simpleCompletion && prog === 100)) {
    return 'completed';
  }
  if (
    task.status === 'in_progress' ||
    task.status === 'review' ||
    (!task.simpleCompletion && prog > 0)
  ) {
    return 'in_progress';
  }
  return 'new';
}

export const SidebarTree: React.FC<SidebarTreeProps> = ({
  folders,
  projects,
  tasks,
  selectedNode,
  overallProgress,
  trashCount = 0,
  unreadNotificationsCount = 0,
  lang,
  t,
  onSelectNode,
  onCreateFolder,
  onUpdateFolder,
  onDuplicateFolder,
  onReorderFolders,
  onDeleteFolder,
  onCreateProject,
  onUpdateProject,
  onDuplicateProject,
  onReorderProjects,
  onDeleteProject,
  onOpenNewTaskForProject,
  onMoveProject,
  onMoveTask,
  onDuplicateTask,
  onReorderTasks,
  onTogglePinProject,
  onTogglePinTask,
  onToggleTaskDone,
  onDeleteTask,
}) => {
  const pinnedProjects = projects.filter((p) => p.pinned);
  const pinnedTasks = tasks.filter((tsk) => tsk.pinned);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    folders.forEach((f) => {
      map[f.id] = true;
    });
    return map;
  });

  const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    projects.forEach((p) => {
      map[p.id] = true;
    });
    return map;
  });

  // Single collapsed group for all completed tasks across the workspace
  const [isCompletedGroupExpanded, setIsCompletedGroupExpanded] = useState(false);

  const completedTasks = tasks.filter(
    (tsk) => getSidebarTaskVisualState(tsk, calculateTaskProgress(tsk)) === 'completed'
  );
  const workspaceFilesCount = collectWorkspaceFilesAndFolders(
    tasks,
    projects,
    lang
  ).files.length;
  const projectNameById = new Map(
    projects.map((p) => [p.id, resolveLocalizedText(p.name, p.localizedName, lang)])
  );

  // Add folder inline state
  const [isAddingFolder, setIsAddingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  // Edit folder inline state
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingFolderName, setEditingFolderName] = useState('');

  // Add project inline state per folder
  const [addingProjectForFolderId, setAddingProjectForFolderId] = useState<string | null>(null);
  const [newProjectName, setNewProjectName] = useState('');

  // Edit project inline state
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [editingProjectName, setEditingProjectName] = useState('');

  // Drag-and-drop & Reorder Mode state for folders, projects, and tasks
  const [isReorderMode, setIsReorderMode] = useState(false);
  const [draggedFolderId, setDraggedFolderId] = useState<string | null>(null);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [draggedProjectId, setDraggedProjectId] = useState<string | null>(null);
  const [dragOverProjectId, setDragOverProjectId] = useState<string | null>(null);
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dragOverTaskId, setDragOverTaskId] = useState<string | null>(null);

  // Compact single-button row action menu (replaces crowded multi-icon strips)
  const [openRowMenu, setOpenRowMenu] = useState<{
    key: string;
    type: 'folder' | 'project' | 'task';
    id: string;
    top: number;
    left: number;
  } | null>(null);
  const rowMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openRowMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (rowMenuRef.current?.contains(target)) return;
      if (target?.closest('[data-sidebar-menu-trigger="true"]')) return;
      setOpenRowMenu(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenRowMenu(null);
    };
    const handleResize = () => setOpenRowMenu(null);
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [openRowMenu]);

  const toggleRowActionMenu = (
    e: React.MouseEvent<HTMLButtonElement>,
    type: 'folder' | 'project' | 'task',
    id: string
  ) => {
    e.stopPropagation();
    const key = `${type}:${id}`;
    if (openRowMenu?.key === key) {
      setOpenRowMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 196;
    const estimatedHeight = type === 'task' ? 132 : type === 'folder' ? 240 : 272;
    const margin = 8;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const isRtl = document.documentElement.dir === 'rtl';

    let left = isRtl ? rect.left : rect.right - menuWidth;
    left = Math.max(margin, Math.min(left, viewportW - menuWidth - margin));

    let top = rect.bottom + 4;
    if (top + estimatedHeight > viewportH - margin) {
      top = Math.max(margin, rect.top - estimatedHeight - 4);
    }

    setOpenRowMenu({ key, type, id, top, left });
  };

  const toggleFolderExpand = (folderId: string) => {
    setExpandedFolders((prev) => ({ ...prev, [folderId]: !(prev[folderId] ?? true) }));
  };

  const toggleProjectExpand = (projectId: string) => {
    setExpandedProjects((prev) => ({ ...prev, [projectId]: !(prev[projectId] ?? true) }));
  };

  const handleAddFolderSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    onCreateFolder(newFolderName.trim());
    setNewFolderName('');
    setIsAddingFolder(false);
  };

  const handleSaveFolderEdit = (folderId: string) => {
    if (editingFolderName.trim()) {
      onUpdateFolder(folderId, editingFolderName.trim());
    }
    setEditingFolderId(null);
  };

  const handleAddProjectSubmit = (e: React.FormEvent, folderId: string) => {
    e.preventDefault();
    if (!newProjectName.trim()) return;
    onCreateProject(folderId, newProjectName.trim());
    setNewProjectName('');
    setAddingProjectForFolderId(null);
    setExpandedFolders((prev) => ({ ...prev, [folderId]: true }));
  };

  const handleSaveProjectEdit = (projectId: string) => {
    if (editingProjectName.trim()) {
      onUpdateProject(projectId, { name: editingProjectName.trim() });
    }
    setEditingProjectId(null);
  };

  const activeMenuFolder =
    openRowMenu?.type === 'folder'
      ? folders.find((f) => f.id === openRowMenu.id)
      : undefined;
  const activeMenuFolderIndex = activeMenuFolder
    ? folders.findIndex((f) => f.id === activeMenuFolder.id)
    : -1;
  const activeMenuProject =
    openRowMenu?.type === 'project'
      ? projects.find((p) => p.id === openRowMenu.id)
      : undefined;
  const activeMenuSiblingProjects = activeMenuProject
    ? projects.filter((p) => p.folderId === activeMenuProject.folderId)
    : [];
  const activeMenuProjectIndex = activeMenuProject
    ? activeMenuSiblingProjects.findIndex((p) => p.id === activeMenuProject.id)
    : -1;
  const activeMenuTask =
    openRowMenu?.type === 'task'
      ? tasks.find((tsk) => tsk.id === openRowMenu.id)
      : undefined;
  const isActiveMenuTaskCompleted = activeMenuTask
    ? getSidebarTaskVisualState(activeMenuTask, calculateTaskProgress(activeMenuTask)) ===
      'completed'
    : false;
  const activeMenuSiblingTasks =
    activeMenuTask && !isActiveMenuTaskCompleted
      ? tasks.filter(
          (tsk) =>
            tsk.projectId === activeMenuTask.projectId &&
            getSidebarTaskVisualState(tsk, calculateTaskProgress(tsk)) !== 'completed'
        )
      : [];
  const activeMenuTaskIndex = activeMenuTask
    ? activeMenuSiblingTasks.findIndex((tsk) => tsk.id === activeMenuTask.id)
    : -1;

  return (
    <aside
      aria-label={t.sidebarTitle}
      className="w-full h-full flex flex-col bg-white dark:bg-slate-900 border-e border-slate-200 dark:border-slate-800 select-none"
    >
      {/* Top Dashboard, Notifications & Trash Navigation Items */}
      <div className="p-3 border-b border-slate-100 dark:border-slate-800 space-y-1">
        <button
          type="button"
          onClick={() => onSelectNode({ type: 'dashboard' })}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
            selectedNode.type === 'dashboard'
              ? 'bg-blue-600 text-white'
              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <span className="inline-flex items-center gap-2.5 truncate">
            <BarChart3 className="w-4 h-4 shrink-0" />
            <span className="truncate">{t.dashboardNav}</span>
          </span>
          <span
            className={`font-mono tabular-nums text-[11px] ${
              selectedNode.type === 'dashboard'
                ? 'text-blue-100'
                : 'text-blue-600 dark:text-blue-400'
            }`}
          >
            {overallProgress}%
          </span>
        </button>

        <button
          type="button"
          data-testid="sidebar-calendar-btn"
          onClick={() => onSelectNode({ type: 'calendar' })}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
            selectedNode.type === 'calendar'
              ? 'bg-blue-600 text-white'
              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <span className="inline-flex items-center gap-2.5 truncate">
            <Calendar className="w-4 h-4 shrink-0" />
            <span className="truncate">{t.calendarNav}</span>
          </span>
        </button>

        <button
          type="button"
          data-testid="sidebar-files-btn"
          onClick={() => onSelectNode({ type: 'files' })}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
            selectedNode.type === 'files'
              ? 'bg-blue-600 text-white'
              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <span className="inline-flex items-center gap-2.5 truncate">
            <FolderOpen className="w-4 h-4 shrink-0" />
            <span className="truncate">{t.filesLibraryNav}</span>
          </span>
          {workspaceFilesCount > 0 && (
            <span
              className={`font-mono tabular-nums text-[11px] ${
                selectedNode.type === 'files'
                  ? 'text-blue-100'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {workspaceFilesCount}
            </span>
          )}
        </button>

        <button
          type="button"
          data-testid="sidebar-notifications-btn"
          onClick={() => onSelectNode({ type: 'notifications' })}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
            selectedNode.type === 'notifications'
              ? 'bg-blue-600 text-white'
              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <span className="inline-flex items-center gap-2.5 truncate">
            <Bell className="w-4 h-4 shrink-0" />
            <span className="truncate">{t.notificationsNav}</span>
          </span>
          {unreadNotificationsCount > 0 && (
            <span
              className={`px-1.5 py-0.5 rounded-md font-mono tabular-nums text-[10px] font-bold ${
                selectedNode.type === 'notifications'
                  ? 'bg-white/20 text-white'
                  : 'bg-blue-600 text-white'
              }`}
            >
              {unreadNotificationsCount}
            </span>
          )}
        </button>

        <button
          type="button"
          data-testid="sidebar-trash-btn"
          onClick={() => onSelectNode({ type: 'trash' })}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
            selectedNode.type === 'trash'
              ? 'bg-rose-600 text-white'
              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <span className="inline-flex items-center gap-2.5 truncate">
            <Trash2 className="w-4 h-4 shrink-0" />
            <span className="truncate">{t.trashNav}</span>
          </span>
          <span
            className={`px-1.5 py-0.5 rounded-md font-mono tabular-nums text-[10px] font-semibold ${
              selectedNode.type === 'trash'
                ? 'bg-white/20 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
            }`}
          >
            {trashCount}
          </span>
        </button>

        <button
          type="button"
          data-testid="sidebar-settings-btn"
          onClick={() => onSelectNode({ type: 'settings' })}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
            selectedNode.type === 'settings'
              ? 'bg-blue-600 text-white'
              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <span className="inline-flex items-center gap-2.5 truncate">
            <Settings className="w-4 h-4 shrink-0" />
            <span className="truncate">{t.settingsNav}</span>
          </span>
        </button>
      </div>

      {/* Pinned & Starred Quick Access Section */}
      {(pinnedProjects.length > 0 || pinnedTasks.length > 0) && (
        <div
          data-testid="sidebar-pinned-section"
          className="px-3 py-2.5 border-b border-slate-100 dark:border-slate-800 bg-amber-50/40 dark:bg-amber-950/15 space-y-1"
        >
          <div className="flex items-center gap-1.5 px-1 text-[10px] font-mono uppercase tracking-wider font-bold text-amber-700 dark:text-amber-400">
            <Pin className="w-3 h-3 shrink-0" />
            <span>{t.pinnedSectionTitle}</span>
          </div>
          {pinnedProjects.map((proj) => {
            const name = resolveLocalizedText(proj.name, proj.localizedName, lang);
            const active =
              selectedNode.type === 'project' && selectedNode.id === proj.id;
            return (
              <div
                key={`pin-prj-${proj.id}`}
                className={`flex items-center justify-between gap-1 rounded-lg px-2 py-1 text-xs ${
                  active
                    ? 'bg-blue-600 text-white font-semibold'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-amber-100/60 dark:hover:bg-slate-800'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectNode({ type: 'project', id: proj.id })}
                  className="flex items-center gap-1.5 min-w-0 flex-1 text-start truncate cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5 shrink-0 text-amber-500" />
                  <span className="truncate">{name}</span>
                </button>
                {onTogglePinProject && (
                  <button
                    type="button"
                    onClick={() => onTogglePinProject(proj.id)}
                    title={t.unpinItemButton}
                    className="p-0.5 rounded text-amber-500 hover:text-amber-600 cursor-pointer"
                  >
                    <Pin className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
          {pinnedTasks.map((tsk) => {
            const title = resolveLocalizedText(tsk.title, tsk.localizedTitle, lang);
            const active =
              selectedNode.type === 'task' && selectedNode.id === tsk.id;
            const prog = calculateTaskProgress(tsk);
            const visualState = getSidebarTaskVisualState(tsk, prog);
            const isDone = visualState === 'completed';
            const pinnedRowTone = active
              ? 'bg-blue-600 text-white font-semibold'
              : 'text-slate-700 dark:text-slate-200 hover:bg-amber-100/60 dark:hover:bg-slate-800';
            const pinnedIconTone = active
              ? visualState === 'completed'
                ? 'text-emerald-200'
                : visualState === 'in_progress'
                  ? 'text-amber-200'
                  : 'text-sky-100'
              : visualState === 'completed'
                ? 'text-emerald-600 dark:text-emerald-400'
                : visualState === 'in_progress'
                  ? 'text-amber-500 dark:text-amber-400'
                  : 'text-sky-600 dark:text-sky-400';

            return (
              <div
                key={`pin-tsk-${tsk.id}`}
                className={`flex items-center justify-between gap-1 rounded-lg px-2 py-1 text-xs transition-colors ${pinnedRowTone}`}
              >
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  {tsk.simpleCompletion && onToggleTaskDone ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleTaskDone(tsk.id);
                      }}
                      title={isDone ? t.markTaskNotDoneButton : t.markTaskDoneButton}
                      aria-label={isDone ? t.markTaskNotDoneButton : t.markTaskDoneButton}
                      className={`shrink-0 p-0.5 -m-0.5 rounded hover:opacity-80 cursor-pointer ${pinnedIconTone}`}
                    >
                      {isDone ? (
                        <CheckSquare className="w-3.5 h-3.5" />
                      ) : (
                        <Square className="w-3.5 h-3.5" />
                      )}
                    </button>
                  ) : isDone ? (
                    <CheckSquare className={`w-3.5 h-3.5 shrink-0 ${pinnedIconTone}`} />
                  ) : (
                    <Square className={`w-3.5 h-3.5 shrink-0 ${pinnedIconTone}`} />
                  )}
                  <button
                    type="button"
                    onClick={() => onSelectNode({ type: 'task', id: tsk.id })}
                    className="min-w-0 flex-1 text-start truncate cursor-pointer"
                  >
                    <span className="truncate">{title}</span>
                  </button>
                </div>
                {onTogglePinTask && (
                  <button
                    type="button"
                    onClick={() => onTogglePinTask(tsk.id)}
                    title={t.unpinItemButton}
                    className={`p-0.5 rounded cursor-pointer ${
                      active
                        ? 'text-amber-200 hover:text-white'
                        : 'text-amber-500 hover:text-amber-600'
                    }`}
                  >
                    <Pin className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Folders Header + Reorder Mode Toggle + Add Folder Action */}
      <div className="px-3.5 pt-4 pb-2 flex items-center justify-between gap-1.5">
        <span className="text-xs font-bold text-slate-500 dark:text-slate-400 truncate">
          {t.foldersHeader}
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          {(onReorderFolders || onReorderProjects || onReorderTasks) && (
            <button
              type="button"
              data-testid="sidebar-reorder-toggle-btn"
              onClick={() => {
                setIsReorderMode((prev) => !prev);
                setOpenRowMenu(null);
              }}
              aria-pressed={isReorderMode}
              title={
                isReorderMode
                  ? t.sidebarDoneReorderingButton
                  : t.sidebarReorderModeButton
              }
              className={`h-6 px-2 rounded-md inline-flex items-center gap-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                isReorderMode
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700'
              }`}
            >
              <ArrowUpDown className="w-3 h-3 shrink-0" />
              <span>
                {isReorderMode
                  ? t.sidebarDoneReorderingButton
                  : t.sidebarReorderModeButton}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsAddingFolder((v) => !v)}
            aria-label={t.addFolder}
            className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>{t.addFolder}</span>
          </button>
        </div>
      </div>

      {/* Compact Task Status Color Key */}
      <div
        data-testid="sidebar-status-legend"
        className="px-3.5 pb-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] font-medium text-slate-500 dark:text-slate-400"
      >
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-xs bg-sky-500 shrink-0" aria-hidden="true" />
          <span>{t.sidebarLegendNew}</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-xs bg-amber-500 shrink-0" aria-hidden="true" />
          <span>{t.sidebarLegendInProgress}</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-xs bg-emerald-500 shrink-0" aria-hidden="true" />
          <span>{t.sidebarLegendDone}</span>
        </span>
      </div>

      {/* Inline Add Folder Input */}
      {isAddingFolder && (
        <form onSubmit={handleAddFolderSubmit} className="px-3 pb-2 flex items-center gap-1.5">
          <input
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder={t.folderNamePlaceholder}
            aria-label={t.folderNamePlaceholder}
            autoFocus
            className="flex-1 h-8 px-2.5 text-xs rounded-lg border border-blue-500 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none"
          />
          <button
            type="submit"
            aria-label={t.create}
            className="h-8 px-2.5 bg-blue-600 text-white text-xs font-medium rounded-lg hover:bg-blue-700 cursor-pointer"
          >
            {t.create}
          </button>
          <button
            type="button"
            onClick={() => {
              setIsAddingFolder(false);
              setNewFolderName('');
            }}
            aria-label={t.cancel}
            className="p-1.5 text-slate-400 hover:text-slate-600"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
      )}

      {/* Scrollable Hierarchy Tree: Folders -> Projects -> Tasks */}
      <div
        onScroll={() => {
          if (openRowMenu) setOpenRowMenu(null);
        }}
        className="flex-1 overflow-y-auto px-2 pb-6 space-y-1.5"
      >
        {folders.map((folder, folderIdx) => {
          const isFolderExpanded = expandedFolders[folder.id] ?? true;
          const isFolderSelected =
            selectedNode.type === 'folder' && selectedNode.id === folder.id;
          const folderProjects = projects.filter((p) => p.folderId === folder.id);
          const folderDisplayName = resolveLocalizedText(
            folder.name,
            folder.localizedName,
            lang
          );
          const canReorderFolders = Boolean(onReorderFolders) && folders.length > 1;
          const isDraggingFolder = draggedFolderId === folder.id;
          const isDragOverFolder =
            dragOverFolderId === folder.id &&
            draggedFolderId !== null &&
            draggedFolderId !== folder.id;
          const isFolderMenuOpen = openRowMenu?.key === `folder:${folder.id}`;

          return (
            <div key={folder.id} className="space-y-1">
              {/* Folder Row */}
              {editingFolderId === folder.id ? (
                <div className="flex items-center gap-1 px-2 py-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  <input
                    type="text"
                    value={editingFolderName}
                    onChange={(e) => setEditingFolderName(e.target.value)}
                    aria-label={t.editFolder}
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveFolderEdit(folder.id);
                      if (e.key === 'Escape') setEditingFolderId(null);
                    }}
                    className="flex-1 min-w-0 h-7 px-2 text-xs rounded border border-blue-500 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => handleSaveFolderEdit(folder.id)}
                    aria-label={t.saveChanges}
                    className="p-1 text-emerald-600 hover:text-emerald-700"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingFolderId(null)}
                    aria-label={t.cancel}
                    className="p-1 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <div
                  data-testid={`sidebar-folder-row-${folder.id}`}
                  draggable={canReorderFolders}
                  onDragStart={(e) => {
                    if (!canReorderFolders) return;
                    setDraggedFolderId(folder.id);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', `folder:${folder.id}`);
                  }}
                  onDragOver={(e) => {
                    if (
                      !canReorderFolders ||
                      !draggedFolderId ||
                      draggedProjectId !== null ||
                      draggedFolderId === folder.id
                    ) {
                      return;
                    }
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dragOverFolderId !== folder.id) {
                      setDragOverFolderId(folder.id);
                    }
                  }}
                  onDragLeave={() => {
                    if (dragOverFolderId === folder.id) {
                      setDragOverFolderId(null);
                    }
                  }}
                  onDrop={(e) => {
                    if (!canReorderFolders || !onReorderFolders || draggedProjectId !== null) {
                      return;
                    }
                    e.preventDefault();
                    const raw = e.dataTransfer.getData('text/plain');
                    const sourceId =
                      draggedFolderId ||
                      (raw.startsWith('folder:') ? raw.slice('folder:'.length) : '');
                    if (sourceId && sourceId !== folder.id) {
                      onReorderFolders(sourceId, folder.id);
                    }
                    setDraggedFolderId(null);
                    setDragOverFolderId(null);
                  }}
                  onDragEnd={() => {
                    setDraggedFolderId(null);
                    setDragOverFolderId(null);
                  }}
                  className={`group flex items-center justify-between gap-1 rounded-xl px-1.5 py-1.5 transition-colors ${
                    isDragOverFolder
                      ? 'ring-2 ring-blue-500 bg-blue-50/70 dark:bg-blue-950/50'
                      : isFolderSelected
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold'
                      : 'text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  } ${isDraggingFolder ? 'opacity-50' : ''}`}
                >
                  <div className="flex items-center gap-1 min-w-0 flex-1">
                    {isReorderMode && canReorderFolders && (
                      <GripVertical className="w-3.5 h-3.5 text-slate-400 shrink-0 cursor-grab" />
                    )}
                    <button
                      type="button"
                      onClick={() => toggleFolderExpand(folder.id)}
                      aria-label={`Toggle folder ${folderDisplayName}`}
                      className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded shrink-0 cursor-pointer"
                    >
                      {isFolderExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 rtl:rotate-180" />
                      )}
                    </button>
                    <button
                      type="button"
                      data-testid={`sidebar-folder-btn-${folder.id}`}
                      onClick={() => onSelectNode({ type: 'folder', id: folder.id })}
                      title={folderDisplayName}
                      className="flex items-center gap-1.5 min-w-0 flex-1 text-start py-0.5 text-xs font-semibold cursor-pointer"
                    >
                      <Folder className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                      <span className="line-clamp-2 break-words leading-snug">
                        {folderDisplayName}
                      </span>
                    </button>
                  </div>

                  {/* Inline Reorder Arrows in Reorder Mode OR Single Compact Menu Button */}
                  {isReorderMode ? (
                    canReorderFolders ? (
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          data-testid={`sidebar-inline-folder-up-${folder.id}`}
                          disabled={folderIdx <= 0}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (folderIdx > 0 && onReorderFolders) {
                              onReorderFolders(folder.id, folders[folderIdx - 1].id);
                            }
                          }}
                          aria-label={t.moveItemUp}
                          title={t.moveItemUp}
                          className="w-6 h-6 inline-flex items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          data-testid={`sidebar-inline-folder-down-${folder.id}`}
                          disabled={folderIdx >= folders.length - 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (folderIdx < folders.length - 1 && onReorderFolders) {
                              onReorderFolders(folder.id, folders[folderIdx + 1].id);
                            }
                          }}
                          aria-label={t.moveItemDown}
                          title={t.moveItemDown}
                          className="w-6 h-6 inline-flex items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : null
                  ) : (
                    <button
                      type="button"
                      data-sidebar-menu-trigger="true"
                      data-testid={`sidebar-folder-menu-btn-${folder.id}`}
                      onClick={(e) => toggleRowActionMenu(e, 'folder', folder.id)}
                      aria-label={`${t.editFolder} ${folderDisplayName}`}
                      aria-expanded={isFolderMenuOpen}
                      className={`w-6 h-6 inline-flex items-center justify-center rounded-md shrink-0 transition-colors cursor-pointer ${
                        isFolderMenuOpen
                          ? 'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-white'
                          : 'text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-700/60'
                      }`}
                    >
                      <MoreVertical className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              {/* Inline Add Project inside this Folder */}
              {addingProjectForFolderId === folder.id && (
                <form
                  onSubmit={(e) => handleAddProjectSubmit(e, folder.id)}
                  className="ms-3 pe-1 py-1 flex items-center gap-1"
                >
                  <input
                    type="text"
                    value={newProjectName}
                    onChange={(e) => setNewProjectName(e.target.value)}
                    placeholder={t.projectNamePlaceholder}
                    aria-label={t.projectNamePlaceholder}
                    autoFocus
                    className="flex-1 min-w-0 h-7 px-2 text-xs rounded border border-blue-500 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    className="h-7 px-2 bg-blue-600 text-white text-[11px] font-medium rounded shrink-0"
                  >
                    {t.create}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddingProjectForFolderId(null);
                      setNewProjectName('');
                    }}
                    aria-label={t.cancel}
                    className="p-1 text-slate-400 hover:text-slate-600 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </form>
              )}

              {/* Nested Projects inside Folder */}
              {isFolderExpanded && (
                <div className="ms-2.5 ps-1.5 border-s border-slate-200 dark:border-slate-800 space-y-1">
                  {folderProjects.map((project, projectIdx) => {
                    const isProjectExpanded = expandedProjects[project.id] ?? true;
                    const isProjectSelected =
                      selectedNode.type === 'project' && selectedNode.id === project.id;
                    const projectTasks = tasks.filter(
                      (tsk) =>
                        tsk.projectId === project.id &&
                        getSidebarTaskVisualState(tsk, calculateTaskProgress(tsk)) !==
                          'completed'
                    );
                    const projectDisplayName = resolveLocalizedText(
                      project.name,
                      project.localizedName,
                      lang
                    );
                    const canReorderProjects =
                      Boolean(onReorderProjects) && folderProjects.length > 1;
                    const isDraggingProject = draggedProjectId === project.id;
                    const isDragOverProject =
                      dragOverProjectId === project.id &&
                      draggedProjectId !== null &&
                      draggedProjectId !== project.id;
                    const isProjectMenuOpen = openRowMenu?.key === `project:${project.id}`;

                    return (
                      <div key={project.id} className="space-y-0.5">
                        {editingProjectId === project.id ? (
                          <div className="flex items-center gap-1 px-2 py-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                            <input
                              type="text"
                              value={editingProjectName}
                              onChange={(e) => setEditingProjectName(e.target.value)}
                              aria-label={t.editProject}
                              autoFocus
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSaveProjectEdit(project.id);
                                if (e.key === 'Escape') setEditingProjectId(null);
                              }}
                              className="flex-1 min-w-0 h-7 px-2 text-xs rounded border border-blue-500 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveProjectEdit(project.id)}
                              aria-label={t.saveChanges}
                              className="p-1 text-emerald-600"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingProjectId(null)}
                              aria-label={t.cancel}
                              className="p-1 text-slate-400"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div
                            data-testid={`sidebar-project-row-${project.id}`}
                            draggable={canReorderProjects}
                            onDragStart={(e) => {
                              if (!canReorderProjects) return;
                              e.stopPropagation();
                              setDraggedProjectId(project.id);
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('text/plain', `project:${project.id}`);
                            }}
                            onDragOver={(e) => {
                              if (
                                !canReorderProjects ||
                                !draggedProjectId ||
                                draggedProjectId === project.id ||
                                !folderProjects.some((p) => p.id === draggedProjectId)
                              ) {
                                return;
                              }
                              e.stopPropagation();
                              e.preventDefault();
                              e.dataTransfer.dropEffect = 'move';
                              if (dragOverProjectId !== project.id) {
                                setDragOverProjectId(project.id);
                              }
                            }}
                            onDragLeave={(e) => {
                              e.stopPropagation();
                              if (dragOverProjectId === project.id) {
                                setDragOverProjectId(null);
                              }
                            }}
                            onDrop={(e) => {
                              if (!canReorderProjects || !onReorderProjects) return;
                              const raw = e.dataTransfer.getData('text/plain');
                              const sourceId =
                                draggedProjectId ||
                                (raw.startsWith('project:')
                                  ? raw.slice('project:'.length)
                                  : '');
                              if (
                                !sourceId ||
                                sourceId === project.id ||
                                !folderProjects.some((p) => p.id === sourceId)
                              ) {
                                return;
                              }
                              e.stopPropagation();
                              e.preventDefault();
                              onReorderProjects(sourceId, project.id);
                              setDraggedProjectId(null);
                              setDragOverProjectId(null);
                            }}
                            onDragEnd={(e) => {
                              e.stopPropagation();
                              setDraggedProjectId(null);
                              setDragOverProjectId(null);
                            }}
                            className={`group flex items-center justify-between gap-1 rounded-lg px-1.5 py-1.5 transition-colors ${
                              isDragOverProject
                                ? 'ring-2 ring-blue-500 bg-blue-50/70 dark:bg-blue-950/50'
                                : isProjectSelected
                                ? 'bg-blue-600 text-white font-semibold'
                                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                            } ${isDraggingProject ? 'opacity-50' : ''}`}
                          >
                            <div className="flex items-center gap-1 min-w-0 flex-1">
                              {isReorderMode && canReorderProjects && (
                                <GripVertical
                                  className={`w-3.5 h-3.5 shrink-0 cursor-grab ${
                                    isProjectSelected ? 'text-blue-200' : 'text-slate-400'
                                  }`}
                                />
                              )}
                              <button
                                type="button"
                                onClick={() => toggleProjectExpand(project.id)}
                                aria-label={`Toggle project ${projectDisplayName}`}
                                className={`p-0.5 rounded shrink-0 cursor-pointer ${
                                  isProjectSelected
                                    ? 'text-blue-100'
                                    : 'text-slate-400 hover:text-slate-700 dark:hover:text-white'
                                }`}
                              >
                                {isProjectExpanded ? (
                                  <ChevronDown className="w-3 h-3" />
                                ) : (
                                  <ChevronRight className="w-3 h-3 rtl:rotate-180" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onSelectNode({ type: 'project', id: project.id })
                                }
                                title={projectDisplayName}
                                className="flex items-center gap-1.5 min-w-0 flex-1 text-start text-xs cursor-pointer"
                              >
                                <Layers className="w-3.5 h-3.5 shrink-0 opacity-80" />
                                <span className="line-clamp-2 break-words leading-snug">
                                  {projectDisplayName}
                                </span>
                              </button>
                            </div>

                            {/* Inline Reorder Arrows in Reorder Mode OR Single Compact Menu Button */}
                            {isReorderMode ? (
                              canReorderProjects ? (
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    data-testid={`sidebar-inline-project-up-${project.id}`}
                                    disabled={projectIdx <= 0}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (projectIdx > 0 && onReorderProjects) {
                                        onReorderProjects(
                                          project.id,
                                          folderProjects[projectIdx - 1].id
                                        );
                                      }
                                    }}
                                    aria-label={t.moveItemUp}
                                    title={t.moveItemUp}
                                    className={`w-6 h-6 inline-flex items-center justify-center rounded-md disabled:opacity-30 disabled:pointer-events-none cursor-pointer ${
                                      isProjectSelected
                                        ? 'text-white hover:bg-white/20'
                                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                                    }`}
                                  >
                                    <ArrowUp className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`sidebar-inline-project-down-${project.id}`}
                                    disabled={projectIdx >= folderProjects.length - 1}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (
                                        projectIdx < folderProjects.length - 1 &&
                                        onReorderProjects
                                      ) {
                                        onReorderProjects(
                                          project.id,
                                          folderProjects[projectIdx + 1].id
                                        );
                                      }
                                    }}
                                    aria-label={t.moveItemDown}
                                    title={t.moveItemDown}
                                    className={`w-6 h-6 inline-flex items-center justify-center rounded-md disabled:opacity-30 disabled:pointer-events-none cursor-pointer ${
                                      isProjectSelected
                                        ? 'text-white hover:bg-white/20'
                                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                                    }`}
                                  >
                                    <ArrowDown className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ) : null
                            ) : (
                              <button
                                type="button"
                                data-sidebar-menu-trigger="true"
                                data-testid={`sidebar-project-menu-btn-${project.id}`}
                                onClick={(e) => toggleRowActionMenu(e, 'project', project.id)}
                                aria-label={`${t.editProject} ${projectDisplayName}`}
                                aria-expanded={isProjectMenuOpen}
                                className={`w-6 h-6 inline-flex items-center justify-center rounded-md shrink-0 transition-colors cursor-pointer ${
                                  isProjectSelected
                                    ? isProjectMenuOpen
                                      ? 'bg-white/25 text-white'
                                      : 'text-blue-100 hover:text-white hover:bg-white/15'
                                    : isProjectMenuOpen
                                    ? 'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-white'
                                    : 'text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-700/60'
                                }`}
                              >
                                <MoreVertical className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}

                        {/* Nested Tasks inside Project */}
                        {isProjectExpanded && projectTasks.length > 0 && (
                          <div className="ms-2.5 ps-1.5 border-s border-slate-200/80 dark:border-slate-800 space-y-0.5 py-0.5">
                            {projectTasks.map((tsk, taskIdx) => {
                              const isTaskSelected =
                                selectedNode.type === 'task' && selectedNode.id === tsk.id;
                              const prog = calculateTaskProgress(tsk);
                              const taskDisplayTitle = resolveLocalizedText(
                                tsk.title,
                                tsk.localizedTitle,
                                lang
                              );
                              const canReorderTasks =
                                Boolean(onReorderTasks) && projectTasks.length > 1;
                              const isDraggingTask = draggedTaskId === tsk.id;
                              const isDragOverTask =
                                dragOverTaskId === tsk.id &&
                                draggedTaskId !== null &&
                                draggedTaskId !== tsk.id;
                              const isTaskMenuOpen = openRowMenu?.key === `task:${tsk.id}`;
                              const visualState = getSidebarTaskVisualState(tsk, prog);
                              const isTaskDone = visualState === 'completed';

                              const taskRowTone = isDragOverTask
                                ? 'ring-2 ring-blue-500 bg-blue-50/70 dark:bg-blue-950/50'
                                : isTaskSelected
                                  ? 'bg-blue-600 text-white font-medium'
                                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white';

                              const taskIconTone = isTaskSelected
                                ? visualState === 'completed'
                                  ? 'text-emerald-200'
                                  : visualState === 'in_progress'
                                    ? 'text-amber-200'
                                    : 'text-sky-100'
                                : visualState === 'completed'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : visualState === 'in_progress'
                                    ? 'text-amber-500 dark:text-amber-400'
                                    : 'text-sky-600 dark:text-sky-400';

                              const taskProgressTone = isTaskSelected
                                ? visualState === 'completed'
                                  ? 'text-emerald-200'
                                  : visualState === 'in_progress'
                                    ? 'text-amber-200'
                                    : 'text-sky-100'
                                : visualState === 'completed'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : visualState === 'in_progress'
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-sky-600 dark:text-sky-400';

                              return (
                                <div
                                  key={tsk.id}
                                  data-testid={`sidebar-task-row-${tsk.id}`}
                                  data-task-visual-state={visualState}
                                  draggable={canReorderTasks}
                                  onDragStart={(e) => {
                                    if (!canReorderTasks) return;
                                    e.stopPropagation();
                                    setDraggedTaskId(tsk.id);
                                    e.dataTransfer.effectAllowed = 'move';
                                    e.dataTransfer.setData('text/plain', `task:${tsk.id}`);
                                  }}
                                  onDragOver={(e) => {
                                    if (
                                      !canReorderTasks ||
                                      !draggedTaskId ||
                                      draggedTaskId === tsk.id ||
                                      !projectTasks.some((item) => item.id === draggedTaskId)
                                    ) {
                                      return;
                                    }
                                    e.stopPropagation();
                                    e.preventDefault();
                                    e.dataTransfer.dropEffect = 'move';
                                    if (dragOverTaskId !== tsk.id) {
                                      setDragOverTaskId(tsk.id);
                                    }
                                  }}
                                  onDragLeave={(e) => {
                                    e.stopPropagation();
                                    if (dragOverTaskId === tsk.id) {
                                      setDragOverTaskId(null);
                                    }
                                  }}
                                  onDrop={(e) => {
                                    if (!canReorderTasks || !onReorderTasks) return;
                                    const raw = e.dataTransfer.getData('text/plain');
                                    const sourceId =
                                      draggedTaskId ||
                                      (raw.startsWith('task:')
                                        ? raw.slice('task:'.length)
                                        : '');
                                    if (
                                      !sourceId ||
                                      sourceId === tsk.id ||
                                      !projectTasks.some((item) => item.id === sourceId)
                                    ) {
                                      return;
                                    }
                                    e.stopPropagation();
                                    e.preventDefault();
                                    onReorderTasks(sourceId, tsk.id);
                                    setDraggedTaskId(null);
                                    setDragOverTaskId(null);
                                  }}
                                  onDragEnd={(e) => {
                                    e.stopPropagation();
                                    setDraggedTaskId(null);
                                    setDragOverTaskId(null);
                                  }}
                                  className={`group flex items-center justify-between gap-1 rounded-lg px-1.5 py-1.5 text-xs transition-colors ${taskRowTone} ${
                                    isDraggingTask ? 'opacity-50' : ''
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                    {isReorderMode && canReorderTasks && (
                                      <GripVertical
                                        className={`w-3 h-3 shrink-0 cursor-grab ${
                                          isTaskSelected ? 'text-blue-200' : 'text-slate-400'
                                        }`}
                                      />
                                    )}
                                    {tsk.simpleCompletion && onToggleTaskDone ? (
                                      <button
                                        type="button"
                                        data-testid={`sidebar-simple-toggle-${tsk.id}`}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onToggleTaskDone(tsk.id);
                                        }}
                                        title={
                                          isTaskDone
                                            ? t.markTaskNotDoneButton
                                            : t.markTaskDoneButton
                                        }
                                        aria-label={
                                          isTaskDone
                                            ? t.markTaskNotDoneButton
                                            : t.markTaskDoneButton
                                        }
                                        className={`shrink-0 p-0.5 -m-0.5 rounded hover:opacity-80 cursor-pointer ${taskIconTone}`}
                                      >
                                        {isTaskDone ? (
                                          <CheckSquare className="w-3.5 h-3.5" />
                                        ) : (
                                          <Square className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                    ) : isTaskDone ? (
                                      <CheckSquare
                                        className={`w-3.5 h-3.5 shrink-0 ${taskIconTone}`}
                                      />
                                    ) : (
                                      <Square
                                        className={`w-3.5 h-3.5 shrink-0 ${taskIconTone}`}
                                      />
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onSelectNode({ type: 'task', id: tsk.id })
                                      }
                                      title={taskDisplayTitle}
                                      className="min-w-0 flex-1 text-start cursor-pointer"
                                    >
                                      <span className="line-clamp-2 break-words leading-snug">
                                        {taskDisplayTitle}
                                      </span>
                                    </button>
                                  </div>
                                  <div className="flex items-center gap-0.5 shrink-0">
                                    {isReorderMode ? (
                                      canReorderTasks ? (
                                        <>
                                          <button
                                            type="button"
                                            data-testid={`sidebar-inline-task-up-${tsk.id}`}
                                            disabled={taskIdx <= 0}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              if (taskIdx > 0 && onReorderTasks) {
                                                onReorderTasks(
                                                  tsk.id,
                                                  projectTasks[taskIdx - 1].id
                                                );
                                              }
                                            }}
                                            aria-label={t.moveItemUp}
                                            title={t.moveItemUp}
                                            className={`w-5 h-5 inline-flex items-center justify-center rounded disabled:opacity-30 disabled:pointer-events-none cursor-pointer ${
                                              isTaskSelected
                                                ? 'text-white hover:bg-white/20'
                                                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                                            }`}
                                          >
                                            <ArrowUp className="w-3 h-3" />
                                          </button>
                                          <button
                                            type="button"
                                            data-testid={`sidebar-inline-task-down-${tsk.id}`}
                                            disabled={taskIdx >= projectTasks.length - 1}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              if (
                                                taskIdx < projectTasks.length - 1 &&
                                                onReorderTasks
                                              ) {
                                                onReorderTasks(
                                                  tsk.id,
                                                  projectTasks[taskIdx + 1].id
                                                );
                                              }
                                            }}
                                            aria-label={t.moveItemDown}
                                            title={t.moveItemDown}
                                            className={`w-5 h-5 inline-flex items-center justify-center rounded disabled:opacity-30 disabled:pointer-events-none cursor-pointer ${
                                              isTaskSelected
                                                ? 'text-white hover:bg-white/20'
                                                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                                            }`}
                                          >
                                            <ArrowDown className="w-3 h-3" />
                                          </button>
                                        </>
                                      ) : null
                                    ) : (
                                      <>
                                        {!tsk.simpleCompletion && (
                                          <span
                                            className={`font-mono tabular-nums text-[10px] font-semibold ${taskProgressTone}`}
                                          >
                                            {prog}%
                                          </span>
                                        )}
                                        <button
                                          type="button"
                                          data-sidebar-menu-trigger="true"
                                          data-testid={`sidebar-task-menu-btn-${tsk.id}`}
                                          onClick={(e) => toggleRowActionMenu(e, 'task', tsk.id)}
                                          aria-label={`${t.edit} ${taskDisplayTitle}`}
                                          aria-expanded={isTaskMenuOpen}
                                          className={`w-5 h-5 inline-flex items-center justify-center rounded shrink-0 transition-colors cursor-pointer ${
                                            isTaskSelected
                                              ? isTaskMenuOpen
                                                ? 'bg-white/25 text-white'
                                                : 'text-blue-100 hover:text-white hover:bg-white/15'
                                              : isTaskMenuOpen
                                              ? 'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-white'
                                              : 'text-slate-500/80 hover:text-slate-800 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                                          }`}
                                        >
                                          <MoreVertical className="w-3 h-3" />
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {/* Single Collapsed Completed Tasks Group */}
        {completedTasks.length > 0 && (
          <div
            data-testid="sidebar-completed-group"
            className="pt-2 mt-2 border-t border-slate-100 dark:border-slate-800 space-y-1"
          >
            <button
              type="button"
              data-testid="sidebar-completed-group-toggle"
              onClick={() => setIsCompletedGroupExpanded((prev) => !prev)}
              aria-expanded={isCompletedGroupExpanded}
              className="w-full flex items-center justify-between gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-1.5 min-w-0">
                {isCompletedGroupExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0 rtl:rotate-180" />
                )}
                <CheckSquare className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="truncate">{t.completedTasksGroupTitle}</span>
              </span>
              <span className="font-mono tabular-nums text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                {completedTasks.length}
              </span>
            </button>

            {isCompletedGroupExpanded && (
              <div
                data-testid="sidebar-completed-group-list"
                className="ms-2.5 ps-1.5 border-s border-slate-200/80 dark:border-slate-800 space-y-0.5 py-0.5"
              >
                {completedTasks.map((tsk) => {
                  const isTaskSelected =
                    selectedNode.type === 'task' && selectedNode.id === tsk.id;
                  const prog = calculateTaskProgress(tsk);
                  const taskDisplayTitle = resolveLocalizedText(
                    tsk.title,
                    tsk.localizedTitle,
                    lang
                  );
                  const parentProjectName = tsk.projectId
                    ? projectNameById.get(tsk.projectId) || ''
                    : '';
                  const isTaskMenuOpen = openRowMenu?.key === `task:${tsk.id}`;

                  return (
                    <div
                      key={tsk.id}
                      data-testid={`sidebar-task-row-${tsk.id}`}
                      data-task-visual-state="completed"
                      className={`group flex items-center justify-between gap-1 rounded-lg px-1.5 py-1.5 text-xs transition-colors ${
                        isTaskSelected
                          ? 'bg-blue-600 text-white font-medium'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        {tsk.simpleCompletion && onToggleTaskDone ? (
                          <button
                            type="button"
                            data-testid={`sidebar-simple-toggle-${tsk.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleTaskDone(tsk.id);
                            }}
                            title={t.markTaskNotDoneButton}
                            aria-label={t.markTaskNotDoneButton}
                            className={`shrink-0 p-0.5 -m-0.5 rounded hover:opacity-80 cursor-pointer ${
                              isTaskSelected
                                ? 'text-emerald-200'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            <CheckSquare className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <CheckSquare
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isTaskSelected
                                ? 'text-emerald-200'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          />
                        )}
                        <button
                          type="button"
                          onClick={() => onSelectNode({ type: 'task', id: tsk.id })}
                          title={
                            parentProjectName
                              ? `${taskDisplayTitle} · ${parentProjectName}`
                              : taskDisplayTitle
                          }
                          className="min-w-0 flex-1 text-start cursor-pointer"
                        >
                          <span className="line-clamp-2 break-words leading-snug block">
                            {taskDisplayTitle}
                          </span>
                          {parentProjectName && (
                            <span
                              className={`block truncate text-[10px] ${
                                isTaskSelected
                                  ? 'text-blue-100/80'
                                  : 'text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              {parentProjectName}
                            </span>
                          )}
                        </button>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        {!tsk.simpleCompletion && (
                          <span
                            className={`font-mono tabular-nums text-[10px] font-semibold ${
                              isTaskSelected
                                ? 'text-emerald-200'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {prog}%
                          </span>
                        )}
                        <button
                          type="button"
                          data-sidebar-menu-trigger="true"
                          data-testid={`sidebar-task-menu-btn-${tsk.id}`}
                          onClick={(e) => toggleRowActionMenu(e, 'task', tsk.id)}
                          aria-label={`${t.edit} ${taskDisplayTitle}`}
                          aria-expanded={isTaskMenuOpen}
                          className={`w-5 h-5 inline-flex items-center justify-center rounded shrink-0 transition-colors cursor-pointer ${
                            isTaskSelected
                              ? isTaskMenuOpen
                                ? 'bg-white/25 text-white'
                                : 'text-blue-100 hover:text-white hover:bg-white/15'
                              : isTaskMenuOpen
                              ? 'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-white'
                              : 'text-slate-500/80 hover:text-slate-800 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                        >
                          <MoreVertical className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Floating Context Action Menu for Folder / Project / Task */}
      {openRowMenu && (
        <div
          ref={rowMenuRef}
          role="menu"
          data-testid="sidebar-row-action-menu"
          style={{ top: `${openRowMenu.top}px`, left: `${openRowMenu.left}px` }}
          className="fixed z-50 w-48 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl text-xs"
        >
          {activeMenuFolder && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setAddingProjectForFolderId(activeMenuFolder.id);
                  setExpandedFolders((prev) => ({ ...prev, [activeMenuFolder.id]: true }));
                  setOpenRowMenu(null);
                }}
                className="w-full px-3 py-2 flex items-center gap-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span className="truncate">{t.addProject}</span>
              </button>
              {onReorderFolders && folders.length > 1 && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`sidebar-move-folder-up-btn-${activeMenuFolder.id}`}
                    disabled={activeMenuFolderIndex <= 0}
                    onClick={() => {
                      if (activeMenuFolderIndex > 0) {
                        onReorderFolders(
                          activeMenuFolder.id,
                          folders[activeMenuFolderIndex - 1].id
                        );
                      }
                      setOpenRowMenu(null);
                    }}
                    className="w-full px-3 py-2 flex items-center gap-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                  >
                    <ArrowUp className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span className="truncate">{t.moveItemUp}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`sidebar-move-folder-down-btn-${activeMenuFolder.id}`}
                    disabled={
                      activeMenuFolderIndex < 0 || activeMenuFolderIndex >= folders.length - 1
                    }
                    onClick={() => {
                      if (
                        activeMenuFolderIndex >= 0 &&
                        activeMenuFolderIndex < folders.length - 1
                      ) {
                        onReorderFolders(
                          activeMenuFolder.id,
                          folders[activeMenuFolderIndex + 1].id
                        );
                      }
                      setOpenRowMenu(null);
                    }}
                    className="w-full px-3 py-2 flex items-center gap-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                  >
                    <ArrowDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span className="truncate">{t.moveItemDown}</span>
                  </button>
                </>
              )}
              {onDuplicateFolder && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid={`sidebar-duplicate-folder-btn-${activeMenuFolder.id}`}
                  onClick={() => {
                    onDuplicateFolder(activeMenuFolder.id);
                    setOpenRowMenu(null);
                  }}
                  className="w-full px-3 py-2 flex items-center gap-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span className="truncate">{t.duplicateFolderButton}</span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const displayName = resolveLocalizedText(
                    activeMenuFolder.name,
                    activeMenuFolder.localizedName,
                    lang
                  );
                  setEditingFolderId(activeMenuFolder.id);
                  setEditingFolderName(displayName);
                  setOpenRowMenu(null);
                }}
                className="w-full px-3 py-2 flex items-center gap-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span className="truncate">{t.editFolder}</span>
              </button>
              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onDeleteFolder(activeMenuFolder.id);
                  setOpenRowMenu(null);
                }}
                className="w-full px-3 py-2 flex items-center gap-2 text-start text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t.deleteFolder}</span>
              </button>
            </>
          )}

          {activeMenuProject && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onOpenNewTaskForProject(activeMenuProject.folderId, activeMenuProject.id);
                  setOpenRowMenu(null);
                }}
                className="w-full px-3 py-2 flex items-center gap-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span className="truncate">{t.addTask}</span>
              </button>
              {onReorderProjects && activeMenuSiblingProjects.length > 1 && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`sidebar-move-project-up-btn-${activeMenuProject.id}`}
                    disabled={activeMenuProjectIndex <= 0}
                    onClick={() => {
                      if (activeMenuProjectIndex > 0) {
                        onReorderProjects(
                          activeMenuProject.id,
                          activeMenuSiblingProjects[activeMenuProjectIndex - 1].id
                        );
                      }
                      setOpenRowMenu(null);
                    }}
                    className="w-full px-3 py-2 flex items-center gap-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                  >
                    <ArrowUp className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span className="truncate">{t.moveItemUp}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`sidebar-move-project-down-btn-${activeMenuProject.id}`}
                    disabled={
                      activeMenuProjectIndex < 0 ||
                      activeMenuProjectIndex >= activeMenuSiblingProjects.length - 1
                    }
                    onClick={() => {
                      if (
                        activeMenuProjectIndex >= 0 &&
                        activeMenuProjectIndex < activeMenuSiblingProjects.length - 1
                      ) {
                        onReorderProjects(
                          activeMenuProject.id,
                          activeMenuSiblingProjects[activeMenuProjectIndex + 1].id
                        );
                      }
                      setOpenRowMenu(null);
                    }}
                    className="w-full px-3 py-2 flex items-center gap-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                  >
                    <ArrowDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span className="truncate">{t.moveItemDown}</span>
                  </button>
                </>
              )}
              {onDuplicateProject && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid={`sidebar-duplicate-project-btn-${activeMenuProject.id}`}
                  onClick={() => {
                    onDuplicateProject(activeMenuProject.id);
                    setOpenRowMenu(null);
                  }}
                  className="w-full px-3 py-2 flex items-center gap-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span className="truncate">{t.duplicateProjectButton}</span>
                </button>
              )}
              {onMoveProject && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid={`sidebar-move-project-btn-${activeMenuProject.id}`}
                  onClick={() => {
                    onMoveProject(activeMenuProject.id);
                    setOpenRowMenu(null);
                  }}
                  className="w-full px-3 py-2 flex items-center gap-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span className="truncate">{t.moveGroupButton}</span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const displayName = resolveLocalizedText(
                    activeMenuProject.name,
                    activeMenuProject.localizedName,
                    lang
                  );
                  setEditingProjectId(activeMenuProject.id);
                  setEditingProjectName(displayName);
                  setOpenRowMenu(null);
                }}
                className="w-full px-3 py-2 flex items-center gap-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span className="truncate">{t.editProject}</span>
              </button>
              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onDeleteProject(activeMenuProject.id);
                  setOpenRowMenu(null);
                }}
                className="w-full px-3 py-2 flex items-center gap-2 text-start text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t.deleteProject}</span>
              </button>
            </>
          )}

          {activeMenuTask && (
            <>
              {onReorderTasks && activeMenuSiblingTasks.length > 1 && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`sidebar-move-task-up-btn-${activeMenuTask.id}`}
                    disabled={activeMenuTaskIndex <= 0}
                    onClick={() => {
                      if (activeMenuTaskIndex > 0) {
                        onReorderTasks(
                          activeMenuTask.id,
                          activeMenuSiblingTasks[activeMenuTaskIndex - 1].id
                        );
                      }
                      setOpenRowMenu(null);
                    }}
                    className="w-full px-3 py-2 flex items-center gap-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                  >
                    <ArrowUp className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span className="truncate">{t.moveItemUp}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`sidebar-move-task-down-btn-${activeMenuTask.id}`}
                    disabled={
                      activeMenuTaskIndex < 0 ||
                      activeMenuTaskIndex >= activeMenuSiblingTasks.length - 1
                    }
                    onClick={() => {
                      if (
                        activeMenuTaskIndex >= 0 &&
                        activeMenuTaskIndex < activeMenuSiblingTasks.length - 1
                      ) {
                        onReorderTasks(
                          activeMenuTask.id,
                          activeMenuSiblingTasks[activeMenuTaskIndex + 1].id
                        );
                      }
                      setOpenRowMenu(null);
                    }}
                    className="w-full px-3 py-2 flex items-center gap-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                  >
                    <ArrowDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span className="truncate">{t.moveItemDown}</span>
                  </button>
                </>
              )}
              {onDuplicateTask && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid={`sidebar-duplicate-task-btn-${activeMenuTask.id}`}
                  onClick={() => {
                    onDuplicateTask(activeMenuTask.id);
                    setOpenRowMenu(null);
                  }}
                  className="w-full px-3 py-2 flex items-center gap-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span className="truncate">{t.duplicateTaskButton}</span>
                </button>
              )}
              {onMoveTask && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid={`sidebar-move-task-btn-${activeMenuTask.id}`}
                  onClick={() => {
                    onMoveTask(activeMenuTask.id);
                    setOpenRowMenu(null);
                  }}
                  className="w-full px-3 py-2 flex items-center gap-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span className="truncate">{t.moveTaskButton}</span>
                </button>
              )}
              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onDeleteTask(activeMenuTask.id);
                  setOpenRowMenu(null);
                }}
                className="w-full px-3 py-2 flex items-center gap-2 text-start text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t.deleteTask}</span>
              </button>
            </>
          )}
        </div>
      )}
    </aside>
  );
};
