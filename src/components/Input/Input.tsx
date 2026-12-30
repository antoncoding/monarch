import { useCallback, useState, useEffect, useRef } from 'react';

import { formatUnits, parseUnits } from 'viem';
import { hasExcessFractionDigits, isValidDecimalInput, sanitizeDecimalInput, toParseableDecimalInput } from '@/utils/decimal-input';

type InputProps = {
  decimals: number;
  setValue: (value: bigint) => void;
  max?: bigint;
  setError?: ((error: string | null) => void) | React.Dispatch<React.SetStateAction<string | null>>;
  exceedMaxErrMessage?: string;
  allowExceedMax?: boolean; // set false to block setValue when the input exceeds max
  onMaxClick?: () => void;
  value?: bigint;
  error?: string | null; // optional error message to render below the input
  endAdornment?: React.ReactNode;
  inputClassName?: string;
  /** The surrounding amount card provides the horizontal padding and background. */
  embedded?: boolean;
  ariaLabel?: string;
  debounceSetValueMs?: number;
  onEmpty?: () => void;
};

const formatInputAmount = (value: bigint, decimals: number): string => {
  const formatted = formatUnits(value, decimals);
  if (!formatted.includes('.')) return formatted;
  const trimmed = formatted.replace(/\.?0+$/, '');
  return trimmed.length > 0 ? trimmed : '0';
};

export default function Input({
  decimals,
  max,
  setValue,
  setError,
  exceedMaxErrMessage,
  allowExceedMax = true,
  onMaxClick,
  value,
  error,
  endAdornment,
  inputClassName,
  embedded = false,
  ariaLabel,
  debounceSetValueMs = 0,
  onEmpty,
}: InputProps): JSX.Element {
  // State for the input text
  const [inputAmount, setInputAmount] = useState<string>(value ? formatInputAmount(value, decimals) : '0');
  const [isFocused, setIsFocused] = useState(false);
  const setValueDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSetValueRef = useRef<bigint | null>(null);
  const setValueRef = useRef(setValue);

  const clearSetValueDebounce = useCallback(() => {
    if (setValueDebounceTimerRef.current == null) return;
    clearTimeout(setValueDebounceTimerRef.current);
    setValueDebounceTimerRef.current = null;
  }, []);

  const flushPendingSetValue = useCallback(() => {
    clearSetValueDebounce();
    const pendingValue = pendingSetValueRef.current;
    if (pendingValue == null) return;
    pendingSetValueRef.current = null;
    setValueRef.current(pendingValue);
  }, [clearSetValueDebounce]);

  const scheduleSetValue = useCallback(
    (nextValue: bigint) => {
      pendingSetValueRef.current = nextValue;
      clearSetValueDebounce();

      if (debounceSetValueMs <= 0) {
        flushPendingSetValue();
        return;
      }

      setValueDebounceTimerRef.current = setTimeout(() => {
        flushPendingSetValue();
      }, debounceSetValueMs);
    },
    [clearSetValueDebounce, debounceSetValueMs, flushPendingSetValue],
  );

  // Update input text when value prop changes
  useEffect(() => {
    if (isFocused) return;
    if (value !== undefined) {
      setInputAmount(formatInputAmount(value, decimals));
    }
  }, [value, decimals, isFocused]);

  useEffect(() => {
    setValueRef.current = setValue;
  }, [setValue]);

  useEffect(
    () => () => {
      clearSetValueDebounce();
    },
    [clearSetValueDebounce],
  );

  const onInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      // update the shown input text regardless
      const normalizedInput = sanitizeDecimalInput(e.target.value);
      if (!isValidDecimalInput(normalizedInput)) {
        return;
      }
      if (hasExcessFractionDigits(normalizedInput, decimals)) {
        return;
      }
      setInputAmount(normalizedInput);

      const parseableInput = toParseableDecimalInput(normalizedInput);
      if (!parseableInput) {
        if (onEmpty) {
          clearSetValueDebounce();
          pendingSetValueRef.current = null;
          onEmpty();
        } else {
          scheduleSetValue(BigInt(0));
        }
        if (setError) setError(null);
        return;
      }

      try {
        const inputBigInt = parseUnits(parseableInput, decimals);

        if (max !== undefined && inputBigInt > max) {
          if (setError) setError(exceedMaxErrMessage ?? 'Input exceeds max');
          if (allowExceedMax) {
            scheduleSetValue(inputBigInt);
          }
          return;
        }

        scheduleSetValue(inputBigInt);
        if (setError) setError(null);
      } catch {
        if (setError) setError('Invalid input');
      }
    },
    [decimals, setError, setInputAmount, max, exceedMaxErrMessage, allowExceedMax, scheduleSetValue, onEmpty, clearSetValueDebounce],
  );

  // if max is clicked, set the input to the max value
  const handleMax = useCallback(() => {
    clearSetValueDebounce();
    pendingSetValueRef.current = null;
    if (max) {
      setValue(max);
      // set readable input
      setInputAmount(formatInputAmount(max, decimals));
      if (setError) setError(null);
    }
    if (onMaxClick) onMaxClick();
  }, [clearSetValueDebounce, max, decimals, setInputAmount, setValue, setError, onMaxClick]);

  const handleBlur = useCallback(() => {
    flushPendingSetValue();
    setIsFocused(false);
    if (value !== undefined) {
      setInputAmount(formatInputAmount(value, decimals));
    }
  }, [flushPendingSetValue, value, decimals]);

  return (
    <div className="flex-grow">
      <div className="relative">
        <input
          type="text"
          aria-label={ariaLabel}
          inputMode="decimal"
          lang="en-US"
          value={inputAmount}
          onFocus={() => setIsFocused(true)}
          onBlur={handleBlur}
          onChange={onInputChange}
          className={`w-full focus:outline-none ${embedded ? 'h-10 bg-transparent py-2 tabular-nums focus-visible:shadow-[inset_0_-2px_var(--color-text-secondary)]' : 'bg-hovered h-10 rounded p-2 focus:border-primary'} ${
            endAdornment != null && max !== undefined && max !== BigInt(0)
              ? 'pr-20'
              : endAdornment != null || (max !== undefined && max !== BigInt(0))
                ? 'pr-12'
                : ''
          } ${inputClassName ?? ''}`}
        />
        {max !== undefined && max !== BigInt(0) && (
          <button
            type="button"
            onClick={handleMax}
            className={`bg-surface absolute top-1/2 -translate-y-1/2 transform rounded p-1 text-sm text-secondary opacity-80 transition-colors duration-150 hover:text-primary hover:opacity-100 motion-reduce:transition-none ${
              endAdornment == null ? 'right-2' : embedded ? 'right-7' : 'right-9'
            }`}
          >
            Max
          </button>
        )}
        {endAdornment != null && (
          <span className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-secondary ${embedded ? 'right-0' : 'right-2'}`}>
            {endAdornment}
          </span>
        )}
      </div>
      {error && (
        <div className="mt-1 flex items-center gap-2">
          <span className="text-sm text-red-500">{error}</span>
        </div>
      )}
    </div>
  );
}
