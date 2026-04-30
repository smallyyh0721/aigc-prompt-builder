const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("promptCommit", {
  selectOutputDirectory: () => ipcRenderer.invoke("select-output-directory"),
  openPath: (targetPath) => ipcRenderer.invoke("open-path", targetPath),
  getDebugLogPath: () => ipcRenderer.invoke("get-debug-log-path"),
  openDebugLog: () => ipcRenderer.invoke("open-debug-log"),
  hasDashscopeApiKey: () => ipcRenderer.invoke("has-dashscope-api-key"),
  saveDashscopeApiKey: (apiKey) => ipcRenderer.invoke("save-dashscope-api-key", apiKey)
});
