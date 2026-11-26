const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { projectDir, lastAnswer, pickTranscript, sessionTitle, matchesTab } = require("../transcript");

const line = (type, requestId, content, extra = {}) =>
  JSON.stringify({ type, requestId, message: { content }, ...extra });
const text = (t) => [{ type: "text", text: t }];

test("project folder name replaces every non-alphanumeric character", () => {
  assert.strictEqual(projectDir("/Users/a/dev/my_app.x", "/h"), "/h/.claude/projects/-Users-a-dev-my-app-x");
});

test("takes the text of the last answer only", () => {
  const log = [
    line("assistant", "r1", text("alt")),
    line("assistant", "r2", [{ type: "thinking", thinking: "x" }]),
    line("assistant", "r2", text("neu 1")),
    line("assistant", "r2", text("neu 2")),
    line("assistant", "r3", [{ type: "tool_use" }]),
    line("user", undefined, "danke"),
    line("assistant", "s", text("subagent"), { isSidechain: true }),
    "{half written",
  ].join("\n");
  assert.strictEqual(lastAnswer(log), "neu 1\n\nneu 2");
});

test("no answer yet", () => {
  assert.strictEqual(lastAnswer(""), null);
});

function folder(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vorlesen-"));
  for (const [name, time, content] of files) {
    fs.writeFileSync(path.join(dir, name), content || "");
    fs.utimesSync(path.join(dir, name), time, time);
  }
  return dir;
}
const titled = (type, key, title) => JSON.stringify({ type, [key]: title });

test("title: a renamed chat wins over the generated name, latest entry counts", () => {
  const log = [
    titled("custom-title", "customTitle", "Mein Name"),
    titled("ai-title", "aiTitle", "alt"),
    titled("ai-title", "aiTitle", "neu"),
  ];
  assert.strictEqual(sessionTitle(log.join("\n")), "Mein Name");
  assert.strictEqual(sessionTitle(log.slice(1).join("\n")), "neu");
  assert.strictEqual(sessionTitle(""), null);
});

test("tab labels are shortened by Claude Code", () => {
  assert.ok(matchesTab("PRs #52–#54 und Observer", "PRs #52–#54 und Observer"));
  assert.ok(matchesTab("VS Code Extension für Sprachausgabe", "VS Code Extension für Sp…"));
  assert.ok(!matchesTab("VS Code Theme", "VS Code Extension für Sp…"));
  assert.ok(!matchesTab(null, "Plan"));
});

test("the chat of the open tab wins over the newest one", () => {
  const dir = folder([
    ["a.jsonl", 100, titled("ai-title", "aiTitle", "Offener Chat")],
    ["b.jsonl", 200, titled("ai-title", "aiTitle", "Anderer Chat")],
    ["c.txt", 300],
  ]);
  const pick = (labels) => pickTranscript(dir, labels);
  assert.strictEqual(pick(["Offener Chat"]), path.join(dir, "a.jsonl"));
  assert.strictEqual(pick([]), path.join(dir, "b.jsonl"));
  assert.strictEqual(pick(["Claude Code"]), path.join(dir, "b.jsonl")); // brand-new tab without a title
  assert.strictEqual(pick(["Unbekannt"]), null); // better nothing than the wrong chat
  fs.rmSync(dir, { recursive: true });
});

test("missing folder gives null", () => {
  assert.strictEqual(pickTranscript("/nope/nope", []), null);
});
