import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  FileDown,
  FileText,
  History,
  Image as ImageIcon,
  ListChecks,
  MessageSquare,
  Square,
  X,
} from 'lucide-react';
import {
  FolderItem,
  LanguageCode,
  PdfExportOptions,
  ProjectGroupItem,
  TaskItem,
} from '../types/task';
import {
  resolveLocalizedText,
  TranslationDictionary,
} from '../i18n/translations';
import {
  DEFAULT_PDF_EXPORT_OPTIONS,
  isTaskCompletedForExport,
} from '../utils/taskLogic';
import {
  exportFolderToPdf,
  exportProjectToPdf,
  exportTaskToPdf,
  exportWorkspaceToPdf,
} from '../utils/pdfExport';

export type PdfExportTarget =
  | {
      mode: 'task';
      task: TaskItem;
      initialPreset?: 'full' | 'archive';
    }
  | {
      mode: 'project';
      project: ProjectGroupItem;
      tasks: TaskItem[];
      initialPreset?: 'all' | 'completed' | 'active';
    }
  | {
      mode: 'folder';
      folder: FolderItem;
      projects: ProjectGroupItem[];
      tasks: TaskItem[];
      initialPreset?: 'all' | 'completed' | 'active';
    }
  | {
      mode: 'workspace';
      folders: FolderItem[];
      projects: ProjectGroupItem[];
      tasks: TaskItem[];
      initialPreset?: 'all' | 'completed' | 'active';
    };

interface PdfExportModalProps {
  target: PdfExportTarget | null;
  lang: LanguageCode;
  t: TranslationDictionary;
  onClose: () => void;
}

export const PdfExportModal: React.FC<PdfExportModalProps> = ({
  target,
  lang,
  t,
  onClose,
}) => {
  const [options, setOptions] = useState<PdfExportOptions>(DEFAULT_PDF_EXPORT_OPTIONS);
  const [selectedTaskIdSet, setSelectedTaskIdSet] = useState<Set<string>>(new Set());
  const [selectedRenewalIdSet, setSelectedRenewalIdSet] = useState<Set<string>>(new Set());
  const [isTaskPickerOpen, setIsTaskPickerOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const allTargetTasks = useMemo(() => {
    if (!target) return [];
    if (target.mode === 'task') return [target.task];
    return target.tasks;
  }, [target]);

  const activeTasksCount = useMemo(
    () => allTargetTasks.filter((tsk) => !isTaskCompletedForExport(tsk)).length,
    [allTargetTasks]
  );
  const completedTasksCount = useMemo(
    () => allTargetTasks.filter((tsk) => isTaskCompletedForExport(tsk)).length,
    [allTargetTasks]
  );
  const totalRenewalsCount = useMemo(
    () =>
      allTargetTasks.reduce(
        (acc, tsk) => acc + (tsk.renewalHistory?.length || 0),
        0
      ),
    [allTargetTasks]
  );

  // Reset modal selections whenever a new target opens
  useEffect(() => {
    if (!target) return;
    setIsExporting(false);
    setIsTaskPickerOpen(false);

    if (target.mode === 'task') {
      const isArchivePreset = target.initialPreset === 'archive';
      setOptions({
        ...DEFAULT_PDF_EXPORT_OPTIONS,
        includeDescription: !isArchivePreset,
        includeTodos: true,
        includeUpdates: true,
        includePhotos: true,
        includeFilesList: true,
        includeRenewalHistory: true,
        includeActiveTasks: true,
        includeCompletedTasks: true,
      });
      setSelectedTaskIdSet(new Set([target.task.id]));
      setSelectedRenewalIdSet(
        new Set((target.task.renewalHistory || []).map((r) => r.id))
      );
      return;
    }

    const preset = target.initialPreset || 'all';
    const includeActive = preset !== 'completed';
    const includeCompleted = preset !== 'active';

    setOptions({
      ...DEFAULT_PDF_EXPORT_OPTIONS,
      includeActiveTasks: includeActive,
      includeCompletedTasks: includeCompleted,
      includeRenewalHistory: true,
    });
    setSelectedTaskIdSet(
      new Set(
        target.tasks
          .filter((tsk) => {
            const done = isTaskCompletedForExport(tsk);
            return done ? includeCompleted : includeActive;
          })
          .map((tsk) => tsk.id)
      )
    );
    setSelectedRenewalIdSet(new Set());
  }, [target]);

  if (!target) return null;

  const targetTitle =
    target.mode === 'task'
      ? resolveLocalizedText(target.task.title, target.task.localizedTitle, lang)
      : target.mode === 'project'
        ? resolveLocalizedText(target.project.name, target.project.localizedName, lang)
        : target.mode === 'folder'
          ? resolveLocalizedText(target.folder.name, target.folder.localizedName, lang)
          : t.dashboardTitle;

  const applyScopePreset = (preset: 'all' | 'active' | 'completed') => {
    const includeActive = preset !== 'completed';
    const includeCompleted = preset !== 'active';
    setOptions((prev) => ({
      ...prev,
      includeActiveTasks: includeActive,
      includeCompletedTasks: includeCompleted,
    }));
    setSelectedTaskIdSet(
      new Set(
        allTargetTasks
          .filter((tsk) => {
            const done = isTaskCompletedForExport(tsk);
            return done ? includeCompleted : includeActive;
          })
          .map((tsk) => tsk.id)
      )
    );
  };

  const toggleActiveScope = () => {
    setOptions((prev) => {
      const nextActive = !prev.includeActiveTasks;
      setSelectedTaskIdSet((current) => {
        const next = new Set(current);
        allTargetTasks.forEach((tsk) => {
          if (!isTaskCompletedForExport(tsk)) {
            if (nextActive) next.add(tsk.id);
            else next.delete(tsk.id);
          }
        });
        return next;
      });
      return { ...prev, includeActiveTasks: nextActive };
    });
  };

  const toggleCompletedScope = () => {
    setOptions((prev) => {
      const nextCompleted = !prev.includeCompletedTasks;
      setSelectedTaskIdSet((current) => {
        const next = new Set(current);
        allTargetTasks.forEach((tsk) => {
          if (isTaskCompletedForExport(tsk)) {
            if (nextCompleted) next.add(tsk.id);
            else next.delete(tsk.id);
          }
        });
        return next;
      });
      return { ...prev, includeCompletedTasks: nextCompleted };
    });
  };

  const toggleIndividualTask = (taskId: string) => {
    setSelectedTaskIdSet((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  const toggleRenewalEntry = (renewalId: string) => {
    setSelectedRenewalIdSet((prev) => {
      const next = new Set(prev);
      if (next.has(renewalId)) next.delete(renewalId);
      else next.add(renewalId);
      return next;
    });
  };

  const effectiveSelectedTasks = allTargetTasks.filter((tsk) => {
    if (!selectedTaskIdSet.has(tsk.id)) return false;
    const done = isTaskCompletedForExport(tsk);
    if (done && !options.includeCompletedTasks) return false;
    if (!done && !options.includeActiveTasks) return false;
    return true;
  });

  const hasAnySectionEnabled =
    options.includeDescription ||
    options.includeTodos ||
    options.includeUpdates ||
    options.includePhotos ||
    options.includeFilesList ||
    options.includeRenewalHistory;

  const canExport =
    hasAnySectionEnabled &&
    (target.mode === 'task' || effectiveSelectedTasks.length > 0) &&
    !isExporting;

  const handleExport = async () => {
    if (!canExport) return;
    setIsExporting(true);
    try {
      const finalOptions: PdfExportOptions = {
        ...options,
        selectedTaskIds:
          target.mode === 'task'
            ? undefined
            : Array.from(selectedTaskIdSet),
        selectedRenewalIds:
          target.mode === 'task' && (target.task.renewalHistory?.length || 0) > 0
            ? Array.from(selectedRenewalIdSet)
            : undefined,
      };

      if (target.mode === 'task') {
        await exportTaskToPdf(target.task, lang, t, finalOptions);
      } else if (target.mode === 'project') {
        await exportProjectToPdf(target.project, target.tasks, lang, t, finalOptions);
      } else if (target.mode === 'folder') {
        await exportFolderToPdf(
          target.folder,
          target.projects,
          target.tasks,
          lang,
          t,
          finalOptions
        );
      } else {
        await exportWorkspaceToPdf(
          target.folders,
          target.projects,
          target.tasks,
          lang,
          t,
          finalOptions
        );
      }
      onClose();
    } finally {
      setIsExporting(false);
    }
  };

  const sectionToggleRows: Array<{
    key: keyof Pick<
      PdfExportOptions,
      | 'includeDescription'
      | 'includeTodos'
      | 'includeUpdates'
      | 'includePhotos'
      | 'includeFilesList'
      | 'includeRenewalHistory'
    >;
    label: string;
    icon: React.ReactNode;
    count?: number;
  }> = [
    {
      key: 'includeDescription',
      label: t.pdfIncludeDescription,
      icon: <FileText className="w-4 h-4 text-slate-500" />,
    },
    {
      key: 'includeTodos',
      label: t.pdfIncludeTodos,
      icon: <ListChecks className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
    },
    {
      key: 'includeUpdates',
      label: t.pdfIncludeUpdates,
      icon: <MessageSquare className="w-4 h-4 text-blue-600 dark:text-blue-400" />,
    },
    {
      key: 'includePhotos',
      label: t.pdfIncludePhotos,
      icon: <ImageIcon className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />,
    },
    {
      key: 'includeFilesList',
      label: t.pdfIncludeFilesList,
      icon: <FileDown className="w-4 h-4 text-slate-500" />,
    },
    {
      key: 'includeRenewalHistory',
      label: t.pdfIncludeRenewalHistory,
      icon: <History className="w-4 h-4 text-violet-600 dark:text-violet-400" />,
      count: totalRenewalsCount,
    },
  ];

  const activePreset: 'all' | 'active' | 'completed' | 'custom' =
    options.includeActiveTasks && options.includeCompletedTasks
      ? 'all'
      : options.includeActiveTasks && !options.includeCompletedTasks
        ? 'active'
        : !options.includeActiveTasks && options.includeCompletedTasks
          ? 'completed'
          : 'custom';

  return (
    <div
      data-testid="pdf-export-modal"
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pdf-export-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[90vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="pdf-export-modal-title"
              className="text-base font-bold text-slate-900 dark:text-slate-100 truncate"
            >
              {t.pdfExportModalTitle}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {targetTitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.cancel}
            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5 overflow-y-auto flex-1">
          {/* Task Scope Picker (for Project / Folder / Workspace exports) */}
          {target.mode !== 'task' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  {t.pdfExportScopeLabel}
                </h3>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {effectiveSelectedTasks.length}/{allTargetTasks.length}
                </span>
              </div>

              {/* Quick Scope Presets */}
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                <button
                  type="button"
                  data-testid="pdf-preset-all"
                  onClick={() => applyScopePreset('all')}
                  className={`h-8 px-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap truncate cursor-pointer ${
                    activePreset === 'all'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {t.pdfExportPresetAll}
                </button>
                <button
                  type="button"
                  data-testid="pdf-preset-active"
                  onClick={() => applyScopePreset('active')}
                  className={`h-8 px-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap truncate cursor-pointer ${
                    activePreset === 'active'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {t.pdfExportPresetActive}
                </button>
                <button
                  type="button"
                  data-testid="pdf-preset-completed"
                  onClick={() => applyScopePreset('completed')}
                  className={`h-8 px-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap truncate cursor-pointer ${
                    activePreset === 'completed'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {t.pdfExportPresetCompleted}
                </button>
              </div>

              {/* Active vs Completed Checkboxes */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="pdf-toggle-active-tasks"
                  onClick={toggleActiveScope}
                  className={`h-10 px-3 rounded-lg border text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    options.includeActiveTasks
                      ? 'border-blue-600/50 bg-blue-50/70 dark:bg-blue-950/40 text-slate-900 dark:text-slate-100'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 truncate">
                    {options.includeActiveTasks ? (
                      <CheckSquare className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <span className="truncate">{t.pdfIncludeActiveTasks}</span>
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500">
                    {activeTasksCount}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="pdf-toggle-completed-tasks"
                  onClick={toggleCompletedScope}
                  className={`h-10 px-3 rounded-lg border text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    options.includeCompletedTasks
                      ? 'border-emerald-600/50 bg-emerald-50/70 dark:bg-emerald-950/40 text-slate-900 dark:text-slate-100'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 truncate">
                    {options.includeCompletedTasks ? (
                      <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <span className="truncate">{t.pdfIncludeCompletedTasks}</span>
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500">
                    {completedTasksCount}
                  </span>
                </button>
              </div>

              {/* Optional Specific Tasks Checklist */}
              {allTargetTasks.length > 0 && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <button
                    type="button"
                    data-testid="pdf-toggle-task-picker"
                    onClick={() => setIsTaskPickerOpen((v) => !v)}
                    className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {isTaskPickerOpen ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 rtl:rotate-180" />
                      )}
                      <span>{t.pdfSelectSpecificTasksLabel}</span>
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500">
                      {effectiveSelectedTasks.length}
                    </span>
                  </button>

                  {isTaskPickerOpen && (
                    <div className="p-2.5 space-y-2">
                      <div className="flex items-center justify-end gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() => {
                            setOptions((prev) => ({
                              ...prev,
                              includeActiveTasks: true,
                              includeCompletedTasks: true,
                            }));
                            setSelectedTaskIdSet(
                              new Set(allTargetTasks.map((tsk) => tsk.id))
                            );
                          }}
                          className="text-blue-600 dark:text-blue-400 hover:underline font-semibold cursor-pointer"
                        >
                          {t.pdfSelectAllButton}
                        </button>
                        <span className="text-slate-300 dark:text-slate-700">·</span>
                        <button
                          type="button"
                          onClick={() => setSelectedTaskIdSet(new Set())}
                          className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 font-semibold cursor-pointer"
                        >
                          {t.pdfClearSelectionButton}
                        </button>
                      </div>

                      <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                        {allTargetTasks.map((tsk) => {
                          const done = isTaskCompletedForExport(tsk);
                          const isChecked =
                            selectedTaskIdSet.has(tsk.id) &&
                            (done
                              ? options.includeCompletedTasks
                              : options.includeActiveTasks);
                          const taskTitle = resolveLocalizedText(
                            tsk.title,
                            tsk.localizedTitle,
                            lang
                          );
                          return (
                            <button
                              key={tsk.id}
                              type="button"
                              onClick={() => {
                                if (done && !options.includeCompletedTasks) {
                                  setOptions((prev) => ({
                                    ...prev,
                                    includeCompletedTasks: true,
                                  }));
                                }
                                if (!done && !options.includeActiveTasks) {
                                  setOptions((prev) => ({
                                    ...prev,
                                    includeActiveTasks: true,
                                  }));
                                }
                                toggleIndividualTask(tsk.id);
                              }}
                              className="w-full py-2 px-1.5 flex items-center justify-between gap-2 text-start text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                            >
                              <span className="inline-flex items-center gap-2 min-w-0">
                                {isChecked ? (
                                  <CheckSquare className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                                ) : (
                                  <Square className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                )}
                                <span className="truncate text-slate-800 dark:text-slate-200">
                                  {taskTitle}
                                </span>
                              </span>
                              <span className="text-[11px] text-slate-500 font-mono tabular-nums shrink-0">
                                {done ? t.taskStatusDoneShort : tsk.dueDate}
                                {(tsk.renewalHistory?.length || 0) > 0
                                  ? ` · ${tsk.renewalHistory!.length} ${t.renewalCycleLabel}`
                                  : ''}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Content Sections Selection */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200">
              {t.pdfExportSectionsLabel}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {sectionToggleRows.map((row) => {
                const checked = options[row.key];
                return (
                  <button
                    key={row.key}
                    type="button"
                    data-testid={`pdf-option-${row.key}`}
                    onClick={() =>
                      setOptions((prev) => ({ ...prev, [row.key]: !prev[row.key] }))
                    }
                    className={`h-10 px-3 rounded-lg border text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      checked
                        ? 'border-blue-600/50 bg-blue-50/60 dark:bg-blue-950/30 text-slate-900 dark:text-slate-100'
                        : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      {checked ? (
                        <CheckSquare className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                      ) : (
                        <Square className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                      <span className="truncate">{row.label}</span>
                    </span>
                    {row.count !== undefined && row.count > 0 && (
                      <span className="font-mono tabular-nums text-[11px] text-violet-600 dark:text-violet-400 shrink-0">
                        {row.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Individual Archived Renewal Cycles Picker (for Single-Task Export) */}
          {target.mode === 'task' &&
            options.includeRenewalHistory &&
            (target.task.renewalHistory?.length || 0) > 0 && (
              <div className="space-y-2 border-t border-slate-100 dark:border-slate-800 pt-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    {t.renewalHistoryTitle}
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500">
                    {selectedRenewalIdSet.size}/{target.task.renewalHistory!.length}
                  </span>
                </div>
                <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5">
                  {target.task.renewalHistory!.map((entry) => {
                    const checked = selectedRenewalIdSet.has(entry.id);
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => toggleRenewalEntry(entry.id)}
                        className="w-full py-2 flex items-center justify-between gap-2 text-xs text-start cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2 min-w-0">
                          {checked ? (
                            <CheckSquare className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          )}
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {t.renewalCycleLabel} #{entry.cycleNumber}
                          </span>
                          <span className="text-slate-500 font-mono tabular-nums">
                            · {entry.dueDate}
                          </span>
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                          {entry.todos.length} / {entry.attachments.length}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex items-center justify-between gap-3">
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
            {target.mode === 'task'
              ? `${options.includeRenewalHistory ? selectedRenewalIdSet.size : 0} ${t.renewalCycleLabel}`
              : `${effectiveSelectedTasks.length} ${t.taskTypeLabel}`}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              {t.cancel}
            </button>
            <button
              type="button"
              data-testid="confirm-pdf-export-btn"
              disabled={!canExport}
              onClick={handleExport}
              className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-45 disabled:pointer-events-none text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>{isExporting ? t.pdfExportingLabel : t.pdfExportNowButton}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
