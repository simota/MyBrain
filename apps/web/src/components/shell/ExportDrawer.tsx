import { useEffect, useState, type ChangeEvent } from 'react';
import { MarkdownPreview } from '../markdown/MarkdownPreview';
import {
  buildIdeaMapExport,
  buildExportMarkdown,
  buildExportSvg,
  captureCanvasSvg,
  safeExportFileName,
  svgToPngBlob,
} from '../../domain/exportContent';
import { MAX_IMPORT_FILE_BYTES } from '../../domain/draftValidation';
import { copyText } from '../../lib/clipboard';
import { getDesktopRuntimeConfig } from '../../lib/desktopRuntime';
import { openDesktopJsonFile, saveDesktopBlobFile, saveDesktopTextFile, type DesktopSaveResult } from '../../lib/desktopFile';
import type { LocalIdeaMapDraft } from '../../lib/persistence';

type ExportFormat = 'json' | 'markdown' | 'png' | 'svg';

export type ImportExportResult =
  | { status: 'ok'; title: string }
  | { status: 'invalid'; reason: string }
  | { status: 'failed'; reason: string };

interface ExportDrawerProps {
  draft: LocalIdeaMapDraft;
  onClose: () => void;
  onImportExport: (value: unknown) => ImportExportResult | Promise<ImportExportResult>;
  getCanvasElement?: () => HTMLElement | null;
}

const exportFormats: Array<{ id: ExportFormat; label: string }> = [
  { id: 'json', label: 'JSON' },
  { id: 'markdown', label: 'Markdown' },
  { id: 'png', label: 'PNG' },
  { id: 'svg', label: 'SVG' },
];

export function ExportDrawer({ draft, onClose, onImportExport, getCanvasElement }: ExportDrawerProps) {
  const [format, setFormat] = useState<ExportFormat>('json');
  const [status, setStatus] = useState('出力形式を選択してください。');
  const [imageSvg, setImageSvg] = useState(() => buildExportSvg(draft));
  const markdown = buildExportMarkdown(draft);
  const title = draft.theme.trim() || 'ideamap';
  const hasDesktopFileDialog = Boolean(getDesktopRuntimeConfig()?.capabilities?.fileDialog);

  useEffect(() => {
    if (format === 'svg') setImageSvg(buildCurrentCanvasSvg());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- buildCurrentCanvasSvg intentionally samples the live DOM when the format opens.
  }, [format, draft]);

  function buildCurrentCanvasSvg() {
    const canvasElement = getCanvasElement?.();
    return canvasElement ? captureCanvasSvg(canvasElement) : buildExportSvg(draft);
  }

  async function saveText(body: string, extension: string, type: string) {
    const filename = safeExportFileName(title, extension);
    const desktopResult = await saveDesktopTextFile({ body, filename, extension });
    if (handleDesktopSaveResult(desktopResult, extension)) return;

    downloadBlob(new Blob([body], { type }), filename);
    setStatus(`${extension.toUpperCase()} を保存しました。`);
  }

  async function saveJson() {
    const body = JSON.stringify(buildIdeaMapExport(draft), null, 2);
    await saveText(body, 'json', 'application/json;charset=utf-8');
  }

  async function savePng() {
    setStatus('PNG を生成しています。');
    try {
      const blob = await svgToPngBlob(buildCurrentCanvasSvg());
      const filename = safeExportFileName(title, 'png');
      const desktopResult = await saveDesktopBlobFile({ blob, filename, extension: 'png' });
      if (handleDesktopSaveResult(desktopResult, 'png')) return;

      downloadBlob(blob, filename);
      setStatus('PNG を保存しました。');
    } catch (_error: unknown) {
      setStatus('PNG を生成できませんでした。SVG 出力を試してください。');
    }
  }

  function handleDesktopSaveResult(result: DesktopSaveResult, extension: string): boolean {
    if (result.status === 'unavailable') return false;
    if (result.status === 'saved') setStatus(`${extension.toUpperCase()} を保存しました。`);
    if (result.status === 'cancelled') setStatus('保存をキャンセルしました。');
    if (result.status === 'failed') setStatus(`${extension.toUpperCase()} を保存できませんでした。`);
    return true;
  }

  async function handleImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setStatus('JSON ファイルが大きすぎるため読み込めません。');
      return;
    }

    try {
      const result = await onImportExport(JSON.parse(await file.text()));
      if (result.status === 'ok') {
        setStatus(`${result.title} を新しいキャンバスとして読み込みました。`);
      } else {
        setStatus(result.reason);
      }
    } catch (_error: unknown) {
      setStatus('JSON ファイルを読み込めませんでした。');
    }
  }

  async function handleDesktopImport() {
    const result = await openDesktopJsonFile();
    if (result.status === 'unavailable') {
      setStatus('デスクトップのファイル選択を利用できません。');
      return;
    }
    if (result.status === 'cancelled') {
      setStatus('読み込みをキャンセルしました。');
      return;
    }
    if (result.status !== 'selected') {
      setStatus(result.reason ?? 'JSON ファイルを読み込めませんでした。');
      return;
    }

    const imported = await onImportExport(result.value);
    setStatus(imported.status === 'ok' ? `${imported.title} を新しいキャンバスとして読み込みました。` : imported.reason);
  }

  return (
    <aside className="export-drawer" aria-label="出力ドロワー">
      <div className="export-drawer-head">
        <h2>出力</h2>
        <button type="button" className="export-drawer-close" aria-label="出力を閉じる" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="export-format-tabs" role="tablist" aria-label="出力形式">
        {exportFormats.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={format === item.id}
            className={format === item.id ? 'export-format-tab active' : 'export-format-tab'}
            onClick={() => setFormat(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="export-drawer-body">
        {format === 'json' ? (
          <section className="export-section" aria-label="JSON export">
            <p>再取り込みできる `ideamap.export.v1` データとして保存します。</p>
            <button type="button" className="primary-action" onClick={() => void saveJson()}>
              JSON を保存
            </button>
            {hasDesktopFileDialog ? (
              <button type="button" className="secondary-action" onClick={() => void handleDesktopImport()}>
                JSON を読み込む
              </button>
            ) : (
              <label className="export-import-field">
                JSON を読み込む
                <input type="file" accept="application/json,.json" onChange={handleImport} />
              </label>
            )}
          </section>
        ) : null}
        {format === 'markdown' ? (
          <section className="export-section" aria-label="Markdown export">
            <div className="export-preview markdown-preview">
              <MarkdownPreview body={markdown} />
            </div>
            <div className="export-action-row">
              <button
                type="button"
                className="secondary-action"
                onClick={() => {
                  void copyText(markdown).then((copied) => {
                    setStatus(copied ? 'Markdown をコピーしました。' : 'Markdown をコピーできませんでした。プレビューから選択するか、Markdown 保存を使ってください。');
                  });
                }}
              >
                コピー
              </button>
              <button type="button" className="primary-action" onClick={() => void saveText(markdown, 'md', 'text/markdown;charset=utf-8')}>
                Markdown を保存
              </button>
            </div>
          </section>
        ) : null}
        {format === 'png' ? (
          <section className="export-section" aria-label="PNG export">
            <p>表示中のキャンバスを見た目のまま高解像度のラスタ画像として保存します。</p>
            <button type="button" className="primary-action" onClick={() => void savePng()}>
              PNG を保存
            </button>
          </section>
        ) : null}
        {format === 'svg' ? (
          <section className="export-section" aria-label="SVG export">
            <p>表示中のキャンバスを見た目のまま SVG として保存します。</p>
            <div className="export-preview export-svg-preview" dangerouslySetInnerHTML={{ __html: imageSvg }} />
            <button type="button" className="primary-action" onClick={() => void saveText(buildCurrentCanvasSvg(), 'svg', 'image/svg+xml;charset=utf-8')}>
              SVG を保存
            </button>
          </section>
        ) : null}
      </div>
      <p className="export-status" aria-live="polite">{status}</p>
    </aside>
  );
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
