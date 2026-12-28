"""Browser-based chess app with online rooms and a five-level bot."""

from __future__ import annotations

import os
import secrets
import string

import chess
from flask import Flask, render_template, request
from flask_socketio import SocketIO, emit, join_room, leave_room

if __package__:
    from .chess_engine import choose_move
else:
    from chess_engine import choose_move

app = Flask(__name__)
app.config["SECRET_KEY"] = os.environ.get("CHESS_SECRET_KEY", secrets.token_hex(24))
socketio = SocketIO(app, async_mode="threading")

# Game state lives in memory; rooms reset if the server process restarts.
games: dict[str, dict] = {}
session_games: dict[str, str] = {}
online_players: dict[str, str] = {}
pending_invites: dict[tuple[str, str], str] = {}


@app.get("/")
def index():
    return render_template("chess.html")


def _game_status(game: dict) -> str:
    if game.get("draw_result") == "draw_by_agreement":
        return "Patta concordata tra i giocatori."
    if game.get("resigned_by"):
        winner = "Nero" if game["resigned_by"] == "white" else "Bianco"
        return f"Partita terminata: vince {winner} per abbandono."
    outcome = game["board"].outcome(claim_draw=True)
    if outcome:
        if outcome.winner is None:
            return "Patta."
        winner = "Bianco" if outcome.winner == chess.WHITE else "Nero"
        reason = {
            chess.Termination.CHECKMATE: "scaccomatto",
            chess.Termination.STALEMATE: "stallo",
            chess.Termination.INSUFFICIENT_MATERIAL: "materiale insufficiente",
            chess.Termination.SEVENTYFIVE_MOVES: "regola delle 75 mosse",
            chess.Termination.FIVEFOLD_REPETITION: "ripetizione della posizione",
            chess.Termination.FIFTY_MOVES: "regola delle 50 mosse",
            chess.Termination.THREEFOLD_REPETITION: "ripetizione della posizione",
        }.get(outcome.termination, "partita terminata")
        return f"{reason.capitalize()}! Vince il {winner}."
    turn = "Bianco" if game["board"].turn == chess.WHITE else "Nero"
    prefix = "Scacco! " if game["board"].is_check() else ""
    if game["mode"] == "online" and len(game["players"]) < 2:
        return "In attesa dell’avversario… condividi il codice della stanza."
    return f"{prefix}Tocca al {turn}."


def _state_for(game_id: str, game: dict, sid: str) -> dict:
    color = next((side for side, player_sid in game["players"].items() if player_sid == sid), None)
    board = game["board"]
    return {
        "room": game_id if game["mode"] == "online" else None,
        "mode": game["mode"],
        "color": color,
        "fen": board.fen(),
        "turn": "white" if board.turn == chess.WHITE else "black",
        "legal_moves": [move.uci() for move in board.legal_moves],
        "history": game["history"],
        "players": game["names"],
        "connected": len(game["players"]),
        "level": game.get("level"),
        "status": _game_status(game),
        "game_over": board.is_game_over(claim_draw=True) or bool(game.get("resigned_by")) or bool(game.get("draw_result")),
    }


def _send_state(game_id: str, game: dict) -> None:
    for player_sid in game["players"].values():
        socketio.emit("game_state", _state_for(game_id, game, player_sid), to=player_sid)


def _remove_session_game(sid: str) -> None:
    game_id = session_games.pop(sid, None)
    if not game_id or game_id not in games:
        return
    game = games[game_id]
    if game["mode"] == "bot":
        games.pop(game_id, None)
        return
    game["players"] = {color: player for color, player in game["players"].items() if player != sid}
    game["names"] = {color: name for color, name in game["names"].items() if color in game["players"]}
    if game["players"]:
        socketio.emit("opponent_left", to=next(iter(game["players"].values())))
    else:
        games.pop(game_id, None)


def _room_code(value: object) -> str:
    return "".join(char for char in str(value).upper() if char in string.ascii_uppercase + string.digits)[:8]


@socketio.on("register_player")
def register_player(data: dict | None = None):
    sid = str(request.sid)
    name = str((data or {}).get("name", "")).strip()[:24]
    if name and sid not in online_players:
        online_players[sid] = name


@socketio.on("search_players")
def search_players(data: dict | None = None):
    sid = str(request.sid)
    query = str((data or {}).get("query", "")).strip()[:24].casefold()
    results = [
        {"sid": player_sid, "name": name}
        for player_sid, name in sorted(online_players.items(), key=lambda player: player[1].casefold())
        if player_sid != sid
        and player_sid not in session_games
        and query in name.casefold()
    ][:30]
    emit("player_search_results", {"query": query, "players": results})


@socketio.on("invite_player")
def invite_player(data: dict | None = None):
    sid = str(request.sid)
    data = data or {}
    target_sid = str(data.get("target_sid", ""))
    room = _room_code(data.get("room", ""))
    if not online_players.get(sid):
        emit("error_notice", {"message": "Imposta il tuo nome prima di inviare un invito."})
        return
    if sid in session_games:
        emit("error_notice", {"message": "Esci dalla partita corrente prima di invitare qualcuno."})
        return
    if not room:
        emit("error_notice", {"message": "Inserisci un codice stanza valido, da 1 a 8 lettere o numeri."})
        return
    if target_sid == sid or target_sid not in online_players:
        emit("error_notice", {"message": "Questo giocatore non è più disponibile."})
        return
    if target_sid in session_games:
        emit("error_notice", {"message": "Questo giocatore è già impegnato in una partita."})
        return
    if room in games:
        emit("error_notice", {"message": "Codice stanza già in uso: scegline un altro."})
        return

    game = {
        "board": chess.Board(),
        "mode": "online",
        "players": {"white": sid},
        "names": {"white": online_players[sid]},
        "history": [],
    }
    games[room] = game
    session_games[sid] = room
    pending_invites[(target_sid, room)] = sid
    join_room(room)
    emit("joined", {"room": room, "color": "white", "mode": "online"})
    emit("game_state", _state_for(room, game, sid))
    socketio.emit("room_invite", {
        "from_name": online_players[sid],
        "room": room,
    }, to=target_sid)


@socketio.on("answer_invite")
def answer_invite(data: dict | None = None):
    sid = str(request.sid)
    data = data or {}
    room = _room_code(data.get("room", ""))
    inviter_sid = pending_invites.get((sid, room))
    if not inviter_sid:
        emit("error_notice", {"message": "L’invito non è più valido."})
        return
    if not data.get("accepted"):
        pending_invites.pop((sid, room), None)
        emit("toast", {"message": "Invito rifiutato."})
        socketio.emit("toast", {"message": f"{online_players.get(sid, 'Il giocatore')} ha rifiutato l’invito."}, to=inviter_sid)
        return
    game = games.get(room)
    if sid in session_games or not game or len(game["players"]) >= 2 or inviter_sid not in game["players"].values():
        pending_invites.pop((sid, room), None)
        emit("error_notice", {"message": "La stanza dell’invito non è più disponibile."})
        return
    pending_invites.pop((sid, room), None)
    join_online({"room": room, "name": online_players.get(sid, "Giocatore")})


@socketio.on("start_bot")
def start_bot(data: dict | None = None):
    sid = str(request.sid)
    _remove_session_game(sid)
    data = data or {}
    try:
        level = max(1, min(5, int(data.get("level", 1))))
    except (TypeError, ValueError):
        level = 1
    name = str(data.get("name", "Tu") or "Tu")[:24]
    game_id = f"bot:{sid}"
    games[game_id] = {
        "board": chess.Board(),
        "mode": "bot",
        "players": {"white": sid},
        "names": {"white": name, "black": f"Bot · livello {level}"},
        "history": [],
        "level": level,
    }
    session_games[sid] = game_id
    emit("joined", {"room": None, "color": "white", "mode": "bot"})
    emit("game_state", _state_for(game_id, games[game_id], sid))


@socketio.on("join_online")
def join_online(data: dict | None = None):
    sid = str(request.sid)
    _remove_session_game(sid)
    data = data or {}
    requested = _room_code(data.get("room", ""))
    room = requested or "".join(secrets.choice(string.ascii_uppercase + string.digits) for _ in range(5))
    name = str(data.get("name", "Giocatore") or "Giocatore")[:24]
    game = games.get(room)
    if game is None:
        game = {
            "board": chess.Board(),
            "mode": "online",
            "players": {},
            "names": {},
            "history": [],
        }
        games[room] = game
    if len(game["players"]) >= 2:
        emit("error_notice", {"message": "Questa stanza è già piena."})
        return
    color = "white" if "white" not in game["players"] else "black"
    game["players"][color] = sid
    game["names"][color] = name
    session_games[sid] = room
    join_room(room)
    emit("joined", {"room": room, "color": color, "mode": "online"})
    _send_state(room, game)


@socketio.on("make_move")
def make_move(data: dict | None = None):
    sid = str(request.sid)
    data = data or {}
    game_id = session_games.get(sid)
    game = games.get(game_id) if game_id else None
    if game is None:
        emit("error_notice", {"message": "Avvia o entra in una partita prima di muovere."})
        return
    color = next((side for side, player_sid in game["players"].items() if player_sid == sid), None)
    board: chess.Board = game["board"]
    if color is None or game.get("resigned_by") or (color == "white") != board.turn:
        emit("error_notice", {"message": "Non è il tuo turno."})
        return
    try:
        move = chess.Move.from_uci(str(data.get("move", "")))
    except ValueError:
        emit("error_notice", {"message": "Mossa non valida."})
        return
    if move not in board.legal_moves:
        emit("error_notice", {"message": "Mossa illegale."})
        return

    game["history"].append({"san": board.san(move), "uci": move.uci(), "color": color})
    board.push(move)
    if game["mode"] == "bot" and not board.is_game_over(claim_draw=True):
        bot_move = choose_move(board, game["level"])
        game["history"].append({"san": board.san(bot_move), "uci": bot_move.uci(), "color": "black"})
        board.push(bot_move)
    _send_state(game_id, game)


@socketio.on("chat_message")
def chat_message(data: dict | None = None):
    sid = str(request.sid)
    game_id = session_games.get(sid)
    game = games.get(game_id) if game_id else None
    if not game:
        return
    data = data or {}
    message = str(data.get("message", "")).strip()[:160]
    if not message:
        return
    color = next((side for side, player_sid in game["players"].items() if player_sid == sid), None)
    if color:
        socketio.emit("chat_message", {
            "name": game["names"].get(color, "Giocatore"),
            "message": message,
            "color": color,
        }, room=game_id)


@socketio.on("offer_draw")
def offer_draw():
    sid = str(request.sid)
    game_id = session_games.get(sid)
    game = games.get(game_id) if game_id else None
    if not game or game.get("mode") != "online" or game["board"].is_game_over(claim_draw=True):
        emit("error_notice", {"message": "Puoi offrire la patta solo in una partita online in corso."})
        return
    if game.get("draw_offer"):
        emit("error_notice", {"message": "Una proposta di patta è già in attesa."})
        return
    color = next((side for side, player_sid in game["players"].items() if player_sid == sid), None)
    if color:
        game["draw_offer"] = color
        opponent_sid = next((player_sid for side, player_sid in game["players"].items() if side != color), None)
        if opponent_sid:
            socketio.emit("draw_offer", {"from_name": game["names"].get(color, "Avversario")}, to=opponent_sid)
        emit("toast", {"message": "Proposta di patta inviata."})


@socketio.on("answer_draw")
def answer_draw(data: dict | None = None):
    sid = str(request.sid)
    game_id = session_games.get(sid)
    game = games.get(game_id) if game_id else None
    if not game:
        return
    accepted = bool((data or {}).get("accepted"))
    if not accepted:
        game.pop("draw_offer", None)
        emit("toast", {"message": "Hai rifiutato la proposta di patta."})
        for player_sid in game["players"].values():
            if player_sid != sid:
                socketio.emit("toast", {"message": "Proposta di patta rifiutata."}, to=player_sid)
        return
    if game.get("draw_offer"):
        game["draw_result"] = "draw_by_agreement"
        game.pop("draw_offer", None)
        _send_state(game_id, game)


@socketio.on("resign")
def resign():
    sid = str(request.sid)
    game_id = session_games.get(sid)
    game = games.get(game_id) if game_id else None
    if game:
        color = next((side for side, player_sid in game["players"].items() if player_sid == sid), None)
        if color:
            game["resigned_by"] = color
            _send_state(game_id, game)


@socketio.on("disconnect")
def disconnect():
    sid = str(request.sid)
    game_id = session_games.get(sid)
    _remove_session_game(sid)
    online_players.pop(sid, None)
    for invite_key, inviter_sid in list(pending_invites.items()):
        if invite_key[0] == sid or inviter_sid == sid:
            pending_invites.pop(invite_key, None)
    if game_id:
        leave_room(game_id)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    socketio.run(app, host="0.0.0.0", port=port, debug=False, allow_unsafe_werkzeug=True)