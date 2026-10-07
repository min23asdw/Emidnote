import { useLayoutEffect, useRef, type ChangeEvent, type InputHTMLAttributes } from 'react';
import { caretAt, eraseAcrossSeparator, groupNumber, keptBefore, ungroupNumber } from '@/lib/numberInput';

export type NumberInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  /** The number as the form keeps it, without grouping. */
  value: string;
  /** Called with the ungrouped text; the caller's own filter decides whether to accept it. */
  onValueChange(raw: string): void;
};

/**
 * A text field for amounts: shows `1,234.56`, hands back `1234.56`, and opens the number pad on phones. Stays a text
 * input (not `type="number"`) so it can show commas and never turns a value into a float.
 */
export function NumberInput({ value, onValueChange, inputMode = 'decimal', ...props }: NumberInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  const shown = groupNumber(value);

  // Grouping moves characters around, so put the caret back after the same digit it followed.
  useLayoutEffect(() => {
    const el = ref.current;
    if (caret.current === null || !el || document.activeElement !== el) return;
    const at = caretAt(shown, caret.current);
    caret.current = null;
    el.setSelectionRange(at, at);
  }, [shown]);

  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;
    let raw = ungroupNumber(next);
    let kept = keptBefore(next, e.target.selectionStart ?? next.length);
    if (raw === value && next.length < shown.length) {
      const erased = eraseAcrossSeparator(raw, kept, (e.nativeEvent as InputEvent).inputType);
      if (erased) ({ raw, kept } = erased);
    }
    caret.current = kept;
    onValueChange(raw);
  };

  return (
    <input
      {...props}
      ref={ref}
      type="text"
      inputMode={inputMode}
      autoComplete="off"
      value={shown}
      onChange={onChange}
    />
  );
}
