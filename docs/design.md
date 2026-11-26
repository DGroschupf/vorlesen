# Vorlesen: Design (2026-11-26)

## Ziel
Die letzte Claude-Code-Antwort auf Knopfdruck natürlich auf Deutsch vorlesen, komplett lokal.

## Nicht-Ziele
Automatisches Vorlesen, Spracheingabe, Marketplace-Veröffentlichung.

## Ansätze
1. macOS-Stimme: sofort da, klingt roboterhaft. Verworfen.
2. In `local-llm` einbauen: ein Ort, aber Experimente dort könnten das Vorlesen stören. Verworfen.
3. **Gewählt:** eigener kleiner Server plus VS-Code-Extension.

Stimme: Voxtral 4B TTS (6 Bit, MLX), `de_female`, nach Hörvergleich mit Chatterbox, Qwen3-TTS und der Mac-Stimme.
Vor Weitergabe oder kommerzieller Nutzung die Lizenz des Modells prüfen.

## Aufbau
- `server/`: lauscht nur auf 127.0.0.1:8791, rechnet und spielt ab (Streaming), beendet sich nach 10 Minuten
  Leerlauf und gibt damit den Speicher frei. Tabellen werden als Sätze gelesen, Code und Befehle nur angekündigt, URLs und Quellenlisten entfallen.
- `extension/`: Knopf in der Statusleiste und Tastenkürzel. Liest die letzte Antwort aus dem Chat-Protokoll
  (`~/.claude/projects/…/*.jsonl`) des offenen Claude-Tabs (Abgleich über den Titel), sonst des zuletzt aktiven. Startet den Server bei Bedarf.
  Nochmal drücken stoppt.
