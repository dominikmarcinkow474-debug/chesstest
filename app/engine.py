import os
import shutil
import threading
from pathlib import Path

import chess.engine


class AnalysisSuperseded(Exception):
    """Eine neuere Analyse hat diese Anfrage überholt."""


class StockfishEngine:
    def __init__(self, engine_path=None):
        self.engine = None
        self.ready = False
        self.engine_path = engine_path
        self.error = None
        self.lock = threading.Lock()
        self.request_lock = threading.Lock()
        self.latest_request = 0

    def start(self):
        with self.lock:
            if self.ready and self.engine is not None:
                return

            candidates = [
                self.engine_path,
                os.environ.get("STOCKFISH_PATH"),
                os.environ.get("STOCKFISH_EXECUTABLE"),
                shutil.which("stockfish"),
                "/usr/games/stockfish",
                "/usr/bin/stockfish",
                "/usr/local/bin/stockfish",
            ]
            self.engine_path = next(
                (str(path) for path in candidates if path and Path(path).is_file()),
                None,
            )
            if not self.engine_path:
                self.error = "Stockfish wurde nicht gefunden."
                raise RuntimeError(self.error)

            try:
                self.engine = chess.engine.SimpleEngine.popen_uci(self.engine_path)
                options = self.engine.options
                config = {}
                threads = int(os.environ.get("ENGINE_THREADS", "1"))
                hash_mb = int(os.environ.get("ENGINE_HASH", "96"))
                if "Threads" in options:
                    config["Threads"] = max(1, threads)
                if "Hash" in options:
                    config["Hash"] = max(16, hash_mb)
                if config:
                    self.engine.configure(config)
                self.ready = True
                self.error = None
                print(f"Stockfish bereit: {self.engine_path}")
            except Exception as error:
                self.ready = False
                self.error = str(error)
                if self.engine is not None:
                    try:
                        self.engine.quit()
                    except Exception:
                        pass
                    self.engine = None
                raise RuntimeError(f"Stockfish konnte nicht gestartet werden: {error}")

    def new_request(self):
        with self.request_lock:
            self.latest_request += 1
            return self.latest_request

    def analyze(self, board, time_limit=0.3, request_id=None):
        if request_id is None:
            request_id = self.new_request()
        with self.lock:
            with self.request_lock:
                if request_id != self.latest_request:
                    raise AnalysisSuperseded()
            if not self.ready or self.engine is None:
                raise RuntimeError("Stockfish ist nicht bereit.")

            limit = max(0.1, min(float(time_limit), 2.0))
            result = self.engine.analyse(board, chess.engine.Limit(time=limit))
            with self.request_lock:
                if request_id != self.latest_request:
                    raise AnalysisSuperseded()

            if not result.get("pv"):
                raise RuntimeError("Stockfish hat keinen Zug gefunden.")
            best_move = result["pv"][0]
            score = result["score"].white().score(mate_score=10000)
            return {
                "best_move": best_move.uci(),
                "evaluation": score,
                "depth": result.get("depth", 0),
            }


    def analyze_candidates(self, board, time_limit=0.6, multipv=5):
        """Return several legal Stockfish candidates, best first."""
        with self.lock:
            if not self.ready or self.engine is None:
                raise RuntimeError("Stockfish ist nicht bereit.")
            limit = max(0.1, min(float(time_limit), 2.0))
            count = max(1, min(int(multipv), 8))
            results = self.engine.analyse(
                board,
                chess.engine.Limit(time=limit),
                multipv=count,
            )
            candidates = []
            for item in results if isinstance(results, list) else [results]:
                pv = item.get("pv") or []
                if not pv:
                    continue
                move = pv[0]
                if move not in board.legal_moves:
                    continue
                score = item.get("score")
                cp = score.pov(board.turn).score(mate_score=10000) if score else None
                candidates.append({
                    "move": move.uci(),
                    "score": cp,
                    "depth": item.get("depth", 0),
                })
            return candidates

    def close(self):
        with self.lock:
            if self.engine is not None:
                try:
                    self.engine.quit()
                finally:
                    self.engine = None
                    self.ready = False
