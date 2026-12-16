import { useEffect, useMemo, useRef, useState } from 'react';
import { DRAFT_LIMITS, withinTextLimit } from '../../domain/draftValidation';
import type { BranchDraft } from '../../state/useIdeaMap';

interface BranchComposerProps {
  parent: string;
  initialText: string;
  remaining: number;
  onApply: (branches: BranchDraft[]) => boolean;
  onClose: () => void;
}

const example = '行きたい場所\n  京都\n  金沢\n旅の準備\n  宿を探す';

function outline(text: string, remaining: number) {
  const branches: PreviewBranch[] = [];
  const stack: { indent: number; branch: PreviewBranch }[] = [];
  let count = 0;
  for (const [index, line] of text.split('\n').entries()) {
    if (!line.trim()) continue;
    const label = line.trim().replace(/^[-*+・•]\s+/, '');
    if (!withinTextLimit(label, DRAFT_LIMITS.label)) {
      return { error: `${index + 1}行目を${DRAFT_LIMITS.label}文字以内にしてください。` };
    }
    if (++count > remaining) return { error: `追加できるのはあと${remaining}件です。行数を減らしてください。` };
    const indent = line.match(/^\s*/)![0].replace(/[\t　]/g, '  ').length;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const branch: PreviewBranch = { label, line: index, children: [] };
    const siblings = stack.length ? stack[stack.length - 1].branch.children : branches;
    siblings.push(branch);
    stack.push({ indent, branch });
  }
  return { branches, count };
}

interface PreviewBranch extends BranchDraft {
  line: number;
  children: PreviewBranch[];
}

interface PreviewProps {
  branches: PreviewBranch[];
  activeLine: number;
  selectLine: (line: number) => void;
}

function PreviewBranches({ branches, activeLine, selectLine }: PreviewProps) {
  return (
    <ul>
      {branches.map(({ label, children, line }) => (
        <li key={line}>
          <button type="button" title={label} aria-current={activeLine === line} onClick={() => selectLine(line)}>{label}</button>
          {children.length > 0 && <PreviewBranches branches={children} activeLine={activeLine} selectLine={selectLine} />}
        </li>
      ))}
    </ul>
  );
}

export function BranchComposer({ parent, initialText, remaining, onApply, onClose }: BranchComposerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(() => initialText.replace(/\r\n?/g, '\n'));
  const [activeLine, setActiveLine] = useState(0);
  const [failed, setFailed] = useState(false);
  const draft = useMemo(() => outline(text, remaining), [text, remaining]);
  const error = draft.error || (failed ? '追加できませんでした。マップの保存上限を確認してください。' : '');

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    input.current?.focus();
    return () => element.close();
  }, []);

  useEffect(() => {
    const preview = dialog.current?.querySelector<HTMLElement>('.composer-preview');
    const current = preview?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!preview || !current) return;
    const bounds = preview.getBoundingClientRect();
    const target = current.getBoundingClientRect();
    if (target.top < bounds.top || target.bottom > bounds.bottom) {
      preview.scrollTop += target.top - bounds.top - (bounds.height - target.height) / 2;
    }
    if (target.left < bounds.left || target.right > bounds.right) {
      preview.scrollLeft += target.left - bounds.left - (bounds.width - target.width) / 2;
    }
  }, [activeLine, draft]);

  function changeIndent(deeper: boolean) {
    const field = input.current!;
    const { selectionStart, selectionEnd, selectionDirection } = field;
    const start = text.slice(0, selectionStart).lastIndexOf('\n') + 1;
    const end = text.indexOf('\n', Math.max(selectionStart, selectionEnd - 1));
    const block = text.slice(start, end < 0 ? text.length : end);
    const lines = block.split('\n');
    const changed = lines.map((line) =>
      deeper ? '  ' + line : line.replace(/^(?: {1,2}|[\t　])/, ''),
    );
    const adjusted = changed.join('\n');
    const delta = adjusted.length - block.length;
    const firstDelta = changed[0].length - lines[0].length;
    const lastStart = start + adjusted.lastIndexOf('\n') + 1;
    field.focus();
    field.setRangeText(adjusted, start, start + block.length);
    field.setSelectionRange(Math.max(start, selectionStart + firstDelta), Math.max(lastStart, selectionEnd + delta), selectionDirection);
    setText(field.value);
    setFailed(false);
  }

  function apply() {
    if (!draft.branches?.length) return;
    if (onApply(draft.branches)) onClose();
    else setFailed(true);
  }

  function selectLine(line: number) {
    const lines = text.split('\n');
    const start = lines.slice(0, line).reduce((sum, value) => sum + value.length + 1, 0);
    input.current?.focus();
    input.current?.setSelectionRange(start + lines[line].length - lines[line].trimStart().length, start + lines[line].length);
    setActiveLine(line);
  }

  return (
    <dialog ref={dialog} className="branch-composer" aria-labelledby="composer-title"
      onCancel={onClose} onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        if (event.target === input.current && (event.metaKey || event.ctrlKey) && (event.key === '[' || event.key === ']')) {
          event.preventDefault();
          changeIndent(event.key === ']');
          return;
        }
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          apply();
        }
      }}>
      <header>
        <h2 id="composer-title">枝をまとめて追加</h2>
        <button type="button" aria-label="一括入力を閉じる" onClick={onClose}>×</button>
      </header>
      <div className="composer-body">
        <div className="composer-input">
          <div className="composer-tools">
            <label htmlFor="branch-text">1行にひとつのアイデア</label>
            {[false, true].map((deeper) => (
              <button type="button" key={String(deeper)} aria-label={deeper ? '階層を下げる' : '階層を上げる'}
                title={deeper ? '階層を下げる (⌘/Ctrl + ])' : '階層を上げる (⌘/Ctrl + [)'}
                onClick={() => changeIndent(deeper)}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                  <path d="M3 4h18M12 9h9M12 15h9M3 20h18" />
                  <path d={deeper ? 'M4 9l3 3-3 3' : 'M7 9l-3 3 3 3'} />
                </svg>
              </button>
            ))}
          </div>
          <p id="indent-hint">行頭の空白で階層を作れます。プレビューの枝を選ぶと、その行を編集できます。</p>
          <textarea id="branch-text" ref={input} value={text} placeholder={example}
            aria-describedby="indent-hint" aria-invalid={!!error}
            onSelect={(event) => {
              const field = event.currentTarget;
              setActiveLine(field.value.slice(0, field.selectionStart).split('\n').length - 1);
            }}
            onChange={(event) => { setText(event.target.value); setFailed(false); }} />
        </div>
        <section className="composer-preview" aria-label="追加する枝のプレビュー">
          <div className="preview-tree">
            <strong title={parent}>{parent}</strong>
            {draft.branches?.length ? <PreviewBranches branches={draft.branches} activeLine={activeLine} selectLine={selectLine} /> : (
              <span className="preview-hint">ここに枝が伸びます</span>
            )}
          </div>
        </section>
      </div>
      <footer>
        {error ? <span role="alert">{error}</span> : (
          <span role="status">{draft.count ? `${draft.count}件のノード` : `あと${remaining}件まで追加できます`}</span>
        )}
        <button className="secondary-action" type="button" onClick={onClose}>キャンセル</button>
        <button className="primary-action" type="button" disabled={!draft.count} onClick={apply}>
          マップに追加 <kbd aria-hidden="true">⌘ / Ctrl ↵</kbd>
        </button>
      </footer>
    </dialog>
  );
}
