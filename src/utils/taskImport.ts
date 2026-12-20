import {
  FolderItem,
  ProjectGroupItem,
  SelectedSidebarNode,
  SubTodoItem,
  TaskItem,
  TaskPriority,
  TaskStatus,
  TodoItem,
  WorkspaceState,
} from '../types/task';

export interface ImportedSubTodoDraft {
  title: string;
  completed: boolean;
}

export interface ImportedTodoDraft {
  title: string;
  completed: boolean;
  subTodos: ImportedSubTodoDraft[];
}

export interface ImportedTaskDraft {
  tempId: string;
  title: string;
  description: string;
  priority: TaskPriority;
  dueDate: string;
  dueTime?: string;
  status: TaskStatus;
  todos: ImportedTodoDraft[];
}

export interface ImportedGroupDraft {
  tempId: string;
  groupName: string;
  tasks: ImportedTaskDraft[];
}

export interface ExtractedImportPlan {
  suggestedFolderName: string;
  groups: ImportedGroupDraft[];
}

export type ImportDestinationMode =
  | 'create_folder_and_groups'
  | 'existing_folder_new_groups'
  | 'existing_group'
  | 'existing_task_subtasks';

export interface ApplyImportOptions {
  mode: ImportDestinationMode;
  selectedTaskIds: Set<string>;
  newFolderName?: string;
  groupNameOverrides?: Record<string, string>;
  targetFolderId?: string;
  targetProjectId?: string;
  targetTaskId?: string;
  simpleCompletion?: boolean;
}

export interface ApplyImportResult {
  state: WorkspaceState;
  importedCount: number;
  createdFolderId?: string;
  createdProjectIds: string[];
  updatedTaskId?: string;
  targetNode?: SelectedSidebarNode;
}

const VALID_PRIORITIES = new Set<TaskPriority>([
  'low',
  'medium',
  'high',
  'critical',
]);

const VALID_STATUSES = new Set<TaskStatus>([
  'todo',
  'in_progress',
  'review',
  'completed',
]);

function normalizeDigitsToAscii(input: string): string {
  return input
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

function normalizePriority(val: unknown): TaskPriority {
  if (typeof val !== 'string') return 'medium';
  const cleaned = val.trim().toLowerCase();
  if (VALID_PRIORITIES.has(cleaned as TaskPriority)) {
    return cleaned as TaskPriority;
  }
  if (
    cleaned.includes('crit') ||
    cleaned.includes('urgent') ||
    cleaned.includes('p0') ||
    cleaned.includes('p1') ||
    cleaned.includes('קריט') ||
    cleaned.includes('דחוף') ||
    cleaned.includes('חמור') ||
    cleaned.includes('حرج') ||
    cleaned.includes('عاجل') ||
    cleaned.includes('طارئ')
  ) {
    return 'critical';
  }
  if (
    cleaned.includes('high') ||
    cleaned.includes('important') ||
    cleaned.includes('p2') ||
    cleaned.includes('גבוה') ||
    cleaned.includes('חשוב') ||
    cleaned.includes('عال') ||
    cleaned.includes('مرتفع') ||
    cleaned.includes('مهم')
  ) {
    return 'high';
  }
  if (
    cleaned.includes('low') ||
    cleaned.includes('minor') ||
    cleaned.includes('p4') ||
    cleaned.includes('נמוכ') ||
    cleaned.includes('נמוך') ||
    cleaned.includes('منخفض') ||
    cleaned.includes('بسيط')
  ) {
    return 'low';
  }
  return 'medium';
}

function normalizeStatus(val: unknown): TaskStatus {
  if (typeof val !== 'string') return 'todo';
  const cleaned = val.trim().toLowerCase();
  if (VALID_STATUSES.has(cleaned as TaskStatus)) {
    return cleaned as TaskStatus;
  }
  if (
    cleaned === 'done' ||
    cleaned.includes('complet') ||
    cleaned.includes('finish') ||
    cleaned.includes('closed') ||
    cleaned.includes('בוצע') ||
    cleaned.includes('הושלם') ||
    cleaned.includes('סגור') ||
    cleaned.includes('טופל') ||
    cleaned.includes('مكتمل') ||
    cleaned.includes('منجز') ||
    cleaned === 'تم' ||
    cleaned.includes('تم التنفيذ')
  ) {
    return 'completed';
  }
  if (
    cleaned.includes('progress') ||
    cleaned.includes('ongoing') ||
    cleaned.includes('working') ||
    cleaned.includes('active') ||
    cleaned.includes('בביצוע') ||
    cleaned.includes('בתהליך') ||
    cleaned.includes('בעבודה') ||
    cleaned.includes('قيد التنفيذ') ||
    cleaned.includes('جاري')
  ) {
    return 'in_progress';
  }
  if (
    cleaned.includes('review') ||
    cleaned.includes('בדיקה') ||
    cleaned.includes('مراجعة')
  ) {
    return 'review';
  }
  return 'todo';
}

function isValidYmd(y: number, m: number, d: number): boolean {
  if (y < 1970 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function normalizeDateStr(val: unknown): string {
  if (typeof val !== 'string') return '';
  const trimmed = normalizeDigitsToAscii(val).trim();
  if (!trimmed) return '';

  // ISO YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD (optionally with time suffix)
  const isoMatch = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidYmd(y, m, d)) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // Regional DD/MM/YYYY, DD.MM.YYYY, DD-MM-YYYY (standard across Israel, Arab countries, and Europe)
  const dmyMatch = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmyMatch) {
    let first = Number(dmyMatch[1]);
    let second = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    // If second > 12 and first <= 12, treat as US MM/DD/YYYY
    if (second > 12 && first <= 12) {
      const tmp = first;
      first = second;
      second = tmp;
    }
    if (isValidYmd(year, second, first)) {
      return `${year}-${String(second).padStart(2, '0')}-${String(first).padStart(2, '0')}`;
    }
  }

  return '';
}

function normalizeTimeStr(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = normalizeDigitsToAscii(val).trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return undefined;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  return undefined;
}

function defaultDueDateStr(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Sanitizes and normalizes raw JSON returned by Gemini into a clean ExtractedImportPlan.
 */
export function normalizeExtractedImportPlan(
  raw: unknown,
  fallbackFolderName = 'Imported Tasks',
  fallbackGroupName = 'General'
): ExtractedImportPlan {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const suggestedFolderName =
    typeof obj.suggestedFolderName === 'string' &&
    obj.suggestedFolderName.trim()
      ? obj.suggestedFolderName.trim()
      : fallbackFolderName;

  const rawGroups = Array.isArray(obj.groups) ? obj.groups : [];
  const groups: ImportedGroupDraft[] = [];

  rawGroups.forEach((rawGroup, gIdx) => {
    if (!rawGroup || typeof rawGroup !== 'object') return;
    const gObj = rawGroup as Record<string, unknown>;
    const groupName =
      typeof gObj.groupName === 'string' && gObj.groupName.trim()
        ? gObj.groupName.trim()
        : `${fallbackGroupName} ${gIdx + 1}`;
    const rawTasks = Array.isArray(gObj.tasks) ? gObj.tasks : [];

    const tasks: ImportedTaskDraft[] = [];
    rawTasks.forEach((rawTask, tIdx) => {
      if (!rawTask || typeof rawTask !== 'object') return;
      const tObj = rawTask as Record<string, unknown>;
      const title = typeof tObj.title === 'string' ? tObj.title.trim() : '';
      if (!title) return;

      const rawTodos = Array.isArray(tObj.todos) ? tObj.todos : [];
      const todos: ImportedTodoDraft[] = [];
      rawTodos.forEach((rawTodo) => {
        if (!rawTodo || typeof rawTodo !== 'object') return;
        const tdObj = rawTodo as Record<string, unknown>;
        const tdTitle =
          typeof tdObj.title === 'string' ? tdObj.title.trim() : '';
        if (!tdTitle) return;
        const rawSubs = Array.isArray(tdObj.subTodos) ? tdObj.subTodos : [];
        const subTodos: ImportedSubTodoDraft[] = [];
        rawSubs.forEach((rawSub) => {
          if (!rawSub || typeof rawSub !== 'object') return;
          const sObj = rawSub as Record<string, unknown>;
          const sTitle =
            typeof sObj.title === 'string' ? sObj.title.trim() : '';
          if (!sTitle) return;
          subTodos.push({
            title: sTitle,
            completed: Boolean(sObj.completed),
          });
        });
        todos.push({
          title: tdTitle,
          completed: Boolean(tdObj.completed),
          subTodos,
        });
      });

      tasks.push({
        tempId: `imp-g${gIdx}-t${tIdx}`,
        title,
        description:
          typeof tObj.description === 'string' ? tObj.description.trim() : '',
        priority: normalizePriority(tObj.priority),
        dueDate: normalizeDateStr(tObj.dueDate),
        dueTime: normalizeTimeStr(tObj.dueTime),
        status: normalizeStatus(tObj.status),
        todos,
      });
    });

    if (tasks.length > 0) {
      groups.push({
        tempId: `imp-group-${gIdx}`,
        groupName,
        tasks,
      });
    }
  });

  return {
    suggestedFolderName,
    groups,
  };
}

/**
 * Pure helper to determine file sourceType from a filename/mimeType.
 */
export function detectImportFileSourceType(
  fileName: string,
  mimeType = ''
): 'pdf' | 'excel' | 'text' {
  const lower = fileName.toLowerCase();
  const lowerMime = mimeType.toLowerCase();
  if (lower.endsWith('.pdf') || lowerMime === 'application/pdf') {
    return 'pdf';
  }
  if (
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.xlsm') ||
    lower.endsWith('.xlsb') ||
    lower.endsWith('.csv') ||
    lower.endsWith('.tsv') ||
    lower.endsWith('.ods') ||
    lowerMime.includes('spreadsheet') ||
    lowerMime.includes('excel') ||
    lowerMime === 'text/csv' ||
    lowerMime === 'text/tab-separated-values'
  ) {
    return 'excel';
  }
  return 'text';
}

function buildTaskItemFromDraft(
  draft: ImportedTaskDraft,
  folderId: string,
  projectId: string,
  projectLabel: string,
  nowIso: string,
  uidPrefix: string,
  simpleCompletion: boolean
): TaskItem {
  const todos: TodoItem[] = simpleCompletion
    ? []
    : draft.todos.map((td, idx) => {
        const todoId = `${uidPrefix}-td-${idx}`;
        return {
          id: todoId,
          title: td.title,
          completed: draft.status === 'completed' ? true : td.completed,
          createdAt: nowIso,
          subTodos: td.subTodos.map((st, sIdx): SubTodoItem => ({
            id: `${todoId}-st-${sIdx}`,
            todoId,
            title: st.title,
            completed: draft.status === 'completed' ? true : st.completed,
            createdAt: nowIso,
          })),
        };
      });

  return {
    id: uidPrefix,
    folderId,
    projectId,
    title: draft.title,
    description: draft.description,
    project: projectLabel,
    status: draft.status,
    priority: draft.priority,
    manualProgress: draft.status === 'completed' ? 100 : 0,
    simpleCompletion: simpleCompletion || undefined,
    dueDate: draft.dueDate || defaultDueDateStr(),
    dueTime: draft.dueTime,
    createdAt: nowIso,
    updatedAt: nowIso,
    todos,
    updates: [],
    attachments: [],
    tags: [],
  };
}

/**
 * Pure function that commits selected extracted tasks into the workspace
 * according to the user's chosen destination mode:
 * - create_folder_and_groups: creates a new Folder/List + new Groups + tasks
 * - existing_folder_new_groups: creates new Groups inside an existing Folder/List + tasks
 * - existing_group: appends tasks directly into an existing Folder/List -> Group
 * - existing_task_subtasks: appends selected items as checklist subtasks (and nested sub-todos) into an existing Task
 */
export function applyExtractedTasksToWorkspace(
  workspace: WorkspaceState,
  plan: ExtractedImportPlan,
  options: ApplyImportOptions,
  nowIso = new Date().toISOString()
): ApplyImportResult {
  const stamp = Date.now();
  const simpleCompletion = Boolean(options.simpleCompletion);

  const selectedGroups = plan.groups
    .map((group) => ({
      ...group,
      groupName:
        options.groupNameOverrides?.[group.tempId]?.trim() || group.groupName,
      tasks: group.tasks.filter((t) => options.selectedTaskIds.has(t.tempId)),
    }))
    .filter((g) => g.tasks.length > 0);

  if (selectedGroups.length === 0) {
    return {
      state: workspace,
      importedCount: 0,
      createdProjectIds: [],
    };
  }

  // MODE 4: Add all selected items as checklist subtasks to an existing Task
  if (options.mode === 'existing_task_subtasks') {
    const targetTask = workspace.tasks.find(
      (tsk) => tsk.id === options.targetTaskId
    );
    if (!targetTask) {
      return {
        state: workspace,
        importedCount: 0,
        createdProjectIds: [],
      };
    }

    const newTodos: TodoItem[] = [];
    let counter = 0;
    for (const grp of selectedGroups) {
      for (const draft of grp.tasks) {
        const todoId = `td-imp-${stamp}-${counter}`;
        const subTodos: SubTodoItem[] = [];
        let subIdx = 0;
        for (const td of draft.todos) {
          subTodos.push({
            id: `st-imp-${stamp}-${counter}-${subIdx++}`,
            todoId,
            title: td.title,
            completed: td.completed,
            createdAt: nowIso,
          });
          for (const nested of td.subTodos) {
            subTodos.push({
              id: `st-imp-${stamp}-${counter}-${subIdx++}`,
              todoId,
              title: nested.title,
              completed: nested.completed,
              createdAt: nowIso,
            });
          }
        }
        const combinedTitle = draft.description
          ? `${draft.title} — ${draft.description}`
          : draft.title;
        newTodos.push({
          id: todoId,
          title: combinedTitle,
          completed: draft.status === 'completed',
          createdAt: nowIso,
          subTodos,
        });
        counter++;
      }
    }

    const nextTasks = workspace.tasks.map((tsk) => {
      if (tsk.id !== targetTask.id) return tsk;
      const mergedTodos = [...tsk.todos, ...newTodos];
      const allDone =
        mergedTodos.length > 0 && mergedTodos.every((td) => td.completed);
      return {
        ...tsk,
        simpleCompletion: false,
        todos: mergedTodos,
        status: allDone
          ? ('completed' as TaskStatus)
          : tsk.status === 'completed'
          ? ('in_progress' as TaskStatus)
          : tsk.status,
        updatedAt: nowIso,
      };
    });

    return {
      state: {
        ...workspace,
        tasks: nextTasks,
      },
      importedCount: newTodos.length,
      createdProjectIds: [],
      updatedTaskId: targetTask.id,
      targetNode: { type: 'task', id: targetTask.id },
    };
  }

  // MODE 3: Add directly to an existing Group (no new folder or group created)
  if (options.mode === 'existing_group') {
    const targetProject = workspace.projects.find(
      (p) => p.id === options.targetProjectId
    );
    if (!targetProject) {
      return {
        state: workspace,
        importedCount: 0,
        createdProjectIds: [],
      };
    }

    const createdTasks: TaskItem[] = [];
    let counter = 0;
    for (const grp of selectedGroups) {
      for (const draft of grp.tasks) {
        createdTasks.push(
          buildTaskItemFromDraft(
            draft,
            targetProject.folderId,
            targetProject.id,
            targetProject.name,
            nowIso,
            `tsk-imp-${stamp}-${counter++}`,
            simpleCompletion
          )
        );
      }
    }

    return {
      state: {
        ...workspace,
        tasks: [...workspace.tasks, ...createdTasks],
      },
      importedCount: createdTasks.length,
      createdProjectIds: [],
      targetNode: { type: 'project', id: targetProject.id },
    };
  }

  // MODE 1 & MODE 2: Create new Groups inside either a brand-new Folder or an existing Folder
  const nextFolders = [...workspace.folders];
  let resolvedFolderId = options.targetFolderId || '';
  let createdFolderId: string | undefined;

  if (
    options.mode === 'create_folder_and_groups' ||
    !nextFolders.some((f) => f.id === resolvedFolderId)
  ) {
    const folderId = `fld-imp-${stamp}`;
    const folderName =
      options.newFolderName?.trim() ||
      plan.suggestedFolderName ||
      'Imported Tasks';
    const newFolder: FolderItem = {
      id: folderId,
      name: folderName,
      createdAt: nowIso,
    };
    nextFolders.push(newFolder);
    resolvedFolderId = folderId;
    createdFolderId = folderId;
  }

  const createdProjects: ProjectGroupItem[] = [];
  const createdTasks: TaskItem[] = [];
  let taskCounter = 0;

  selectedGroups.forEach((grp, gIdx) => {
    const projectId = `prj-imp-${stamp}-${gIdx}`;
    const newProject: ProjectGroupItem = {
      id: projectId,
      folderId: resolvedFolderId,
      name: grp.groupName,
      description: '',
      createdAt: nowIso,
    };
    createdProjects.push(newProject);

    for (const draft of grp.tasks) {
      createdTasks.push(
        buildTaskItemFromDraft(
          draft,
          resolvedFolderId,
          projectId,
          grp.groupName,
          nowIso,
          `tsk-imp-${stamp}-${taskCounter++}`,
          simpleCompletion
        )
      );
    }
  });

  const targetNode: SelectedSidebarNode =
    createdProjects.length === 1
      ? { type: 'project', id: createdProjects[0].id }
      : { type: 'folder', id: resolvedFolderId };

  return {
    state: {
      ...workspace,
      folders: nextFolders,
      projects: [...workspace.projects, ...createdProjects],
      tasks: [...workspace.tasks, ...createdTasks],
    },
    importedCount: createdTasks.length,
    createdFolderId,
    createdProjectIds: createdProjects.map((p) => p.id),
    targetNode,
  };
}
