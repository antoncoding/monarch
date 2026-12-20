export function MarketQuoteNotice({ retry }: { retry?: () => void }) {
  if (!retry) return null;
  return (
    <p
      role="alert"
      className="text-sm text-amber-600 dark:text-amber-400"
    >
      Rates and liquidity may be out of date.{' '}
      <button
        type="button"
        className="underline"
        onClick={retry}
      >
        Retry
      </button>
    </p>
  );
}
