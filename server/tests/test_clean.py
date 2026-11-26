import pytest

from vorlesen.clean import chunks, clean, sections


def test_code_blocks_become_a_hint_even_unclosed():
    assert clean("Vorher.\n```bash\nrm x\n```\nNachher.") == "Vorher. Befehl im Chat. Nachher."
    assert clean("Vorher.\n```python\nx = 1\n```") == "Vorher. Code im Chat."
    assert clean("Vorher.\n```\ngit pull\n```") == "Vorher. Befehl im Chat."
    assert clean("Vorher.\n```\nx = 1") == "Vorher. Code im Chat."


def test_drops_urls_and_sources():
    text = "Fertig.\nSiehe https://example.com/x jetzt.\nQuellen:\n- [Doku](https://a.b)"
    assert clean(text) == "Fertig. Siehe jetzt."


def test_table_rows_become_sentences():
    table = """| Was | Warum | Geschafft | PR | Drin in |
|---|:---:|---|---|---|
| Judges nicht blockieren | Speichern war langsam. | ✅ | #54 | v1, v2 |
| Uhr zuckt nicht | beim Zuschauen entdeckt (#55) | ❌ | #56 | `v2` |"""
    assert clean(table) == (
        "Tabelle, 2 Zeilen. "
        "Judges nicht blockieren. Warum: Speichern war langsam. Geschafft: ja. "
        "Uhr zuckt nicht. Warum: beim Zuschauen entdeckt (#55). Geschafft: nein."
    )


def test_table_skips_empty_cells_and_handles_one_row():
    table = "| Datei | Zweck | Notiz |\n|--|--|--|\n| `a/b/server.py` | startet \\| stoppt | – |"
    assert clean(table) == "Tabelle, 1 Zeile. server.py. Zweck: startet | stoppt."


@pytest.mark.parametrize("command", ["git pull", "npm run check", "uv run pytest -q", "foo --force", "a && b"])
def test_inline_commands_become_a_hint(command):
    assert clean(f"Nutze `{command}` jetzt.") == "Nutze Befehl im Chat jetzt."


def test_inline_names_are_still_read():
    assert clean("Zweig `main`, Datei `server.py`, `./install.sh`, Taste `Option + Esc`.") == (
        "Zweig main, Datei server.py, install.sh, Taste Option + Esc."
    )


def test_drops_commit_hashes_and_emojis_and_speaks_arrows():
    assert clean("Commit `35b141e` ist da 🎉 (975a4c9). v1 → main.") == "Commit ist da. v1 nach main."
    assert clean("Das sind 1234567 Punkte, abgefeimt.") == "Das sind 1234567 Punkte, abgefeimt."


def test_keeps_link_label_and_shortens_paths():
    assert clean("In [server.py](src/server.py) und `/tmp/a/b/gen.py`.") == "In server.py und gen.py."


def test_strips_markdown_and_ends_lines_with_a_pause():
    assert clean("## Plan\n- **Erst** Tests\n- dann `Code`\n> Fertig!") == "Plan. Erst Tests. dann Code. Fertig!"


def test_keeps_underscores_in_names():
    assert clean("Branch dennis_main bleibt.") == "Branch dennis_main bleibt."


def test_chunks_split_at_sentences_and_respect_limit():
    parts = chunks("Eins zwei. Drei vier. Fünf sechs.", limit=22)
    assert parts == ["Eins zwei. Drei vier.", "Fünf sechs."]


def test_chunks_split_very_long_sentence_at_words():
    parts = chunks("wort " * 30, limit=20)
    assert all(len(p) <= 20 for p in parts)
    assert " ".join(parts).split() == ["wort"] * 30


def test_chunks_keep_a_list_number_with_its_item():
    parts = chunks("Erster Schritt. 2. Unten klicken.", limit=20)
    assert parts == ["Erster Schritt.", "2. Unten klicken."]


def test_sections_are_paragraphs_and_tables():
    answer = """Einleitung.

## Ergebnis

Erster Absatz
zweite Zeile.
| A | B |
|--|--|
| x | y |
Danach.

- eins
- zwei
"""
    assert sections(answer) == [
        "Einleitung.",
        "Ergebnis. Erster Absatz. zweite Zeile.",
        "Tabelle, 1 Zeile. x. B: y.",
        "Danach.",
        "eins. zwei.",
    ]


def test_sections_heading_stays_with_its_table():
    assert sections("## Plan\n\n| A |\n|--|\n| x |") == ["Plan. Tabelle, 1 Zeile. x."]
    assert sections("## Nur Titel") == ["Nur Titel."]
    assert sections("") == []


def test_chunks_empty():
    assert chunks("") == []
