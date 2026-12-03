const fs = require("node:fs");
const https = require("node:https");

const repo = process.env.REPO || process.env.GITHUB_REPOSITORY || "";

function download(url, dest) {
  return new Promise((resolve) => {
    const request = https.get(url, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        response.resume();
        download(response.headers.location, dest).then(resolve);
        return;
      }
      if (response.statusCode !== 200) {
        response.resume();
        resolve(false);
        return;
      }
      const file = fs.createWriteStream(dest);
      response.pipe(file);
      file.on("finish", () => file.close(() => resolve(true)));
    });
    request.on("error", () => resolve(false));
  });
}

async function main() {
  const manifest = JSON.parse(fs.readFileSync("remo-app.json", "utf8"));
  if (repo) {
    manifest.update = { repository: repo };
    fs.writeFileSync("remo-app.json", JSON.stringify(manifest, null, 2));
    console.log("Updates will be checked against " + repo);
  }

  const iconUrl = manifest.application && manifest.application.icon_url;
  if (iconUrl && !fs.existsSync("assets/icon.png")) {
    fs.mkdirSync("assets", { recursive: true });
    await download(iconUrl, "assets/icon.png");
  }

  if (!fs.existsSync("assets/icon.png")) {
    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
    if (pkg.build && pkg.build.win) delete pkg.build.win.icon;
    fs.writeFileSync("package.json", JSON.stringify(pkg, null, 2));
    console.log("No icon available, building with the default icon.");
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
