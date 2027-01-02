'use client';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import Header from '@/components/layout/header/Header';
import { marketSelection } from '@/features/markets/market-filter-selection';
import { parseMarketFilterUrlState } from '@/features/markets/market-filter-url-state';
import { useFilteredMarkets } from '@/hooks/useFilteredMarkets';
import { useTokensQuery } from '@/hooks/queries/useTokensQuery';
import { useMarketFilterPreferences } from '@/stores/useMarketFilterPreferences';
import { useMarketsFilters } from '@/stores/useMarketsFilters';
import { usePagination } from '@/hooks/usePagination';
import { useStyledToast } from '@/hooks/useStyledToast';
import { useMarketPreferences } from '@/stores/useMarketPreferences';

import { CompactFilterBar } from './components/filters/compact-filter-bar';
import { MarketFilterDependencyBanner } from './components/filter-dependency-banner';
import MarketsTable from './components/table/markets-table';

export default function Markets() {
  const toast = useStyledToast();
  const appliedUrlSignatureRef = useRef<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [currentSearchParams, setCurrentSearchParams] = useState('');
  const { tableViewMode, includeUnknownTokens, showKnownTroubledMarkets, autoPageSize } = useMarketPreferences();
  const { pageRef, currentPage: requestedPage, pageSize, measuring, setCurrentPage, resetPage } = usePagination();

  // Keep counts live, but wait for the final visible rows before requesting rates and Trusted By.
  const deferPageReads = measuring || filtersOpen;

  // Keep the markets pipeline owned by the page. The table receives data as
  // props so it cannot accidentally duplicate fetch/filter/rate-enrichment work.
  const {
    markets,
    currentPage,
    rawMarkets,
    assetCandidates,
    marketDataNotices,
    rateEnrichmentPendingChainIds,
    rateEnrichmentLoading,
    loading,
    refreshState,
    marketUpdate,
    refetch,
  } = useFilteredMarkets({ currentPage: requestedPage, pageSize, deferPageReads });

  const filters = useMarketsFilters();
  const persistedFilters = useMarketFilterPreferences();
  const urlFilterState = useMemo(() => parseMarketFilterUrlState(new URLSearchParams(currentSearchParams)), [currentSearchParams]);

  const [isMobile, setIsMobile] = useState(false);

  // Store hooks
  const { allTokens } = useTokensQuery();

  useLayoutEffect(() => {
    setCurrentSearchParams(window.location.search.startsWith('?') ? window.location.search.slice(1) : window.location.search);
  }, []);

  // Force compact mode on mobile
  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 768); // md breakpoint
    };

    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Effective table view mode - always compact on mobile
  const effectiveTableViewMode = isMobile ? 'compact' : tableViewMode;
  const isLoadingTableState = loading;
  const isTableFallbackState = !rawMarkets || markets.length === 0;
  const shouldUseFullWidthTableLayout = isLoadingTableState || isTableFallbackState || effectiveTableViewMode === 'compact';

  useLayoutEffect(() => {
    if (!urlFilterState.signature) {
      appliedUrlSignatureRef.current = null;
      return;
    }

    if (appliedUrlSignatureRef.current === urlFilterState.signature) {
      return;
    }

    if (urlFilterState.selectedNetwork !== undefined) {
      persistedFilters.setSelectedNetworks(
        marketSelection(urlFilterState.selectedNetwork === null ? [] : [urlFilterState.selectedNetwork]),
      );
    }

    appliedUrlSignatureRef.current = urlFilterState.signature;
  }, [persistedFilters, urlFilterState.selectedNetwork, urlFilterState.signature]);

  // Reset page when filters change
  useEffect(() => {
    resetPage();
  }, [
    persistedFilters.selectedNetworks,
    persistedFilters.selectedCollaterals,
    persistedFilters.selectedLoanAssets,
    persistedFilters.discoveryCategories,
    filters.selectedOracles,
    filters.searchQuery,
    filters.trendingMode,
    filters.customTagMode,
    filters.starredOnly,
    showKnownTroubledMarkets,
    resetPage,
  ]);

  // Add keyboard shortcut for search
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest('input, textarea, [contenteditable=true], [role=dialog]')) return;
      if (
        ((event.ctrlKey || event.metaKey) && event.key === 'f') ||
        (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey)
      ) {
        event.preventDefault();
        const searchInput = document.getElementById('market-search-input');
        if (searchInput) {
          searchInput.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const handleRefresh = useCallback(async () => {
    const { listUpdated, incomplete } = await refetch();
    if (!listUpdated) {
      toast.error('Could not refresh the market list');
    } else if (incomplete.length) {
      toast.info('Market list refreshed', `Could not refresh ${incomplete.join(', ')}.`);
    } else {
      toast.success('Market list refreshed');
    }
  }, [refetch, toast]);

  return (
    <div
      ref={pageRef}
      className="markets-page flex flex-col"
      data-auto-rows={autoPageSize}
    >
      <Header />
      <div className="container py-6">
        <CompactFilterBar
          open={filtersOpen}
          onOpenChange={setFiltersOpen}
          assetCandidates={assetCandidates}
          resultCount={markets.length}
          tokens={allTokens}
          includeUnknown={includeUnknownTokens}
          loading={loading}
        />
        <div className="market-notices flow-root">
          <MarketFilterDependencyBanner notices={marketDataNotices} />
        </div>
      </div>

      {/* Table Section - force full width while loading, preserve expanded/compact behavior after load */}
      <div className={shouldUseFullWidthTableLayout ? '@container container' : '@container'}>
        <div className={shouldUseFullWidthTableLayout ? 'w-full' : 'flex justify-center'}>
          <MarketsTable
            currentPage={currentPage}
            entriesPerPage={pageSize}
            deferPageReads={deferPageReads}
            setCurrentPage={setCurrentPage}
            markets={markets}
            rawMarkets={rawMarkets}
            loading={loading}
            refreshState={refreshState}
            marketUpdate={marketUpdate}
            rateEnrichmentPendingChainIds={rateEnrichmentPendingChainIds}
            rateEnrichmentLoading={rateEnrichmentLoading}
            className={shouldUseFullWidthTableLayout ? 'w-full' : 'w-fit max-w-full'}
            tableClassName={shouldUseFullWidthTableLayout ? 'w-full min-w-full' : 'w-fit'}
            onRefresh={handleRefresh}
            isMobile={isMobile}
          />
        </div>
      </div>
    </div>
  );
}
