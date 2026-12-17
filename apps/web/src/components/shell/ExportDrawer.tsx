import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ImportMapButton } from '../ImportMapButton';
import type { CanvasImportResult } from '../../state/useCanvasLibrary';
import { CanvasControlIcon } from '../canvas/CanvasControlIcon';
import { MarkdownPreview } from '../markdown/MarkdownPreview';
import {
  buildIdeaMapExport,
  buildExportMarkdown,
  buildExportSvg,
  captureCanvasSvg,
  safeExportFileName,
  svgToPngBlob,
} from '../../domain/exportContent';
import { copyText } from '../../lib/clipboard';
import { downloadBlob } from '../../lib/download';
import { saveDesktopBlobFile, saveDesktopTextFile, type DesktopSaveResult } from '../../lib/desktopFile';
import type { LocalIdeaMapDraft } from '../../lib/persistence';

type ExportFormat = 'json' | 'markdown' | 'png' | 'svg';

interface ExportDrawerProps {
  draft: LocalIdeaMapDraft;
  onClose: () => void;
  onImportExport: (value: unknown) => CanvasImportResult | Promise<CanvasImportResult>;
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
  const [status, setNotice] = useState({ tone: 'info', text: '' });
  const setStatus = (text: string) => setNotice({ tone: text.includes('できませんでした') ? 'error' : 'info', text });
  const tabsRef = useRef<HTMLDivElement>(null);
  const [imageSvg, setImageSvg] = useState(() => buildExportSvg(draft));
  const imageSource = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(imageSvg)}`;
  const markdown = buildExportMarkdown(draft);
  const title = draft.theme.trim() || 'ideamap';

  useEffect(() => {
    if (format === 'svg' || format === 'png') setImageSvg(buildCurrentCanvasSvg());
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

  function selectFormat(next: ExportFormat) {
    setFormat(next);
    setStatus('');
  }

  function handleTabKey(event: KeyboardEvent) {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const index = exportFormats.findIndex((item) => item.id === format);
    const next = (index + step + exportFormats.length) % exportFormats.length;
    selectFormat(exportFormats[next]!.id);
    tabsRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  }

  useEffect(() => {
    const opener = document.activeElement;
    tabsRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  return (
    <aside
      className="export-drawer"
      data-covers-canvas
      aria-label="出力ドロワー"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="export-drawer-head">
        <h2>出力</h2>
        <button type="button" className="export-drawer-close" aria-label="出力を閉じる" onClick={onClose}>
          <CanvasControlIcon id="close" />
        </button>
      </div>
      <div className="export-format-tabs" role="tablist" aria-label="出力形式" ref={tabsRef} onKeyDown={handleTabKey}>
        {exportFormats.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`export-tab-${item.id}`}
            aria-controls="export-tabpanel"
            tabIndex={format === item.id ? 0 : -1}
            aria-selected={format === item.id}
            className={format === item.id ? 'export-format-tab active' : 'export-format-tab'}
            onClick={() => selectFormat(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="export-drawer-body" role="tabpanel" id="export-tabpanel" aria-labelledby={`export-tab-${format}`}>
        {format === 'json' ? (
          <section className="export-section" aria-label="JSON export">
            <p>このマップをそのまま復元できるファイルです。バックアップや、別の端末への引き継ぎに使います。</p>
            <button type="button" className="primary-action" onClick={() => void saveJson()}>
              JSON を保存
            </button>
            <div className="export-import">
              <h3>ファイルから読み込む</h3>
              <p>MyBrainで保存したJSONか、ツリー形式（ideamap.tree.v1）のJSONを、新しいマップとして開きます。今のマップは変わりません。</p>
              <ImportMapButton onImport={onImportExport} onNotice={setNotice} />
            </div>
          </section>
        ) : null}
        {format === 'markdown' ? (
          <section className="export-section" aria-label="Markdown export">
            <p>文書やチャットに貼れる文章にまとめます。</p>
            <div className="export-preview markdown-preview" tabIndex={0} role="region" aria-label="Markdown のプレビュー">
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
            <p>マップ全体を、今の表示形式のまま画像にします。資料やチャットに貼るときに使います。</p>
            <div className="export-preview export-image-preview">
              <img src={imageSource} alt="PNG のプレビュー" />
            </div>
            <button type="button" className="primary-action" onClick={() => void savePng()}>
              PNG を保存
            </button>
          </section>
        ) : null}
        {format === 'svg' ? (
          <section className="export-section" aria-label="SVG export">
            <p>拡大してもぼやけない画像です。印刷や、デザインツールでの編集に使います。</p>
            <div className="export-preview export-image-preview">
              <img src={imageSource} alt="SVG のプレビュー" />
            </div>
            <button type="button" className="primary-action" onClick={() => void saveText(buildCurrentCanvasSvg(), 'svg', 'image/svg+xml;charset=utf-8')}>
              SVG を保存
            </button>
          </section>
        ) : null}
      </div>
      <p className="export-status" data-tone={status.tone} role="status">{status.text}</p>
    </aside>
  );
}
