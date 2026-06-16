// ChessAnalyzer.jsx
//
// Setup:
//   npm install chess.js
//
// Stockfish is loaded from CDN via a blob Web Worker (no extra install needed).
// If your bundler blocks blob workers, host stockfish.js locally and adjust
// the importScripts URL below.

import { useState, useEffect, useRef, useCallback } from "react";
import { Chess } from "chess.js";

// ── Unicode pieces ────────────────────────────────────────────────────────────
const GLYPH = {
  wK: "♔", wQ: "♕", wR: "♖", wB: "♗", wN: "♘", wP: "♙",
  bK: "♚", bQ: "♛", bR: "♜", bB: "♝", bN: "♞", bP: "♟",
};

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];
const RANKS = ["8", "7", "6", "5", "4", "3", "2", "1"];

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

// ── Colors ────────────────────────────────────────────────────────────────────
const COL = {
  light:      "#f0d9b5",
  dark:       "#b58863",
  whiteCtrl:  "rgba(66,133,244,0.55)",   // blue
  blackCtrl:  "rgba(219,68,55,0.55)",    // red
  contested:  "rgba(155,89,182,0.60)",   // purple
  hanging:    "rgba(255,50,50,0.80)",    // bright red
  bestMove:   "rgba(0,200,100,0.55)",    // green
};

// ── Stockfish worker (loaded from CDN via blob) ───────────────────────────────
function createStockfishWorker() {
  const src = "https://cdn.jsdelivr.net/npm/stockfish.js@10.0.2/stockfish.js";
  const blob = new Blob([`importScripts(${JSON.stringify(src)})`], {
    type: "application/javascript",
  });
  return new Worker(URL.createObjectURL(blob));
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function cpToPercent(cp) {
  // Sigmoid: maps ±∞ centipawns → [0, 100], 0 cp = 50%
  return 50 + (50 * cp) / (Math.abs(cp) + 200);
}

// ── Main component ────────────────────────────────────────────────────────────
export default function ChessAnalyzer() {
  const [fenInput, setFenInput]       = useState(START_FEN);
  const [chess, setChess]             = useState(() => new Chess());
  const [fenError, setFenError]       = useState("");
  const [flipped, setFlipped]         = useState(false);

  // Display modes
  const [showControl, setShowControl] = useState(true);
  const [showThreats, setShowThreats] = useState(true);
  const [showBestMove, setShowBestMove] = useState(true);

  // Stockfish state
  const [sfReady, setSfReady]         = useState(false);
  const [evaluation, setEvaluation]   = useState(null); // { type: "cp"|"mate", value: number }
  const [bestMove, setBestMove]       = useState(null); // e.g. "e2e4"
  const [depth, setDepth]             = useState(0);
  const sfRef                         = useRef(null);

  // ── Init Stockfish ──────────────────────────────────────────────────────────
  useEffect(() => {
    let worker;
    try {
      worker = createStockfishWorker();
    } catch {
      return; // blob workers blocked; Stockfish unavailable
    }
    sfRef.current = worker;

    worker.onmessage = (e) => {
      const msg = typeof e.data === "string" ? e.data : "";

      if (msg === "uciok") {
        worker.postMessage("isready");
      }
      if (msg === "readyok") {
        setSfReady(true);
      }

      // "info depth N score cp X" or "info depth N score mate X"
      const infoMatch = msg.match(
        /info depth (\d+).*?score (cp|mate) (-?\d+)/
      );
      if (infoMatch) {
        const d   = parseInt(infoMatch[1]);
        const typ = infoMatch[2];
        const val = parseInt(infoMatch[3]);
        setDepth(d);
        setEvaluation({ type: typ, value: typ === "cp" ? val / 100 : val });
      }

      // "bestmove e2e4 ..."
      const bmMatch = msg.match(/^bestmove (\S+)/);
      if (bmMatch && bmMatch[1] !== "(none)") {
        setBestMove(bmMatch[1]);
      }
    };

    worker.postMessage("uci");
    return () => worker.terminate();
  }, []);

  // ── Apply FEN ───────────────────────────────────────────────────────────────
  const applyFen = useCallback(
    (fen) => {
      try {
        const c = new Chess(fen);
        setChess(c);
        setFenError("");
        setBestMove(null);
        setEvaluation(null);
        setDepth(0);

        if (sfRef.current && sfReady) {
          sfRef.current.postMessage("stop");
          sfRef.current.postMessage(`position fen ${fen}`);
          sfRef.current.postMessage("go depth 20");
        }
      } catch {
        setFenError("Invalid FEN string");
      }
    },
    [sfReady]
  );

  // Kick off analysis when Stockfish becomes ready
  useEffect(() => {
    if (sfReady && sfRef.current) {
      sfRef.current.postMessage(`position fen ${chess.fen()}`);
      sfRef.current.postMessage("go depth 20");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sfReady]);

  // ── Square coloring ─────────────────────────────────────────────────────────
  function squareBg(sq, isLight) {
    const natural = isLight ? COL.light : COL.dark;
    const piece   = chess.get(sq);

    // Best-move highlight (from / to squares)
    if (showBestMove && bestMove) {
      const from = bestMove.slice(0, 2);
      const to   = bestMove.slice(2, 4);
      if (sq === from || sq === to) return COL.bestMove;
    }

    // Hanging piece (threat)
    if (showThreats && piece) {
      const opp = piece.color === "w" ? "b" : "w";
      const attacked  = chess.isAttacked(sq, opp);
      const defended  = chess.isAttacked(sq, piece.color);
      if (attacked && !defended) return COL.hanging;
    }

    // Square control overlay
    if (showControl) {
      const wCtrl = chess.isAttacked(sq, "w");
      const bCtrl = chess.isAttacked(sq, "b");
      if (wCtrl && bCtrl) return COL.contested;
      if (wCtrl)          return COL.whiteCtrl;
      if (bCtrl)          return COL.blackCtrl;
    }

    return natural;
  }

  // ── Eval bar ────────────────────────────────────────────────────────────────
  function evalLabel() {
    if (!evaluation) return sfReady ? `Analyzing… (depth ${depth})` : "Loading engine…";
    if (evaluation.type === "mate") {
      const m = evaluation.value;
      return m > 0 ? `White mates in ${m}` : `Black mates in ${Math.abs(m)}`;
    }
    const v = evaluation.value;
    return `${v > 0 ? "+" : ""}${v.toFixed(2)}  (depth ${depth})`;
  }

  function evalBarWidth() {
    if (!evaluation) return 50;
    if (evaluation.type === "mate") return evaluation.value > 0 ? 97 : 3;
    return Math.min(97, Math.max(3, cpToPercent(evaluation.value * 100)));
  }

  // ── Board layout ────────────────────────────────────────────────────────────
  const ranks = flipped ? [...RANKS].reverse() : RANKS;
  const files = flipped ? [...FILES].reverse() : FILES;

  // ── Render ──────────────────────────────────────────────────────────────────
  return (
    <div style={styles.root}>
      <h2 style={styles.heading}>Chess Position Analyzer</h2>

      {/* FEN input */}
      <div style={styles.row}>
        <input
          value={fenInput}
          onChange={(e) => setFenInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && applyFen(fenInput)}
          placeholder="Paste FEN and press Enter…"
          style={styles.fenInput}
          spellCheck={false}
        />
        <button onClick={() => applyFen(fenInput)} style={styles.btn}>
          Load
        </button>
        <button
          onClick={() => { setFenInput(START_FEN); applyFen(START_FEN); }}
          style={{ ...styles.btn, background: "#666" }}
        >
          Reset
        </button>
      </div>
      {fenError && <p style={styles.error}>{fenError}</p>}

      {/* Eval bar */}
      <div style={styles.evalWrap}>
        <div style={styles.evalBar}>
          <div style={{ ...styles.evalFill, width: `${evalBarWidth()}%` }} />
        </div>
        <span style={styles.evalLabel}>{evalLabel()}</span>
      </div>

      {/* Board + toggles side by side */}
      <div style={styles.boardRow}>
        {/* Board */}
        <div style={styles.board}>
          {ranks.map((rank, ri) => (
            <div key={rank} style={styles.rankRow}>
              {/* Rank label */}
              <div style={styles.rankLabel}>{rank}</div>

              {files.map((file, fi) => {
                const sq      = `${file}${rank}`;
                // "light" when rank+file indices sum to even (standard chess coloring)
                const rankIdx = parseInt(rank) - 1;
                const fileIdx = FILES.indexOf(file);
                const isLight = (rankIdx + fileIdx) % 2 !== 0;
                const piece   = chess.get(sq);
                const bg      = squareBg(sq, isLight);

                return (
                  <div
                    key={sq}
                    title={sq}
                    style={{ ...styles.square, background: bg }}
                  >
                    {piece && (
                      <span
                        style={{
                          ...styles.piece,
                          color:      piece.color === "w" ? "#fff" : "#111",
                          textShadow: piece.color === "w"
                            ? "0 0 3px #000, 0 0 3px #000, 0 0 3px #000"
                            : "0 0 3px #eee, 0 0 3px #eee",
                        }}
                      >
                        {GLYPH[`${piece.color}${piece.type.toUpperCase()}`]}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}

          {/* File labels */}
          <div style={styles.fileRow}>
            <div style={{ width: 22 }} />
            {files.map((f) => (
              <div key={f} style={styles.fileLabel}>{f}</div>
            ))}
          </div>
        </div>

        {/* Controls panel */}
        <div style={styles.panel}>
          <p style={styles.panelTitle}>Display</p>

          <Toggle
            label="Square control"
            sublabel="Blue = White  ·  Red = Black  ·  Purple = Contested"
            checked={showControl}
            onChange={() => setShowControl((v) => !v)}
          />
          <Toggle
            label="Hanging pieces"
            sublabel="Bright red = attacked but undefended"
            checked={showThreats}
            onChange={() => setShowThreats((v) => !v)}
          />
          <Toggle
            label="Best move"
            sublabel="Green = Stockfish's top move"
            checked={showBestMove}
            onChange={() => setShowBestMove((v) => !v)}
          />

          <button
            onClick={() => setFlipped((f) => !f)}
            style={{ ...styles.btn, marginTop: 16, width: "100%" }}
          >
            Flip board
          </button>

          {/* Legend */}
          <div style={styles.legend}>
            <p style={styles.panelTitle}>Legend</p>
            <LegendRow color={COL.whiteCtrl}  label="White controls" />
            <LegendRow color={COL.blackCtrl}  label="Black controls" />
            <LegendRow color={COL.contested}  label="Contested" />
            <LegendRow color={COL.hanging}    label="Hanging piece" />
            <LegendRow color={COL.bestMove}   label="Best move" />
          </div>

          {/* Position info */}
          <div style={styles.info}>
            <p style={styles.panelTitle}>Position</p>
            <InfoRow label="Turn" value={chess.turn() === "w" ? "White" : "Black"} />
            <InfoRow label="Fullmove" value={chess.moveNumber()} />
            <InfoRow label="In check" value={chess.isCheck() ? "Yes ⚠️" : "No"} />
            {chess.isCheckmate() && <p style={styles.alert}>Checkmate</p>}
            {chess.isStalemate() && <p style={styles.alert}>Stalemate</p>}
            {chess.isDraw()      && <p style={styles.alert}>Draw</p>}
          </div>
        </div>
      </div>

      {/* Current FEN */}
      <p style={styles.fenOutput}>
        <strong>Active FEN:</strong>{" "}
        <code style={styles.code}>{chess.fen()}</code>
      </p>
    </div>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────
function Toggle({ label, sublabel, checked, onChange }) {
  return (
    <label style={styles.toggle}>
      <input type="checkbox" checked={checked} onChange={onChange} style={{ marginRight: 8 }} />
      <div>
        <div style={{ fontWeight: 600, fontSize: 13 }}>{label}</div>
        <div style={{ fontSize: 11, color: "#888" }}>{sublabel}</div>
      </div>
    </label>
  );
}

function LegendRow({ color, label }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
      <div style={{ width: 16, height: 16, background: color, borderRadius: 3, flexShrink: 0 }} />
      <span style={{ fontSize: 12 }}>{label}</span>
    </div>
  );
}

function InfoRow({ label, value }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 3 }}>
      <span style={{ color: "#888" }}>{label}</span>
      <span style={{ fontWeight: 600 }}>{value}</span>
    </div>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────
const styles = {
  root: {
    fontFamily: "'Segoe UI', system-ui, sans-serif",
    padding: 24,
    maxWidth: 820,
    color: "#222",
  },
  heading: {
    marginTop: 0,
    marginBottom: 16,
    fontSize: 22,
    fontWeight: 700,
  },
  row: {
    display: "flex",
    gap: 8,
    marginBottom: 8,
    alignItems: "center",
  },
  fenInput: {
    flex: 1,
    padding: "7px 10px",
    fontFamily: "monospace",
    fontSize: 13,
    border: "1px solid #ccc",
    borderRadius: 5,
    outline: "none",
  },
  btn: {
    padding: "7px 16px",
    background: "#333",
    color: "#fff",
    border: "none",
    borderRadius: 5,
    cursor: "pointer",
    fontSize: 13,
    whiteSpace: "nowrap",
  },
  error: {
    color: "#c0392b",
    fontSize: 12,
    margin: "4px 0 8px",
  },
  evalWrap: {
    marginBottom: 14,
  },
  evalBar: {
    height: 14,
    background: "#111",
    borderRadius: 7,
    overflow: "hidden",
    marginBottom: 4,
  },
  evalFill: {
    height: "100%",
    background: "#fff",
    transition: "width 0.4s ease",
  },
  evalLabel: {
    fontSize: 12,
    color: "#555",
  },
  boardRow: {
    display: "flex",
    gap: 24,
    alignItems: "flex-start",
    flexWrap: "wrap",
  },
  board: {
    display: "inline-block",
    border: "2px solid #444",
    borderRadius: 3,
    overflow: "hidden",
    flexShrink: 0,
  },
  rankRow: {
    display: "flex",
    alignItems: "center",
  },
  rankLabel: {
    width: 22,
    textAlign: "center",
    fontSize: 11,
    color: "#777",
    flexShrink: 0,
  },
  square: {
    width: 64,
    height: 64,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
    transition: "background 0.15s",
  },
  piece: {
    fontSize: 44,
    lineHeight: 1,
    userSelect: "none",
    cursor: "default",
  },
  fileRow: {
    display: "flex",
    paddingLeft: 0,
  },
  fileLabel: {
    width: 64,
    textAlign: "center",
    fontSize: 11,
    color: "#777",
    padding: "2px 0",
  },
  panel: {
    flex: 1,
    minWidth: 200,
  },
  panelTitle: {
    fontWeight: 700,
    fontSize: 13,
    margin: "0 0 8px",
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    color: "#555",
  },
  toggle: {
    display: "flex",
    alignItems: "flex-start",
    marginBottom: 12,
    cursor: "pointer",
  },
  legend: {
    marginTop: 20,
  },
  info: {
    marginTop: 20,
    padding: 12,
    background: "#f8f8f8",
    borderRadius: 6,
  },
  alert: {
    color: "#c0392b",
    fontWeight: 700,
    fontSize: 13,
    margin: "6px 0 0",
  },
  fenOutput: {
    marginTop: 16,
    fontSize: 12,
    wordBreak: "break-all",
  },
  code: {
    fontFamily: "monospace",
    background: "#f0f0f0",
    padding: "2px 5px",
    borderRadius: 3,
  },
};
