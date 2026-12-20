import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Check,
  CheckSquare,
  FileSpreadsheet,
  FileText,
  FileUp,
  FolderPlus,
  Layers,
  ListChecks,
  Loader2,
  Sparkles,
  Square,
  Upload,
  X,
} from 'lucide-react';
import {
  LanguageCode,
  WorkspaceState,
} from '../types/task';
import {
  getPriorityLabel,
  resolveLocalizedText,
  TranslationDictionary,
} from '../i18n/translations';
import {
  AI_MODEL_OPTIONS,
  AiModelId,
  loadAiModel,
  saveAiModel,
} from '../utils/offlineStorage';
import { formatFileSize } from '../utils/taskLogic';
import {
  ApplyImportOptions,
  detectImportFileSourceType,
  ExtractedImportPlan,
  ImportDestinationMode,
  normalizeExtractedImportPlan,
} from '../utils/taskImport';

export interface ImportTasksModalContext {
  isOpen: boolean;
  defaultMode?: ImportDestinationMode;
  defaultFolderId?: string;
  defaultProjectId?: string;
  defaultTaskId?: string;
}

interface ImportTasksModalProps {
  context: ImportTasksModalContext;
  workspace: WorkspaceState;
  lang: LanguageCode;
  t: TranslationDictionary;
  onClose: () => void;
  onConfirmImport: (
    plan: ExtractedImportPlan,
    options: ApplyImportOptions
  ) => void;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Failed to read text file.'));
    reader.readAsText(file);
  });
}

export const ImportTasksModal: React.FC<ImportTasksModalProps> = ({
  context,
  workspace,
  lang,
  t,
  onClose,
  onConfirmImport,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<'source' | 'configure'>('source');
  const [sourceTab, setSourceTab] = useState<'text' | 'file'>('text');
  const [rawText, setRawText] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedModel, setSelectedModel] = useState<AiModelId>(() =>
    loadAiModel()
  );
  const [outputLang, setOutputLang] = useState<'auto' | LanguageCode>('auto');
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isExtracting, setIsExtracting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Extracted plan & user customization state
  const [plan, setPlan] = useState<ExtractedImportPlan | null>(null);
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(
    new Set()
  );
  const [destinationMode, setDestinationMode] =
    useState<ImportDestinationMode>('create_folder_and_groups');
  const [newFolderName, setNewFolderName] = useState('');
  const [groupNameOverrides, setGroupNameOverrides] = useState<
    Record<string, string>
  >({});
  const [targetFolderId, setTargetFolderId] = useState<string>('');
  const [targetProjectId, setTargetProjectId] = useState<string>('');
  const [targetTaskId, setTargetTaskId] = useState<string>('');
  const [simpleCompletion, setSimpleCompletion] = useState<boolean>(false);

  // Reset modal cleanly every time it opens
  useEffect(() => {
    if (!context.isOpen) return;
    setStep('source');
    setSourceTab('text');
    setRawText('');
    setSelectedFile(null);
    setSelectedModel(loadAiModel());
    setOutputLang('auto');
    setIsDraggingFile(false);
    setIsExtracting(false);
    setErrorMsg(null);
    setPlan(null);
    setSelectedTaskIds(new Set());
    setSimpleCompletion(false);

    const fallbackFolderId =
      context.defaultFolderId || workspace.folders[0]?.id || '';
    const projectsInFallbackFolder = workspace.projects.filter(
      (p) => p.folderId === fallbackFolderId
    );
    const fallbackProjectId =
      context.defaultProjectId ||
      projectsInFallbackFolder[0]?.id ||
      workspace.projects[0]?.id ||
      '';
    const tasksInFallbackProject = workspace.tasks.filter(
      (tsk) => tsk.projectId === fallbackProjectId
    );
    const fallbackTaskId =
      context.defaultTaskId ||
      tasksInFallbackProject[0]?.id ||
      workspace.tasks[0]?.id ||
      '';

    setTargetFolderId(fallbackFolderId);
    setTargetProjectId(fallbackProjectId);
    setTargetTaskId(fallbackTaskId);

    if (context.defaultMode) {
      setDestinationMode(context.defaultMode);
    } else if (context.defaultTaskId) {
      setDestinationMode('existing_task_subtasks');
    } else if (context.defaultProjectId) {
      setDestinationMode('existing_group');
    } else if (context.defaultFolderId) {
      setDestinationMode('existing_folder_new_groups');
    } else {
      setDestinationMode('create_folder_and_groups');
    }
  }, [
    context.isOpen,
    context.defaultMode,
    context.defaultFolderId,
    context.defaultProjectId,
    context.defaultTaskId,
    workspace.folders,
    workspace.projects,
    workspace.tasks,
  ]);

  const projectsForTargetFolder = useMemo(
    () => workspace.projects.filter((p) => p.folderId === targetFolderId),
    [workspace.projects, targetFolderId]
  );

  const tasksForTargetProject = useMemo(
    () => workspace.tasks.filter((tsk) => tsk.projectId === targetProjectId),
    [workspace.tasks, targetProjectId]
  );

  // Keep cascading Folder -> Group -> Task dropdowns valid
  useEffect(() => {
    if (!targetFolderId && workspace.folders[0]) {
      setTargetFolderId(workspace.folders[0].id);
      return;
    }
    if (
      projectsForTargetFolder.length > 0 &&
      !projectsForTargetFolder.some((p) => p.id === targetProjectId)
    ) {
      setTargetProjectId(projectsForTargetFolder[0].id);
    }
  }, [targetFolderId, projectsForTargetFolder, targetProjectId, workspace.folders]);

  useEffect(() => {
    if (
      tasksForTargetProject.length > 0 &&
      !tasksForTargetProject.some((tsk) => tsk.id === targetTaskId)
    ) {
      setTargetTaskId(tasksForTargetProject[0].id);
    }
  }, [targetProjectId, tasksForTargetProject, targetTaskId]);

  const allExtractedTaskIds = useMemo(() => {
    if (!plan) return [];
    return plan.groups.flatMap((g) => g.tasks.map((tsk) => tsk.tempId));
  }, [plan]);

  if (!context.isOpen) return null;

  const handleModelChange = (modelId: AiModelId) => {
    const saved = saveAiModel(modelId);
    setSelectedModel(saved);
  };

  const acceptFile = (file: File | undefined | null) => {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      setErrorMsg(t.importFileTooLargeError);
      return;
    }
    setSelectedFile(file);
    setSourceTab('file');
    setErrorMsg(null);
  };

  const handleFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    acceptFile(e.target.files?.[0]);
    e.target.value = '';
  };

  const handleDropFile = (e: React.DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(false);
    acceptFile(e.dataTransfer.files?.[0]);
  };

  const handleExtract = async () => {
    setErrorMsg(null);
    setIsExtracting(true);
    try {
      const now = new Date();
      const clientToday = `${now.getFullYear()}-${String(
        now.getMonth() + 1
      ).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

      let body: Record<string, unknown>;

      if (sourceTab === 'text') {
        if (!rawText.trim()) {
          setErrorMsg(t.importNoTasksFoundError);
          setIsExtracting(false);
          return;
        }
        body = {
          sourceType: 'text',
          model: selectedModel,
          lang,
          outputLang,
          clientToday,
          text: rawText.trim(),
        };
      } else {
        if (!selectedFile) {
          setErrorMsg(t.importDropzoneTitle);
          setIsExtracting(false);
          return;
        }
        const detectedType = detectImportFileSourceType(
          selectedFile.name,
          selectedFile.type
        );
        if (detectedType === 'text') {
          const fileText = await readFileAsText(selectedFile);
          body = {
            sourceType: 'text',
            model: selectedModel,
            lang,
            outputLang,
            clientToday,
            fileName: selectedFile.name,
            text: fileText,
          };
        } else {
          const base64 = await readFileAsBase64(selectedFile);
          body = {
            sourceType: detectedType,
            model: selectedModel,
            lang,
            outputLang,
            clientToday,
            fileName: selectedFile.name,
            mimeType: selectedFile.type || undefined,
            fileBase64: base64,
          };
        }
      }

      const response = await fetch('/api/import/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        plan?: unknown;
        error?: string;
      };

      if (!response.ok) {
        throw new Error(
          payload.error || `Extraction failed (${response.status}).`
        );
      }

      const fallbackFolder = selectedFile
        ? selectedFile.name.replace(/\.[^/.]+$/, '')
        : t.importFallbackFolderName;
      const normalized = normalizeExtractedImportPlan(
        payload.plan,
        fallbackFolder,
        t.importFallbackGroupName
      );

      const allIds = normalized.groups.flatMap((g) =>
        g.tasks.map((tsk) => tsk.tempId)
      );
      if (allIds.length === 0) {
        setErrorMsg(t.importNoTasksFoundError);
        return;
      }

      setPlan(normalized);
      setNewFolderName(normalized.suggestedFolderName);
      setGroupNameOverrides(
        Object.fromEntries(
          normalized.groups.map((g) => [g.tempId, g.groupName])
        )
      );
      setSelectedTaskIds(new Set(allIds));
      setStep('configure');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to extract tasks.'
      );
    } finally {
      setIsExtracting(false);
    }
  };

  const toggleSelectTask = (tempId: string) => {
    setSelectedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(tempId)) {
        next.delete(tempId);
      } else {
        next.add(tempId);
      }
      return next;
    });
  };

  const allSelected =
    allExtractedTaskIds.length > 0 &&
    selectedTaskIds.size === allExtractedTaskIds.length;

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedTaskIds(new Set());
    } else {
      setSelectedTaskIds(new Set(allExtractedTaskIds));
    }
  };

  const canConfirmImport = (() => {
    if (!plan || selectedTaskIds.size === 0) return false;
    if (destinationMode === 'existing_folder_new_groups') {
      return Boolean(targetFolderId);
    }
    if (destinationMode === 'existing_group') {
      return Boolean(targetProjectId);
    }
    if (destinationMode === 'existing_task_subtasks') {
      return Boolean(targetTaskId);
    }
    return true;
  })();

  const handleConfirm = () => {
    if (!plan || !canConfirmImport) return;
    onConfirmImport(plan, {
      mode: destinationMode,
      selectedTaskIds,
      newFolderName: newFolderName.trim() || plan.suggestedFolderName,
      groupNameOverrides,
      targetFolderId,
      targetProjectId,
      targetTaskId,
      simpleCompletion,
    });
    onClose();
  };

  const hasExistingFolders = workspace.folders.length > 0;
  const hasExistingProjects = workspace.projects.length > 0;
  const hasExistingTasks = workspace.tasks.length > 0;

  return (
    <div
      data-testid="import-tasks-modal"
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isExtracting) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[92dvh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-violet-50 dark:bg-violet-950/60 border border-violet-200 dark:border-violet-800/70 flex items-center justify-center text-violet-600 dark:text-violet-400 shrink-0">
              <Sparkles className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 leading-snug">
                {t.importTasksModalTitle}
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                {t.importTasksModalSubtitle}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isExtracting}
            aria-label={t.cancel}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {step === 'source' && (
            <>
              {/* Source Tabs + Active Model Selector */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 p-0.5">
                  <button
                    type="button"
                    data-testid="import-tab-text"
                    onClick={() => {
                      setSourceTab('text');
                      setErrorMsg(null);
                    }}
                    className={`h-8 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      sourceTab === 'text'
                        ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.importSourceTextTab}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="import-tab-file"
                    onClick={() => {
                      setSourceTab('file');
                      setErrorMsg(null);
                    }}
                    className={`h-8 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      sourceTab === 'file'
                        ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.importSourceFileTab}</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {t.importOutputLangLabel}:
                    </span>
                    <select
                      data-testid="import-output-lang-select"
                      value={outputLang}
                      onChange={(e) =>
                        setOutputLang(e.target.value as 'auto' | LanguageCode)
                      }
                      className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="auto">{t.importOutputLangAuto}</option>
                      <option value="en">English</option>
                      <option value="ar">العربية</option>
                      <option value="he">עברית</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {t.importModelActiveLabel}:
                    </span>
                    <select
                      data-testid="import-model-select"
                      value={selectedModel}
                      onChange={(e) =>
                        handleModelChange(e.target.value as AiModelId)
                      }
                      className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {AI_MODEL_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                          {opt.isDefault ? ` (${t.aiModelDefaultBadge})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Source Input Area */}
              {sourceTab === 'text' ? (
                <div>
                  <textarea
                    data-testid="import-text-input"
                    dir="auto"
                    rows={8}
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    placeholder={t.importTextPlaceholder}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 px-3.5 py-3 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"
                  />
                </div>
              ) : (
                <div className="space-y-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.xlsx,.xls,.xlsm,.xlsb,.ods,.csv,.tsv,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/vnd.oasis.opendocument.spreadsheet,text/csv,text/tab-separated-values,text/plain"
                    onChange={handleFilePicked}
                    className="hidden"
                  />
                  <button
                    type="button"
                    data-testid="import-file-dropzone"
                    onClick={() => fileInputRef.current?.click()}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!isDraggingFile) setIsDraggingFile(true);
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setIsDraggingFile(false);
                    }}
                    onDrop={handleDropFile}
                    className={`w-full rounded-xl border-2 border-dashed p-6 sm:p-8 flex flex-col items-center justify-center text-center gap-2 transition-colors cursor-pointer ${
                      isDraggingFile
                        ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                        : 'border-slate-300 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-500 bg-slate-50/70 dark:bg-slate-950/60'
                    }`}
                  >
                    <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800/70 flex items-center justify-center text-blue-600 dark:text-blue-400">
                      <Upload className="w-5 h-5" />
                    </div>
                    <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {t.importDropzoneTitle}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t.importDropzoneHint}
                    </p>
                  </button>

                  {selectedFile && (
                    <div
                      data-testid="import-selected-file-chip"
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50/70 dark:bg-blue-950/30"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <FileUp className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {selectedFile.name}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {formatFileSize(selectedFile.size)}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedFile(null)}
                        aria-label={t.delete}
                        className="p-1 rounded-md text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {errorMsg && (
                <div
                  data-testid="import-error-banner"
                  className="flex items-start gap-2 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}
            </>
          )}

          {step === 'configure' && plan && (
            <div className="space-y-4">
              {/* Destination Mode Selector (4 explicit user choices) */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {t.importDestinationLabel}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    data-testid="import-mode-create-folder-groups"
                    onClick={() => setDestinationMode('create_folder_and_groups')}
                    className={`flex items-start gap-2.5 p-3 rounded-xl border text-start transition-colors cursor-pointer ${
                      destinationMode === 'create_folder_and_groups'
                        ? 'border-blue-600 dark:border-blue-500 bg-blue-50/80 dark:bg-blue-950/40'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <FolderPlus className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        {t.importModeCreateFolderAndGroups}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                        {t.importModeCreateFolderAndGroupsDesc}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    data-testid="import-mode-existing-folder-new-groups"
                    disabled={!hasExistingFolders}
                    onClick={() =>
                      setDestinationMode('existing_folder_new_groups')
                    }
                    className={`flex items-start gap-2.5 p-3 rounded-xl border text-start transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      destinationMode === 'existing_folder_new_groups'
                        ? 'border-blue-600 dark:border-blue-500 bg-blue-50/80 dark:bg-blue-950/40'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <Layers className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        {t.importModeExistingFolderNewGroups}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                        {t.importModeExistingFolderNewGroupsDesc}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    data-testid="import-mode-existing-group"
                    disabled={!hasExistingProjects}
                    onClick={() => setDestinationMode('existing_group')}
                    className={`flex items-start gap-2.5 p-3 rounded-xl border text-start transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      destinationMode === 'existing_group'
                        ? 'border-blue-600 dark:border-blue-500 bg-blue-50/80 dark:bg-blue-950/40'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        {t.importModeExistingGroup}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                        {t.importModeExistingGroupDesc}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    data-testid="import-mode-existing-task-subtasks"
                    disabled={!hasExistingTasks}
                    onClick={() => setDestinationMode('existing_task_subtasks')}
                    className={`flex items-start gap-2.5 p-3 rounded-xl border text-start transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      destinationMode === 'existing_task_subtasks'
                        ? 'border-blue-600 dark:border-blue-500 bg-blue-50/80 dark:bg-blue-950/40'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <ListChecks className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        {t.importModeSubtasksOfTask}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                        {t.importModeSubtasksOfTaskDesc}
                      </p>
                    </div>
                  </button>
                </div>
              </div>

              {/* Destination Specific Controls */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-3">
                {destinationMode === 'create_folder_and_groups' && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      {t.importNewFolderNameLabel}
                    </label>
                    <input
                      type="text"
                      dir="auto"
                      data-testid="import-new-folder-name-input"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                )}

                {(destinationMode === 'existing_folder_new_groups' ||
                  destinationMode === 'existing_group' ||
                  destinationMode === 'existing_task_subtasks') && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        {t.importTargetFolderLabel}
                      </label>
                      <select
                        data-testid="import-target-folder-select"
                        value={targetFolderId}
                        onChange={(e) => setTargetFolderId(e.target.value)}
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        {workspace.folders.map((fld) => (
                          <option key={fld.id} value={fld.id}>
                            {resolveLocalizedText(
                              fld.name,
                              fld.localizedName,
                              lang
                            )}
                          </option>
                        ))}
                      </select>
                    </div>

                    {(destinationMode === 'existing_group' ||
                      destinationMode === 'existing_task_subtasks') && (
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                          {t.importTargetGroupLabel}
                        </label>
                        <select
                          data-testid="import-target-group-select"
                          value={targetProjectId}
                          onChange={(e) => setTargetProjectId(e.target.value)}
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                        >
                          {projectsForTargetFolder.map((prj) => (
                            <option key={prj.id} value={prj.id}>
                              {resolveLocalizedText(
                                prj.name,
                                prj.localizedName,
                                lang
                              )}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                )}

                {destinationMode === 'existing_task_subtasks' && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      {t.importTargetTaskLabel}
                    </label>
                    <select
                      data-testid="import-target-task-select"
                      value={targetTaskId}
                      onChange={(e) => setTargetTaskId(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {tasksForTargetProject.map((tsk) => (
                        <option key={tsk.id} value={tsk.id}>
                          {resolveLocalizedText(
                            tsk.title,
                            tsk.localizedTitle,
                            lang
                          )}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {destinationMode !== 'existing_task_subtasks' && (
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer pt-0.5">
                    <input
                      type="checkbox"
                      checked={simpleCompletion}
                      onChange={(e) => setSimpleCompletion(e.target.checked)}
                      className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>{t.importTaskTypeOptionLabel}</span>
                  </label>
                )}
              </div>

              {/* Extracted Preview List with Checkboxes & Editable Group Names */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {t.importPreviewTitle} ({selectedTaskIds.size}/
                    {allExtractedTaskIds.length})
                  </h3>
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    {t.importSelectAllLabel}
                  </button>
                </div>

                <div className="space-y-3">
                  {plan.groups.map((grp) => (
                    <div
                      key={grp.tempId}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                    >
                      {(destinationMode === 'create_folder_and_groups' ||
                        destinationMode === 'existing_folder_new_groups') && (
                        <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
                          <Layers className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                          <input
                            type="text"
                            dir="auto"
                            value={
                              groupNameOverrides[grp.tempId] ?? grp.groupName
                            }
                            onChange={(e) =>
                              setGroupNameOverrides((prev) => ({
                                ...prev,
                                [grp.tempId]: e.target.value,
                              }))
                            }
                            className="flex-1 bg-transparent text-xs font-bold text-slate-900 dark:text-slate-100 focus:outline-none border-b border-transparent focus:border-blue-500 py-0.5"
                          />
                        </div>
                      )}

                      <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {grp.tasks.map((tsk) => {
                          const checked = selectedTaskIds.has(tsk.tempId);
                          return (
                            <div
                              key={tsk.tempId}
                              onClick={() => toggleSelectTask(tsk.tempId)}
                              className={`px-3 py-2.5 flex items-start gap-2.5 cursor-pointer transition-colors ${
                                checked
                                  ? 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                                  : 'bg-slate-50/70 dark:bg-slate-950/50 opacity-55'
                              }`}
                            >
                              <span className="mt-0.5 text-blue-600 dark:text-blue-400 shrink-0">
                                {checked ? (
                                  <CheckSquare className="w-4 h-4" />
                                ) : (
                                  <Square className="w-4 h-4 text-slate-400" />
                                )}
                              </span>
                              <div className="min-w-0 flex-1 space-y-1">
                                <div
                                  dir="auto"
                                  className="text-xs font-semibold text-slate-900 dark:text-slate-100 break-words"
                                >
                                  {tsk.title}
                                </div>
                                {tsk.description && (
                                  <p
                                    dir="auto"
                                    className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug break-words"
                                  >
                                    {tsk.description}
                                  </p>
                                )}
                                <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                                  <span className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold">
                                    {getPriorityLabel(tsk.priority, t)}
                                  </span>
                                  {tsk.dueDate && (
                                    <span className="inline-flex items-center gap-1 font-mono">
                                      <Calendar className="w-3 h-3" />
                                      {tsk.dueDate}
                                      {tsk.dueTime ? ` ${tsk.dueTime}` : ''}
                                    </span>
                                  )}
                                  {tsk.todos.length > 0 && (
                                    <span className="inline-flex items-center gap-1 font-mono text-blue-600 dark:text-blue-400">
                                      <ListChecks className="w-3 h-3" />
                                      {tsk.todos.length}
                                    </span>
                                  )}
                                </div>
                                {tsk.todos.length > 0 && (
                                  <ul className="ps-3 pt-1 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-400 list-disc">
                                    {tsk.todos.slice(0, 4).map((td, tdIdx) => (
                                      <li key={tdIdx} dir="auto" className="truncate">
                                        {td.title}
                                      </li>
                                    ))}
                                    {tsk.todos.length > 4 && (
                                      <li className="text-slate-400 list-none">
                                        +{tsk.todos.length - 4}...
                                      </li>
                                    )}
                                  </ul>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2 shrink-0">
          {step === 'configure' ? (
            <button
              type="button"
              onClick={() => setStep('source')}
              className="h-9 px-3 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
              <span>{t.importBackToSourceButton}</span>
            </button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isExtracting}
              className="h-9 px-3.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {t.cancel}
            </button>

            {step === 'source' ? (
              <button
                type="button"
                data-testid="import-analyze-btn"
                onClick={handleExtract}
                disabled={
                  isExtracting ||
                  (sourceTab === 'text' ? !rawText.trim() : !selectedFile)
                }
                className="h-9 px-4 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white inline-flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
              >
                {isExtracting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span>{t.importAnalyzingLabel}</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.importAnalyzeButton}</span>
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                data-testid="import-confirm-btn"
                onClick={handleConfirm}
                disabled={!canConfirmImport}
                className="h-9 px-4 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white inline-flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
              >
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {(destinationMode === 'existing_task_subtasks'
                    ? t.importConfirmSubtasksButton
                    : t.importConfirmTasksButton
                  ).replace('{count}', String(selectedTaskIds.size))}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
