// The project zip (pure): what is in it, writing and reading it, and names that stay unique inside it. Each tool's
// data files come from its module (e.g. modules/heatmap/heatmap-files.ts) through the panelFiles hook.

import type JSZipType from 'jszip';
import type { Panel, PanelResult, Project } from '@/shared/types/index.ts';
import { safeFileName } from '@/shared/utils/tables.ts';
import { parseProject, type Raw, serializeProject } from './project.ts';

/** A panel with its result, as the exports take them. */
export interface ResultItem<R = PanelResult> {
  panel: Panel;
  result: R;
}

/** A file to put in the project zip. */
export interface ZipFile {
  path: string;
  content: string | Blob;
}

const README = `ColorDigitizer project archive

project.json          Calibration metadata (grid corners, colorbar line and ticks,
                      labels, settings, page and review of each panel).
                      Coordinates are pixels in the panel's source/page-<n>.png.
source/               The original uploaded file and the rendered image of each
                      page that has panels.
data/                 Extracted data as CSV, one or more files per panel.
agent/                actions.json and decisions.json: what the agent API and the
                      heatmap agent changed and decided (with confidences).

Load this zip back into ColorDigitizer to review or re-run the extraction.
`;

const pageImagePath = (page: number | string) => `source/page-${page}.png`;

// Unique, file-system safe base names for panels, in panel order.
export function panelFileBases(panels: Panel[]) {
  const used = new Set();
  return panels.map((panel, i) => {
    let base = safeFileName(panel.name);
    // Ignoring case: macOS and Windows unpack "Fig A" and "fig a" into one file.
    while (used.has(base.toLowerCase())) base += `_${i + 1}`;
    used.add(base.toLowerCase());
    return base;
  });
}

// The files with a number added to every path another one has (ignoring case): the long table of "Fig 2" and the
// matrix of a panel "Fig 2 long" are both Fig_2_long.csv, and the zip would keep only the last.
export function uniquePaths(files: ZipFile[]): ZipFile[] {
  const used = new Set<string>();
  return files.map((f) => {
    let path = f.path;
    for (let n = 2; used.has(path.toLowerCase()); n++) path = f.path.replace(/(\.[^./]*)?$/, `_${n}$1`);
    used.add(path.toLowerCase());
    return path === f.path ? f : { ...f, path };
  });
}

// Build the project zip. `JSZip` is the JSZip constructor; `sourceFile` is the
// original upload (File/Blob, may be null); `pagePngs` maps page number to a
// PNG Blob of that rendered page; `files` are extra [{path, content}] entries
// such as data CSVs.
export async function buildProjectZip(
  JSZip: typeof JSZipType,
  {
    project,
    sourceFile,
    pagePngs,
    files = [],
  }: { project: Project; sourceFile: File | null; pagePngs: Map<number, Blob>; files?: ZipFile[] },
) {
  const zip = new JSZip();
  const json = serializeProject(project);
  if (json.source) {
    json.source.originalFile = sourceFile ? `source/${safeFileName(sourceFile.name)}` : null;
    json.source.pageImages = {};
    for (const [page, png] of pagePngs) {
      json.source.pageImages[page] = pageImagePath(page);
      zip.file(pageImagePath(page), png);
    }
    // Readers of the first format only know the image of the current page.
    json.source.pageImage = json.source.pageImages[json.source.page || 1] || null;
  }
  zip.file('project.json', JSON.stringify(json, null, 2));
  zip.file('README.txt', README);
  if (sourceFile) zip.file(json.source!.originalFile as string, sourceFile);
  for (const f of uniquePaths(files)) zip.file(f.path, f.content);
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

// Parse a project zip. Returns {project, pageImages: Map(page → Blob),
// originalFile: {name, blob}|null}.
export async function readProjectZip(JSZip: typeof JSZipType, blob: Blob) {
  const zip = await JSZip.loadAsync(blob);
  const entry = zip.file('project.json');
  if (!entry && zip.file('settings.json'))
    throw new Error('this is a settings zip. Import it under Settings → Import and export.');
  if (!entry) throw new Error('Invalid project zip: project.json not found.');
  let json: Raw;
  try {
    json = JSON.parse(await entry.async('string'));
  } catch {
    throw new Error('Invalid project zip: project.json is not valid JSON.');
  }
  const project = parseProject(json);
  const src = json.source || {};
  const paths = src.pageImages && typeof src.pageImages === 'object' ? { ...src.pageImages } : {};
  if (src.pageImage && !Object.values(paths).includes(src.pageImage)) paths[src.page || 1] = src.pageImage;
  const pageImages = new Map();
  for (const [page, path] of Object.entries(paths)) {
    const file = typeof path === 'string' && zip.file(path);
    if (file) pageImages.set(Number(page), await file.async('blob'));
  }
  const orig = src.originalFile && zip.file(src.originalFile);
  const originalFile = orig
    ? { name: src.fileName || src.originalFile.split('/').pop(), blob: await orig.async('blob') }
    : null;
  return { project, pageImages, originalFile };
}
