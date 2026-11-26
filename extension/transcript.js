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

const SAME_PERIOD = 12 * 3600 * 1000;

// Chats that may be the one on screen, newest first. `labels`: titles of the Claude tabs the user is looking at.
// Without a usable label, only the newest chat. A shortened label can fit several chats (a fork, for example).
function candidates(dir, labels) {
  const files = transcripts(dir);
  const wanted = labels.filter((label) => label !== "Claude Code");
  if (!wanted.length) return files.slice(0, 1);
  const matches = files.filter((file) => {
    const title = sessionTitle(fs.readFileSync(file, "utf8"));
    return wanted.some((label) => matchesTab(title, label));
  });
  const time = (file) => fs.statSync(file).mtimeMs;
  return matches.filter((file) => time(matches[0]) - time(file) <= SAME_PERIOD);
}

// The last text message of the latest turn. If a stop hook then made Claude continue (e.g. "update the board"),
// that follow-up is housekeeping: keep the message the user is actually reading.
function lastAnswer(log) {
  let texts = [];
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
  }
  return texts.length ? texts.join("\n\n") : null;
}

module.exports = { projectDir, candidates, sessionTitle, matchesTab, lastAnswer };
