'use client';

import type { ReactNode } from 'react';
import { FaRegLightbulb } from 'react-icons/fa';
import { LuUser } from 'react-icons/lu';
import { TbTrendingUp } from 'react-icons/tb';
import {
  MARKET_DISCOVERY_CATEGORIES,
  MARKET_DISCOVERY_CATEGORY_META,
  type MarketDiscoveryCategory,
} from '@/features/markets/market-discovery';
import { useMarketDiscoveryFlagsQuery } from '@/hooks/queries/useMarketDiscoveryFlagsQuery';
import { useMarketFilterPreferences } from '@/stores/useMarketFilterPreferences';

import { SelectionActions } from './selection-actions';

const CATEGORY_ICONS: Record<MarketDiscoveryCategory, ReactNode> = {
  newOpportunities: <FaRegLightbulb className="h-3.5 w-3.5" />,
  trending: <TbTrendingUp className="h-3.5 w-3.5" />,
  popular: <LuUser className="h-3.5 w-3.5" />,
};

export default function DiscoveryFilter() {
  const { discoveryCategories, toggleDiscoveryCategory, clearDiscoveryCategories, invertDiscoveryCategories } =
    useMarketFilterPreferences();
  const { data, isLoading } = useMarketDiscoveryFlagsQuery({ defer: true });
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 p-2 text-xs text-secondary">
        <p>Show matching markets first. Other markets stay visible.</p>
        <SelectionActions
          title="Discovery"
          active={discoveryCategories.length > 0}
          onInvert={invertDiscoveryCategories}
          onClear={clearDiscoveryCategories}
        />
      </div>
      {MARKET_DISCOVERY_CATEGORIES.map((category) => {
        const selected = discoveryCategories.includes(category);
        return (
          <label
            key={category}
            className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-foreground/[0.06] has-checked:bg-primary/15 has-checked:hover:bg-primary/20 motion-safe:transition-colors motion-safe:duration-100"
          >
            {CATEGORY_ICONS[category]}
            {MARKET_DISCOVERY_CATEGORY_META[category].label}
            <span
              className="ml-auto text-xs text-secondary"
              title="Across all markets"
            >
              {isLoading || !data ? '…' : (data.flags[category]?.length ?? 0)}
            </span>
            <input
              type="checkbox"
              checked={selected}
              onChange={() => toggleDiscoveryCategory(category)}
              className="accent-primary"
            />
          </label>
        );
      })}
    </div>
  );
}
