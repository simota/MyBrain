import { useEffect, useRef, useState } from 'react';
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
  const draft = outline(text, remaining);
  const error = draft.error || (failed ? '追加できませんでした。マップの保存上限を確認してください。' : '');

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    input.current?.focus();
    return () => element.close();
  }, []);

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
          <label htmlFor="branch-text">1行にひとつのアイデア</label>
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
