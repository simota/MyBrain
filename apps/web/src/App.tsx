import { CanvasHome } from './components/home/CanvasHome';
import { Workspace } from './components/shell/Workspace';
import { useCanvasLibrary } from './state/useCanvasLibrary';
import { useTheme } from './theme/useTheme';
import { DataRecoveryPanel } from './components/shell/DataRecoveryPanel';

// Top-level router between the canvas list (home) and a single open canvas (workspace). The TOP page
// is always the list: on load no canvas is active (the persisted active id is ignored), so a refresh
// or revisit lands on the list. Opening a canvas activates it for the session, and the top-bar canvas
// list action returns there. Color theme is owned here so both views share it.
function App() {
  const { theme, setTheme } = useTheme();
  const library = useCanvasLibrary();
  const recovery = <DataRecoveryPanel storageError={library.storageError} recoveries={library.recoveries}
    backups={library.recoveryBackups} onRecover={library.recoverDraft} onDiscard={library.discardRecovery} theme={theme} />;

  if (library.activeCanvasId && library.activeDraft) {
    return (
      <>{recovery}<Workspace
        key={library.activeCanvasId}
        canvasId={library.activeCanvasId}
        initialDraft={library.activeDraft}
        draftVersion={library.activeDraftVersion}
        draftFromMcp={library.activeDraftFromMcp}
        remoteMapId={library.activeCanvas?.remoteMapId}
        remoteRevision={library.activeCanvas?.remoteRevision}
        mcpMapChange={library.lastMcpMapChange}
        onDraftPersist={library.recordActiveDraft}
        onSync={library.syncActiveCanvas}
        saveStatus={library.activeSaveStatus}
        conflictReady={library.activeConflictReady}
        onResolveConflict={library.resolveActiveConflict}
        onResolveDeletedMap={library.resolveActiveDeletedMap}
        onBackToHome={library.activeCanvasIsPending ? library.cancelActiveCanvasCreation : library.goHome}
        theme={theme}
        onChangeTheme={setTheme}
        onImportExport={library.importCanvasExport}
      /></>
    );
  }

  return (
    <>{recovery}<CanvasHome
      canvases={library.canvases}
      theme={theme}
      onChangeTheme={setTheme}
      onCreate={library.createCanvas}
      onOpen={library.openCanvas}
      onRename={library.renameCanvas}
      onDelete={library.deleteCanvas}
      syncStatusById={library.syncStatusById}
      canCreate={library.canCreateCanvas}
      onImport={library.importCanvasExport}
      branchPreview={library.branchPreview}
      remoteUnavailable={library.remoteListUnavailable}
    /></>
  );
}

export default App;
