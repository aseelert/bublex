/**
 * Note PDF export
 * ===============
 *
 * Draws the blocks of utils/notePdf/blocks.ts into an A4 PDF with jsPDF and saves it (to the file the user picked, see
 * utils/saveFile.ts, or as a normal download). Runs
 * entirely in the browser: nothing is sent anywhere. jsPDF is loaded on first use (dynamic
 * import), so it is not part of the normal bundle.
 *
 * Text is wrapped and paginated by hand; the footer carries the page number and the export date.
 */

import { buildNoteBlocks, pdfFileName, pdfSafe, type Block, type PdfNoteInput } from './blocks';
import { toLocalDay } from '../date';
import { writeToTarget, type SaveTarget } from '../saveFile';

const PAGE = { w: 210, h: 297, margin: 18 };
const BODY = 10;
const LINE = 1.42;
const PT_TO_MM = 0.3528;

export async function exportNotePdf(input: PdfNoteInput, noteId: number, target: SaveTarget = { kind: 'download' }): Promise<string> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const blocks = buildNoteBlocks(input);
  const width = PAGE.w - 2 * PAGE.margin;
  let y = PAGE.margin;

  const lineHeight = (size: number) => size * PT_TO_MM * LINE;
  const ensure = (needed: number) => {
    if (y + needed > PAGE.h - PAGE.margin - 6) {
      doc.addPage();
      y = PAGE.margin;
    }
  };
  const wrap = (text: string, w: number, size: number, style: 'normal' | 'bold' = 'normal', font = 'helvetica'): string[] => {
    doc.setFont(font, style);
    doc.setFontSize(size);
    return doc.splitTextToSize(pdfSafe(text), w) as string[];
  };
  const write = (lines: string[], x: number, size: number, style: 'normal' | 'bold' = 'normal', color = 20, font = 'helvetica') => {
    doc.setFont(font, style);
    doc.setFontSize(size);
    doc.setTextColor(color);
    for (const line of lines) {
      ensure(lineHeight(size));
      y += lineHeight(size) * 0.8;
      doc.text(line, x, y);
      y += lineHeight(size) * 0.2;
    }
  };
  const gap = (mm: number) => {
    y += mm;
  };

  const draw = (block: Block) => {
    switch (block.type) {
      case 'title':
        write(wrap(block.text, width, 18, 'bold'), PAGE.margin, 18, 'bold', 10);
        gap(2);
        doc.setDrawColor(200);
        doc.line(PAGE.margin, y, PAGE.w - PAGE.margin, y);
        gap(4);
        break;
      case 'meta':
        for (const [label, value] of block.rows) {
          const lines = wrap(value, width - 38, 9);
          ensure(lineHeight(9) * lines.length);
          write([label], PAGE.margin, 9, 'bold', 90);
          y -= lineHeight(9);
          write(lines, PAGE.margin + 38, 9, 'normal', 30);
        }
        gap(4);
        break;
      case 'heading': {
        const size = block.level === 1 ? 14 : block.level === 2 ? 12 : 10.5;
        gap(3);
        ensure(lineHeight(size) * 2);
        write(wrap(block.text, width, size, 'bold'), PAGE.margin, size, 'bold', 10);
        gap(1.5);
        break;
      }
      case 'section':
        gap(5);
        ensure(14);
        write([pdfSafe(block.text)], PAGE.margin, 12, 'bold', 10);
        gap(1.5);
        break;
      case 'paragraph':
        write(wrap(block.text, width, BODY), PAGE.margin, BODY);
        gap(2.5);
        break;
      case 'note':
        write(wrap(block.text, width, BODY), PAGE.margin, BODY, 'normal', 150);
        gap(3);
        break;
      case 'list':
        for (const item of block.items) {
          const indent = PAGE.margin + 3 + item.depth * 5;
          const lines = wrap(item.text, width - (indent - PAGE.margin) - 6, BODY);
          ensure(lineHeight(BODY) * Math.min(lines.length, 2));
          write([pdfSafe(item.marker)], indent, BODY);
          y -= lineHeight(BODY);
          write(lines, indent + 6, BODY);
        }
        gap(2.5);
        break;
      case 'quote': {
        const lines = wrap(block.text, width - 8, BODY);
        const start = y;
        write(lines, PAGE.margin + 6, BODY, 'normal', 90);
        doc.setDrawColor(170);
        doc.setLineWidth(0.6);
        doc.line(PAGE.margin + 2, start, PAGE.margin + 2, y);
        doc.setLineWidth(0.2);
        gap(2.5);
        break;
      }
      case 'code': {
        const lines = block.text.split('\n').flatMap((l) => wrap(l || ' ', width - 6, 8.5, 'normal', 'courier'));
        for (const line of lines) {
          ensure(lineHeight(8.5));
          doc.setFillColor(243, 244, 246);
          doc.rect(PAGE.margin, y, width, lineHeight(8.5), 'F');
          write([line], PAGE.margin + 3, 8.5, 'normal', 40, 'courier');
        }
        gap(2.5);
        break;
      }
      case 'rule':
        gap(2);
        doc.setDrawColor(200);
        doc.line(PAGE.margin, y, PAGE.w - PAGE.margin, y);
        gap(3);
        break;
      case 'table': {
        const cols = Math.max(...block.rows.map((r) => r.length), 1);
        const colW = width / cols;
        block.rows.forEach((row, ri) => {
          const cells = Array.from({ length: cols }, (_, c) => wrap(row[c] ?? '', colW - 3, 8.5, ri === 0 ? 'bold' : 'normal'));
          const h = Math.max(...cells.map((c) => c.length)) * lineHeight(8.5) + 1.5;
          ensure(h);
          if (ri === 0) {
            doc.setFillColor(235, 237, 240);
            doc.rect(PAGE.margin, y, width, h, 'F');
          }
          const top = y;
          cells.forEach((cell, c) => {
            y = top + 0.5;
            write(cell, PAGE.margin + c * colW + 1.5, 8.5, ri === 0 ? 'bold' : 'normal', 20);
          });
          y = top + h;
          doc.setDrawColor(215);
          doc.line(PAGE.margin, y, PAGE.w - PAGE.margin, y);
        });
        gap(3);
        break;
      }
    }
  };

  blocks.forEach(draw);

  const pages = doc.getNumberOfPages();
  const stamp = toLocalDay();
  for (let p = 1; p <= pages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(140);
    doc.text(`Bublex - exported ${stamp}`, PAGE.margin, PAGE.h - 10);
    doc.text(`${p} / ${pages}`, PAGE.w - PAGE.margin, PAGE.h - 10, { align: 'right' });
  }

  const fileName = pdfFileName(input.title, noteId);
  if (!(await writeToTarget(target, doc.output('blob')))) doc.save(fileName);
  return fileName;
}
