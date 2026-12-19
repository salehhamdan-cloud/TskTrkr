import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Film,
  Folder,
  FolderOpen,
  History,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Search,
  X,
} from 'lucide-react';
import {
  LanguageCode,
  ProjectGroupItem,
  SelectedSidebarNode,
  TaskAttachment,
  TaskItem,
  WorkspaceFileCategory,
  WorkspaceFileEntry,
} from '../types/task';
import { TranslationDictionary } from '../i18n/translations';
import {
  collectWorkspaceFilesAndFolders,
  decodeDataUrlTextPreview,
  formatDateTimeStamp,
  formatFileSize,
  resolveFilePreviewKind,
  sortWorkspaceFiles,
} from '../utils/taskLogic';

interface FilesLibraryViewProps {
  tasks: TaskItem[];
  projects: ProjectGroupItem[];
  lang: LanguageCode;
  t: TranslationDictionary;
  onSelectNode: (node: SelectedSidebarNode) => void;
}

type OrganizeMode = 'name' | 'date' | 'type' | 'folders';
type SourceFilter = 'all' | 'active' | 'archived';

export const FilesLibraryView: React.FC<FilesLibraryViewProps> = ({
  tasks,
  projects,
  lang,
  t,
  onSelectNode,
}) => {
  const [organizeBy, setOrganizeBy] = useState<OrganizeMode>('folders');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | WorkspaceFileCategory>('all');
  const [selectedFolderKey, setSelectedFolderKey] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [previewEntry, setPreviewEntry] = useState<WorkspaceFileEntry | null>(null);

  const { files: allFiles, folders: allFolders } = useMemo(
    () => collectWorkspaceFilesAndFolders(tasks, projects, lang),
    [tasks, projects, lang]
  );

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

  const filteredFolders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allFolders
      .filter((fld) => {
        if (sourceFilter !== 'all' && fld.source !== sourceFilter) return false;
        if (q) {
          return (
            fld.name.toLowerCase().includes(q) ||
            fld.taskTitle.toLowerCase().includes(q) ||
            fld.projectName.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => {
        const mult = sortDirection === 'asc' ? 1 : -1;
        if (organizeBy === 'date') {
          return (
            ((new Date(a.latestFileAt).getTime() || 0) -
              (new Date(b.latestFileAt).getTime() || 0)) *
            mult
          );
        }
        return a.name.localeCompare(b.name) * mult;
      });
  }, [allFolders, sourceFilter, searchQuery, organizeBy, sortDirection]);

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = allFiles.filter((entry) => {
      if (sourceFilter !== 'all' && entry.source !== sourceFilter) return false;
      if (categoryFilter !== 'all' && entry.category !== categoryFilter) return false;
      if (selectedFolderKey !== 'all') {
        if (selectedFolderKey === 'unfiled') {
          if (entry.folderId) return false;
        } else if (entry.folderId !== selectedFolderKey) {
          return false;
        }
      }
      if (q) {
        return (
          entry.attachment.name.toLowerCase().includes(q) ||
          (entry.attachment.caption || '').toLowerCase().includes(q) ||
          (entry.folderName || '').toLowerCase().includes(q) ||
          entry.taskTitle.toLowerCase().includes(q) ||
          entry.projectName.toLowerCase().includes(q)
        );
      }
      return true;
    });

    const sortKey: 'name' | 'date' | 'type' =
      organizeBy === 'name'
        ? 'name'
        : organizeBy === 'type'
          ? 'type'
          : 'date';
    return sortWorkspaceFiles(list, sortKey, sortDirection);
  }, [
    allFiles,
    sourceFilter,
    categoryFilter,
    selectedFolderKey,
    searchQuery,
    organizeBy,
    sortDirection,
  ]);

  const groupedSections = useMemo(() => {
    const groups = new Map<
      string,
      {
        key: string;
        title: string;
        subtitle?: string;
        taskId?: string;
        items: WorkspaceFileEntry[];
      }
    >();

    const locale = lang === 'ar' ? 'ar-EG' : lang === 'he' ? 'he-IL' : 'en-US';

    if (organizeBy === 'name') {
      return [
        {
          key: 'all-by-name',
          title: `${t.filesOrganizeByName} (${sortDirection === 'asc' ? 'A–Z' : 'Z–A'})`,
          items: filteredFiles,
        },
      ];
    }

    if (organizeBy === 'date') {
      for (const entry of filteredFiles) {
        const dt = new Date(entry.addedAt);
        const valid = !Number.isNaN(dt.getTime());
        const key = valid
          ? `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`
          : 'unknown';
        const title = valid
          ? dt.toLocaleDateString(locale, { month: 'long', year: 'numeric' })
          : t.dueDateLabel;
        if (!groups.has(key)) {
          groups.set(key, { key, title, items: [] });
        }
        groups.get(key)!.items.push(entry);
      }
      return Array.from(groups.values());
    }

    if (organizeBy === 'type') {
      const order: WorkspaceFileCategory[] = [
        'photo',
        'pdf',
        'document',
        'spreadsheet',
        'media',
        'other',
      ];
      for (const cat of order) {
        const items = filteredFiles.filter((f) => f.category === cat);
        if (items.length > 0) {
          groups.set(cat, {
            key: cat,
            title: getCategoryLabel(cat),
            items,
          });
        }
      }
      return Array.from(groups.values());
    }

    // organizeBy === 'folders'
    for (const fld of filteredFolders) {
      if (selectedFolderKey !== 'all' && selectedFolderKey !== fld.id) continue;
      const items = filteredFiles.filter((f) => f.folderId === fld.id);
      if (items.length === 0 && categoryFilter !== 'all') continue;
      groups.set(fld.id, {
        key: fld.id,
        title: fld.name,
        subtitle: [fld.projectName, fld.taskTitle].filter(Boolean).join(' · '),
        taskId: fld.taskId,
        items,
      });
    }

    const unfiledItems = filteredFiles.filter((f) => !f.folderId);
    if (
      unfiledItems.length > 0 &&
      (selectedFolderKey === 'all' || selectedFolderKey === 'unfiled')
    ) {
      groups.set('unfiled', {
        key: 'unfiled',
        title: t.fileFoldersUnfiledLabel,
        items: unfiledItems,
      });
    }

    return Array.from(groups.values());
  }, [
    organizeBy,
    sortDirection,
    filteredFiles,
    filteredFolders,
    selectedFolderKey,
    categoryFilter,
    lang,
    t,
  ]);

  const handleDownload = (att: TaskAttachment) => {
    const a = document.createElement('a');
    a.href = att.url;
    a.download = att.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleOrganizeSelect = (mode: OrganizeMode) => {
    setOrganizeBy(mode);
    setSortDirection(mode === 'name' || mode === 'folders' ? 'asc' : 'desc');
  };

  const activeCount = allFiles.filter((f) => f.source === 'active').length;
  const archivedCount = allFiles.filter((f) => f.source === 'archived').length;

  return (
    <div data-testid="files-library-view" className="max-w-5xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
            {t.filesLibraryTitle}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {t.filesLibrarySubtitle}
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums shrink-0">
          <span>
            {allFolders.length} {t.filesOrganizeByFolders}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {allFiles.length} {t.filesCount}
          </span>
        </div>
      </div>

      {/* Controls Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5 justify-between">
          {/* Organize By Segmented Control */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
              {t.filesOrganizeByLabel}:
            </span>
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(
                [
                  { id: 'folders', label: t.filesOrganizeByFolders },
                  { id: 'name', label: t.filesOrganizeByName },
                  { id: 'date', label: t.filesOrganizeByDate },
                  { id: 'type', label: t.filesOrganizeByType },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`files-organize-${tab.id}`}
                  onClick={() => handleOrganizeSelect(tab.id)}
                  className={`h-8 px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    organizeBy === tab.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              data-testid="files-sort-direction-btn"
              onClick={() =>
                setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'))
              }
              title={sortDirection === 'asc' ? 'A → Z / Oldest' : 'Z → A / Newest'}
              className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {sortDirection === 'asc' ? (
                <ArrowUp className="w-3.5 h-3.5" />
              ) : (
                <ArrowDown className="w-3.5 h-3.5" />
              )}
              <span className="font-mono text-[11px]">
                {sortDirection === 'asc' ? 'ASC' : 'DESC'}
              </span>
            </button>
          </div>

          {/* List / Grid View Switch */}
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-label={t.filesViewList}
              className={`h-7 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-white'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>{t.filesViewList}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label={t.filesViewGrid}
              className={`h-7 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>{t.filesViewGrid}</span>
            </button>
          </div>
        </div>

        {/* Search + Source & Type Filters */}
        <div className="flex flex-col md:flex-row md:items-center gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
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
            {/* Source Filter */}
            <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg">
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

            {/* File Type Selector */}
            <select
              data-testid="files-category-select"
              value={categoryFilter}
              onChange={(e) =>
                setCategoryFilter(e.target.value as 'all' | WorkspaceFileCategory)
              }
              aria-label={t.filesOrganizeByType}
              className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <option value="all">{t.filesSourceAll}</option>
              <option value="photo">{t.fileCategoryPhoto}</option>
              <option value="pdf">{t.fileCategoryPdf}</option>
              <option value="document">{t.fileCategoryDocument}</option>
              <option value="spreadsheet">{t.fileCategorySpreadsheet}</option>
              <option value="media">{t.fileCategoryMedia}</option>
              <option value="other">{t.fileCategoryOther}</option>
            </select>
          </div>
        </div>
      </div>

      {/* Quick Task Folders Directory Strip */}
      {filteredFolders.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold text-slate-700 dark:text-slate-300">
              {t.filesAllFoldersTitle} ({filteredFolders.length})
            </h2>
            {selectedFolderKey !== 'all' && (
              <button
                type="button"
                onClick={() => setSelectedFolderKey('all')}
                className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                {t.fileFoldersAllLabel}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {filteredFolders.map((fld) => {
              const isSelected = selectedFolderKey === fld.id;
              return (
                <div
                  key={fld.id}
                  data-testid={`library-folder-card-${fld.id}`}
                  className={`rounded-xl border px-3.5 py-3 flex items-center justify-between gap-3 transition-colors ${
                    isSelected
                      ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedFolderKey(isSelected ? 'all' : fld.id)
                    }
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-start cursor-pointer"
                  >
                    {isSelected ? (
                      <FolderOpen className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    ) : (
                      <Folder className="w-4 h-4 text-indigo-500 dark:text-indigo-400 shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {fld.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {fld.taskTitle}
                        {fld.source === 'archived' ? ` · ${t.filesSourceArchived}` : ''}
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {fld.fileCount}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onSelectNode({ type: 'task', id: fld.taskId })
                      }
                      title={t.filesOpenTaskButton}
                      aria-label={`${t.filesOpenTaskButton} ${fld.taskTitle}`}
                      className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Organized Files Sections */}
      {filteredFiles.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-2">
          <FolderOpen className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
          <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
            {t.filesLibraryEmpty}
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {groupedSections.map((group) => (
            <section
              key={group.key}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden"
            >
              {/* Section Header */}
              <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="min-w-0 flex items-center gap-2">
                  {organizeBy === 'folders' && group.key !== 'unfiled' && (
                    <Folder className="w-4 h-4 text-indigo-500 dark:text-indigo-400 shrink-0" />
                  )}
                  {organizeBy === 'date' && (
                    <Calendar className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                      {group.title}
                    </h3>
                    {group.subtitle && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {group.subtitle}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {group.items.length}
                  </span>
                  {group.taskId && (
                    <button
                      type="button"
                      onClick={() =>
                        onSelectNode({ type: 'task', id: group.taskId! })
                      }
                      className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap cursor-pointer"
                    >
                      {t.filesOpenTaskButton}
                    </button>
                  )}
                </div>
              </div>

              {group.items.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-slate-400">
                  {t.noFilesInFolderLabel}
                </div>
              ) : viewMode === 'list' ? (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {group.items.map((entry) => (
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
                            className="w-10 h-10 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0 bg-slate-100 dark:bg-slate-800"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                            {renderCategoryIcon(entry.category)}
                          </div>
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {entry.attachment.name}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            <span className="truncate max-w-[180px]">
                              {entry.taskTitle}
                            </span>
                            {entry.folderName && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-indigo-600 dark:text-indigo-400 truncate max-w-[140px]">
                                  {entry.folderName}
                                </span>
                              </>
                            )}
                            {entry.source === 'archived' && entry.renewalCycleNumber && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-violet-600 dark:text-violet-400 font-medium">
                                  {t.renewalCycleLabel} #{entry.renewalCycleNumber}
                                </span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span>{getCategoryLabel(entry.category)}</span>
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-3 shrink-0 ms-auto">
                        <div className="hidden sm:flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          <span>{formatDateTimeStamp(entry.addedAt)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatFileSize(entry.attachment.sizeBytes)}</span>
                        </div>
                        <div className="flex items-center gap-1">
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
                            onClick={() =>
                              onSelectNode({ type: 'task', id: entry.taskId })
                            }
                            title={t.filesOpenTaskButton}
                            aria-label={`${t.filesOpenTaskButton} ${entry.taskTitle}`}
                            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {group.items.map((entry) => (
                    <div
                      key={entry.id}
                      className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col justify-between bg-slate-50/40 dark:bg-slate-950/40"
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
                          <span className="text-[11px] font-medium text-slate-500">
                            {getCategoryLabel(entry.category)}
                          </span>
                        </button>
                      )}

                      <div className="p-3 space-y-1.5">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {entry.attachment.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {entry.taskTitle}
                          {entry.folderName ? ` · ${entry.folderName}` : ''}
                        </div>
                        <div className="flex items-center justify-between pt-1.5 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 font-mono tabular-nums">
                          <span>
                            {entry.source === 'archived' && entry.renewalCycleNumber
                              ? `${t.renewalCycleLabel} #${entry.renewalCycleNumber}`
                              : formatFileSize(entry.attachment.sizeBytes)}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setPreviewEntry(entry)}
                              aria-label={t.previewFileButton}
                              className="p-1.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownload(entry.attachment)}
                              aria-label={t.download}
                              className="p-1.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onSelectNode({ type: 'task', id: entry.taskId })
                              }
                              aria-label={t.filesOpenTaskButton}
                              className="p-1.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-blue-600 dark:text-blue-400 cursor-pointer"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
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
                    <span>{previewEntry.taskTitle}</span>
                    {previewEntry.folderName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{previewEntry.folderName}</span>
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
                        {formatFileSize(att.sizeBytes)} · {att.mimeType || 'application/octet-stream'}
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
