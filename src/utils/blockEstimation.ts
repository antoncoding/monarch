import type { PublicClient } from 'viem';
import { BLOCK_TIMESTAMP_TOLERANCE_SECONDS, findTimestampedBlock } from './block-timestamp-search';
import { SupportedNetworks, getBlocktime } from './networks';

// First Base mainnet block on the 200 ms schedule, 2026-11-05 18:00:01 UTC.
// https://basescan.org/block/53556127
const BASE_DENIM = { blockNumber: 53_556_127, timestamp: 1_793_901_601, previousBlockTime: 2 };

export type BlockWithTimestamp = {
  blockNumber: number;
  timestamp: number; // actual block timestamp in seconds
  targetTimestamp: number; // original target timestamp used for estimation
};

/**
 * Estimates the block number at a given timestamp using average block times.
 * This provides a quick approximation that's then refined by fetching the actual block timestamp.
 *
 * @param chainId - The chain ID to estimate for
 * @param targetTimestamp - The Unix timestamp (in seconds) to estimate the block for
 * @param currentBlock - The current block number on the chain
 * @param currentTimestamp - The current Unix timestamp (in seconds), defaults to now
 * @returns The estimated block number at the target timestamp
 *
 * @example
 * // Estimate block number 24 hours ago
 * const oneDayAgo = Math.floor(Date.now() / 1000) - 86400;
 * const estimatedBlock = estimateBlockAtTimestamp(
 *   SupportedNetworks.Mainnet,
 *   oneDayAgo,
 *   19000000
 * );
 * // Returns approximately 19000000 - 7200 (24h / 12s per block)
 */
export const estimateBlockAtTimestamp = (
  chainId: SupportedNetworks,
  targetTimestamp: number,
  currentBlock: number,
  currentTimestamp: number = Math.floor(Date.now() / 1000),
): number => {
  const blockTime = getBlocktime(chainId);
  if (chainId === SupportedNetworks.Base) {
    // Anchor each historical sample at Denim so neither cadence nor local
    // clock drift shifts the other side of the upgrade. Keep the actual tip.
    if (targetTimestamp >= currentTimestamp) return currentBlock;
    const offset = targetTimestamp - BASE_DENIM.timestamp;
    const secondsPerBlock = offset < 0 ? BASE_DENIM.previousBlockTime : blockTime;
    const block = BASE_DENIM.blockNumber + Math.ceil(offset / secondsPerBlock);
    return Math.max(0, Math.min(currentBlock, block));
  }

  const timeDiff = currentTimestamp - targetTimestamp;
  const blockDiff = Math.floor(timeDiff / blockTime);

  // Ensure we don't return negative block numbers
  return Math.max(0, currentBlock - blockDiff);
};

export async function findBlockAtTimestamp(
  client: PublicClient,
  chainId: SupportedNetworks,
  targetTimestamp: number,
  currentBlock: number,
  currentTimestamp?: number,
  toleranceSeconds = BLOCK_TIMESTAMP_TOLERANCE_SECONDS,
): Promise<BlockWithTimestamp> {
  const estimatedBlock = estimateBlockAtTimestamp(chainId, targetTimestamp, currentBlock, currentTimestamp);
  const block = await findTimestampedBlock({
    estimatedBlock,
    getBlockTimestamp: async (blockNumber) => {
      const result = await client.getBlock({ blockNumber: BigInt(blockNumber) });
      return Number(result.timestamp);
    },
    latestBlock: currentBlock,
    latestTimestamp: currentTimestamp,
    secondsPerBlockEstimate: getBlocktime(chainId),
    targetTimestamp,
    toleranceSeconds,
  });

  return {
    ...block,
    targetTimestamp,
  };
}

/**
 * Fetches real block timestamps for multiple estimated blocks in parallel.
 * Uses batched RPC calls for efficiency.
 *
 * @param client - The viem PublicClient
 * @param chainId - The chain ID
 * @param targetTimestamps - Array of target timestamps to find blocks for
 * @param currentBlock - Current block number
 * @param currentTimestamp - Current timestamp in seconds
 * @returns Array of BlockWithTimestamp containing real block timestamps
 */
export async function fetchBlocksWithTimestamps(
  client: PublicClient,
  chainId: SupportedNetworks,
  targetTimestamps: number[],
  currentBlock: number,
  currentTimestamp: number,
): Promise<BlockWithTimestamp[]> {
  // First, estimate all block numbers
  const estimatedBlocks = targetTimestamps.map((ts) => estimateBlockAtTimestamp(chainId, ts, currentBlock, currentTimestamp));

  // Fetch all block timestamps in parallel
  const blockPromises = estimatedBlocks.map(async (blockNum, index) => {
    try {
      const block = await client.getBlock({ blockNumber: BigInt(blockNum) });
      return {
        blockNumber: blockNum,
        timestamp: Number(block.timestamp),
        targetTimestamp: targetTimestamps[index],
      };
    } catch {
      // If block fetch fails (shouldn't happen for valid blocks), use estimated timestamp
      return {
        blockNumber: blockNum,
        timestamp: targetTimestamps[index],
        targetTimestamp: targetTimestamps[index],
      };
    }
  });

  return Promise.all(blockPromises);
}
