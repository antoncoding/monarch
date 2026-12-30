import { useMemo } from 'react';
import { useAllMorphoVaultsQuery } from '@/hooks/queries/useAllMorphoVaultsQuery';
import { useCuratorsQuery, useListedVaultsV2Query } from '@/hooks/queries/useMorphoVaultV2MetadataQuery';
import { useMarketV2SupplyingVaultsQuery } from '@/hooks/queries/useMarketV2SupplyingVaultsQuery';
import { buildListedVaultMap, getTrustedVaultsForMarket } from '@/utils/vaults';
import type { Market } from '@/utils/types';

export function useTrustedVaultMetadata(markets: Market[], enabled: boolean) {
  const v1 = useAllMorphoVaultsQuery({ enabled, followListings: enabled });
  const v2 = useListedVaultsV2Query(enabled);
  const { data: curators } = useCuratorsQuery(enabled);
  const listed = useMemo(() => buildListedVaultMap(v1.data ?? [], v2.data ?? [], curators), [v1.data, v2.data, curators]);
  const { relations, byChain } = useMarketV2SupplyingVaultsQuery(markets, listed, enabled);

  function forMarket(market: Market) {
    const positions = byChain.get(market.morphoBlue.chain.id);
    return {
      vaults: getTrustedVaultsForMarket(market, listed, positions?.data),
      loading: v1.isLoading || v2.isLoading || relations.isLoading || positions?.isLoading,
      incomplete: v1.incomplete || v1.isError || v2.isError || relations.isError || positions?.isError,
    };
  }

  function refresh() {
    if (!enabled) return;
    const join = { cancelRefetch: false };
    void v1.refetch(join);
    void v2.refetch(join);
    void relations.refetch(join);
    for (const query of byChain.values()) void query.refetch(join);
  }

  return { forMarket, refresh };
}
