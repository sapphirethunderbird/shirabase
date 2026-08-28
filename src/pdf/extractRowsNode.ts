import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { clusterRows, type Row, type PositionedItem } from './rowCluster';

/**
 * Node-side counterpart to `extractText.ts`.
 *
 * The browser module resolves its worker and CMaps through Vite's asset
 * pipeline, which does not exist under Node, so ingest scripts and tests use
 * pdf.js's legacy build with CMaps read straight from node_modules. Everything
 * after extraction — clustering, parsing, chunking — is shared.
 */

const CMAP_URL = fileURLToPath(new URL('../../node_modules/pdfjs-dist/cmaps/', import.meta.url));

export async function extractRowsFromBuffer(data: Uint8Array): Promise<Row[]> {
  const doc = await getDocument({ data, cMapUrl: CMAP_URL, cMapPacked: true }).promise;
  const rows: Row[] = [];

  for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
    const page = await doc.getPage(pageNum);
    const content = await page.getTextContent();
    const items: PositionedItem[] = [];
    for (const it of content.items as Array<{ str?: string; transform?: number[] }>) {
      if (typeof it.str === 'string' && it.transform) {
        items.push({ str: it.str, x: it.transform[4], y: it.transform[5] });
      }
    }
    rows.push(...clusterRows(items, pageNum));
  }
  return rows;
}

export function extractRowsFromFile(path: string): Promise<Row[]> {
  return extractRowsFromBuffer(new Uint8Array(readFileSync(path)));
}
