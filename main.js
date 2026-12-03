const { app, BrowserWindow, Tray, Menu, shell, session, dialog, Notification, screen } = require("electron");
const path = require("node:path");
const fs = require("node:fs");

// One instance only: relaunching the app focuses the window it already has.
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) app.quit();

// Some Windows GPUs paint a blank or frozen window with the site's layers
// missing, so the renderer runs in software mode.
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "remo-app.json"), "utf8"));
const target = manifest.application || {};
const winConfig = manifest.window || {};
const windows = manifest.windows || {};
const APP_ID = "com.remo.remoai";
app.setAppUserModelId(APP_ID);
const iconPath = ["icon.ico", "icon.png"].map((name) => path.join(__dirname, "assets", name)).find((file) => fs.existsSync(file));
const hasIcon = Boolean(iconPath);
const appHost = (() => { try { return new URL(target.website_url).hostname; } catch { return ""; } })();
const platformHosts = ["base44.app", "base44.com"];
function isInternal(url) {
  try {
    const host = new URL(url).hostname;
    if (host === appHost) return true;
    return platformHosts.some((base) => host === base || host.endsWith("." + base));
  } catch { return false; }
}
const authHosts = ["accounts.google.com", "login.microsoftonline.com", "appleid.apple.com", "www.facebook.com", "github.com"];
function isAuthPopup(url) {
  try { const host = new URL(url).hostname; return authHosts.some((allowed) => host === allowed || host.endsWith("." + allowed)); } catch { return false; }
}

const LOADING_PAGE = path.join(__dirname, "loading.html");

let mainWindow = null;
let tray = null;
let loadAttempts = 0;

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function loadSite() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.loadURL(target.website_url);
}

function createWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    showWindow();
    return;
  }
  const area = screen.getPrimaryDisplay().workAreaSize;
  mainWindow = new BrowserWindow({
    width: Math.min(winConfig.width || 1280, area.width - 24),
    height: Math.min(winConfig.height || 800, area.height - 24),
    minWidth: 900,
    minHeight: 600,
    center: true,
    show: false,
    autoHideMenuBar: true,
    fullscreen: Boolean(winConfig.fullscreen),
    backgroundColor: "#0E1015",
    title: target.name || "REMO App",
    icon: hasIcon ? iconPath : undefined,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      partition: winConfig.keep_session ? "persist:remo" : undefined,
    },
  });

  // The window opens on a built-in loading screen, never on an empty coloured frame.
  mainWindow.loadFile(LOADING_PAGE);
  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
    loadSite();
  });

  mainWindow.webContents.on("did-finish-load", () => {
    if (mainWindow && !mainWindow.isVisible()) mainWindow.show();
  });

  mainWindow.webContents.on("did-fail-load", (_event, code, _description, _url, isMainFrame) => {
    if (!isMainFrame || code === -3) return;
    loadAttempts += 1;
    if (loadAttempts <= 2) {
      setTimeout(loadSite, 1500 * loadAttempts);
      return;
    }
    mainWindow.loadFile(LOADING_PAGE).then(() => {
      mainWindow.webContents.executeJavaScript("window.remoShowError && window.remoShowError()");
    });
  });

  mainWindow.webContents.on("render-process-gone", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    loadAttempts += 1;
    if (loadAttempts <= 3) loadSite();
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (isInternal(url) || isAuthPopup(url)) return;
    if (winConfig.external_links !== "browser") return;
    event.preventDefault();
    shell.openExternal(url);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isInternal(url) || isAuthPopup(url)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 520,
          height: 720,
          autoHideMenuBar: true,
        },
      };
    }
    if (winConfig.external_links === "browser") {
      shell.openExternal(url);
      return { action: "deny" };
    }
    return { action: "allow" };
  });

  mainWindow.on("close", (event) => {
    if (winConfig.close_behavior === "tray" && tray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on("minimize", (event) => {
    if (winConfig.minimize_behavior === "tray" && tray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

function createTray() {
  if (!hasIcon) return;
  tray = new Tray(iconPath);
  tray.setToolTip(target.name || "REMO App");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open", click: () => mainWindow && mainWindow.show() },
      { label: "Quit", role: "quit" },
    ]),
  );
}

async function checkForUpdates() {
  const repo = manifest.update && manifest.update.repository;
  if (!repo) return;
  try {
    const response = await fetch("https://api.github.com/repos/" + repo + "/releases/latest", { headers: { accept: "application/vnd.github+json" } });
    if (!response.ok) return;
    const release = await response.json();
    const latest = String(release.tag_name || "").replace(/^v/, "");
    if (!latest || !isNewer(latest, target.version)) return;
    const asset = (release.assets || []).find((item) => /\.exe$/i.test(item.name || "")) || (release.assets || [])[0];
    if (windows.notifications !== false && Notification.isSupported()) {
      const toast = new Notification({
        title: "تحديث متاح · " + (target.name || "التطبيق"),
        body: "الإصدار " + latest + " جاهز للتنزيل",
        icon: hasIcon ? iconPath : undefined,
      });
      toast.on("click", () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      });
      toast.show();
    }

    const choice = dialog.showMessageBoxSync(mainWindow, {
      type: "info",
      title: "تحديث متاح",
      message: "وصلك تحديث " + latest,
      detail: "الإصدار الحالي " + (target.version || "-") + ". يمكنك تنزيل التحديث وتثبيته الآن.",
      buttons: ["تنزيل التحديث", "لاحقاً"],
      defaultId: 0,
      cancelId: 1,
    });
    if (choice === 0) shell.openExternal(asset ? asset.browser_download_url : release.html_url);
  } catch {
    // offline or rate limited: never interrupt the app
  }
}

function isNewer(latest, current) {
  const a = String(latest).split(".").map(Number);
  const b = String(current || "0").split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const next = a[i] || 0;
    const prev = b[i] || 0;
    if (next > prev) return true;
    if (next < prev) return false;
  }
  return false;
}

app.whenReady().then(() => {
  // Present as a normal browser so the site serves its full desktop build.
  app.userAgentFallback = app.userAgentFallback.replace(/\sElectron\/[\d.]+/i, "");

  const appSession = winConfig.keep_session ? session.fromPartition("persist:remo") : session.defaultSession;
  appSession.setPermissionRequestHandler((_contents, permission, callback) => {
    if (permission === "media") return callback(Boolean(winConfig.allow_camera_mic));
    if (permission === "notifications") return callback(Boolean(windows.notifications));
    return callback(false);
  });

  createWindow();
  if (windows.tray) createTray();
  setTimeout(checkForUpdates, 4000);

  app.on("second-instance", () => showWindow());

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else showWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
