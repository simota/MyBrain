import { LIMIT_MESSAGES } from '../../domain/draftValidation';
import { useState } from 'react';
import { saveDesktopTextFile } from '../../lib/desktopFile';
import { downloadBlob } from '../../lib/download';
import type { RecoveryDraft } from '../../lib/canvasStorage';
import type { CanvasImportResult } from '../../state/useCanvasLibrary';
import { cssVars } from '../../theme/cssVars';
import { colorVarsForTheme, type ThemeId } from '../../theme/themes';

interface Props {
  storageError: string | null;
  recoveries: RecoveryDraft[];
  backups: Array<{ id: string; title: string; raw: string }>;
  onRecover: (raw: string) => CanvasImportResult;
  onDiscard: (id: string, shownRaw: string) => void;
  // The panel is fixed-positioned outside the themed shell, so it carries the theme variables itself.
  theme: ThemeId;
}

export function DataRecoveryPanel({ storageError, recoveries, backups, onRecover, onDiscard, theme }: Props) {
  const [selected, setSelected] = useState<RecoveryDraft | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [raw, setRaw] = useState('');
  const [message, setMessage] = useState('');
  if (!storageError && !recoveries.length) return null;

  async function download(value: string) {
    const filename = 'mybrain_recovery.json';
    const saved = await saveDesktopTextFile({ body: value, filename, extension: 'json' });
    if (saved.status === 'unavailable') {
      downloadBlob(new Blob([value], { type: 'application/json;charset=utf-8' }), filename);
      setMessage('JSONを出力しました。');
    } else setMessage(saved.status === 'saved' ? 'JSONを保存しました。' : saved.status === 'cancelled' ? '保存をキャンセルしました。' : 'JSONを保存できませんでした。');
  }

  return (
    <aside className="data-recovery" aria-label="保存データの保護" style={{ ...cssVars, ...colorVarsForTheme(theme) }}>
      <details open={Boolean(selected)}>
        <summary>{storageError ? '端末に保存できません。JSONを保存してください。' : '復元が必要な保存データがあります'}</summary>
        {storageError && <p role="alert">{storageError}</p>}
        {backups.map((backup) => (
          <div className="data-recovery-item" key={backup.id}>
            <span className="data-recovery-title">{backup.title}</span>
            <button type="button" className="secondary-action" onClick={() => void download(backup.raw)}>JSONを保存</button>
          </div>
        ))}
        {recoveries.map((item) => (
          <div className="data-recovery-item" key={item.id}>
            <span className="data-recovery-title">{item.title}</span>
            {confirmingId === item.id ? (
              <div className="data-recovery-actions" role="group" aria-label={`${item.title} を削除しますか`}>
                <span>この端末から削除しますか？ 元に戻せません。保存先に同期済みのマップは消えません。</span>
                <button type="button" className="secondary-action danger" onClick={() => {
                  onDiscard(item.id, item.raw);
                  setConfirmingId(null);
                  if (selected?.id === item.id) setSelected(null);
                  setMessage('');
                }}>削除する</button>
                <button type="button" className="secondary-action" autoFocus onClick={() => setConfirmingId(null)}>キャンセル</button>
              </div>
            ) : (
              <>
                <button type="button" className="secondary-action" onClick={() => { setSelected(item); setRaw(item.raw); setMessage(''); }}>確認・修正</button>
                <button type="button" className="secondary-action" onClick={() => void download(item.raw)}>元のJSONを保存</button>
                <button type="button" className="secondary-action" onClick={() => setConfirmingId(item.id)}>削除</button>
              </>
            )}
          </div>
        ))}
        {selected && (
          <div className="data-recovery-editor">
            <p>{selected.reason}</p>
            <p className="data-recovery-hint">{LIMIT_MESSAGES.recoveryHint}未知の項目や循環する親参照は取り除いてください。</p>
            <label>復元するJSON<textarea rows={10} value={raw} onChange={(event) => setRaw(event.target.value)} /></label>
            <div className="data-recovery-actions">
              <button type="button" className="primary-action" onClick={() => {
                const result = onRecover(raw);
                setMessage(result.status === 'ok' ? '別のマップとして復元しました。元のデータは残っています。不要なら「削除」で消せます。' : result.reason);
                if (result.status === 'ok') setSelected(null);
              }}>別のマップとして復元</button>
              <button type="button" className="secondary-action" onClick={() => setSelected(null)}>閉じる</button>
            </div>
          </div>
        )}
        {message && <p role="status">{message}</p>}
      </details>
    </aside>
  );
}
