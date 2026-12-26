import JSZip from 'jszip';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { createProject, rescalePanel } from '@/core/project/project.ts';
import { readProjectZip } from '@/core/project/project-zip.ts';
import type {
  DomEl,
  GoToPageOptions,
  PageImage,
  SourceInfo,
  SourceMembers,
  ViewerApi,
  WorkspaceContext,
} from '@/shared/types/index.ts';
import { isFormField } from '@/shared/utils/typing.ts';
import { pagesToDrop } from './page-memory.ts';
import {
  canvasImageData,
  fileKind,
  imageToCanvas,
  openPdf,
  pdfPageScale,
  renderPdfPage,
  sha256Hex,
} from './pdf-loader.ts';

// The source file and its pages: opening PDFs, images and project zips
// (file dialog, examples, drag and drop, paste), PDF pages, render
// resolution and the zoom box.
//
// w is the workspace's private context (workspace.ts). Other modules'
// functions are called through it at call time (setMode, changed, ensurePagePanel, ...).
export function setupWorkspaceSource(w: WorkspaceContext): SourceMembers {
  const { $, app } = w;

  // Counts the files asked for. Only the latest may replace the project: a slow PDF must not land on top of the
  // figure opened after it.
  let opens = 0;

  // Page flips and re-renders wait for each other: one that started from the page or scale before the other ended
  // showed one page's image as another's.
  let queue: Promise<unknown> = Promise.resolve();
  function inTurn<T>(fn: () => Promise<T>): Promise<T> {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  }

  async function openFile(file: File | null | undefined): Promise<boolean> {
    if (!file) return false;
    const kind = fileKind(file);
    if (kind === 'unknown') {
      w.toast(`Unsupported file type: ${file.name}`, true);
      return false;
    }
    w.toast(''); // a message about the previous figure no longer applies
    if (
      hasCalibration() &&
      !confirm(
        kind === 'zip'
          ? 'Opening a project replaces the current one. Continue?'
          : 'Opening a new file starts a new project and discards the current calibration. Continue?',
      )
    )
      return false;
    const mine = ++opens;
    const latest = () => mine === opens;
    try {
      w.setMode(null);
      if (kind === 'zip') {
        return await openProjectZip(file, latest);
      }
      w.status(`Loading ${file.name}…`);
      const project = createProject(w.tool().kind);
      Object.assign(project.panels[0].settings, w.panelDefaults(w.tool().kind));
      project.activePanelId = project.panels[0].id;
      project.name = file.name.replace(/\.[^.]+$/, '');
      project.source = {
        fileName: file.name,
        mime: file.type || null,
        page: 1,
        pageCount: 1,
        renderScale: 1,
        pageScale: 1,
        width: 0,
        height: 0,
        sha256: null,
      };
      let doc: PDFDocumentProxy | null = null;
      let canvas: HTMLCanvasElement;
      if (kind === 'pdf') {
        doc = await openPdf(file);
        project.source.pageCount = doc.numPages;
        const scale = Math.max(Number($('scale-select').value), w.tool().minRenderScale ?? 0);
        const r = await renderPdfPage(doc, 1, scale);
        canvas = r.canvas;
        project.source.renderScale = scale;
        project.source.pageScale = r.scale;
      } else {
        canvas = await imageToCanvas(file);
      }
      if (!latest()) {
        destroyPdf(doc);
        return false;
      }
      replacePdfDoc(doc);
      app.project = project;
      app.originalFile = file;
      w.clearHistory();
      app.lastActive.clear();
      app.pages = new Map([[1, { canvas, imageData: canvasImageData(canvas), scale: project.source.pageScale }]]);
      app.cache.clear();
      showPage(1);
      w.startNextStep();
      w.status('');
      sha256Hex(file).then((h) => (project.source!.sha256 = h));
      return true;
    } catch (err) {
      console.error(err);
      if (latest()) w.status(''); // else it belongs to the file opened after this one
      w.toast(`Could not open ${file.name}: ${(err as Error).message}`, true);
      return false;
    }
  }

  // The previous document is destroyed: it holds the whole file and its parsed pages in the worker.
  function replacePdfDoc(doc: PDFDocumentProxy | null) {
    if (app.pdfDoc !== doc) destroyPdf(app.pdfDoc);
    app.pdfDoc = doc;
  }
  function destroyPdf(doc: PDFDocumentProxy | null) {
    doc?.loadingTask.destroy().catch(() => {});
  }

  function hasCalibration() {
    return app.project.panels.some(
      (p) => p.grid.corners || p.colorbar.start || p.colorbar.colormap || w.toolFor(p)?.hasCalibration?.(p),
    );
  }

  // Display a page that is already in app.pages.
  function showPage(page: number, { keepView = false }: { keepView?: boolean } = {}) {
    const entry = app.pages.get(page)!;
    app.drag = null; // a new page or project ends any drag left over
    app.sourceCanvas = entry.canvas;
    app.imageData = entry.imageData;
    app.project.source!.width = entry.canvas.width;
    app.project.source!.height = entry.canvas.height;
    app.project.source!.pageScale = entry.scale;
    w.viewer.setSource(entry.canvas, { keepView });
    app.pages.delete(page); // to the end: the pages are in the order they were shown
    app.pages.set(page, entry);
    dropOldPages();
    w.onHover(null);
    updateSourceUi();
    w.changed();
  }

  // Forget pages that a flip back can render again. Pages from a project zip without its PDF cannot be; pages with
  // panels stay for their results, also those only undo brings back.
  function dropOldPages() {
    if (!app.pdfDoc) return;
    const inUse = new Set([app.project, ...app.history, ...app.future].flatMap((x) => x.panels.map((p) => p.page)));
    for (const page of pagesToDrop(app.pages.keys(), inUse)) app.pages.delete(page);
  }

  // Rendered image of a page, rendering it from the PDF when needed.
  async function ensurePage(page: number): Promise<PageImage | null | undefined> {
    while (!app.pages.has(page)) {
      const doc = app.pdfDoc;
      if (!doc) return null;
      const wanted = app.project.source!.renderScale;
      const { canvas, scale } = await renderPdfPage(doc, page, wanted);
      if (app.pdfDoc !== doc) return null; // another file was opened meanwhile
      if (app.project.source!.renderScale !== wanted) continue; // so was another resolution chosen: render again
      app.pages.set(page, { canvas, imageData: canvasImageData(canvas), scale });
    }
    return app.pages.get(page);
  }

  function updateSourceUi() {
    const s = app.project.source!;
    $('source-label').textContent = s.fileName;
    $('source-label').title = s.fileName;
    $('source-label').classList.remove('muted');
    // Page controls also work for a reopened project that has several page images but no PDF.
    const isPdf = !!app.pdfDoc || s.pageCount > 1;
    $('pdf-controls').hidden = !isPdf;
    // The file name is in the top bar and the page number in the page controls next to it; only the size here.
    $('source-info').textContent = `${s.width} × ${s.height} px`;
    if (isPdf) {
      $('page-input').max = String(s.pageCount);
      w.setValue($('page-input'), s.page);
      $('page-count').textContent = `of ${s.pageCount}`;
      $('page-prev').disabled = s.page <= 1;
      $('page-next').disabled = s.page >= s.pageCount;
      // The nearest choice: projects saved before 2026-12-25 hold the scale the canvas limit allowed (5.8× for 6×).
      const opts = [...$('scale-select').options];
      const opt = opts.reduce((a, o) =>
        Math.abs(Number(o.value) - s.renderScale) < Math.abs(Number(a.value) - s.renderScale) ? o : a,
      );
      if (opt) $('scale-select').value = opt.value;
    }
  }

  // 100% is the page's true size: a PDF rendered at 3× shows 100% at viewer scale 1/3.
  function showZoom(v: ViewerApi) {
    const el = $('zoom-level');
    if (document.activeElement === el) return; // don't overwrite what is being typed
    const pct = `${Math.round(v.scale * (app.project?.source?.pageScale || 1) * 100)}%`;
    if (el.value !== pct) el.value = pct;
  }
  // Typed zoom: "150", "150%" or "1.5x"; zooms around the view's center. Bad input reverts.
  function applyZoomInput() {
    const el = $('zoom-level');
    const m = el.value.trim().match(/^(\d+(?:\.\d+)?)\s*(%|x|×)?$/i);
    const pct = m ? Number(m[1]) * (/x|×/i.test(m[2] || '') ? 100 : 1) : NaN;
    if (pct > 0 && w.viewer.source) w.viewer.zoomBy(pct / 100 / (app.project.source!.pageScale || 1) / w.viewer.scale);
    el.value = '';
    showZoom(w.viewer);
  }

  // Switch the view to another PDF page. Panels stay with the page they were
  // made on; the new page shows its own panels (or a fresh one).
  const goToPage = (page: number, opts?: GoToPageOptions) => inTurn(() => flipTo(page, opts));
  async function flipTo(page: number, { keepActive = false }: GoToPageOptions = {}) {
    const s = app.project.source;
    if (!s) return;
    page = Math.min(s.pageCount, Math.max(1, Math.round(page) || 1));
    if (page === s.page) {
      updateSourceUi();
      return;
    }
    try {
      w.status(`Rendering page ${page}…`);
      const entry = await ensurePage(page);
      if (app.project.source !== s) return; // another file was opened meanwhile
      if (!entry) throw new Error('the page image is not available');
      // The figure is rarely on the page a PDF opens at: a grid not begun yet is placed on the page flipped to.
      const placingGrid = app.mode?.type === 'grid' && !app.mode.points.length;
      w.setMode(null);
      const oldPage = s.page;
      const leaving = w.activePanel();
      app.lastActive.set(w.activeKey(oldPage), leaving.id);
      // Drop untouched placeholder panels left on the page being left.
      app.project.panels = app.project.panels.filter((p) => p.page !== oldPage || !w.isEmptyPanel(p));
      s.page = page;
      w.ensurePagePanel(page, leaving.tool === w.tool().kind ? leaving.settings : undefined);
      if (!keepActive || !w.pagePanels().some((p) => p.id === app.project.activePanelId)) {
        const remembered = app.lastActive.get(w.activeKey(page));
        app.project.activePanelId = w.pagePanels().some((p) => p.id === remembered)
          ? remembered!
          : w.pagePanels()[0].id;
      }
      app.tableCell = null;
      app.hoverCell = null;
      showPage(page);
      if (placingGrid && !w.activePanel().grid.corners) w.startNextStep();
      w.status('');
    } catch (err) {
      console.error(err);
      w.status('');
      updateSourceUi();
      w.toast(`Could not show page ${page}: ${(err as Error).message}`, true);
    }
  }

  // Re-render at another resolution. All panel coordinates scale with it, each by its own page's factor: the
  // canvas limit caps large pages below the scale asked for, so pages of one file can differ.
  const changeScale = (scale: number) => inTurn(() => rerender(scale));
  async function rerender(scale: number) {
    const s = app.project.source;
    const doc = app.pdfDoc;
    if (!s || !doc || Math.abs(scale - s.renderScale) < 1e-9) return;
    try {
      w.status('Rendering…');
      const r = await renderPdfPage(doc, s.page, scale);
      // Undo snapshots move to the new pixel space with the panels, so a re-render keeps the history.
      const everyPanel = () => [app.project, ...app.history, ...app.future].flatMap((x) => x.panels);
      const factors = new Map<number, number>();
      const pages = new Set([s.page, ...everyPanel().map((p) => p.page)]);
      for (const page of pages) {
        if (page > doc.numPages) continue; // a hand-edited project file
        factors.set(page, (await pdfPageScale(doc, page, scale)) / (await pdfPageScale(doc, page, s.renderScale)));
      }
      if (app.project.source !== s) return; // another file was opened meanwhile
      for (const p of everyPanel()) rescalePanel(p, factors.get(p.page) ?? 1);
      // A placement under way: its first clicks are pixels too.
      if (app.mode?.lim) w.setMode(null);
      else if (app.mode) {
        const f = factors.get(s.page)!;
        app.mode.points = app.mode.points.map((p) => p && { ...p, x: p.x * f, y: p.y * f });
      }
      app.drag = null;
      s.renderScale = scale;
      app.pages = new Map([[s.page, { canvas: r.canvas, imageData: canvasImageData(r.canvas), scale: r.scale }]]);
      app.cache.clear();
      showPage(s.page);
      if (r.scale < scale) w.toast(`Resolution limited to ${Math.round(72 * r.scale)} dpi by the browser canvas size.`);
      w.status('');
    } catch (err) {
      console.error(err);
      w.status('');
      updateSourceUi();
      w.toast(`Could not render page: ${(err as Error).message}`, true);
    }
  }

  // The chart tools need at least `min` (ToolHooks.minRenderScale): thin lines and small markers are a pixel
  // or two at the default. Only PDFs re-render; images stay as they are.
  async function ensureRenderScale(min: number) {
    const s = app.project.source;
    if (!app.pdfDoc || !s || s.renderScale >= min - 1e-9) return;
    await changeScale(min);
    if (app.project.source === s)
      w.toast(`Rendered at ${Math.round(72 * s.pageScale)} dpi so thin chart lines and markers can be found.`);
  }

  // Everything is loaded before the open project is touched, so a zip that fails (or is overtaken by another file)
  // leaves it whole.
  async function openProjectZip(file: File, latest: () => boolean): Promise<boolean> {
    w.status(`Opening ${file.name}…`);
    const { project, pageImages, originalFile } = await readProjectZip(JSZip, file);
    const src = (project.source || {}) as Partial<SourceInfo>;
    const origFile = originalFile ? new File([originalFile.blob], originalFile.name, { type: src.mime || '' }) : null;
    let doc: PDFDocumentProxy | null = null;
    if (origFile && fileKind(origFile) === 'pdf') {
      try {
        doc = await openPdf(origFile);
      } catch (err) {
        console.warn('Could not reopen the original PDF', err);
      }
    }
    const page = src.page || 1;
    const renderScale = src.renderScale || 1;
    const pages = new Map<number, PageImage>();
    const addPage = (n: number, canvas: HTMLCanvasElement, scale: number) =>
      pages.set(n, { canvas, imageData: canvasImageData(canvas), scale });
    try {
      for (const [n, blob] of pageImages)
        addPage(n, await imageToCanvas(blob), doc ? await pdfPageScale(doc, n, renderScale) : renderScale);
      if (!pages.has(page)) {
        if (doc) {
          const r = await renderPdfPage(doc, page, renderScale);
          addPage(page, r.canvas, r.scale);
        } else if (origFile) {
          const canvas = await imageToCanvas(origFile);
          // An image re-decoded at a different size than recorded: scale the calibration.
          if (src.width && canvas.width !== src.width)
            project.panels.forEach((p) => rescalePanel(p, canvas.width / src.width!));
          addPage(page, canvas, 1);
        } else throw new Error('The project zip contains no source image.');
      }
    } catch (err) {
      destroyPdf(doc);
      throw err;
    }
    if (!latest()) {
      destroyPdf(doc);
      return false;
    }
    replacePdfDoc(doc);
    project.source = {
      fileName: src.fileName || origFile?.name || 'source.png',
      mime: src.mime || null,
      page,
      pageCount: doc ? doc.numPages : Math.max(src.pageCount || 1, ...pages.keys()),
      renderScale,
      pageScale: renderScale,
      width: src.width || 0,
      height: src.height || 0,
      sha256: src.sha256 || null,
    };
    app.project = project;
    app.pages = pages;
    app.cache.clear();
    app.lastActive.clear();
    project.panels.forEach((p) => p.colorbar.ticks.forEach((k) => (k.id = w.newTickId())));
    w.ensurePagePanel(page);
    project.activePanelId = w.pagePanels()[0].id;
    app.originalFile = origFile;
    w.clearHistory();
    showPage(page);
    w.status('');
    if (origFile && !project.source.sha256) sha256Hex(origFile).then((h) => (project.source!.sha256 = h));
    const pageCount = new Set(project.panels.map((p) => p.page)).size;
    const counts = Object.values(w.tools)
      .map((t) => [t, project.panels.filter((p) => p.tool === t.kind && !w.isEmptyPanel(p)).length] as const)
      .filter(([, n]) => n)
      .map(([t, n]) => `${n} ${t.label || t.kind} panel${n === 1 ? '' : 's'}`);
    w.toast(
      `Opened project with ${counts.join(' and ') || 'no calibrated panels'}${pageCount > 1 ? ` on ${pageCount} pages` : ''}.`,
    );
    return true;
  }

  // File inputs, drag & drop, paste
  for (const id of ['file-input', 'file-input-2']) {
    $(id).addEventListener('change', (e) => {
      const input = e.target as HTMLInputElement;
      openFile(input.files![0]);
      input.value = '';
    });
  }

  // The file pickers are buttons (focusable, unlike a <label> around the input) that open the hidden input.
  $('btn-open').addEventListener('click', () => $('file-input').click());
  // The whole dashed drop area opens the file dialog, its Choose file… button included (the click bubbles up).
  // It is role="button" with tabindex 0, so Enter and Space open it too.
  $('dropzone').addEventListener('click', () => $('file-input-2').click());
  $('dropzone').addEventListener('keydown', (e) => {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault(); // Space would scroll
    $('file-input-2').click();
  });

  // Example files ship with the app. fetch() fails on file://, so say how to run it.
  for (const btn of document.querySelectorAll<HTMLElement>('[data-example]')) {
    btn.addEventListener('click', async () => {
      try {
        const res = await fetch(btn.dataset.example!);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        await openFile(new File([blob], btn.dataset.example!.split('/').pop()!, { type: btn.dataset.exampleType }));
      } catch (err) {
        w.toast(`Could not load the example (${(err as Error).message}). Serve the app with npm run dev.`, true);
      }
    });
  }

  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    dragDepth++;
    $('drop-overlay').hidden = false;
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) $('drop-overlay').hidden = true;
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('drop-overlay').hidden = true;
    openFile(e.dataTransfer?.files?.[0]);
  });
  window.addEventListener('paste', (e) => {
    // Pasting into any form field, a checkbox included, does not open the clipboard image.
    if (isFormField(e.target)) return;
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
    if (!item) return;
    const blob = item.getAsFile();
    const ext = item.type.split('/')[1] || 'png';
    openFile(new File([blob!], `pasted-image.${ext}`, { type: item.type }));
  });

  // Source
  $('zoom-level').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') $('zoom-level').value = ''; // cancel: empty input reverts on blur
    if (e.key === 'Enter' || e.key === 'Escape') $('zoom-level').blur();
  });
  $('zoom-level').addEventListener('blur', applyZoomInput);
  $('zoom-level').addEventListener('focus', () => $('zoom-level').select());
  $('page-prev').addEventListener('click', () => goToPage(w.currentPage() - 1));
  $('page-next').addEventListener('click', () => goToPage(w.currentPage() + 1));
  $('page-input').addEventListener('change', (e) => goToPage(Number((e.target as DomEl).value)));
  $('scale-select').addEventListener('change', (e) => changeScale(Number((e.target as DomEl).value)));

  window.addEventListener('beforeunload', (e) => {
    if (hasCalibration()) e.preventDefault();
  });

  return { openFile, hasCalibration, ensurePage, showZoom, goToPage, ensureRenderScale };
}
