import type { ChangeEvent } from 'react';
import { MAX_IMPORT_FILE_BYTES } from '../domain/draftValidation';
import { openDesktopJsonFile } from '../lib/desktopFile';
import { getDesktopRuntimeConfig } from '../lib/desktopRuntime';
import { CanvasControlIcon } from './canvas/CanvasControlIcon';

export type ImportExportResult =
  | { status: 'ok'; title: string }
  | { status: 'invalid'; reason: string }
  | { status: 'failed'; reason: string };

export interface ImportNotice {
  tone: 'info' | 'error';
  text: string;
}

interface ImportMapButtonProps {
  onImport: (value: unknown) => ImportExportResult | Promise<ImportExportResult>;
  onNotice: (notice: ImportNotice) => void;
  disabled?: boolean;
}

/** Opens a JSON file as a new map. Shared by the map list and the export drawer. */
export function ImportMapButton({ onImport, onNotice, disabled = false }: ImportMapButtonProps) {
  async function importValue(value: unknown) {
    const result = await onImport(value);
    onNotice(result.status === 'ok'
      ? { tone: 'info', text: `${result.title} を新しいマップとして読み込みました。` }
      : { tone: 'error', text: result.reason });
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      onNotice({ tone: 'error', text: 'JSON ファイルが大きすぎるため読み込めません。' });
      return;
    }

    let value: unknown;
    try {
      value = JSON.parse(await file.text());
    } catch (_error: unknown) {
      onNotice({ tone: 'error', text: 'JSON として読み取れませんでした。ファイルの内容を確認してください。' });
      return;
    }
    await importValue(value);
  }

  async function handleDesktop() {
    const result = await openDesktopJsonFile();
    if (result.status === 'selected') await importValue(result.value);
    else if (result.status === 'cancelled') onNotice({ tone: 'info', text: '読み込みをキャンセルしました。' });
    else if (result.status === 'unavailable') onNotice({ tone: 'error', text: 'デスクトップのファイル選択を利用できません。' });
    else onNotice({ tone: 'error', text: result.reason ?? 'JSON ファイルを読み込めませんでした。' });
  }

  if (getDesktopRuntimeConfig()?.capabilities?.fileDialog) {
    return (
      <button type="button" className="secondary-action" disabled={disabled} onClick={() => void handleDesktop()}>
        <CanvasControlIcon id="import" />JSON を読み込む
      </button>
    );
  }

  return (
    <label className="secondary-action import-map-button">
      <CanvasControlIcon id="import" />JSON を読み込む
      <input type="file" accept="application/json,.json" disabled={disabled} onChange={(event) => void handleFile(event)} />
    </label>
  );
}
