import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addAttachmentToTask,
  addPhotoToTodoInTask,
  addPhotoToUpdateInTask,
  addTodoToTask,
  addUpdateToTask,
  annotatePhotoInTask,
  buildAttachmentFolderTreeOptions,
  calculateTaskProgress,
  classifyFileCategory,
  collectTaskArchivedFiles,
  collectWorkspaceFilesAndFolders,
  computeProjectMetrics,
  createAttachmentFolderInTask,
  createFolder,
  createProject,
  decodeDataUrlTextPreview,
  deleteAttachmentFolderInTask,
  deleteRenewalArchiveEntry,
  duplicateFolder,
  duplicateProject,
  duplicateTask,
  editAttachmentInTask,
  editTodoInTask,
  editUpdateInTask,
  ensureCompletedTaskFilesSubfolder,
  filterTasksForPdfExport,
  filterWorkspaceFiles,
  formatFileSize,
  getAttachmentFolderDescendantIds,
  getAttachmentFolderPath,
  getTaskCalendarDatesInRange,
  isRecurringTask,
  moveAttachmentToFolderInTask,
  moveSelectedTasks,
  removeFolder,
  removePhotoFromTodoInTask,
  removePhotoFromUpdateInTask,
  removeProject,
  removeTodoFromTask,
  renameAttachmentFolderInTask,
  reorderFolders,
  reorderProjects,
  reorderTasks,
  reorderTodosInTask,
  resolveFilePreviewKind,
  searchWorkspace,
  sortWorkspaceFiles,
  toggleTaskDone,
  toggleTodoInTask,
  updateFolder,
  updateProject,
} from './taskLogic';
import {
  buildPdfFromJpegBytes,
  buildTaskPdfReportLines,
  computeThumbnailDrawRect,
  formatPdfBrandingMeta,
  hasPdfBranding,
} from './pdfExport';
import { TaskItem, WorkspaceState } from '../types/task';
import { TRANSLATIONS } from '../i18n/translations';
import {
  getDefaultWorkspaceState,
  loadPdfBranding,
  savePdfBranding,
} from './offlineStorage';
import {
  computeLocalStorageHealth,
  incrementEditsSinceBackup,
  loadBackupHealth,
  mergeWorkspaces,
  parseAndInspectBackupJson,
  recordManualBackup,
  stripMediaForLiteBackup,
} from './backupTools';

const makeMockTask = (overrides: Partial<TaskItem> = {}): TaskItem => ({
  id: 'task-1',
  folderId: 'fld-1',
  projectId: 'prj-1',
  title: 'Implement Offline Hive Sync Layer',
  description: 'Configure local persistence and automatic conflict resolution.',
  project: 'Mobile Core',
  priority: 'high',
  status: 'in_progress',
  dueDate: '2026-11-15',
  manualProgress: 0,
  todos: [
    { id: 't1', title: 'Define TaskAdapter schema', completed: true, createdAt: '2026-11-08T09:00:00Z' },
    { id: 't2', title: 'Write local box hydration service', completed: false, createdAt: '2026-11-08T10:00:00Z' },
  ],
  updates: [
    {
      id: 'u1',
      content: 'Benchmark passed',
      timestamp: '2026-11-10T09:00',
      author: 'Saleh',
      milestoneTag: 'QA-Verified',
    },
  ],
  attachments: [],
  createdAt: '2026-11-08T09:00:00Z',
  updatedAt: '2026-11-08T09:00:00Z',
  ...overrides,
});

test('calculateTaskProgress computes exact percentage from nested to-dos', () => {
  const task = makeMockTask();
  assert.equal(calculateTaskProgress(task), 50);

  const toggled = toggleTodoInTask(task, 't2');
  assert.equal(calculateTaskProgress(toggled), 100);
  assert.equal(toggled.status, 'completed');
});

test('addTodoToTask, editTodoInTask, and removeTodoFromTask update checklist accurately', () => {
  const task = makeMockTask({
    todos: [
      { id: 't1', title: 'Step 1', completed: true, createdAt: '2026-11-08T09:00:00Z' },
    ],
    status: 'completed',
  });
  assert.equal(calculateTaskProgress(task), 100);

  const withSecond = addTodoToTask(task, 'Step 2');
  assert.equal(withSecond.todos.length, 2);
  assert.equal(calculateTaskProgress(withSecond), 50);

  const editedSecond = editTodoInTask(withSecond, withSecond.todos[1].id, 'Step 2 Renamed');
  assert.equal(editedSecond.todos[1].title, 'Step 2 Renamed');

  const removedSecond = removeTodoFromTask(editedSecond, editedSecond.todos[1].id);
  assert.equal(calculateTaskProgress(removedSecond), 100);
  assert.equal(removedSecond.status, 'completed');
});

test('addUpdateToTask and editUpdateInTask manage timestamped updates', () => {
  let task = makeMockTask({ updates: [] });
  task = addUpdateToTask(task, {
    content: 'Initial architecture review passed.',
    timestamp: '2026-11-09T14:30',
    author: 'Maya Lin',
  });
  task = editUpdateInTask(task, task.updates[0].id, {
    content: 'Architecture review approved with offline sync.',
    timestamp: '2026-11-10T10:00',
  });

  assert.equal(task.updates.length, 1);
  assert.equal(task.updates[0].content, 'Architecture review approved with offline sync.');
  assert.equal(task.updates[0].timestamp, '2026-11-10T10:00');
});

test('Folder and Project hierarchy CRUD operations cascade cleanly', () => {
  let state: WorkspaceState = {
    folders: [],
    projects: [],
    tasks: [],
  };

  const folderRes = createFolder(state, 'Engineering');
  state = folderRes.state;
  const folderId = folderRes.createdFolder!.id;
  assert.equal(state.folders.length, 1);

  state = updateFolder(state, folderId, 'Core Engineering');
  assert.equal(state.folders[0].name, 'Core Engineering');

  const projRes = createProject(state, folderId, 'Mobile V2', 'Cross-platform release');
  state = projRes.state;
  const projectId = projRes.createdProject!.id;
  assert.equal(state.projects.length, 1);

  state.tasks.push(makeMockTask({ folderId, projectId, project: 'Mobile V2' }));
  state = updateProject(state, projectId, { name: 'Mobile V3' });
  assert.equal(state.projects[0].name, 'Mobile V3');
  assert.equal(state.tasks[0].project, 'Mobile V3');

  state = removeProject(state, projectId);
  assert.equal(state.projects.length, 0);
  assert.equal(state.tasks.length, 0);

  state = removeFolder(state, folderId);
  assert.equal(state.folders.length, 0);
});

test('searchWorkspace matches folders, projects, tasks, and milestone tags across languages', () => {
  const defaultState = getDefaultWorkspaceState();
  const folderMatches = searchWorkspace(defaultState, 'Engineering', 'en');
  assert.equal(folderMatches.some((r) => r.type === 'folder'), true);

  const arabicMatches = searchWorkspace(defaultState, 'المستشعر', 'ar');
  assert.equal(arabicMatches.length > 0, true);

  const tagMatches = searchWorkspace(defaultState, 'Verified', 'en');
  assert.equal(tagMatches.some((r) => r.type === 'task'), true);
});

test('buildPdfFromJpegBytes and computeThumbnailDrawRect generate valid PDF and aspect-fit bounds', () => {
  const dummyJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const pdfBytes = buildPdfFromJpegBytes(dummyJpeg, 800, 1200);
  const text = new TextDecoder().decode(pdfBytes);
  assert.equal(text.startsWith('%PDF-1.4'), true);
  assert.equal(text.trimEnd().endsWith('%%EOF'), true);

  const rect = computeThumbnailDrawRect(1600, 800, 10, 20, 400, 300);
  assert.equal(rect.width, 400);
  assert.equal(rect.height, 200);
  assert.equal(rect.x, 10);
  assert.equal(rect.y, 70);
});

test('photos on To-Dos, Task Updates, and Attachments support adding, deleting, and cross-section annotation', () => {
  let task = makeMockTask();

  // 1. Add photo to To-Do item t1 and annotate it
  task = addPhotoToTodoInTask(task, 't1', {
    name: 'todo_snap.jpg',
    type: 'photo',
    mimeType: 'image/jpeg',
    sizeBytes: 120000,
    url: 'data:image/jpeg;base64,OLD',
    caption: 'Initial todo photo',
  });
  const todoPhotoId = task.todos[0].photos![0].id;
  task = annotatePhotoInTask(
    task,
    { section: 'todo', parentId: 't1', photoId: todoPhotoId },
    'data:image/jpeg;base64,ANNOTATED_TODO',
    'Annotated todo photo'
  );
  assert.equal(task.todos[0].photos![0].url, 'data:image/jpeg;base64,ANNOTATED_TODO');
  assert.equal(task.todos[0].photos![0].caption, 'Annotated todo photo');
  assert.equal(Boolean(task.todos[0].photos![0].annotatedAt), true);

  // 2. Add photo to Task Update u1 and annotate it
  task = addPhotoToUpdateInTask(task, 'u1', {
    name: 'update_snap.jpg',
    type: 'photo',
    mimeType: 'image/jpeg',
    sizeBytes: 240000,
    url: 'data:image/jpeg;base64,OLD_UPD',
    caption: 'Initial update photo',
  });
  const updPhotoId = task.updates[0].photos![0].id;
  task = annotatePhotoInTask(
    task,
    { section: 'update', parentId: 'u1', photoId: updPhotoId },
    'data:image/jpeg;base64,ANNOTATED_UPD',
    'Annotated update photo'
  );
  assert.equal(task.updates[0].photos![0].url, 'data:image/jpeg;base64,ANNOTATED_UPD');
  assert.equal(task.updates[0].photos![0].caption, 'Annotated update photo');

  // 3. Add photo to Task Attachments and annotate it
  task = addAttachmentToTask(task, {
    name: 'wireframe.jpg',
    type: 'photo',
    mimeType: 'image/jpeg',
    sizeBytes: 512000,
    url: '/src/assets/images/sample.jpg',
    caption: 'Draft 1',
  });
  const attPhotoId = task.attachments[0].id;
  task = annotatePhotoInTask(
    task,
    { section: 'attachment', photoId: attPhotoId },
    'data:image/jpeg;base64,ANNOTATED_ATT',
    'Annotated attachment photo'
  );
  assert.equal(task.attachments[0].url, 'data:image/jpeg;base64,ANNOTATED_ATT');

  // 4. Verify computeProjectMetrics counts all 3 photos
  const metrics = computeProjectMetrics([task], '2026-11-10');
  assert.equal(metrics.totalPhotos, 3);

  // 5. Remove photos from To-Do and Update
  task = removePhotoFromTodoInTask(task, 't1', todoPhotoId);
  task = removePhotoFromUpdateInTask(task, 'u1', updPhotoId);
  assert.equal(task.todos[0].photos!.length, 0);
  assert.equal(task.updates[0].photos!.length, 0);

  task = editAttachmentInTask(task, attPhotoId, {
    name: 'wireframe_v2.jpg',
    caption: 'Updated caption',
  });
  assert.equal(task.attachments[0].name, 'wireframe_v2.jpg');
  assert.equal(formatFileSize(1048576), '1.00 MB');

  const enKeys = Object.keys(TRANSLATIONS.en).sort();
  const arKeys = Object.keys(TRANSLATIONS.ar).sort();
  const heKeys = Object.keys(TRANSLATIONS.he).sort();
  assert.deepEqual(enKeys, arKeys);
  assert.deepEqual(enKeys, heKeys);
});

test('loadSavedLanguage, saveLanguage, loadSavedTheme, and saveTheme persist settings in localStorage', async () => {
  const store = new Map<string, string>();
  const mockWindow = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => {
        store.set(key, val);
      },
    },
  };
  (globalThis as unknown as { window: typeof mockWindow }).window = mockWindow;

  const {
    loadSavedLanguage,
    saveLanguage,
    loadSavedTheme,
    saveTheme,
    LANG_STORAGE_KEY,
    THEME_STORAGE_KEY,
  } = await import('./offlineStorage.ts');

  assert.equal(loadSavedLanguage(), 'en');
  assert.equal(loadSavedTheme(), false);

  saveLanguage('ar');
  saveTheme(true);

  assert.equal(store.get(LANG_STORAGE_KEY), 'ar');
  assert.equal(store.get(THEME_STORAGE_KEY), 'dark');
  assert.equal(loadSavedLanguage(), 'ar');
  assert.equal(loadSavedTheme(), true);

  saveLanguage('he');
  saveTheme(false);

  assert.equal(loadSavedLanguage(), 'he');
  assert.equal(loadSavedTheme(), false);
});

test('sub-todos can be added, toggled, edited, and removed from a todo item', async () => {
  const {
    addTodoToTask,
    addSubTodoToTask,
    toggleSubTodoInTask,
    editSubTodoInTask,
    removeSubTodoFromTask,
    calculateTaskProgress,
  } = await import('./taskLogic.ts');
  const { TaskItem } = await import('../types/task.ts') as unknown as { TaskItem: any };

  let task: any = {
    id: 'tsk-sub-test',
    title: 'Sub-todo test task',
    description: 'Testing sub-todos',
    project: 'Test Project',
    priority: 'high',
    status: 'todo',
    dueDate: '2026-11-20',
    manualProgress: 0,
    todos: [],
    updates: [],
    attachments: [],
    createdAt: '2026-11-12T00:00:00.000Z',
    updatedAt: '2026-11-12T00:00:00.000Z',
  };

  // 1. Add todo
  task = addTodoToTask(task, 'Main Step 1');
  assert.equal(task.todos.length, 1);
  const todoId = task.todos[0].id;
  assert.equal(calculateTaskProgress(task), 0);

  // 2. Add sub-todos
  task = addSubTodoToTask(task, todoId, 'Sub Step A');
  task = addSubTodoToTask(task, todoId, 'Sub Step B');
  assert.equal(task.todos[0].subTodos?.length, 2);
  assert.equal(calculateTaskProgress(task), 0);

  // 3. Toggle first sub-todo
  const subAId = task.todos[0].subTodos![0].id;
  const subBId = task.todos[0].subTodos![1].id;
  task = toggleSubTodoInTask(task, todoId, subAId);
  assert.equal(task.todos[0].subTodos![0].completed, true);
  assert.equal(task.todos[0].completed, false); // Not all sub-todos are completed yet
  assert.equal(calculateTaskProgress(task), 50);

  // 4. Edit sub-todo
  task = editSubTodoInTask(task, todoId, subBId, 'Sub Step B Updated');
  assert.equal(task.todos[0].subTodos![1].title, 'Sub Step B Updated');

  // 5. Toggle second sub-todo -> parent completes
  task = toggleSubTodoInTask(task, todoId, subBId);
  assert.equal(task.todos[0].completed, true);
  assert.equal(calculateTaskProgress(task), 100);

  // 6. Remove sub-todo
  task = removeSubTodoFromTask(task, todoId, subBId);
  assert.equal(task.todos[0].subTodos?.length, 1);
  assert.equal(calculateTaskProgress(task), 100);
});

test('app password defaults to S@120687h, verifies accurately, updates in localStorage, and manages session lock', async () => {
  const localStore = new Map<string, string>();
  const sessionStore = new Map<string, string>();
  const mockWindow = {
    localStorage: {
      getItem: (key: string) => localStore.get(key) ?? null,
      setItem: (key: string, val: string) => {
        localStore.set(key, val);
      },
    },
    sessionStorage: {
      getItem: (key: string) => sessionStore.get(key) ?? null,
      setItem: (key: string, val: string) => {
        sessionStore.set(key, val);
      },
      removeItem: (key: string) => {
        sessionStore.delete(key);
      },
    },
  };
  (globalThis as unknown as { window: typeof mockWindow }).window = mockWindow;

  const {
    DEFAULT_APP_PASSWORD,
    loadAppPassword,
    saveAppPassword,
    verifyAppPassword,
    isSessionUnlocked,
    setSessionUnlocked,
  } = await import('./offlineStorage.ts');

  assert.equal(DEFAULT_APP_PASSWORD, 'S@120687h');
  assert.equal(loadAppPassword(), 'S@120687h');
  assert.equal(verifyAppPassword('S@120687h'), true);
  assert.equal(verifyAppPassword('wrong'), false);
  assert.equal(isSessionUnlocked(), false);

  setSessionUnlocked(true);
  assert.equal(isSessionUnlocked(), true);

  setSessionUnlocked(false);
  assert.equal(isSessionUnlocked(), false);

  assert.equal(saveAppPassword('MySecret99'), true);
  assert.equal(loadAppPassword(), 'MySecret99');
  assert.equal(verifyAppPassword('S@120687h'), false);
  assert.equal(verifyAppPassword('MySecret99'), true);
});

test('trash system moves folders, projects, tasks, todos, sub-todos, updates, and attachments to trash and restores them accurately', async () => {
  const {
    moveFolderToTrash,
    moveProjectToTrash,
    moveTaskToTrash,
    moveTodoToTrash,
    moveSubTodoToTrash,
    moveUpdateToTrash,
    moveAttachmentToTrash,
    restoreTrashItem,
    deleteTrashItemPermanently,
    emptyTrash,
    addSubTodoToTask,
    addAttachmentToTask,
  } = await import('./taskLogic.ts');

  let task = makeMockTask();
  task = addSubTodoToTask(task, 't1', 'Nested sub-step 1');
  task = addAttachmentToTask(task, {
    name: 'spec.pdf',
    type: 'file',
    mimeType: 'application/pdf',
    sizeBytes: 2048,
    url: 'data:application/pdf;base64,AA',
  });
  const subId = task.todos[0].subTodos![0].id;
  const attId = task.attachments[0].id;

  let state: WorkspaceState = {
    folders: [{ id: 'fld-1', name: 'Engineering', createdAt: '2026-11-01T00:00:00Z' }],
    projects: [
      {
        id: 'prj-1',
        folderId: 'fld-1',
        name: 'Mobile Core',
        description: 'Core project',
        createdAt: '2026-11-01T00:00:00Z',
      },
    ],
    tasks: [task],
    trash: [],
    notifications: [],
  };

  // 1. Move sub-todo to trash & restore
  state = moveSubTodoToTrash(state, 'task-1', 't1', subId);
  assert.equal(state.tasks[0].todos[0].subTodos?.length, 0);
  assert.equal(state.trash?.length, 1);
  assert.equal(state.trash![0].itemType, 'subtodo');
  state = restoreTrashItem(state, state.trash![0].id);
  assert.equal(state.tasks[0].todos[0].subTodos?.length, 1);
  assert.equal(state.trash?.length, 0);

  // 2. Move todo to trash & restore
  state = moveTodoToTrash(state, 'task-1', 't2');
  assert.equal(state.tasks[0].todos.length, 1);
  assert.equal(state.trash?.length, 1);
  state = restoreTrashItem(state, state.trash![0].id);
  assert.equal(state.tasks[0].todos.length, 2);

  // 3. Move update to trash & restore
  state = moveUpdateToTrash(state, 'task-1', 'u1');
  assert.equal(state.tasks[0].updates.length, 0);
  state = restoreTrashItem(state, state.trash![0].id);
  assert.equal(state.tasks[0].updates.length, 1);

  // 4. Move attachment to trash & restore
  state = moveAttachmentToTrash(state, 'task-1', 'attachment', attId);
  assert.equal(state.tasks[0].attachments.length, 0);
  state = restoreTrashItem(state, state.trash![0].id);
  assert.equal(state.tasks[0].attachments.length, 1);

  // 5. Move task to trash & restore
  state = moveTaskToTrash(state, 'task-1');
  assert.equal(state.tasks.length, 0);
  state = restoreTrashItem(state, state.trash![0].id);
  assert.equal(state.tasks.length, 1);

  // 6. Move project to trash & restore
  state = moveProjectToTrash(state, 'prj-1');
  assert.equal(state.projects.length, 0);
  assert.equal(state.tasks.length, 0);
  state = restoreTrashItem(state, state.trash![0].id);
  assert.equal(state.projects.length, 1);
  assert.equal(state.tasks.length, 1);

  // 7. Move folder to trash & restore
  state = moveFolderToTrash(state, 'fld-1');
  assert.equal(state.folders.length, 0);
  assert.equal(state.projects.length, 0);
  assert.equal(state.tasks.length, 0);
  state = restoreTrashItem(state, state.trash![0].id);
  assert.equal(state.folders.length, 1);
  assert.equal(state.projects.length, 1);
  assert.equal(state.tasks.length, 1);

  // 8. Permanent delete & empty trash
  state = moveTaskToTrash(state, 'task-1');
  const trashId = state.trash![0].id;
  state = deleteTrashItemPermanently(state, trashId);
  assert.equal(state.trash?.length, 0);

  state = moveFolderToTrash(state, 'fld-1');
  assert.equal(state.trash?.length, 1);
  state = emptyTrash(state);
  assert.equal(state.trash?.length, 0);
});

test('notification system logs updates, deduplicates due date and time reminders, and marks read', async () => {
  const {
    appendNotification,
    generateDueTaskReminders,
    markNotificationRead,
    markAllNotificationsRead,
    clearAllNotifications,
  } = await import('./taskLogic.ts');

  const overdueTask = makeMockTask({
    id: 'tsk-overdue',
    title: 'Overdue Task',
    dueDate: '2026-11-10',
    dueTime: '09:00',
    status: 'in_progress',
  });
  const dueTodayTask = makeMockTask({
    id: 'tsk-today',
    title: 'Due Today Task',
    dueDate: '2026-11-14',
    dueTime: '18:00',
    status: 'todo',
  });

  let state: WorkspaceState = {
    folders: [],
    projects: [],
    tasks: [overdueTask, dueTodayTask],
    trash: [],
    notifications: [],
  };

  // Reference time: 2026-11-14 10:00 local
  const refDate = new Date(2026, 10, 14, 10, 0, 0);
  state = generateDueTaskReminders(state, refDate);
  assert.equal(state.notifications?.length, 2);
  assert.equal(state.notifications!.every((n) => n.category === 'reminder'), true);

  // Deduplication check: running again on same date does not duplicate reminders
  state = generateDueTaskReminders(state, refDate);
  assert.equal(state.notifications?.length, 2);

  // Append an activity update notification
  state = appendNotification(state, {
    category: 'update',
    section: 'update',
    title: 'Added Task Update',
    message: 'Completed sensor calibration',
  });
  assert.equal(state.notifications?.length, 3);
  assert.equal(state.notifications![0].read, false);

  state = markNotificationRead(state, state.notifications![0].id);
  assert.equal(state.notifications![0].read, true);

  state = markAllNotificationsRead(state);
  assert.equal(state.notifications!.every((n) => n.read), true);

  state = clearAllNotifications(state);
  assert.equal(state.notifications?.length, 0);
});

test('local folder auto-overwrite builds single-file payload for masar_workspace_autosave.json', async () => {
  const localStore = new Map<string, string>();
  (globalThis as unknown as { window: any }).window = {
    localStorage: {
      getItem: (key: string) => localStore.get(key) ?? null,
      setItem: (key: string, val: string) => {
        localStore.set(key, val);
      },
    },
  };

  const {
    addCustomDeviceFolderOption,
    AUTOSAVE_FILENAME,
    buildLocalOverwritePayload,
    connectSelectedDeviceFolder,
    loadDeviceFolderOptions,
    loadLocalFolderMeta,
    saveLocalFolderMeta,
    tryNativeDirectoryPickerFirst,
  } = await import('./localFolderSync.ts');

  assert.equal(AUTOSAVE_FILENAME, 'masar_workspace_autosave.json');
  const defaultMeta = loadLocalFolderMeta();
  assert.equal(defaultMeta.fileName, 'masar_workspace_autosave.json');

  saveLocalFolderMeta({
    ...defaultMeta,
    isConnected: true,
    folderName: 'MyPrivateTasks',
    overwriteCount: 5,
  });
  const loaded = loadLocalFolderMeta();
  assert.equal(loaded.isConnected, true);
  assert.equal(loaded.folderName, 'MyPrivateTasks');
  assert.equal(loaded.overwriteCount, 5);

  const built = buildLocalOverwritePayload(getDefaultWorkspaceState(), 'en', true);
  assert.equal(built.payload.overwrittenFile, 'masar_workspace_autosave.json');
  assert.equal(built.byteLength > 100, true);

  // Mobile/Device folder picker options & custom folder creation
  const initialFolders = loadDeviceFolderOptions();
  assert.equal(initialFolders.length >= 5, true);

  const customFolder = addCustomDeviceFolderOption('PhoneStorage/MyMobileTasks');
  assert.equal(customFolder.path, 'PhoneStorage/MyMobileTasks');
  const updatedFolders = loadDeviceFolderOptions();
  assert.equal(
    updatedFolders.some((f) => f.path === 'PhoneStorage/MyMobileTasks'),
    true
  );

  // Without window.showDirectoryPicker (like on mobile), tryNativeDirectoryPickerFirst requests modal picker
  const nativeCheck = await tryNativeDirectoryPickerFirst(
    getDefaultWorkspaceState(),
    'en',
    true
  );
  assert.equal(nativeCheck.requiresModalPicker, true);

  // Connecting a selected mobile folder updates meta and increments overwriteCount
  const connectedMeta = await connectSelectedDeviceFolder(
    getDefaultWorkspaceState(),
    'en',
    true,
    'PhoneStorage/MyMobileTasks'
  );
  assert.equal(connectedMeta.isConnected, true);
  assert.equal(connectedMeta.folderName, 'PhoneStorage/MyMobileTasks');
  assert.equal(connectedMeta.fileName, 'masar_workspace_autosave.json');
});

test('resolveFilePreviewKind and decodeDataUrlTextPreview handle PDF, text, image, audio, video, and base64 data URLs', () => {
  assert.equal(
    resolveFilePreviewKind({ name: 'report.pdf', mimeType: 'application/pdf' }),
    'pdf'
  );
  assert.equal(
    resolveFilePreviewKind({ name: 'notes.txt', mimeType: 'text/plain' }),
    'text'
  );
  assert.equal(
    resolveFilePreviewKind({ name: 'config.json', mimeType: 'application/json' }),
    'text'
  );
  assert.equal(
    resolveFilePreviewKind({ name: 'diagram.png', mimeType: 'image/png' }),
    'image'
  );
  assert.equal(
    resolveFilePreviewKind({ name: 'recording.mp3', mimeType: 'audio/mpeg' }),
    'audio'
  );
  assert.equal(
    resolveFilePreviewKind({ name: 'demo.mp4', mimeType: 'video/mp4' }),
    'video'
  );
  assert.equal(
    resolveFilePreviewKind({ name: 'archive.zip', mimeType: 'application/zip' }),
    'other'
  );

  const sampleText = 'Task Tracker File Preview Test — 100% Working';
  const b64 = Buffer.from(sampleText, 'utf-8').toString('base64');
  const dataUrl = `data:text/plain;base64,${b64}`;
  assert.equal(decodeDataUrlTextPreview(dataUrl), sampleText);
  assert.equal(decodeDataUrlTextPreview('https://example.com/file.pdf'), null);
});

test('parseBackupPayload, scanFileListForBackup, and scanDirectoryHandleForBackup detect backups automatically without overwriting', async () => {
  const {
    parseBackupPayload,
    scanFileListForBackup,
    scanDirectoryHandleForBackup,
    AUTOSAVE_FILENAME,
  } = await import('./localFolderSync.ts');

  const backupWorkspace: WorkspaceState = {
    folders: [{ id: 'f-bak', name: 'Restored Folder', createdAt: '2026-11-14T12:00:00Z' }],
    projects: [
      {
        id: 'p-bak',
        folderId: 'f-bak',
        name: 'Restored Project',
        description: 'Loaded cleanly after confirmation',
        createdAt: '2026-11-14T12:00:00Z',
      },
    ],
    tasks: [makeMockTask({ id: 'tsk-bak', folderId: 'f-bak', projectId: 'p-bak', title: 'Restored Task Alpha' })],
    trash: [],
    notifications: [],
  };

  const payloadString = JSON.stringify({
    version: 4,
    exportedAt: '2026-11-14T15:30:00Z',
    overwrittenFile: AUTOSAVE_FILENAME,
    preferences: { lang: 'ar', darkMode: true, appPassword: 'S@120687h' },
    workspace: backupWorkspace,
  });

  const parsed = parseBackupPayload(payloadString, AUTOSAVE_FILENAME, 'On My iPhone/Work', 'file_list');
  assert.ok(parsed);
  assert.equal(parsed!.workspace.tasks[0].title, 'Restored Task Alpha');
  assert.equal(parsed!.preferences?.lang, 'ar');
  assert.equal(parsed!.preferences?.darkMode, true);
  assert.equal(parseBackupPayload('{ "invalid": true }'), null);

  // 1. Scan iPhone/directory FileList containing unrelated files + backup JSON
  const fileListScan = await scanFileListForBackup([
    {
      name: 'notes.txt',
      webkitRelativePath: 'MyIphoneFolder/notes.txt',
      text: async () => 'plain text file',
      size: 15,
    },
    {
      name: 'other_backup.json',
      webkitRelativePath: 'MyIphoneFolder/other_backup.json',
      text: async () => JSON.stringify({ folders: [], projects: [], tasks: [] }),
      size: 40,
    },
    {
      name: AUTOSAVE_FILENAME,
      webkitRelativePath: `MyIphoneFolder/${AUTOSAVE_FILENAME}`,
      text: async () => payloadString,
      size: payloadString.length,
    },
  ]);

  assert.equal(fileListScan.hasBackup, true);
  assert.equal(fileListScan.folderName, 'iPhone Files/MyIphoneFolder');
  assert.equal(fileListScan.backup?.fileName, AUTOSAVE_FILENAME);
  assert.equal(fileListScan.backup?.workspace.tasks[0].title, 'Restored Task Alpha');

  // 2. Scan empty folder FileList (no valid backup JSON)
  const emptyScan = await scanFileListForBackup([
    {
      name: 'readme.txt',
      webkitRelativePath: 'FreshFolder/readme.txt',
      text: async () => 'hello',
      size: 5,
    },
  ]);
  assert.equal(emptyScan.hasBackup, false);
  assert.equal(emptyScan.folderName, 'iPhone Files/FreshFolder');

  // 3. Scan DirectoryHandle ensures it does NOT invoke createWritable while scanning
  let writableCalledDuringScan = false;
  const mockDirHandle = {
    name: 'DesktopWorkSync',
    getFileHandle: async (name: string) => {
      assert.equal(name, AUTOSAVE_FILENAME);
      return {
        getFile: async () => ({
          name: AUTOSAVE_FILENAME,
          text: async () => payloadString,
        }),
        createWritable: async () => {
          writableCalledDuringScan = true;
          throw new Error('Must not overwrite during scan');
        },
      };
    },
  };

  const dirScan = await scanDirectoryHandleForBackup(mockDirHandle);
  assert.equal(dirScan.hasBackup, true);
  assert.equal(writableCalledDuringScan, false);
  assert.equal(dirScan.backup?.workspace.folders[0].name, 'Restored Folder');
});

test('moveTaskToGroup and moveProjectToFolder move tasks and cascade group folderId cleanly', async () => {
  const { moveTaskToGroup, moveProjectToFolder } = await import('./taskLogic.ts');

  const initial: WorkspaceState = {
    folders: [
      { id: 'fld-a', name: 'Engineering', createdAt: '2026-11-01T00:00:00Z' },
      { id: 'fld-b', name: 'Operations', createdAt: '2026-11-01T00:00:00Z' },
    ],
    projects: [
      {
        id: 'prj-a1',
        folderId: 'fld-a',
        name: 'Mobile Core',
        description: '',
        createdAt: '2026-11-01T00:00:00Z',
      },
      {
        id: 'prj-b1',
        folderId: 'fld-b',
        name: 'Field Logistics',
        description: '',
        createdAt: '2026-11-01T00:00:00Z',
      },
    ],
    tasks: [
      makeMockTask({
        id: 'tsk-1',
        folderId: 'fld-a',
        projectId: 'prj-a1',
        project: 'Mobile Core',
        title: 'Task One',
      }),
      makeMockTask({
        id: 'tsk-2',
        folderId: 'fld-a',
        projectId: 'prj-a1',
        project: 'Mobile Core',
        title: 'Task Two',
      }),
    ],
    trash: [],
    notifications: [],
  };

  // 1. Move tsk-1 from prj-a1 (fld-a) to prj-b1 (fld-b)
  const afterTaskMove = moveTaskToGroup(initial, 'tsk-1', 'prj-b1', '2026-11-16T08:00:00Z');
  const movedTask = afterTaskMove.tasks.find((t) => t.id === 'tsk-1')!;
  const untouchedTask = afterTaskMove.tasks.find((t) => t.id === 'tsk-2')!;
  assert.equal(movedTask.projectId, 'prj-b1');
  assert.equal(movedTask.folderId, 'fld-b');
  assert.equal(movedTask.project, 'Field Logistics');
  assert.equal(movedTask.updatedAt, '2026-11-16T08:00:00Z');
  assert.equal(untouchedTask.projectId, 'prj-a1');
  assert.equal(untouchedTask.folderId, 'fld-a');

  // 2. Move prj-a1 from fld-a to fld-b -> cascades folderId update to tsk-2
  const afterGroupMove = moveProjectToFolder(afterTaskMove, 'prj-a1', 'fld-b', '2026-11-16T09:00:00Z');
  const movedGroup = afterGroupMove.projects.find((p) => p.id === 'prj-a1')!;
  const cascadedTask = afterGroupMove.tasks.find((t) => t.id === 'tsk-2')!;
  assert.equal(movedGroup.folderId, 'fld-b');
  assert.equal(cascadedTask.folderId, 'fld-b');
  assert.equal(cascadedTask.projectId, 'prj-a1');

  // 3. No-op when moving to same destination or unknown IDs
  assert.equal(moveTaskToGroup(afterGroupMove, 'tsk-1', 'prj-b1'), afterGroupMove);
  assert.equal(moveProjectToFolder(afterGroupMove, 'prj-a1', 'fld-b'), afterGroupMove);
  assert.equal(moveTaskToGroup(afterGroupMove, 'missing', 'prj-b1'), afterGroupMove);
  assert.equal(moveProjectToFolder(afterGroupMove, 'prj-a1', 'missing'), afterGroupMove);
});

test('Calendar month/week grid builders and rescheduleTaskDueDate update due dates cleanly', async () => {
  const {
    buildCalendarMonthDays,
    buildCalendarWeekDays,
    rescheduleTaskDueDate,
  } = await import('./taskLogic.ts');

  const nov2026 = buildCalendarMonthDays(2026, 10); // November 2026 (0-indexed month 10)
  assert.equal(nov2026.length, 42);
  assert.equal(nov2026[0].dateStr, '2026-11-01');
  assert.equal(nov2026[0].isCurrentMonth, true);

  const weekCells = buildCalendarWeekDays('2026-11-18');
  assert.equal(weekCells.length, 7);
  assert.equal(weekCells.some((c) => c.dateStr === '2026-11-18'), true);

  const state: WorkspaceState = {
    folders: [{ id: 'fld-1', name: 'Main', createdAt: '2026-11-01T00:00:00Z' }],
    projects: [
      { id: 'prj-1', folderId: 'fld-1', name: 'Core', description: '', createdAt: '2026-11-01T00:00:00Z' },
    ],
    tasks: [makeMockTask({ id: 'tsk-cal', dueDate: '2026-11-15', dueTime: '09:00' })],
  };

  const updated = rescheduleTaskDueDate(state, 'tsk-cal', '2026-11-22', '14:30', '2026-11-16T10:00:00Z');
  assert.equal(updated.tasks[0].dueDate, '2026-11-22');
  assert.equal(updated.tasks[0].dueTime, '14:30');
  assert.equal(updated.tasks[0].updatedAt, '2026-11-16T10:00:00Z');
});

test('Recurring tasks compute next due dates (daily, weekly, monthly, yearly, custom days/weeks/months/years) and spawn fresh unchecked instances on completion', async () => {
  const {
    computeNextDueDate,
    completeAndSpawnRecurringTask,
    formatRecurrenceSummary,
    batchUpdateTasks,
  } = await import('./taskLogic.ts');

  assert.equal(computeNextDueDate('2026-11-15', { frequency: 'daily' }), '2026-11-16');
  assert.equal(computeNextDueDate('2026-11-15', { frequency: 'weekly' }), '2026-11-22');
  assert.equal(computeNextDueDate('2026-11-15', { frequency: 'monthly' }), '2026-12-15');
  assert.equal(computeNextDueDate('2026-01-31', { frequency: 'monthly' }), '2026-02-28');
  assert.equal(computeNextDueDate('2026-11-15', { frequency: 'yearly' }), '2027-11-15');
  assert.equal(computeNextDueDate('2024-02-29', { frequency: 'yearly' }), '2025-02-28');

  // Custom intervals in days, weeks, months, years
  assert.equal(
    computeNextDueDate('2026-11-15', { frequency: 'custom', interval: 10, customUnit: 'days' }),
    '2026-11-25'
  );
  assert.equal(
    computeNextDueDate('2026-11-15', { frequency: 'custom', intervalDays: 10 }),
    '2026-11-25'
  );
  assert.equal(
    computeNextDueDate('2026-11-15', { frequency: 'custom', interval: 3, customUnit: 'weeks' }),
    '2026-12-06'
  );
  assert.equal(
    computeNextDueDate('2026-11-15', { frequency: 'custom', interval: 4, customUnit: 'months' }),
    '2027-03-15'
  );
  assert.equal(
    computeNextDueDate('2026-11-15', { frequency: 'custom', interval: 2, customUnit: 'years' }),
    '2028-11-15'
  );
  assert.equal(computeNextDueDate('2026-11-15', { frequency: 'none' }), null);

  // formatRecurrenceSummary formatting
  assert.equal(formatRecurrenceSummary({ frequency: 'yearly' }), 'Yearly');
  assert.equal(
    formatRecurrenceSummary({ frequency: 'custom', interval: 3, customUnit: 'weeks' }),
    'Every 3 Weeks'
  );
  assert.equal(
    formatRecurrenceSummary({ frequency: 'custom', interval: 6, customUnit: 'months' }),
    'Every 6 Months'
  );
  assert.equal(
    formatRecurrenceSummary({ frequency: 'custom', interval: 2, customUnit: 'years' }),
    'Every 2 Years'
  );

  const recTask = makeMockTask({
    id: 'tsk-rec',
    title: 'Weekly Safety Audit',
    dueDate: '2026-11-15',
    recurrence: { frequency: 'weekly' },
    todos: [
      {
        id: 'td-1',
        title: 'Inspect fire extinguishers',
        completed: true,
        createdAt: '2026-11-01T00:00:00Z',
        subTodos: [
          {
            id: 'sub-1',
            todoId: 'td-1',
            title: 'Floor 1',
            completed: true,
            createdAt: '2026-11-01T00:00:00Z',
          },
        ],
      },
    ],
    attachmentFolders: [
      { id: 'af-1', name: 'Inspection Reports', createdAt: '2026-11-01T00:00:00Z' },
    ],
    attachments: [
      {
        id: 'att-rec-1',
        name: 'report-nov.pdf',
        type: 'file',
        mimeType: 'application/pdf',
        sizeBytes: 2048,
        url: 'data:application/pdf;base64,JVBERi0xLjQK',
        folderId: 'af-1',
        addedAt: '2026-11-14T10:00:00Z',
      },
    ],
    updates: [
      {
        id: 'upd-rec-1',
        content: 'All valves inspected and clear.',
        timestamp: '2026-11-15T09:00',
        author: 'Saleh',
        photos: [],
      },
    ],
  });

  const state: WorkspaceState = {
    folders: [{ id: 'fld-1', name: 'Main', createdAt: '2026-11-01T00:00:00Z' }],
    projects: [
      { id: 'prj-1', folderId: 'fld-1', name: 'Core', description: '', createdAt: '2026-11-01T00:00:00Z' },
    ],
    tasks: [recTask],
  };

  // Completing a recurring task archives the full previous cycle inside the SAME task
  const res = completeAndSpawnRecurringTask(state, 'tsk-rec', '2026-11-15T12:00:00Z');
  assert.ok(res.spawnedTask);
  assert.ok(res.archivedCycle);
  assert.equal(res.state.tasks.length, 1);
  assert.equal(res.spawnedTask!.id, 'tsk-rec');
  assert.equal(res.spawnedTask!.dueDate, '2026-11-22');
  assert.equal(res.spawnedTask!.status, 'todo');
  assert.equal(res.spawnedTask!.todos[0].completed, false);
  assert.equal(res.spawnedTask!.todos[0].subTodos![0].completed, false);
  // Active updates/attachments reset for new cycle while folder directory stays ready
  assert.equal(res.spawnedTask!.updates.length, 0);
  assert.equal(res.spawnedTask!.attachments.length, 0);
  assert.equal(res.spawnedTask!.attachmentFolders?.length, 1);
  // Previous cycle is fully preserved in renewalHistory
  assert.equal(res.spawnedTask!.renewalHistory?.length, 1);
  const archived = res.spawnedTask!.renewalHistory![0];
  assert.equal(archived.dueDate, '2026-11-15');
  assert.equal(archived.completedAt, '2026-11-15T12:00:00Z');
  assert.equal(archived.todos[0].completed, true);
  assert.equal(archived.updates.length, 1);
  assert.equal(archived.attachments.length, 1);
  assert.equal(archived.attachments[0].folderId, 'af-1');
  // Automatically creates a dated completed archive folder wrapping existing cycle folders
  assert.equal(archived.attachmentFolders?.length, 2);
  const autoCycleFolder = archived.attachmentFolders!.find((f) => f.isCompletedArchiveFolder);
  assert.ok(autoCycleFolder);
  assert.equal(autoCycleFolder!.name, 'Weekly Safety Audit - 2026-11-15');
  const nestedCustomFolder = archived.attachmentFolders!.find((f) => f.id === 'af-1');
  assert.equal(nestedCustomFolder?.parentFolderId, autoCycleFolder!.id);

  // Also test batchUpdateTasks marking a custom-months recurring task completed archives & advances in place
  const customMonthsTask = makeMockTask({
    id: 'tsk-rec-months',
    title: 'Bi-Monthly Calibration',
    status: 'in_progress',
    dueDate: '2026-11-15',
    recurrence: { frequency: 'custom', interval: 2, customUnit: 'months' },
    todos: [
      {
        id: 'td-m1',
        title: 'Calibrate sensors',
        completed: false,
        createdAt: '2026-11-01T00:00:00Z',
        subTodos: [],
      },
    ],
  });
  const batchState = batchUpdateTasks(
    { ...state, tasks: [customMonthsTask] },
    ['tsk-rec-months'],
    { status: 'completed' },
    '2026-11-15T14:00:00Z'
  );
  assert.equal(batchState.tasks.length, 1);
  const renewedFromBatch = batchState.tasks[0];
  assert.equal(renewedFromBatch.id, 'tsk-rec-months');
  assert.equal(renewedFromBatch.dueDate, '2027-01-15');
  assert.equal(renewedFromBatch.status, 'todo');
  assert.equal(renewedFromBatch.todos[0].completed, false);
  assert.equal(renewedFromBatch.renewalHistory?.length, 1);
  assert.equal(renewedFromBatch.renewalHistory![0].dueDate, '2026-11-15');
});

test('Task templates can be saved from an existing task, instantiated in one click, and deleted', async () => {
  const {
    createTemplateFromTask,
    instantiateTaskFromTemplate,
    deleteTaskTemplate,
    getBuiltInTaskTemplates,
  } = await import('./taskLogic.ts');

  const builtIns = getBuiltInTaskTemplates();
  assert.equal(builtIns.length >= 2, true);

  let state: WorkspaceState = {
    folders: [{ id: 'fld-1', name: 'Main', createdAt: '2026-11-01T00:00:00Z' }],
    projects: [
      { id: 'prj-1', folderId: 'fld-1', name: 'Core', description: '', createdAt: '2026-11-01T00:00:00Z' },
    ],
    tasks: [makeMockTask({ id: 'tsk-source', title: 'Release Checklist' })],
  };

  const created = createTemplateFromTask(state, state.tasks[0], 'Custom Release Template');
  state = created.state;
  assert.equal(created.createdTemplate.name, 'Custom Release Template');
  assert.equal(created.createdTemplate.todos.length, 2);

  const newTask = instantiateTaskFromTemplate(
    created.createdTemplate,
    'fld-1',
    'prj-1',
    'Core',
    '2026-11-30',
    '11:00'
  );
  assert.equal(newTask.title, 'Custom Release Template');
  assert.equal(newTask.todos.length, 2);
  assert.equal(newTask.todos.every((td) => !td.completed), true);

  const countBefore = state.templates!.length;
  state = deleteTaskTemplate(state, created.createdTemplate.id);
  assert.equal(state.templates!.length, countBefore - 1);
});

test('Pinning, custom color tags, batch actions, and CSV report builder work accurately', async () => {
  const {
    togglePinTask,
    togglePinProject,
    addTagToTask,
    removeTagFromTask,
    collectAllWorkspaceTags,
    batchUpdateTasks,
    batchMoveTasksToTrash,
    buildTasksCsvReport,
    searchWorkspace,
  } = await import('./taskLogic.ts');

  let task1 = makeMockTask({ id: 'tsk-1', title: 'Alpha Task' });
  task1 = addTagToTask(task1, 'Urgent', 'rose');
  task1 = addTagToTask(task1, 'Client Approval', 'blue');
  assert.equal(task1.tags?.length, 2);

  const task2 = makeMockTask({ id: 'tsk-2', title: 'Beta Task' });

  let state: WorkspaceState = {
    folders: [{ id: 'fld-1', name: 'Engineering', createdAt: '2026-11-01T00:00:00Z' }],
    projects: [
      {
        id: 'prj-1',
        folderId: 'fld-1',
        name: 'Mobile Core',
        description: '',
        createdAt: '2026-11-01T00:00:00Z',
      },
    ],
    tasks: [task1, task2],
  };

  // Global search matches custom tag label
  const tagSearch = searchWorkspace(state, 'Client Approval', 'en');
  assert.equal(tagSearch.length, 1);
  assert.equal(tagSearch[0].matchedField, 'tag');

  // Collect tags
  assert.equal(collectAllWorkspaceTags(state.tasks).length, 2);

  // Remove tag
  const removedTagTask = removeTagFromTask(task1, task1.tags![0].id);
  assert.equal(removedTagTask.tags?.length, 1);

  // Pinning
  state = togglePinTask(state, 'tsk-1');
  state = togglePinProject(state, 'prj-1');
  assert.equal(state.tasks[0].pinned, true);
  assert.equal(state.projects[0].pinned, true);

  // Batch update
  state = batchUpdateTasks(state, ['tsk-1', 'tsk-2'], {
    status: 'completed',
    priority: 'critical',
    dueDate: '2026-12-01',
  });
  assert.equal(state.tasks.every((t) => t.status === 'completed'), true);
  assert.equal(state.tasks.every((t) => t.priority === 'critical'), true);
  assert.equal(state.tasks.every((t) => t.dueDate === '2026-12-01'), true);

  // CSV Report
  const csv = buildTasksCsvReport(state.tasks, state.projects, state.folders);
  assert.equal(csv.includes('Folder,Project Group,Task Title'), true);
  assert.equal(csv.includes('Alpha Task'), true);
  assert.equal(csv.includes('Beta Task'), true);

  // Batch move to trash
  state = batchMoveTasksToTrash(state, ['tsk-1', 'tsk-2']);
  assert.equal(state.tasks.length, 0);
  assert.equal(state.trash?.length, 2);
});

test('reorderTodosInTask moves checklist items cleanly without altering other task data', () => {
  const task = makeMockTask({
    todos: [
      { id: 't1', title: 'First', completed: false, createdAt: '2026-11-08T09:00:00Z' },
      { id: 't2', title: 'Second', completed: true, createdAt: '2026-11-08T10:00:00Z' },
      { id: 't3', title: 'Third', completed: false, createdAt: '2026-11-08T11:00:00Z' },
    ],
  });

  // Move last item to first position
  const movedUp = reorderTodosInTask(task, 't3', 't1', '2026-12-18T12:00:00Z');
  assert.deepEqual(
    movedUp.todos.map((td) => td.id),
    ['t3', 't1', 't2']
  );
  assert.equal(movedUp.updatedAt, '2026-12-18T12:00:00Z');

  // Move first item down to second position
  const movedDown = reorderTodosInTask(movedUp, 't3', 't1', '2026-12-18T12:01:00Z');
  assert.deepEqual(
    movedDown.todos.map((td) => td.id),
    ['t1', 't3', 't2']
  );

  // No-op when IDs are identical or missing
  assert.equal(reorderTodosInTask(movedDown, 't1', 't1'), movedDown);
  assert.equal(reorderTodosInTask(movedDown, 'missing', 't1'), movedDown);
});

test('duplicateTask deep-clones task, todos, sub-todos, updates, attachments, and tags with fresh IDs', () => {
  const original = makeMockTask({
    id: 'tsk-orig',
    title: 'Site Inspection',
    pinned: true,
    tags: [{ id: 'tag-1', label: 'Urgent', color: 'rose' }],
    todos: [
      {
        id: 'td-1',
        title: 'Check wiring',
        completed: true,
        createdAt: '2026-11-08T09:00:00Z',
        subTodos: [
          {
            id: 'sub-1',
            todoId: 'td-1',
            title: 'Verify ground',
            completed: true,
            createdAt: '2026-11-08T09:05:00Z',
          },
        ],
        photos: [
          {
            id: 'tdp-1',
            name: 'panel.jpg',
            type: 'photo',
            mimeType: 'image/jpeg',
            sizeBytes: 1200,
            url: 'data:image/jpeg;base64,abc',
            addedAt: '2026-11-08T09:10:00Z',
          },
        ],
      },
    ],
    attachments: [
      {
        id: 'att-1',
        name: 'spec.pdf',
        type: 'file',
        mimeType: 'application/pdf',
        sizeBytes: 5000,
        url: 'data:application/pdf;base64,xyz',
        addedAt: '2026-11-08T09:15:00Z',
      },
    ],
  });

  const state: WorkspaceState = {
    folders: [{ id: 'fld-1', name: 'Work', createdAt: '2026-11-01T00:00:00Z' }],
    projects: [
      {
        id: 'prj-1',
        folderId: 'fld-1',
        name: 'Field Ops',
        description: '',
        createdAt: '2026-11-01T00:00:00Z',
      },
    ],
    tasks: [original, makeMockTask({ id: 'tsk-other', title: 'Other Task' })],
  };

  const { state: nextState, duplicatedTask } = duplicateTask(
    state,
    'tsk-orig',
    { resolvedTitle: 'Site Inspection', copySuffix: 'Copy' },
    '2026-12-18T12:00:00Z'
  );

  assert.ok(duplicatedTask);
  assert.equal(nextState.tasks.length, 3);
  assert.equal(nextState.tasks[1].id, duplicatedTask.id);
  assert.notEqual(duplicatedTask.id, original.id);
  assert.equal(duplicatedTask.title, 'Site Inspection (Copy)');
  assert.equal(duplicatedTask.pinned, false);
  assert.equal(duplicatedTask.projectId, original.projectId);
  assert.equal(duplicatedTask.todos.length, 1);
  assert.notEqual(duplicatedTask.todos[0].id, original.todos[0].id);
  assert.equal(duplicatedTask.todos[0].completed, true);
  assert.equal(duplicatedTask.todos[0].subTodos?.[0].todoId, duplicatedTask.todos[0].id);
  assert.notEqual(duplicatedTask.todos[0].subTodos?.[0].id, 'sub-1');
  assert.notEqual(duplicatedTask.todos[0].photos?.[0].id, 'tdp-1');
  assert.notEqual(duplicatedTask.updates[0].id, original.updates[0].id);
  assert.notEqual(duplicatedTask.attachments[0].id, original.attachments[0].id);
  assert.notEqual(duplicatedTask.tags?.[0].id, original.tags?.[0].id);

  // Missing task ID returns unchanged state
  const missingRes = duplicateTask(state, 'non-existent');
  assert.equal(missingRes.duplicatedTask, undefined);
  assert.equal(missingRes.state, state);
});

test('reorderFolders and reorderProjects reorder folders and project groups cleanly', () => {
  const state: WorkspaceState = {
    folders: [
      { id: 'fld-1', name: 'Folder A', createdAt: '2026-11-01T00:00:00Z' },
      { id: 'fld-2', name: 'Folder B', createdAt: '2026-11-02T00:00:00Z' },
      { id: 'fld-3', name: 'Folder C', createdAt: '2026-11-03T00:00:00Z' },
    ],
    projects: [
      { id: 'prj-1', folderId: 'fld-1', name: 'Group 1', description: '', createdAt: '2026-11-01T00:00:00Z' },
      { id: 'prj-2', folderId: 'fld-1', name: 'Group 2', description: '', createdAt: '2026-11-02T00:00:00Z' },
      { id: 'prj-3', folderId: 'fld-1', name: 'Group 3', description: '', createdAt: '2026-11-03T00:00:00Z' },
    ],
    tasks: [],
  };

  // Move Folder C to the top
  const reorderedFolders = reorderFolders(state, 'fld-3', 'fld-1');
  assert.deepEqual(
    reorderedFolders.folders.map((f) => f.id),
    ['fld-3', 'fld-1', 'fld-2']
  );

  // Move Group 1 to the bottom
  const reorderedProjects = reorderProjects(reorderedFolders, 'prj-1', 'prj-3');
  assert.deepEqual(
    reorderedProjects.projects.map((p) => p.id),
    ['prj-2', 'prj-3', 'prj-1']
  );

  // No-op on identical or unknown IDs
  assert.equal(reorderFolders(reorderedProjects, 'fld-1', 'fld-1'), reorderedProjects);
  assert.equal(reorderFolders(reorderedProjects, 'missing', 'fld-1'), reorderedProjects);
  assert.equal(reorderProjects(reorderedProjects, 'prj-2', 'prj-2'), reorderedProjects);
  assert.equal(reorderProjects(reorderedProjects, 'prj-2', 'missing'), reorderedProjects);
});

test('duplicateProject and duplicateFolder deep-clone groups, folders, and nested tasks with fresh unique IDs', () => {
  const task1 = makeMockTask({
    id: 'tsk-1',
    folderId: 'fld-1',
    projectId: 'prj-1',
    project: 'Core Platform',
    title: 'Database Migration',
    todos: [
      {
        id: 'td-1',
        title: 'Run schema check',
        completed: true,
        createdAt: '2026-11-08T09:00:00Z',
        subTodos: [
          {
            id: 'sub-1',
            todoId: 'td-1',
            title: 'Verify indexes',
            completed: true,
            createdAt: '2026-11-08T09:05:00Z',
          },
        ],
      },
    ],
  });

  const task2 = makeMockTask({
    id: 'tsk-2',
    folderId: 'fld-2',
    projectId: 'prj-2',
    project: 'Marketing',
    title: 'Launch Blog',
  });

  const state: WorkspaceState = {
    folders: [
      { id: 'fld-1', name: 'Engineering', createdAt: '2026-11-01T00:00:00Z' },
      { id: 'fld-2', name: 'Growth', createdAt: '2026-11-02T00:00:00Z' },
    ],
    projects: [
      {
        id: 'prj-1',
        folderId: 'fld-1',
        name: 'Core Platform',
        description: 'Backend services',
        pinned: true,
        createdAt: '2026-11-01T00:00:00Z',
      },
      {
        id: 'prj-2',
        folderId: 'fld-2',
        name: 'Marketing',
        description: 'Campaigns',
        createdAt: '2026-11-02T00:00:00Z',
      },
    ],
    tasks: [task1, task2],
  };

  // 1. Duplicate project prj-1
  const projDup = duplicateProject(
    state,
    'prj-1',
    { resolvedName: 'Core Platform', copySuffix: 'Copy' },
    '2026-12-18T12:10:00Z'
  );
  assert.ok(projDup.duplicatedProject);
  assert.equal(projDup.state.projects.length, 3);
  assert.equal(projDup.state.projects[1].id, projDup.duplicatedProject.id);
  assert.equal(projDup.duplicatedProject.name, 'Core Platform (Copy)');
  assert.equal(projDup.duplicatedProject.folderId, 'fld-1');
  assert.equal(projDup.duplicatedProject.pinned, false);

  const clonedProjTasks = projDup.state.tasks.filter(
    (tsk) => tsk.projectId === projDup.duplicatedProject!.id
  );
  assert.equal(clonedProjTasks.length, 1);
  assert.notEqual(clonedProjTasks[0].id, 'tsk-1');
  assert.equal(clonedProjTasks[0].project, 'Core Platform (Copy)');
  assert.notEqual(clonedProjTasks[0].todos[0].id, 'td-1');
  assert.equal(
    clonedProjTasks[0].todos[0].subTodos?.[0].todoId,
    clonedProjTasks[0].todos[0].id
  );

  // 2. Duplicate folder fld-1 (with its original + duplicated project)
  const folderDup = duplicateFolder(
    projDup.state,
    'fld-1',
    { resolvedName: 'Engineering', copySuffix: 'Copy' },
    '2026-12-18T12:15:00Z'
  );
  assert.ok(folderDup.duplicatedFolder);
  assert.equal(folderDup.state.folders.length, 3);
  assert.equal(folderDup.state.folders[1].id, folderDup.duplicatedFolder.id);
  assert.equal(folderDup.duplicatedFolder.name, 'Engineering (Copy)');

  const clonedFolderProjects = folderDup.state.projects.filter(
    (p) => p.folderId === folderDup.duplicatedFolder!.id
  );
  assert.equal(clonedFolderProjects.length, 2);
  assert.equal(
    clonedFolderProjects.every((p) => p.id !== 'prj-1' && p.id !== projDup.duplicatedProject!.id),
    true
  );

  const clonedFolderTasks = folderDup.state.tasks.filter(
    (tsk) => tsk.folderId === folderDup.duplicatedFolder!.id
  );
  assert.equal(clonedFolderTasks.length, 2);
  assert.equal(
    clonedFolderTasks.every((tsk) =>
      clonedFolderProjects.some((p) => p.id === tsk.projectId)
    ),
    true
  );

  // 3. Missing IDs return unchanged state
  assert.equal(duplicateProject(state, 'missing').state, state);
  assert.equal(duplicateFolder(state, 'missing').state, state);
});

test('PDF branding profile persists cleanly and formats PDF header/footer lines accurately', () => {
  const localStore = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (key: string) => localStore.get(key) ?? null,
    setItem: (key: string, val: string) => {
      localStore.set(key, val);
    },
    removeItem: (key: string) => {
      localStore.delete(key);
    },
  };
  (globalThis as unknown as { window: any; localStorage: any }).window = {
    localStorage: mockLocalStorage,
  };
  (globalThis as unknown as { localStorage: any }).localStorage = mockLocalStorage;

  const initial = loadPdfBranding();
  assert.equal(initial.editorName, '');
  assert.equal(initial.companyName, '');
  assert.equal(initial.phone, '');
  assert.equal(initial.email, '');
  assert.equal(initial.logoDataUrl, '');
  assert.equal(hasPdfBranding(initial), false);

  savePdfBranding({
    editorName: '  Dana Levi  ',
    companyName: '  Apex Safety Engineering  ',
    phone: '  +972-50-123-4567  ',
    email: '  dana@apex-safety.co.il  ',
    logoDataUrl: 'data:image/png;base64,AAAA',
  });

  const loaded = loadPdfBranding();
  assert.equal(loaded.editorName, 'Dana Levi');
  assert.equal(loaded.companyName, 'Apex Safety Engineering');
  assert.equal(loaded.phone, '+972-50-123-4567');
  assert.equal(loaded.email, 'dana@apex-safety.co.il');
  assert.equal(loaded.logoDataUrl, 'data:image/png;base64,AAAA');
  assert.equal(hasPdfBranding(loaded), true);

  const metaWithCompany = formatPdfBrandingMeta(loaded, 'Prepared by');
  assert.equal(metaWithCompany.primaryLine, 'Apex Safety Engineering');
  assert.equal(metaWithCompany.secondaryLine, 'Prepared by: Dana Levi');
  assert.equal(
    metaWithCompany.contactLine,
    '+972-50-123-4567   ·   dana@apex-safety.co.il'
  );
  assert.equal(
    metaWithCompany.footerLine,
    'Apex Safety Engineering  ·  Prepared by: Dana Levi  ·  +972-50-123-4567  ·  dana@apex-safety.co.il'
  );

  const metaEditorOnly = formatPdfBrandingMeta(
    {
      editorName: 'Dana Levi',
      companyName: '',
      phone: '',
      email: 'dana@apex-safety.co.il',
    },
    'Prepared by'
  );
  assert.equal(metaEditorOnly.primaryLine, 'Prepared by: Dana Levi');
  assert.equal(metaEditorOnly.secondaryLine, '');
  assert.equal(metaEditorOnly.contactLine, 'dana@apex-safety.co.il');
});

test('backupTools tracks backup health, computes storage levels, strips media for lite backups, inspects JSON, and merges workspaces by ID and updatedAt', () => {
  const localStore = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (key: string) => localStore.get(key) ?? null,
    setItem: (key: string, val: string) => {
      localStore.set(key, val);
    },
    removeItem: (key: string) => {
      localStore.delete(key);
    },
  };
  (globalThis as unknown as { window: any; localStorage: any }).window = {
    localStorage: mockLocalStorage,
  };
  (globalThis as unknown as { localStorage: any }).localStorage = mockLocalStorage;

  // 1. Backup health tracking
  assert.equal(loadBackupHealth().lastBackupAt, null);
  assert.equal(incrementEditsSinceBackup().editsSinceLastBackup, 1);
  assert.equal(incrementEditsSinceBackup().editsSinceLastBackup, 2);

  const recorded = recordManualBackup('lite', '2026-12-18T12:00:00Z');
  assert.equal(recorded.lastBackupAt, '2026-12-18T12:00:00Z');
  assert.equal(recorded.lastBackupKind, 'lite');
  assert.equal(recorded.editsSinceLastBackup, 0);

  // 2. Local storage quota thresholds
  assert.equal(computeLocalStorageHealth(1_000_000, 5_000_000).level, 'ok');
  assert.equal(computeLocalStorageHealth(3_500_000, 5_000_000).level, 'warning');
  assert.equal(computeLocalStorageHealth(4_500_000, 5_000_000).level, 'critical');

  // 3. Lite backup strips inline base64 media while preserving structure and external URLs
  const taskWithMedia = makeMockTask({
    id: 'tsk-media',
    updatedAt: '2026-12-18T10:00:00Z',
    attachments: [
      {
        id: 'att-inline',
        name: 'site.jpg',
        type: 'photo',
        mimeType: 'image/jpeg',
        sizeBytes: 50000,
        url: 'data:image/jpeg;base64,AAAA',
        addedAt: '2026-12-18T09:00:00Z',
      },
      {
        id: 'att-url',
        name: 'blueprint.pdf',
        type: 'file',
        mimeType: 'application/pdf',
        sizeBytes: 12000,
        url: '/assets/blueprint.pdf',
        addedAt: '2026-12-18T09:00:00Z',
      },
    ],
    todos: [
      {
        id: 'td-1',
        title: 'Check valve',
        completed: false,
        createdAt: '2026-12-18T09:00:00Z',
        photos: [
          {
            id: 'td-p1',
            name: 'valve.jpg',
            type: 'photo',
            mimeType: 'image/jpeg',
            sizeBytes: 40000,
            url: 'data:image/jpeg;base64,BBBB',
            addedAt: '2026-12-18T09:00:00Z',
          },
        ],
      },
    ],
  });

  const currentWorkspace: WorkspaceState = {
    folders: [{ id: 'fld-1', name: 'Tower A', createdAt: '2026-11-01T00:00:00Z' }],
    projects: [
      { id: 'prj-1', folderId: 'fld-1', name: 'Fire Safety', description: '', createdAt: '2026-11-01T00:00:00Z' },
    ],
    tasks: [taskWithMedia],
    trash: [],
    notifications: [],
  };

  const lite = stripMediaForLiteBackup(currentWorkspace);
  assert.equal(lite.tasks[0].attachments.length, 1);
  assert.equal(lite.tasks[0].attachments[0].id, 'att-url');
  assert.equal(lite.tasks[0].todos[0].photos?.length, 0);

  // 4. Inspect JSON backup preview
  const rawPayload = JSON.stringify({
    version: 3,
    backupKind: 'full',
    exportedAt: '2026-12-18T11:30:00Z',
    workspace: currentWorkspace,
  });
  const preview = parseAndInspectBackupJson(rawPayload);
  assert.ok(preview);
  assert.equal(preview!.backupKind, 'full');
  assert.equal(preview!.folderCount, 1);
  assert.equal(preview!.projectCount, 1);
  assert.equal(preview!.taskCount, 1);
  assert.equal(preview!.photoCount, 2);
  assert.equal(preview!.fileCount, 1);
  assert.equal(parseAndInspectBackupJson('not valid json'), null);

  // 5. Merge workspaces preserves existing items, appends new ones, and keeps newer updatedAt
  const incomingWorkspace: WorkspaceState = {
    folders: [
      { id: 'fld-1', name: 'Tower A', createdAt: '2026-11-01T00:00:00Z' },
      { id: 'fld-2', name: 'Tower B', createdAt: '2026-12-01T00:00:00Z' },
    ],
    projects: [
      { id: 'prj-1', folderId: 'fld-1', name: 'Fire Safety', description: '', createdAt: '2026-11-01T00:00:00Z' },
      { id: 'prj-2', folderId: 'fld-2', name: 'HVAC', description: '', createdAt: '2026-12-01T00:00:00Z' },
    ],
    tasks: [
      makeMockTask({
        id: 'tsk-media',
        title: 'Updated From Phone',
        updatedAt: '2026-12-18T15:00:00Z',
      }),
      makeMockTask({
        id: 'tsk-new',
        folderId: 'fld-2',
        projectId: 'prj-2',
        title: 'Brand New Field Task',
        updatedAt: '2026-12-18T14:00:00Z',
      }),
    ],
  };

  const { merged, stats } = mergeWorkspaces(currentWorkspace, incomingWorkspace);
  assert.equal(merged.folders.length, 2);
  assert.equal(merged.projects.length, 2);
  assert.equal(merged.tasks.length, 2);
  assert.equal(stats.addedFolders, 1);
  assert.equal(stats.addedProjects, 1);
  assert.equal(stats.addedTasks, 1);
  assert.equal(stats.updatedTasks, 1);
  assert.equal(
    merged.tasks.find((t) => t.id === 'tsk-media')?.title,
    'Updated From Phone'
  );
});

test('reorderTasks reorders tasks cleanly across the workspace task list', () => {
  const state: WorkspaceState = {
    folders: [{ id: 'fld-1', name: 'Work', createdAt: '2026-11-01T00:00:00Z' }],
    projects: [
      { id: 'prj-1', folderId: 'fld-1', name: 'Group 1', description: '', createdAt: '2026-11-01T00:00:00Z' },
    ],
    tasks: [
      makeMockTask({ id: 'tsk-a', title: 'Task A' }),
      makeMockTask({ id: 'tsk-b', title: 'Task B' }),
      makeMockTask({ id: 'tsk-c', title: 'Task C' }),
    ],
  };

  // Move Task C before Task A
  const movedUp = reorderTasks(state, 'tsk-c', 'tsk-a');
  assert.deepEqual(
    movedUp.tasks.map((t) => t.id),
    ['tsk-c', 'tsk-a', 'tsk-b']
  );

  // Move Task C after Task B (to target position of tsk-b)
  const movedDown = reorderTasks(movedUp, 'tsk-c', 'tsk-b');
  assert.deepEqual(
    movedDown.tasks.map((t) => t.id),
    ['tsk-a', 'tsk-b', 'tsk-c']
  );

  // No-op for identical or unknown IDs
  assert.equal(reorderTasks(movedDown, 'tsk-a', 'tsk-a'), movedDown);
  assert.equal(reorderTasks(movedDown, 'missing', 'tsk-a'), movedDown);
  assert.equal(reorderTasks(movedDown, 'tsk-a', 'missing'), movedDown);
});

test('isRecurringTask and getTaskCalendarDatesInRange filter renewing tasks and project year occurrences', () => {
  const oneOffTask = makeMockTask({
    id: 'tsk-once',
    dueDate: '2026-03-15',
    recurrence: { frequency: 'none' },
  });
  const monthlyTask = makeMockTask({
    id: 'tsk-monthly',
    dueDate: '2026-01-10',
    recurrence: { frequency: 'monthly' },
  });
  const quarterlyTask = makeMockTask({
    id: 'tsk-quarterly',
    dueDate: '2026-02-05',
    recurrence: { frequency: 'custom', interval: 3, customUnit: 'months' },
  });
  const yearlyTask = makeMockTask({
    id: 'tsk-yearly',
    dueDate: '2025-08-20',
    recurrence: { frequency: 'yearly' },
  });

  assert.equal(isRecurringTask(oneOffTask), false);
  assert.equal(isRecurringTask(monthlyTask), true);
  assert.equal(isRecurringTask(quarterlyTask), true);
  assert.equal(isRecurringTask(yearlyTask), true);

  // Non-recurring task only emits its single dueDate (not projected)
  const onceDates = getTaskCalendarDatesInRange(oneOffTask, '2026-01-01', '2026-12-31');
  assert.deepEqual(onceDates, [{ dateStr: '2026-03-15', isProjected: false }]);

  // Monthly task starting Jan 10 emits 12 dates across 2026 (1 actual + 11 projected)
  const monthlyDates = getTaskCalendarDatesInRange(monthlyTask, '2026-01-01', '2026-12-31');
  assert.equal(monthlyDates.length, 12);
  assert.deepEqual(monthlyDates[0], { dateStr: '2026-01-10', isProjected: false });
  assert.deepEqual(monthlyDates[1], { dateStr: '2026-02-10', isProjected: true });
  assert.deepEqual(monthlyDates[11], { dateStr: '2026-12-10', isProjected: true });

  // Custom every-3-months task emits Feb, May, Aug, Nov in 2026
  const quarterlyDates = getTaskCalendarDatesInRange(quarterlyTask, '2026-01-01', '2026-12-31');
  assert.deepEqual(
    quarterlyDates.map((d) => d.dateStr),
    ['2026-02-05', '2026-05-05', '2026-08-05', '2026-11-05']
  );
  assert.equal(quarterlyDates[0].isProjected, false);
  assert.equal(quarterlyDates[1].isProjected, true);

  // Yearly task with dueDate in 2025 projects into 2026 cleanly
  const yearlyIn2026 = getTaskCalendarDatesInRange(yearlyTask, '2026-01-01', '2026-12-31');
  assert.deepEqual(yearlyIn2026, [{ dateStr: '2026-08-20', isProjected: true }]);
});

test('automatic backup payload includes all settings (language, theme, password, PDF branding) and parses them back cleanly', async () => {
  const localStore = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (key: string) => localStore.get(key) ?? null,
    setItem: (key: string, val: string) => {
      localStore.set(key, val);
    },
    removeItem: (key: string) => {
      localStore.delete(key);
    },
  };
  (globalThis as unknown as { window: any; localStorage: any }).window = {
    localStorage: mockLocalStorage,
  };
  (globalThis as unknown as { localStorage: any }).localStorage = mockLocalStorage;

  const { saveAppPassword } = await import('./offlineStorage.ts');
  const { buildLocalOverwritePayload, parseBackupPayload, AUTOSAVE_FILENAME } =
    await import('./localFolderSync.ts');

  saveAppPassword('FieldPass2026!');
  savePdfBranding({
    editorName: 'Saleh Hamdan',
    companyName: 'Masar Facility Ops',
    phone: '+972-50-555-1234',
    email: 'saleh@masar.example',
    logoDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
  });

  const built = buildLocalOverwritePayload(getDefaultWorkspaceState(), 'he', true);
  assert.equal(built.payload.preferences.lang, 'he');
  assert.equal(built.payload.preferences.darkMode, true);
  assert.equal(built.payload.preferences.appPassword, 'FieldPass2026!');
  assert.deepEqual(built.payload.preferences.pdfBranding, {
    editorName: 'Saleh Hamdan',
    companyName: 'Masar Facility Ops',
    phone: '+972-50-555-1234',
    email: 'saleh@masar.example',
    logoDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
  });

  const parsed = parseBackupPayload(
    built.jsonString,
    AUTOSAVE_FILENAME,
    'Google Drive / MasarBackups',
    'file_list'
  );
  assert.ok(parsed);
  assert.equal(parsed!.preferences?.lang, 'he');
  assert.equal(parsed!.preferences?.darkMode, true);
  assert.equal(parsed!.preferences?.appPassword, 'FieldPass2026!');
  assert.deepEqual(parsed!.preferences?.pdfBranding, {
    editorName: 'Saleh Hamdan',
    companyName: 'Masar Facility Ops',
    phone: '+972-50-555-1234',
    email: 'saleh@masar.example',
    logoDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
  });
});

test('simpleCompletion tasks report 0/100 progress, toggle cleanly via toggleTaskDone, and preserve mode on duplicate and in-place renewal', () => {
  const simpleTask = makeMockTask({
    id: 'tsk-simple-1',
    title: 'Lock Main Gate',
    status: 'todo',
    manualProgress: 45,
    simpleCompletion: true,
    todos: [],
    dueDate: '2026-12-01',
  });

  const recurringSimpleTask = makeMockTask({
    id: 'tsk-simple-rec',
    title: 'Weekly Generator Check',
    status: 'todo',
    simpleCompletion: true,
    todos: [],
    recurrence: { frequency: 'weekly' },
    dueDate: '2026-12-01',
  });

  // Simple task progress is strictly 0 when not completed and 100 when completed
  assert.equal(calculateTaskProgress(simpleTask), 0);

  const state: WorkspaceState = {
    folders: [{ id: 'fld-1', name: 'Site', createdAt: '2026-11-01T00:00:00Z' }],
    projects: [
      {
        id: 'prj-1',
        folderId: 'fld-1',
        name: 'Daily Checks',
        description: '',
        createdAt: '2026-11-01T00:00:00Z',
      },
    ],
    tasks: [simpleTask, recurringSimpleTask],
  };

  // Search subtitle shows checkbox indicator instead of percentage
  const searchBefore = searchWorkspace(state, 'Lock Main Gate', 'en');
  assert.equal(searchBefore.length, 1);
  assert.equal(searchBefore[0].subtitle.startsWith('☐'), true);

  // Duplicate preserves simpleCompletion
  const dupRes = duplicateTask(state, 'tsk-simple-1');
  assert.ok(dupRes.duplicatedTask);
  assert.equal(dupRes.duplicatedTask?.simpleCompletion, true);

  // Toggle Done on non-recurring simple task marks completed cleanly
  const doneRes = toggleTaskDone(state, 'tsk-simple-1', '2026-12-01T10:00:00Z');
  assert.equal(doneRes.toggledTask?.status, 'completed');
  assert.equal(calculateTaskProgress(doneRes.toggledTask!), 100);

  // Search subtitle now shows checkmark for completed simple task
  const searchAfter = searchWorkspace(doneRes.state, 'Lock Main Gate', 'en');
  assert.equal(
    searchAfter.some(
      (r) => r.node.type === 'task' && r.node.id === 'tsk-simple-1' && r.subtitle.startsWith('✓')
    ),
    true
  );

  // Toggle again reopens simple task to todo
  const reopenRes = toggleTaskDone(doneRes.state, 'tsk-simple-1', '2026-12-01T11:00:00Z');
  assert.equal(reopenRes.toggledTask?.status, 'todo');
  assert.equal(calculateTaskProgress(reopenRes.toggledTask!), 0);

  // Toggle Done on recurring simple task archives cycle in-place & advances to next week
  const recDoneRes = toggleTaskDone(state, 'tsk-simple-rec', '2026-12-01T12:00:00Z');
  assert.equal(recDoneRes.state.tasks.length, 2);
  assert.ok(recDoneRes.spawnedTask);
  assert.equal(recDoneRes.spawnedTask?.id, 'tsk-simple-rec');
  assert.equal(recDoneRes.spawnedTask?.simpleCompletion, true);
  assert.equal(recDoneRes.spawnedTask?.dueDate, '2026-12-08');
  assert.equal(recDoneRes.spawnedTask?.status, 'todo');
  assert.equal(recDoneRes.spawnedTask?.renewalHistory?.length, 1);
  assert.equal(recDoneRes.spawnedTask?.renewalHistory?.[0].dueDate, '2026-12-01');
});

test('Task attachment folders organize, rename, move, duplicate, and safely unfile attachments, and renewal archives can be deleted', () => {
  let task = makeMockTask({
    id: 'tsk-folders-1',
    title: 'Site Documentation',
    attachments: [
      {
        id: 'att-1',
        name: 'permit.pdf',
        type: 'file',
        mimeType: 'application/pdf',
        sizeBytes: 1200,
        url: 'data:application/pdf;base64,JVBERi0=',
        addedAt: '2026-12-01T08:00:00Z',
      },
    ],
    renewalHistory: [
      {
        id: 'ren-1',
        cycleNumber: 1,
        dueDate: '2026-11-01',
        completedAt: '2026-11-01T10:00:00Z',
        title: 'Site Documentation',
        description: 'Nov cycle',
        priority: 'medium',
        status: 'completed',
        manualProgress: 100,
        tags: [],
        todos: [],
        updates: [],
        attachments: [],
      },
    ],
  });

  // Create a folder
  const created1 = createAttachmentFolderInTask(task, 'Permits', '2026-12-01T09:00:00Z');
  assert.ok(created1.createdFolder);
  const folderId1 = created1.createdFolder!.id;
  task = created1.task;
  assert.equal(task.attachmentFolders?.length, 1);

  // Move attachment into Permits folder
  task = moveAttachmentToFolderInTask(task, 'att-1', folderId1, '2026-12-01T09:05:00Z');
  assert.equal(task.attachments[0].folderId, folderId1);

  // Rename Permits folder
  task = renameAttachmentFolderInTask(task, folderId1, 'City Permits', '2026-12-01T09:10:00Z');
  assert.equal(task.attachmentFolders?.[0].name, 'City Permits');

  // Duplicate task remaps folderId cleanly
  const ws: WorkspaceState = {
    folders: [{ id: 'fld-1', name: 'Main', createdAt: '2026-11-01T00:00:00Z' }],
    projects: [
      { id: 'prj-1', folderId: 'fld-1', name: 'Core', description: '', createdAt: '2026-11-01T00:00:00Z' },
    ],
    tasks: [task],
  };
  const dup = duplicateTask(ws, 'tsk-folders-1');
  assert.ok(dup.duplicatedTask);
  assert.equal(dup.duplicatedTask?.attachmentFolders?.length, 1);
  const clonedFolderId = dup.duplicatedTask!.attachmentFolders![0].id;
  assert.notEqual(clonedFolderId, folderId1);
  assert.equal(dup.duplicatedTask!.attachments[0].folderId, clonedFolderId);
  assert.equal(dup.duplicatedTask!.renewalHistory?.length, 1);

  // Deleting folder keeps files intact and moves them back to unfiled
  task = deleteAttachmentFolderInTask(task, folderId1, '2026-12-01T09:15:00Z');
  assert.equal(task.attachmentFolders?.length, 0);
  assert.equal(task.attachments.length, 1);
  assert.equal(task.attachments[0].folderId, undefined);

  // Deleting a renewal archive entry removes it cleanly
  task = deleteRenewalArchiveEntry(task, 'ren-1', '2026-12-01T09:20:00Z');
  assert.equal(task.renewalHistory?.length, 0);
});

test('collectTaskArchivedFiles, collectWorkspaceFilesAndFolders, classifyFileCategory, and sortWorkspaceFiles index active and archived files cleanly', () => {
  const archivedTask = makeMockTask({
    id: 'tsk-lib-1',
    folderId: 'fld-1',
    projectId: 'prj-1',
    project: 'Site Operations',
    title: 'Monthly Elevator Inspection',
    attachmentFolders: [
      { id: 'af-active', name: 'Certificates', createdAt: '2026-12-01T08:00:00Z' },
    ],
    attachments: [
      {
        id: 'att-active-1',
        name: 'cert-dec.pdf',
        type: 'file',
        mimeType: 'application/pdf',
        sizeBytes: 4200,
        url: 'data:application/pdf;base64,JVBERi0=',
        folderId: 'af-active',
        addedAt: '2026-12-10T10:00:00Z',
      },
      {
        id: 'att-active-2',
        name: 'budget.xlsx',
        type: 'file',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        sizeBytes: 1800,
        url: 'data:application/octet-stream;base64,AAAA',
        addedAt: '2026-12-11T10:00:00Z',
      },
    ],
    todos: [
      {
        id: 'td-active',
        title: 'Check motor room',
        completed: false,
        createdAt: '2026-12-01T08:00:00Z',
        photos: [
          {
            id: 'tdp-active-1',
            name: 'motor.jpg',
            type: 'photo',
            mimeType: 'image/jpeg',
            sizeBytes: 9500,
            url: 'data:image/jpeg;base64,AAAA',
            addedAt: '2026-12-12T10:00:00Z',
          },
        ],
      },
    ],
    updates: [],
    renewalHistory: [
      {
        id: 'ren-oct',
        cycleNumber: 1,
        dueDate: '2026-10-15',
        completedAt: '2026-10-15T14:00:00Z',
        title: 'Monthly Elevator Inspection',
        description: 'October cycle',
        priority: 'high',
        status: 'completed',
        manualProgress: 100,
        attachmentFolders: [
          { id: 'af-oct', name: 'October Signed Forms', createdAt: '2026-10-01T08:00:00Z' },
        ],
        attachments: [
          {
            id: 'att-oct-1',
            name: 'signed-oct.pdf',
            type: 'file',
            mimeType: 'application/pdf',
            sizeBytes: 3100,
            url: 'data:application/pdf;base64,JVBERi0=',
            folderId: 'af-oct',
            addedAt: '2026-10-14T11:00:00Z',
          },
        ],
        todos: [
          {
            id: 'td-oct',
            title: 'Check brake pads',
            completed: true,
            createdAt: '2026-10-01T08:00:00Z',
            photos: [
              {
                id: 'tdp-oct-1',
                name: 'brakes-oct.png',
                type: 'photo',
                mimeType: 'image/png',
                sizeBytes: 6200,
                url: 'data:image/png;base64,AAAA',
                addedAt: '2026-10-14T12:00:00Z',
              },
            ],
          },
        ],
        updates: [
          {
            id: 'upd-oct-1',
            content: 'Replaced relay switch',
            timestamp: '2026-10-15T13:00',
            author: 'Saleh',
            photos: [
              {
                id: 'updp-oct-1',
                name: 'relay-oct.jpg',
                type: 'photo',
                mimeType: 'image/jpeg',
                sizeBytes: 5100,
                url: 'data:image/jpeg;base64,BBBB',
                addedAt: '2026-10-15T13:00:00Z',
              },
            ],
          },
        ],
      },
    ],
  });

  // 1. Task archived files helper collects attachments + todo photos + update photos from renewalHistory
  const archivedEntries = collectTaskArchivedFiles(archivedTask);
  assert.equal(archivedEntries.length, 3);
  const attEntry = archivedEntries.find((e) => e.attachment.id === 'att-oct-1');
  assert.ok(attEntry);
  assert.equal(attEntry!.folderName, 'October Signed Forms');
  assert.equal(attEntry!.cycleNumber, 1);
  assert.equal(attEntry!.origin, 'attachment');
  assert.equal(
    archivedEntries.some((e) => e.attachment.id === 'tdp-oct-1' && e.origin === 'todo'),
    true
  );
  assert.equal(
    archivedEntries.some((e) => e.attachment.id === 'updp-oct-1' && e.origin === 'update'),
    true
  );

  // 2. File category classification covers photos, pdf, spreadsheet, document, media, other
  assert.equal(classifyFileCategory({ name: 'a.jpg', type: 'photo', mimeType: 'image/jpeg' }), 'photo');
  assert.equal(classifyFileCategory({ name: 'a.pdf', type: 'file', mimeType: 'application/pdf' }), 'pdf');
  assert.equal(classifyFileCategory({ name: 'a.xlsx', type: 'file', mimeType: '' }), 'spreadsheet');
  assert.equal(classifyFileCategory({ name: 'a.docx', type: 'file', mimeType: '' }), 'document');
  assert.equal(classifyFileCategory({ name: 'a.mp4', type: 'file', mimeType: 'video/mp4' }), 'media');
  assert.equal(classifyFileCategory({ name: 'a.zip', type: 'file', mimeType: 'application/zip' }), 'other');

  // 3. Workspace files & folders aggregation combines active and archived files & folders
  const projects = [
    {
      id: 'prj-1',
      folderId: 'fld-1',
      name: 'Site Operations',
      description: '',
      createdAt: '2026-10-01T00:00:00Z',
    },
  ];
  const library = collectWorkspaceFilesAndFolders([archivedTask], projects, 'en');
  assert.equal(library.files.length, 6); // 3 active + 3 archived
  assert.equal(library.files.filter((f) => f.source === 'archived').length, 3);
  assert.equal(library.files.filter((f) => f.source === 'active').length, 3);
  assert.equal(library.folders.length, 2); // Certificates (active) + October Signed Forms (archived)

  // 4. Sorting by name, date, type, and size works in both directions
  const byNameAsc = sortWorkspaceFiles(library.files, 'name', 'asc');
  assert.equal(byNameAsc[0].attachment.name, 'brakes-oct.png');
  assert.equal(byNameAsc[byNameAsc.length - 1].attachment.name, 'signed-oct.pdf');

  const byDateDesc = sortWorkspaceFiles(library.files, 'date', 'desc');
  assert.equal(byDateDesc[0].attachment.id, 'tdp-active-1'); // 2026-12-12
  assert.equal(byDateDesc[byDateDesc.length - 1].attachment.id, 'att-oct-1'); // 2026-10-14

  const bySizeDesc = sortWorkspaceFiles(library.files, 'size', 'desc');
  assert.equal(bySizeDesc[0].attachment.id, 'tdp-active-1'); // 9500 bytes
  assert.equal(bySizeDesc[bySizeDesc.length - 1].attachment.id, 'att-active-2'); // 1800 bytes

  const byTypeAsc = sortWorkspaceFiles(library.files, 'type', 'asc');
  assert.equal(byTypeAsc[0].category, 'pdf');
});

test('filterTasksForPdfExport and buildTaskPdfReportLines honor section toggles, completed/active scopes, and archived renewal cycles', () => {
  const activeTask = makeMockTask({
    id: 'tsk-active',
    title: 'Active Pump Maintenance',
    status: 'in_progress',
    description: 'Inspect main booster pump',
    todos: [
      { id: 'td-a1', title: 'Check pressure gauge', completed: false, createdAt: '2026-12-01T08:00:00Z' },
    ],
    updates: [
      {
        id: 'upd-a1',
        content: 'Ordered spare gasket',
        timestamp: '2026-12-02T09:00',
        author: 'Saleh',
        photos: [],
      },
    ],
    attachments: [
      {
        id: 'att-a1',
        name: 'pump-manual.pdf',
        type: 'file',
        mimeType: 'application/pdf',
        sizeBytes: 2048,
        url: 'data:application/pdf;base64,JVBERi0=',
        addedAt: '2026-12-02T09:00:00Z',
      },
    ],
    renewalHistory: [
      {
        id: 'ren-c1',
        cycleNumber: 1,
        dueDate: '2026-10-01',
        completedAt: '2026-10-01T15:00:00Z',
        title: 'Active Pump Maintenance',
        description: 'Cycle 1 description',
        priority: 'medium',
        status: 'completed',
        manualProgress: 100,
        todos: [{ id: 'td-c1', title: 'Cycle 1 check', completed: true, createdAt: '2026-10-01T08:00:00Z' }],
        updates: [{ id: 'upd-c1', content: 'Cycle 1 all good', timestamp: '2026-10-01T14:00', author: 'Saleh', photos: [] }],
        attachments: [],
      },
      {
        id: 'ren-c2',
        cycleNumber: 2,
        dueDate: '2026-11-01',
        completedAt: '2026-11-01T15:00:00Z',
        title: 'Active Pump Maintenance',
        description: 'Cycle 2 description',
        priority: 'medium',
        status: 'completed',
        manualProgress: 100,
        todos: [{ id: 'td-c2', title: 'Cycle 2 check', completed: true, createdAt: '2026-11-01T08:00:00Z' }],
        updates: [],
        attachments: [],
      },
    ],
  });

  const completedTask = makeMockTask({
    id: 'tsk-done',
    title: 'Completed Roof Waterproofing',
    status: 'completed',
    manualProgress: 100,
    todos: [],
  });

  const simpleDoneTask = makeMockTask({
    id: 'tsk-simple-done',
    title: 'Lock Roof Hatch',
    status: 'completed',
    simpleCompletion: true,
    todos: [],
  });

  const allTasks = [activeTask, completedTask, simpleDoneTask];

  // 1. Scope filtering: active only vs completed/archive only vs specific IDs
  const activeOnly = filterTasksForPdfExport(allTasks, {
    includeActiveTasks: true,
    includeCompletedTasks: false,
  });
  assert.deepEqual(
    activeOnly.map((t) => t.id),
    ['tsk-active']
  );

  const completedAndArchive = filterTasksForPdfExport(allTasks, {
    includeActiveTasks: false,
    includeCompletedTasks: true,
    includeRenewalHistory: true,
  });
  // Includes completed tasks AND activeTask because it has renewalHistory when includeRenewalHistory is true
  assert.deepEqual(
    completedAndArchive.map((t) => t.id),
    ['tsk-active', 'tsk-done', 'tsk-simple-done']
  );

  const completedOnlyNoRenewals = filterTasksForPdfExport(allTasks, {
    includeActiveTasks: false,
    includeCompletedTasks: true,
    includeRenewalHistory: false,
  });
  assert.deepEqual(
    completedOnlyNoRenewals.map((t) => t.id),
    ['tsk-done', 'tsk-simple-done']
  );

  const specificPicked = filterTasksForPdfExport(allTasks, {
    selectedTaskIds: ['tsk-done'],
  });
  assert.deepEqual(
    specificPicked.map((t) => t.id),
    ['tsk-done']
  );

  // 2. Selective PDF report lines honor toggled sections and selectedRenewalIds
  const t = TRANSLATIONS.en;
  const fullLines = buildTaskPdfReportLines(activeTask, 'en', t, {
    includeDescription: true,
    includeTodos: true,
    includeUpdates: true,
    includePhotos: true,
    includeFilesList: true,
    includeRenewalHistory: true,
  });
  const fullText = fullLines.map((l) => l.text).join('\n');
  assert.equal(fullText.includes('Inspect main booster pump'), true);
  assert.equal(fullText.includes('Check pressure gauge'), true);
  assert.equal(fullText.includes('Ordered spare gasket'), true);
  assert.equal(fullText.includes('pump-manual.pdf'), true);
  assert.equal(fullText.includes('Cycle 1 check'), true);
  assert.equal(fullText.includes('Cycle 2 check'), true);

  // Exclude description, updates, files, and restrict archived renewals to ren-c2 only
  const customLines = buildTaskPdfReportLines(activeTask, 'en', t, {
    includeDescription: false,
    includeTodos: true,
    includeUpdates: false,
    includePhotos: false,
    includeFilesList: false,
    includeRenewalHistory: true,
    selectedRenewalIds: ['ren-c2'],
  });
  const customText = customLines.map((l) => l.text).join('\n');
  assert.equal(customText.includes('Inspect main booster pump'), false);
  assert.equal(customText.includes('Check pressure gauge'), true);
  assert.equal(customText.includes('Ordered spare gasket'), false);
  assert.equal(customText.includes('pump-manual.pdf'), false);
  assert.equal(customText.includes('Cycle 1 check'), false);
  assert.equal(customText.includes('Cycle 2 check'), true);
});

test('nested task sub-folders, automatic completed-task subfolders (<Task Name> - <Date>), and sorting workspace files by task work cleanly', () => {
  // 1. Nested sub-folders creation, path resolution, descendant lookup, duplication, and safe deletion
  let task = makeMockTask({
    id: 'tsk-sub-1',
    title: 'Electrical Panel Upgrade',
    status: 'in_progress',
    todos: [],
    attachments: [
      {
        id: 'att-root-1',
        name: 'panel-photo.jpg',
        type: 'photo',
        mimeType: 'image/jpeg',
        sizeBytes: 4000,
        url: 'data:image/jpeg;base64,AAAA',
        addedAt: '2026-12-19T08:00:00Z',
      },
      {
        id: 'att-sub-1',
        name: 'permit-signed.pdf',
        type: 'file',
        mimeType: 'application/pdf',
        sizeBytes: 2500,
        url: 'data:application/pdf;base64,JVBERi0=',
        addedAt: '2026-12-19T08:05:00Z',
      },
    ],
  });

  const r1 = createAttachmentFolderInTask(task, 'Compliance', '2026-12-19T08:01:00Z');
  task = r1.task;
  const parentId = r1.createdFolder!.id;

  const r2 = createAttachmentFolderInTask(task, 'City Permits', '2026-12-19T08:02:00Z', parentId);
  task = r2.task;
  const childId = r2.createdFolder!.id;
  assert.equal(r2.createdFolder!.parentFolderId, parentId);

  task = moveAttachmentToFolderInTask(task, 'att-sub-1', childId, '2026-12-19T08:03:00Z');
  assert.equal(getAttachmentFolderPath(task.attachmentFolders, childId), 'Compliance / City Permits');

  const descendants = getAttachmentFolderDescendantIds(task.attachmentFolders, parentId);
  assert.equal(descendants.has(parentId), true);
  assert.equal(descendants.has(childId), true);

  const treeOptions = buildAttachmentFolderTreeOptions(task.attachmentFolders);
  assert.equal(treeOptions.length, 2);
  assert.equal(treeOptions[0].depth, 0);
  assert.equal(treeOptions[0].fullPath, 'Compliance');
  assert.equal(treeOptions[1].depth, 1);
  assert.equal(treeOptions[1].fullPath, 'Compliance / City Permits');

  // 2. Completing task automatically creates "<Task Name> - <YYYY-MM-DD>" subfolder and moves unfiled files into it
  const wsBefore: WorkspaceState = {
    folders: [{ id: 'fld-1', name: 'Main', createdAt: '2026-12-01T00:00:00Z' }],
    projects: [
      { id: 'prj-1', folderId: 'fld-1', name: 'Operations', description: '', createdAt: '2026-12-01T00:00:00Z' },
    ],
    tasks: [task],
  };

  const doneRes = toggleTaskDone(wsBefore, 'tsk-sub-1', '2026-12-19T12:00:00Z');
  const completedTask = doneRes.toggledTask!;
  assert.equal(completedTask.status, 'completed');
  const autoFolder = completedTask.attachmentFolders?.find((f) => f.isCompletedArchiveFolder);
  assert.ok(autoFolder);
  assert.equal(autoFolder!.name, 'Electrical Panel Upgrade - 2026-12-19');
  // Unfiled root attachment moved into the auto-created completed subfolder; already-filed sub-folder file stayed intact
  assert.equal(
    completedTask.attachments.find((a) => a.id === 'att-root-1')?.folderId,
    autoFolder!.id
  );
  assert.equal(
    completedTask.attachments.find((a) => a.id === 'att-sub-1')?.folderId,
    childId
  );

  // Calling ensureCompletedTaskFilesSubfolder again on the same date reuses the existing subfolder (no duplicate)
  const idempotent = ensureCompletedTaskFilesSubfolder(completedTask, '2026-12-19T12:30:00Z');
  assert.equal(idempotent.folder.id, autoFolder!.id);
  assert.equal(
    idempotent.task.attachmentFolders?.filter((f) => f.isCompletedArchiveFolder).length,
    1
  );

  // 3. Duplicating preserves nested parentFolderId links with remapped IDs
  const dupRes = duplicateTask(doneRes.state, 'tsk-sub-1', undefined, '2026-12-19T13:00:00Z');
  const dupTask = dupRes.duplicatedTask!;
  const dupParent = dupTask.attachmentFolders!.find((f) => f.name === 'Compliance')!;
  const dupChild = dupTask.attachmentFolders!.find((f) => f.name === 'City Permits')!;
  assert.equal(dupChild.parentFolderId, dupParent.id);
  assert.notEqual(dupParent.id, parentId);

  // 4. Deleting a parent folder safely promotes child sub-folders to root
  const afterDeleteParent = deleteAttachmentFolderInTask(completedTask, parentId, '2026-12-19T14:00:00Z');
  const promotedChild = afterDeleteParent.attachmentFolders!.find((f) => f.id === childId);
  assert.ok(promotedChild);
  assert.equal(promotedChild!.parentFolderId, undefined);

  // 5. Workspace Files Library indexes fullPath, parentFolderId, isCompletedArchiveFolder, and sorts by task
  const taskB = makeMockTask({
    id: 'tsk-alpha',
    folderId: 'fld-1',
    projectId: 'prj-1',
    project: 'Operations',
    title: 'Alpha Boiler Check',
    attachments: [
      {
        id: 'att-alpha-1',
        name: 'boiler.pdf',
        type: 'file',
        mimeType: 'application/pdf',
        sizeBytes: 1500,
        url: 'data:application/pdf;base64,JVBERi0=',
        addedAt: '2026-12-18T09:00:00Z',
      },
    ],
  });

  const library = collectWorkspaceFilesAndFolders(
    [completedTask, taskB],
    wsBefore.projects,
    'en'
  );
  const subFolderEntry = library.folders.find((f) => f.name === 'City Permits');
  assert.ok(subFolderEntry);
  assert.equal(subFolderEntry!.fullPath, 'Compliance / City Permits');
  assert.equal(subFolderEntry!.parentFolderId, `tsk-sub-1:${parentId}`);

  const autoFolderEntry = library.folders.find((f) => f.isCompletedArchiveFolder);
  assert.ok(autoFolderEntry);
  assert.equal(autoFolderEntry!.name, 'Electrical Panel Upgrade - 2026-12-19');

  const sortedByTaskAsc = sortWorkspaceFiles(library.files, 'task', 'asc');
  assert.equal(sortedByTaskAsc[0].taskTitle, 'Alpha Boiler Check');
  assert.equal(
    sortedByTaskAsc[sortedByTaskAsc.length - 1].taskTitle,
    'Electrical Panel Upgrade'
  );

  const sortedByTaskDesc = sortWorkspaceFiles(library.files, 'task', 'desc');
  assert.equal(sortedByTaskDesc[0].taskTitle, 'Electrical Panel Upgrade');
  assert.equal(
    sortedByTaskDesc[sortedByTaskDesc.length - 1].taskTitle,
    'Alpha Boiler Check'
  );
});

test('collectWorkspaceFilesAndFolders includes workspace List/Group info and filterWorkspaceFiles filters by list, group, task, folder name, and unfiled', () => {
  const workspaceFolders = [
    { id: 'list-ops', name: 'Operations', createdAt: '2026-12-01T00:00:00Z' },
    { id: 'list-fin', name: 'Finance', createdAt: '2026-12-01T00:00:00Z' },
  ];
  const projects = [
    {
      id: 'grp-maint',
      folderId: 'list-ops',
      name: 'Building Maintenance',
      description: '',
      createdAt: '2026-12-01T00:00:00Z',
    },
    {
      id: 'grp-hvac',
      folderId: 'list-ops',
      name: 'HVAC Systems',
      description: '',
      createdAt: '2026-12-01T00:00:00Z',
    },
    {
      id: 'grp-billing',
      folderId: 'list-fin',
      name: 'Vendor Billing',
      description: '',
      createdAt: '2026-12-01T00:00:00Z',
    },
  ];

  const t1 = makeMockTask({
    id: 'tsk-ops-1',
    folderId: 'list-ops',
    projectId: 'grp-maint',
    project: 'Building Maintenance',
    title: 'Roof Inspection',
    attachmentFolders: [
      { id: 'f-parent', name: 'Compliance', createdAt: '2026-12-02T00:00:00Z' },
      {
        id: 'f-child',
        name: 'Permits',
        parentFolderId: 'f-parent',
        createdAt: '2026-12-02T01:00:00Z',
      },
    ],
    attachments: [
      {
        id: 'a1',
        name: 'city-permit.pdf',
        type: 'file',
        mimeType: 'application/pdf',
        sizeBytes: 1200,
        url: 'data:application/pdf;base64,JVBERi0=',
        folderId: 'f-child',
        addedAt: '2026-12-05T10:00:00Z',
      },
      {
        id: 'a2',
        name: 'roof-photo.jpg',
        type: 'photo',
        mimeType: 'image/jpeg',
        sizeBytes: 3400,
        url: 'data:image/jpeg;base64,AAAA',
        addedAt: '2026-12-06T10:00:00Z',
      },
    ],
  });

  const t2 = makeMockTask({
    id: 'tsk-hvac-1',
    // Omit folderId to verify fallback resolution through project.folderId
    folderId: undefined,
    projectId: 'grp-hvac',
    project: 'HVAC Systems',
    title: 'Chiller Service',
    attachmentFolders: [
      { id: 'f-inv-1', name: 'Invoices', createdAt: '2026-12-03T00:00:00Z' },
    ],
    attachments: [
      {
        id: 'a3',
        name: 'chiller-invoice.pdf',
        type: 'file',
        mimeType: 'application/pdf',
        sizeBytes: 2100,
        url: 'data:application/pdf;base64,JVBERi0=',
        folderId: 'f-inv-1',
        addedAt: '2026-12-07T10:00:00Z',
      },
    ],
  });

  const t3 = makeMockTask({
    id: 'tsk-fin-1',
    folderId: 'list-fin',
    projectId: 'grp-billing',
    project: 'Vendor Billing',
    title: 'Q4 Settlements',
    attachmentFolders: [
      { id: 'f-inv-2', name: 'Invoices', createdAt: '2026-12-04T00:00:00Z' },
    ],
    attachments: [
      {
        id: 'a4',
        name: 'vendor-invoice.xlsx',
        type: 'file',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        sizeBytes: 4200,
        url: 'data:application/octet-stream;base64,AAAA',
        folderId: 'f-inv-2',
        addedAt: '2026-12-08T10:00:00Z',
      },
    ],
  });

  const { files, folders } = collectWorkspaceFilesAndFolders(
    [t1, t2, t3],
    projects,
    'en',
    workspaceFolders
  );

  // Verify fallback list resolution for t2 via project.folderId
  const chillerFile = files.find((f) => f.attachment.id === 'a3')!;
  assert.equal(chillerFile.workspaceFolderId, 'list-ops');
  assert.equal(chillerFile.workspaceFolderName, 'Operations');
  assert.equal(folders.find((fl) => fl.folderId === 'f-inv-1')?.workspaceFolderName, 'Operations');

  // Filter by List
  assert.equal(filterWorkspaceFiles(files, { listId: 'list-ops' }).length, 3);
  assert.equal(filterWorkspaceFiles(files, { listId: 'list-fin' }).length, 1);

  // Filter by Group
  assert.deepEqual(
    filterWorkspaceFiles(files, { groupId: 'grp-hvac' }).map((f) => f.attachment.name),
    ['chiller-invoice.pdf']
  );

  // Filter by shared Folder Name across Lists/Groups ("Invoices")
  assert.deepEqual(
    filterWorkspaceFiles(files, { folderName: 'Invoices' })
      .map((f) => f.attachment.name)
      .sort(),
    ['chiller-invoice.pdf', 'vendor-invoice.xlsx']
  );

  // Filter by parent Folder Name ("Compliance") matches nested sub-folder ("Compliance / Permits")
  assert.deepEqual(
    filterWorkspaceFiles(files, { folderName: 'Compliance' }).map((f) => f.attachment.name),
    ['city-permit.pdf']
  );

  // Filter by Unfiled
  assert.deepEqual(
    filterWorkspaceFiles(files, { folderName: 'unfiled' }).map((f) => f.attachment.name),
    ['roof-photo.jpg']
  );

  // Combined List + Folder Name filter
  assert.deepEqual(
    filterWorkspaceFiles(files, { listId: 'list-fin', folderName: 'Invoices' }).map(
      (f) => f.attachment.name
    ),
    ['vendor-invoice.xlsx']
  );

  // Search matches workspace List name
  assert.deepEqual(
    filterWorkspaceFiles(files, { searchQuery: 'Finance' }).map((f) => f.attachment.name),
    ['vendor-invoice.xlsx']
  );
});

test('moveSelectedTasks shifts single and multiple selected tasks up/down within scope while preserving other groups', () => {
  const initialState: WorkspaceState = {
    folders: [
      { id: 'fld-1', name: 'Operations', createdAt: '2026-12-01T00:00:00Z' },
    ],
    projects: [
      {
        id: 'prj-1',
        folderId: 'fld-1',
        name: 'Group A',
        description: '',
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'prj-2',
        folderId: 'fld-1',
        name: 'Group B',
        description: '',
        createdAt: '2026-12-01T00:00:00Z',
      },
    ],
    tasks: [
      makeMockTask({ id: 'a1', projectId: 'prj-1', title: 'A1' }),
      makeMockTask({ id: 'b1', projectId: 'prj-2', title: 'B1' }),
      makeMockTask({ id: 'a2', projectId: 'prj-1', title: 'A2' }),
      makeMockTask({ id: 'a3', projectId: 'prj-1', title: 'A3' }),
      makeMockTask({ id: 'b2', projectId: 'prj-2', title: 'B2' }),
      makeMockTask({ id: 'a4', projectId: 'prj-1', title: 'A4' }),
    ],
  };

  const getGroupAOrder = (s: WorkspaceState) =>
    s.tasks.filter((tsk) => tsk.projectId === 'prj-1').map((tsk) => tsk.id);

  // Move two non-contiguous tasks (a2, a4) up by 1 within Group A
  const afterUp = moveSelectedTasks(
    initialState,
    ['a1', 'a2', 'a3', 'a4'],
    ['a2', 'a4'],
    'up'
  );
  assert.deepEqual(getGroupAOrder(afterUp), ['a2', 'a1', 'a4', 'a3']);
  // Tasks in Group B stay at their exact original indices (1 and 4)
  assert.equal(afterUp.tasks[1].id, 'b1');
  assert.equal(afterUp.tasks[4].id, 'b2');

  // Move them back down by 1 within Group A
  const afterDown = moveSelectedTasks(
    afterUp,
    ['a2', 'a1', 'a4', 'a3'],
    ['a2', 'a4'],
    'down'
  );
  assert.deepEqual(getGroupAOrder(afterDown), ['a1', 'a2', 'a3', 'a4']);

  // Already at top edge: moving ['a1', 'a2'] up is a clean no-op
  const topNoOp = moveSelectedTasks(
    afterDown,
    ['a1', 'a2', 'a3', 'a4'],
    ['a1', 'a2'],
    'up'
  );
  assert.equal(topNoOp, afterDown);

  // Already at bottom edge: moving ['a3', 'a4'] down is a clean no-op
  const bottomNoOp = moveSelectedTasks(
    afterDown,
    ['a1', 'a2', 'a3', 'a4'],
    ['a3', 'a4'],
    'down'
  );
  assert.equal(bottomNoOp, afterDown);

  // Single selected task shift
  const singleMove = moveSelectedTasks(
    afterDown,
    ['a1', 'a2', 'a3', 'a4'],
    ['a3'],
    'up'
  );
  assert.deepEqual(getGroupAOrder(singleMove), ['a1', 'a3', 'a2', 'a4']);
});

test('Calendar PDF and Excel (CSV) builders group chronologically, label projected renewals, escape CSV, and handle empty periods', async () => {
  const { buildCalendarPdfReportLines, buildCalendarCsvReport } = await import(
    './pdfExport.ts'
  );
  const { TRANSLATIONS } = await import('../i18n/translations.ts');
  const t = TRANSLATIONS.en;

  const folders = [
    { id: 'fld-ops', name: 'Operations, East', createdAt: '2026-01-01T00:00:00Z' },
  ];
  const projects = [
    {
      id: 'prj-maint',
      folderId: 'fld-ops',
      name: 'HVAC "Primary"',
      description: '',
      createdAt: '2026-01-01T00:00:00Z',
    },
  ];

  const scheduledTask = makeMockTask({
    id: 'tsk-cal-1',
    projectId: 'prj-maint',
    title: 'Inspect Chillers, Floor 2',
    dueDate: '2026-11-10',
    dueTime: '09:30',
    priority: 'high',
    status: 'in_progress',
    recurrence: { frequency: 'monthly', interval: 1 },
    tags: [{ id: 'tg-1', label: 'Safety', color: 'rose' }],
  });

  const simpleDoneTask = makeMockTask({
    id: 'tsk-cal-2',
    projectId: 'prj-maint',
    title: 'Submit Permit',
    dueDate: '2026-11-05',
    dueTime: '14:00',
    priority: 'medium',
    status: 'completed',
    simpleCompletion: true,
    todos: [],
  });

  const entries = [
    { task: scheduledTask, dateStr: '2026-12-10', isProjected: true },
    { task: scheduledTask, dateStr: '2026-11-10', isProjected: false },
    { task: simpleDoneTask, dateStr: '2026-11-05', isProjected: false },
  ];

  const meta = {
    periodLabel: '2026',
    rangeStart: '2026-01-01',
    rangeEnd: '2026-12-31',
    scopeLabel: 'All Tasks',
    viewMode: 'year' as const,
  };

  // PDF lines: sorted chronologically (Nov 5 -> Nov 10 -> Dec 10), projected badge present, simpleCompletion uses Done
  const pdfLines = buildCalendarPdfReportLines(
    entries,
    meta,
    projects,
    folders,
    'en',
    t
  );
  const allText = pdfLines.map((l) => l.text).join('\n');
  assert.equal(allText.includes('2026 (2026-01-01 – 2026-12-31)'), true);
  assert.equal(allText.includes('Submit Permit (Done)'), true);
  assert.equal(
    allText.includes(`[${t.calendarProjectedBadge}] Inspect Chillers, Floor 2`),
    true
  );
  assert.equal(allText.includes('Operations, East / HVAC "Primary"'), true);
  assert.equal(
    allText.indexOf('2026-11-05') < allText.indexOf('2026-11-10') &&
      allText.indexOf('2026-11-10') < allText.indexOf('2026-12-10'),
    true
  );

  // CSV report: headers + 3 sorted rows, proper RFC-4180 quoting for commas and quotes
  const csv = buildCalendarCsvReport(entries, projects, folders, 'en', t);
  const csvLines = csv.split('\r\n');
  assert.equal(csvLines.length, 4);
  assert.equal(
    csvLines[0],
    'Date,Time,Entry Type,Folder / List,Project Group,Task Title,Status,Priority,Progress,Recurrence,Tags'
  );
  assert.equal(csvLines[1].startsWith('2026-11-05,14:00,'), true);
  assert.equal(csvLines[1].includes('"Operations, East"'), true);
  assert.equal(csvLines[1].includes('"HVAC ""Primary"""'), true);
  assert.equal(csvLines[2].startsWith('2026-11-10,09:30,'), true);
  assert.equal(csvLines[2].includes('"Inspect Chillers, Floor 2"'), true);
  assert.equal(csvLines[2].includes('Safety'), true);
  assert.equal(csvLines[3].startsWith('2026-12-10,09:30,'), true);
  assert.equal(csvLines[3].includes(t.calendarProjectedBadge), true);

  // Empty period handling
  const emptyPdfLines = buildCalendarPdfReportLines(
    [],
    meta,
    projects,
    folders,
    'en',
    t
  );
  assert.equal(
    emptyPdfLines.some((l) => l.text === t.calendarNoTasksOnDay),
    true
  );
  const emptyCsvLines = buildCalendarCsvReport([], projects, folders, 'en', t).split(
    '\r\n'
  );
  assert.equal(emptyCsvLines.length, 1);
});

test('Google Drive token freshness check and linked-account persistence behave accurately across restarts and explicit sign-out', async () => {
  // Stub minimal browser localStorage so googleDriveBackup meta persistence can be verified in Node
  const store = new Map<string, string>();
  const prevWindow = (globalThis as any).window;
  (globalThis as any).window = {
    localStorage: {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => {
        store.set(k, String(v));
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  };

  try {
    const {
      isDriveTokenFresh,
      saveGoogleDriveMeta,
      loadGoogleDriveMeta,
      isGoogleDriveAccountLinked,
      signOutGoogleDrive,
    } = await import('./googleDriveBackup.ts');

    // Token freshness logic (strictly in-memory TTL checks)
    const now = 1_700_000_000_000;
    assert.equal(isDriveTokenFresh(null, now + 3600_000, now), false);
    assert.equal(isDriveTokenFresh('tok-valid', now + 120_000, now, 60_000), true);
    assert.equal(isDriveTokenFresh('tok-expiring', now + 30_000, now, 60_000), false);
    assert.equal(isDriveTokenFresh('tok-expired', now - 1_000, now, 60_000), false);

    // Initially no account linked
    assert.equal(isGoogleDriveAccountLinked(), false);

    // Saving connected account metadata keeps the account linked across app restarts
    saveGoogleDriveMeta({
      isConfigured: true,
      folderId: 'fld-drive-1',
      folderName: 'TaskTracker_Backup',
      lastBackupAt: '2026-12-20T10:00:00Z',
      lastBackupFileId: 'file-123',
      lastBackupBytes: 4096,
      autoSyncOnChange: true,
      connectedEmail: 'user@example.com',
      connectedDisplayName: 'Test User',
    });
    assert.equal(isGoogleDriveAccountLinked(), true);
    assert.equal(loadGoogleDriveMeta().connectedEmail, 'user@example.com');

    // Explicit sign-out clears linked account email while preserving Drive folder preference
    await signOutGoogleDrive();
    assert.equal(isGoogleDriveAccountLinked(), false);
    const metaAfterSignOut = loadGoogleDriveMeta();
    assert.equal(metaAfterSignOut.connectedEmail, undefined);
    assert.equal(metaAfterSignOut.folderId, 'fld-drive-1');
    assert.equal(metaAfterSignOut.folderName, 'TaskTracker_Backup');
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = prevWindow;
    }
  }
});

test('AI model preference defaults to latest Gemini Flash (gemini-helium) and persists valid selections', async () => {
  const store = new Map<string, string>();
  const prevWindow = (globalThis as any).window;
  const prevLocalStorage = (globalThis as any).localStorage;
  const mockLocalStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
  (globalThis as any).window = { localStorage: mockLocalStorage };
  (globalThis as any).localStorage = mockLocalStorage;

  try {
    const {
      AI_MODEL_STORAGE_KEY,
      DEFAULT_AI_MODEL,
      AI_MODEL_OPTIONS,
      loadAiModel,
      saveAiModel,
    } = await import('./offlineStorage.ts');

    assert.equal(DEFAULT_AI_MODEL, 'gemini-helium');
    assert.equal(AI_MODEL_OPTIONS.length >= 3, true);
    assert.equal(loadAiModel(), 'gemini-helium');

    saveAiModel('gemini-3.5-flash-lite');
    assert.equal(loadAiModel(), 'gemini-3.5-flash-lite');

    saveAiModel('gemini-4-hydrogen');
    assert.equal(loadAiModel(), 'gemini-4-hydrogen');

    // Invalid stored value safely falls back to default Gemini Flash
    store.set(AI_MODEL_STORAGE_KEY, 'non-existent-model');
    assert.equal(loadAiModel(), 'gemini-helium');
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = prevWindow;
    }
    if (prevLocalStorage === undefined) {
      delete (globalThis as any).localStorage;
    } else {
      (globalThis as any).localStorage = prevLocalStorage;
    }
  }
});

test('Smart task import detects file types, normalizes extracted plans, and applies all 4 destination modes cleanly', async () => {
  const {
    detectImportFileSourceType,
    normalizeExtractedImportPlan,
    applyExtractedTasksToWorkspace,
  } = await import('./taskImport.ts');

  // 1. Source type detection
  assert.equal(detectImportFileSourceType('schedule.pdf'), 'pdf');
  assert.equal(detectImportFileSourceType('report.PDF'), 'pdf');
  assert.equal(detectImportFileSourceType('tasks.xlsx'), 'excel');
  assert.equal(detectImportFileSourceType('legacy.xls'), 'excel');
  assert.equal(detectImportFileSourceType('export.csv'), 'excel');
  assert.equal(detectImportFileSourceType('notes.txt'), 'text');
  assert.equal(detectImportFileSourceType('outline.md'), 'text');

  // 2. Plan normalization drops empty titles and sanitizes dates/priorities/statuses
  const plan = normalizeExtractedImportPlan(
    {
      suggestedFolderName: '  Q4 Launch  ',
      groups: [
        {
          groupName: '  Backend  ',
          tasks: [
            {
              title: '  Build import endpoint  ',
              description: 'Support PDF & Excel',
              priority: 'critical',
              status: 'in_progress',
              dueDate: '2026-12-25',
              todos: [
                { title: 'Add schema validation', completed: true, subTodos: [] },
                { title: '   ', completed: false, subTodos: [] },
                { title: 'Write tests', completed: false, subTodos: [] },
              ],
            },
            {
              title: '   ',
              priority: 'high',
            },
          ],
        },
        {
          groupName: 'Frontend',
          tasks: [
            {
              title: 'Create import modal',
              priority: 'invalid-prio',
              status: 'weird-status',
              dueDate: 'not-a-date',
              todos: [{ title: 'Add 4 destination modes', completed: false, subTodos: [] }],
            },
          ],
        },
      ],
    },
    'Imported Tasks',
    'General'
  );

  assert.equal(plan.suggestedFolderName, 'Q4 Launch');
  assert.equal(plan.groups.length, 2);
  assert.equal(plan.groups[0].groupName, 'Backend');
  assert.equal(plan.groups[0].tasks.length, 1);
  assert.equal(plan.groups[0].tasks[0].title, 'Build import endpoint');
  assert.equal(plan.groups[0].tasks[0].priority, 'critical');
  assert.equal(plan.groups[0].tasks[0].status, 'in_progress');
  assert.equal(plan.groups[0].tasks[0].dueDate, '2026-12-25');
  assert.equal(plan.groups[0].tasks[0].todos.length, 2);
  assert.equal(plan.groups[1].tasks[0].priority, 'medium');
  assert.equal(plan.groups[1].tasks[0].status, 'todo');
  assert.equal(plan.groups[1].tasks[0].dueDate, '');

  const allTaskIds = new Set(plan.groups.flatMap((g) => g.tasks.map((t) => t.tempId)));

  const baseState: WorkspaceState = {
    folders: [
      { id: 'fld-existing', name: 'Existing Folder', createdAt: '2026-11-01T00:00:00Z' },
    ],
    projects: [
      {
        id: 'prj-existing',
        folderId: 'fld-existing',
        name: 'Existing Group',
        description: '',
        createdAt: '2026-11-01T00:00:00Z',
      },
    ],
    tasks: [
      makeMockTask({
        id: 'tsk-existing',
        folderId: 'fld-existing',
        projectId: 'prj-existing',
        project: 'Existing Group',
        title: 'Existing Target Task',
        simpleCompletion: true,
        todos: [],
      }),
    ],
  };

  // Mode 1: Create new folder & new groups
  const mode1 = applyExtractedTasksToWorkspace(
    baseState,
    plan,
    {
      mode: 'create_folder_and_groups',
      selectedTaskIds: allTaskIds,
      newFolderName: 'Imported Roadmap',
      groupNameOverrides: { [plan.groups[0].tempId]: 'Server API' },
    },
    '2026-12-20T12:00:00Z'
  );
  assert.equal(mode1.importedCount, 2);
  assert.equal(mode1.createdFolderId !== undefined, true);
  assert.equal(mode1.createdProjectIds.length, 2);
  assert.equal(mode1.state.folders.length, 2);
  assert.equal(mode1.state.folders[1].name, 'Imported Roadmap');
  assert.equal(mode1.state.projects.length, 3);
  assert.equal(mode1.state.projects[1].name, 'Server API');
  assert.equal(mode1.state.tasks.length, 3);
  assert.equal(mode1.targetNode?.type, 'folder');

  // Mode 2: Create new groups inside an existing folder (with selective task filter)
  const mode2 = applyExtractedTasksToWorkspace(
    baseState,
    plan,
    {
      mode: 'existing_folder_new_groups',
      selectedTaskIds: new Set([plan.groups[1].tasks[0].tempId]),
      targetFolderId: 'fld-existing',
    },
    '2026-12-20T12:05:00Z'
  );
  assert.equal(mode2.importedCount, 1);
  assert.equal(mode2.state.folders.length, 1);
  assert.equal(mode2.state.projects.length, 2);
  assert.equal(mode2.state.projects[1].folderId, 'fld-existing');
  assert.equal(mode2.state.projects[1].name, 'Frontend');
  assert.equal(mode2.state.tasks.length, 2);
  assert.equal(mode2.targetNode?.type, 'project');

  // Mode 3: Add directly to an existing group (zero new folders or groups)
  const mode3 = applyExtractedTasksToWorkspace(
    baseState,
    plan,
    {
      mode: 'existing_group',
      selectedTaskIds: allTaskIds,
      targetProjectId: 'prj-existing',
      simpleCompletion: true,
    },
    '2026-12-20T12:10:00Z'
  );
  assert.equal(mode3.importedCount, 2);
  assert.equal(mode3.state.folders.length, 1);
  assert.equal(mode3.state.projects.length, 1);
  assert.equal(mode3.state.tasks.length, 3);
  assert.equal(
    mode3.state.tasks
      .slice(1)
      .every((t) => t.projectId === 'prj-existing' && t.simpleCompletion === true),
    true
  );
  assert.deepEqual(mode3.targetNode, { type: 'project', id: 'prj-existing' });

  // Mode 4: Add as subtasks/checklist items into an existing task
  const mode4 = applyExtractedTasksToWorkspace(
    baseState,
    plan,
    {
      mode: 'existing_task_subtasks',
      selectedTaskIds: allTaskIds,
      targetTaskId: 'tsk-existing',
    },
    '2026-12-20T12:15:00Z'
  );
  assert.equal(mode4.importedCount, 2);
  assert.equal(mode4.state.folders.length, 1);
  assert.equal(mode4.state.projects.length, 1);
  assert.equal(mode4.state.tasks.length, 1);
  const updatedTask = mode4.state.tasks[0];
  assert.equal(updatedTask.simpleCompletion, false);
  assert.equal(updatedTask.todos.length, 2);
  assert.equal(
    updatedTask.todos[0].title,
    'Build import endpoint — Support PDF & Excel'
  );
  assert.equal(updatedTask.todos[0].subTodos?.length, 2);
  assert.equal(updatedTask.todos[0].subTodos?.[0].todoId, updatedTask.todos[0].id);
  assert.equal(updatedTask.todos[1].title, 'Create import modal');
  assert.equal(updatedTask.todos[1].subTodos?.length, 1);
  assert.deepEqual(mode4.targetNode, { type: 'task', id: 'tsk-existing' });
});

test('Multilingual AI task import normalizes Hebrew, Arabic, and English priorities, statuses, and regional/Arabic-Indic dates cleanly', async () => {
  const { normalizeExtractedImportPlan, detectImportFileSourceType } = await import(
    './taskImport.ts'
  );

  assert.equal(detectImportFileSourceType('budget.xlsm'), 'excel');
  assert.equal(detectImportFileSourceType('data.xlsb'), 'excel');
  assert.equal(detectImportFileSourceType('plan.ods'), 'excel');
  assert.equal(detectImportFileSourceType('list.tsv'), 'excel');

  const plan = normalizeExtractedImportPlan(
    {
      suggestedFolderName: 'פרויקט שיפוץ / مشروع صيانة',
      groups: [
        {
          groupName: 'חשמל',
          tasks: [
            {
              title: 'בדיקת לוח חשמל ראשי',
              priority: 'דחוף',
              status: 'בוצע',
              dueDate: '25/12/2026',
              dueTime: '9:30',
              todos: [],
            },
            {
              title: 'החלפת תאורה בחצר',
              priority: 'גבוהה',
              status: 'בביצוע',
              dueDate: '28.12.2026',
              todos: [],
            },
          ],
        },
        {
          groupName: 'الصيانة العامة',
          tasks: [
            {
              title: 'فحص نظام التكييف',
              priority: 'عالية',
              status: 'قيد التنفيذ',
              dueDate: '٢٠٢٦-١٢-٣٠',
              dueTime: '١٤:١٥',
              todos: [{ title: 'تنظيف الفلاتر', completed: false, subTodos: [] }],
            },
            {
              title: 'طلاء الجدران الخارجية',
              priority: 'منخفضة',
              status: 'مكتمل',
              dueDate: '31-12-2026',
              todos: [],
            },
          ],
        },
      ],
    },
    'משימות מיובאות',
    'כללי'
  );

  assert.equal(plan.groups.length, 2);
  assert.equal(plan.groups[0].tasks[0].priority, 'critical');
  assert.equal(plan.groups[0].tasks[0].status, 'completed');
  assert.equal(plan.groups[0].tasks[0].dueDate, '2026-12-25');
  assert.equal(plan.groups[0].tasks[0].dueTime, '09:30');
  assert.equal(plan.groups[0].tasks[1].priority, 'high');
  assert.equal(plan.groups[0].tasks[1].status, 'in_progress');
  assert.equal(plan.groups[0].tasks[1].dueDate, '2026-12-28');

  assert.equal(plan.groups[1].tasks[0].priority, 'high');
  assert.equal(plan.groups[1].tasks[0].status, 'in_progress');
  assert.equal(plan.groups[1].tasks[0].dueDate, '2026-12-30');
  assert.equal(plan.groups[1].tasks[0].dueTime, '14:15');
  assert.equal(plan.groups[1].tasks[1].priority, 'low');
  assert.equal(plan.groups[1].tasks[1].status, 'completed');
  assert.equal(plan.groups[1].tasks[1].dueDate, '2026-12-31');
});

test('spreadsheetParser extracts multi-sheet Hebrew/Arabic Excel workbooks with vertical merged cells and decodes UTF-8/UTF-16/Windows-1255 CSVs', async () => {
  const XLSX = await import('xlsx');
  const { extractSpreadsheetText, decodeDelimitedBuffer } = await import(
    './spreadsheetParser.ts'
  );

  // 1. Build real multi-sheet .xlsx workbook with Hebrew + Arabic sheets & vertical merge
  const wb = XLSX.utils.book_new();
  const wsHe = XLSX.utils.aoa_to_sheet([
    ['קטגוריה', 'משימה', 'תאריך יעד', 'סטטוס'],
    ['חשמל', 'בדיקת הארקה', '2026-12-22', 'לביצוע'],
    ['', 'התקנת מפסק פחת', '2026-12-24', 'בוצע'],
  ]);
  // Merge A2:A3 vertically ("חשמל" applies to both rows)
  wsHe['!merges'] = [{ s: { r: 1, c: 0 }, e: { r: 2, c: 0 } }];
  XLSX.utils.book_append_sheet(wb, wsHe, 'משימות חשמל');

  const wsAr = XLSX.utils.aoa_to_sheet([
    ['المجموعة', 'المهمة', 'الأولوية'],
    ['المطبخ', 'تركيب الإضاءة', 'عالية'],
  ]);
  XLSX.utils.book_append_sheet(wb, wsAr, 'خطة العمل');

  const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const extractedXlsx = extractSpreadsheetText(
    xlsxBuf.toString('base64'),
    'schedule.xlsx'
  );

  assert.equal(extractedXlsx.sheetCount, 2);
  assert.equal(extractedXlsx.rowCount, 5);
  assert.equal(extractedXlsx.content.includes('=== Sheet: משימות חשמל'), true);
  assert.equal(extractedXlsx.content.includes('=== Sheet: خطة العمل'), true);
  // Merged category "חשמל" should be filled down onto Row 3 as well!
  assert.equal(
    extractedXlsx.content.includes('Row 3: | חשמל | התקנת מפסק פחת |'),
    true
  );
  assert.equal(extractedXlsx.content.includes('تركيب الإضاءة'), true);

  // 2. UTF-16LE CSV (common Excel Unicode export)
  const utf16Text = 'משימה,עדיפות\nבדיקת דוד,גבוהה';
  const utf16Buf = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from(utf16Text, 'utf16le'),
  ]);
  assert.equal(decodeDelimitedBuffer(utf16Buf), utf16Text);

  // 3. Windows-1255 Hebrew legacy CSV bytes ("שלום" = 0xF9, 0xEC, 0xE5, 0xED)
  const win1255Buf = Buffer.from([0xf9, 0xec, 0xe5, 0xed, 0x2c, 0x31]);
  assert.equal(decodeDelimitedBuffer(win1255Buf), 'שלום,1');
});

test('filterCalendarTasks filters by folder/list (including legacy tasks resolved via project), group/project, renewingOnly, and tag', async () => {
  const { filterCalendarTasks } = await import('./taskLogic.ts');

  const projects = [
    {
      id: 'prj-a1',
      folderId: 'fld-a',
      name: 'Safety',
      description: '',
      createdAt: '2026-11-01T00:00:00Z',
    },
    {
      id: 'prj-a2',
      folderId: 'fld-a',
      name: 'Maintenance',
      description: '',
      createdAt: '2026-11-01T00:00:00Z',
    },
    {
      id: 'prj-b1',
      folderId: 'fld-b',
      name: 'Finance',
      description: '',
      createdAt: '2026-11-01T00:00:00Z',
    },
  ];

  const tasks = [
    makeMockTask({
      id: 'tsk-1',
      folderId: 'fld-a',
      projectId: 'prj-a1',
      recurrence: { frequency: 'monthly' },
      tags: [{ id: 'tg-1', label: 'Urgent', color: 'rose' }],
    }),
    // Legacy task missing direct folderId — should resolve via prj-a2 -> fld-a
    makeMockTask({
      id: 'tsk-2',
      folderId: undefined,
      projectId: 'prj-a2',
      recurrence: { frequency: 'none' },
      tags: [{ id: 'tg-2', label: 'Routine', color: 'blue' }],
    }),
    makeMockTask({
      id: 'tsk-3',
      folderId: 'fld-b',
      projectId: 'prj-b1',
      recurrence: { frequency: 'weekly' },
      tags: [{ id: 'tg-3', label: 'Urgent', color: 'rose' }],
    }),
  ];

  // ALL passthrough
  assert.deepEqual(
    filterCalendarTasks(tasks, projects, {}).map((t) => t.id),
    ['tsk-1', 'tsk-2', 'tsk-3']
  );

  // Filter by folder fld-a includes both explicit folderId and project-resolved folderId
  assert.deepEqual(
    filterCalendarTasks(tasks, projects, { folderId: 'fld-a' }).map((t) => t.id),
    ['tsk-1', 'tsk-2']
  );

  // Filter by folder fld-a + renewingOnly
  assert.deepEqual(
    filterCalendarTasks(tasks, projects, {
      folderId: 'fld-a',
      renewingOnly: true,
    }).map((t) => t.id),
    ['tsk-1']
  );

  // Filter by specific group/project
  assert.deepEqual(
    filterCalendarTasks(tasks, projects, { projectId: 'prj-a2' }).map((t) => t.id),
    ['tsk-2']
  );

  // Combine folder + group + tag
  assert.deepEqual(
    filterCalendarTasks(tasks, projects, {
      folderId: 'fld-b',
      projectId: 'prj-b1',
      tag: 'urgent',
    }).map((t) => t.id),
    ['tsk-3']
  );
});

test('chooseAuthoritativeWorkspace recovers full IndexedDB workspace when localStorage hits quota or lags behind', async () => {
  const { chooseAuthoritativeWorkspace } = await import('./offlineStorage.ts');

  const localWs: WorkspaceState = {
    folders: [{ id: 'f-seed', name: 'Seed', createdAt: '2026-01-01T00:00:00Z' }],
    projects: [],
    tasks: [],
  };
  const idbWs: WorkspaceState = {
    folders: [{ id: 'f-real', name: 'Real Projects', createdAt: '2026-12-20T00:00:00Z' }],
    projects: [],
    tasks: [makeMockTask({ id: 'tsk-with-files', title: 'Task With Heavy PDFs' })],
  };

  // 1. When localStorage overflowed its 5MB quota (`storedInIndexedDb: true`), always prefer IndexedDB
  const quotaPick = chooseAuthoritativeWorkspace(
    {
      workspace: localWs,
      meta: {
        lastSyncedAt: '2026-12-21T12:00:00Z',
        revisionCount: 10,
        storageBytes: 6_500_000,
        simulatedOffline: false,
        storedInIndexedDb: true,
      },
    },
    {
      workspace: idbWs,
      meta: {
        lastSyncedAt: '2026-12-21T12:00:00Z',
        revisionCount: 10,
        storageBytes: 6_500_000,
        simulatedOffline: false,
        storedInIndexedDb: true,
      },
    }
  );
  assert.equal(quotaPick.source, 'indexeddb');
  assert.equal(quotaPick.snapshot?.workspace.tasks[0].id, 'tsk-with-files');

  // 2. When IndexedDB has higher revisionCount, prefer IndexedDB
  const revPick = chooseAuthoritativeWorkspace(
    {
      workspace: localWs,
      meta: {
        lastSyncedAt: '2026-12-21T10:00:00Z',
        revisionCount: 3,
        storageBytes: 1024,
        simulatedOffline: false,
      },
    },
    {
      workspace: idbWs,
      meta: {
        lastSyncedAt: '2026-12-21T11:00:00Z',
        revisionCount: 5,
        storageBytes: 500_000,
        simulatedOffline: false,
      },
    }
  );
  assert.equal(revPick.source, 'indexeddb');
  assert.equal(revPick.snapshot?.workspace.folders[0].id, 'f-real');
});

test('createDriveAutoSyncQueue serializes concurrent edits without losing the newest snapshot and flushes immediately on demand', async () => {
  const { createDriveAutoSyncQueue } = await import('./googleDriveBackup.ts');

  const uploadedTaskCounts: number[] = [];
  let releaseFirstUpload: (() => void) | null = null;
  let callIndex = 0;

  const queue = createDriveAutoSyncQueue(async (payload) => {
    callIndex += 1;
    if (callIndex === 1) {
      await new Promise<void>((resolve) => {
        releaseFirstUpload = resolve;
      });
    }
    uploadedTaskCounts.push(payload.workspace.tasks.length);
    return true;
  });

  const wsWithTasks = (count: number): WorkspaceState => ({
    folders: [],
    projects: [],
    tasks: Array.from({ length: count }, (_, idx) =>
      makeMockTask({ id: `tsk-${idx + 1}`, title: `Task ${idx + 1}` })
    ),
  });

  // Start first upload immediately
  queue.enqueue({ workspace: wsWithTasks(1), lang: 'en', darkMode: false }, 0);
  // While first upload is still in flight, user rapidly adds 2 more tasks
  queue.enqueue({ workspace: wsWithTasks(2), lang: 'en', darkMode: false }, 600);
  queue.enqueue({ workspace: wsWithTasks(3), lang: 'en', darkMode: false }, 600);

  assert.equal(queue.hasPending(), true);
  // Release first upload -> queue should automatically coalesce and run follow-up with 3 tasks!
  releaseFirstUpload!();
  await new Promise((r) => setTimeout(r, 30));

  assert.deepEqual(uploadedTaskCounts, [1, 3]);
  assert.equal(queue.hasPending(), false);

  // Enqueue with debounce, then flush immediately (e.g., user switches apps)
  queue.enqueue({ workspace: wsWithTasks(4), lang: 'en', darkMode: false }, 5000);
  assert.equal(queue.hasPending(), true);
  const flushed = await queue.flushNow();
  assert.equal(flushed, true);
  assert.deepEqual(uploadedTaskCounts, [1, 3, 4]);
  assert.equal(queue.hasPending(), false);
});

test('Google Drive persisted token session hydrates across reloads, expires automatically, and tracks unsynced local changes', async () => {
  const localStore = new Map<string, string>();
  const sessionStore = new Map<string, string>();
  const prevWindow = (globalThis as any).window;
  (globalThis as any).window = {
    localStorage: {
      getItem: (k: string) => (localStore.has(k) ? localStore.get(k)! : null),
      setItem: (k: string, v: string) => {
        localStore.set(k, String(v));
      },
      removeItem: (k: string) => {
        localStore.delete(k);
      },
    },
    sessionStorage: {
      getItem: (k: string) => (sessionStore.has(k) ? sessionStore.get(k)! : null),
      setItem: (k: string, v: string) => {
        sessionStore.set(k, String(v));
      },
      removeItem: (k: string) => {
        sessionStore.delete(k);
      },
    },
  };

  try {
    const {
      GDRIVE_TOKEN_SESSION_KEY,
      getGoogleDriveAccessToken,
      loadGoogleDriveMeta,
      markGoogleDriveUnsyncedChange,
      signOutGoogleDrive,
    } = await import('./googleDriveBackup.ts');

    // Simulate returning to app after 5 minutes with a still-valid persisted token
    localStore.set(
      GDRIVE_TOKEN_SESSION_KEY,
      JSON.stringify({
        token: 'valid-reloaded-token',
        expiresAtMs: Date.now() + 25 * 60_000,
      })
    );
    assert.equal(getGoogleDriveAccessToken(), 'valid-reloaded-token');

    // Marking unsynced change persists across reloads
    markGoogleDriveUnsyncedChange('2026-12-21T12:30:00Z');
    const meta = loadGoogleDriveMeta();
    assert.equal(meta.hasUnsyncedChanges, true);
    assert.equal(meta.lastLocalChangeAt, '2026-12-21T12:30:00Z');

    // Explicit sign-out clears token from both memory and storage
    await signOutGoogleDrive();
    assert.equal(getGoogleDriveAccessToken(), null);
    assert.equal(localStore.has(GDRIVE_TOKEN_SESSION_KEY), false);

    // Expired token is rejected and purged automatically
    localStore.set(
      GDRIVE_TOKEN_SESSION_KEY,
      JSON.stringify({
        token: 'expired-token',
        expiresAtMs: Date.now() - 5_000,
      })
    );
    assert.equal(getGoogleDriveAccessToken(), null);
    assert.equal(localStore.has(GDRIVE_TOKEN_SESSION_KEY), false);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = prevWindow;
    }
  }
});










