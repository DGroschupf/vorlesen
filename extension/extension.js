const vscode = require("vscode");
const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { projectDir, candidates, lastAnswer } = require("./transcript");
const { createWatcher, createQueue, announce } = require("./auto");

const PORT = 8791;
const WATCH_MS = 1000;
const SHORTCUTS = [
  "Vorlesen, Pause, Fortsetzen: Ctrl + Option + V",
  "Stopp (abbrechen): Ctrl + Option + S",
  "Weiter (Absatz oder Tabelle überspringen): Ctrl + Option + N",
].join("\n");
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

const workspaceFolder = () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

function readLastAnswer() {
  const folder = workspaceFolder();
  if (!folder) throw new Error("Kein Ordner geöffnet");
  const tabs = openClaudeTabs();
  for (const file of candidates(projectDir(folder), tabs)) {
    const answer = lastAnswer(fs.readFileSync(file, "utf8"));
    if (answer) return answer;
  }
  throw new Error(
    tabs.length ? `Keine Antwort im Chat zum Tab „${tabs[0]}“ gefunden` : "Keine Claude-Antwort für diesen Ordner gefunden"
  );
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

// "Auto": read each finished answer of the chat on screen, only announce those of other chats (spoken and shown).
function autoMode(context, read) {
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 998);
  item.command = "vorlesen.auto";
  let timer;

  const check = (poll, dir) => {
    const finished = poll();
    if (!finished.length) return;
    const open = openClaudeTabs().map((label) => candidates(dir, [label])[0]);
    for (const answer of finished) {
      const { spoken, notice } = announce(answer, open);
      if (notice) vscode.window.showInformationMessage(notice);
      read(spoken);
    }
  };

  const apply = (on) => {
    clearInterval(timer);
    const folder = workspaceFolder();
    if (on && folder) {
      const dir = projectDir(folder);
      const poll = createWatcher(dir);
      timer = setInterval(() => {
        try {
          check(poll, dir);
        } catch (error) {
          console.error("Vorlesen (Auto):", error);
        }
      }, WATCH_MS);
    }
    item.text = on ? "$(sync) Auto: an" : "Auto: aus";
    item.tooltip = `Fertige Antworten des offenen Chats automatisch vorlesen: ${on ? "an" : "aus"} (Ctrl + Option + A)`;
  };

  const toggle = async () => {
    const on = !context.workspaceState.get("auto");
    await context.workspaceState.update("auto", on);
    apply(on);
  };

  apply(Boolean(context.workspaceState.get("auto")));
  item.show();
  context.subscriptions.push(item, vscode.commands.registerCommand("vorlesen.auto", toggle), {
    dispose: () => clearInterval(timer),
  });
}

function activate(context) {
  speedButton(context);
  const button = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 1000);
  button.command = "vorlesen.toggle";
  let busy = false; // a start or playback is under way
  let playing; // "speaking" or "paused" once there is sound, undefined while loading
  let run = 0;

  const skip = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 999.5);
  Object.assign(skip, {
    command: "vorlesen.skip",
    text: "$(debug-step-over) Weiter",
    tooltip: SHORTCUTS,
  });

  const stopButton = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 999.7);
  Object.assign(stopButton, { command: "vorlesen.stop", text: "$(debug-stop) Stopp", tooltip: SHORTCUTS });

  const show = (text, hint) => Object.assign(button, { text, tooltip: `${hint}\n\n${SHORTCUTS}` });
  const idle = () => {
    busy = false;
    playing = undefined;
    stopButton.hide();
    skip.hide();
    show("$(unmute) Vorlesen", "Letzte Claude-Antwort vorlesen");
  };

  const queue = createQueue(
    () => busy,
    (text) => read(() => text)
  );

  const stop = () => {
    queue.clear();
    run++;
    idle();
    return call("POST", "/stop");
  };

  const showPlaying = (state) => {
    playing = state;
    if (state === "paused") show("$(play) Fortsetzen", "An derselben Stelle weiterlesen");
    else show("$(debug-pause) Pause", "Vorlesen anhalten");
    stopButton.show();
    skip.show();
  };

  // Read `getText()` aloud, replacing whatever is being read.
  async function read(getText) {
    const mine = ++run;
    try {
      const text = getText();
      busy = true;
      playing = undefined;
      skip.hide();
      show("$(loading~spin) Vorlesen", "Lädt. Klick bricht ab.");
      stopButton.show();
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
        if (status.state === "speaking" || status.state === "paused") showPlaying(status.state);
      }
      idle();
      queue.next();
    } catch (error) {
      if (mine !== run) return;
      const expired = playing === "paused" && error.code === "ECONNREFUSED";
      queue.clear();
      idle();
      // A pause of more than ten minutes ends the server and with it the position.
      if (expired) return;
      vscode.window.showWarningMessage(`Vorlesen: ${error.message}`);
    }
  }

  const warn = (error) => vscode.window.showWarningMessage(`Vorlesen: ${error.message}`);
  const abort = () => busy && stop().catch(warn);
  const skipAhead = () => busy && call("POST", "/skip").catch(warn);

  // The main button: start, then pause and resume. While still loading it cancels.
  async function toggle() {
    if (!busy) return read(readLastAnswer);
    if (!playing) return abort();
    const pause = playing === "speaking";
    try {
      await call("POST", pause ? "/pause" : "/resume");
      if (busy) showPlaying(pause ? "paused" : "speaking");
    } catch (error) {
      warn(error);
    }
  }

  idle();
  button.show();
  autoMode(context, queue.add);
  context.subscriptions.push(
    button,
    skip,
    stopButton,
    vscode.commands.registerCommand("vorlesen.toggle", toggle),
    vscode.commands.registerCommand("vorlesen.stop", abort),
    vscode.commands.registerCommand("vorlesen.skip", skipAhead)
  );
}

module.exports = { activate };
