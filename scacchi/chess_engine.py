"""A small five-level chess opponent built on python-chess."""

from __future__ import annotations

import random
import time

import chess

PIECE_VALUES = {
    chess.PAWN: 100,
    chess.KNIGHT: 320,
    chess.BISHOP: 335,
    chess.ROOK: 500,
    chess.QUEEN: 900,
    chess.KING: 0,
}
MATE_SCORE = 100_000


class _SearchTimeout(Exception):
    """Raised when the strongest bot reaches its time limit."""


def _evaluate(board: chess.Board) -> int:
    """Return a simple material-and-position score from White's perspective."""
    if board.is_checkmate():
        return -MATE_SCORE if board.turn == chess.WHITE else MATE_SCORE
    if board.is_stalemate() or board.is_insufficient_material():
        return 0

    score = 0
    for square, piece in board.piece_map().items():
        value = PIECE_VALUES[piece.piece_type]
        file_index = chess.square_file(square)
        rank_index = chess.square_rank(square)
        center_bonus = int(8 - (abs(3.5 - file_index) + abs(3.5 - rank_index)))
        positional = center_bonus * (2 if piece.piece_type in (chess.KNIGHT, chess.BISHOP) else 1)
        if piece.piece_type == chess.PAWN:
            positional += rank_index * 3 if piece.color == chess.WHITE else (7 - rank_index) * 3
        score += (value + positional) * (1 if piece.color == chess.WHITE else -1)
    return score


def _move_order_score(board: chess.Board, move: chess.Move) -> int:
    score = 0
    if board.is_capture(move):
        captured = board.piece_at(move.to_square)
        attacker = board.piece_at(move.from_square)
        score += 10_000 + (PIECE_VALUES[captured.piece_type] if captured else 100)
        score -= PIECE_VALUES[attacker.piece_type] // 10 if attacker else 0
    if move.promotion:
        score += PIECE_VALUES[move.promotion]
    board.push(move)
    if board.is_check():
        score += 500
    board.pop()
    return score


def _ordered_moves(board: chess.Board) -> list[chess.Move]:
    return sorted(board.legal_moves, key=lambda move: _move_order_score(board, move), reverse=True)


def _search(
    board: chess.Board,
    depth: int,
    alpha: int,
    beta: int,
    deadline: float | None = None,
) -> int:
    if deadline is not None and time.monotonic() >= deadline:
        raise _SearchTimeout
    if depth == 0 or board.is_game_over():
        return _evaluate(board)

    maximizing = board.turn == chess.WHITE
    best = -MATE_SCORE if maximizing else MATE_SCORE
    for move in _ordered_moves(board):
        board.push(move)
        try:
            value = _search(board, depth - 1, alpha, beta, deadline)
        finally:
            board.pop()
        if maximizing:
            best = max(best, value)
            alpha = max(alpha, best)
        else:
            best = min(best, value)
            beta = min(beta, best)
        if beta <= alpha:
            break
    return best


def choose_move(board: chess.Board, level: int) -> chess.Move:
    """Choose a legal move at difficulty 1–5 (1 is easiest, 5 strongest)."""
    legal_moves = list(board.legal_moves)
    if not legal_moves:
        raise ValueError("La partita è già terminata: non ci sono mosse legali.")
    level = max(1, min(5, int(level)))

    if level == 1:
        return random.choice(legal_moves)

    if level == 2:
        ranked = sorted(legal_moves, key=lambda move: _move_order_score(board, move), reverse=True)
        return random.choice(ranked[: min(5, len(ranked))])

    depth = {3: 1, 4: 2}.get(level, 4)
    deadline = time.monotonic() + 1.0 if level == 5 else None
    best_move = random.choice(legal_moves)
    search_depths = range(1, depth + 1) if level == 5 else (depth,)

    for current_depth in search_depths:
        try:
            best_score = -MATE_SCORE if board.turn == chess.WHITE else MATE_SCORE
            current_best = best_move
            for move in _ordered_moves(board):
                board.push(move)
                try:
                    score = _search(board, current_depth - 1, -MATE_SCORE, MATE_SCORE, deadline)
                finally:
                    board.pop()
                if (board.turn == chess.WHITE and score > best_score) or (
                    board.turn == chess.BLACK and score < best_score
                ):
                    best_score = score
                    current_best = move
            best_move = current_best
        except _SearchTimeout:
            break
    return best_move