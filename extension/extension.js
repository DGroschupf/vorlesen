const vscode = require("vscode");
const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { projectDir, candidates, sessionTitle, lastAnswer } = require("./transcript");

const PORT = 8791;
const LOG = path.join(os.homedir(), "Library", "Logs", "vorlesen.log");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const expand = (p) => p.replace(/^~(?=\/)/, os.homedir());

function call(method, route, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : "";
    const request = http.request(
      {
        host: "127.0.0.1",
        port: PORT,
        path: route,
        method,
        timeout: 3000,
        headers: { "X-Vorlesen": "1", "Content-Length": Buffer.byteLength(data) },
      },
      (response) => {
        let text = "";
        response.on("data", (chunk) => (text += chunk));
        response.on("end", () => {
          try {
            const json = JSON.parse(text);
            if (response.statusCode === 200) resolve(json);
            else reject(new Error(json.error));
          } catch (error) {
            reject(error);
          }
        });
      }
    );
    request.on("timeout", () => request.destroy(new Error("Server antwortet nicht")));
    request.on("error", reject);
    request.end(data);
  });
}

async function ensureServer() {
  try {
    return await call("GET", "/status");
  } catch (error) {
    if (error.code !== "ECONNREFUSED") throw error;
  }
  const config = vscode.workspace.getConfiguration("vorlesen");
  const log = fs.openSync(LOG, "a");
  let failure;
  const child = spawn(
    expand(config.get("uvPath")),
    ["run", "--project", expand(config.get("serverDir")), "--no-dev", "vorlesen-server"],
    { detached: true, stdio: ["ignore", log, log] }
  );
  child.on("error", (error) => (failure = error.message));
  child.on("exit", (code) => (failure = `Server beendet (Code ${code})`));
  child.unref();
  fs.closeSync(log);
  for (let i = 0; i < 120; i++) {
    await sleep(500);
    try {
      return await call("GET", "/status");
    } catch {
      if (failure) break;
    }
  }
  throw new Error(`${failure || "Server startet nicht"}. Protokoll: ${LOG}`);
}

// Titles of the Claude Code tabs in sight: the focused one, otherwise those shown in any editor group.
function openClaudeTabs() {
  const isClaude = (tab) =>
    tab?.input instanceof vscode.TabInputWebview && tab.input.viewType.includes("claudeVSCodePanel");
  const { activeTabGroup, all } = vscode.window.tabGroups;
  if (isClaude(activeTabGroup.activeTab)) return [activeTabGroup.activeTab.label];
  return all.map((group) => group.activeTab).filter(isClaude).map((tab) => tab.label);
}

// Returns null if the user closes the selection.
async function readLastAnswer() {
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!folder) throw new Error("Kein Ordner geöffnet");
  const tabs = openClaudeTabs();
  const chats = candidates(projectDir(folder), tabs)
    .map((file) => {
      const log = fs.readFileSync(file, "utf8");
      const answer = lastAnswer(log);
      return answer && { label: sessionTitle(log) || "Chat ohne Titel", answer, time: fs.statSync(file).mtime };
    })
    .filter(Boolean);
  if (!chats.length) {
    throw new Error(
      tabs.length ? `Keine Antwort im Chat zum Tab „${tabs[0]}“ gefunden` : "Keine Claude-Antwort für diesen Ordner gefunden"
    );
  }
  if (chats.length === 1) return chats[0].answer;
  // The tab only shows the start of the title, so the user has to say which chat is meant.
  const picked = await vscode.window.showQuickPick(
    chats.map((chat) => ({
      ...chat,
      description: `zuletzt ${chat.time.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}`,
      detail: chat.answer.replace(/[*#`\s]+/g, " ").trim().slice(0, 120),
    })),
    { placeHolder: "Mehrere Chats passen zu diesem Tab. Welche Antwort vorlesen?" }
  );
  return picked ? picked.answer : null;
}

const SPEEDS = [0.8, 0.9, 1, 1.15, 1.3, 1.5];
const label = (speed) => `${String(speed).replace(".", ",")}×`;
const currentSpeed = () => {
  const speed = Number(vscode.workspace.getConfiguration("vorlesen").get("speed"));
  return Number.isFinite(speed) ? Math.min(1.5, Math.max(0.5, speed)) : 1;
};

function speedButton(context) {
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 999);
  item.command = "vorlesen.speed";
  const update = () => (item.text = label(currentSpeed()));
  const choose = async () => {
    const picked = await vscode.window.showQuickPick(
      SPEEDS.map((speed) => ({ label: label(speed), speed })),
      { placeHolder: `Tempo beim Vorlesen (jetzt ${label(currentSpeed())}), gilt ab dem nächsten Vorlesen` }
    );
    if (!picked) return;
    await vscode.workspace.getConfiguration("vorlesen").update("speed", picked.speed, vscode.ConfigurationTarget.Global);
  };
  item.tooltip = "Tempo beim Vorlesen ändern";
  update();
  item.show();
  context.subscriptions.push(
    item,
    vscode.commands.registerCommand("vorlesen.speed", choose),
    vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration("vorlesen.speed") && update())
  );
}

function activate(context) {
  speedButton(context);
  const button = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 1000);
  button.command = "vorlesen.toggle";
  let busy = false; // a start or playback is under way: the button means "stop"
  let run = 0;

  const skip = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 999.5);
  Object.assign(skip, {
    command: "vorlesen.skip",
    text: "$(debug-step-over) Weiter",
    tooltip: "Zum nächsten Absatz oder hinter die Tabelle springen (Ctrl+Option+N)",
  });

  const show = (text, tooltip) => Object.assign(button, { text, tooltip });
  const idle = () => {
    busy = false;
    skip.hide();
    show("$(unmute) Vorlesen", "Letzte Claude-Antwort vorlesen (Ctrl+Option+V)");
  };

  async function toggle() {
    const mine = ++run;
    try {
      if (busy) {
        idle();
        await call("POST", "/stop");
        return;
      }
      const text = await readLastAnswer();
      if (text === null || mine !== run) return;
      busy = true;
      show("$(loading~spin) Vorlesen", "Lädt. Klick bricht ab.");
      await ensureServer();
      if (mine !== run) return;
      const { ok } = await call("POST", "/speak", { text, speed: currentSpeed() });
      if (!ok) throw new Error("In der Antwort gibt es nichts vorzulesen");
      while (mine === run) {
        await sleep(400);
        const status = await call("GET", "/status");
        if (mine !== run) return;
        if (status.error) throw new Error(status.error);
        if (status.state === "idle") break;
        if (status.state === "speaking") {
          show("$(debug-stop) Stopp", "Vorlesen stoppen");
          skip.show();
        }
      }
      idle();
    } catch (error) {
      if (mine !== run) return;
      idle();
      vscode.window.showWarningMessage(`Vorlesen: ${error.message}`);
    }
  }

  const skipAhead = () =>
    busy && call("POST", "/skip").catch((error) => vscode.window.showWarningMessage(`Vorlesen: ${error.message}`));

  idle();
  button.show();
  context.subscriptions.push(
    button,
    skip,
    vscode.commands.registerCommand("vorlesen.toggle", toggle),
    vscode.commands.registerCommand("vorlesen.skip", skipAhead)
  );
}

module.exports = { activate };
