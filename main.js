const { app, BrowserWindow, Tray, Menu, shell, session, dialog, Notification } = require("electron");
const path = require("node:path");
const fs = require("node:fs");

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

let mainWindow = null;
let tray = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: winConfig.width || 1280,
    height: winConfig.height || 800,
    fullscreen: Boolean(winConfig.fullscreen),
    backgroundColor: winConfig.title_bar_color || "#0E1015",
    title: target.name || "REMO App",
    icon: hasIcon ? iconPath : undefined,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: winConfig.keep_session ? "persist:remo" : undefined,
    },
  });

  mainWindow.loadURL(target.website_url);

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
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => {
    if (permission === "media") return callback(Boolean(winConfig.allow_camera_mic));
    if (permission === "notifications") return callback(Boolean(windows.notifications));
    return callback(false);
  });

  createWindow();
  if (windows.tray) createTray();
  setTimeout(checkForUpdates, 4000);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
