import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Film,
  Folder,
  FolderCheck,
  FolderOpen,
  History,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  List,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  FolderItem,
  LanguageCode,
  ProjectGroupItem,
  SelectedSidebarNode,
  TaskAttachment,
  TaskItem,
  WorkspaceFileCategory,
  WorkspaceFileEntry,
  WorkspaceTaskFolderEntry,
} from '../types/task';
import { TranslationDictionary } from '../i18n/translations';
import {
  collectWorkspaceFilesAndFolders,
  decodeDataUrlTextPreview,
  filterWorkspaceFiles,
  formatDateTimeStamp,
  formatFileSize,
  resolveFilePreviewKind,
  sortWorkspaceFiles,
} from '../utils/taskLogic';

interface FilesLibraryViewProps {
  folders?: FolderItem[];
  tasks: TaskItem[];
  projects: ProjectGroupItem[];
  lang: LanguageCode;
  t: TranslationDictionary;
  onSelectNode: (node: SelectedSidebarNode) => void;
}

type ExplorerMode = 'browse' | 'all';
type SourceFilter = 'all' | 'active' | 'archived';
type SortByKey = 'date' | 'name' | 'task' | 'type' | 'size';

function getDescendantFolderIds(
  folders: WorkspaceTaskFolderEntry[],
  rootId: string
): Set<string> {
  const ids = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const f of folders) {
      if (f.parentFolderId && ids.has(f.parentFolderId) && !ids.has(f.id)) {
        ids.add(f.id);
        changed = true;
      }
    }
  }
  return ids;
}

function getFolderAncestryChain(
  foldersById: Map<string, WorkspaceTaskFolderEntry>,
  folderId: string | null
): WorkspaceTaskFolderEntry[] {
  if (!folderId) return [];
  const chain: WorkspaceTaskFolderEntry[] = [];
  const visited = new Set<string>();
  let currId: string | undefined = folderId;
  while (currId && !visited.has(currId)) {
    visited.add(currId);
    const node = foldersById.get(currId);
    if (!node) break;
    chain.unshift(node);
    currId = node.parentFolderId;
  }
  return chain;
}

export const FilesLibraryView: React.FC<FilesLibraryViewProps> = ({
  folders = [],
  tasks,
  projects,
  lang,
  t,
  onSelectNode,
}) => {
  const [explorerMode, setExplorerMode] = useState<ExplorerMode>('browse');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [sortBy, setSortBy] = useState<SortByKey>('date');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | WorkspaceFileCategory>('all');
  const [selectedListId, setSelectedListId] = useState<string>('all');
  const [selectedGroupId, setSelectedGroupId] = useState<string>('all');
  const [selectedTaskId, setSelectedTaskId] = useState<string>('all');
  const [selectedFolderName, setSelectedFolderName] = useState<string>('all');
  const [browseTaskFolderId, setBrowseTaskFolderId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showFiltersMobile, setShowFiltersMobile] = useState(false);
  const [previewEntry, setPreviewEntry] = useState<WorkspaceFileEntry | null>(null);

  const { files: allFiles, folders: allTaskFolders } = useMemo(
    () => collectWorkspaceFilesAndFolders(tasks, projects, lang, folders),
    [tasks, projects, lang, folders]
  );

  const taskFoldersById = useMemo(
    () => new Map(allTaskFolders.map((f) => [f.id, f])),
    [allTaskFolders]
  );

  // Scope files & folders by active/archived source first so filter option counts stay accurate
  const sourceScopedFiles = useMemo(
    () =>
      sourceFilter === 'all'
        ? allFiles
        : allFiles.filter((f) => f.source === sourceFilter),
    [allFiles, sourceFilter]
  );

  const sourceScopedFolders = useMemo(
    () =>
      sourceFilter === 'all'
        ? allTaskFolders
        : allTaskFolders.filter((f) => f.source === sourceFilter),
    [allTaskFolders, sourceFilter]
  );

  // 1. List (Workspace Folder) filter options
  const listOptions = useMemo(() => {
    const map = new Map<
      string,
      { id: string; name: string; fileCount: number; groupIds: Set<string>; taskIds: Set<string> }
    >();
    for (const f of sourceScopedFiles) {
      if (!f.workspaceFolderId) continue;
      const existing = map.get(f.workspaceFolderId);
      if (existing) {
        existing.fileCount += 1;
        if (f.projectId) existing.groupIds.add(f.projectId);
        existing.taskIds.add(f.taskId);
      } else {
        map.set(f.workspaceFolderId, {
          id: f.workspaceFolderId,
          name: f.workspaceFolderName || f.workspaceFolderId,
          fileCount: 1,
          groupIds: new Set(f.projectId ? [f.projectId] : []),
          taskIds: new Set([f.taskId]),
        });
      }
    }
    for (const fld of sourceScopedFolders) {
      if (!fld.workspaceFolderId) continue;
      const existing = map.get(fld.workspaceFolderId);
      if (existing) {
        if (fld.projectId) existing.groupIds.add(fld.projectId);
        existing.taskIds.add(fld.taskId);
      } else {
        map.set(fld.workspaceFolderId, {
          id: fld.workspaceFolderId,
          name: fld.workspaceFolderName || fld.workspaceFolderId,
          fileCount: 0,
          groupIds: new Set(fld.projectId ? [fld.projectId] : []),
          taskIds: new Set([fld.taskId]),
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [sourceScopedFiles, sourceScopedFolders]);

  // 2. Group (Project) filter options — cascaded by selected List
  const groupOptions = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        name: string;
        listId?: string;
        listName?: string;
        fileCount: number;
        taskIds: Set<string>;
      }
    >();
    for (const f of sourceScopedFiles) {
      if (selectedListId !== 'all' && f.workspaceFolderId !== selectedListId) continue;
      if (!f.projectId) continue;
      const existing = map.get(f.projectId);
      if (existing) {
        existing.fileCount += 1;
        existing.taskIds.add(f.taskId);
      } else {
        map.set(f.projectId, {
          id: f.projectId,
          name: f.projectName || f.projectId,
          listId: f.workspaceFolderId,
          listName: f.workspaceFolderName,
          fileCount: 1,
          taskIds: new Set([f.taskId]),
        });
      }
    }
    for (const fld of sourceScopedFolders) {
      if (selectedListId !== 'all' && fld.workspaceFolderId !== selectedListId) continue;
      if (!fld.projectId) continue;
      const existing = map.get(fld.projectId);
      if (existing) {
        existing.taskIds.add(fld.taskId);
      } else {
        map.set(fld.projectId, {
          id: fld.projectId,
          name: fld.projectName || fld.projectId,
          listId: fld.workspaceFolderId,
          listName: fld.workspaceFolderName,
          fileCount: 0,
          taskIds: new Set([fld.taskId]),
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [sourceScopedFiles, sourceScopedFolders, selectedListId]);

  // 3. Task filter options — cascaded by selected List and Group
  const taskOptions = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        title: string;
        listId?: string;
        listName?: string;
        groupId?: string;
        groupName?: string;
        fileCount: number;
        folderCount: number;
      }
    >();
    for (const f of sourceScopedFiles) {
      if (selectedListId !== 'all' && f.workspaceFolderId !== selectedListId) continue;
      if (selectedGroupId !== 'all' && f.projectId !== selectedGroupId) continue;
      const existing = map.get(f.taskId);
      if (existing) {
        existing.fileCount += 1;
      } else {
        map.set(f.taskId, {
          id: f.taskId,
          title: f.taskTitle,
          listId: f.workspaceFolderId,
          listName: f.workspaceFolderName,
          groupId: f.projectId,
          groupName: f.projectName,
          fileCount: 1,
          folderCount: 0,
        });
      }
    }
    for (const fld of sourceScopedFolders) {
      if (selectedListId !== 'all' && fld.workspaceFolderId !== selectedListId) continue;
      if (selectedGroupId !== 'all' && fld.projectId !== selectedGroupId) continue;
      const existing = map.get(fld.taskId);
      if (existing) {
        existing.folderCount += 1;
      } else {
        map.set(fld.taskId, {
          id: fld.taskId,
          title: fld.taskTitle,
          listId: fld.workspaceFolderId,
          listName: fld.workspaceFolderName,
          groupId: fld.projectId,
          groupName: fld.projectName,
          fileCount: 0,
          folderCount: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.title.localeCompare(b.title));
  }, [sourceScopedFiles, sourceScopedFolders, selectedListId, selectedGroupId]);

  // 4. Folder Name filter options — unique folder names cascaded by List, Group, and Task
  const folderNameOptions = useMemo(() => {
    const map = new Map<string, { name: string; fileCount: number; taskIds: Set<string> }>();
    let unfiledCount = 0;

    for (const fld of sourceScopedFolders) {
      if (selectedListId !== 'all' && fld.workspaceFolderId !== selectedListId) continue;
      if (selectedGroupId !== 'all' && fld.projectId !== selectedGroupId) continue;
      if (selectedTaskId !== 'all' && fld.taskId !== selectedTaskId) continue;
      const key = fld.name.trim().toLowerCase();
      if (!key) continue;
      const existing = map.get(key);
      if (existing) {
        existing.fileCount += fld.fileCount;
        existing.taskIds.add(fld.taskId);
      } else {
        map.set(key, {
          name: fld.name.trim(),
          fileCount: fld.fileCount,
          taskIds: new Set([fld.taskId]),
        });
      }
    }

    for (const f of sourceScopedFiles) {
      if (selectedListId !== 'all' && f.workspaceFolderId !== selectedListId) continue;
      if (selectedGroupId !== 'all' && f.projectId !== selectedGroupId) continue;
      if (selectedTaskId !== 'all' && f.taskId !== selectedTaskId) continue;
      if (!f.folderId && !f.folderName) {
        unfiledCount += 1;
      }
    }

    return {
      named: Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name)),
      unfiledCount,
    };
  }, [sourceScopedFiles, sourceScopedFolders, selectedListId, selectedGroupId, selectedTaskId]);

  // Filtered + sorted flat file list (used in All Files mode & whenever search/folderName/type filter is active)
  const filteredFiles = useMemo(() => {
    let base = filterWorkspaceFiles(allFiles, {
      listId: selectedListId,
      groupId: selectedGroupId,
      taskId: selectedTaskId,
      folderName: selectedFolderName,
      source: sourceFilter,
      category: categoryFilter,
      searchQuery,
    });

    if (browseTaskFolderId && explorerMode === 'browse') {
      const descendants = getDescendantFolderIds(allTaskFolders, browseTaskFolderId);
      base = base.filter((f) => Boolean(f.folderId && descendants.has(f.folderId)));
    }

    return sortWorkspaceFiles(base, sortBy, sortDirection);
  }, [
    allFiles,
    allTaskFolders,
    selectedListId,
    selectedGroupId,
    selectedTaskId,
    selectedFolderName,
    sourceFilter,
    categoryFilter,
    searchQuery,
    browseTaskFolderId,
    explorerMode,
    sortBy,
    sortDirection,
  ]);

  const hasActiveFilter =
    selectedListId !== 'all' ||
    selectedGroupId !== 'all' ||
    selectedTaskId !== 'all' ||
    selectedFolderName !== 'all' ||
    categoryFilter !== 'all' ||
    sourceFilter !== 'all' ||
    searchQuery.trim().length > 0 ||
    browseTaskFolderId !== null;

  const activeFilterCount =
    (selectedListId !== 'all' ? 1 : 0) +
    (selectedGroupId !== 'all' ? 1 : 0) +
    (selectedTaskId !== 'all' ? 1 : 0) +
    (selectedFolderName !== 'all' ? 1 : 0) +
    (categoryFilter !== 'all' ? 1 : 0);

  // Determine whether Browse mode should jump straight to matching files
  // (when user searches text, filters by a specific Folder Name, or filters by File Type)
  const shouldShowFlatResults =
    explorerMode === 'all' ||
    searchQuery.trim().length > 0 ||
    selectedFolderName !== 'all' ||
    categoryFilter !== 'all';

  // Determine current Browse drill-down level
  type BrowseLevel = 'lists' | 'groups' | 'tasks' | 'task_root' | 'task_folder';
  const browseLevel: BrowseLevel = useMemo(() => {
    if (browseTaskFolderId) return 'task_folder';
    if (selectedTaskId !== 'all') return 'task_root';
    if (selectedGroupId !== 'all') return 'tasks';
    if (selectedListId !== 'all') return 'groups';
    // If there are no workspace lists with files/folders, skip straight to groups or tasks
    if (listOptions.length === 0) {
      if (groupOptions.length > 0) return 'groups';
      return 'tasks';
    }
    return 'lists';
  }, [
    browseTaskFolderId,
    selectedTaskId,
    selectedGroupId,
    selectedListId,
    listOptions.length,
    groupOptions.length,
  ]);

  // Direct children for Task Root or Task Folder level
  const currentTaskDirectFolders = useMemo(() => {
    if (selectedTaskId === 'all') return [];
    return sourceScopedFolders
      .filter((fld) => {
        if (fld.taskId !== selectedTaskId) return false;
        if (browseTaskFolderId) {
          return fld.parentFolderId === browseTaskFolderId;
        }
        return !fld.parentFolderId;
      })
      .sort((a, b) => {
        // Put completed archive folders cleanly after custom folders, then alphabetical
        if (Boolean(a.isCompletedArchiveFolder) !== Boolean(b.isCompletedArchiveFolder)) {
          return a.isCompletedArchiveFolder ? 1 : -1;
        }
        return a.name.localeCompare(b.name);
      });
  }, [sourceScopedFolders, selectedTaskId, browseTaskFolderId]);

  const currentTaskDirectFiles = useMemo(() => {
    if (selectedTaskId === 'all') return [];
    const direct = sourceScopedFiles.filter((f) => {
      if (f.taskId !== selectedTaskId) return false;
      if (browseTaskFolderId) {
        return f.folderId === browseTaskFolderId;
      }
      return !f.folderId;
    });
    return sortWorkspaceFiles(direct, sortBy, sortDirection);
  }, [sourceScopedFiles, selectedTaskId, browseTaskFolderId, sortBy, sortDirection]);

  // Breadcrumb segments for Browse mode
  const selectedListObj = useMemo(
    () => listOptions.find((l) => l.id === selectedListId),
    [listOptions, selectedListId]
  );
  const selectedGroupObj = useMemo(
    () => groupOptions.find((g) => g.id === selectedGroupId),
    [groupOptions, selectedGroupId]
  );
  const selectedTaskObj = useMemo(
    () => taskOptions.find((tk) => tk.id === selectedTaskId),
    [taskOptions, selectedTaskId]
  );
  const browseFolderChain = useMemo(
    () => getFolderAncestryChain(taskFoldersById, browseTaskFolderId),
    [taskFoldersById, browseTaskFolderId]
  );

  const handleClearFilters = () => {
    setSelectedListId('all');
    setSelectedGroupId('all');
    setSelectedTaskId('all');
    setSelectedFolderName('all');
    setBrowseTaskFolderId(null);
    setCategoryFilter('all');
    setSourceFilter('all');
    setSearchQuery('');
  };

  const handleSelectList = (nextListId: string) => {
    setSelectedListId(nextListId);
    setSelectedGroupId('all');
    setSelectedTaskId('all');
    setSelectedFolderName('all');
    setBrowseTaskFolderId(null);
  };

  const handleSelectGroup = (nextGroupId: string) => {
    setSelectedGroupId(nextGroupId);
    setSelectedTaskId('all');
    setSelectedFolderName('all');
    setBrowseTaskFolderId(null);
    if (nextGroupId !== 'all') {
      const grp = groupOptions.find((g) => g.id === nextGroupId);
      if (grp?.listId) setSelectedListId(grp.listId);
    }
  };

  const handleSelectTask = (nextTaskId: string) => {
    setSelectedTaskId(nextTaskId);
    setSelectedFolderName('all');
    setBrowseTaskFolderId(null);
    if (nextTaskId !== 'all') {
      const tk = taskOptions.find((item) => item.id === nextTaskId);
      if (tk?.listId) setSelectedListId(tk.listId);
      if (tk?.groupId) setSelectedGroupId(tk.groupId);
    }
  };

  const handleGoBack = () => {
    if (browseTaskFolderId) {
      const curr = taskFoldersById.get(browseTaskFolderId);
      setBrowseTaskFolderId(curr?.parentFolderId || null);
      return;
    }
    if (selectedTaskId !== 'all') {
      setSelectedTaskId('all');
      return;
    }
    if (selectedGroupId !== 'all') {
      setSelectedGroupId('all');
      return;
    }
    if (selectedListId !== 'all') {
      setSelectedListId('all');
    }
  };

  const getCategoryLabel = (cat: WorkspaceFileCategory): string => {
    switch (cat) {
      case 'photo':
        return t.fileCategoryPhoto;
      case 'pdf':
        return t.fileCategoryPdf;
      case 'document':
        return t.fileCategoryDocument;
      case 'spreadsheet':
        return t.fileCategorySpreadsheet;
      case 'media':
        return t.fileCategoryMedia;
      default:
        return t.fileCategoryOther;
    }
  };

  const renderCategoryIcon = (cat: WorkspaceFileCategory, className = 'w-4 h-4') => {
    switch (cat) {
      case 'photo':
        return <ImageIcon className={`${className} text-indigo-600 dark:text-indigo-400`} />;
      case 'pdf':
        return <FileText className={`${className} text-rose-600 dark:text-rose-400`} />;
      case 'spreadsheet':
        return <FileSpreadsheet className={`${className} text-emerald-600 dark:text-emerald-400`} />;
      case 'media':
        return <Film className={`${className} text-violet-600 dark:text-violet-400`} />;
      default:
        return <FileText className={`${className} text-slate-500 dark:text-slate-400`} />;
    }
  };

  const handleDownload = (att: TaskAttachment) => {
    const a = document.createElement('a');
    a.href = att.url;
    a.download = att.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const activeCount = allFiles.filter((f) => f.source === 'active').length;
  const archivedCount = allFiles.filter((f) => f.source === 'archived').length;

  const renderFileRows = (items: WorkspaceFileEntry[], showFullLocation: boolean) => {
    if (items.length === 0) return null;

    if (viewMode === 'grid') {
      return (
        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {items.map((entry) => {
            const locationParts = showFullLocation
              ? [
                  entry.workspaceFolderName,
                  entry.projectName,
                  entry.taskTitle,
                  entry.folderPath || entry.folderName,
                ].filter(Boolean)
              : [entry.folderPath || entry.folderName].filter(Boolean);

            return (
              <div
                key={entry.id}
                data-testid={`library-file-row-${entry.id}`}
                className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col justify-between bg-slate-50/40 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
              >
                {entry.attachment.type === 'photo' ? (
                  <button
                    type="button"
                    onClick={() => setPreviewEntry(entry)}
                    className="h-36 w-full bg-slate-100 dark:bg-slate-800 overflow-hidden block cursor-pointer"
                  >
                    <img
                      src={entry.attachment.url}
                      alt={entry.attachment.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setPreviewEntry(entry)}
                    className="h-24 w-full bg-slate-100/70 dark:bg-slate-800/50 flex flex-col items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {renderCategoryIcon(entry.category, 'w-6 h-6')}
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {getCategoryLabel(entry.category)}
                    </span>
                  </button>
                )}

                <div className="p-3 space-y-1.5">
                  <div
                    title={entry.attachment.name}
                    className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate"
                  >
                    {entry.attachment.name}
                  </div>
                  {locationParts.length > 0 && (
                    <div
                      title={locationParts.join(' / ')}
                      className="text-[11px] text-slate-500 dark:text-slate-400 truncate"
                    >
                      {locationParts.join(' · ')}
                    </div>
                  )}
                  <div className="flex items-center justify-between pt-1.5 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    <span>
                      {entry.source === 'archived' && entry.renewalCycleNumber
                        ? `${t.renewalCycleLabel} #${entry.renewalCycleNumber}`
                        : formatFileSize(entry.attachment.sizeBytes)}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setPreviewEntry(entry)}
                        title={t.previewFileButton}
                        aria-label={`${t.previewFileButton} ${entry.attachment.name}`}
                        className="p-1.5 rounded-md hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownload(entry.attachment)}
                        title={t.download}
                        aria-label={`${t.download} ${entry.attachment.name}`}
                        className="p-1.5 rounded-md hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectNode({ type: 'task', id: entry.taskId })}
                        title={t.filesOpenTaskButton}
                        aria-label={`${t.filesOpenTaskButton} ${entry.taskTitle}`}
                        className="p-1.5 rounded-md hover:bg-slate-200/70 dark:hover:bg-slate-800 text-blue-600 dark:text-blue-400 cursor-pointer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      );
    }

    return (
      <div className="divide-y divide-slate-100 dark:divide-slate-800">
        {items.map((entry) => {
          const pathMeta = showFullLocation
            ? [entry.workspaceFolderName, entry.projectName, entry.taskTitle].filter(Boolean)
            : [];
          const folderLabel = entry.folderPath || entry.folderName;

          return (
            <div
              key={entry.id}
              data-testid={`library-file-row-${entry.id}`}
              className="px-4 py-2.5 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 transition-colors"
            >
              <button
                type="button"
                onClick={() => setPreviewEntry(entry)}
                className="flex items-center gap-3 min-w-0 flex-1 text-start cursor-pointer"
              >
                {entry.attachment.type === 'photo' ? (
                  <img
                    src={entry.attachment.url}
                    alt={entry.attachment.name}
                    referrerPolicy="no-referrer"
                    className="w-9 h-9 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0 bg-slate-100 dark:bg-slate-800"
                  />
                ) : (
                  <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                    {renderCategoryIcon(entry.category)}
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {entry.attachment.name}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {pathMeta.length > 0 && (
                      <span
                        title={pathMeta.join(' / ')}
                        className="truncate max-w-[260px]"
                      >
                        {pathMeta.join(' / ')}
                      </span>
                    )}
                    {showFullLocation && folderLabel && (
                      <>
                        {pathMeta.length > 0 && <span aria-hidden="true">·</span>}
                        <span
                          title={folderLabel}
                          className="text-indigo-600 dark:text-indigo-400 truncate max-w-[200px]"
                        >
                          {folderLabel}
                        </span>
                      </>
                    )}
                    {entry.source === 'archived' && entry.renewalCycleNumber && (
                      <>
                        {(pathMeta.length > 0 || (showFullLocation && folderLabel)) && (
                          <span aria-hidden="true">·</span>
                        )}
                        <span className="text-violet-600 dark:text-violet-400 font-medium">
                          {t.renewalCycleLabel} #{entry.renewalCycleNumber}
                        </span>
                      </>
                    )}
                    {(pathMeta.length > 0 ||
                      (showFullLocation && folderLabel) ||
                      (entry.source === 'archived' && entry.renewalCycleNumber)) && (
                      <span aria-hidden="true">·</span>
                    )}
                    <span>{getCategoryLabel(entry.category)}</span>
                  </div>
                </div>
              </button>

              <div className="flex items-center gap-3 shrink-0 ms-auto">
                <div className="hidden md:flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  <span>{formatDateTimeStamp(entry.addedAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatFileSize(entry.attachment.sizeBytes)}</span>
                </div>
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => setPreviewEntry(entry)}
                    title={t.previewFileButton}
                    aria-label={`${t.previewFileButton} ${entry.attachment.name}`}
                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownload(entry.attachment)}
                    title={t.download}
                    aria-label={`${t.download} ${entry.attachment.name}`}
                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectNode({ type: 'task', id: entry.taskId })}
                    title={t.filesOpenTaskButton}
                    aria-label={`${t.filesOpenTaskButton} ${entry.taskTitle}`}
                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  const renderFolderCardsOrRows = (
    items: Array<{
      id: string;
      title: string;
      meta: string;
      count: number;
      icon: 'list' | 'group' | 'task' | 'folder' | 'completedFolder';
      onOpen: () => void;
      openTaskId?: string;
    }>
  ) => {
    if (items.length === 0) return null;

    const getIcon = (kind: (typeof items)[number]['icon']) => {
      switch (kind) {
        case 'list':
          return <Folder className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />;
        case 'group':
          return <Layers className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />;
        case 'task':
          return <FolderOpen className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0" />;
        case 'completedFolder':
          return <FolderCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />;
        default:
          return <Folder className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />;
      }
    };

    if (viewMode === 'grid') {
      return (
        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {items.map((item) => (
            <div
              key={item.id}
              data-testid={`explorer-node-${item.id}`}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 hover:border-blue-400 dark:hover:border-blue-600 transition-colors flex items-center justify-between gap-2 px-3.5 py-3"
            >
              <button
                type="button"
                onClick={item.onOpen}
                className="flex items-center gap-2.5 min-w-0 flex-1 text-start cursor-pointer"
              >
                {getIcon(item.icon)}
                <div className="min-w-0 flex-1">
                  <div
                    title={item.title}
                    className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate"
                  >
                    {item.title}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5 font-mono tabular-nums">
                    {item.meta}
                  </div>
                </div>
              </button>
              <div className="flex items-center gap-1 shrink-0">
                {item.openTaskId && (
                  <button
                    type="button"
                    onClick={() => onSelectNode({ type: 'task', id: item.openTaskId! })}
                    title={t.filesOpenTaskButton}
                    aria-label={`${t.filesOpenTaskButton} ${item.title}`}
                    className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={item.onOpen}
                  aria-label={item.title}
                  className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4 rtl:rotate-180" />
                </button>
              </div>
            </div>
          ))}
        </div>
      );
    }

    return (
      <div className="divide-y divide-slate-100 dark:divide-slate-800">
        {items.map((item) => (
          <div
            key={item.id}
            data-testid={`explorer-node-${item.id}`}
            className="px-4 py-2.5 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 flex items-center justify-between gap-3 transition-colors"
          >
            <button
              type="button"
              onClick={item.onOpen}
              className="flex items-center gap-3 min-w-0 flex-1 text-start cursor-pointer"
            >
              <div className="w-9 h-9 rounded-lg bg-slate-100/90 dark:bg-slate-800/80 flex items-center justify-center shrink-0">
                {getIcon(item.icon)}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {item.title}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5 font-mono tabular-nums">
                  {item.meta}
                </div>
              </div>
            </button>
            <div className="flex items-center gap-2 shrink-0">
              {item.openTaskId && (
                <button
                  type="button"
                  onClick={() => onSelectNode({ type: 'task', id: item.openTaskId! })}
                  title={t.filesOpenTaskButton}
                  aria-label={`${t.filesOpenTaskButton} ${item.title}`}
                  className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={item.onOpen}
                aria-label={item.title}
                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4 rtl:rotate-180" />
              </button>
            </div>
          </div>
        ))}
      </div>
    );
  };

  // Compute current Browse level folder rows
  const browseFolderItems = useMemo(() => {
    if (browseLevel === 'lists') {
      return listOptions.map((item) => ({
        id: `list:${item.id}`,
        title: item.name,
        meta: `${item.groupIds.size} ${t.filesGroupsCountLabel} · ${item.fileCount} ${t.filesCount}`,
        count: item.fileCount,
        icon: 'list' as const,
        onOpen: () => handleSelectList(item.id),
      }));
    }
    if (browseLevel === 'groups') {
      return groupOptions.map((item) => ({
        id: `group:${item.id}`,
        title: item.name,
        meta: `${item.taskIds.size} ${t.filesTasksCountLabel} · ${item.fileCount} ${t.filesCount}`,
        count: item.fileCount,
        icon: 'group' as const,
        onOpen: () => handleSelectGroup(item.id),
      }));
    }
    if (browseLevel === 'tasks') {
      return taskOptions.map((item) => ({
        id: `task:${item.id}`,
        title: item.title,
        meta: [
          item.folderCount > 0 ? `${item.folderCount} ${t.filesOrganizeByFolders.toLowerCase()}` : null,
          `${item.fileCount} ${t.filesCount}`,
        ]
          .filter(Boolean)
          .join(' · '),
        count: item.fileCount,
        icon: 'task' as const,
        openTaskId: item.id,
        onOpen: () => handleSelectTask(item.id),
      }));
    }
    return currentTaskDirectFolders.map((fld) => ({
      id: `tfld:${fld.id}`,
      title: fld.name,
      meta: [
        `${fld.fileCount} ${t.filesCount}`,
        fld.isCompletedArchiveFolder ? t.completedAutoFolderTag : null,
        fld.source === 'archived' && !fld.isCompletedArchiveFolder
          ? t.filesSourceArchived
          : null,
      ]
        .filter(Boolean)
        .join(' · '),
      count: fld.fileCount,
      icon: fld.isCompletedArchiveFolder
        ? ('completedFolder' as const)
        : ('folder' as const),
      onOpen: () => setBrowseTaskFolderId(fld.id),
    }));
  }, [
    browseLevel,
    listOptions,
    groupOptions,
    taskOptions,
    currentTaskDirectFolders,
    t,
  ]);

  const canGoBack =
    browseTaskFolderId !== null ||
    selectedTaskId !== 'all' ||
    selectedGroupId !== 'all' ||
    selectedListId !== 'all';

  return (
    <div data-testid="files-library-view" className="max-w-5xl mx-auto space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
            {t.filesLibraryTitle}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
            <span>
              {allTaskFolders.length} {t.filesOrganizeByFolders}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {allFiles.length} {t.filesCount}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Browse / All Files Mode Toggle */}
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              data-testid="files-mode-browse"
              onClick={() => setExplorerMode('browse')}
              className={`h-8 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                explorerMode === 'browse'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.filesBrowseMode}
            </button>
            <button
              type="button"
              data-testid="files-mode-all"
              onClick={() => setExplorerMode('all')}
              className={`h-8 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                explorerMode === 'all'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.filesAllFilesMode}
            </button>
          </div>

          {/* List / Grid View Switch */}
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-label={t.filesViewList}
              title={t.filesViewList}
              className={`h-8 w-8 rounded-md inline-flex items-center justify-center transition-colors cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-white'
              }`}
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label={t.filesViewGrid}
              title={t.filesViewGrid}
              className={`h-8 w-8 rounded-md inline-flex items-center justify-center transition-colors cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Unified Search & Filter Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3">
        {/* Top Row: Search + Source + Sort + Mobile Filter Toggle */}
        <div className="flex flex-col md:flex-row md:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-testid="files-library-search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.filesLibrarySearchPlaceholder}
              className="w-full h-9 ps-9 pe-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label={t.cancel}
                className="absolute end-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Active / Archived Source Filter */}
            <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(
                [
                  { id: 'all', label: `${t.filesSourceAll} (${allFiles.length})` },
                  { id: 'active', label: `${t.filesSourceActive} (${activeCount})` },
                  { id: 'archived', label: `${t.filesSourceArchived} (${archivedCount})` },
                ] as const
              ).map((src) => (
                <button
                  key={src.id}
                  type="button"
                  data-testid={`files-source-${src.id}`}
                  onClick={() => setSourceFilter(src.id)}
                  className={`h-8 px-2.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap font-mono tabular-nums cursor-pointer ${
                    sourceFilter === src.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {src.label}
                </button>
              ))}
            </div>

            {/* Sort By Dropdown + Direction */}
            <div className="inline-flex items-center gap-1">
              <select
                data-testid="files-sort-select"
                value={sortBy}
                onChange={(e) => {
                  const next = e.target.value as SortByKey;
                  setSortBy(next);
                  setSortDirection(next === 'name' || next === 'task' ? 'asc' : 'desc');
                }}
                aria-label={t.filesSortByLabel}
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                <option value="date">{t.filesOrganizeByDate}</option>
                <option value="name">{t.filesOrganizeByName}</option>
                <option value="task">{t.filesOrganizeByTask}</option>
                <option value="type">{t.filesOrganizeByType}</option>
                <option value="size">{t.filesSortSize}</option>
              </select>
              <button
                type="button"
                data-testid="files-sort-direction-btn"
                onClick={() =>
                  setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'))
                }
                title={sortDirection === 'asc' ? 'A → Z / Oldest' : 'Z → A / Newest'}
                aria-label={sortDirection === 'asc' ? 'Sort ascending' : 'Sort descending'}
                className="h-9 w-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                {sortDirection === 'asc' ? (
                  <ArrowUp className="w-3.5 h-3.5" />
                ) : (
                  <ArrowDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            {/* Mobile Filter Drawer Button */}
            <button
              type="button"
              onClick={() => setShowFiltersMobile((v) => !v)}
              className="sm:hidden h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>
                {t.filesFilterToggleButton}
                {activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
              </span>
            </button>
          </div>
        </div>

        {/* Dedicated Filter Row: List, Group, Task, Folder Name, File Type */}
        <div
          className={`${
            showFiltersMobile ? 'grid' : 'hidden sm:grid'
          } grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800`}
        >
          {/* 1. Filter by List (Workspace Folder) */}
          <select
            data-testid="files-list-select"
            value={selectedListId}
            onChange={(e) => handleSelectList(e.target.value)}
            aria-label={t.filesFilterListLabel}
            className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 w-full truncate"
          >
            <option value="all">
              {t.filesFilterAllLists} ({listOptions.length})
            </option>
            {listOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.name} ({opt.fileCount})
              </option>
            ))}
          </select>

          {/* 2. Filter by Group (Project) */}
          <select
            data-testid="files-group-select"
            value={selectedGroupId}
            onChange={(e) => handleSelectGroup(e.target.value)}
            aria-label={t.filesFilterGroupLabel}
            className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 w-full truncate"
          >
            <option value="all">
              {t.filesFilterAllGroups} ({groupOptions.length})
            </option>
            {groupOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.name} ({opt.fileCount})
              </option>
            ))}
          </select>

          {/* 3. Filter by Task */}
          <select
            data-testid="files-task-select"
            value={selectedTaskId}
            onChange={(e) => handleSelectTask(e.target.value)}
            aria-label={t.filesFilterByTaskLabel}
            className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 w-full truncate"
          >
            <option value="all">
              {t.filesFilterAllTasks} ({taskOptions.length})
            </option>
            {taskOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.title} ({opt.fileCount})
              </option>
            ))}
          </select>

          {/* 4. Filter by Folder Name (inside tasks) */}
          <select
            data-testid="files-folder-name-select"
            value={selectedFolderName}
            onChange={(e) => {
              setSelectedFolderName(e.target.value);
              setBrowseTaskFolderId(null);
            }}
            aria-label={t.filesFilterFolderNameLabel}
            className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 w-full truncate"
          >
            <option value="all">
              {t.filesFilterAllFolders} ({folderNameOptions.named.length})
            </option>
            {folderNameOptions.unfiledCount > 0 && (
              <option value="unfiled">
                {t.fileFoldersUnfiledLabel} ({folderNameOptions.unfiledCount})
              </option>
            )}
            {folderNameOptions.named.map((opt) => (
              <option key={opt.name} value={opt.name}>
                {opt.name} ({opt.fileCount})
              </option>
            ))}
          </select>

          {/* 5. Filter by File Type */}
          <select
            data-testid="files-category-select"
            value={categoryFilter}
            onChange={(e) =>
              setCategoryFilter(e.target.value as 'all' | WorkspaceFileCategory)
            }
            aria-label={t.filesOrganizeByType}
            className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 w-full truncate"
          >
            <option value="all">{t.filesTypeAllOption}</option>
            <option value="photo">{t.fileCategoryPhoto}</option>
            <option value="pdf">{t.fileCategoryPdf}</option>
            <option value="document">{t.fileCategoryDocument}</option>
            <option value="spreadsheet">{t.fileCategorySpreadsheet}</option>
            <option value="media">{t.fileCategoryMedia}</option>
            <option value="other">{t.fileCategoryOther}</option>
          </select>
        </div>

        {/* Quiet Active Filter Summary Bar */}
        {hasActiveFilter && (
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
            <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {t.filesShowingCountLabel} {filteredFiles.length} / {allFiles.length}{' '}
              {t.filesCount}
            </span>
            <button
              type="button"
              data-testid="files-clear-filters-btn"
              onClick={handleClearFilters}
              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap cursor-pointer"
            >
              {t.filesFilterClearButton}
            </button>
          </div>
        )}
      </div>

      {/* Main Explorer Canvas */}
      {shouldShowFlatResults ? (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t.filesAllFilesMode}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {filteredFiles.length} {t.filesCount}
            </span>
          </div>

          {filteredFiles.length === 0 ? (
            <div className="p-10 text-center space-y-2.5">
              <FolderOpen className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
              <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
                {t.filesLibraryEmpty}
              </p>
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {t.filesFilterClearButton}
                </button>
              )}
            </div>
          ) : (
            renderFileRows(filteredFiles, true)
          )}
        </section>
      ) : (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {/* Clean Breadcrumb Navigation Header */}
          <div
            data-testid="files-explorer-breadcrumbs"
            className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50/60 dark:bg-slate-950/40"
          >
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap text-xs">
              {canGoBack && (
                <button
                  type="button"
                  data-testid="files-explorer-back-btn"
                  onClick={handleGoBack}
                  aria-label={t.filesGoBackButton}
                  title={t.filesGoBackButton}
                  className="w-7 h-7 me-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white inline-flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
                </button>
              )}

              <button
                type="button"
                onClick={() => handleSelectList('all')}
                className={`font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  !canGoBack
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400'
                }`}
              >
                {t.filesBreadcrumbHome}
              </button>

              {selectedListObj && (
                <>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0 rtl:rotate-180" />
                  <button
                    type="button"
                    onClick={() => handleSelectList(selectedListObj.id)}
                    className={`font-semibold truncate max-w-[160px] transition-colors cursor-pointer ${
                      selectedGroupId === 'all' && selectedTaskId === 'all'
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400'
                    }`}
                  >
                    {selectedListObj.name}
                  </button>
                </>
              )}

              {selectedGroupObj && (
                <>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0 rtl:rotate-180" />
                  <button
                    type="button"
                    onClick={() => handleSelectGroup(selectedGroupObj.id)}
                    className={`font-semibold truncate max-w-[160px] transition-colors cursor-pointer ${
                      selectedTaskId === 'all'
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400'
                    }`}
                  >
                    {selectedGroupObj.name}
                  </button>
                </>
              )}

              {selectedTaskObj && (
                <>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0 rtl:rotate-180" />
                  <button
                    type="button"
                    onClick={() => setBrowseTaskFolderId(null)}
                    className={`font-semibold truncate max-w-[200px] transition-colors cursor-pointer ${
                      !browseTaskFolderId
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400'
                    }`}
                  >
                    {selectedTaskObj.title}
                  </button>
                </>
              )}

              {browseFolderChain.map((fld, idx) => {
                const isLast = idx === browseFolderChain.length - 1;
                return (
                  <React.Fragment key={fld.id}>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0 rtl:rotate-180" />
                    <button
                      type="button"
                      onClick={() => setBrowseTaskFolderId(fld.id)}
                      className={`font-semibold truncate max-w-[180px] transition-colors cursor-pointer ${
                        isLast
                          ? 'text-slate-900 dark:text-white'
                          : 'text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400'
                      }`}
                    >
                      {fld.name}
                    </button>
                  </React.Fragment>
                );
              })}
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {selectedTaskId !== 'all' && (
                <button
                  type="button"
                  onClick={() => onSelectNode({ type: 'task', id: selectedTaskId })}
                  className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <span>{t.filesOpenTaskButton}</span>
                  <ExternalLink className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* Explorer Contents (Strictly ONE level at a time — clean & uncluttered) */}
          {browseFolderItems.length === 0 &&
          (browseLevel !== 'task_root' && browseLevel !== 'task_folder'
            ? true
            : currentTaskDirectFiles.length === 0) ? (
            <div className="p-10 text-center space-y-2.5">
              <FolderOpen className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
              <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
                {t.filesLibraryEmpty}
              </p>
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {t.filesFilterClearButton}
                </button>
              )}
            </div>
          ) : (
            <div>
              {renderFolderCardsOrRows(browseFolderItems)}

              {(browseLevel === 'task_root' || browseLevel === 'task_folder') &&
                currentTaskDirectFiles.length > 0 && (
                  <div
                    className={
                      browseFolderItems.length > 0
                        ? 'border-t border-slate-200 dark:border-slate-800'
                        : ''
                    }
                  >
                    {renderFileRows(currentTaskDirectFiles, false)}
                  </div>
                )}
            </div>
          )}
        </section>
      )}

      {/* Built-in File & Photo Preview Modal */}
      {previewEntry && (() => {
        const att = previewEntry.attachment;
        const previewKind = resolveFilePreviewKind(att);
        const decodedText =
          previewKind === 'text' ? decodeDataUrlTextPreview(att.url) : null;

        return (
          <div
            data-testid="files-library-preview-modal"
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
            onClick={() => setPreviewEntry(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-4xl max-h-[90vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
            >
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                    {att.name}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    <span>
                      {[
                        previewEntry.workspaceFolderName,
                        previewEntry.projectName,
                        previewEntry.taskTitle,
                      ]
                        .filter(Boolean)
                        .join(' / ')}
                    </span>
                    {(previewEntry.folderPath || previewEntry.folderName) && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{previewEntry.folderPath || previewEntry.folderName}</span>
                      </>
                    )}
                    {previewEntry.source === 'archived' &&
                      previewEntry.renewalCycleNumber && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-violet-600 dark:text-violet-400">
                            <History className="w-3 h-3" />
                            {t.renewalCycleLabel} #{previewEntry.renewalCycleNumber}
                          </span>
                        </>
                      )}
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {formatFileSize(att.sizeBytes)}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const taskId = previewEntry.taskId;
                      setPreviewEntry(null);
                      onSelectNode({ type: 'task', id: taskId });
                    }}
                    className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>{t.filesOpenTaskButton}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownload(att)}
                    className="h-8 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{t.download}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewEntry(null)}
                    aria-label={t.cancel}
                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="p-4 flex-1 overflow-auto bg-slate-50 dark:bg-slate-950 flex items-center justify-center min-h-[260px]">
                {previewKind === 'image' ? (
                  <img
                    src={att.url}
                    alt={att.name}
                    referrerPolicy="no-referrer"
                    className="max-w-full max-h-[70vh] object-contain rounded-lg"
                  />
                ) : previewKind === 'pdf' ? (
                  <iframe
                    src={att.url}
                    title={att.name}
                    className="w-full h-[68vh] rounded-lg border border-slate-200 dark:border-slate-800 bg-white"
                  />
                ) : previewKind === 'text' && decodedText !== null ? (
                  <pre className="w-full max-h-[68vh] overflow-auto p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                    {decodedText}
                  </pre>
                ) : previewKind === 'video' ? (
                  <video
                    src={att.url}
                    controls
                    className="max-w-full max-h-[68vh] rounded-lg"
                  />
                ) : previewKind === 'audio' ? (
                  <audio src={att.url} controls className="w-full max-w-md" />
                ) : (
                  <div className="text-center space-y-3 py-8">
                    <FileText className="w-10 h-10 text-slate-400 mx-auto" />
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                        {att.name}
                      </p>
                      <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        {formatFileSize(att.sizeBytes)} ·{' '}
                        {att.mimeType || 'application/octet-stream'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDownload(att)}
                      className="h-9 px-4 rounded-lg bg-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t.download}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
