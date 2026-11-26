// Read the last answer from Claude Code's chat log (~/.claude/projects/<folder>/<session>.jsonl).
const fs = require("fs");
const os = require("os");
const path = require("path");

function projectDir(workspace, home = os.homedir()) {
  return path.join(home, ".claude", "projects", workspace.replace(/[^a-zA-Z0-9]/g, "-"));
}

function newestTranscript(dir) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  const files = names
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => path.join(dir, name))
    .map((file) => ({ file, time: fs.statSync(file).mtimeMs }))
    .sort((a, b) => b.time - a.time);
  return files.length ? files[0].file : null;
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

module.exports = { projectDir, newestTranscript, lastAnswer };
