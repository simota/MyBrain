import { useState } from 'react';
import { saveDesktopTextFile } from '../../lib/desktopFile';
import type { RecoveryDraft } from '../../lib/canvasStorage';
import type { CanvasImportResult } from '../../state/useCanvasLibrary';

interface Props {
  storageError: string | null;
  recoveries: RecoveryDraft[];
  backups: Array<{ id: string; title: string; raw: string }>;
  onRecover: (raw: string) => CanvasImportResult;
}

export function DataRecoveryPanel({ storageError, recoveries, backups, onRecover }: Props) {
  const [selected, setSelected] = useState<RecoveryDraft | null>(null);
  const [raw, setRaw] = useState('');
  const [message, setMessage] = useState('');
  if (!storageError && !recoveries.length) return null;

  async function download(value: string) {
    const filename = 'mybrain_recovery.json';
    const saved = await saveDesktopTextFile({ body: value, filename, extension: 'json' });
    if (saved.status === 'unavailable') {
      const url = URL.createObjectURL(new Blob([value], { type: 'application/json;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url; link.download = filename;
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage('JSONを出力しました。');
    } else setMessage(saved.status === 'saved' ? 'JSONを保存しました。' : saved.status === 'cancelled' ? '保存をキャンセルしました。' : 'JSONを保存できませんでした。');
  }

  return <aside className="data-recovery" aria-label="保存データの保護">
    <details open={Boolean(selected)}>
      <summary>{storageError ? '端末に保存できません。JSONを保存してください。' : '復元が必要な保存データがあります'}</summary>
      {storageError && <p role="alert">{storageError}</p>}
      {backups.map((backup) => <p key={backup.id}>{backup.title} <button type="button" onClick={() => void download(backup.raw)}>JSONを保存</button></p>)}
      {recoveries.map((item) => <p key={item.id}>
        {item.title} <button type="button" onClick={() => { setSelected(item); setRaw(item.raw); setMessage(''); }}>確認・修正</button>
        <button type="button" onClick={() => void download(item.raw)}>元のJSONを保存</button>
      </p>)}
      {selected && <div>
        <p>{selected.reason}</p>
        <p>タイトル120文字、概要1,000文字、本文20,000 UTF-8バイト以内。未知の項目や循環する親参照は取り除いてください。</p>
        <label>復元するJSON<textarea rows={10} value={raw} onChange={(event) => setRaw(event.target.value)} /></label>
        <button type="button" onClick={() => {
          const result = onRecover(raw);
          setMessage(result.status === 'ok' ? '別のキャンバスに復元しました。元のデータも保持しています。' : result.reason);
          if (result.status === 'ok') setSelected(null);
        }}>別のキャンバスに復元</button>
        <button type="button" onClick={() => setSelected(null)}>閉じる</button>
      </div>}
      {message && <p role="status">{message}</p>}
    </details>
  </aside>;
}
