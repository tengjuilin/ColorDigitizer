// Which rendered pages stay in memory (pure). A page takes 8 bytes per pixel (its canvas and its pixels): about 34 MB
// for a letter page at 3×, up to 128 MB at the canvas limit, so a long PDF cannot keep every page looked at.

/** Pages kept because they were shown last, so that flipping back and forth does not render them again. */
export const RECENT_PAGES = 3;

/**
 * The pages to drop. `shown` lists the pages in memory, the one shown last at the end; pages in `inUse` always stay
 * (their panels' results are read from the pixels, also while another page is shown).
 */
export function pagesToDrop(shown: Iterable<number>, inUse: ReadonlySet<number>, keep = RECENT_PAGES): number[] {
  const pages = [...shown];
  return pages.slice(0, Math.max(0, pages.length - keep)).filter((n) => !inUse.has(n));
}
