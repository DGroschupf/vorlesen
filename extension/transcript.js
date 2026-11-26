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

// `labels`: titles of the Claude tabs the user is looking at. Without a usable one, take the newest chat.
function pickTranscript(dir, labels) {
  const files = transcripts(dir);
  const wanted = labels.filter((label) => label !== "Claude Code");
  if (!wanted.length) return files[0] || null;
  const matches = (file) => {
    const title = sessionTitle(fs.readFileSync(file, "utf8"));
    return wanted.some((label) => matchesTab(title, label));
  };
  return files.find(matches) || null;
}

function lastAnswer(log) {
  const lines = log.split("\n");
  const texts = [];
  let requestId;
  for (let i = lines.length - 1; i >= 0; i--) {
    let entry;
    try {
      entry = JSON.parse(lines[i]);
    } catch {
      continue; // empty or half-written line
    }
    if (entry.type !== "assistant" || entry.isSidechain || !Array.isArray(entry.message?.content)) continue;
    const found = entry.message.content.filter((c) => c.type === "text" && c.text.trim()).map((c) => c.text);
    if (!found.length) continue;
    if (texts.length && entry.requestId !== requestId) break;
    requestId = entry.requestId;
    texts.unshift(...found);
  }
  return texts.length ? texts.join("\n\n") : null;
}

module.exports = { projectDir, pickTranscript, sessionTitle, matchesTab, lastAnswer };
