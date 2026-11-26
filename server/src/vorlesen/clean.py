"""Turn a Markdown chat answer into text that is pleasant to listen to."""

import re

SOURCES = re.compile(r"^\W*(Quellen|Sources)\s*:\W*$", re.IGNORECASE | re.MULTILINE)
FENCE = re.compile(r"^[ \t]*(```|~~~)[ \t]*([\w+-]*)[^\n]*\n?(.*?)(?:^[ \t]*\1[^\n]*$|\Z)", re.M | re.S)
SHELLS = {"bash", "sh", "zsh", "shell", "console"}
COMMAND = re.compile(
    r"^(\$ |(git|gh|npm|npx|node|uv|pip|python3?|cd|ls|rm|cp|mv|cat|curl|brew|code|ollama|wrangler|pkill|afplay)\s)"
    r"|(^|\s)--?[A-Za-z][\w-]*(\s|=|$)|&&|\s\|\s"
)
# Short hex words with letters and digits are commit ids.
HASH = re.compile(r"\(?\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b\)?")
EMOJI = re.compile("[\U0001f000-\U0001faff☀-➿️‍⬀-⯿]")
# Table cells that only point somewhere: pull request, version, "nothing".
REFERENCES = re.compile(r"((#\d+|v\d+|[-–—])([\s,;/+]+|$))*")


def _block_hint(match: re.Match) -> str:
    language, body = match[2].lower(), match[3].strip()
    is_command = language in SHELLS or (not language and COMMAND.search(body))
    return "Befehl im Chat.\n" if is_command else "Code im Chat.\n"


def _inline_code(match: re.Match) -> str:
    code = match[1].strip()
    if COMMAND.search(code):
        return "Befehl im Chat"
    # Paths are unbearable to listen to: keep only the file name.
    if "/" in code and " " not in code:
        return code.rstrip("/").rsplit("/", 1)[-1]
    return code


def _sentence(text: str) -> str:
    return text if text[-1] in ".!?:;,…" else text + "."


def _cells(line: str) -> list[str]:
    return [cell.strip().replace("\\|", "|") for cell in re.split(r"(?<!\\)\|", line.strip().strip("|"))]


def _table(lines: list[str]) -> str:
    header, rows = _cells(lines[0]), [_cells(line) for line in lines[2:]]
    spoken = [f"Tabelle, {len(rows)} {'Zeile' if len(rows) == 1 else 'Zeilen'}."]
    for row in rows:
        for column, cell in enumerate(row):
            if REFERENCES.fullmatch(cell):
                continue
            name = header[column] if column and column < len(header) else ""
            spoken.append(_sentence(f"{name}: {cell}" if name else cell))
    return " ".join(spoken)


def _is_separator(line: str) -> bool:
    return "-" in line and re.fullmatch(r"\|[\s:|-]+", line) is not None


def clean(markdown: str) -> str:
    return " ".join(sections(markdown))


def sections(markdown: str) -> list[str]:
    """The text to speak, one entry per paragraph or table, so the listener can skip ahead."""
    text = FENCE.sub(_block_hint, markdown)
    text = SOURCES.split(text)[0]
    text = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"<?https?://[^\s>)]+>?", "", text)
    text = HASH.sub("", text.replace("`", "\x00")).replace("\x00", "`")
    text = re.sub(r"`([^`\n]*)`", _inline_code, text)
    text = text.replace("`", "").replace("*", "")
    text = text.replace("✅", "ja").replace("✓", "ja").replace("❌", "nein").replace("✗", "nein")
    text = EMOJI.sub("", text.replace("→", " nach "))

    lines = [line.strip() for line in text.splitlines()]
    found: list[str] = []
    spoken: list[str] = []
    only_headings = True  # a heading belongs to what follows it

    def close(force: bool = False):
        nonlocal only_headings
        if spoken and (force or not only_headings):
            # Removing hashes and emojis can leave gaps before punctuation.
            found.append(re.sub(r"\s+([.,;:!?])(?=\s|$)", r"\1", " ".join(" ".join(spoken).split())))
            spoken.clear()
            only_headings = True

    index = 0
    while index < len(lines):
        line = lines[index]
        if line.startswith("|") and index + 1 < len(lines) and _is_separator(lines[index + 1]):
            end = index
            while end < len(lines) and lines[end].startswith("|"):
                end += 1
            close()
            spoken.append(_table(lines[index:end]))
            close(force=True)
            index = end
            continue
        index += 1
        if not line or re.fullmatch(r"[-_=]{3,}", line):
            close()
            continue
        heading = re.match(r"#{1,6}\s", line) is not None
        if heading:
            close()
        line = re.sub(r"^(#{1,6}\s+|>\s*|[-+]\s+)+", "", line)
        if line:
            spoken.append(_sentence(line))
            only_headings = only_headings and heading
    close(force=True)
    return found


def chunks(text: str, limit: int = 300) -> list[str]:
    """Group sentences into pieces of at most `limit` characters."""
    pieces: list[str] = []
    # "2. Unten" is a list number, not the end of a sentence.
    for sentence in re.split(r"(?<=[.!?…])(?<!\b\d\.)(?<!\b\d\d\.)\s+", text.strip()):
        words = sentence.split() if len(sentence) > limit else [sentence]
        for word in words:
            if not word:
                continue
            if pieces and len(pieces[-1]) + 1 + len(word) <= limit:
                pieces[-1] += " " + word
            else:
                pieces.append(word)
    return pieces
