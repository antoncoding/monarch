import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useDataNoticeDismissals } from '@/stores/useDataNoticeDismissals';
import { useMarketPreferences } from '@/stores/useMarketPreferences';

const MIN_AUTO_ROWS = 8;
// A typical detail panel fits in 160px. Keeping eight markets takes priority.
const EXPANDED_ROW_RESERVE = 160;

export function fitMarketRows(availableHeight: number, rowHeight: number, noticeReserve = 0, detailHeight = 0) {
  const height = Math.ceil(rowHeight);
  const capacity = Math.floor((availableHeight - noticeReserve - EXPANDED_ROW_RESERVE) / height);
  const pageSize = Math.max(MIN_AUTO_ROWS, capacity);
  // Only the open panel consumes space. Share the rest between the two margins.
  const inset = Math.max(0, Math.floor((availableHeight - pageSize * height - detailHeight) / 2));
  return { pageSize, inset };
}

export function usePagination() {
  const pageRef = useRef<HTMLDivElement>(null);
  const dismissedNotices = useDataNoticeDismissals((state) => state.dismissedUntilById);
  const { entriesPerPage, autoPageSize, columnVisibility } = useMarketPreferences();
  const [fit, setFit] = useState<{ pageSize: number; inset: number } | null>(null);
  const [firstIndex, setFirstIndex] = useState(0);
  const pageSize = autoPageSize ? (fit?.pageSize ?? MIN_AUTO_ROWS) : entriesPerPage;

  useLayoutEffect(() => {
    const page = pageRef.current;
    if (!page || !autoPageSize) return;

    let noticeSpace = 0;
    const measure = () => {
      const body = page.querySelector<HTMLTableSectionElement>('.market-directory > tbody');
      const row = body?.rows[0];
      if (!body || !row) return;
      const rowHeight = row.getBoundingClientRect().height;
      if (!rowHeight) return;

      // Everything outside tbody is reserved, including the toolbar, scrollbar,
      // pagination and padding. Opening a detail row never changes capacity.
      const pageHeight = page.getBoundingClientRect().height;
      const reserved = pageHeight - body.getBoundingClientRect().height;
      // A failed rate batch can show a notice, which reduces the batch size.
      // Don't grow back while the smaller batch loads and temporarily hides it.
      const noticeHeight = page.querySelector<HTMLElement>('.market-notices')?.offsetHeight ?? 0;
      noticeSpace = Math.max(noticeSpace, noticeHeight);
      const detail = body.querySelector('.collaps-viewer > div');
      const detailHeight = detail?.getBoundingClientRect().height ?? 0;
      const next = fitMarketRows(window.innerHeight - reserved, rowHeight, noticeSpace - noticeHeight, detailHeight);
      const remaining = Math.floor(window.innerHeight - (pageHeight - detailHeight));
      // On short windows let the page scroll instead of squeezing the detail
      // into a tiny scroll area. Short result sets can use all the spare space.
      page.style.setProperty('--market-detail-limit', remaining >= EXPANDED_ROW_RESERVE ? `${remaining}px` : 'none');
      setFit((prev) => (prev?.pageSize === next.pageSize && prev.inset === next.inset ? prev : next));
    };

    // ResizeObserver covers filters, notices and column changes. Coalesce window
    // resizing so a drag does not trigger a rate request for every intermediate page.
    let timer: number | undefined;
    const resize = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = undefined;
        noticeSpace = 0;
        measure();
      }, 150);
    };
    const observer = new ResizeObserver(() => {
      if (timer === undefined) measure();
    });
    observer.observe(page);
    window.addEventListener('resize', resize);
    return () => {
      observer.disconnect();
      page.style.removeProperty('--market-detail-limit');
      window.removeEventListener('resize', resize);
      window.clearTimeout(timer);
    };
  }, [autoPageSize, columnVisibility, dismissedNotices]);

  // Keep the first market of the previous page in view across size changes.
  const currentPage = Math.floor(firstIndex / pageSize) + 1;
  const setCurrentPage = (page: number) => setFirstIndex((page - 1) * pageSize);
  const resetPage = useCallback(() => setFirstIndex(0), []);

  return {
    pageRef,
    inset: autoPageSize ? (fit?.inset ?? 0) : 0,
    pageSize,
    measuring: autoPageSize && !fit,
    currentPage,
    setCurrentPage,
    resetPage,
  };
}
