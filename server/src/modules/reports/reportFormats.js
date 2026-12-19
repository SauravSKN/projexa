import { ApiError } from '../accounts/validation.js';

const INK = '#2D211C';
const MUTED = '#61524B';
const CREAM = '#FFEAC5';
const SUBTLE = '#FBF6EF';
const ACCENT = '#A54D39';
const LINE = '#E5DCD0';

export const MAX_REPORT_BYTES = 8 * 1024 * 1024;

export const REPORT_MEDIA = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export function sanitizeFormulaCell(value) {
  if (typeof value !== 'string') return value;
  const normalized = value.normalize('NFKC');
  if (/^[\t\r\n]/.test(normalized) || /^[\p{Z}\p{C}]*[=+@-]/u.test(normalized)) {
    return `'${value}`;
  }
  return value;
}

export function safeFilename(raw, ext) {
  const stem = String(raw || 'projexa-report')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return `${stem || 'projexa-report'}.${ext}`;
}

function displayValue(value, type = 'text') {
  if (value === null || value === undefined || value === '') return 'N/A';
  if (type === 'percent') return `${Number(value).toFixed(2).replace(/\.00$/, '')}%`;
  if (type === 'number') return String(value);
  return String(value);
}

export async function renderXlsx(report) {
  const { default: Excel } = await import('exceljs');
  const book = new Excel.Workbook();
  book.creator = 'PROJEXA';
  book.created = new Date(report.generatedAt);
  book.modified = book.created;

  const headerFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFA54D39' } };
  const zebraFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFBF6EF' } };

  const makeSheet = (title, labels, widths) => {
    const safeTitle = title.replace(/[\\/*?:[\]]/g, ' ').trim().slice(0, 31) || 'Sheet';
    const page = book.addWorksheet(safeTitle, {
      views: [{ state: 'frozen', ySplit: 1, showGridLines: true }],
    });
    page.columns = labels.map((heading, i) => ({
      header: heading,
      width: widths?.[i] ?? Math.max(18, Math.min(44, heading.length + 10)),
    }));
    const hdr = page.getRow(1);
    hdr.height = 26;
    hdr.eachCell((cell) => {
      cell.fill = headerFill;
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.alignment = { vertical: 'middle', wrapText: true };
    });
    return page;
  };

  const appendRow = (page, values, types = []) => {
    const prepared = values.map((v, i) => {
      const t = types[i] ?? 'text';
      if (v === null || v === undefined || v === '') return 'N/A';
      if (t === 'percent') return Number(v) / 100;
      if (t === 'number') return Number(v);
      return sanitizeFormulaCell(String(v));
    });
    const row = page.addRow(prepared);
    let maxLines = 1;
    row.eachCell({ includeEmpty: true }, (cell, colIdx) => {
      const raw = values[colIdx - 1];
      const t = types[colIdx - 1] ?? 'text';
      if (typeof cell.value === 'string') {
        const colW = page.getColumn(colIdx).width ?? 24;
        const lines = cell.value.split('\n').reduce((acc, ln) => acc + Math.max(1, Math.ceil(ln.length / Math.max(10, colW * 0.85))), 0);
        maxLines = Math.max(maxLines, lines);
      }
      cell.alignment = { vertical: 'top', wrapText: true };
      if (raw !== null && raw !== undefined && raw !== '') {
        if (t === 'percent') cell.numFmt = '0.00%';
        else if (t === 'number') cell.numFmt = Number.isInteger(Number(raw)) ? '#,##0' : '#,##0.00';
      }
      if (row.number % 2 === 0) cell.fill = zebraFill;
    });
    row.height = Math.min(360, Math.max(20, maxLines * 14 + 6));
  };

  const summary = makeSheet('Summary', ['Field', 'Value'], [34, 72]);
  for (const [label, value, type] of report.summary) {
    appendRow(summary, [label, value], ['text', type ?? 'text']);
  }

  for (const table of report.tables) {
    const page = makeSheet(
      table.title,
      table.columns.map((c) => c.label),
      table.columns.map((c) => c.width ?? (c.type === 'text' ? 28 : 16)),
    );
    if (table.rows.length === 0) {
      appendRow(page, ['No matching records', ...table.columns.slice(1).map(() => '')], table.columns.map(() => 'text'));
    } else {
      for (const row of table.rows) {
        appendRow(
          page,
          row,
          table.columns.map((c) => c.type ?? 'text'),
        );
      }
      page.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: table.rows.length + 1, column: table.columns.length },
      };
    }
  }

  const out = await book.xlsx.writeBuffer();
  return Buffer.from(out);
}

export async function renderPdf(report) {
  const { default: PDFDocument } = await import('pdfkit');
  const landscape = report.tables.some((t) => t.columns.length > 5);
  const doc = new PDFDocument({
    size: 'A4',
    layout: landscape ? 'landscape' : 'portrait',
    margin: 36,
    bufferPages: true,
    autoFirstPage: false,
    info: {
      Title: report.title,
      Author: 'PROJEXA',
      Subject: report.subtitle || 'PROJEXA Academic Monitoring Report',
    },
  });

  const chunks = [];
  let total = 0;
  const done = new Promise((resolve, reject) => {
    doc.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_REPORT_BYTES) {
        doc.destroy(new ApiError(413, 'REPORT_TOO_LARGE', 'Generated report exceeds maximum size.'));
        return;
      }
      chunks.push(chunk);
    });
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));
  });

  const margin = 36;
  const pageWidth = () => doc.page.width - margin * 2;
  const bottomLimit = () => doc.page.height - 52;
  let y = 0;

  const newPage = () => {
    doc.addPage();
    doc.rect(margin, 28, pageWidth(), 4).fill(ACCENT);
    doc.font('Helvetica-Bold').fontSize(11).fillColor(ACCENT).text('PROJEXA', margin, 38, { width: 90 });
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(MUTED)
      .text('ACADEMIC MONITORING REPORT (NON-GRADING)', margin + 88, 40, { width: pageWidth() - 88 });
    y = 62;
  };

  const ensureSpace = (needed) => {
    if (y + needed > bottomLimit()) newPage();
  };

  newPage();
  doc.font('Helvetica-Bold').fontSize(16).fillColor(INK).text(report.title, margin, y, { width: pageWidth() });
  y = doc.y + 4;
  if (report.subtitle) {
    doc.font('Helvetica').fontSize(9.5).fillColor(MUTED).text(report.subtitle, margin, y, { width: pageWidth() });
    y = doc.y + 10;
  }

  const drawRow = (cells, widths, isHeader, isAlt) => {
    const pad = 5;
    const fontName = isHeader ? 'Helvetica-Bold' : 'Helvetica';
    const fontSize = 8.5;
    doc.font(fontName).fontSize(fontSize);
    const heights = cells.map((txt, idx) => doc.heightOfString(txt, { width: Math.max(20, widths[idx] - pad * 2), lineGap: 1 }));
    const h = Math.max(18, ...heights) + pad * 2;
    if (y + h > bottomLimit()) {
      newPage();
    }
    if (isHeader) {
      doc.rect(margin, y, pageWidth(), h).fill(CREAM);
    } else if (isAlt) {
      doc.rect(margin, y, pageWidth(), h).fill(SUBTLE);
    }
    let x = margin;
    for (let i = 0; i < cells.length; i += 1) {
      doc
        .font(fontName)
        .fontSize(fontSize)
        .fillColor(INK)
        .text(cells[i], x + pad, y + pad, { width: Math.max(20, widths[i] - pad * 2), lineGap: 1 });
      x += widths[i];
    }
    doc.moveTo(margin, y + h).lineTo(margin + pageWidth(), y + h).strokeColor(LINE).lineWidth(0.5).stroke();
    y += h;
  };

  // Summary section
  ensureSpace(40);
  doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text('Summary', margin, y, { width: pageWidth() });
  y = doc.y + 6;
  const sumWidths = [pageWidth() * 0.34, pageWidth() * 0.66];
  drawRow(['Measure', 'Value'], sumWidths, true, false);
  report.summary.forEach(([label, val, type], idx) => {
    drawRow([String(label), displayValue(val, type)], sumWidths, false, idx % 2 === 1);
  });
  y += 12;

  // Tables
  for (const table of report.tables) {
    ensureSpace(54);
    doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text(table.title, margin, y, { width: pageWidth() });
    y = doc.y + 6;
    const weights = table.columns.map((c) => (c.type === 'text' ? 1.6 : 1));
    const sumW = weights.reduce((a, b) => a + b, 0);
    const widths = weights.map((w) => (pageWidth() * w) / sumW);
    drawRow(
      table.columns.map((c) => c.label),
      widths,
      true,
      false,
    );
    if (table.rows.length === 0) {
      drawRow(
        ['No matching records', ...table.columns.slice(1).map(() => '')],
        widths,
        false,
        false,
      );
    } else {
      table.rows.forEach((row, rIdx) => {
        drawRow(
          row.map((val, cIdx) => displayValue(val, table.columns[cIdx]?.type)),
          widths,
          false,
          rIdx % 2 === 1,
        );
      });
    }
    y += 12;
  }

  // Page numbers
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(MUTED)
      .text(
        `Generated ${new Date(report.generatedAt).toISOString()} · Page ${i + 1} of ${range.count}`,
        margin,
        doc.page.height - 32,
        { width: pageWidth(), align: 'right' },
      );
  }

  doc.end();
  return done;
}
