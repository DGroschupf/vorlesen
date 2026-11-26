# Vorlesen

Liest die letzte Claude-Code-Antwort in VS Code auf Deutsch vor. Läuft komplett lokal (Apple Silicon, MLX,
Voxtral 4B TTS, Stimme `de_female`).

## Benutzen
- Knopf **Vorlesen** unten rechts in der Statusleiste oder **Ctrl + Option + V**.
- Nochmal drücken: **Pause**, danach **Fortsetzen** an derselben Stelle. Nach 10 Minuten Pause verfällt die Stelle.
- **Stopp** (Ctrl + Option + S) bricht ab.
- **Weiter** oder **Ctrl + Option + N** (nur während des Vorlesens): zum nächsten Absatz oder hinter die Tabelle
  springen. Zweimal drücken springt zwei weiter.
- Passen mehrere Chats zum Tab (gleicher Titelanfang, z. B. eine Abzweigung), gilt der, in den du zuletzt
  geschrieben hast.
- Hat ein Stop-Hook nach der Antwort noch eine Nacharbeit ausgelöst, wird trotzdem die eigentliche Antwort gelesen.
- **Auto: aus/an** (Ctrl + Option + A): liest jede fertige Antwort des Chats im offenen Tab vor. Läuft gerade ein
  Vorlesen, kommt sie danach (**Stopp** verwirft auch die wartenden). Wird ein anderer Chat im selben Ordner fertig,
  wird nur ein Hinweis angezeigt und
  gesprochen, ebenfalls erst nach dem laufenden Vorlesen. Die Einstellung gilt je Ordner und bleibt gespeichert.
- Tempo: auf **1×** neben dem Knopf klicken (0,8× bis 1,5×). Gilt ab dem nächsten Vorlesen.
- Gelesen wird die letzte Antwort des Chats im offenen Claude-Tab. Ist kein Claude-Tab zu sehen (z. B. Chat in der
  Seitenleiste), die des zuletzt aktiven Chats im Ordner. Tabellen werden Zeile für Zeile als Sätze gelesen (Spalten nur
  mit PR-Nummern oder Versionen entfallen). Statt Code und Befehlen kommt nur ein Hinweis; URLs, Commit-Nummern, Emojis und
  Quellenlisten werden übersprungen.

## Installieren
Voraussetzungen: Mac mit Apple Silicon, [uv](https://docs.astral.sh/uv/), Node, VS Code. Beim ersten Vorlesen wird
das Modell geladen (ca. 3,5 GB).

```bash
git clone git@github.com:DGroschupf/vorlesen.git ~/dev/private/vorlesen
cd ~/dev/private/vorlesen
./install.sh
```

Danach in VS Code: `Developer: Reload Window`.

Liegt das Projekt woanders, die Einstellung `vorlesen.serverDir` anpassen.

## Entwickeln
```bash
(cd server && uv run pytest)
(cd extension && npm test)
```
Nach Änderungen: `./install.sh`, den Server beenden (`pkill -f vorlesen-server`) und das Fenster neu laden.

## Wenn etwas nicht geht
Server-Protokoll: `~/Library/Logs/vorlesen.log`. Der Server nutzt `127.0.0.1:8791` und beendet sich nach
10 Minuten Leerlauf.

Aufbau und Entscheidungen: [docs/design.md](docs/design.md).
