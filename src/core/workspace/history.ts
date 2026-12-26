import type { AppState, HistoryMembers, Panel, WorkspaceContext } from '@/shared/types/index.ts';

// Undo and redo: snapshots of every panel, taken before each change.
//
// w is the workspace's private context (workspace.ts). Other modules'
// functions are called through it at call time (setTool, goToPage, ensurePagePanel, changed).
export function setupWorkspaceHistory(w: WorkspaceContext): HistoryMembers {
  const { $, app } = w;

  function snapshot(): AppState['history'][number] {
    return structuredClone({ panels: app.project.panels, activePanelId: app.project.activePanelId });
  }

  function pushHistory() {
    const step = app.undoStep;
    // The agent tool under way has its undo point already. A change by the user in between has its own, and
    // after it the tool gets another.
    if (step && app.history.at(-1)?.step === step) {
      app.future = [];
      return;
    }
    app.history.push(step ? { ...snapshot(), step } : snapshot());
    if (app.history.length > 200) app.history.shift();
    app.future = [];
  }

  // The page flip of the latest undo or redo, until it is done (a PDF page may have to be rendered first).
  let flip: object | null = null;

  async function flipTo(target: Panel) {
    const mine = {};
    flip = mine;
    await w.goToPage(target.page, { keepActive: true });
    if (flip !== mine) return; // a later undo flips on
    flip = null;
    // A flip queued before this one, or a click while the page rendered, may have selected another panel.
    if (target.page === w.currentPage() && app.project.panels.includes(target)) app.project.activePanelId = target.id;
    w.changed();
  }

  function restore(snap: AppState['history'][number]) {
    app.drag = null; // a drag's handle refers to the panels being replaced
    app.project.panels = snap.panels;
    app.project.activePanelId = snap.activePanelId;
    // Undoing a change made on another page takes you back to that page.
    const target = app.project.panels.find((p) => p.id === snap.activePanelId);
    if (target && target.tool !== w.tool().kind) {
      w.setTool(target.tool, { quiet: true });
      // setTool selects a panel on the page still shown; keepActive below needs the target.
      app.project.activePanelId = target.id;
    }
    // While an earlier undo's flip is under way, the page shown now is not the one it ends on.
    if (target && (flip || target.page !== w.currentPage())) {
      void flipTo(target);
      return;
    }
    w.ensurePagePanel(w.currentPage());
    w.changed();
  }

  // Move between two history stacks. The saved counterpart keeps the panel of
  // the change being undone/redone as active, so both directions land on the
  // page where the change was made.
  function step(from: AppState['history'], to: AppState['history']) {
    if (!from.length) return;
    const snap = from.pop()!;
    const current = snapshot();
    current.activePanelId = snap.activePanelId;
    to.push(current);
    restore(snap);
  }

  // Opening a file or re-rendering at another resolution starts a new history.
  function clearHistory() {
    app.drag = null;
    app.history = [];
    app.future = [];
  }

  const undo = () => step(app.history, app.future);
  const redo = () => step(app.future, app.history);

  // Apply a mutation with an undo point.
  function commit(fn: (panel: Panel) => unknown) {
    pushHistory();
    fn(w.activePanel());
    w.changed();
  }

  $('btn-undo').addEventListener('click', undo);
  $('btn-redo').addEventListener('click', redo);

  return { pushHistory, clearHistory, undo, redo, commit };
}
