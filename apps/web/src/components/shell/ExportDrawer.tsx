import { useEffect, useState, type ChangeEvent } from 'react';
import { MarkdownPreview } from '../markdown/MarkdownPreview';
import {
  buildIdeaMapExport,
  buildExportMarkdown,
  buildExportSvg,
  captureVisibleCanvasSvg,
  safeExportFileName,
  svgToPngBlob,
} from '../../domain/exportContent';
import { copyText } from '../../lib/clipboard';
import type { LocalIdeaMapDraft } from '../../lib/persistence';

type ExportFormat = 'json' | 'markdown' | 'png' | 'svg';

export type ImportExportResult =
  | { status: 'ok'; title: string }
  | { status: 'invalid'; reason: string }
  | { status: 'failed'; reason: string };

interface ExportDrawerProps {
  draft: LocalIdeaMapDraft;
  onClose: () => void;
  onImportExport: (value: unknown) => ImportExportResult;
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

  useEffect(() => {
    if (format === 'svg') setImageSvg(buildCurrentCanvasSvg());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- buildCurrentCanvasSvg intentionally samples the live DOM when the format opens.
  }, [format, draft]);

  function buildCurrentCanvasSvg() {
    const canvasElement = getCanvasElement?.();
    return canvasElement ? captureVisibleCanvasSvg(canvasElement) : buildExportSvg(draft);
  }

  function downloadText(body: string, extension: string, type: string) {
    downloadBlob(new Blob([body], { type }), safeExportFileName(title, extension));
    setStatus(`${extension.toUpperCase()} をダウンロードしました。`);
  }

  function downloadJson() {
    const body = JSON.stringify(buildIdeaMapExport(draft), null, 2);
    downloadText(body, 'json', 'application/json;charset=utf-8');
  }

  async function downloadPng() {
    setStatus('PNG を生成しています。');
    try {
      downloadBlob(await svgToPngBlob(buildCurrentCanvasSvg()), safeExportFileName(title, 'png'));
      setStatus('PNG をダウンロードしました。');
    } catch (_error: unknown) {
      setStatus('PNG を生成できませんでした。SVG 出力を試してください。');
    }
  }

  async function handleImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const result = onImportExport(JSON.parse(await file.text()));
      if (result.status === 'ok') {
        setStatus(`${result.title} を新しいキャンバスとして読み込みました。`);
      } else {
        setStatus(result.reason);
      }
    } catch (_error: unknown) {
      setStatus('JSON ファイルを読み込めませんでした。');
    }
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
            <button type="button" className="primary-action" onClick={downloadJson}>
              JSON を保存
            </button>
            <label className="export-import-field">
              JSON を読み込む
              <input type="file" accept="application/json,.json" onChange={handleImport} />
            </label>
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
              <button type="button" className="primary-action" onClick={() => downloadText(markdown, 'md', 'text/markdown;charset=utf-8')}>
                Markdown を保存
              </button>
            </div>
          </section>
        ) : null}
        {format === 'png' ? (
          <section className="export-section" aria-label="PNG export">
            <p>表示中のキャンバスを見た目のまま高解像度のラスタ画像として保存します。</p>
            <button type="button" className="primary-action" onClick={() => void downloadPng()}>
              PNG を保存
            </button>
          </section>
        ) : null}
        {format === 'svg' ? (
          <section className="export-section" aria-label="SVG export">
            <p>表示中のキャンバスを見た目のまま SVG として保存します。</p>
            <div className="export-preview export-svg-preview" dangerouslySetInnerHTML={{ __html: imageSvg }} />
            <button type="button" className="primary-action" onClick={() => downloadText(buildCurrentCanvasSvg(), 'svg', 'image/svg+xml;charset=utf-8')}>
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
