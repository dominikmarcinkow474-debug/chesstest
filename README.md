# Chess Best Move

Eine Web-App mit interaktivem Schachbrett. Züge können per Drag-and-drop gespielt oder als PGN/SAN eingegeben werden. Im Modus **Stockfish Analysis** wird die aktuelle Stellung automatisch beim Öffnen sowie nach jedem Zug analysiert. Der beste Zug wird auf dem Brett markiert; die App führt ihn nicht automatisch aus. Du entscheidest selbst, welchen Zug du spielst.

## Architektur

```text
Browser (chessboard.js + chess.js)
  ├─ Schachbrett / PGN-Eingabe / Zugliste
  └─ POST /api/analyze { moves: ["e2e4", ...] }
                 │
                 ▼
        FastAPI (app/main.py)
          ├─ Validierung mit python-chess
          └─ StockfishEngine (app/engine.py)
                 │
                 ▼
             Stockfish
```

## Schnellstart mit Docker (empfohlen)

Voraussetzung: Docker mit Docker Compose.

```bash
docker compose up --build
```

Öffne danach http://localhost:8000. API-Dokumentation: http://localhost:8000/docs.

## Lokale Installation

Voraussetzungen: Python 3.11+ und Stockfish installiert und im PATH.

```bash
python -m venv .venv
# macOS/Linux
source .venv/bin/activate
# Windows PowerShell: .venv\Scripts\Activate.ps1

pip install -r requirements.txt
uvicorn app.main:app --reload
```

Falls Stockfish nicht im PATH liegt, setze `STOCKFISH_PATH` oder `STOCKFISH_EXECUTABLE` auf den vollständigen Pfad zur Engine.

Optionale Einstellungen:
- `ENGINE_DEPTH=18`: Suchtiefe; höhere Werte brauchen deutlich mehr Zeit.
- `ENGINE_THREADS=1`: Anzahl der Engine-Threads.
- `ENGINE_TIME_LIMIT=0.3`: Analysezeit pro Stellung in Sekunden (0,1 bis 2,0).
- `ENGINE_HASH=96`: Stockfish-Hash in MB.
- `STOCKFISH_EXECUTABLE`: Pfad zur Stockfish-Binärdatei.

## Bedienung

1. Züge auf dem Brett ziehen oder im PGN-Feld eingeben, z. B. `1. e4 e5 2. Nf3 Nc6`.
2. **Zugfolge laden** anklicken, wenn PGN eingegeben wurde.
3. **Stockfish Analysis** öffnen.
4. Nach jeder Stellung erscheint automatisch ein markierter Zugvorschlag. Du führst Züge selbst aus; es gibt keine automatische Zugausführung.

Promotionen werden im Brett standardmäßig zur Dame ausgeführt. Die Engine bewertet aus Sicht der Seite am Zug.

## API

`POST /api/analyze`

```json
{
  "moves": ["e2e4", "e7e5", "g1f3", "b8c6"]
}
```

Erfolgsantwort (Beispielwerte; der konkrete Zug hängt von Engine-Version und Tiefe ab):

```json
{
  "best_move": "f1b5",
  "best_move_san": "Bb5",
  "evaluation_cp": 30,
  "depth": 18,
  "principal_variation": ["f1b5", "a7a6"],
  "fen": "...",
  "turn": "white",
  "game_status": "in_progress"
}
```

`moves` ist eine chronologische Liste legaler UCI-Züge. Alternativ kann eine Startstellung als `fen` übergeben werden. Fehlerhafte oder illegale Züge ergeben HTTP 422; beendete Partien HTTP 409; Engine-Probleme HTTP 503.

Weitere Endpunkte:
- `GET /api/health`
- `GET /docs` — interaktive OpenAPI-Dokumentation

## Tests

```bash
pytest -q
```

Die Tests verwenden eine Fake-Engine, benötigen also keine installierte Stockfish-Binärdatei.

## Projektstruktur

```text
chess-best-move/
├── app/
│   ├── __init__.py
│   ├── main.py
│   ├── engine.py
│   └── static/
│       ├── index.html
│       ├── app.js
│       └── style.css
├── tests/
│   └── test_api.py
├── Dockerfile
├── docker-compose.yml
├── requirements.txt
├── .env.example
├── .gitignore
└── README.md
```

## Hinweise für den Produktivbetrieb

- API hinter HTTPS und einem Reverse Proxy betreiben.
- Rate-Limiting und Authentifizierung ergänzen, wenn die API öffentlich erreichbar ist.
- Engine-Tiefe und Parallelität begrenzen, um CPU-Überlastung zu verhindern.
- Für mehrere Worker je Worker einen eigenen Engine-Prozess oder einen dedizierten Engine-Dienst verwenden.
- Frontend-CDNs für Offline-/Produktivbetrieb lokal hosten und Versionen pinnen.


## Online mit Render veröffentlichen

Das Repository enthält eine `render.yaml`-Blueprint-Datei und ein Dockerfile.

1. ZIP entpacken und den gesamten Projektordner in ein neues GitHub-Repository hochladen.
2. Bei https://render.com anmelden und **New → Blueprint** wählen.
3. Das GitHub-Repository verbinden und die erkannte `render.yaml` bestätigen.
4. Render baut das Docker-Image (inklusive Stockfish) und startet den Web-Service.
5. Nach erfolgreichem Deploy die von Render angezeigte `https://…onrender.com`-Adresse öffnen.

Der Health-Check läuft über `/health` (zusätzlich ist `/api/health` verfügbar). Bei einem kostenlosen Render-Service kann der Dienst nach Inaktivität einschlafen; der erste Aufruf danach kann etwas länger dauern. Die Engine-Tiefe ist für den kostenlosen Betrieb auf 16 und einen Thread eingestellt. Für stärkere Analysen kann `ENGINE_DEPTH` in den Render-Environment-Variablen erhöht werden, sofern ausreichend CPU-Leistung vorhanden ist.

**Wichtig:** Ich kann den Render-Service nicht direkt in deinem Konto veröffentlichen oder eine Live-URL erzeugen. Dafür muss das Repository in deinem GitHub-Konto liegen und Render muss den Blueprint deployen.


## Spiel gegen den Bot

Im Modus **GEGEN BOT SPIELEN** spielst du Weiß und Stockfish antwortet automatisch
mit Schwarz. Das ist ein eigenständiges Spiel innerhalb dieser Website und keine
Verbindung zu Chess.com.

## API-Schlüssel

Für Stockfish wird kein API-Schlüssel benötigt. Die Abfrage der Lichess-Opening-
Explorer-Daten erfolgt öffentlich ohne persönlichen Lichess-Token. Die öffentliche
Schnittstelle kann eigene Anfragelimits haben.


## Human Training und Bot-Spiel

Human Training versucht zuerst, die öffentlichen Lichess-Eröffnungsdaten ohne persönlichen
API-Key zu laden. Falls diese Daten nicht erreichbar sind, zeigt die App stattdessen einen
klar gekennzeichneten Stockfish-Trainingsvorschlag. Das ist kein historischer Popularitätswert.

Der Bot verwendet Stockfish. Er spielt normalerweise den besten gefundenen Zug und wählt
in einem wiederkehrenden Rhythmus gelegentlich die drittbeste von Stockfish gefundene
Alternative. Das macht ihn weniger perfekt, garantiert aber keine bestimmte Chess.com-
Partiegenauigkeit; diese hängt von Stellung, Spielverlauf und Bewertungsmethode ab.


## Bot-Trainingsstärke

Im Modus „Gegen Bot spielen“ nutzt der Gegner Stockfish, wählt aber nicht starr jeden dritten Zug einen schwächeren Zug. Er vergleicht mehrere Kandidaten und wählt gelegentlich eine gute Alternative, deren Engine-Bewertung nur begrenzt hinter dem besten Zug liegt. Das macht den Gegner weniger perfekt und besser für Training geeignet. Eine bestimmte Spieler- oder Bot-Genauigkeit (z. B. 83–90 %) kann nicht garantiert werden, da Genauigkeitswerte je nach Bewertungsformel, Stellung und gespielten Zügen variieren.


## Stockfish-Trainingsmodus (83–90 % Zielbereich)

Der dritte Modus „STOCKFISH 83–90 %“ ersetzt das frühere automatische Bot-Spiel.
Wie in der normalen Stockfish-Analyse werden Züge auf dem Brett eingegeben und die
Engine zeigt einen vorgeschlagenen Zug an; sie führt ihn nicht selbst aus. Für diesen
Modus werden mehrere Stockfish-Kandidaten verglichen und gelegentlich eine nahe
Alternative zum Spitzenzug ausgewählt. Die Prozentangabe ist eine ungefähre
Trainingsausrichtung und keine garantierte oder direkt berechnete Genauigkeit.
