from vorlesen.clean import chunks, clean


def test_drops_code_blocks_even_unclosed():
    assert clean("Vorher.\n```bash\nrm x\n```\nNachher.") == "Vorher. Nachher."
    assert clean("Vorher.\n```\nrm x") == "Vorher."


def test_drops_tables_urls_and_sources():
    text = "Fertig.\n| a | b |\n|---|---|\nSiehe https://example.com/x jetzt.\nQuellen:\n- [Doku](https://a.b)"
    assert clean(text) == "Fertig. Siehe jetzt."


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


def test_chunks_empty():
    assert chunks("") == []
