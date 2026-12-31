'use client';

import { useMemo, useState, useCallback } from 'react';
import { FiPlus } from 'react-icons/fi';
import { Cross2Icon } from '@radix-ui/react-icons';
import { Button } from '@/components/ui/button';
import { MarketIdentity, MarketIdentityMode, MarketIdentityFocus } from '@/features/markets/components/market-identity';
import { useProcessedMarkets } from '@/hooks/useProcessedMarkets';
import { getBlacklistedMarketKeys, useBlacklistedMarkets } from '@/stores/useBlacklistedMarkets';
import { useStyledToast } from '@/hooks/useStyledToast';
import { blacklistedMarkets as defaultMarketIds, hasBlacklistedMarketAsset } from '@/utils/markets';
import type { Market } from '@/utils/types';
import { SettingToggleItem } from '../SettingItem';

const ITEMS_PER_PAGE = 20;

export function BlacklistedMarketsDetail() {
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const { rawMarketsUnfiltered, loading, isLoadingMore } = useProcessedMarkets();
  const {
    customBlacklistedMarkets,
    showBlacklistedPositions,
    setShowBlacklistedPositions,
    addBlacklistedMarket,
    removeBlacklistedMarket,
    isDefaultBlacklisted,
  } = useBlacklistedMarkets();
  const { success: toastSuccess } = useStyledToast();
  const personalMarketKeys = useMemo(() => getBlacklistedMarketKeys(customBlacklistedMarkets, false), [customBlacklistedMarkets]);

  const handleSearchChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchQuery(e.target.value);
    setCurrentPage(1);
  }, []);

  const { blacklistedMarkets, availableMarkets, missingDefaultIds } = useMemo(() => {
    const blacklisted: Market[] = [];
    const available: Market[] = [];
    // The token guard can exclude a market before its metadata reaches Settings.
    const missing = new Set(defaultMarketIds);

    rawMarketsUnfiltered.forEach((market) => {
      const isPersonal = personalMarketKeys.has(market.uniqueKey.toLowerCase());
      if (isPersonal || isDefaultBlacklisted(market.uniqueKey) || hasBlacklistedMarketAsset(market)) {
        blacklisted.push(market);
        missing.delete(market.uniqueKey.toLowerCase());
      }
      if (!isPersonal) {
        available.push(market);
      }
    });

    return {
      missingDefaultIds: loading || isLoadingMore ? [] : [...missing],
      blacklistedMarkets: blacklisted.sort((a, b) => (a.loanAsset?.symbol ?? '').localeCompare(b.loanAsset?.symbol ?? '')),
      availableMarkets: available.sort((a, b) => (a.loanAsset?.symbol ?? '').localeCompare(b.loanAsset?.symbol ?? '')),
    };
  }, [rawMarketsUnfiltered, personalMarketKeys, isDefaultBlacklisted, loading, isLoadingMore]);

  const blacklistCount = blacklistedMarkets.length + missingDefaultIds.length;

  const filteredAvailableMarkets = useMemo(() => {
    const query = searchQuery.trim();

    if (query.length < 2) return [];

    const lowerQuery = query.toLowerCase();
    return availableMarkets.filter((market) => {
      return (
        market.loanAsset?.symbol.toLowerCase().includes(lowerQuery) ||
        market.collateralAsset?.symbol.toLowerCase().includes(lowerQuery) ||
        market.uniqueKey.toLowerCase().includes(lowerQuery)
      );
    });
  }, [availableMarkets, searchQuery]);

  const totalPages = Math.ceil(filteredAvailableMarkets.length / ITEMS_PER_PAGE);
  const paginatedMarkets = useMemo(() => {
    const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
    const endIndex = startIndex + ITEMS_PER_PAGE;
    return filteredAvailableMarkets.slice(startIndex, endIndex);
  }, [filteredAvailableMarkets, currentPage]);

  const trimmedQuery = searchQuery.trim();
  const searchPlaceholder =
    trimmedQuery.length === 0
      ? 'Start typing to search for markets to blacklist.'
      : trimmedQuery.length < 2
        ? 'Type at least 2 characters to search.'
        : filteredAvailableMarkets.length === 0
          ? `No markets found matching "${searchQuery}".`
          : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 rounded bg-surface p-4">
        <h3 className="text-xs uppercase text-secondary">Position Visibility</h3>
        <SettingToggleItem
          title="Show Blacklisted Positions"
          description="Include blacklisted markets in positions, deposits, debt, average APR/APY and reports for all accounts in this browser."
          selected={showBlacklistedPositions}
          onChange={setShowBlacklistedPositions}
          ariaLabel="Toggle blacklisted positions visibility"
        />
      </div>

      {/* Blacklisted Markets Section */}
      {blacklistCount > 0 && (
        <div className="flex flex-col gap-4 rounded bg-surface p-4">
          <h3 className="text-xs uppercase text-secondary">Blacklisted ({blacklistCount})</h3>
          <div className="flex flex-col gap-1.5">
            {blacklistedMarkets.map((market) => {
              const isDefault = isDefaultBlacklisted(market.uniqueKey) || hasBlacklistedMarketAsset(market);

              return (
                <div
                  key={market.uniqueKey}
                  className="flex items-center justify-between gap-4 rounded bg-surface-soft p-2 transition-colors hover:bg-surface-dark"
                >
                  <div className="flex flex-grow items-center gap-3 min-w-0">
                    <MarketIdentity
                      market={market}
                      chainId={market.morphoBlue.chain.id}
                      mode={MarketIdentityMode.Focused}
                      focus={MarketIdentityFocus.Loan}
                      showLltv
                      showId
                      showOracle={false}
                      iconSize={18}
                    />
                    {isDefault && (
                      <span className="rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] text-red-700 dark:text-red-400">Default</span>
                    )}
                  </div>
                  {personalMarketKeys.has(market.uniqueKey.toLowerCase()) && (
                    <Button
                      size="xs"
                      variant="default"
                      aria-label="Remove from personal blacklist"
                      onClick={() => {
                        removeBlacklistedMarket(market.uniqueKey);
                        toastSuccess('Market removed from your blacklist');
                      }}
                      className="shrink-0"
                    >
                      <Cross2Icon className="h-3 w-3" />
                    </Button>
                  )}
                </div>
              );
            })}
            {missingDefaultIds.map((id) => (
              <div
                key={id}
                className="flex items-center gap-3 rounded bg-surface-soft p-2 text-xs text-secondary"
              >
                <span
                  className="min-w-0 truncate font-monospace"
                  title={id}
                >
                  {id}
                </span>
                <span className="shrink-0">Default · Details unavailable</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Available Markets Section */}
      <div className="flex flex-col gap-4 rounded bg-surface p-4">
        <h3 className="text-xs uppercase text-secondary">Add to Blacklist</h3>
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <input
              type="text"
              placeholder="Search to add markets (min 2 characters)..."
              value={searchQuery}
              onChange={handleSearchChange}
              className="bg-hovered h-9 w-full rounded p-2 font-zen text-xs focus-visible:inset-shadow-field-focus outline-hidden"
            />
          </div>
          {filteredAvailableMarkets.length > 0 && (
            <span className="text-[11px] text-secondary">
              {filteredAvailableMarkets.length} result{filteredAvailableMarkets.length === 1 ? '' : 's'}
            </span>
          )}
        </div>

        {/* Available Markets List */}
        <div className="flex flex-col gap-1.5">
          {searchPlaceholder ? (
            <div className="py-6 text-center text-xs text-secondary">{searchPlaceholder}</div>
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                {paginatedMarkets.map((market) => {
                  return (
                    <div
                      key={market.uniqueKey}
                      className="flex items-center justify-between gap-4 rounded bg-surface-soft p-2.5 transition-colors hover:bg-surface-dark"
                    >
                      <div className="flex flex-grow items-center gap-3 min-w-0">
                        <MarketIdentity
                          market={market}
                          chainId={market.morphoBlue.chain.id}
                          mode={MarketIdentityMode.Focused}
                          focus={MarketIdentityFocus.Loan}
                          showLltv
                          showId
                          showOracle={false}
                          iconSize={18}
                        />
                      </div>
                      <Button
                        size="xs"
                        variant="default"
                        aria-label="Add to personal blacklist"
                        onClick={() => {
                          const success = addBlacklistedMarket(market.uniqueKey, market.morphoBlue.chain.id);
                          if (success) {
                            toastSuccess('Market blacklisted', 'Market added to blacklist');
                          }
                        }}
                        className="shrink-0"
                      >
                        <FiPlus className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  );
                })}
              </div>

              {/* Pagination Controls */}
              {totalPages > 1 && (
                <div className="mt-3 flex items-center justify-center gap-2">
                  <Button
                    size="sm"
                    variant="default"
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                  >
                    Previous
                  </Button>
                  <span className="text-[11px] text-secondary">
                    Page {currentPage} of {totalPages}
                  </span>
                  <Button
                    size="sm"
                    variant="default"
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    disabled={currentPage === totalPages}
                  >
                    Next
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
