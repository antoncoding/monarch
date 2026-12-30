import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useDataNoticeDismissals } from '@/stores/useDataNoticeDismissals';
import { useMarketPreferences } from '@/stores/useMarketPreferences';

// A three-line warning, section heading and padding take about 150px.
const EXPANDED_ROW_RESERVE = 160;

export function fitMarketRows(availableHeight: number, rowHeight: number, noticeReserve = 0) {
  const height = Math.ceil(rowHeight);
  const roomForRows = availableHeight - EXPANDED_ROW_RESERVE;
  const pageSize = Math.max(1, Math.floor((roomForRows - noticeReserve) / height));
  return { pageSize, inset: Math.max(0, Math.floor((roomForRows - pageSize * height) / 2)) };
}

export function usePagination() {
  const pageRef = useRef<HTMLDivElement>(null);
  const dismissedNotices = useDataNoticeDismissals((state) => state.dismissedUntilById);
  const { entriesPerPage, autoPageSize, columnVisibility } = useMarketPreferences();
  const [fit, setFit] = useState<{ pageSize: number; inset: number } | null>(null);
  const [firstIndex, setFirstIndex] = useState(0);
  const pageSize = autoPageSize ? (fit?.pageSize ?? 8) : entriesPerPage;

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
      const next = fitMarketRows(window.innerHeight - reserved, rowHeight, noticeSpace - noticeHeight);

      // Let longer details use all spare space, including unused rows on the last page.
      const detailHeight = body.querySelector('.collaps-viewer > div')?.getBoundingClientRect().height ?? 0;
      const remaining = window.innerHeight - next.inset - (pageHeight - detailHeight);
      page.style.setProperty('--market-detail-limit', `${Math.max(80, Math.floor(remaining))}px`);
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
