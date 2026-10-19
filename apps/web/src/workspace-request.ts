declare global {
  interface Window {
    sepetWorkspaceRequest: {
      read: () => Promise<unknown>;
      refresh: () => Promise<unknown>;
      clear: () => void;
    };
  }
}

export const { read: readWorkspace, refresh: refreshWorkspace, clear: clearWorkspace } = window.sepetWorkspaceRequest;
