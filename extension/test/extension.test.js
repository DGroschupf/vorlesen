// Runs the extension against a stand-in for VS Code, so missing code fails here and not on the user's screen.
const test = require("node:test");
const assert = require("node:assert");
const Module = require("module");

function start(stored = {}) {
  const items = [];
  const commands = {};
  const state = { ...stored };
  const subscriptions = [];
  const seen = {};
  const vscode = {
    StatusBarAlignment: { Right: 2 },
    window: {
      createStatusBarItem: () => items[items.push({ show() {}, hide() {} }) - 1],
      showQuickPick: async (choices) => void (seen.offered = choices),
      showWarningMessage: () => {},
    },
    workspace: { getConfiguration: () => ({ get: () => 1.15 }), onDidChangeConfiguration: () => ({}) },
    commands: { registerCommand: (name, run) => (commands[name] = run) },
  };
  const load = Module._load;
  Module._load = (request, ...rest) => (request === "vscode" ? vscode : load(request, ...rest));
  try {
    delete require.cache[require.resolve("../extension")]; // each start gets its own stand-in
    require("../extension").activate({
      subscriptions,
      workspaceState: { get: (key) => state[key], update: async (key, value) => void (state[key] = value) },
    });
  } finally {
    Module._load = load;
  }
  const stop = () => subscriptions.forEach((s) => s?.dispose?.());
  return { items, commands, state, seen, stop };
}

const texts = (items) => items.map((item) => item.text).sort();

test("activates, shows the buttons and offers the speeds", async () => {
  const { items, commands, seen, stop } = start();
  await commands["vorlesen.speed"]();
  assert.deepStrictEqual(texts(items), ["$(debug-step-over) Weiter", "$(debug-stop) Stopp", "$(unmute) Vorlesen", "1,15×", "Auto: aus"]);
  for (const item of items.filter((item) => /Weiter|Vorlesen|Stopp/.test(item.text))) {
    assert.match(item.tooltip, /Ctrl \+ Option \+ V/);
    assert.match(item.tooltip, /Ctrl \+ Option \+ N/);
    assert.match(item.tooltip, /Ctrl \+ Option \+ S/);
  }
  assert.ok(seen.offered.some((choice) => choice.label === "1,5×"));
  assert.ok(commands["vorlesen.toggle"] && commands["vorlesen.skip"] && commands["vorlesen.stop"]);
  stop();
});

test("auto mode switches on and off and is remembered", async () => {
  const first = start();
  await first.commands["vorlesen.auto"]();
  assert.strictEqual(first.state.auto, true);
  assert.ok(texts(first.items).includes("$(sync) Auto: an"));
  await first.commands["vorlesen.auto"]();
  assert.strictEqual(first.state.auto, false);
  first.stop();
  const again = start({ auto: true });
  assert.ok(texts(again.items).includes("$(sync) Auto: an"));
  again.stop(); // must clear the timer, otherwise this test never ends
});
