import {
  FolderItem,
  LanguageCode,
  PdfBrandingProfile,
  PdfExportOptions,
  ProjectGroupItem,
  TaskAttachment,
  TaskItem,
} from '../types/task';
import {
  getPriorityLabel,
  getStatusLabel,
  resolveLocalizedText,
  TranslationDictionary,
} from '../i18n/translations';
import {
  buildTasksCsvReport,
  calculateTaskProgress,
  DEFAULT_PDF_EXPORT_OPTIONS,
  filterTasksForPdfExport,
  formatDateTimeStamp,
  formatFileSize,
  formatRecurrenceSummary,
} from './taskLogic';
import { loadPdfBranding } from './offlineStorage';

export function hasPdfBranding(branding?: PdfBrandingProfile | null): boolean {
  if (!branding) return false;
  return Boolean(
    branding.companyName?.trim() ||
      branding.editorName?.trim() ||
      branding.phone?.trim() ||
      branding.email?.trim() ||
      branding.logoDataUrl?.trim()
  );
}

export function formatPdfBrandingMeta(
  branding: PdfBrandingProfile,
  preparedByLabel = 'Editor'
): {
  primaryLine: string;
  secondaryLine: string;
  contactLine: string;
  footerLine: string;
} {
  const company = (branding.companyName || '').trim();
  const editor = (branding.editorName || '').trim();
  const phone = (branding.phone || '').trim();
  const email = (branding.email || '').trim();

  const primaryLine = company || (editor ? `${preparedByLabel}: ${editor}` : '');
  const secondaryLine = company && editor ? `${preparedByLabel}: ${editor}` : '';
  const contactParts = [phone, email].filter(Boolean);
  const contactLine = contactParts.join('   ·   ');
  const footerParts = [
    company,
    editor ? `${preparedByLabel}: ${editor}` : '',
    phone,
    email,
  ].filter(Boolean);
  const footerLine = footerParts.join('  ·  ');

  return { primaryLine, secondaryLine, contactLine, footerLine };
}

/**
 * Computes aspect-fit drawing coordinates (x, y, width, height) for rendering
 * a photo thumbnail inside a bounding box without distortion.
 */
export function computeThumbnailDrawRect(
  imgWidth: number,
  imgHeight: number,
  boxX: number,
  boxY: number,
  boxWidth: number,
  boxHeight: number
): { x: number; y: number; width: number; height: number } {
  if (imgWidth <= 0 || imgHeight <= 0 || boxWidth <= 0 || boxHeight <= 0) {
    return { x: boxX, y: boxY, width: Math.max(0, boxWidth), height: Math.max(0, boxHeight) };
  }
  const scale = Math.min(boxWidth / imgWidth, boxHeight / imgHeight);
  const drawWidth = Math.round(imgWidth * scale);
  const drawHeight = Math.round(imgHeight * scale);
  const offsetX = boxX + Math.round((boxWidth - drawWidth) / 2);
  const offsetY = boxY + Math.round((boxHeight - drawHeight) / 2);
  return { x: offsetX, y: offsetY, width: drawWidth, height: drawHeight };
}

/**
 * Wraps a raw JPEG byte array (Uint8Array) into a valid, standards-compliant
 * single-page ISO-32000 PDF 1.4 binary document (Uint8Array).
 */
export function buildPdfFromJpegBytes(
  jpegBytes: Uint8Array,
  pixelWidth: number,
  pixelHeight: number
): Uint8Array {
  const pageWidthPt = 595.28; // A4 width in points
  const pageHeightPt = Math.max(
    841.89,
    Math.round((pixelHeight / pixelWidth) * pageWidthPt)
  );

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0]; // 1-indexed object offsets
  let currentOffset = 0;

  const pushText = (str: string) => {
    const bytes = encoder.encode(str);
    chunks.push(bytes);
    currentOffset += bytes.byteLength;
  };

  const pushBinary = (bytes: Uint8Array) => {
    chunks.push(bytes);
    currentOffset += bytes.byteLength;
  };

  const startObj = (id: number) => {
    offsets[id] = currentOffset;
    pushText(`${id} 0 obj\n`);
  };

  const endObj = () => {
    pushText('endobj\n');
  };

  // PDF Header
  pushText('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  // 1: Catalog
  startObj(1);
  pushText('<< /Type /Catalog /Pages 2 0 R >>\n');
  endObj();

  // 2: Pages
  startObj(2);
  pushText('<< /Type /Pages /Kids [3 0 R] /Count 1 >>\n');
  endObj();

  // 3: Page
  startObj(3);
  pushText(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidthPt.toFixed(2)} ${pageHeightPt.toFixed(
      2
    )}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\n`
  );
  endObj();

  // 4: Image XObject (DCTDecode JPEG)
  startObj(4);
  pushText(
    `<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.byteLength} >>\nstream\n`
  );
  pushBinary(jpegBytes);
  pushText('\nendstream\n');
  endObj();

  // 5: Page Content Stream
  const contentStream = `q\n${pageWidthPt.toFixed(2)} 0 0 ${pageHeightPt.toFixed(
    2
  )} 0 0 cm\n/Im0 Do\nQ\n`;
  const contentBytes = encoder.encode(contentStream);
  startObj(5);
  pushText(`<< /Length ${contentBytes.byteLength} >>\nstream\n`);
  pushBinary(contentBytes);
  pushText('endstream\n');
  endObj();

  // Xref table
  const xrefOffset = currentOffset;
  pushText(`xref\n0 6\n0000000000 65535 f \n`);
  for (let i = 1; i <= 5; i++) {
    const padded = String(offsets[i]).padStart(10, '0');
    pushText(`${padded} 00000 n \n`);
  }

  // Trailer
  pushText(
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  // Concatenate all chunks
  const totalBytes = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const result = new Uint8Array(totalBytes);
  let pos = 0;
  for (const chunk of chunks) {
    result.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return result;
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] || '';
  const binaryStr = window.atob(base64);
  const len = binaryStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return bytes;
}

function triggerPdfDownload(pdfBytes: Uint8Array, filename: string) {
  const blob = new Blob([pdfBytes as unknown as BlobPart], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export interface PdfPhotoThumbnailItem {
  id: string;
  url: string;
  name: string;
  sizeText: string;
  caption?: string;
}

interface ReportLine {
  text: string;
  size: number;
  weight: 'normal' | 'bold';
  color: string;
  indent?: number;
  progressBar?: number;
  dividerBefore?: boolean;
  photoPair?: PdfPhotoThumbnailItem[];
}

function loadImageElement(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!url || typeof Image === 'undefined') {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function preloadPhotoMap(
  lines: ReportLine[]
): Promise<Map<string, HTMLImageElement>> {
  const map = new Map<string, HTMLImageElement>();
  const items: PdfPhotoThumbnailItem[] = [];
  for (const line of lines) {
    if (line.photoPair) {
      items.push(...line.photoPair);
    }
  }
  await Promise.all(
    items.map(async (item) => {
      const loaded = await loadImageElement(item.url);
      if (loaded) {
        map.set(item.id, loaded);
      }
    })
  );
  return map;
}

/**
 * Groups an array of photo attachments into pairs of 2 so they render
 * as a clean 2-column thumbnail gallery in the exported PDF.
 */
function buildPhotoThumbnailLines(
  attachments: TaskAttachment[],
  lang: LanguageCode
): ReportLine[] {
  const photos = attachments.filter((a) => a.type === 'photo');
  const lines: ReportLine[] = [];

  for (let i = 0; i < photos.length; i += 2) {
    const slice = photos.slice(i, i + 2).map((att) => ({
      id: att.id,
      url: att.url,
      name: att.name,
      sizeText: formatFileSize(att.sizeBytes),
      caption: resolveLocalizedText(att.caption || '', att.localizedCaption, lang),
    }));
    lines.push({
      text: '',
      size: 0,
      weight: 'normal',
      color: '#0F172A',
      photoPair: slice,
    });
  }
  return lines;
}

async function renderReportToPdf(
  title: string,
  subtitle: string,
  progressPercent: number,
  lines: ReportLine[],
  lang: LanguageCode,
  filename: string,
  preparedByLabel = 'Editor',
  brandingOverride?: PdfBrandingProfile
): Promise<void> {
  const isRtl = lang === 'ar' || lang === 'he';
  const width = 1240;

  const branding = brandingOverride ?? loadPdfBranding();
  const showBranding = hasPdfBranding(branding);
  const brandingMeta = formatPdfBrandingMeta(branding, preparedByLabel);
  const brandingBannerHeight = showBranding ? 124 : 0;
  const footerHeight = showBranding && brandingMeta.footerLine ? 64 : 0;

  // Preload all photo thumbnails and optional company logo before drawing onto canvas
  const [imageMap, logoImg] = await Promise.all([
    preloadPhotoMap(lines),
    showBranding && branding.logoDataUrl
      ? loadImageElement(branding.logoDataUrl)
      : Promise.resolve(null),
  ]);

  const THUMB_ROW_HEIGHT = 310;
  let dynamicHeight = 360 + brandingBannerHeight + footerHeight;
  for (const line of lines) {
    if (line.dividerBefore) dynamicHeight += 46;
    if (line.photoPair && line.photoPair.length > 0) {
      dynamicHeight += THUMB_ROW_HEIGHT;
    } else {
      dynamicHeight += line.size + 22;
      if (line.progressBar !== undefined) dynamicHeight += 20;
    }
  }
  const estimatedHeight = Math.max(1754, dynamicHeight + 80);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = estimatedHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.direction = isRtl ? 'rtl' : 'ltr';
  ctx.textAlign = isRtl ? 'right' : 'left';

  // White background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, estimatedHeight);

  const marginX = 72;
  const startX = isRtl ? width - marginX : marginX;

  // Optional Branded Header Strip (Logo + Company + Editor + Phone + Email)
  if (showBranding) {
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, 0, width, brandingBannerHeight);
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, brandingBannerHeight - 1);
    ctx.lineTo(width, brandingBannerHeight - 1);
    ctx.stroke();

    const logoBoxW = 148;
    const logoBoxH = 84;
    const logoGap = 24;
    let textStartX = startX;
    let textMaxW = width - marginX * 2;

    if (logoImg && logoImg.naturalWidth > 0 && logoImg.naturalHeight > 0) {
      const logoBoxX = isRtl ? width - marginX - logoBoxW : marginX;
      const logoBoxY = Math.round((brandingBannerHeight - logoBoxH) / 2);
      const rect = computeThumbnailDrawRect(
        logoImg.naturalWidth,
        logoImg.naturalHeight,
        logoBoxX,
        logoBoxY,
        logoBoxW,
        logoBoxH
      );
      ctx.drawImage(logoImg, rect.x, rect.y, rect.width, rect.height);
      textStartX = isRtl
        ? width - marginX - logoBoxW - logoGap
        : marginX + logoBoxW + logoGap;
      textMaxW = width - marginX * 2 - logoBoxW - logoGap;
    }

    const detailLines: Array<{ text: string; font: string; color: string; gap: number }> = [];
    if (brandingMeta.primaryLine) {
      detailLines.push({
        text: brandingMeta.primaryLine,
        font: 'bold 24px "Plus Jakarta Sans", "IBM Plex Sans Arabic", "Heebo", sans-serif',
        color: '#0F172A',
        gap: 30,
      });
    }
    if (brandingMeta.secondaryLine) {
      detailLines.push({
        text: brandingMeta.secondaryLine,
        font: '600 17px "DM Sans", "IBM Plex Sans Arabic", "Heebo", sans-serif',
        color: '#334155',
        gap: 24,
      });
    }
    if (brandingMeta.contactLine) {
      detailLines.push({
        text: brandingMeta.contactLine,
        font: '16px "DM Sans", "IBM Plex Sans Arabic", "Heebo", sans-serif',
        color: '#475569',
        gap: 22,
      });
    }

    const totalTextH = detailLines.reduce((sum, item) => sum + item.gap, 0);
    let brandY = Math.max(36, Math.round((brandingBannerHeight - totalTextH) / 2) + 22);
    for (const item of detailLines) {
      ctx.font = item.font;
      ctx.fillStyle = item.color;
      ctx.fillText(item.text, textStartX, brandY, textMaxW);
      brandY += item.gap;
    }
  }

  // Top Header Accent Banner
  const headerTopY = brandingBannerHeight;
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, headerTopY, width, 165);

  ctx.font = 'bold 34px "Plus Jakarta Sans", "IBM Plex Sans Arabic", "Heebo", sans-serif';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(title, startX, headerTopY + 76, width - marginX * 2);

  ctx.font = '20px "DM Sans", "IBM Plex Sans Arabic", "Heebo", sans-serif';
  ctx.fillStyle = '#94A3B8';
  ctx.fillText(subtitle, startX, headerTopY + 116, width - marginX * 2);

  // Overall Progress Bar Box
  let y = headerTopY + 215;
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(marginX, y - 34, width - marginX * 2, 76);
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.strokeRect(marginX, y - 34, width - marginX * 2, 76);

  ctx.font = 'bold 22px "Plus Jakarta Sans", "IBM Plex Sans Arabic", "Heebo", sans-serif';
  ctx.fillStyle = '#0F172A';
  ctx.fillText(`${progressPercent}%`, startX, y - 4);

  // Bar track
  const barWidth = width - marginX * 2 - 48;
  const barX = marginX + 24;
  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(barX, y + 12, barWidth, 12);

  ctx.fillStyle = progressPercent === 100 ? '#059669' : '#2563EB';
  const fillW = Math.round((barWidth * progressPercent) / 100);
  ctx.fillRect(isRtl ? barX + barWidth - fillW : barX, y + 12, fillW, 12);

  y += 88;

  const contentWidth = width - marginX * 2;
  const colGap = 28;
  const cardWidth = Math.floor((contentWidth - colGap) / 2);
  const cardHeight = 284;
  const imageAreaHeight = 196;

  for (const line of lines) {
    if (line.dividerBefore) {
      y += 12;
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(marginX, y);
      ctx.lineTo(width - marginX, y);
      ctx.stroke();
      y += 32;
    }

    if (line.photoPair && line.photoPair.length > 0) {
      // Draw up to 2 photo thumbnail cards side-by-side
      line.photoPair.forEach((photo, idx) => {
        const cardX = isRtl
          ? width - marginX - cardWidth - idx * (cardWidth + colGap)
          : marginX + idx * (cardWidth + colGap);
        const cardY = y - 12;

        // Card background & border
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(cardX, cardY, cardWidth, cardHeight);
        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(cardX, cardY, cardWidth, cardHeight);

        // Dark slate photo frame backdrop
        const framePadding = 10;
        const frameX = cardX + framePadding;
        const frameY = cardY + framePadding;
        const frameW = cardWidth - framePadding * 2;
        const frameH = imageAreaHeight;

        ctx.fillStyle = '#0F172A';
        ctx.fillRect(frameX, frameY, frameW, frameH);

        const loadedImg = imageMap.get(photo.id);
        if (loadedImg && loadedImg.naturalWidth > 0 && loadedImg.naturalHeight > 0) {
          const rect = computeThumbnailDrawRect(
            loadedImg.naturalWidth,
            loadedImg.naturalHeight,
            frameX,
            frameY,
            frameW,
            frameH
          );
          ctx.drawImage(loadedImg, rect.x, rect.y, rect.width, rect.height);
        } else {
          // Clean vector camera/photo thumbnail fallback if image could not be decoded
          ctx.fillStyle = '#1E293B';
          ctx.fillRect(frameX + 8, frameY + 8, frameW - 16, frameH - 16);
          ctx.fillStyle = '#64748B';
          ctx.font = 'bold 16px "DM Sans", sans-serif';
          const prevAlign = ctx.textAlign;
          ctx.textAlign = 'center';
          ctx.fillText('PHOTO THUMBNAIL', frameX + frameW / 2, frameY + frameH / 2 + 6);
          ctx.textAlign = prevAlign;
        }

        // Photo metadata footer inside the thumbnail card
        const textStartX = isRtl ? cardX + cardWidth - 14 : cardX + 14;
        const maxTextW = cardWidth - 28;

        ctx.font = 'bold 16px "DM Sans", "IBM Plex Sans Arabic", "Heebo", sans-serif';
        ctx.fillStyle = '#0F172A';
        ctx.fillText(
          `${photo.name} (${photo.sizeText})`,
          textStartX,
          cardY + imageAreaHeight + 34,
          maxTextW
        );

        if (photo.caption) {
          ctx.font = '14px "DM Sans", "IBM Plex Sans Arabic", "Heebo", sans-serif';
          ctx.fillStyle = '#475569';
          ctx.fillText(
            photo.caption,
            textStartX,
            cardY + imageAreaHeight + 60,
            maxTextW
          );
        }
      });

      y += THUMB_ROW_HEIGHT;
      continue;
    }

    const indentOffset = (line.indent || 0) * (isRtl ? -28 : 28);
    ctx.font = `${line.weight === 'bold' ? 'bold ' : ''}${line.size}px "DM Sans", "IBM Plex Sans Arabic", "Heebo", sans-serif`;
    ctx.fillStyle = line.color;
    ctx.fillText(line.text, startX + indentOffset, y, width - marginX * 2 - 40);
    y += line.size + 18;

    if (line.progressBar !== undefined) {
      const miniW = 360;
      const miniX = isRtl ? startX - miniW : startX;
      ctx.fillStyle = '#E2E8F0';
      ctx.fillRect(miniX, y - 10, miniW, 8);
      ctx.fillStyle = line.progressBar === 100 ? '#059669' : '#2563EB';
      const miniFill = Math.round((miniW * line.progressBar) / 100);
      ctx.fillRect(
        isRtl ? miniX + miniW - miniFill : miniX,
        y - 10,
        miniFill,
        8
      );
      y += 18;
    }
  }

  // Optional subtle branded footer bar
  if (showBranding && brandingMeta.footerLine) {
    const footerY = estimatedHeight - 36;
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(marginX, footerY - 22);
    ctx.lineTo(width - marginX, footerY - 22);
    ctx.stroke();

    ctx.font = '14px "DM Sans", "IBM Plex Sans Arabic", "Heebo", sans-serif';
    ctx.fillStyle = '#64748B';
    ctx.fillText(brandingMeta.footerLine, startX, footerY, width - marginX * 2);
  }

  const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.92);
  const jpegBytes = dataUrlToUint8Array(jpegDataUrl);
  const pdfBytes = buildPdfFromJpegBytes(jpegBytes, width, estimatedHeight);
  triggerPdfDownload(pdfBytes, filename);
}

function appendRenewalHistoryLines(
  lines: ReportLine[],
  task: TaskItem,
  lang: LanguageCode,
  t: TranslationDictionary,
  opts: PdfExportOptions,
  baseIndent = 0
): void {
  if (!opts.includeRenewalHistory) return;
  const rawHistory = task.renewalHistory || [];
  const selectedIds = Array.isArray(opts.selectedRenewalIds)
    ? new Set(opts.selectedRenewalIds)
    : null;
  const entries = selectedIds
    ? rawHistory.filter((entry) => selectedIds.has(entry.id))
    : rawHistory;

  if (entries.length === 0) return;

  lines.push({
    text: `${t.renewalHistoryTitle} (${entries.length})`,
    size: baseIndent === 0 ? 22 : 18,
    weight: 'bold',
    color: '#6D28D9',
    dividerBefore: baseIndent === 0,
    indent: baseIndent,
  });

  for (const entry of entries) {
    const folderNameById = new Map(
      (entry.attachmentFolders || []).map((f) => [f.id, f.name])
    );
    lines.push({
      text: `${t.renewalCycleLabel} #${entry.cycleNumber}   ·   ${t.dueDateLabel}: ${entry.dueDate}   ·   ${t.renewalCompletedOnLabel}: ${formatDateTimeStamp(entry.completedAt)}`,
      size: baseIndent === 0 ? 18 : 16,
      weight: 'bold',
      color: '#4C1D95',
      indent: baseIndent + 1,
    });

    if (opts.includeDescription && entry.description) {
      lines.push({
        text: entry.description,
        size: 16,
        weight: 'normal',
        color: '#475569',
        indent: baseIndent + 1,
      });
    }

    if (opts.includeTodos && entry.todos.length > 0) {
      for (const todo of entry.todos) {
        const todoTitle = resolveLocalizedText(todo.title, todo.localizedTitle, lang);
        lines.push({
          text: `${todo.completed ? '[✓]' : '[ ]'}  ${todoTitle}`,
          size: 16,
          weight: 'normal',
          color: todo.completed ? '#059669' : '#334155',
          indent: baseIndent + 2,
        });
        for (const sub of todo.subTodos || []) {
          const subTitle = resolveLocalizedText(sub.title, sub.localizedTitle, lang);
          lines.push({
            text: `    ${sub.completed ? '[✓]' : '[ ]'}  ${subTitle}`,
            size: 15,
            weight: 'normal',
            color: sub.completed ? '#059669' : '#475569',
            indent: baseIndent + 2,
          });
        }
        if (opts.includePhotos && todo.photos && todo.photos.length > 0) {
          lines.push(...buildPhotoThumbnailLines(todo.photos, lang));
        }
      }
    }

    if (opts.includeUpdates && entry.updates.length > 0) {
      for (const upd of entry.updates) {
        const updText = resolveLocalizedText(upd.content, upd.localizedContent, lang);
        lines.push({
          text: `[${formatDateTimeStamp(upd.timestamp)}] ${upd.author}: ${updText}`,
          size: 15,
          weight: 'normal',
          color: '#334155',
          indent: baseIndent + 2,
        });
        if (opts.includePhotos && upd.photos && upd.photos.length > 0) {
          lines.push(...buildPhotoThumbnailLines(upd.photos, lang));
        }
      }
    }

    if (opts.includePhotos) {
      const archivedPhotos = (entry.attachments || []).filter((a) => a.type === 'photo');
      if (archivedPhotos.length > 0) {
        lines.push(...buildPhotoThumbnailLines(archivedPhotos, lang));
      }
    }

    if (opts.includeFilesList) {
      const archivedFiles = (entry.attachments || []).filter((a) => a.type !== 'photo');
      for (const att of archivedFiles) {
        const fldLabel = att.folderId ? folderNameById.get(att.folderId) : undefined;
        const cap = resolveLocalizedText(att.caption || '', att.localizedCaption, lang);
        lines.push({
          text: `• [FILE] ${att.name} (${formatFileSize(att.sizeBytes)})${fldLabel ? ` [${fldLabel}]` : ''}${cap ? ` — ${cap}` : ''}`,
          size: 15,
          weight: 'normal',
          color: '#475569',
          indent: baseIndent + 2,
        });
      }
    }
  }
}

/**
 * Pure report-line builder for a single task, honoring PdfExportOptions.
 */
export function buildTaskPdfReportLines(
  task: TaskItem,
  lang: LanguageCode,
  t: TranslationDictionary,
  options?: Partial<PdfExportOptions>
): ReportLine[] {
  const opts: PdfExportOptions = { ...DEFAULT_PDF_EXPORT_OPTIONS, ...options };
  const desc = resolveLocalizedText(task.description, task.localizedDescription, lang);
  const doneTodos = task.todos.filter((td) => td.completed).length;
  const folderNameById = new Map(
    (task.attachmentFolders || []).map((f) => [f.id, f.name])
  );

  const lines: ReportLine[] = [];

  if (opts.includeDescription) {
    lines.push({
      text: `${t.statusLabel}: ${getStatusLabel(task.status, t)}   ·   ${t.priorityLabel}: ${getPriorityLabel(task.priority, t)}   ·   ${t.dueDateLabel}: ${task.dueDate}`,
      size: 18,
      weight: 'bold',
      color: '#334155',
    });

    if (desc) {
      lines.push({
        text: desc,
        size: 18,
        weight: 'normal',
        color: '#475569',
      });
    }
  }

  // To-Do Checklist Section
  if (opts.includeTodos) {
    lines.push({
      text: `${t.todoChecklistTitle} (${doneTodos}/${task.todos.length})`,
      size: 22,
      weight: 'bold',
      color: '#0F172A',
      dividerBefore: lines.length > 0,
    });

    if (task.todos.length === 0) {
      lines.push({
        text: t.noTodosYet,
        size: 17,
        weight: 'normal',
        color: '#64748B',
        indent: 1,
      });
    } else {
      for (const todo of task.todos) {
        const todoTitle = resolveLocalizedText(todo.title, todo.localizedTitle, lang);
        lines.push({
          text: `${todo.completed ? '[✓]' : '[ ]'}  ${todoTitle}`,
          size: 18,
          weight: 'normal',
          color: todo.completed ? '#059669' : '#1E293B',
          indent: 1,
        });
        if (todo.subTodos && todo.subTodos.length > 0) {
          for (const sub of todo.subTodos) {
            const subTitle = resolveLocalizedText(sub.title, sub.localizedTitle, lang);
            lines.push({
              text: `    ${sub.completed ? '[✓]' : '[ ]'}  ${subTitle}`,
              size: 16,
              weight: 'normal',
              color: sub.completed ? '#059669' : '#475569',
              indent: 2,
            });
          }
        }
        if (opts.includePhotos && todo.photos && todo.photos.length > 0) {
          lines.push(...buildPhotoThumbnailLines(todo.photos, lang));
        }
      }
    }
  }

  // Updates Section
  if (opts.includeUpdates) {
    lines.push({
      text: `${t.updatesSectionTitle} (${task.updates.length})`,
      size: 22,
      weight: 'bold',
      color: '#0F172A',
      dividerBefore: lines.length > 0,
    });

    if (task.updates.length === 0) {
      lines.push({
        text: t.noUpdatesYet,
        size: 17,
        weight: 'normal',
        color: '#64748B',
        indent: 1,
      });
    } else {
      for (const upd of task.updates) {
        const updText = resolveLocalizedText(upd.content, upd.localizedContent, lang);
        lines.push({
          text: `${formatDateTimeStamp(upd.timestamp)} · ${upd.author}`,
          size: 16,
          weight: 'bold',
          color: '#2563EB',
          indent: 1,
        });
        lines.push({
          text: updText,
          size: 17,
          weight: 'normal',
          color: '#334155',
          indent: 1,
        });
        if (opts.includePhotos && upd.photos && upd.photos.length > 0) {
          lines.push(...buildPhotoThumbnailLines(upd.photos, lang));
        }
      }
    }
  }

  // Attachments Section (Visual Photo Thumbnails + Document Files)
  if (opts.includePhotos || opts.includeFilesList) {
    const relevantAttachments = task.attachments.filter((att) =>
      att.type === 'photo' ? opts.includePhotos : opts.includeFilesList
    );

    lines.push({
      text: `${t.attachmentsSectionTitle} (${relevantAttachments.length})`,
      size: 22,
      weight: 'bold',
      color: '#0F172A',
      dividerBefore: lines.length > 0,
    });

    if (relevantAttachments.length === 0) {
      lines.push({
        text: t.noAttachmentsYet,
        size: 17,
        weight: 'normal',
        color: '#64748B',
        indent: 1,
      });
    } else {
      if (opts.includePhotos) {
        const photoThumbLines = buildPhotoThumbnailLines(task.attachments, lang);
        lines.push(...photoThumbLines);
      }

      if (opts.includeFilesList) {
        const nonPhotoFiles = task.attachments.filter((att) => att.type !== 'photo');
        for (const att of nonPhotoFiles) {
          const cap = resolveLocalizedText(att.caption || '', att.localizedCaption, lang);
          const fldLabel = att.folderId ? folderNameById.get(att.folderId) : undefined;
          lines.push({
            text: `• [FILE] ${att.name} (${formatFileSize(att.sizeBytes)})${fldLabel ? ` [${fldLabel}]` : ''}${cap ? ` — ${cap}` : ''}`,
            size: 17,
            weight: 'normal',
            color: '#334155',
            indent: 1,
          });
        }
      }
    }
  }

  // Archived Renewal History Section
  appendRenewalHistoryLines(lines, task, lang, t, opts, 0);

  return lines;
}

/**
 * Exports a single Task (honoring user-selected PdfExportOptions, including
 * optional archived renewal cycles) as a downloadable PDF file.
 */
export async function exportTaskToPdf(
  task: TaskItem,
  lang: LanguageCode,
  t: TranslationDictionary,
  options?: Partial<PdfExportOptions>
): Promise<void> {
  const title = resolveLocalizedText(task.title, task.localizedTitle, lang);
  const prog = calculateTaskProgress(task);
  const lines = buildTaskPdfReportLines(task, lang, t, options);

  await renderReportToPdf(
    title,
    `${t.appName} · ${t.taskTypeLabel} #${task.id}`,
    prog,
    lines,
    lang,
    `task_${task.id}_report.pdf`,
    t.pdfPreparedByLabel
  );
}

/**
 * Exports a Project / Group and its selected tasks (active, completed, and/or
 * archived renewal cycles) as a downloadable PDF file.
 */
export async function exportProjectToPdf(
  project: ProjectGroupItem,
  tasks: TaskItem[],
  lang: LanguageCode,
  t: TranslationDictionary,
  options?: Partial<PdfExportOptions>
): Promise<void> {
  const opts: PdfExportOptions = { ...DEFAULT_PDF_EXPORT_OPTIONS, ...options };
  const filteredTasks = filterTasksForPdfExport(tasks, opts);
  const projTitle = resolveLocalizedText(project.name, project.localizedName, lang);
  const projDesc = resolveLocalizedText(
    project.description,
    project.localizedDescription,
    lang
  );
  const avgProgress =
    filteredTasks.length > 0
      ? Math.round(
          filteredTasks.reduce((acc, tsk) => acc + calculateTaskProgress(tsk), 0) /
            filteredTasks.length
        )
      : 0;

  const lines: ReportLine[] = [];
  if (opts.includeDescription && projDesc) {
    lines.push({
      text: projDesc,
      size: 19,
      weight: 'normal',
      color: '#475569',
    });
  }

  lines.push({
    text: `${t.tasksInProject} (${filteredTasks.length})`,
    size: 24,
    weight: 'bold',
    color: '#0F172A',
    dividerBefore: true,
  });

  for (const task of filteredTasks) {
    const taskTitle = resolveLocalizedText(task.title, task.localizedTitle, lang);
    const taskDesc = resolveLocalizedText(
      task.description,
      task.localizedDescription,
      lang
    );
    const prog = calculateTaskProgress(task);
    const doneTodos = task.todos.filter((td) => td.completed).length;
    const folderNameById = new Map(
      (task.attachmentFolders || []).map((f) => [f.id, f.name])
    );

    lines.push({
      text: `${taskTitle} — ${prog}% (${doneTodos}/${task.todos.length} ${t.itemsCount})`,
      size: 20,
      weight: 'bold',
      color: '#0F172A',
      progressBar: prog,
      dividerBefore: true,
    });

    if (opts.includeDescription) {
      lines.push({
        text: `${getStatusLabel(task.status, t)} · ${getPriorityLabel(task.priority, t)} · ${t.dueDateLabel}: ${task.dueDate}`,
        size: 16,
        weight: 'normal',
        color: '#64748B',
        indent: 1,
      });
      if (taskDesc) {
        lines.push({
          text: taskDesc,
          size: 16,
          weight: 'normal',
          color: '#475569',
          indent: 1,
        });
      }
    }

    if (opts.includeTodos) {
      for (const todo of task.todos) {
        const todoTitle = resolveLocalizedText(todo.title, todo.localizedTitle, lang);
        lines.push({
          text: `${todo.completed ? '[✓]' : '[ ]'}  ${todoTitle}`,
          size: 17,
          weight: 'normal',
          color: todo.completed ? '#059669' : '#334155',
          indent: 1,
        });
      }
    }

    if (opts.includeUpdates) {
      for (const upd of task.updates) {
        const updText = resolveLocalizedText(upd.content, upd.localizedContent, lang);
        lines.push({
          text: `[${formatDateTimeStamp(upd.timestamp)}] ${upd.author}: ${updText}`,
          size: 15,
          weight: 'normal',
          color: '#475569',
          indent: 1,
        });
      }
    }

    if (opts.includePhotos) {
      const allTaskPhotos: TaskAttachment[] = [
        ...task.todos.flatMap((td) => td.photos || []),
        ...task.updates.flatMap((u) => u.photos || []),
        ...task.attachments.filter((a) => a.type === 'photo'),
      ];
      lines.push(...buildPhotoThumbnailLines(allTaskPhotos, lang));
    }

    if (opts.includeFilesList) {
      const nonPhotoFiles = task.attachments.filter((att) => att.type !== 'photo');
      for (const att of nonPhotoFiles) {
        const cap = resolveLocalizedText(att.caption || '', att.localizedCaption, lang);
        const fldLabel = att.folderId ? folderNameById.get(att.folderId) : undefined;
        lines.push({
          text: `• [FILE] ${att.name} (${formatFileSize(att.sizeBytes)})${fldLabel ? ` [${fldLabel}]` : ''}${cap ? ` — ${cap}` : ''}`,
          size: 16,
          weight: 'normal',
          color: '#475569',
          indent: 1,
        });
      }
    }

    appendRenewalHistoryLines(lines, task, lang, t, opts, 1);
  }

  await renderReportToPdf(
    projTitle,
    `${t.appName} · ${t.projectTypeLabel} (${filteredTasks.length} ${t.taskTypeLabel})`,
    avgProgress,
    lines,
    lang,
    `project_${project.id}_report.pdf`,
    t.pdfPreparedByLabel
  );
}

/**
 * Exports a full Folder (with selected Project Groups, Tasks, Progress Bars,
 * To-Dos, Updates, Photos, Files, and optional Archived Renewal History).
 */
export async function exportFolderToPdf(
  folder: FolderItem,
  projects: ProjectGroupItem[],
  tasks: TaskItem[],
  lang: LanguageCode,
  t: TranslationDictionary,
  options?: Partial<PdfExportOptions>
): Promise<void> {
  const opts: PdfExportOptions = { ...DEFAULT_PDF_EXPORT_OPTIONS, ...options };
  const filteredTasks = filterTasksForPdfExport(tasks, opts);
  const folderTitle = resolveLocalizedText(folder.name, folder.localizedName, lang);
  const avgProgress =
    filteredTasks.length > 0
      ? Math.round(
          filteredTasks.reduce((sum, tsk) => sum + calculateTaskProgress(tsk), 0) /
            filteredTasks.length
        )
      : 0;

  const lines: ReportLine[] = [];

  lines.push({
    text: `${t.projectsInFolder} (${projects.length}) · ${filteredTasks.length} ${t.taskTypeLabel}`,
    size: 22,
    weight: 'bold',
    color: '#0F172A',
    dividerBefore: true,
  });

  for (const proj of projects) {
    const projTitle = resolveLocalizedText(proj.name, proj.localizedName, lang);
    const projTasks = filteredTasks.filter((tsk) => tsk.projectId === proj.id);
    if (projTasks.length === 0) continue;

    const projAvg = Math.round(
      projTasks.reduce((sum, tsk) => sum + calculateTaskProgress(tsk), 0) /
        projTasks.length
    );

    lines.push({
      text: `${projTitle} — ${projAvg}% (${projTasks.length})`,
      size: 21,
      weight: 'bold',
      color: '#1E293B',
      progressBar: projAvg,
      dividerBefore: true,
    });

    for (const task of projTasks) {
      const taskTitle = resolveLocalizedText(task.title, task.localizedTitle, lang);
      const taskDesc = resolveLocalizedText(
        task.description,
        task.localizedDescription,
        lang
      );
      const prog = calculateTaskProgress(task);
      const doneTodos = task.todos.filter((td) => td.completed).length;
      const folderNameById = new Map(
        (task.attachmentFolders || []).map((f) => [f.id, f.name])
      );

      lines.push({
        text: `• ${taskTitle} — ${prog}% (${doneTodos}/${task.todos.length} ${t.itemsCount})`,
        size: 18,
        weight: 'bold',
        color: '#0F172A',
        indent: 1,
      });

      if (opts.includeDescription) {
        lines.push({
          text: `${getStatusLabel(task.status, t)} · ${getPriorityLabel(task.priority, t)} · ${t.dueDateLabel}: ${task.dueDate}`,
          size: 15,
          weight: 'normal',
          color: '#64748B',
          indent: 1,
        });
        if (taskDesc) {
          lines.push({
            text: taskDesc,
            size: 15,
            weight: 'normal',
            color: '#475569',
            indent: 1,
          });
        }
      }

      if (opts.includeTodos) {
        for (const todo of task.todos) {
          const todoTitle = resolveLocalizedText(todo.title, todo.localizedTitle, lang);
          lines.push({
            text: `${todo.completed ? '[✓]' : '[ ]'}  ${todoTitle}`,
            size: 15,
            weight: 'normal',
            color: todo.completed ? '#059669' : '#334155',
            indent: 2,
          });
        }
      }

      if (opts.includeUpdates) {
        for (const upd of task.updates) {
          const updText = resolveLocalizedText(upd.content, upd.localizedContent, lang);
          lines.push({
            text: `[${formatDateTimeStamp(upd.timestamp)}] ${updText}`,
            size: 14,
            weight: 'normal',
            color: '#475569',
            indent: 2,
          });
        }
      }

      if (opts.includePhotos) {
        const allTaskPhotos: TaskAttachment[] = [
          ...task.todos.flatMap((td) => td.photos || []),
          ...task.updates.flatMap((u) => u.photos || []),
          ...task.attachments.filter((a) => a.type === 'photo'),
        ];
        lines.push(...buildPhotoThumbnailLines(allTaskPhotos, lang));
      }

      if (opts.includeFilesList) {
        const nonPhotoFiles = task.attachments.filter((att) => att.type !== 'photo');
        for (const att of nonPhotoFiles) {
          const fldLabel = att.folderId ? folderNameById.get(att.folderId) : undefined;
          lines.push({
            text: `• [FILE] ${att.name} (${formatFileSize(att.sizeBytes)})${fldLabel ? ` [${fldLabel}]` : ''}`,
            size: 14,
            weight: 'normal',
            color: '#475569',
            indent: 2,
          });
        }
      }

      appendRenewalHistoryLines(lines, task, lang, t, opts, 1);
    }
  }

  await renderReportToPdf(
    folderTitle,
    `${t.appName} · ${t.folderTypeLabel} (${projects.length} · ${filteredTasks.length} ${t.taskTypeLabel})`,
    avgProgress,
    lines,
    lang,
    `folder_${folder.id}_report.pdf`,
    t.pdfPreparedByLabel
  );
}

/**
 * Exports a Workspace-wide PDF report (supporting Active, Completed/Archive only,
 * or specific selected tasks across all folders & groups).
 */
export async function exportWorkspaceToPdf(
  folders: FolderItem[],
  projects: ProjectGroupItem[],
  tasks: TaskItem[],
  lang: LanguageCode,
  t: TranslationDictionary,
  options?: Partial<PdfExportOptions>
): Promise<void> {
  const opts: PdfExportOptions = { ...DEFAULT_PDF_EXPORT_OPTIONS, ...options };
  const filteredTasks = filterTasksForPdfExport(tasks, opts);
  const avgProgress =
    filteredTasks.length > 0
      ? Math.round(
          filteredTasks.reduce((sum, tsk) => sum + calculateTaskProgress(tsk), 0) /
            filteredTasks.length
        )
      : 0;

  const projectNameById = new Map(
    projects.map((p) => [p.id, resolveLocalizedText(p.name, p.localizedName, lang)])
  );
  const folderNameById = new Map(
    folders.map((f) => [f.id, resolveLocalizedText(f.name, f.localizedName, lang)])
  );

  const lines: ReportLine[] = [];
  const reportTitle =
    !opts.includeActiveTasks && opts.includeCompletedTasks
      ? `${t.appName} — ${t.completedTasksGroupTitle}`
      : `${t.appName} — ${t.dashboardTitle}`;

  for (const task of filteredTasks) {
    const taskTitle = resolveLocalizedText(task.title, task.localizedTitle, lang);
    const taskDesc = resolveLocalizedText(
      task.description,
      task.localizedDescription,
      lang
    );
    const prog = calculateTaskProgress(task);
    const doneTodos = task.todos.filter((td) => td.completed).length;
    const projLabel =
      (task.projectId && projectNameById.get(task.projectId)) || task.project || '';
    const listLabel = task.folderId ? folderNameById.get(task.folderId) : '';
    const taskFolderMap = new Map(
      (task.attachmentFolders || []).map((f) => [f.id, f.name])
    );

    lines.push({
      text: `${taskTitle} — ${prog}% (${doneTodos}/${task.todos.length} ${t.itemsCount})`,
      size: 20,
      weight: 'bold',
      color: '#0F172A',
      progressBar: prog,
      dividerBefore: true,
    });

    if (opts.includeDescription) {
      const locationPrefix = [listLabel, projLabel].filter(Boolean).join(' / ');
      lines.push({
        text: `${locationPrefix ? `${locationPrefix} · ` : ''}${getStatusLabel(task.status, t)} · ${getPriorityLabel(task.priority, t)} · ${t.dueDateLabel}: ${task.dueDate}`,
        size: 15,
        weight: 'normal',
        color: '#64748B',
        indent: 1,
      });
      if (taskDesc) {
        lines.push({
          text: taskDesc,
          size: 15,
          weight: 'normal',
          color: '#475569',
          indent: 1,
        });
      }
    }

    if (opts.includeTodos) {
      for (const todo of task.todos) {
        const todoTitle = resolveLocalizedText(todo.title, todo.localizedTitle, lang);
        lines.push({
          text: `${todo.completed ? '[✓]' : '[ ]'}  ${todoTitle}`,
          size: 16,
          weight: 'normal',
          color: todo.completed ? '#059669' : '#334155',
          indent: 1,
        });
      }
    }

    if (opts.includeUpdates) {
      for (const upd of task.updates) {
        const updText = resolveLocalizedText(upd.content, upd.localizedContent, lang);
        lines.push({
          text: `[${formatDateTimeStamp(upd.timestamp)}] ${upd.author}: ${updText}`,
          size: 15,
          weight: 'normal',
          color: '#475569',
          indent: 1,
        });
      }
    }

    if (opts.includePhotos) {
      const allTaskPhotos: TaskAttachment[] = [
        ...task.todos.flatMap((td) => td.photos || []),
        ...task.updates.flatMap((u) => u.photos || []),
        ...task.attachments.filter((a) => a.type === 'photo'),
      ];
      lines.push(...buildPhotoThumbnailLines(allTaskPhotos, lang));
    }

    if (opts.includeFilesList) {
      const nonPhotoFiles = task.attachments.filter((att) => att.type !== 'photo');
      for (const att of nonPhotoFiles) {
        const fldLabel = att.folderId ? taskFolderMap.get(att.folderId) : undefined;
        lines.push({
          text: `• [FILE] ${att.name} (${formatFileSize(att.sizeBytes)})${fldLabel ? ` [${fldLabel}]` : ''}`,
          size: 15,
          weight: 'normal',
          color: '#475569',
          indent: 1,
        });
      }
    }

    appendRenewalHistoryLines(lines, task, lang, t, opts, 1);
  }

  const filename =
    !opts.includeActiveTasks && opts.includeCompletedTasks
      ? 'completed_archive_report.pdf'
      : 'workspace_report.pdf';

  await renderReportToPdf(
    reportTitle,
    `${t.appName} · ${filteredTasks.length} ${t.taskTypeLabel}`,
    avgProgress,
    lines,
    lang,
    filename,
    t.pdfPreparedByLabel
  );
}

/**
 * Triggers a browser download of an Excel-compatible UTF-8 BOM CSV spreadsheet.
 */
export function exportTasksToExcelCsv(
  tasks: TaskItem[],
  projects: ProjectGroupItem[],
  folders: FolderItem[],
  filename = 'task_tracker_report.csv'
): void {
  const csvContent = buildTasksCsvReport(tasks, projects, folders);
  // Prepend UTF-8 BOM so Microsoft Excel opens Arabic, Hebrew, and English characters cleanly
  const bomAndCsv = `\uFEFF${csvContent}`;
  const blob = new Blob([bomAndCsv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export interface CalendarExportEntry {
  task: TaskItem;
  dateStr: string;
  isProjected: boolean;
}

export interface CalendarExportMeta {
  periodLabel: string;
  rangeStart: string;
  rangeEnd: string;
  scopeLabel: string;
  viewMode: 'year' | 'month' | 'week';
}

function escapeCalendarCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function sortCalendarExportEntries(
  entries: CalendarExportEntry[],
  lang: LanguageCode
): CalendarExportEntry[] {
  return [...entries].sort((a, b) => {
    const byDate = a.dateStr.localeCompare(b.dateStr);
    if (byDate !== 0) return byDate;
    const timeA = a.task.dueTime || '99:99';
    const timeB = b.task.dueTime || '99:99';
    const byTime = timeA.localeCompare(timeB);
    if (byTime !== 0) return byTime;
    const titleA = resolveLocalizedText(a.task.title, a.task.localizedTitle, lang);
    const titleB = resolveLocalizedText(b.task.title, b.task.localizedTitle, lang);
    return titleA.localeCompare(titleB);
  });
}

function formatCalendarTaskProgressLabel(
  task: TaskItem,
  t: TranslationDictionary
): string {
  if (task.simpleCompletion) {
    return task.status === 'completed'
      ? t.taskStatusDoneShort
      : t.taskStatusNotDoneShort;
  }
  return `${calculateTaskProgress(task)}%`;
}

/**
 * Pure builder for Calendar PDF report lines (grouped chronologically by date).
 */
export function buildCalendarPdfReportLines(
  entries: CalendarExportEntry[],
  meta: CalendarExportMeta,
  projects: ProjectGroupItem[],
  folders: FolderItem[],
  lang: LanguageCode,
  t: TranslationDictionary
): ReportLine[] {
  const folderMap = new Map(
    folders.map((f) => [f.id, resolveLocalizedText(f.name, f.localizedName, lang)])
  );
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const sorted = sortCalendarExportEntries(entries, lang);
  const projectedCount = sorted.filter((e) => e.isProjected).length;

  const lines: ReportLine[] = [
    {
      text: `${meta.periodLabel} (${meta.rangeStart} – ${meta.rangeEnd})`,
      size: 20,
      weight: 'bold',
      color: '#0F172A',
    },
    {
      text: `${meta.scopeLabel} · ${sorted.length} ${t.taskTypeLabel}${
        projectedCount > 0 ? ` · ${projectedCount} ${t.calendarProjectedBadge}` : ''
      }`,
      size: 15,
      weight: 'normal',
      color: '#475569',
    },
  ];

  if (sorted.length === 0) {
    lines.push({
      text: t.calendarNoTasksOnDay,
      size: 16,
      weight: 'normal',
      color: '#64748B',
      dividerBefore: true,
    });
    return lines;
  }

  const byDate = new Map<string, CalendarExportEntry[]>();
  for (const entry of sorted) {
    const bucket = byDate.get(entry.dateStr) || [];
    bucket.push(entry);
    byDate.set(entry.dateStr, bucket);
  }

  for (const [dateStr, dayEntries] of byDate.entries()) {
    lines.push({
      text: `${dateStr}  (${dayEntries.length})`,
      size: 18,
      weight: 'bold',
      color: '#1E3A8A',
      dividerBefore: true,
    });

    for (const entry of dayEntries) {
      const { task, isProjected } = entry;
      const title = resolveLocalizedText(task.title, task.localizedTitle, lang);
      const proj = task.projectId ? projectMap.get(task.projectId) : undefined;
      const projName = proj
        ? resolveLocalizedText(proj.name, proj.localizedName, lang)
        : '';
      const folderName = proj ? folderMap.get(proj.folderId) || '' : '';
      const locationPath = [folderName, projName].filter(Boolean).join(' / ');
      const progressText = formatCalendarTaskProgressLabel(task, t);
      const progNum = calculateTaskProgress(task);
      const prefix = isProjected ? `[${t.calendarProjectedBadge}] ` : '';

      lines.push({
        text: `${prefix}${title} (${progressText})`,
        size: 17,
        weight: 'bold',
        color: isProjected ? '#5B21B6' : '#0F172A',
        progressBar: isProjected || task.simpleCompletion ? undefined : progNum,
      });

      const metaParts: string[] = [];
      if (task.dueTime) metaParts.push(task.dueTime);
      if (locationPath) metaParts.push(locationPath);
      metaParts.push(getStatusLabel(task.status, t));
      metaParts.push(getPriorityLabel(task.priority, t));
      const recurrenceText = formatRecurrenceSummary(task.recurrence, t);
      if (recurrenceText) metaParts.push(recurrenceText);
      if (task.tags && task.tags.length > 0) {
        metaParts.push(task.tags.map((tg) => `#${tg.label}`).join(' '));
      }

      lines.push({
        text: metaParts.join(' · '),
        size: 14,
        weight: 'normal',
        color: '#64748B',
        indent: 1,
      });
    }
  }

  return lines;
}

/**
 * Exports the currently visible calendar schedule (including projected recurring tasks)
 * as a clean multi-language PDF report.
 */
export async function exportCalendarToPdf(
  entries: CalendarExportEntry[],
  meta: CalendarExportMeta,
  projects: ProjectGroupItem[],
  folders: FolderItem[],
  lang: LanguageCode,
  t: TranslationDictionary
): Promise<void> {
  const lines = buildCalendarPdfReportLines(entries, meta, projects, folders, lang, t);

  const uniqueTasks = new Map<string, TaskItem>();
  for (const entry of entries) {
    if (!entry.isProjected && !uniqueTasks.has(entry.task.id)) {
      uniqueTasks.set(entry.task.id, entry.task);
    }
  }
  const sourceTasks =
    uniqueTasks.size > 0
      ? Array.from(uniqueTasks.values())
      : Array.from(new Map(entries.map((e) => [e.task.id, e.task])).values());
  const avgProgress =
    sourceTasks.length > 0
      ? Math.round(
          sourceTasks.reduce((acc, tsk) => acc + calculateTaskProgress(tsk), 0) /
            sourceTasks.length
        )
      : 0;

  const safeStart = meta.rangeStart.replace(/[^0-9A-Za-z_-]+/g, '_');
  const filename = `calendar_${meta.viewMode}_${safeStart}.pdf`;

  await renderReportToPdf(
    `${t.calendarTitle} — ${meta.periodLabel}`,
    `${t.appName} · ${meta.scopeLabel}`,
    avgProgress,
    lines,
    lang,
    filename,
    t.pdfPreparedByLabel
  );
}

/**
 * Pure RFC-4180 CSV spreadsheet builder for the visible calendar schedule
 * (suitable for Microsoft Excel with UTF-8 BOM).
 */
export function buildCalendarCsvReport(
  entries: CalendarExportEntry[],
  projects: ProjectGroupItem[],
  folders: FolderItem[],
  lang: LanguageCode,
  t: TranslationDictionary
): string {
  const folderMap = new Map(
    folders.map((f) => [f.id, resolveLocalizedText(f.name, f.localizedName, lang)])
  );
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const sorted = sortCalendarExportEntries(entries, lang);

  const headers = [
    'Date',
    'Time',
    'Entry Type',
    'Folder / List',
    'Project Group',
    'Task Title',
    'Status',
    'Priority',
    'Progress',
    'Recurrence',
    'Tags',
  ];

  const rows: string[] = [headers.map(escapeCalendarCsvCell).join(',')];

  for (const entry of sorted) {
    const { task, dateStr, isProjected } = entry;
    const proj = task.projectId ? projectMap.get(task.projectId) : undefined;
    const projName = proj
      ? resolveLocalizedText(proj.name, proj.localizedName, lang)
      : '';
    const folderName = proj ? folderMap.get(proj.folderId) || '' : '';
    const title = resolveLocalizedText(task.title, task.localizedTitle, lang);
    const recurrenceText = formatRecurrenceSummary(task.recurrence, t);
    const tagsText = (task.tags || []).map((tg) => tg.label).join('; ');

    rows.push(
      [
        dateStr,
        task.dueTime || '',
        isProjected ? t.calendarProjectedBadge : t.dueDateLabel,
        folderName,
        projName,
        title,
        getStatusLabel(task.status, t),
        getPriorityLabel(task.priority, t),
        formatCalendarTaskProgressLabel(task, t),
        recurrenceText,
        tagsText,
      ]
        .map(escapeCalendarCsvCell)
        .join(',')
    );
  }

  return rows.join('\r\n');
}

/**
 * Triggers a browser download of an Excel-compatible UTF-8 BOM CSV file for the calendar.
 */
export function exportCalendarToExcelCsv(
  entries: CalendarExportEntry[],
  meta: CalendarExportMeta,
  projects: ProjectGroupItem[],
  folders: FolderItem[],
  lang: LanguageCode,
  t: TranslationDictionary,
  filename?: string
): void {
  const csvContent = buildCalendarCsvReport(entries, projects, folders, lang, t);
  const bomAndCsv = `\uFEFF${csvContent}`;
  const blob = new Blob([bomAndCsv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const safeStart = meta.rangeStart.replace(/[^0-9A-Za-z_-]+/g, '_');
  const resolvedName =
    filename || `calendar_${meta.viewMode}_${safeStart}.csv`;
  const link = document.createElement('a');
  link.href = url;
  link.download = resolvedName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}


