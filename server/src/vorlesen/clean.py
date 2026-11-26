"""Turn a Markdown chat answer into text that is pleasant to listen to."""

import re

SOURCES = re.compile(r"^\W*(Quellen|Sources)\s*:\W*$", re.IGNORECASE | re.MULTILINE)


def clean(markdown: str) -> str:
    text = re.sub(r"^[ \t]*(```|~~~).*?(^[ \t]*\1[^\n]*$|\Z)", "", markdown, flags=re.M | re.S)
    text = SOURCES.split(text)[0]
    text = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"<?https?://[^\s>)]+>?", "", text)
    # Paths are unbearable to listen to: keep only the file name.
    text = re.sub(r"`(?:[^`\s]*/)([^`\s/]+)/?`", r"\1", text)
    text = text.replace("`", "").replace("*", "")

    lines = []
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("|") or re.fullmatch(r"[-_=]{3,}", line):
            continue
        line = re.sub(r"^(#{1,6}\s+|>\s*|[-+]\s+)+", "", line)
        line = " ".join(line.split())
        if line:
            lines.append(line if line[-1] in ".!?:;,…" else line + ".")
    return " ".join(lines)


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
