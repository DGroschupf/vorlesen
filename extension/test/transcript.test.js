const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { projectDir, lastAnswer, newestTranscript } = require("../transcript");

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

test("newest transcript wins, missing folder gives null", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vorlesen-"));
  for (const [name, time] of [["a.jsonl", 100], ["b.jsonl", 200], ["c.txt", 300]]) {
    fs.writeFileSync(path.join(dir, name), "");
    fs.utimesSync(path.join(dir, name), time, time);
  }
  assert.strictEqual(newestTranscript(dir), path.join(dir, "b.jsonl"));
  assert.strictEqual(newestTranscript(path.join(dir, "nope")), null);
  fs.rmSync(dir, { recursive: true });
});
