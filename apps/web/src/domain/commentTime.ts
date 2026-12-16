import type { NodeComment } from './types';

/** When a comment was written, in the reader's time zone. Free-form labels from older data stay as they are. */
export function commentTimeLabel(comment: Pick<NodeComment, 'createdAt' | 'createdAtLabel'>): string {
  const source = comment.createdAt ?? (/^\d{4}-\d{2}-\d{2}T/.test(comment.createdAtLabel) ? comment.createdAtLabel : '');
  const date = new Date(source);
  return Number.isNaN(date.getTime()) ? comment.createdAtLabel : localMinuteLabel(date);
}

export function localMinuteLabel(date: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}
