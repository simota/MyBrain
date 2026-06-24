import { CanvasHome } from './components/home/CanvasHome';
import { Workspace } from './components/shell/Workspace';
import { canvasDocKey } from './data/canvasStore';
import { useCanvasLibrary } from './state/useCanvasLibrary';
import { useTheme } from './theme/useTheme';

// Top-level router between the canvas list (home) and a single open canvas (workspace). The TOP page
// is always the list: on load no canvas is active (the persisted active id is ignored), so a refresh
// or revisit lands on the list. Opening a canvas activates it for the session, and the top-bar canvas
// list action returns there. Color theme is owned here so both views share it.
function App() {
  const { theme, setTheme } = useTheme();
  const library = useCanvasLibrary();

  if (library.activeCanvasId) {
    return (
      <Workspace
        key={library.activeCanvasId}
        storageKey={canvasDocKey(library.activeCanvasId)}
        remoteProjectId={library.activeCanvas?.remoteProjectId}
        remoteMapId={library.activeCanvas?.remoteMapId}
        remoteRevision={library.activeCanvas?.remoteRevision}
        onPersist={library.recordActiveMeta}
        onRemotePersist={library.recordActiveRemote}
        onBackToHome={library.goHome}
        theme={theme}
        onChangeTheme={setTheme}
      />
    );
  }

  return (
    <CanvasHome
      canvases={library.canvases}
      theme={theme}
      onChangeTheme={setTheme}
      onCreate={library.createCanvas}
      onOpen={library.openCanvas}
      onRename={library.renameCanvas}
      onDelete={library.deleteCanvas}
      syncStatusById={library.syncStatusById}
      onSync={library.syncCanvas}
      restoreStatus={library.restoreStatus}
      onRestore={library.restoreRemoteCanvases}
      deletedRemoteMaps={library.deletedRemoteMaps}
      onLoadDeletedRemoteMaps={library.loadDeletedRemoteMaps}
      onRestoreDeletedRemoteMap={library.restoreDeletedRemoteMap}
      onPurgeDeletedRemoteMaps={library.purgeDeletedRemoteMaps}
    />
  );
}

export default App;
