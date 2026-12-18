export type TimestampedBlock = {
  blockNumber: number;
  timestamp: number;
};

type FindTimestampedBlockOptions = {
  estimatedBlock: number;
  getBlockTimestamp: (blockNumber: number) => Promise<number>;
  latestBlock: number;
  latestTimestamp?: number;
  secondsPerBlockEstimate: number;
  targetTimestamp: number;
  toleranceSeconds?: number;
};

export const BLOCK_TIMESTAMP_TOLERANCE_SECONDS = 60;

const MAX_BRACKET_STEPS = 64;

/**
 * Finds a block at or shortly after a target timestamp. The initial estimate
 * keeps stable-cadence chains cheap; exponential bracketing handles cadence
 * changes before binary search narrows the remaining range.
 */
export async function findTimestampedBlock({
  estimatedBlock,
  getBlockTimestamp,
  latestBlock,
  latestTimestamp,
  secondsPerBlockEstimate,
  targetTimestamp,
  toleranceSeconds = BLOCK_TIMESTAMP_TOLERANCE_SECONDS,
}: FindTimestampedBlockOptions): Promise<TimestampedBlock> {
  const timestampCache = new Map<number, number>();
  if (latestTimestamp !== undefined) {
    timestampCache.set(latestBlock, latestTimestamp);
  }

  const readBlock = async (blockNumber: number): Promise<TimestampedBlock> => {
    const normalizedBlock = Math.max(0, Math.min(latestBlock, Math.floor(blockNumber)));
    const cachedTimestamp = timestampCache.get(normalizedBlock);
    if (cachedTimestamp !== undefined) {
      return { blockNumber: normalizedBlock, timestamp: cachedTimestamp };
    }

    const timestamp = await getBlockTimestamp(normalizedBlock);
    timestampCache.set(normalizedBlock, timestamp);
    return { blockNumber: normalizedBlock, timestamp };
  };

  const isWithinTolerance = (block: TimestampedBlock): boolean =>
    block.timestamp >= targetTimestamp && block.timestamp <= targetTimestamp + toleranceSeconds;

  const latest = await readBlock(latestBlock);
  if (targetTimestamp >= latest.timestamp) {
    return latest;
  }

  let candidate = await readBlock(estimatedBlock);
  if (isWithinTolerance(candidate)) {
    return candidate;
  }

  // The observed cadence between the estimate and head is much closer than
  // a static block time on chains whose cadence has changed.
  const observed = (latest.timestamp - candidate.timestamp) / (latest.blockNumber - candidate.blockNumber);
  const safeSecondsPerBlock = Number.isFinite(observed) && observed > 0 ? observed : Math.max(secondsPerBlockEstimate, Number.EPSILON);
  let step = Math.max(1, Math.ceil(Math.abs(candidate.timestamp - targetTimestamp) / safeSecondsPerBlock));
  let lower: TimestampedBlock | undefined;
  let upper: TimestampedBlock | undefined;

  for (let iteration = 0; iteration < MAX_BRACKET_STEPS; iteration += 1) {
    if (candidate.timestamp < targetTimestamp) {
      lower = candidate;
      const nextBlockNumber = Math.min(latestBlock, candidate.blockNumber + step);
      const next = await readBlock(nextBlockNumber);
      if (isWithinTolerance(next)) return next;
      if (next.timestamp >= targetTimestamp || next.blockNumber === latestBlock) {
        upper = next;
        break;
      }
      candidate = next;
    } else {
      upper = candidate;
      const nextBlockNumber = Math.max(0, candidate.blockNumber - step);
      const next = await readBlock(nextBlockNumber);
      if (isWithinTolerance(next)) return next;
      if (next.timestamp < targetTimestamp || next.blockNumber === 0) {
        lower = next;
        break;
      }
      candidate = next;
    }

    step *= 2;
  }

  if (!lower) {
    lower = await readBlock(0);
  }
  if (!upper) {
    upper = latest;
  }
  if (lower.timestamp >= targetTimestamp) {
    return lower;
  }

  // Cap interpolation attempts so uneven or repeated timestamps still
  // converge by bisection. Aim just inside the accepted time window.
  let interpolations = 0;
  while (upper.blockNumber - lower.blockNumber > 1) {
    const progress =
      interpolations++ < 3 ? (targetTimestamp + toleranceSeconds / 2 - lower.timestamp) / (upper.timestamp - lower.timestamp) : 0.5;
    const midpoint = Math.min(upper.blockNumber - 1, lower.blockNumber + Math.ceil(progress * (upper.blockNumber - lower.blockNumber)));
    const middle = await readBlock(midpoint);
    if (isWithinTolerance(middle)) {
      return middle;
    }
    if (middle.timestamp < targetTimestamp) {
      lower = middle;
    } else {
      upper = middle;
    }
  }

  return upper;
}
