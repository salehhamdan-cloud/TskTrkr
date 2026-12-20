import React, { useMemo, useState } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileDown,
  FileSpreadsheet,
  Folder,
  GripVertical,
  LayoutGrid,
  Layers,
  List,
  Pin,
  Plus,
  Repeat,
  RotateCcw,
  Tag,
} from 'lucide-react';
import {
  FolderItem,
  LanguageCode,
  ProjectGroupItem,
  SelectedSidebarNode,
  TagColor,
  TaskItem,
  TaskPriority,
} from '../types/task';
import {
  getPriorityLabel,
  resolveLocalizedText,
  TranslationDictionary,
} from '../i18n/translations';
import {
  buildCalendarMonthDays,
  buildCalendarWeekDays,
  calculateTaskProgress,
  collectAllWorkspaceTags,
  filterCalendarTasks,
  formatRecurrenceSummary,
  getTaskCalendarDatesInRange,
  isRecurringTask,
} from '../utils/taskLogic';
import {
  exportCalendarToExcelCsv,
  exportCalendarToPdf,
} from '../utils/pdfExport';

interface CalendarTimelineViewProps {
  tasks: TaskItem[];
  projects: ProjectGroupItem[];
  folders?: FolderItem[];
  lang: LanguageCode;
  t: TranslationDictionary;
  onSelectNode: (node: SelectedSidebarNode) => void;
  onRescheduleTask: (taskId: string, newDueDate: string) => void;
  onOpenNewTaskModal: () => void;
}

interface CalendarOccurrenceEntry {
  task: TaskItem;
  dateStr: string;
  isProjected: boolean;
}

interface AgendaDayGroup {
  dateStr: string;
  dayNumber: number;
  weekdayLabel: string;
  shortMonthLabel: string;
  isToday: boolean;
  entries: CalendarOccurrenceEntry[];
}

const PRIORITY_BADGE_STYLES: Record<TaskPriority, string> = {
  low: 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 bg-slate-50/80 dark:bg-slate-900',
  medium:
    'border-blue-200 dark:border-blue-800/80 text-blue-800 dark:text-blue-200 bg-blue-50/60 dark:bg-blue-950/40',
  high: 'border-amber-200 dark:border-amber-800/80 text-amber-900 dark:text-amber-200 bg-amber-50/60 dark:bg-amber-950/40',
  critical:
    'border-rose-200 dark:border-rose-800/80 text-rose-800 dark:text-rose-200 bg-rose-50/60 dark:bg-rose-950/40',
};

const TAG_PILL_STYLES: Record<TagColor, string> = {
  blue: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800/70',
  emerald:
    'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70',
  amber:
    'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/70',
  rose: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800/70',
  violet:
    'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800/70',
  cyan: 'bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-800/70',
};

function formatTodayDateStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getMonthDateRange(year: number, monthZero: number): {
  start: string;
  end: string;
} {
  const mm = String(monthZero + 1).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, monthZero + 1, 0)).getUTCDate();
  return {
    start: `${year}-${mm}-01`,
    end: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}

export const CalendarTimelineView: React.FC<CalendarTimelineViewProps> = ({
  tasks,
  projects,
  folders = [],
  lang,
  t,
  onSelectNode,
  onRescheduleTask,
  onOpenNewTaskModal,
}) => {
  // Default anchor prefers the first renewing task with a dueDate, then any dated task, then today
  const initialAnchorDate = useMemo(() => {
    const renewingDated = tasks.find(
      (tsk) => isRecurringTask(tsk) && Boolean(tsk.dueDate)
    );
    if (renewingDated?.dueDate) return renewingDated.dueDate;
    const dated = tasks.find((tsk) => Boolean(tsk.dueDate));
    return dated?.dueDate || formatTodayDateStr();
  }, [tasks]);

  const [viewMode, setViewMode] = useState<'year' | 'month' | 'week'>('month');
  const [isAgendaView, setIsAgendaView] = useState<boolean>(true);
  const [showRenewingOnly, setShowRenewingOnly] = useState<boolean>(true);
  const [anchorDateStr, setAnchorDateStr] = useState<string>(initialAnchorDate);
  const [selectedFolderFilter, setSelectedFolderFilter] = useState<string>('ALL');
  const [selectedProjectFilter, setSelectedProjectFilter] = useState<string>('ALL');
  const [selectedTagFilter, setSelectedTagFilter] = useState<string>('ALL');
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dragOverDateStr, setDragOverDateStr] = useState<string | null>(null);
  const [rescheduledToast, setRescheduledToast] = useState<string | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);

  const parsedAnchor = useMemo(() => {
    const parts = anchorDateStr.split('-').map((n) => parseInt(n, 10));
    return {
      year: parts[0] || new Date().getFullYear(),
      monthZero: (parts[1] || 1) - 1,
      day: parts[2] || 1,
    };
  }, [anchorDateStr]);

  const folderNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of folders) {
      map.set(f.id, resolveLocalizedText(f.name, f.localizedName, lang));
    }
    return map;
  }, [folders, lang]);

  const projectById = useMemo(() => {
    const map = new Map<string, ProjectGroupItem>();
    for (const p of projects) {
      map.set(p.id, p);
    }
    return map;
  }, [projects]);

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of projects) {
      map.set(p.id, resolveLocalizedText(p.name, p.localizedName, lang));
    }
    return map;
  }, [projects, lang]);

  const effectiveFolderFilter =
    selectedFolderFilter !== 'ALL' &&
    folders.some((f) => f.id === selectedFolderFilter)
      ? selectedFolderFilter
      : 'ALL';

  const availableProjectsForFolder = useMemo(
    () =>
      effectiveFolderFilter === 'ALL'
        ? projects
        : projects.filter((p) => p.folderId === effectiveFolderFilter),
    [projects, effectiveFolderFilter]
  );

  const effectiveProjectFilter =
    selectedProjectFilter !== 'ALL' &&
    availableProjectsForFolder.some((p) => p.id === selectedProjectFilter)
      ? selectedProjectFilter
      : 'ALL';

  const handleFolderFilterChange = (nextFolderId: string) => {
    setSelectedFolderFilter(nextFolderId);
    if (nextFolderId !== 'ALL' && selectedProjectFilter !== 'ALL') {
      const chosenProject = projectById.get(selectedProjectFilter);
      if (!chosenProject || chosenProject.folderId !== nextFolderId) {
        setSelectedProjectFilter('ALL');
      }
    }
  };

  const hasActiveScopeFilters =
    effectiveFolderFilter !== 'ALL' ||
    effectiveProjectFilter !== 'ALL' ||
    selectedTagFilter !== 'ALL';

  const handleResetFilters = () => {
    setSelectedFolderFilter('ALL');
    setSelectedProjectFilter('ALL');
    setSelectedTagFilter('ALL');
  };

  const baseTasksForCounts = useMemo(
    () => (showRenewingOnly ? tasks.filter((tsk) => isRecurringTask(tsk)) : tasks),
    [tasks, showRenewingOnly]
  );

  const folderTaskCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tsk of baseTasksForCounts) {
      const fId =
        tsk.folderId ||
        (tsk.projectId ? projectById.get(tsk.projectId)?.folderId : undefined);
      if (fId) {
        counts.set(fId, (counts.get(fId) || 0) + 1);
      }
    }
    return counts;
  }, [baseTasksForCounts, projectById]);

  const projectTaskCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tsk of baseTasksForCounts) {
      if (tsk.projectId) {
        counts.set(tsk.projectId, (counts.get(tsk.projectId) || 0) + 1);
      }
    }
    return counts;
  }, [baseTasksForCounts]);

  const folderScopedTaskCount = useMemo(
    () =>
      effectiveFolderFilter === 'ALL'
        ? baseTasksForCounts.length
        : folderTaskCounts.get(effectiveFolderFilter) || 0,
    [effectiveFolderFilter, baseTasksForCounts.length, folderTaskCounts]
  );

  const renewingTaskCount = useMemo(
    () =>
      filterCalendarTasks(tasks, projects, {
        renewingOnly: true,
        folderId: effectiveFolderFilter,
        projectId: effectiveProjectFilter,
        tag: selectedTagFilter,
      }).length,
    [tasks, projects, effectiveFolderFilter, effectiveProjectFilter, selectedTagFilter]
  );

  const allMatchingTaskCount = useMemo(
    () =>
      filterCalendarTasks(tasks, projects, {
        renewingOnly: false,
        folderId: effectiveFolderFilter,
        projectId: effectiveProjectFilter,
        tag: selectedTagFilter,
      }).length,
    [tasks, projects, effectiveFolderFilter, effectiveProjectFilter, selectedTagFilter]
  );

  const allTags = useMemo(() => collectAllWorkspaceTags(tasks), [tasks]);

  const filteredTasks = useMemo(
    () =>
      filterCalendarTasks(tasks, projects, {
        renewingOnly: showRenewingOnly,
        folderId: effectiveFolderFilter,
        projectId: effectiveProjectFilter,
        tag: selectedTagFilter,
      }),
    [
      tasks,
      projects,
      showRenewingOnly,
      effectiveFolderFilter,
      effectiveProjectFilter,
      selectedTagFilter,
    ]
  );

  const monthCells = useMemo(
    () => buildCalendarMonthDays(parsedAnchor.year, parsedAnchor.monthZero),
    [parsedAnchor.year, parsedAnchor.monthZero]
  );

  const weekCells = useMemo(
    () => buildCalendarWeekDays(anchorDateStr),
    [anchorDateStr]
  );

  const visibleDateRange = useMemo(() => {
    if (viewMode === 'year') {
      return {
        start: `${parsedAnchor.year}-01-01`,
        end: `${parsedAnchor.year}-12-31`,
      };
    }
    if (viewMode === 'month') {
      if (isAgendaView) {
        return getMonthDateRange(parsedAnchor.year, parsedAnchor.monthZero);
      }
      return {
        start: monthCells[0]?.dateStr || `${parsedAnchor.year}-01-01`,
        end:
          monthCells[monthCells.length - 1]?.dateStr ||
          `${parsedAnchor.year}-12-31`,
      };
    }
    return {
      start: weekCells[0]?.dateStr || `${parsedAnchor.year}-01-01`,
      end:
        weekCells[weekCells.length - 1]?.dateStr ||
        `${parsedAnchor.year}-12-31`,
    };
  }, [
    viewMode,
    isAgendaView,
    parsedAnchor.year,
    parsedAnchor.monthZero,
    monthCells,
    weekCells,
  ]);

  const occurrencesByDate = useMemo(() => {
    const map = new Map<string, CalendarOccurrenceEntry[]>();
    for (const task of filteredTasks) {
      if (!task.dueDate) continue;
      const dates = getTaskCalendarDatesInRange(
        task,
        visibleDateRange.start,
        visibleDateRange.end
      );
      for (const occ of dates) {
        const list = map.get(occ.dateStr) || [];
        list.push({ task, dateStr: occ.dateStr, isProjected: occ.isProjected });
        map.set(occ.dateStr, list);
      }
    }
    return map;
  }, [filteredTasks, visibleDateRange]);

  const visibleCalendarEntries = useMemo(() => {
    const entries: CalendarOccurrenceEntry[] = [];
    occurrencesByDate.forEach((dayEntries) => {
      entries.push(...dayEntries);
    });
    return entries;
  }, [occurrencesByDate]);

  const totalVisibleOccurrences = visibleCalendarEntries.length;

  const weekdayLabels = useMemo(() => {
    if (lang === 'ar') {
      return ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    }
    if (lang === 'he') {
      return ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
    }
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  }, [lang]);

  const weekdayShortLabels = useMemo(() => {
    if (lang === 'ar') {
      return ['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س'];
    }
    if (lang === 'he') {
      return ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'];
    }
    return ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  }, [lang]);

  const locale = lang === 'ar' ? 'ar' : lang === 'he' ? 'he' : 'en-US';
  const todayStr = formatTodayDateStr();

  const headerPeriodLabel = useMemo(() => {
    if (viewMode === 'year') {
      return String(parsedAnchor.year);
    }
    if (viewMode === 'week' && weekCells.length === 7) {
      const first = weekCells[0].dateStr.split('-').map((n) => parseInt(n, 10));
      const last = weekCells[6].dateStr.split('-').map((n) => parseInt(n, 10));
      const d1 = new Date(Date.UTC(first[0], first[1] - 1, first[2]));
      const d2 = new Date(Date.UTC(last[0], last[1] - 1, last[2]));
      try {
        const s1 = d1.toLocaleDateString(locale, {
          month: 'short',
          day: 'numeric',
          timeZone: 'UTC',
        });
        const s2 = d2.toLocaleDateString(locale, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'UTC',
        });
        return `${s1} – ${s2}`;
      } catch {
        return `${weekCells[0].dateStr} – ${weekCells[6].dateStr}`;
      }
    }
    const d = new Date(
      Date.UTC(parsedAnchor.year, parsedAnchor.monthZero, parsedAnchor.day)
    );
    try {
      return d.toLocaleDateString(locale, {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      });
    } catch {
      return `${parsedAnchor.year}-${String(parsedAnchor.monthZero + 1).padStart(2, '0')}`;
    }
  }, [parsedAnchor, locale, viewMode, weekCells]);

  const calendarExportMeta = useMemo(() => {
    const scopeParts = [
      showRenewingOnly ? t.calendarRenewingOnlyFilter : t.calendarAllTasksFilter,
    ];
    if (effectiveFolderFilter !== 'ALL') {
      const folderName = folderNameById.get(effectiveFolderFilter);
      if (folderName) scopeParts.push(folderName);
    }
    if (effectiveProjectFilter !== 'ALL') {
      const projectName = projectNameById.get(effectiveProjectFilter);
      if (projectName) scopeParts.push(projectName);
    }
    if (selectedTagFilter !== 'ALL') {
      scopeParts.push(`#${selectedTagFilter}`);
    }
    return {
      periodLabel: headerPeriodLabel,
      rangeStart: visibleDateRange.start,
      rangeEnd: visibleDateRange.end,
      scopeLabel: scopeParts.join(' · '),
      viewMode,
    };
  }, [
    showRenewingOnly,
    effectiveFolderFilter,
    effectiveProjectFilter,
    folderNameById,
    projectNameById,
    selectedTagFilter,
    headerPeriodLabel,
    visibleDateRange.start,
    visibleDateRange.end,
    viewMode,
    t.calendarRenewingOnlyFilter,
    t.calendarAllTasksFilter,
  ]);

  const handleExportCalendarPdf = async () => {
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      await exportCalendarToPdf(
        visibleCalendarEntries,
        calendarExportMeta,
        projects,
        folders,
        lang,
        t
      );
      setRescheduledToast(`${t.exportPdfButton} · ${headerPeriodLabel}`);
      setTimeout(() => setRescheduledToast(null), 2600);
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleExportCalendarExcel = () => {
    exportCalendarToExcelCsv(
      visibleCalendarEntries,
      calendarExportMeta,
      projects,
      folders,
      lang,
      t
    );
    setRescheduledToast(`${t.exportExcelCsvButton} · ${headerPeriodLabel}`);
    setTimeout(() => setRescheduledToast(null), 2600);
  };

  const buildAgendaDayGroup = (
    dateStr: string,
    entries: CalendarOccurrenceEntry[]
  ): AgendaDayGroup => {
    const [y, m, d] = dateStr.split('-').map((n) => parseInt(n, 10));
    const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
    let weekdayLabel = weekdayLabels[dt.getUTCDay()] || '';
    let shortMonthLabel = String(m).padStart(2, '0');
    try {
      weekdayLabel = dt.toLocaleDateString(locale, {
        weekday: 'short',
        timeZone: 'UTC',
      });
      shortMonthLabel = dt.toLocaleDateString(locale, {
        month: 'short',
        timeZone: 'UTC',
      });
    } catch {
      // keep fallback
    }
    return {
      dateStr,
      dayNumber: d || 1,
      weekdayLabel,
      shortMonthLabel,
      isToday: dateStr === todayStr,
      entries,
    };
  };

  // Active days for Month or Week Agenda View (strictly non-empty days)
  const periodAgendaDays = useMemo<AgendaDayGroup[]>(() => {
    if (!isAgendaView || viewMode === 'year') return [];
    const sortedDates = Array.from(occurrencesByDate.keys()).sort();
    return sortedDates
      .map((dateStr) => {
        const entries = occurrencesByDate.get(dateStr) || [];
        return buildAgendaDayGroup(dateStr, entries);
      })
      .filter((day) => day.entries.length > 0);
  }, [isAgendaView, viewMode, occurrencesByDate, locale, todayStr, weekdayLabels]);

  // Yearly Agenda: ONLY months and ONLY days in the selected year that have tasks/renewals
  const yearAgendaMonths = useMemo(() => {
    if (!isAgendaView || viewMode !== 'year') return [];
    const sortedDates = Array.from(occurrencesByDate.keys()).sort();
    const byMonth = new Map<number, AgendaDayGroup[]>();

    for (const dateStr of sortedDates) {
      const entries = occurrencesByDate.get(dateStr) || [];
      if (entries.length === 0) continue;
      const monthZero = parseInt(dateStr.slice(5, 7), 10) - 1;
      const dayGroup = buildAgendaDayGroup(dateStr, entries);
      const list = byMonth.get(monthZero) || [];
      list.push(dayGroup);
      byMonth.set(monthZero, list);
    }

    return Array.from(byMonth.entries())
      .sort(([a], [b]) => a - b)
      .map(([monthZero, days]) => {
        const dt = new Date(Date.UTC(parsedAnchor.year, monthZero, 1));
        let monthName = `${parsedAnchor.year}-${String(monthZero + 1).padStart(2, '0')}`;
        try {
          monthName = dt.toLocaleDateString(locale, {
            month: 'long',
            timeZone: 'UTC',
          });
        } catch {
          // keep fallback
        }
        const totalEntries = days.reduce((sum, d) => sum + d.entries.length, 0);
        const monthPrefix = `${parsedAnchor.year}-${String(monthZero + 1).padStart(2, '0')}-`;
        return {
          monthZero,
          monthName,
          days,
          totalEntries,
          isCurrentMonthNow: todayStr.startsWith(monthPrefix),
        };
      });
  }, [
    isAgendaView,
    viewMode,
    occurrencesByDate,
    parsedAnchor.year,
    locale,
    todayStr,
    weekdayLabels,
  ]);

  // Yearly Grid (when Agenda View is toggled OFF): all 12 months with mini calendars
  const yearGridMonths = useMemo(() => {
    if (isAgendaView || viewMode !== 'year') return [];
    return Array.from({ length: 12 }, (_, monthZero) => {
      const cells = buildCalendarMonthDays(parsedAnchor.year, monthZero);
      const monthPrefix = `${parsedAnchor.year}-${String(monthZero + 1).padStart(2, '0')}-`;
      const monthEntries: CalendarOccurrenceEntry[] = [];

      for (const cell of cells) {
        if (!cell.isCurrentMonth) continue;
        const dayEntries = occurrencesByDate.get(cell.dateStr);
        if (dayEntries && dayEntries.length > 0) {
          monthEntries.push(...dayEntries);
        }
      }

      const d = new Date(Date.UTC(parsedAnchor.year, monthZero, 1));
      let monthName = `${parsedAnchor.year}-${String(monthZero + 1).padStart(2, '0')}`;
      try {
        monthName = d.toLocaleDateString(locale, {
          month: 'long',
          timeZone: 'UTC',
        });
      } catch {
        // keep fallback
      }

      return {
        monthZero,
        monthName,
        cells,
        entries: monthEntries,
        isCurrentMonthNow: todayStr.startsWith(monthPrefix),
      };
    });
  }, [isAgendaView, viewMode, parsedAnchor.year, occurrencesByDate, locale, todayStr]);

  const stepPeriod = (direction: -1 | 1) => {
    const d = new Date(
      Date.UTC(parsedAnchor.year, parsedAnchor.monthZero, parsedAnchor.day)
    );
    if (viewMode === 'year') {
      d.setUTCFullYear(d.getUTCFullYear() + direction);
    } else if (viewMode === 'month') {
      d.setUTCMonth(d.getUTCMonth() + direction);
    } else {
      d.setUTCDate(d.getUTCDate() + direction * 7);
    }
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    setAnchorDateStr(`${y}-${m}-${day}`);
  };

  const handleJumpToday = () => {
    setAnchorDateStr(formatTodayDateStr());
  };

  const triggerReschedule = (taskId: string, targetDateStr: string) => {
    if (!targetDateStr) return;
    onRescheduleTask(taskId, targetDateStr);
    setRescheduledToast(`${t.calendarTaskRescheduledToast}: ${targetDateStr}`);
    setTimeout(() => setRescheduledToast(null), 2600);
  };

  const handleDropOnDay = (e: React.DragEvent, targetDateStr: string) => {
    e.preventDefault();
    setDragOverDateStr(null);
    const droppedId =
      e.dataTransfer.getData('text/plain') || draggedTaskId || '';
    setDraggedTaskId(null);
    if (droppedId) {
      triggerReschedule(droppedId, targetDateStr);
    }
  };

  const renderAgendaOccurrenceRow = (entry: CalendarOccurrenceEntry) => {
    const { task, isProjected } = entry;
    const prog = calculateTaskProgress(task);
    const displayTitle = resolveLocalizedText(
      task.title,
      task.localizedTitle,
      lang
    );
    const groupLabel =
      (task.projectId && projectNameById.get(task.projectId)) || task.project;

    if (isProjected) {
      return (
        <div
          key={`${task.id}-${entry.dateStr}-proj`}
          data-testid={`calendar-projected-task-${task.id}-${entry.dateStr}`}
          className="rounded-xl border border-dashed border-violet-300 dark:border-violet-700/80 bg-violet-50/60 dark:bg-violet-950/30 px-3.5 py-2.5 transition-colors hover:bg-violet-100/60 dark:hover:bg-violet-900/40"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onSelectNode({ type: 'task', id: task.id })}
              className="text-sm font-semibold text-violet-950 dark:text-violet-100 text-left rtl:text-right hover:underline cursor-pointer"
            >
              {displayTitle}
            </button>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-100 dark:bg-violet-900/60 text-violet-700 dark:text-violet-300 text-[11px] font-semibold shrink-0">
              <Repeat className="w-3 h-3" />
              <span>{t.calendarProjectedBadge}</span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1.5 text-[11px] text-violet-800/80 dark:text-violet-300/80">
            {groupLabel && (
              <span className="inline-flex items-center gap-1">
                <Layers className="w-3 h-3 opacity-75" />
                <span>{groupLabel}</span>
              </span>
            )}
            {task.recurrence && task.recurrence.frequency !== 'none' && (
              <span className="font-mono font-semibold">
                {formatRecurrenceSummary(task.recurrence, t)}
              </span>
            )}
            {task.dueTime && (
              <span className="inline-flex items-center gap-1 font-mono">
                <Clock className="w-3 h-3" />
                {task.dueTime}
              </span>
            )}
          </div>
        </div>
      );
    }

    return (
      <div
        key={`${task.id}-${entry.dateStr}`}
        data-testid={`calendar-task-${task.id}`}
        className={`rounded-xl border px-3.5 py-2.5 transition-colors ${PRIORITY_BADGE_STYLES[task.priority]}`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <button
            type="button"
            onClick={() => onSelectNode({ type: 'task', id: task.id })}
            className="text-sm font-semibold text-left rtl:text-right hover:underline cursor-pointer flex-1 min-w-0"
          >
            {displayTitle}
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <label className="inline-flex items-center gap-1 text-[10px] opacity-80">
              <span className="hidden sm:inline">
                {t.calendarRescheduleButton}:
              </span>
              <input
                type="date"
                aria-label={t.calendarRescheduleButton}
                data-testid={`calendar-reschedule-input-${task.id}`}
                value={task.dueDate}
                onChange={(e) => {
                  if (e.target.value) {
                    triggerReschedule(task.id, e.target.value);
                  }
                }}
                className="h-7 px-1.5 rounded-md bg-white/85 dark:bg-slate-950/85 border border-slate-300 dark:border-slate-700 text-[11px] font-mono text-slate-800 dark:text-slate-200 cursor-pointer"
              />
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1.5 text-[11px] font-mono opacity-85">
          {groupLabel && (
            <span className="inline-flex items-center gap-1 font-sans">
              <Layers className="w-3 h-3 opacity-75" />
              <span>{groupLabel}</span>
            </span>
          )}
          <span>
            {task.simpleCompletion
              ? task.status === 'completed'
                ? t.taskStatusDoneShort
                : t.taskStatusNotDoneShort
              : `${prog}%`}
          </span>
          <span>·</span>
          <span>{getPriorityLabel(task.priority, t)}</span>
          {task.dueTime && (
            <span className="inline-flex items-center gap-0.5">
              <Clock className="w-3 h-3" />
              {task.dueTime}
            </span>
          )}
          {task.pinned && <Pin className="w-3 h-3 text-amber-500" />}
          {task.recurrence && task.recurrence.frequency !== 'none' && (
            <span
              className="inline-flex items-center gap-1 text-violet-700 dark:text-violet-300 font-semibold"
              title={formatRecurrenceSummary(task.recurrence, t)}
            >
              <Repeat className="w-3 h-3" />
              <span>{formatRecurrenceSummary(task.recurrence, t)}</span>
            </span>
          )}
        </div>

        {task.tags && task.tags.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-2">
            {task.tags.map((tg) => (
              <span
                key={tg.id}
                className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                  TAG_PILL_STYLES[tg.color] || TAG_PILL_STYLES.blue
                }`}
              >
                {tg.label}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderAgendaDayRow = (
    day: AgendaDayGroup,
    allowJumpToMonth = false
  ) => (
    <div
      key={day.dateStr}
      data-testid={`calendar-day-${day.dateStr}`}
      className="flex flex-col sm:flex-row sm:items-start gap-3 sm:gap-5 p-4"
    >
      {/* Date Badge Column */}
      <div className="sm:w-32 shrink-0 flex sm:flex-col items-center sm:items-start justify-between sm:justify-start gap-2">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            disabled={!allowJumpToMonth}
            onClick={() => {
              if (!allowJumpToMonth) return;
              setAnchorDateStr(day.dateStr);
              setViewMode('month');
            }}
            className={`w-10 h-10 rounded-xl flex items-center justify-center text-base font-mono font-bold shrink-0 transition-colors ${
              day.isToday
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
            } ${allowJumpToMonth ? 'hover:bg-blue-600 hover:text-white cursor-pointer' : 'cursor-default'}`}
          >
            {String(day.dayNumber).padStart(2, '0')}
          </button>
          <div className="leading-tight">
            <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
              {day.weekdayLabel}
              <span className="text-slate-400 font-normal"> · </span>
              {day.shortMonthLabel}
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
              {day.dateStr}
            </div>
          </div>
        </div>
        <span className="sm:mt-1 text-[11px] font-mono font-semibold text-slate-400 dark:text-slate-500">
          {day.entries.length}
        </span>
      </div>

      {/* Tasks scheduled on this day */}
      <div className="flex-1 min-w-0 space-y-2">
        {day.entries.map((entry) => renderAgendaOccurrenceRow(entry))}
      </div>
    </div>
  );

  const renderEmptyAgendaState = () => (
    <div
      data-testid="calendar-no-renewals-banner"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 sm:p-10 text-center space-y-3 shadow-xs"
    >
      <div className="w-11 h-11 rounded-2xl bg-violet-50 dark:bg-violet-950/50 border border-violet-200 dark:border-violet-800/70 text-violet-600 dark:text-violet-400 flex items-center justify-center mx-auto">
        <Repeat className="w-5 h-5" />
      </div>
      <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
        {showRenewingOnly
          ? t.calendarNoRenewingTasks
          : hasActiveScopeFilters
            ? t.noMatchingTasks
            : t.calendarNoTasksOnDay}
      </p>
      {(hasActiveScopeFilters || (showRenewingOnly && allMatchingTaskCount > 0)) && (
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          {showRenewingOnly && allMatchingTaskCount > 0 && (
            <button
              type="button"
              onClick={() => setShowRenewingOnly(false)}
              className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              {t.calendarAllTasksFilter} ({allMatchingTaskCount})
            </button>
          )}
          {hasActiveScopeFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{t.resetFilters}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );

  const activeGridCells = viewMode === 'month' ? monthCells : weekCells;

  return (
    <div
      data-testid="calendar-view"
      className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5"
    >
      {/* Top Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800/60 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
              <CalendarIcon className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
                {t.calendarTitle}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                {t.calendarSubtitle}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Year / Month / Week Period Toggle */}
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 p-0.5">
              <button
                type="button"
                data-testid="calendar-mode-year"
                onClick={() => setViewMode('year')}
                className={`h-8 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  viewMode === 'year'
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.calendarYearView}
              </button>
              <button
                type="button"
                data-testid="calendar-mode-month"
                onClick={() => setViewMode('month')}
                className={`h-8 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  viewMode === 'month'
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.calendarMonthView}
              </button>
              <button
                type="button"
                data-testid="calendar-mode-week"
                onClick={() => setViewMode('week')}
                className={`h-8 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  viewMode === 'week'
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.calendarWeekView}
              </button>
            </div>

            {/* Agenda View / Calendar Grid Toggle (applies to Year, Month & Week) */}
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 p-0.5">
              <button
                type="button"
                data-testid="calendar-agenda-on-btn"
                onClick={() => setIsAgendaView(true)}
                aria-pressed={isAgendaView}
                className={`h-8 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isAgendaView
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <List className="w-3.5 h-3.5 shrink-0" />
                <span>{t.calendarAgendaView}</span>
              </button>
              <button
                type="button"
                data-testid="calendar-agenda-off-btn"
                onClick={() => setIsAgendaView(false)}
                aria-pressed={!isAgendaView}
                className={`h-8 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  !isAgendaView
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                <span>{t.calendarGridView}</span>
              </button>
            </div>

            <button
              type="button"
              data-testid="calendar-export-pdf-btn"
              onClick={handleExportCalendarPdf}
              disabled={isExportingPdf}
              aria-label={t.exportPdfButton}
              title={t.exportPdfButton}
              className="h-8 xl:h-9 px-2.5 xl:px-3 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50"
            >
              <FileDown className="w-3.5 h-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
              <span className="hidden sm:inline">{t.exportPdfButton}</span>
            </button>

            <button
              type="button"
              data-testid="calendar-export-excel-btn"
              onClick={handleExportCalendarExcel}
              aria-label={t.exportExcelCsvButton}
              title={t.exportExcelCsvButton}
              className="h-8 xl:h-9 px-2.5 xl:px-3 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span className="hidden sm:inline">{t.exportExcelCsvButton}</span>
            </button>

            <button
              type="button"
              onClick={onOpenNewTaskModal}
              aria-label={t.newTaskButton}
              title={t.newTaskButton}
              className="h-8 w-8 xl:h-9 xl:w-auto xl:px-3.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 shadow-2xs transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xl:inline">{t.newTaskButton}</span>
            </button>
          </div>
        </div>

        {/* Navigation Bar, Renewing-Only Filter & Tag Filter */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800/80">
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="calendar-prev-btn"
              onClick={() => stepPeriod(-1)}
              className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4 rtl:rotate-180" />
            </button>
            <span
              data-testid="calendar-period-label"
              className="text-sm font-bold text-slate-900 dark:text-slate-100 min-w-[120px] sm:min-w-[140px] text-center"
            >
              {headerPeriodLabel}
            </span>
            <button
              type="button"
              data-testid="calendar-next-btn"
              onClick={() => stepPeriod(1)}
              className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4 rtl:rotate-180" />
            </button>
            <button
              type="button"
              data-testid="calendar-today-btn"
              onClick={handleJumpToday}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {t.calendarTodayButton}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Renewing Only (Default) vs All Tasks Segmented Filter */}
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 p-0.5">
              <button
                type="button"
                data-testid="calendar-renewing-only-btn"
                onClick={() => setShowRenewingOnly(true)}
                className={`h-7 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  showRenewingOnly
                    ? 'bg-white dark:bg-slate-800 text-violet-700 dark:text-violet-300 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Repeat className="w-3 h-3 shrink-0" />
                <span>{t.calendarRenewingOnlyFilter}</span>
                <span className="text-[10px] font-mono opacity-75">
                  ({renewingTaskCount})
                </span>
              </button>
              <button
                type="button"
                data-testid="calendar-all-tasks-btn"
                onClick={() => setShowRenewingOnly(false)}
                className={`h-7 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  !showRenewingOnly
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <span>{t.calendarAllTasksFilter}</span>
              </button>
            </div>

            {!isAgendaView && viewMode !== 'year' && (
              <span className="hidden md:inline text-[11px] text-slate-500 dark:text-slate-400">
                {t.calendarDragHint}
              </span>
            )}
          </div>
        </div>

        {/* Folder / List, Group, and Tag Filters */}
        {(folders.length > 0 || projects.length > 0 || allTags.length > 0) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
            {folders.length > 0 && (
              <div className="relative flex items-center min-w-0 lg:min-w-[185px] lg:max-w-[240px]">
                <Folder className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute start-2.5 shrink-0" />
                <select
                  data-testid="calendar-folder-filter"
                  aria-label={t.filesFilterAllLists}
                  value={effectiveFolderFilter}
                  onChange={(e) => handleFolderFilterChange(e.target.value)}
                  className="w-full h-8 ps-8 pe-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer truncate"
                >
                  <option value="ALL">
                    {t.filesFilterAllLists} ({baseTasksForCounts.length})
                  </option>
                  {folders.map((folder) => {
                    const label = resolveLocalizedText(
                      folder.name,
                      folder.localizedName,
                      lang
                    );
                    const count = folderTaskCounts.get(folder.id) || 0;
                    return (
                      <option key={folder.id} value={folder.id}>
                        {label} ({count})
                      </option>
                    );
                  })}
                </select>
              </div>
            )}

            {projects.length > 0 && (
              <div className="relative flex items-center min-w-0 lg:min-w-[195px] lg:max-w-[260px]">
                <Layers className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute start-2.5 shrink-0" />
                <select
                  data-testid="calendar-group-filter"
                  aria-label={t.filesFilterAllGroups}
                  value={effectiveProjectFilter}
                  onChange={(e) => setSelectedProjectFilter(e.target.value)}
                  className="w-full h-8 ps-8 pe-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer truncate"
                >
                  <option value="ALL">
                    {t.filesFilterAllGroups} ({folderScopedTaskCount})
                  </option>
                  {availableProjectsForFolder.map((project) => {
                    const label = resolveLocalizedText(
                      project.name,
                      project.localizedName,
                      lang
                    );
                    const parentFolderLabel =
                      effectiveFolderFilter === 'ALL'
                        ? folderNameById.get(project.folderId)
                        : undefined;
                    const count = projectTaskCounts.get(project.id) || 0;
                    return (
                      <option key={project.id} value={project.id}>
                        {parentFolderLabel ? `${label} · ${parentFolderLabel}` : label} ({count})
                      </option>
                    );
                  })}
                </select>
              </div>
            )}

            {allTags.length > 0 && (
              <div className="relative flex items-center min-w-0 lg:min-w-[155px] lg:max-w-[210px]">
                <Tag className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute start-2.5 shrink-0" />
                <select
                  data-testid="calendar-tag-filter"
                  aria-label={t.allTagsFilter}
                  value={selectedTagFilter}
                  onChange={(e) => setSelectedTagFilter(e.target.value)}
                  className="w-full h-8 ps-8 pe-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer truncate"
                >
                  <option value="ALL">{t.allTagsFilter}</option>
                  {allTags.map((tg) => (
                    <option key={tg.id} value={tg.label}>
                      {tg.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {hasActiveScopeFilters && (
              <button
                type="button"
                data-testid="calendar-clear-filters-btn"
                onClick={handleResetFilters}
                className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer sm:col-span-2 lg:col-span-1"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>{t.resetFilters}</span>
              </button>
            )}
          </div>
        )}

        {!isAgendaView && showRenewingOnly && totalVisibleOccurrences === 0 && (
          <div
            data-testid="calendar-no-renewals-banner"
            className="rounded-lg bg-violet-50/70 dark:bg-violet-950/30 border border-violet-200 dark:border-violet-800/60 px-3.5 py-2.5 text-xs text-violet-800 dark:text-violet-200 flex items-center gap-2"
          >
            <Repeat className="w-4 h-4 shrink-0 text-violet-600 dark:text-violet-400" />
            <span>{t.calendarNoRenewingTasks}</span>
          </div>
        )}

        {rescheduledToast && (
          <div
            data-testid="calendar-rescheduled-toast"
            className="rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 px-3 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200"
          >
            {rescheduledToast}
          </div>
        )}
      </div>

      {/* AGENDA MODE (Year, Month, or Week — ONLY active days shown) */}
      {isAgendaView ? (
        viewMode === 'year' ? (
          yearAgendaMonths.length === 0 ? (
            renderEmptyAgendaState()
          ) : (
            <div data-testid="calendar-year-agenda" className="space-y-4">
              {yearAgendaMonths.map((month) => (
                <section
                  key={month.monthZero}
                  data-testid={`calendar-year-month-${month.monthZero + 1}`}
                  className={`bg-white dark:bg-slate-900 border rounded-xl shadow-xs overflow-hidden ${
                    month.isCurrentMonthNow
                      ? 'border-blue-400 dark:border-blue-600 ring-1 ring-blue-500/20'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="px-4 py-3 bg-slate-50/90 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        const mm = String(month.monthZero + 1).padStart(2, '0');
                        setAnchorDateStr(`${parsedAnchor.year}-${mm}-01`);
                        setViewMode('month');
                      }}
                      className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 transition-colors cursor-pointer"
                    >
                      {month.monthName}{' '}
                      <span className="font-mono text-xs font-medium text-slate-400">
                        {parsedAnchor.year}
                      </span>
                    </button>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-50 dark:bg-violet-950/60 border border-violet-200 dark:border-violet-800/70 text-[11px] font-mono font-semibold text-violet-700 dark:text-violet-300">
                      <Repeat className="w-3 h-3" />
                      <span>
                        {month.totalEntries} {t.calendarRenewalsCountLabel}
                      </span>
                    </span>
                  </div>

                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {month.days.map((day) => renderAgendaDayRow(day, true))}
                  </div>
                </section>
              ))}
            </div>
          )
        ) : periodAgendaDays.length === 0 ? (
          renderEmptyAgendaState()
        ) : (
          <div
            data-testid={
              viewMode === 'month'
                ? 'calendar-month-agenda'
                : 'calendar-week-agenda'
            }
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs overflow-hidden divide-y divide-slate-200 dark:divide-slate-800"
          >
            {periodAgendaDays.map((day) => renderAgendaDayRow(day, false))}
          </div>
        )
      ) : viewMode === 'year' ? (
        /* CALENDAR GRID MODE — FULL 12-MONTH YEAR GRID */
        <div
          data-testid="calendar-year-grid"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4"
        >
          {yearGridMonths.map((month) => (
            <div
              key={month.monthZero}
              data-testid={`calendar-year-month-${month.monthZero + 1}`}
              className={`bg-white dark:bg-slate-900 border rounded-xl p-3.5 shadow-xs flex flex-col justify-between transition-colors ${
                month.isCurrentMonthNow
                  ? 'border-blue-400 dark:border-blue-600 ring-1 ring-blue-500/20'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      const mm = String(month.monthZero + 1).padStart(2, '0');
                      setAnchorDateStr(`${parsedAnchor.year}-${mm}-01`);
                      setViewMode('month');
                    }}
                    className="text-sm font-bold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 transition-colors cursor-pointer"
                  >
                    {month.monthName}
                  </button>
                  {month.entries.length > 0 && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-violet-50 dark:bg-violet-950/60 border border-violet-200 dark:border-violet-800/70 text-[10px] font-mono font-semibold text-violet-700 dark:text-violet-300">
                      <Repeat className="w-2.5 h-2.5" />
                      <span>
                        {month.entries.length} {t.calendarRenewalsCountLabel}
                      </span>
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-7 gap-0.5 mb-1">
                  {weekdayShortLabels.map((lbl, idx) => (
                    <div
                      key={idx}
                      className="text-center text-[10px] font-mono text-slate-400 dark:text-slate-500"
                    >
                      {lbl}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-0.5">
                  {month.cells.map((cell) => {
                    const dayEntries = cell.isCurrentMonth
                      ? occurrencesByDate.get(cell.dateStr) || []
                      : [];
                    const hasActual = dayEntries.some((e) => !e.isProjected);
                    const hasProjected = dayEntries.some((e) => e.isProjected);
                    const isToday = cell.dateStr === todayStr;

                    return (
                      <button
                        key={cell.dateStr}
                        type="button"
                        disabled={!cell.isCurrentMonth}
                        onClick={() => {
                          if (!cell.isCurrentMonth) return;
                          setAnchorDateStr(cell.dateStr);
                          setViewMode('month');
                        }}
                        title={
                          dayEntries.length > 0
                            ? dayEntries
                                .map((e) =>
                                  resolveLocalizedText(
                                    e.task.title,
                                    e.task.localizedTitle,
                                    lang
                                  )
                                )
                                .join(', ')
                            : undefined
                        }
                        className={`h-6 w-full rounded text-[11px] font-mono flex flex-col items-center justify-center relative transition-colors ${
                          !cell.isCurrentMonth
                            ? 'text-slate-300 dark:text-slate-700 cursor-default'
                            : hasActual
                              ? 'bg-blue-600 text-white font-bold hover:bg-blue-500 cursor-pointer'
                              : hasProjected
                                ? 'bg-violet-100 dark:bg-violet-950/70 text-violet-700 dark:text-violet-300 font-bold border border-dashed border-violet-400 dark:border-violet-600 hover:bg-violet-200/70 dark:hover:bg-violet-900/70 cursor-pointer'
                                : isToday
                                  ? 'ring-1 ring-blue-500 text-blue-600 dark:text-blue-400 font-bold hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer'
                                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer'
                        }`}
                      >
                        <span>{cell.dayNumber}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {month.entries.length > 0 && (
                <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-1">
                  {month.entries.slice(0, 3).map((entry) => {
                    const displayTitle = resolveLocalizedText(
                      entry.task.title,
                      entry.task.localizedTitle,
                      lang
                    );
                    const dayNum = entry.dateStr.slice(8, 10);
                    return (
                      <button
                        key={`${entry.task.id}-${entry.dateStr}`}
                        type="button"
                        onClick={() =>
                          onSelectNode({ type: 'task', id: entry.task.id })
                        }
                        className={`w-full flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] text-left rtl:text-right transition-colors cursor-pointer ${
                          entry.isProjected
                            ? 'bg-violet-50/70 dark:bg-violet-950/40 text-violet-800 dark:text-violet-200 border border-dashed border-violet-300 dark:border-violet-700/70 hover:bg-violet-100/70 dark:hover:bg-violet-900/50'
                            : 'bg-blue-50/80 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200 border border-blue-200/80 dark:border-blue-800/70 hover:bg-blue-100/80 dark:hover:bg-blue-900/50'
                        }`}
                      >
                        <span className="font-mono font-bold shrink-0 text-[10px] opacity-75">
                          {dayNum}
                        </span>
                        <span className="truncate flex-1 font-medium">
                          {displayTitle}
                        </span>
                        {entry.isProjected && (
                          <Repeat className="w-2.5 h-2.5 shrink-0 opacity-75" />
                        )}
                      </button>
                    );
                  })}
                  {month.entries.length > 3 && (
                    <button
                      type="button"
                      onClick={() => {
                        const mm = String(month.monthZero + 1).padStart(2, '0');
                        setAnchorDateStr(`${parsedAnchor.year}-${mm}-01`);
                        setViewMode('month');
                      }}
                      className="w-full text-center text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:underline pt-0.5 cursor-pointer"
                    >
                      +{month.entries.length - 3}
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        /* CALENDAR GRID MODE — FULL MONTH OR WEEK 7-COLUMN GRID WITH DRAG & DROP */
        <div
          data-testid={
            viewMode === 'month' ? 'calendar-month-grid' : 'calendar-week-grid'
          }
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs overflow-hidden"
        >
          <div className="hidden sm:grid grid-cols-7 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
            {weekdayLabels.map((label, idx) => (
              <div
                key={idx}
                className="py-2.5 px-2 text-center text-[11px] font-mono uppercase tracking-wider font-semibold text-slate-500 dark:text-slate-400"
              >
                {label}
              </div>
            ))}
          </div>

          <div
            className={`grid grid-cols-1 sm:grid-cols-7 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 ${
              viewMode === 'month' ? 'sm:grid-rows-6' : ''
            }`}
          >
            {activeGridCells.map((cell) => {
              const dayEntries = occurrencesByDate.get(cell.dateStr) || [];
              const isDropTarget = dragOverDateStr === cell.dateStr;

              return (
                <div
                  key={cell.dateStr}
                  data-testid={`calendar-day-${cell.dateStr}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverDateStr !== cell.dateStr) {
                      setDragOverDateStr(cell.dateStr);
                    }
                  }}
                  onDragLeave={() => {
                    if (dragOverDateStr === cell.dateStr) {
                      setDragOverDateStr(null);
                    }
                  }}
                  onDrop={(e) => handleDropOnDay(e, cell.dateStr)}
                  className={`min-h-[120px] p-2.5 transition-colors border-b border-slate-200 dark:border-slate-800 ${
                    isDropTarget
                      ? 'bg-blue-50/90 dark:bg-blue-950/60 ring-2 ring-inset ring-blue-500'
                      : cell.isCurrentMonth
                        ? 'bg-white dark:bg-slate-900'
                        : 'bg-slate-50/60 dark:bg-slate-950/50 opacity-75'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-1.5">
                      <span className="sm:hidden text-[11px] font-mono text-slate-400">
                        {weekdayLabels[cell.weekdayIndex]}
                      </span>
                      <span
                        className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-mono font-bold ${
                          dayEntries.length > 0
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {cell.dayNumber}
                      </span>
                    </div>
                    {dayEntries.length > 0 && (
                      <span className="text-[10px] font-mono font-semibold text-slate-400">
                        {dayEntries.length}
                      </span>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    {dayEntries.map((entry) => {
                      const { task, isProjected } = entry;
                      const prog = calculateTaskProgress(task);
                      const displayTitle = resolveLocalizedText(
                        task.title,
                        task.localizedTitle,
                        lang
                      );

                      if (isProjected) {
                        return (
                          <button
                            key={`${task.id}-${entry.dateStr}-proj`}
                            type="button"
                            data-testid={`calendar-projected-task-${task.id}-${entry.dateStr}`}
                            onClick={() =>
                              onSelectNode({ type: 'task', id: task.id })
                            }
                            className="w-full text-left rtl:text-right rounded-lg border border-dashed border-violet-300 dark:border-violet-700/80 bg-violet-50/60 dark:bg-violet-950/35 p-2 text-xs text-violet-900 dark:text-violet-200 hover:bg-violet-100/70 dark:hover:bg-violet-900/50 transition-colors cursor-pointer"
                          >
                            <div className="font-semibold line-clamp-2">
                              {displayTitle}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] font-mono text-violet-700 dark:text-violet-300">
                              <span className="inline-flex items-center gap-0.5 font-semibold">
                                <Repeat className="w-2.5 h-2.5" />
                                <span>{t.calendarProjectedBadge}</span>
                              </span>
                            </div>
                          </button>
                        );
                      }

                      return (
                        <div
                          key={`${task.id}-${entry.dateStr}`}
                          draggable
                          data-testid={`calendar-task-${task.id}`}
                          onDragStart={(e) => {
                            setDraggedTaskId(task.id);
                            e.dataTransfer.setData('text/plain', task.id);
                          }}
                          onDragEnd={() => {
                            setDraggedTaskId(null);
                            setDragOverDateStr(null);
                          }}
                          className={`group rounded-lg border p-2 text-xs transition-all cursor-grab active:cursor-grabbing shadow-2xs ${
                            PRIORITY_BADGE_STYLES[task.priority]
                          }`}
                        >
                          <div className="flex items-start justify-between gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                onSelectNode({ type: 'task', id: task.id })
                              }
                              className="font-semibold text-left rtl:text-right hover:underline line-clamp-2 flex-1 cursor-pointer"
                            >
                              {displayTitle}
                            </button>
                            <GripVertical className="w-3.5 h-3.5 opacity-50 shrink-0 mt-0.5" />
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[10px] font-mono opacity-85">
                            <span>
                              {task.simpleCompletion
                                ? task.status === 'completed'
                                  ? t.taskStatusDoneShort
                                  : t.taskStatusNotDoneShort
                                : `${prog}%`}
                            </span>
                            <span>·</span>
                            <span>{getPriorityLabel(task.priority, t)}</span>
                            {task.dueTime && (
                              <span className="inline-flex items-center gap-0.5">
                                <Clock className="w-2.5 h-2.5" />
                                {task.dueTime}
                              </span>
                            )}
                            {task.pinned && (
                              <Pin className="w-2.5 h-2.5 text-amber-500" />
                            )}
                            {task.recurrence &&
                              task.recurrence.frequency !== 'none' && (
                                <span
                                  className="inline-flex items-center gap-0.5 text-violet-600 dark:text-violet-400 font-semibold"
                                  title={formatRecurrenceSummary(
                                    task.recurrence,
                                    t
                                  )}
                                >
                                  <Repeat className="w-2.5 h-2.5" />
                                  <span>
                                    {formatRecurrenceSummary(
                                      task.recurrence,
                                      t
                                    )}
                                  </span>
                                </span>
                              )}
                          </div>

                          {task.tags && task.tags.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1.5">
                              {task.tags.map((tg) => (
                                <span
                                  key={tg.id}
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-semibold border ${
                                    TAG_PILL_STYLES[tg.color] ||
                                    TAG_PILL_STYLES.blue
                                  }`}
                                >
                                  {tg.label}
                                </span>
                              ))}
                            </div>
                          )}

                          <div className="mt-1.5 pt-1.5 border-t border-current/10 flex items-center justify-between gap-1">
                            <span className="text-[10px] opacity-75">
                              {t.calendarRescheduleButton}:
                            </span>
                            <input
                              type="date"
                              aria-label={t.calendarRescheduleButton}
                              data-testid={`calendar-reschedule-input-${task.id}`}
                              value={task.dueDate}
                              onChange={(e) => {
                                if (e.target.value) {
                                  triggerReschedule(task.id, e.target.value);
                                }
                              }}
                              className="h-6 px-1.5 rounded bg-white/80 dark:bg-slate-950/80 border border-slate-300 dark:border-slate-700 text-[10px] font-mono text-slate-800 dark:text-slate-200"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
