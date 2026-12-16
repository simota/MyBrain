import { useEffect, useLayoutEffect, useRef, type TextareaHTMLAttributes } from 'react';

interface GrowingTextareaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value'> {
  value: string;
  onValueChange: (value: string) => void;
  /** For titles: wraps on screen but never holds a line break. Enter calls `onEnter` instead. */
  singleLine?: boolean;
  onEnter?: () => void;
}

// Browsers that size a field to its text by themselves do it without a forced layout per field, which
// matters for a node with a hundred branches. The others are measured.
const sizesItself = typeof CSS !== 'undefined' && Boolean(CSS.supports?.('field-sizing', 'content'));

/** A text field as tall as its text, so nothing the user wrote is ever cut off. */
export function GrowingTextarea({ value, onValueChange, singleLine = false, onEnter, onKeyDown, className = '', rows = 1, ...rest }: GrowingTextareaProps) {
  const ref = useRef<HTMLTextAreaElement>(null);

  function fitHeight() {
    const textarea = ref.current;
    if (!textarea || sizesItself) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${textarea.scrollHeight + textarea.offsetHeight - textarea.clientHeight}px`;
  }

  useLayoutEffect(fitHeight, [value]);

  useEffect(() => {
    const textarea = ref.current;
    if (!textarea || sizesItself || typeof ResizeObserver === 'undefined') return undefined;
    let width = textarea.offsetWidth;
    const observer = new ResizeObserver(() => {
      if (textarea.offsetWidth === width) return;
      width = textarea.offsetWidth;
      fitHeight();
    });
    observer.observe(textarea);
    return () => observer.disconnect();
  }, []);

  return (
    <textarea
      {...rest}
      rows={rows}
      className={`growing-textarea ${className}`.trim()}
      style={sizesItself && rows > 1 ? { minHeight: `calc(${rows}lh + 18px)` } : undefined}
      ref={ref}
      value={value}
      onChange={(event) => onValueChange(singleLine ? event.target.value.replace(/\s*\n\s*/g, ' ') : event.target.value)}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (!singleLine || event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        event.preventDefault();
        onEnter?.();
      }}
    />
  );
}
