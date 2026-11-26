const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createWatcher, createQueue, announce } = require("../auto");

const SINCE = Date.parse("2026-11-26T12:00:00Z");
const at = (minute) => new Date(SINCE + minute * 60000).toISOString();
const entry = (type, content) => JSON.stringify({ type, message: { content } });
const answer = (id, text, minute, stop = "end_turn", entrypoint = "claude-vscode") =>
  JSON.stringify({
    type: "assistant",
    requestId: id,
    timestamp: at(minute),
    entrypoint,
    message: { content: [{ type: "text", text }], stop_reason: stop },
  });
const title = (name) => JSON.stringify({ type: "ai-title", aiTitle: name });

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vorlesen-auto-"));
  let clock = 1000;
  const write = (name, ...lines) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, lines.join("\n"));
    clock += 1;
    fs.utimesSync(file, clock, clock);
    return file;
  };
  return { dir, write, poll: createWatcher(dir, SINCE) };
}

test("reports a finished answer exactly once, with its chat title", () => {
  const { dir, write, poll } = setup();
  const file = write("a.jsonl", title("Chat A"), answer("r1", "fertig", 1));
  assert.deepStrictEqual(poll(), [{ file, title: "Chat A", text: "fertig" }]);
  assert.deepStrictEqual(poll(), []);
  write("a.jsonl", title("Chat A"), answer("r1", "fertig", 1), entry("system", []));
  assert.deepStrictEqual(poll(), []);
  fs.rmSync(dir, { recursive: true });
});

test("ignores old answers, interim messages and background sessions", () => {
  const { dir, write, poll } = setup();
  write("old.jsonl", answer("r1", "alt", -5));
  write("busy.jsonl", answer("r2", "ich schaue nach", 1, "tool_use"));
  write("bot.jsonl", answer("r3", "intern", 1, "end_turn", "sdk-cli"));
  assert.deepStrictEqual(poll(), []);
  write("busy.jsonl", answer("r2", "ich schaue nach", 1, "tool_use"), answer("r4", "Ergebnis", 2));
  assert.deepStrictEqual(poll().map((a) => a.text), ["Ergebnis"]);
  fs.rmSync(dir, { recursive: true });
});

test("the follow-up of a stop hook is not reported again", () => {
  const { dir, write, poll } = setup();
  const main = [answer("r1", "Antwort", 1)];
  write("a.jsonl", ...main);
  assert.strictEqual(poll().length, 1);
  const hook = JSON.stringify({ type: "user", isMeta: true, message: { content: "Stop hook feedback:\nBoard" } });
  write("a.jsonl", ...main, hook, answer("r2", "Board aktualisiert", 2));
  assert.deepStrictEqual(poll(), []);
  fs.rmSync(dir, { recursive: true });
});

test("a missing folder is not an error", () => {
  assert.deepStrictEqual(createWatcher("/nope/nope", SINCE)(), []);
});

function queueSetup() {
  const started = [];
  const state = { busy: false };
  const queue = createQueue(
    () => state.busy,
    (text) => {
      state.busy = true;
      started.push(text);
    }
  );
  const finishReading = () => {
    state.busy = false;
    queue.next();
  };
  return { queue, started, state, finishReading };
}

test("a new answer waits until the current reading has finished", () => {
  const { queue, started, finishReading } = queueSetup();
  queue.add("eins");
  queue.add("zwei");
  queue.add("drei");
  assert.deepStrictEqual(started, ["eins"]);
  finishReading();
  assert.deepStrictEqual(started, ["eins", "zwei"]);
  finishReading();
  finishReading();
  assert.deepStrictEqual(started, ["eins", "zwei", "drei"]);
});

test("stopping forgets the waiting answers", () => {
  const { queue, started, finishReading } = queueSetup();
  queue.add("eins");
  queue.add("zwei");
  queue.clear();
  finishReading();
  assert.deepStrictEqual(started, ["eins"]);
});

test("the open chat is read, another chat is only announced", () => {
  const answer = { file: "/a.jsonl", title: "Teststrategie", text: "Langer Text" };
  assert.deepStrictEqual(announce(answer, ["/a.jsonl"]), { spoken: "Langer Text", notice: null });
  assert.deepStrictEqual(announce(answer, ["/b.jsonl"]), {
    spoken: "Ein anderer Chat ist fertig: Teststrategie.",
    notice: "Ein anderer Chat ist fertig: „Teststrategie“",
  });
});
