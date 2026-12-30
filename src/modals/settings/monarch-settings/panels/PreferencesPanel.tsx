'use client';

import { RiSparkling2Fill } from 'react-icons/ri';
import { useAppSettings } from '@/stores/useAppSettings';
import { useBlacklistedAssets } from '@/stores/useBlacklistedAssets';
import { SettingActionItem, SettingToggleItem } from '../SettingItem';
import type { DetailView } from '../constants';

type PreferencesPanelProps = {
  onNavigateToDetail?: (view: Exclude<DetailView, null>) => void;
};

export function PreferencesPanel({ onNavigateToDetail }: PreferencesPanelProps) {
  const { rebalanceDefaultMode, setRebalanceDefaultMode } = useAppSettings();
  const blacklistedAssetCount = useBlacklistedAssets((state) => state.customBlacklistedAssets.length);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 rounded bg-surface p-4">
        <h3 className="text-xs uppercase text-secondary">Rebalance</h3>
        <SettingToggleItem
          title="Default to Smart Rebalance"
          description="When enabled, rebalance opens in smart mode. Turn off to default to manual mode."
          selected={rebalanceDefaultMode === 'smart'}
          onChange={(enabled) => setRebalanceDefaultMode(enabled ? 'smart' : 'manual')}
          ariaLabel="Toggle smart rebalance as default mode"
          thumbIconOn={RiSparkling2Fill}
        />
      </div>

      <div className="flex flex-col gap-4 rounded bg-surface p-4">
        <h3 className="text-xs uppercase text-secondary">Hidden Markets</h3>
        <SettingActionItem
          title="Manage Blacklisted Markets"
          description="Hide specific markets from market lists and choose whether to include them in positions and portfolio totals."
          buttonLabel="Edit"
          onClick={() => onNavigateToDetail?.('blacklisted-markets')}
        />
        <SettingActionItem
          title="Manage Blacklisted Assets"
          description={
            blacklistedAssetCount === 0
              ? 'Hide every market involving a specific loan or collateral asset.'
              : `${blacklistedAssetCount} asset${blacklistedAssetCount === 1 ? '' : 's'} currently hidden from market lists.`
          }
          buttonLabel="Edit"
          onClick={() => onNavigateToDetail?.('blacklisted-assets')}
        />
      </div>
    </div>
  );
}
