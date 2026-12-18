import type { CanvasSyncStatus } from '../state/useCanvasLibrary';
import type { RemoteSaveStatus } from '../state/useIdeaMap';

// One wording for every sync state, shared by the canvas list cards and the workspace top bar so the
// same canvas never reads differently on the two screens. The library calls an in-flight save
// `syncing`, the open document calls it `saving`; both are the same state for the user.
const SYNC_STATUS_LABELS: Record<RemoteSaveStatus | CanvasSyncStatus, string> = {
  idle: '未同期',
  saving: '同期中…',
  syncing: '同期中…',
  synced: '同期済み',
  conflict: '競合あり',
  not_found: '削除済み',
  failed: '同期失敗',
  unconfigured: 'オフライン',
  invalid: '入力の確認が必要',
  too_large: '保存サイズ超過',
};

export function syncStatusLabel(status: RemoteSaveStatus | CanvasSyncStatus): string {
  return SYNC_STATUS_LABELS[status];
}
