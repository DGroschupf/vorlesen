const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { projectDir, lastAnswer, candidates, sessionTitle, matchesTab } = require("../transcript");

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

test("a follow-up forced by a stop hook does not replace the answer", () => {
  const hook = line("user", undefined, "Stop hook feedback:\nUpdate the board", { isMeta: true });
  const turn = [
    line("user", undefined, "Frage"),
    line("assistant", "r1", text("Zwischenstand")),
    line("assistant", "r2", text("die Antwort")),
    hook,
    line("assistant", "r3", [{ type: "tool_use" }]),
    line("user", undefined, [{ type: "tool_result" }]),
    line("assistant", "r4", text("Board aktualisiert")),
    hook,
    line("assistant", "r5", text("nichts zu tun")),
  ];
  assert.strictEqual(lastAnswer(turn.join("\n")), "die Antwort");
  // a new question: the next answer counts again, but until it arrives the old one stays
  const next = [...turn, line("user", undefined, text("Und jetzt?"))];
  assert.strictEqual(lastAnswer(next.join("\n")), "die Antwort");
  assert.strictEqual(lastAnswer([...next, line("assistant", "r6", text("neu"))].join("\n")), "neu");
});

test("a hook before any answer text hides nothing", () => {
  const log = [
    line("user", undefined, "Frage"),
    line("user", undefined, "Stop hook feedback:\nweiter", { isMeta: true }),
    line("assistant", "r1", text("spät")),
  ];
  assert.strictEqual(lastAnswer(log.join("\n")), "spät");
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
  const pick = (labels) => candidates(dir, labels)[0] || null;
  assert.strictEqual(pick(["Offener Chat"]), path.join(dir, "a.jsonl"));
  assert.strictEqual(pick([]), path.join(dir, "b.jsonl"));
  assert.strictEqual(pick(["Claude Code"]), path.join(dir, "b.jsonl")); // brand-new tab without a title
  assert.strictEqual(pick(["Unbekannt"]), null); // better nothing than the wrong chat
  fs.rmSync(dir, { recursive: true });
});

test("among chats sharing a shortened title, the one the user wrote in last comes first", () => {
  const chat = (title, ...entries) => [titled("ai-title", "aiTitle", title), ...entries].join("\n");
  const typed = (timestamp) => line("user", undefined, "x", { origin: { kind: "human" }, timestamp });
  const automatic = (timestamp) => line("user", undefined, "hook", { isMeta: true, timestamp });
  const dir = folder([
    // the fork was written to last (a hook), but the user typed in the original after that
    ["original.jsonl", 100, chat("VS Code Extension für Sprachausgabe", typed("2026-11-26T14:00:00Z"))],
    [
      "fork.jsonl",
      200,
      chat("VS Code Extension für Sprachausgabe (fork)", typed("2026-11-26T13:00:00Z"), automatic("2026-11-26T15:00:00Z")),
    ],
  ]);
  assert.deepStrictEqual(candidates(dir, ["VS Code Extension für Sp…"]), [
    path.join(dir, "original.jsonl"),
    path.join(dir, "fork.jsonl"),
  ]);
  fs.rmSync(dir, { recursive: true });
});

test("missing folder gives nothing", () => {
  assert.deepStrictEqual(candidates("/nope/nope", []), []);
});
