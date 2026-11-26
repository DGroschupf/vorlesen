// Notice when a chat has finished a new answer.
const fs = require("fs");
const { transcripts, sessionTitle, latestAnswer } = require("./transcript");

// Returns a function that lists the answers finished since the last call (and after `since`).
function createWatcher(dir, since = Date.now()) {
  const changed = new Map(); // file -> modification time at the last look
  const reported = new Map(); // file -> request id of the answer already passed on
  return () => {
    const finished = [];
    for (const file of transcripts(dir)) {
      const modified = fs.statSync(file).mtimeMs;
      if (modified === changed.get(file)) continue;
      changed.set(file, modified);
      const log = fs.readFileSync(file, "utf8");
      const answer = latestAnswer(log);
      if (!answer?.finished || !(answer.time > since) || answer.entrypoint?.startsWith("sdk")) continue;
      if (reported.get(file) === answer.requestId) continue;
      reported.set(file, answer.requestId);
      finished.push({ file, title: sessionTitle(log) || "Chat ohne Titel", text: answer.text });
    }
    return finished;
  };
}

// Answers that arrive during a reading wait for their turn instead of talking over it.
function createQueue(isBusy, start) {
  let waiting = [];
  return {
    add: (text) => (isBusy() ? waiting.push(text) : start(text)),
    next: () => waiting.length && start(waiting.shift()),
    clear: () => (waiting = []),
  };
}

// What to do with a finished answer: read it if its chat is on screen, otherwise just say which chat is done.
function announce(answer, openFiles) {
  if (openFiles.includes(answer.file)) return { spoken: answer.text, notice: null };
  return {
    spoken: `Ein anderer Chat ist fertig: ${answer.title}.`,
    notice: `Ein anderer Chat ist fertig: „${answer.title}“`,
  };
}

module.exports = { createWatcher, createQueue, announce };
