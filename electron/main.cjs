const { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } = require("electron");
const { appendFile, mkdir, readFile, writeFile } = require("node:fs/promises");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");

let mainWindow;
let debugLogPath;

async function writeDebugLog(module, action, details = {}) {
  try {
    const runtimeDir = path.join(app.getPath("userData"), "runtime");
    debugLogPath = path.join(runtimeDir, "debug.log");
    await mkdir(runtimeDir, { recursive: true });
    const payload = {
      time: new Date().toISOString(),
      module,
      action,
      ...Object.fromEntries(
        Object.entries(details).map(([key, value]) => [
          key,
          value instanceof Error ? { message: value.message, stack: value.stack } : value
        ])
      )
    };
    await appendFile(debugLogPath, `${JSON.stringify(payload)}\n`, "utf8");
  } catch {
    // Logging must never break app behavior.
  }
}

function getDebugLogPath() {
  return debugLogPath ?? path.join(app.getPath("userData"), "runtime", "debug.log");
}

function getSecretsPath() {
  return path.join(app.getPath("userData"), "runtime", "secrets.json");
}

async function readSecrets() {
  try {
    const raw = await readFile(getSecretsPath(), "utf8");
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

async function loadDashscopeApiKey() {
  const secrets = await readSecrets();
  if (typeof secrets.dashscopeApiKey !== "string" || !secrets.dashscopeApiKey) {
    await writeDebugLog("electron", "dashscope-key:missing");
    return false;
  }
  try {
    const decrypted = safeStorage.decryptString(Buffer.from(secrets.dashscopeApiKey, "base64"));
    process.env.DASHSCOPE_API_KEY = decrypted;
    await writeDebugLog("electron", "dashscope-key:loaded", { encrypted: true });
    return true;
  } catch (error) {
    await writeDebugLog("electron", "dashscope-key:load-error", { error });
    return false;
  }
}

ipcMain.handle("has-dashscope-api-key", async () => {
  return Boolean(process.env.DASHSCOPE_API_KEY?.trim()) || (await loadDashscopeApiKey());
});

ipcMain.handle("save-dashscope-api-key", async (_event, apiKey) => {
  const value = typeof apiKey === "string" ? apiKey.trim() : "";
  await writeDebugLog("electron", "dashscope-key:save:start", { hasValue: Boolean(value) });
  if (!value) {
    return { ok: false, error: "API key 不能为空。" };
  }
  if (!safeStorage.isEncryptionAvailable()) {
    await writeDebugLog("electron", "dashscope-key:save:no-encryption");
    return { ok: false, error: "当前系统不可用 Electron safeStorage 加密能力。" };
  }
  try {
    const runtimeDir = path.join(app.getPath("userData"), "runtime");
    await mkdir(runtimeDir, { recursive: true });
    const encrypted = safeStorage.encryptString(value).toString("base64");
    await writeFile(getSecretsPath(), JSON.stringify({ dashscopeApiKey: encrypted }, null, 2), "utf8");
    process.env.DASHSCOPE_API_KEY = value;
    await writeDebugLog("electron", "dashscope-key:save:success");
    return { ok: true };
  } catch (error) {
    await writeDebugLog("electron", "dashscope-key:save:error", { error });
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});

ipcMain.handle("select-output-directory", async () => {
  await writeDebugLog("electron", "select-output-directory:start");
  try {
    const result = await dialog.showOpenDialog(mainWindow ?? undefined, {
      title: "选择视频帧存放目录",
      properties: ["openDirectory", "createDirectory"]
    });
    await writeDebugLog("electron", "select-output-directory:result", {
      canceled: result.canceled,
      filePaths: result.filePaths
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  } catch (error) {
    await writeDebugLog("electron", "select-output-directory:error", { error });
    throw error;
  }
});

ipcMain.handle("open-path", async (_event, targetPath) => {
  await writeDebugLog("electron", "open-path:start", { targetPath });
  if (typeof targetPath !== "string" || !targetPath.trim()) {
    await writeDebugLog("electron", "open-path:invalid", { targetPath });
    return "Invalid path.";
  }
  const error = await shell.openPath(targetPath);
  await writeDebugLog("electron", "open-path:result", { targetPath, error });
  return error;
});

ipcMain.handle("get-debug-log-path", async () => {
  const targetPath = getDebugLogPath();
  await writeDebugLog("electron", "get-debug-log-path", { targetPath });
  return targetPath;
});

ipcMain.handle("open-debug-log", async () => {
  const targetPath = getDebugLogPath();
  await writeDebugLog("electron", "open-debug-log:start", { targetPath });
  const error = await shell.openPath(targetPath);
  await writeDebugLog("electron", "open-debug-log:result", { targetPath, error });
  return error;
});

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (address && typeof address === "object") {
          resolve(address.port);
          return;
        }
        reject(new Error("Unable to reserve a local port."));
      });
    });
  });
}

function waitForServer(url, timeoutMs = 30000) {
  const startedAt = Date.now();

  return new Promise((resolve, reject) => {
    const check = () => {
      const request = http.get(url, (response) => {
        response.resume();
        resolve();
      });

      request.on("error", () => {
        if (Date.now() - startedAt > timeoutMs) {
          reject(new Error(`The local app server did not start within ${timeoutMs / 1000}s.`));
          return;
        }
        setTimeout(check, 250);
      });

      request.setTimeout(1000, () => {
        request.destroy();
      });
    };

    check();
  });
}

async function startNextServer(port) {
  const appRoot = app.getAppPath();
  const standaloneRoot = path.join(appRoot, ".next", "standalone");
  const serverPath = path.join(standaloneRoot, "server.js");
  const runtimeDir = path.join(app.getPath("userData"), "runtime");

  process.chdir(standaloneRoot);
  process.env.NODE_ENV = "production";
  process.env.PORT = String(port);
  process.env.HOSTNAME = "127.0.0.1";
  process.env.APP_RUNTIME_DIR = runtimeDir;
  await loadDashscopeApiKey();

  await writeDebugLog("electron", "startup", {
    userData: app.getPath("userData"),
    appRoot,
    standaloneRoot,
    serverPath,
    runtimeDir,
    preloadPath: path.join(__dirname, "preload.cjs")
  });

  require(serverPath);
  const url = `http://127.0.0.1:${port}`;
  await waitForServer(url);
  await writeDebugLog("electron", "next-server-ready", { url });
  return url;
}

function createWindow(startUrl) {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 680,
    backgroundColor: "#f7f8fb",
    title: "Prompt Commit Frame Extractor",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadURL(startUrl);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
}

app.whenReady().then(async () => {
  try {
    const port = await getFreePort();
    const startUrl = await startNextServer(port);
    createWindow(startUrl);
  } catch (error) {
    await writeDebugLog("electron", "startup:error", { error });
    dialog.showErrorBox("启动失败", error instanceof Error ? error.message : String(error));
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0 && mainWindow) {
    mainWindow.show();
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
