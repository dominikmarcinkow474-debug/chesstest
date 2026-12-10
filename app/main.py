import asyncio
import os
import random
from contextlib import asynccontextmanager

import chess
import chess.engine
import requests
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.engine import AnalysisSuperseded, StockfishEngine


DEFAULT_TIME_LIMIT = float(os.environ.get("ENGINE_TIME_LIMIT", "0.3"))
DEFAULT_DEPTH = int(os.environ.get("ENGINE_DEPTH", "16"))


class MoveRequest(BaseModel):
    moves: list[str] = Field(default_factory=list)
    depth: int = Field(default=DEFAULT_DEPTH, ge=1, le=30)
    time_limit: float = Field(default=DEFAULT_TIME_LIMIT, ge=0.1, le=2.0)


def create_board(moves: list[str]) -> chess.Board:
    board = chess.Board()
    for uci in moves:
        try:
            move = chess.Move.from_uci(uci)
        except ValueError:
            raise HTTPException(status_code=422, detail=f"Ungültiges Zugformat: {uci}")
        if move not in board.legal_moves:
            raise HTTPException(status_code=422, detail=f"Ungültiger Schachzug: {uci}")
        board.push(move)
    return board


def create_app(engine=None) -> FastAPI:
    engine_path = (
        os.environ.get("STOCKFISH_PATH")
        or os.environ.get("STOCKFISH_EXECUTABLE")
        or "/usr/games/stockfish"
    )
    chess_engine = engine if engine is not None else StockfishEngine(engine_path)

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        if hasattr(chess_engine, "start"):
            try:
                chess_engine.start()
                print("Stockfish ist gestartet und bereit.")
            except Exception as error:
                # Die Website bleibt erreichbar; die API meldet den Engine-Fehler.
                print(f"Stockfish-Startfehler: {error}")
        yield
        if hasattr(chess_engine, "close"):
            chess_engine.close()

    application = FastAPI(title="Chess Best Move", lifespan=lifespan)
    application.state.engine = chess_engine
    application.mount("/static", StaticFiles(directory="app/static"), name="static")

    @application.get("/")
    async def home():
        return FileResponse("app/static/index.html")

    @application.get("/health")
    @application.get("/api/health")
    async def health():
        return {
            "status": "ok",
            "stockfish_ready": getattr(chess_engine, "ready", True),
        }

    @application.post("/api/analyze")
    async def analyze(request: MoveRequest):
        board = create_board(request.moves)
        if board.is_game_over():
            raise HTTPException(status_code=409, detail="Die Partie ist bereits beendet.")

        try:
            if isinstance(chess_engine, StockfishEngine):
                if not chess_engine.ready:
                    raise HTTPException(
                        status_code=503,
                        detail=chess_engine.error or "Stockfish ist momentan nicht bereit.",
                    )
                request_id = chess_engine.new_request()
                result = await asyncio.to_thread(
                    chess_engine.analyze, board, request.time_limit, request_id
                )
                uci = result["best_move"]
                evaluation = result.get("evaluation")
                depth = result.get("depth", 0)
            else:
                # Adapter für Tests und alternative Engine-Implementierungen.
                result = await asyncio.to_thread(chess_engine.best_move, board)
                uci = result["best_move"]
                evaluation = result.get("evaluation_cp", result.get("evaluation"))
                depth = result.get("depth", 0)

            move = chess.Move.from_uci(uci)
            if move not in board.legal_moves:
                raise RuntimeError("Die Engine hat einen ungültigen Zug geliefert.")

            return {
                "best_move": move.uci(),
                "uci": move.uci(),
                "best_move_san": board.san(move),
                "evaluation": evaluation,
                "evaluation_cp": evaluation,
                "depth": depth,
                "principal_variation": [move.uci()],
                "fen": board.fen(),
                "turn": "white" if board.turn == chess.WHITE else "black",
                "game_status": "in_progress",
            }
        except HTTPException:
            raise
        except AnalysisSuperseded:
            raise HTTPException(status_code=409, detail="Diese Analyse wurde durch eine neuere Stellung ersetzt.")
        except chess.engine.EngineError:
            raise HTTPException(status_code=503, detail="Stockfish konnte die Stellung nicht analysieren.")
        except Exception as error:
            raise HTTPException(status_code=500, detail=f"Fehler bei der Stockfish-Analyse: {error}")

    @application.post("/api/bot-move")
    async def bot_move(request: MoveRequest):
        """Stockfish bot with a small, controlled amount of weaker choices."""
        board = create_board(request.moves)
        if board.is_game_over():
            raise HTTPException(status_code=409, detail="Die Partie ist bereits beendet.")

        try:
            if isinstance(chess_engine, StockfishEngine):
                if not chess_engine.ready:
                    raise HTTPException(
                        status_code=503,
                        detail=chess_engine.error or "Stockfish ist momentan nicht bereit.",
                    )
                chess_engine.new_request()
                # Mehrere Stockfish-Alternativen vergleichen und die Bot-Stärke
                # über den Bewertungsverlust statt über einen starren Zugrhythmus steuern.
                candidates = await asyncio.to_thread(
                    chess_engine.analyze_candidates, board, max(request.time_limit, 0.6), 8
                )
                if not candidates:
                    raise RuntimeError("Stockfish hat keine Kandidaten geliefert.")

                best_score = candidates[0].get("score")
                if best_score is not None:
                    # Der Bot wählt normalerweise einen Zug innerhalb von 40–160
                    # Centipawns des besten Zuges. So spielt er menschlicher,
                    # ohne absichtlich regelmäßig grobe Fehler einzubauen.
                    allowed_loss = random.choice([40, 60, 80, 100, 120, 140, 160])
                    playable = [
                        candidate for candidate in candidates
                        if candidate.get("score") is not None
                        and best_score - candidate["score"] <= allowed_loss
                    ]
                    if not playable:
                        playable = candidates[:1]
                    # Gute Alternativen werden bevorzugt, aber nicht immer der
                    # Engine-Spitzenzug gewählt.
                    weights = [max(1, 7 - index) for index in range(len(playable))]
                    chosen = random.choices(playable, weights=weights, k=1)[0]
                else:
                    chosen = random.choice(candidates[:min(3, len(candidates))])
                style = "ausgewogen" if chosen["move"] != candidates[0]["move"] else "stark"
                uci = chosen["move"]
                evaluation = chosen.get("score")
                depth = chosen.get("depth", 0)
            else:
                result = await asyncio.to_thread(chess_engine.best_move, board)
                uci = result["best_move"]
                evaluation = result.get("evaluation_cp", result.get("evaluation"))
                depth = result.get("depth", 0)
                style = "stark"

            move = chess.Move.from_uci(uci)
            if move not in board.legal_moves:
                raise RuntimeError("Die Engine hat einen ungültigen Zug geliefert.")

            return {
                "move": move.uci(),
                "san": board.san(move),
                "evaluation": evaluation,
                "depth": depth,
                "style": style,
            }
        except HTTPException:
            raise
        except AnalysisSuperseded:
            raise HTTPException(status_code=409, detail="Der Bot-Zug wurde durch eine neuere Stellung ersetzt.")
        except chess.engine.EngineError:
            raise HTTPException(status_code=503, detail="Stockfish konnte keinen Bot-Zug berechnen.")
        except Exception as error:
            raise HTTPException(status_code=500, detail=f"Fehler beim Bot-Zug: {error}")

    @application.post("/api/popular-move")
    async def popular_move(request: MoveRequest):
        board = create_board(request.moves)
        if board.is_game_over():
            return {"available": False, "message": "Die Partie ist beendet."}

        # Zuerst versuchen wir die öffentlichen Eröffnungsdaten ohne API-Key.
        try:
            response = await asyncio.to_thread(
                requests.get,
                "https://explorer.lichess.org/lichess",
                params={
                    "variant": "standard",
                    "fen": board.fen(),
                    "moves": 10,
                    "topGames": 0,
                    "recentGames": 0,
                },
                headers={
                    "Accept": "application/json",
                    "User-Agent": "ChessBestMove/1.0",
                },
                timeout=8,
            )
            response.raise_for_status()
            moves = response.json().get("moves", [])
            if moves:
                popular = max(moves, key=lambda item: item.get("games", 0))
                move = chess.Move.from_uci(popular["uci"])
                if move in board.legal_moves:
                    return {
                        "available": True,
                        "uci": move.uci(),
                        "san": board.san(move),
                        "games": popular.get("games", 0),
                        "white": popular.get("white", 0),
                        "draws": popular.get("draws", 0),
                        "black": popular.get("black", 0),
                        "source": "lichess",
                    }
        except (requests.exceptions.RequestException, ValueError, KeyError):
            # Weiter unten kommt der lokale Engine-Ersatz, damit Training nicht leer bleibt.
            pass

        # Fallback: Human Training bleibt auch ohne Lichess erreichbar.
        try:
            if isinstance(chess_engine, StockfishEngine):
                if not chess_engine.ready:
                    raise RuntimeError(chess_engine.error or "Stockfish ist nicht bereit.")
                request_id = chess_engine.new_request()
                result = await asyncio.to_thread(
                    chess_engine.analyze, board, request.time_limit, request_id
                )
                uci = result["best_move"]
            else:
                result = await asyncio.to_thread(chess_engine.best_move, board)
                uci = result["best_move"]

            move = chess.Move.from_uci(uci)
            if move not in board.legal_moves:
                raise RuntimeError("Stockfish hat einen ungültigen Zug geliefert.")
            return {
                "available": True,
                "uci": move.uci(),
                "san": board.san(move),
                "games": 0,
                "source": "stockfish",
            }
        except Exception:
            return {
                "available": False,
                "message": "Trainingsvorschlag momentan nicht verfügbar. Bitte prüfe, ob Stockfish auf dem Server läuft.",
            }

    return application


app = create_app()
