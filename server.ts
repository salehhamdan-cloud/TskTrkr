import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { extractSpreadsheetText } from './src/utils/spreadsheetParser';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_MODELS = new Set([
  'gemini-helium',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
]);

const DEFAULT_MODEL = 'gemini-helium';

const EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    suggestedFolderName: {
      type: 'string',
      description:
        'A concise folder/list name that best summarizes the overall document or project.',
    },
    groups: {
      type: 'array',
      description:
        'Logical task groups/sections extracted from the source content. Use at least one group.',
      items: {
        type: 'object',
        properties: {
          groupName: {
            type: 'string',
            description: 'Short, clear name for this group/section of tasks.',
          },
          tasks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: {
                  type: 'string',
                  description: 'Concise actionable task title.',
                },
                description: {
                  type: 'string',
                  description:
                    'Optional additional details, notes, or context from the source.',
                },
                priority: {
                  type: 'string',
                  enum: ['low', 'medium', 'high', 'critical'],
                  description: 'Task priority inferred from urgency cues.',
                },
                dueDate: {
                  type: 'string',
                  description:
                    'Due date in YYYY-MM-DD format if explicitly mentioned, otherwise empty string.',
                },
                dueTime: {
                  type: 'string',
                  description:
                    'Due time in HH:MM (24-hour) format if explicitly mentioned, otherwise empty string.',
                },
                status: {
                  type: 'string',
                  enum: ['todo', 'in_progress', 'completed'],
                  description:
                    'Task status if indicated (e.g. done/completed -> completed, ongoing -> in_progress, otherwise todo).',
                },
                todos: {
                  type: 'array',
                  description:
                    'Sub-steps or checklist items belonging to this task (empty array if none).',
                  items: {
                    type: 'object',
                    properties: {
                      title: { type: 'string' },
                      completed: { type: 'boolean' },
                      subTodos: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: {
                            title: { type: 'string' },
                            completed: { type: 'boolean' },
                          },
                          required: ['title', 'completed'],
                        },
                      },
                    },
                    required: ['title', 'completed'],
                  },
                },
              },
              required: ['title', 'priority', 'status', 'todos'],
            },
          },
        },
        required: ['groupName', 'tasks'],
      },
    },
  },
  required: ['suggestedFolderName', 'groups'],
};

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    const err = new Error(
      'GEMINI_API_KEY is not configured on the server. Please add it in Settings > Secrets.'
    );
    (err as Error & { statusCode?: number }).statusCode = 500;
    throw err;
  }
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function runExtractionWithRetry(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['interactions']['create']>[0]
) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await ai.interactions.create(params);
    } catch (err: any) {
      lastError = err;
      const status = Number(err?.status || err?.statusCode || 0);
      if (attempt === 0 && (status === 503 || status === 500 || status === 502)) {
        await new Promise((r) => setTimeout(r, 900));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '35mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, defaultModel: DEFAULT_MODEL });
  });

  app.post('/api/import/extract', async (req, res) => {
    try {
      const {
        sourceType,
        model: requestedModel,
        lang,
        outputLang,
        clientToday,
        text,
        fileName,
        mimeType,
        fileBase64,
      } = req.body as {
        sourceType?: 'text' | 'pdf' | 'excel';
        model?: string;
        lang?: string;
        outputLang?: 'auto' | 'en' | 'ar' | 'he';
        clientToday?: string;
        text?: string;
        fileName?: string;
        mimeType?: string;
        fileBase64?: string;
      };

      const selectedModel =
        typeof requestedModel === 'string' && ALLOWED_MODELS.has(requestedModel)
          ? requestedModel
          : DEFAULT_MODEL;

      const uiLangName =
        lang === 'he' ? 'Hebrew' : lang === 'ar' ? 'Arabic' : 'English';

      const targetOutputLang =
        outputLang === 'en' || outputLang === 'ar' || outputLang === 'he'
          ? outputLang
          : 'auto';

      const targetOutputLangName =
        targetOutputLang === 'he'
          ? 'Hebrew (עברית)'
          : targetOutputLang === 'ar'
          ? 'Arabic (العربية)'
          : targetOutputLang === 'en'
          ? 'English'
          : '';

      const todayReference =
        typeof clientToday === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(clientToday)
          ? clientToday
          : new Date().toISOString().slice(0, 10);

      const languageRule =
        targetOutputLang === 'auto'
          ? `1. LANGUAGE PRESERVATION (CRITICAL): Read source content in ANY language (English, Arabic / العربية, Hebrew / עברית, or mixed bilingual documents). Keep EVERY extracted folder name, group name, task title, description, and checklist item in the EXACT original language of the source content. Do NOT translate unless a fallback label is needed, in which case use ${uiLangName}.`
          : `1. TARGET OUTPUT LANGUAGE (CRITICAL): Read source content in ANY language (English, Arabic / العربية, Hebrew / עברית, or mixed bilingual documents), and write ALL extracted suggestedFolderName, groupName, task titles, descriptions, and checklist todos/subTodos naturally and accurately in ${targetOutputLangName}.`;

      const systemInstruction = [
        'You are an expert multilingual project and task extraction assistant (fluent in English, Arabic / العربية, and Hebrew / עברית).',
        'Analyze ANY user-provided text, PDF document (including scanned/image pages, tables, RTL Hebrew/Arabic layouts, checklists, meeting minutes, inspection reports, scopes of work, work orders, schedules, or syllabi), or Excel/CSV spreadsheet (including multi-sheet workbooks, merged cells, RTL tables, or arbitrary column names).',
        `Reference current date (today): ${todayReference}.`,
        'CRITICAL EXTRACTION RULES:',
        languageRule,
        '2. ANY PDF OR EXCEL LAYOUT: Never give up because columns or headings use non-standard labels. Recognize English, Arabic, and Hebrew headings alike (e.g., Task / משימה / פעולה / נושא / פרט / סעיף / المهمة / البند / النشاط / الإجراء; Owner / אחראי / المسؤول; Due Date / תאריך יעד / לוז / تاريخ الاستحقاق; Status / סטטוס / מצב / الحالة; Priority / עדיפות / דחיפות / الأولوية; Notes / הערות / תיאור / ملاحظات). For narrative PDFs, reports, contracts, or meeting notes, turn every concrete action item, requirement, defect/finding to fix, deliverable, or scheduled milestone into a clear actionable task.',
        '3. HIERARCHY & GROUPING: Map major document sections, spreadsheet sheet names, category/phase columns, or merged header bands into logical `groups`. Map main rows, deliverables, or items into `tasks`. Map bullet points, numbered sub-steps, sub-items, or secondary detail lists into `todos` (and nested `subTodos` when clearly nested). If an item has an owner/assignee, location, quantity, or cost/notes in other columns, include that useful context in the task `description`.',
        '4. MULTILINGUAL PRIORITY & STATUS MAPPING: Always output JSON enum values in lowercase English (`priority`: "low" | "medium" | "high" | "critical"; `status`: "todo" | "in_progress" | "completed") regardless of document language. Map Hebrew/Arabic/English cues accurately: critical/urgent/דחוף/קריטי/חמור/حرج/عاجل/طارئ -> "critical"; high/גבוה/גבוהה/חשוב/عالي/عالية/مهم -> "high"; low/נמוך/נמוכה/منخفض/منخفضة -> "low"; default -> "medium". Map done/completed/checked/✓/☑/✔/בוצע/הושלם/סגור/טופל/مكتمل/منجز/تم -> "completed"; in progress/ongoing/בביצוע/בתהליך/בעבודה/قيد التنفيذ/جاري -> "in_progress"; default -> "todo".',
        '5. DATES & TIMES: Convert any explicit date (including DD/MM/YYYY, DD.MM.YYYY, MM/DD/YYYY, YYYY/MM/DD, Excel dates, Arabic-Indic numerals, Hebrew/Arabic month names, or relative dates like tomorrow/מחר/غداً using todayReference) into strict `YYYY-MM-DD`. Convert explicit times into 24-hour `HH:MM`. If no date/time exists for an item, return `""`.',
        '6. FAITHFULNESS: Extract EVERY genuine actionable item from all pages/sheets (do not skip rows or pages), and never invent unrelated tasks that are absent from the source.',
      ].join('\n');

      let interactionInput: any;

      if (sourceType === 'pdf') {
        if (!fileBase64 || typeof fileBase64 !== 'string' || !fileBase64.trim()) {
          res.status(400).json({ error: 'PDF file data is required.' });
          return;
        }
        // Always enforce canonical PDF MIME type so browser octet-stream values never break multimodal ingestion
        interactionInput = [
          {
            type: 'document',
            mime_type: 'application/pdf',
            data: fileBase64.trim(),
          },
          {
            type: 'text',
            text: `Carefully read EVERY page of this PDF document (${
              fileName || 'document.pdf'
            }) — including scanned/image pages, RTL Hebrew or Arabic tables, visual checkboxes, headers, and notes. Extract all actionable tasks, checklists/subtasks, dates, priorities, statuses, and logical groups into the required JSON schema.`,
          },
        ];
      } else if (sourceType === 'excel') {
        let spreadsheetContent = '';
        let sheetSummary = '';
        if (fileBase64 && typeof fileBase64 === 'string' && fileBase64.trim()) {
          const extracted = extractSpreadsheetText(
            fileBase64.trim(),
            fileName,
            mimeType
          );
          spreadsheetContent = extracted.content;
          sheetSummary = ` (${extracted.sheetCount} sheet(s), ${extracted.rowCount} non-empty rows)`;
        } else if (text && typeof text === 'string' && text.trim()) {
          spreadsheetContent = text.trim().slice(0, 120_000);
        } else {
          res.status(400).json({ error: 'Excel or CSV file data is required.' });
          return;
        }
        interactionInput = `Analyze EVERY sheet and row of this spreadsheet (${
          fileName || 'spreadsheet'
        })${sheetSummary}. Identify header rows, category/phase columns, task rows, sub-items, assignees, notes, dates, priorities, and completion statuses regardless of language (English, Arabic, Hebrew, or mixed). Use sheet names or category columns as logical groups when appropriate, and return valid JSON matching the schema.\n\n${spreadsheetContent}`;
      } else {
        const rawText = typeof text === 'string' ? text.trim() : '';
        if (!rawText) {
          res.status(400).json({ error: 'Please provide text content to extract tasks from.' });
          return;
        }
        interactionInput = `Analyze the following text${
          fileName ? ` (file: ${fileName})` : ''
        } in any language (English, Arabic, Hebrew, or mixed). Extract all actionable tasks, checklists/subtasks, dates, priorities, statuses, and logical groups into valid JSON matching the schema.\n\n${rawText.slice(
          0,
          120_000
        )}`;
      }

      const ai = getGeminiClient();
      const interaction = (await runExtractionWithRetry(ai, {
        model: selectedModel,
        system_instruction: systemInstruction,
        input: interactionInput,
        store: false,
        stream: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: EXTRACTION_SCHEMA,
        },
      })) as {
        output_text?: string;
        outputs?: Array<{ type?: string; text?: string }>;
        steps?: Array<{
          type?: string;
          content?: Array<{ type?: string; text?: string }>;
        }>;
      };

      const stepFallbackText = Array.isArray(interaction.steps)
        ? interaction.steps
            .filter((s) => s && s.type === 'model_output' && Array.isArray(s.content))
            .flatMap((s) => s.content || [])
            .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
            .map((c) => c.text)
            .join('')
        : '';

      const rawOutput = (
        interaction.output_text ||
        (Array.isArray(interaction.outputs)
          ? interaction.outputs
              .filter((o) => o && o.type === 'text' && typeof o.text === 'string')
              .map((o) => o.text)
              .join('')
          : '') ||
        stepFallbackText
      ).trim();

      if (!rawOutput) {
        res.status(502).json({
          error: 'The AI model returned an empty response. Please try again.',
        });
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawOutput);
      } catch {
        // Attempt to strip accidental markdown fences or leading/trailing prose if present
        const cleaned = rawOutput
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/i, '')
          .replace(/```\s*$/i, '')
          .trim();
        try {
          parsed = JSON.parse(cleaned);
        } catch {
          const firstBrace = cleaned.indexOf('{');
          const lastBrace = cleaned.lastIndexOf('}');
          if (firstBrace >= 0 && lastBrace > firstBrace) {
            parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
          } else {
            throw new Error('Could not parse structured tasks from the AI response.');
          }
        }
      }

      res.json({
        modelUsed: selectedModel,
        plan: parsed,
      });
    } catch (err: any) {
      const status = Number(err?.status || err?.statusCode || 500);
      const safeStatus = status >= 400 && status < 600 ? status : 500;
      const rawMessage =
        err instanceof Error ? err.message : 'Failed to extract tasks.';
      res.status(safeStatus).json({
        error: rawMessage,
      });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const isHmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: isHmrDisabled ? false : { server: httpServer },
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
