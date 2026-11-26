// Read the last answer from Claude Code's chat log (~/.claude/projects/<folder>/<session>.jsonl).
const fs = require("fs");
const os = require("os");
const path = require("path");

function projectDir(workspace, home = os.homedir()) {
  return path.join(home, ".claude", "projects", workspace.replace(/[^a-zA-Z0-9]/g, "-"));
}

function transcripts(dir) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return names
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => path.join(dir, name))
    .map((file) => ({ file, time: fs.statSync(file).mtimeMs }))
    .sort((a, b) => b.time - a.time)
    .map(({ file }) => file);
}

function sessionTitle(log) {
  const titles = {};
  for (const line of log.split("\n")) {
    if (!line.includes('-title"') && !line.includes('"summary"')) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.type === "custom-title") titles.custom = entry.customTitle;
    if (entry.type === "ai-title") titles.ai = entry.aiTitle;
    if (entry.type === "summary") titles.summary = entry.summary;
  }
  return titles.custom || titles.ai || titles.summary || null;
}

// Claude Code cuts tab labels after 24 characters and appends "…".
function matchesTab(title, label) {
  if (!title) return false;
  const clean = (text) => text.replace(/\s+/g, " ").trim();
  return label.endsWith("…") ? clean(title).startsWith(clean(label.slice(0, -1))) : clean(title) === clean(label);
}

// When the user last typed into this chat. Hooks and other background writes do not count.
function lastTyped(log) {
  let latest = "";
  for (const line of log.split("\n")) {
    if (!line.includes('"human"')) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.type === "user" && entry.origin?.kind === "human" && entry.timestamp > latest) latest = entry.timestamp;
  }
  return latest;
}

// Chats that may be the one on screen, most likely first. `labels`: titles of the Claude tabs the user is looking at.
// Without a usable label, only the newest chat. A shortened label can fit several chats (a fork, for example):
// then the one the user typed into last wins.
function candidates(dir, labels) {
  const files = transcripts(dir);
  const wanted = labels.filter((label) => label !== "Claude Code");
  if (!wanted.length) return files.slice(0, 1);
  return files
    .map((file) => ({ file, log: fs.readFileSync(file, "utf8") }))
    .filter(({ log }) => {
      const title = sessionTitle(log);
      return wanted.some((label) => matchesTab(title, label));
    })
    .map(({ file, log }) => ({ file, typed: lastTyped(log) }))
    .sort((a, b) => b.typed.localeCompare(a.typed))
    .map(({ file }) => file);
}

// The last text message of the latest turn. If a stop hook then made Claude continue (e.g. "update the board"),
// that follow-up is housekeeping: keep the message the user is actually reading.
function latestAnswer(log) {
  let texts = [];
  let meta = {};
  let requestId;
  let answeredThisTurn = false;
  let followUp = false;
  for (const line of log.split("\n")) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue; // empty or half-written line
    }
    if (entry.isSidechain) continue;
    const content = entry.message?.content;
    if (entry.type === "user") {
      const toolResult = Array.isArray(content) && content.some((c) => c.type === "tool_result");
      if (entry.isMeta) {
        if (String(content?.[0]?.text ?? content).startsWith("Stop hook feedback")) followUp = answeredThisTurn;
      } else if (!toolResult) {
        answeredThisTurn = followUp = false;
        requestId = undefined;
      }
      continue;
    }
    if (entry.type !== "assistant" || followUp || !Array.isArray(content)) continue;
    const found = content.filter((c) => c.type === "text" && c.text.trim()).map((c) => c.text);
    if (!found.length) continue;
    if (!answeredThisTurn || entry.requestId !== requestId) texts = [];
    requestId = entry.requestId;
    answeredThisTurn = true;
    texts.push(...found);
    meta = {
      requestId,
      finished: entry.message.stop_reason === "end_turn",
      time: Date.parse(entry.timestamp),
      entrypoint: entry.entrypoint,
    };
  }
  return texts.length ? { ...meta, text: texts.join("\n\n") } : null;
}

const lastAnswer = (log) => latestAnswer(log)?.text ?? null;

module.exports = { projectDir, transcripts, candidates, sessionTitle, latestAnswer, matchesTab, lastAnswer };
