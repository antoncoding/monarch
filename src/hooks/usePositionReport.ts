import { getGroupReportingDecimals, getPositionLoanDecimals, scaleReportingAmount } from '@/utils/markets';
import type { Address } from 'viem';
import { calculateEarningsFromSnapshot, type EarningsCalculation, filterTransactionsInPeriod } from '@/utils/interest';
import type { SupportedNetworks } from '@/utils/networks';
import { supportsHistoricalStateRead } from '@/utils/networks';
import { fetchPositionsSnapshots } from '@/utils/positions';
import { getClient } from '@/utils/rpc';
import { findBlockAtTimestamp } from '@/utils/blockEstimation';
import type { Market, MarketPosition, UserTransaction } from '@/utils/types';
import { useCustomRpc } from '@/stores/useCustomRpc';
import { fetchAllUserTransactions } from './queries/fetchUserTransactions';

export type PositionReport = {
  market: Market;
  interestEarned: bigint;
  totalDeposits: bigint;
  totalWithdraws: bigint;
  startBalance: bigint;
  endBalance: bigint;
  avgCapital: bigint;
  apy: number;
  effectiveTime: number;
  transactions: UserTransaction[];
};

export type ReportSummary = {
  reportingDecimals: number;
  totalInterestEarned: bigint;
  totalDeposits: bigint;
  totalWithdraws: bigint;
  period: number;
  marketReports: PositionReport[];
  groupedEarnings: EarningsCalculation;
  startBlock: number;
  endBlock: number;
  startTimestamp: number;
  endTimestamp: number;
};

export const usePositionReport = (
  positions: MarketPosition[],
  account: Address,
  selectedAsset: { address: string; chainId: number } | null,
  startDate?: Date,
  _endDate?: Date,
) => {
  const { customRpcUrls } = useCustomRpc();

  const generateReport = async (): Promise<ReportSummary | null> => {
    let endDate = _endDate;

    if (!startDate || !endDate || !selectedAsset) return null;
    if (!supportsHistoricalStateRead(selectedAsset.chainId)) return null;

    if (endDate.getTime() > Date.now()) {
      console.log('setting end date to now');
      endDate = new Date();
    }

    // Get current block number for client-side estimation
    const client = getClient(selectedAsset.chainId as SupportedNetworks, customRpcUrls[selectedAsset.chainId as SupportedNetworks]);
    const currentBlock = Number(await client.getBlockNumber());
    const currentBlockData = await client.getBlock({ blockNumber: BigInt(currentBlock) });
    const currentTimestamp = Number(currentBlockData.timestamp);

    const targetStartTimestamp = Math.floor(startDate.getTime() / 1000);
    const targetEndTimestamp = Math.floor(endDate.getTime() / 1000);
    const [startBlock, endBlock] = await Promise.all([
      findBlockAtTimestamp(client, selectedAsset.chainId, targetStartTimestamp, currentBlock, currentTimestamp),
      findBlockAtTimestamp(client, selectedAsset.chainId, targetEndTimestamp, currentBlock, currentTimestamp),
    ]);

    const actualStartTimestamp = startBlock.timestamp;
    const actualEndTimestamp = endBlock.timestamp;
    const period = actualEndTimestamp - actualStartTimestamp;

    // Positions include exited markets. Scope the history at the indexer to
    // the exact markets in the report, including the chain for shared IDs.
    const candidates = positions.filter(
      ({ market }) =>
        market.morphoBlue.chain.id === selectedAsset.chainId &&
        market.loanAsset.address.toLowerCase() === selectedAsset.address.toLowerCase(),
    );
    if (!candidates.length) return null;
    const { items: allTransactions, error } = await fetchAllUserTransactions(
      {
        userAddress: [account],
        timestampGte: actualStartTimestamp,
        timestampLte: actualEndTimestamp,
        marketUniqueKeys: candidates.map(({ market }) => market.uniqueKey.toLowerCase()),
      },
      [selectedAsset.chainId],
    );
    if (error) throw new Error(error);
    const discoveredMarketIds = [...new Set(allTransactions.flatMap((tx) => tx.data?.market?.uniqueKey?.toLowerCase() ?? []))];
    const relevantPositions = candidates.filter((position) => discoveredMarketIds.includes(position.market.uniqueKey.toLowerCase()));

    // Fetch start and end snapshots in parallel (batched per block number)
    const [startSnapshots, endSnapshots] = await Promise.all([
      fetchPositionsSnapshots(discoveredMarketIds, account, selectedAsset.chainId, startBlock.blockNumber, client),
      fetchPositionsSnapshots(discoveredMarketIds, account, selectedAsset.chainId, endBlock.blockNumber, client),
    ]);

    // Process positions with their snapshots
    const marketReports = relevantPositions
      .map((position) => {
        const marketKey = position.market.uniqueKey.toLowerCase();
        const startSnapshot = startSnapshots.get(marketKey);
        const endSnapshot = endSnapshots.get(marketKey);

        if (!startSnapshot || !endSnapshot) {
          return null;
        }

        const marketTransactions = filterTransactionsInPeriod(
          allTransactions.filter((tx) => tx.data?.market?.uniqueKey?.toLowerCase() === marketKey),
          actualStartTimestamp,
          actualEndTimestamp,
        );

        const earnings = calculateEarningsFromSnapshot(
          BigInt(endSnapshot.supplyAssets),
          BigInt(startSnapshot.supplyAssets),
          marketTransactions,
          actualStartTimestamp,
          actualEndTimestamp,
        );

        return {
          market: position.market,
          interestEarned: earnings.earned,
          totalDeposits: earnings.totalDeposits,
          totalWithdraws: earnings.totalWithdraws,
          apy: earnings.apy,
          avgCapital: earnings.avgCapital,
          effectiveTime: earnings.effectiveTime,
          startBalance: BigInt(startSnapshot.supplyAssets),
          endBalance: BigInt(endSnapshot.supplyAssets),
          transactions: marketTransactions,
        };
      })
      .filter((report): report is PositionReport => report !== null);

    const reportingDecimals = getGroupReportingDecimals({ markets: relevantPositions });
    let startBalance = 0n;
    let endBalance = 0n;
    const transactions: UserTransaction[] = [];
    for (const report of marketReports) {
      const decimals = getPositionLoanDecimals(report.market);
      const normalize = (amount: bigint) => scaleReportingAmount(amount, decimals, reportingDecimals);
      startBalance += normalize(report.startBalance);
      endBalance += normalize(report.endBalance);
      for (const tx of report.transactions) {
        transactions.push({ ...tx, data: { ...tx.data, assets: normalize(BigInt(tx.data.assets)).toString() } });
      }
    }

    const groupedEarnings = calculateEarningsFromSnapshot(endBalance, startBalance, transactions, actualStartTimestamp, actualEndTimestamp);

    return {
      reportingDecimals,
      totalInterestEarned: groupedEarnings.earned,
      totalDeposits: groupedEarnings.totalDeposits,
      totalWithdraws: groupedEarnings.totalWithdraws,
      period,
      marketReports,
      groupedEarnings,
      startBlock: startBlock.blockNumber,
      endBlock: endBlock.blockNumber,
      startTimestamp: actualStartTimestamp,
      endTimestamp: actualEndTimestamp,
    };
  };

  return { generateReport };
};
