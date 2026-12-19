import { useMarketPageRefresh } from './useMarketPageRefresh';
import { useQuery } from '@tanstack/react-query';
import { useDeferredQueryEnable } from '@/hooks/useDeferredQueryEnable';
import { expandMultiLendBorrowCampaign, fetchActiveCampaigns, simplifyMerklCampaign } from '@/utils/merklApi';
import type { MarketRewardType, SimplifiedCampaign } from '@/utils/merklTypes';

const CAMPAIGN_TYPES_TO_FETCH: MarketRewardType[] = ['MORPHOSUPPLY', 'MORPHOBORROW', 'MORPHOSUPPLY_SINGLETOKEN', 'MULTILENDBORROW'];

const toSimplifiedCampaigns = (type: MarketRewardType, campaigns: Awaited<ReturnType<typeof fetchActiveCampaigns>>): SimplifiedCampaign[] =>
  campaigns.flatMap((campaign) => {
    const typedCampaign = {
      ...campaign,
      type,
    };

    if (type === 'MULTILENDBORROW') {
      return expandMultiLendBorrowCampaign(typedCampaign);
    }

    const simplified = simplifyMerklCampaign(typedCampaign);
    return simplified ? [simplified] : [];
  });

type CampaignSnapshot = { campaigns: SimplifiedCampaign[]; incomplete: boolean };

export const useMerklCampaignsQuery = (autoFetch = true) => {
  const enabled = useDeferredQueryEnable(autoFetch, true, 2000);
  const query = useQuery({
    queryKey: ['merkl-campaigns'],
    queryFn: async ({ signal, client, queryKey }): Promise<CampaignSnapshot> => {
      const settledResults = await Promise.allSettled(CAMPAIGN_TYPES_TO_FETCH.map((type) => fetchActiveCampaigns({ type }, signal)));

      signal.throwIfAborted();
      const previous = client.getQueryData<CampaignSnapshot>(queryKey);
      const now = Math.floor(Date.now() / 1000);
      const campaigns = settledResults.flatMap((result, index) => {
        const type = CAMPAIGN_TYPES_TO_FETCH[index];
        if (result.status === 'fulfilled') return toSimplifiedCampaigns(type, result.value);
        console.warn(`Failed to fetch ${type} campaigns:`, result.reason);
        return previous?.campaigns.filter((campaign) => campaign.type === type && campaign.endTimestamp > now) ?? [];
      });
      return { campaigns, incomplete: settledResults.some((result) => result.status === 'rejected') };
    },
    staleTime: 5 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    refetchOnWindowFocus: true,
    ...useMarketPageRefresh(),
    enabled,
  });

  return {
    campaigns: query.data?.campaigns ?? [],
    loading: !enabled || query.isLoading,
    error: query.error?.message ?? (query.data?.incomplete ? 'Some reward campaigns are unavailable.' : null),
    refetch: query.refetch,
  };
};

export type MerklCampaignsQueryReturn = {
  campaigns: SimplifiedCampaign[];
  loading: boolean;
  error: string | null;
  refetch: () => void;
};
