// Runs the extension against a stand-in for VS Code, so missing code fails here and not on the user's screen.
const test = require("node:test");
const assert = require("node:assert");
const Module = require("module");

test("activates, shows both buttons and offers the speeds", async () => {
  const items = [];
  const commands = {};
  let offered;
  const vscode = {
    StatusBarAlignment: { Right: 2 },
    window: {
      createStatusBarItem: () => items[items.push({ show() {}, hide() {} }) - 1],
      showQuickPick: async (choices) => void (offered = choices),
    },
    workspace: { getConfiguration: () => ({ get: () => 1.15 }), onDidChangeConfiguration: () => ({}) },
    commands: { registerCommand: (name, run) => (commands[name] = run) },
  };
  const load = Module._load;
  Module._load = (request, ...rest) => (request === "vscode" ? vscode : load(request, ...rest));
  try {
    require("../extension").activate({ subscriptions: [] });
    await commands["vorlesen.speed"]();
  } finally {
    Module._load = load;
  }
  assert.deepStrictEqual(items.map((item) => item.text).sort(), ["$(debug-step-over) Weiter", "$(unmute) Vorlesen", "1,15×"]);
  for (const item of items.filter((item) => !item.text.endsWith("×"))) {
    assert.match(item.tooltip, /Ctrl \+ Option \+ V/);
    assert.match(item.tooltip, /Ctrl \+ Option \+ N/);
  }
  assert.ok(offered.some((choice) => choice.label === "1,5×"));
  assert.ok(commands["vorlesen.toggle"] && commands["vorlesen.skip"]);
});
