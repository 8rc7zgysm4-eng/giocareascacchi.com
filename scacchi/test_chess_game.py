import unittest

import chess

from .chess_app import app, games, online_players, pending_invites, session_games, socketio
from .chess_engine import choose_move


class ChessEngineTests(unittest.TestCase):
    def test_all_difficulties_return_legal_moves(self):
        for level in range(1, 6):
            with self.subTest(level=level):
                board = chess.Board()
                move = choose_move(board, level)
                self.assertIn(move, board.legal_moves)

    def test_bot_can_play_as_black(self):
        board = chess.Board()
        board.push_uci("e2e4")
        move = choose_move(board, 3)
        self.assertIn(move, board.legal_moves)
        self.assertEqual(board.turn, chess.BLACK)


class ChessSocketTests(unittest.TestCase):
    def tearDown(self):
        for game_id, game in list(games.items()):
            if game.get("mode") == "online":
                games.pop(game_id, None)
        session_games.clear()
        online_players.clear()
        pending_invites.clear()

    def test_chess_page_is_standalone(self):
        client = app.test_client()
        response = client.get("/")
        self.assertEqual(response.status_code, 200)
        self.assertIn(b"SCACCHI ONLINE", response.data)
        self.assertNotIn(b"Cambia nome", response.data)
        self.assertNotIn(b"Alberto Robberto", response.data)
        for asset in ("chess.css", "chess.js"):
            asset_response = client.get(f"/static/{asset}")
            self.assertEqual(asset_response.status_code, 200)
            asset_response.close()

    def test_bot_game_responds_to_player_move(self):
        client = socketio.test_client(app)
        client.emit("start_bot", {"level": 1, "name": "Test"})
        client.get_received()
        client.emit("make_move", {"move": "e2e4"})
        events = client.get_received()
        states = [event["args"][0] for event in events if event["name"] == "game_state"]
        self.assertTrue(states)
        self.assertEqual(len(states[-1]["history"]), 2)
        self.assertEqual(states[-1]["turn"], "white")
        client.disconnect()

    def test_online_room_assigns_colors_and_rejects_wrong_turn(self):
        white = socketio.test_client(app)
        black = socketio.test_client(app)
        white.emit("join_online", {"room": "TEST42", "name": "Bianco"})
        black.emit("join_online", {"room": "TEST42", "name": "Nero"})
        white_events = white.get_received()
        black_events = black.get_received()
        self.assertTrue(any(event["name"] == "game_state" for event in white_events))
        self.assertTrue(any(event["name"] == "game_state" for event in black_events))
        white.emit("make_move", {"move": "e2e4"})
        white.get_received()
        white.emit("make_move", {"move": "e7e5"})
        self.assertTrue(any(event["name"] == "error_notice" for event in white.get_received()))
        white.disconnect()
        black.disconnect()

    def test_player_search_and_custom_room_invite(self):
        alice = socketio.test_client(app)
        bob = socketio.test_client(app)
        alice.emit("register_player", {"name": "Alice"})
        bob.emit("register_player", {"name": "Bobby"})
        bob.emit("register_player", {"name": "Roberto"})

        alice.emit("search_players", {"query": "bOb"})
        events = alice.get_received()
        results = [event["args"][0] for event in events if event["name"] == "player_search_results"]
        self.assertEqual([player["name"] for player in results[-1]["players"]], ["Bobby"])

        alice.emit("invite_player", {"target_sid": results[-1]["players"][0]["sid"], "room": "partita7"})
        alice_events = alice.get_received()
        bob_events = bob.get_received()
        self.assertTrue(any(event["name"] == "game_state" and event["args"][0]["room"] == "PARTITA7" for event in alice_events))
        self.assertTrue(any(event["name"] == "room_invite" and event["args"][0]["room"] == "PARTITA7" for event in bob_events))

        bob.emit("answer_invite", {"room": "PARTITA7", "accepted": True})
        bob_states = [event["args"][0] for event in bob.get_received() if event["name"] == "game_state"]
        self.assertTrue(bob_states)
        self.assertEqual(bob_states[-1]["room"], "PARTITA7")
        self.assertEqual(bob_states[-1]["connected"], 2)
        self.assertEqual(games["PARTITA7"]["names"], {"white": "Alice", "black": "Bobby"})

        alice.disconnect()
        bob.disconnect()


if __name__ == "__main__":
    unittest.main()