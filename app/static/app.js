
"use strict";

if (typeof Chess === "undefined") {
  alert("Die Schachbibliothek konnte nicht geladen werden.");
  throw new Error("Chess.js nicht geladen");
}

const game = new Chess();

const boardElement = document.getElementById("board");
const turnElement = document.getElementById("turn");
const resultElement = document.getElementById("result");
const popularResult = document.getElementById("popular-result");

const analyzeButton = document.getElementById("analyze");

const trainingButton = document.getElementById("training-mode");
const stockfishButton = document.getElementById("stockfish-mode");
const botButton = document.getElementById("bot-mode");

const trainingPanel = document.getElementById("training-panel");
const analysisPanel = document.getElementById("analysis-panel");
const botPanel = document.getElementById("bot-panel");
const botResult = document.getElementById("bot-result");
const modeDescription = document.getElementById("mode-description");


const pieces = {
  wk: "♔", wq: "♕", wr: "♖",
  wb: "♗", wn: "♘", wp: "♙",
  bk: "♚", bq: "♛", br: "♜",
  bb: "♝", bn: "♞", bp: "♟"
};

let flipped = false;
let selectedSquare = null;
let legalTargets = [];
let bestMove = null;
let popularMove = null;
let lastMove = null;
let dragFrom = null;
let suppressClick = false;
let currentMode = "training";
let botThinking = false;
let popularRequestNumber = 0;
let stockfishRequestNumber = 0;


function squareName(row, col) {
  const files = "abcdefgh";
  const rank = flipped ? row + 1 : 8 - row;
  const file = flipped ? files[7 - col] : files[col];

  return file + rank;
}


function renderBoard() {
  boardElement.innerHTML = "";

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const square = squareName(row, col);
      const piece = game.get(square);

      const element = document.createElement("div");

      element.className =
        "square " +
        ((row + col) % 2 === 0 ? "light" : "dark");

      element.dataset.square = square;

      if (piece) {
        element.textContent = pieces[piece.color + piece.type];

        element.classList.add(
          piece.color === "w" ? "white-piece" : "black-piece"
        );
      }

      if (selectedSquare === square) {
        element.classList.add("selected");
      }

      if (legalTargets.includes(square)) {
        element.classList.add("legal");
      }

      if (bestMove) {
        if (bestMove.from === square) {
          element.classList.add("best-from");
        }

        if (bestMove.to === square) {
          element.classList.add("best-to");
        }
      }

      if (popularMove) {
        if (popularMove.from === square) {
          element.classList.add("popular-from");
        }

        if (popularMove.to === square) {
          element.classList.add("popular-to");
        }
      }

      if (
        lastMove &&
        (lastMove.from === square || lastMove.to === square)
      ) {
        element.classList.add("last-move");
      }

      boardElement.appendChild(element);
    }
  }

  turnElement.textContent =
    game.turn() === "w" ? "WEISS AM ZUG" : "SCHWARZ AM ZUG";
}


function getMoveList() {
  return game.history({ verbose: true }).map(move =>
    move.from + move.to + (move.promotion || "")
  );
}


function clearBestMove() {
  bestMove = null;
}


function clearSelection() {
  selectedSquare = null;
  legalTargets = [];
}


function clearPopularMove() {
  popularMove = null;
}


function selectMode(mode) {
  currentMode = mode;

  // Laufende ältere Analysen ungültig machen.
  stockfishRequestNumber++;

  const training = mode === "training";
  const analysis = mode === "stockfish";
  const bot = mode === "bot";

  trainingButton.classList.toggle("active", training);
  stockfishButton.classList.toggle("active", analysis);
  botButton.classList.toggle("active", bot);

  trainingPanel.hidden = !training;
  analysisPanel.hidden = !analysis;
  botPanel.hidden = !bot;
  botThinking = false;

  clearBestMove();
  clearPopularMove();
  clearSelection();

  if (training) {
    modeDescription.textContent =
      "Vergleiche deine Züge mit historischen Schachpartien.";

    updatePopularMove();
  } else if (analysis) {
    modeDescription.textContent =
      "Stockfish analysiert automatisch nach jedem Zug.";
    popularRequestNumber++;
  } else {
    modeDescription.textContent =
      "Du spielst Weiß. Stockfish spielt Schwarz und antwortet automatisch.";
    popularRequestNumber++;
    botResult.textContent = "Du spielst Weiß. Mache deinen ersten Zug.";
  }

  renderBoard();

  // Stockfish analysiert beim Öffnen des Analysemodus.
  if (analysis) {
    updateStockfishAnalysis();
  }
}


async function updatePopularMove() {
  const requestNumber = ++popularRequestNumber;

  clearPopularMove();
  renderBoard();

  popularResult.textContent = "Historische Züge werden geladen ...";

  if (game.game_over()) {
    popularResult.textContent = "Die Partie ist beendet.";
    return;
  }

  try {
    const response = await fetch("/api/popular-move", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        moves: getMoveList()
      })
    });

    const data = await response.json();

    if (
      requestNumber !== popularRequestNumber ||
      currentMode !== "training"
    ) {
      return;
    }

    if (!response.ok) {
      throw new Error(data.detail || "Abfrage fehlgeschlagen");
    }

    if (!data.available) {
      popularResult.textContent =
        data.message || "Keine historischen Daten vorhanden.";

      return;
    }

    if (
      typeof data.uci !== "string" ||
      !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(data.uci)
    ) {
      throw new Error("Ungültiger Zug aus der Datenbank.");
    }

    popularMove = {
      from: data.uci.slice(0, 2),
      to: data.uci.slice(2, 4),
      san: data.san
    };

    if (data.source === "stockfish") {
      popularResult.innerHTML =
        "<strong>STOCKFISH-TRAININGSVORSCHLAG: " +
        data.san +
        "</strong><br><br>" +
        "Von: " + data.uci.slice(0, 2) +
        "<br>Nach: " + data.uci.slice(2, 4) +
        "<br><br><span class='muted'>Keine Eröffnungsdaten verfügbar – Stockfish zeigt einen guten Zug.</span>";
    } else {
      popularResult.innerHTML =
        "<strong>HÄUFIGSTER HISTORISCHER ZUG: " +
        data.san +
        "</strong><br><br>" +
        "Von: " + data.uci.slice(0, 2) +
        "<br>Nach: " + data.uci.slice(2, 4) +
        "<br><br>Historische Partien: " +
        Number(data.games).toLocaleString("de-DE");
    }

    renderBoard();

  } catch (error) {
    if (
      requestNumber !== popularRequestNumber ||
      currentMode !== "training"
    ) {
      return;
    }

    popularResult.textContent =
      "Daten momentan nicht erreichbar: " + error.message;

    renderBoard();
  }
}


// STOCKFISH AUTOMATISCH ANALYSIEREN

async function updateStockfishAnalysis() {
  if (currentMode !== "stockfish") {
    return;
  }

  const requestNumber = ++stockfishRequestNumber;
  const analyzedFen = game.fen();

  clearBestMove();
  renderBoard();

  resultElement.hidden = false;

  if (game.game_over()) {
    resultElement.textContent = "Die Partie ist beendet.";
    analyzeButton.disabled = false;
    return;
  }

  analyzeButton.disabled = true;

  resultElement.textContent = "Stockfish analysiert ...";

  try {
    const response = await fetch("/api/analyze", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        moves: getMoveList(),
        time_limit: 0.3
      })
    });

    const data = await response.json();

    // Alte Antworten nicht mehr anzeigen.
    if (
      requestNumber !== stockfishRequestNumber ||
      currentMode !== "stockfish" ||
      game.fen() !== analyzedFen
    ) {
      return;
    }

    // Eine inzwischen überholte Anfrage ignorieren.
    if (response.status === 409) {
      return;
    }

    if (!response.ok) {
      throw new Error(data.detail || "Analyse fehlgeschlagen");
    }

    const uci = data.best_move;

    if (
      !uci ||
      !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)
    ) {
      throw new Error("Ungültiger Zug von Stockfish.");
    }

    const candidate = game.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4] || "q"
    });

    if (!candidate) {
      throw new Error("Der Zug ist nicht legal.");
    }

    game.undo();

    bestMove = {
      from: candidate.from,
      to: candidate.to,
      promotion: uci[4] || "q",
      san: candidate.san
    };

    renderBoard();

    resultElement.innerHTML =
      "<strong>BESTER ZUG: " +
      candidate.san +
      "</strong><br>" +
      "Von: " + candidate.from +
      "<br>Nach: " + candidate.to;

    if (typeof data.evaluation === "number") {
      resultElement.innerHTML +=
        "<br>Bewertung: " +
        (data.evaluation / 100).toFixed(2);
    }


  } catch (error) {
    if (
      requestNumber !== stockfishRequestNumber ||
      currentMode !== "stockfish" ||
      game.fen() !== analyzedFen
    ) {
      return;
    }

    resultElement.textContent = "Fehler: " + error.message;

  } finally {
    if (requestNumber === stockfishRequestNumber) {
      analyzeButton.disabled = false;
    }
  }
}


async function playBotReply() {
  if (currentMode !== "bot" || game.turn() !== "b" || game.game_over()) {
    return;
  }

  botThinking = true;
  botResult.textContent = "Stockfish überlegt ...";
  renderBoard();

  try {
    const response = await fetch("/api/bot-move", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        moves: getMoveList(),
        time_limit: 0.6
      })
    });
    const data = await response.json();

    if (currentMode !== "bot" || game.turn() !== "b") return;
    if (!response.ok) throw new Error(data.detail || "Bot-Zug fehlgeschlagen");

    const uci = data.move;
    if (!uci || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) {
      throw new Error("Ungültiger Zug vom Bot.");
    }

    const move = game.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4] || "q"
    });
    if (!move) throw new Error("Der Bot hat einen ungültigen Zug geliefert.");

    lastMove = { from: move.from, to: move.to };
    const botStrengthNote = data.style === "lockerer"
      ? " (diesmal ein etwas lockererer Zug)"
      : "";
    botResult.textContent = game.game_over()
      ? "Partie beendet. Der Bot spielte: " + move.san + botStrengthNote
      : "Stockfish spielte: " + move.san + botStrengthNote + ". Du bist wieder am Zug.";
    renderBoard();
  } catch (error) {
    botResult.textContent = "Bot-Fehler: " + error.message;
  } finally {
    botThinking = false;
    renderBoard();
  }
}


function selectSquare(square) {
  const piece = game.get(square);

  if (
    botThinking ||
    !piece ||
    piece.color !== game.turn() ||
    (currentMode === "bot" && piece.color !== "w")
  ) {
    return false;
  }

  selectedSquare = square;

  legalTargets = game.moves({
    square: square,
    verbose: true
  }).map(move => move.to);

  renderBoard();

  return true;
}


function makeMove(from, to) {
  const move = game.move({
    from: from,
    to: to,
    promotion: "q"
  });

  if (!move) return false;

  lastMove = {
    from: move.from,
    to: move.to
  };

  clearSelection();
  clearBestMove();
  clearPopularMove();

  renderBoard();

  if (game.game_over()) {
    resultElement.hidden = false;
    resultElement.textContent = "Spiel beendet: " + move.san;
  }

  if (currentMode === "training") {
    updatePopularMove();
  } else if (currentMode === "stockfish") {
    updateStockfishAnalysis();
  } else {
    playBotReply();
  }

  return true;
}


// FIGUREN DURCH ZIEHEN BEWEGEN

boardElement.addEventListener("pointerdown", event => {
  const squareElement = event.target.closest(".square");

  if (!squareElement) return;

  const square = squareElement.dataset.square;
  const piece = game.get(square);

  if (!botThinking && piece && piece.color === game.turn() &&
      !(currentMode === "bot" && piece.color !== "w")) {
    dragFrom = square;
  }
});


boardElement.addEventListener("pointerup", event => {
  if (!dragFrom) return;

  const targetElement = document.elementFromPoint(
    event.clientX,
    event.clientY
  );

  const squareElement = targetElement
    ? targetElement.closest(".square")
    : null;

  const target = squareElement
    ? squareElement.dataset.square
    : null;

  const from = dragFrom;
  dragFrom = null;

  if (target && target !== from && makeMove(from, target)) {
    suppressClick = true;

    setTimeout(() => {
      suppressClick = false;
    }, 100);
  }
});


boardElement.addEventListener("pointercancel", () => {
  dragFrom = null;
});


// FIGUREN DURCH ANTIPPEN BEWEGEN

boardElement.addEventListener("click", event => {
  if (suppressClick) return;

  const squareElement = event.target.closest(".square");

  if (!squareElement) return;

  const square = squareElement.dataset.square;

  if (!selectedSquare) {
    selectSquare(square);
    return;
  }

  if (selectedSquare === square) {
    clearSelection();
    renderBoard();
    return;
  }

  if (!makeMove(selectedSquare, square)) {
    if (!selectSquare(square)) {
      clearSelection();
      renderBoard();
    }
  }
});


// BRETT DREHEN

document.getElementById("flip").addEventListener("click", () => {
  flipped = !flipped;
  renderBoard();
});


// ZUG ZURÜCK

document.getElementById("undo").addEventListener("click", () => {
  if (!game.undo()) return;
  if (currentMode === "bot" && game.turn() === "b") {
    game.undo();
  }

  lastMove = null;

  clearSelection();
  clearBestMove();
  clearPopularMove();

  resultElement.hidden = true;

  renderBoard();

  if (currentMode === "training") {
    updatePopularMove();
  } else if (currentMode === "stockfish") {
    updateStockfishAnalysis();
  } else {
    botResult.textContent = "Zug zurückgenommen. Du bist am Zug.";
  }
});


// NEUES SPIEL

document.getElementById("reset").addEventListener("click", () => {
  game.reset();

  lastMove = null;

  clearSelection();
  clearBestMove();
  clearPopularMove();

  resultElement.hidden = true;

  renderBoard();

  if (currentMode === "training") {
    updatePopularMove();
  } else if (currentMode === "stockfish") {
    updateStockfishAnalysis();
  } else {
    botResult.textContent = "Neues Spiel. Du spielst Weiß.";
  }
});


// HUMAN TRAINING

trainingButton.addEventListener("click", () => {
  selectMode("training");
});


// STOCKFISH MODUS

stockfishButton.addEventListener("click", () => {
  selectMode("stockfish");
});


// MANUELLE ANALYSE BLEIBT ZUSÄTZLICH MÖGLICH

analyzeButton.addEventListener("click", () => {
  updateStockfishAnalysis();
});


// GEGEN-BOT-MODUS

botButton.addEventListener("click", () => {
  selectMode("bot");
});


// START

renderBoard();
selectMode("training");
