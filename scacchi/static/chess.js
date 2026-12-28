(() => {
  const socket = io();
  const $ = (id) => document.getElementById(id);
  const lobby = $('lobby');
  const gameView = $('game');
  const boardElement = $('board');
  const welcome = $('welcome');
  const pieces = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟', k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
  let gameState = null;
  let selected = null;
  let toastTimer = null;
  let playerSearchTimer = null;
  let unreadChat = 0;
  let currentPlayerName = '';

  function showToast(message) {
    const toast = $('toast');
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
  }

  function playerName() {
    return currentPlayerName || 'Giocatore';
  }

  function registerPresence() {
    if (currentPlayerName && socket.connected) socket.emit('register_player', { name: currentPlayerName });
  }

  function enterLobby(name) {
    let savedName = '';
    try { savedName = window.localStorage.getItem('scacchi-player-name')?.trim() || ''; } catch { /* Storage may be disabled. */ }
    currentPlayerName = (savedName || name).trim().slice(0, 24);
    if (!currentPlayerName) return;
    try { window.localStorage.setItem('scacchi-player-name', currentPlayerName); } catch { /* Storage may be disabled. */ }
    $('greeting').textContent = `Ciao, ${currentPlayerName}!`;
    welcome.classList.add('hidden');
    lobby.classList.remove('hidden');
    registerPresence();
  }

  try {
    const savedName = window.localStorage.getItem('scacchi-player-name')?.trim();
    if (savedName) enterLobby(savedName);
  } catch { /* The welcome screen remains available without local storage. */ }

  $('welcome-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = $('welcome-name').value.trim();
    if (!name) {
      $('welcome-name').focus();
      return;
    }
    enterLobby(name);
  });
  function showGame() {
    lobby.classList.add('hidden');
    $('learn')?.classList.add('hidden');
    gameView.classList.remove('hidden');
  }

  const lessonPositions = { K: 'e1', Q: 'd1', R: 'a1', B: 'c1', N: 'b1', P: 'e2' };
  let lessonFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  let selectedLessonSquare = null;
  let lessonTurn = 'white';

  const tutorAnswers = {
    regole: 'Gli scacchi si giocano su 64 caselle. Ogni giocatore muove a turno; il Bianco comincia. Vince chi dà scacco matto al Re avversario.',
    pedone: 'Il pedone avanza di una casella; dalla posizione iniziale può avanzare anche di due. Mangia in diagonale e viene promosso quando raggiunge l’ultima traversa.',
    cavallo: 'Il Cavallo si muove a “L”: due caselle in una direzione e una perpendicolare. È l’unico pezzo che può saltare gli altri.',
    torre: 'La Torre si muove in orizzontale o verticale per tutte le caselle libere e non può saltare altri pezzi.',
    alfiere: 'L’Alfiere si muove in diagonale per tutte le caselle libere. Ogni alfiere resta sulla stessa tinta delle caselle.',
    donna: 'La Donna combina i movimenti della Torre e dell’Alfiere: orizzontale, verticale e diagonale.',
    re: 'Il Re si muove di una sola casella in ogni direzione e non può andare su una casella controllata da un avversario.',
    scacco: 'Lo scacco minaccia il Re. Bisogna spostarlo, mangiare la minaccia o interporre un pezzo. Se nessuna difesa è possibile è scacco matto.',
    arrocco: 'L’arrocco muove Re e Torre una sola volta: Re di due caselle verso la Torre e Torre dall’altro lato. È possibile solo con Re e Torre fermi e nessun pezzo tra loro.',
    patta: 'La partita può finire patta per accordo, stallo, materiale insufficiente o ripetizione delle posizioni.'
  };

  function tutorAnswer(question) {
    const text = question.toLowerCase();
    if (text.includes('pedone')) return tutorAnswers.pedone;
    if (text.includes('cavallo')) return tutorAnswers.cavallo;
    if (text.includes('torre')) return tutorAnswers.torre;
    if (text.includes('alfiere')) return tutorAnswers.alfiere;
    if (text.includes('donna') || text.includes('regina')) return tutorAnswers.donna;
    if (text.includes('re')) return tutorAnswers.re;
    if (text.includes('scacco') || text.includes('matto')) return tutorAnswers.scacco;
    if (text.includes('arrocco')) return tutorAnswers.arrocco;
    if (text.includes('patta') || text.includes('pareggio')) return tutorAnswers.patta;
    return tutorAnswers.regole;
  }

  function addTutorMessage(text, type) {
    const messages = $('tutor-messages');
    if (!messages) return;
    const message = document.createElement('div');
    message.className = `tutor-message ${type}`;
    message.textContent = text;
    messages.append(message);
    messages.scrollTop = messages.scrollHeight;
  }

  function askTutor(question) {
    const clean = question.trim();
    if (!clean) return;
    addTutorMessage(clean, 'user');
    window.setTimeout(() => addTutorMessage(tutorAnswer(clean), 'bot'), 280);
  }

  function parseFen(fen) {
    const rows = fen.split(' ')[0].split('/');
    return rows.map((row) => {
      const squares = [];
      for (const token of row) {
        if (/\d/.test(token)) for (let i = 0; i < Number(token); i += 1) squares.push('');
        else squares.push(token);
      }
      return squares;
    });
  }

  function renderBoard(movesToAnimate = []) {
    if (!gameState) return;
    const squares = parseFen(gameState.fen);
    const legalFromSelection = gameState.legal_moves.filter((move) => move.startsWith(selected || ''));
    const targets = new Set(legalFromSelection.map((move) => move.slice(2, 4)));
    const lastMove = gameState.history.length ? gameState.history[gameState.history.length - 1].uci : null;
    const animatedSquares = new Map();
    const cellSize = boardElement.getBoundingClientRect().width / 8;
    const addAnimation = (from, to) => {
      const fromFile = from.charCodeAt(0) - 97;
      const toFile = to.charCodeAt(0) - 97;
      const fromRank = Number(from[1]);
      const toRank = Number(to[1]);
      animatedSquares.set(to, {
        x: (fromFile - toFile) * cellSize,
        y: (toRank - fromRank) * cellSize
      });
    };
    movesToAnimate.forEach(({ uci }) => {
      if (!uci || uci.length < 4) return;
      const from = uci.slice(0, 2);
      const to = uci.slice(2, 4);
      addAnimation(from, to);
      if (from[0] === 'e' && Math.abs(from.charCodeAt(0) - to.charCodeAt(0)) === 2) {
        const rank = from[1];
        const rookFrom = to[0] === 'g' ? `h${rank}` : `a${rank}`;
        const rookTo = to[0] === 'g' ? `f${rank}` : `d${rank}`;
        addAnimation(rookFrom, rookTo);
      }
    });
    boardElement.replaceChildren();
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const squareName = `${'abcdefgh'[col]}${8 - row}`;
        const piece = squares[row][col];
        const square = document.createElement('button');
        square.type = 'button';
        square.className = `square ${(row + col) % 2 === 0 ? 'light' : 'dark'}`;
        square.setAttribute('role', 'gridcell');
        square.setAttribute('aria-label', `${squareName}${piece ? ` ${piece}` : ''}`);
        if (piece) {
          const pieceElement = document.createElement('span');
          pieceElement.className = 'chess-piece';
          pieceElement.textContent = pieces[piece] || '';
          square.append(pieceElement);
          square.classList.add(piece === piece.toUpperCase() ? 'piece-white' : 'piece-black');
          const animation = animatedSquares.get(squareName);
          if (animation) {
            pieceElement.style.setProperty('--move-x', `${animation.x}px`);
            pieceElement.style.setProperty('--move-y', `${animation.y}px`);
            pieceElement.classList.add('piece-moving');
          }
        }
        if (selected === squareName) square.classList.add('selected');
        if (targets.has(squareName)) square.classList.add('legal', ...(piece ? ['has-piece'] : []));
        if (lastMove && (lastMove.slice(0, 2) === squareName || lastMove.slice(2, 4) === squareName)) square.classList.add('last-move');
        if (col === 0) {
          const label = document.createElement('span');
          label.className = 'rank-label';
          label.textContent = String(8 - row);
          square.append(label);
        }
        if (row === 7) {
          const label = document.createElement('span');
          label.className = 'file-label';
          label.textContent = 'abcdefgh'[col];
          square.append(label);
        }
        square.addEventListener('click', () => onSquareClick(squareName, piece));
        boardElement.append(square);
      }
    }
  }

  function onSquareClick(square, piece) {
    if (!gameState || gameState.game_over || gameState.turn !== gameState.color) return;
    const matching = gameState.legal_moves.filter((move) => move.startsWith(selected || '\0') && move.slice(2, 4) === square);
    if (selected && matching.length) {
      const promotion = matching.find((move) => move.length === 5 && move[4] === 'q');
      socket.emit('make_move', { move: promotion || matching[0] });
      selected = null;
      return;
    }
    const isOwnPiece = piece && (gameState.color === 'white' ? piece === piece.toUpperCase() : piece === piece.toLowerCase());
    selected = isOwnPiece ? square : null;
    renderBoard();
  }

  function renderMoves(history) {
    const list = $('move-list');
    list.replaceChildren();
    for (let index = 0; index < history.length; index += 2) {
      const item = document.createElement('li');
      const number = document.createElement('span');
      number.className = 'move-number';
      number.textContent = `${Math.floor(index / 2) + 1}.`;
      const white = document.createElement('span');
      white.textContent = history[index].san;
      const black = document.createElement('span');
      black.textContent = history[index + 1]?.san || '';
      item.append(number, white, black);
      list.append(item);
    }
    $('move-count').textContent = `${history.length} ${history.length === 1 ? 'mossa' : 'mosse'}`;
    list.scrollTop = list.scrollHeight;
  }

  function renderState(state) {
    const previousPly = gameState?.history.length ?? state.history.length;
    const newMoves = state.history.slice(previousPly);
    gameState = state;
    selected = null;
    const startButton = $('start-bot');
    if (startButton) {
      startButton.disabled = false;
      startButton.innerHTML = 'Inizia partita <span>→</span>';
    }
    showGame();
    $('game-title').textContent = state.mode === 'bot' ? `Contro il bot · livello ${state.level}` : 'Partita online';
    $('game-status').textContent = state.status;
    $('self-name').textContent = state.color === 'black' ? (state.players.black || 'Tu') : (state.players.white || 'Tu');
    $('opponent-name').textContent = state.mode === 'bot'
      ? `Bot · livello ${state.level}`
      : (state.color === 'black' ? (state.players.white || 'Avversario') : (state.players.black || 'Avversario'));
    $('self-caption').textContent = state.color === 'black' ? 'Nero' : 'Bianco';
    $('opponent-caption').textContent = state.color === 'black' ? 'Bianco' : 'Nero';
    $('self-turn').classList.toggle('active', state.turn === state.color && !state.game_over);
    $('opponent-turn').classList.toggle('active', state.turn !== state.color && !state.game_over);
    $('room-panel').classList.toggle('hidden', state.mode !== 'online');
    if (state.room) $('active-room').textContent = state.room;
    $('resign').classList.toggle('hidden', state.game_over);
    renderMoves(state.history);
    renderBoard(newMoves);
  }

  function setGameTab(tab) {
    const chat = tab === 'chat';
    ['moves-tab', 'chat-tab'].forEach((id) => $(id)?.classList.toggle('active', (id === 'chat-tab') === chat));
    $('moves-panel')?.classList.toggle('hidden', chat);
    $('chat-panel')?.classList.toggle('hidden', !chat);
    if (chat) {
      unreadChat = 0;
      $('chat-badge')?.classList.add('hidden');
      if ($('chat-badge')) $('chat-badge').textContent = '0';
      $('chat-input')?.focus();
    }
  }

  function startBot() {
    socket.emit('start_bot', {
      level: $('bot-level').value,
      name: playerName()
    });
  }

  function joinOnline(room) {
    socket.emit('join_online', { room, name: playerName() });
  }

  function searchPlayers() {
    if (!socket.connected) return showToast('Connessione al server in corso. Riprova tra poco.');
    socket.emit('search_players', { query: $('player-search').value.trim() });
  }

  function renderPlayerSearchResults({ players, query }) {
    const results = $('player-search-results');
    if (!results) return;
    results.replaceChildren();
    if (!players.length) {
      results.textContent = query
        ? `Nessun giocatore online trovato per “${query}”.`
        : 'Non ci sono altri giocatori disponibili al momento.';
      return;
    }
    players.forEach((player) => {
      const row = document.createElement('div');
      row.className = 'player-result-row';
      const name = document.createElement('span');
      name.className = 'player-result-name';
      name.textContent = player.name;
      const invite = document.createElement('button');
      invite.className = 'button button-secondary';
      invite.type = 'button';
      invite.textContent = 'Invita';
      invite.addEventListener('click', () => {
        const room = $('room-code').value.trim().toUpperCase();
        if (!/^[A-Z0-9]{1,8}$/.test(room)) {
          showToast('Scegli un codice stanza da 1 a 8 lettere o numeri.');
          $('room-code').focus();
          return;
        }
        socket.emit('invite_player', { target_sid: player.sid, room });
      });
      row.append(name, invite);
      results.append(row);
    });
  }

  function generateRoomCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
  }

  $('room-code').value = generateRoomCode();
  $('refresh-room-code')?.addEventListener('click', () => { $('room-code').value = generateRoomCode(); });
  $('room-code')?.addEventListener('input', (event) => {
    event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  });
  $('player-search')?.addEventListener('input', () => {
    window.clearTimeout(playerSearchTimer);
    playerSearchTimer = window.setTimeout(searchPlayers, 220);
  });
  $('search-players')?.addEventListener('click', searchPlayers);

  $('start-bot')?.addEventListener('click', () => {
    const button = $('start-bot');
    button.disabled = true;
    button.textContent = 'Caricamento partita…';
    startBot();
  });
  $('create-room')?.addEventListener('click', () => joinOnline(''));
  $('join-room')?.addEventListener('click', () => {
    const code = $('room-code').value.trim().toUpperCase();
    if (!code) return showToast('Inserisci il codice della stanza.');
    joinOnline(code);
  });
  $('moves-tab')?.addEventListener('click', () => setGameTab('moves'));
  $('chat-tab')?.addEventListener('click', () => setGameTab('chat'));
  $('chat-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = $('chat-input');
    const message = input.value.trim();
    if (!message) return;
    socket.emit('chat_message', { message });
    input.value = '';
  });
  $('room-code')?.addEventListener('keydown', (event) => { if (event.key === 'Enter') $('join-room')?.click(); });
  $('back-to-lobby').addEventListener('click', () => {
    if (gameState && !gameState.game_over && !window.confirm('Vuoi uscire dalla partita corrente?')) return;
    gameState = null;
    selected = null;
    gameView.classList.add('hidden');
    lobby.classList.remove('hidden');
    socket.disconnect();
    socket.connect();
  });
  $('resign').addEventListener('click', () => {
    if (window.confirm('Vuoi davvero abbandonare la partita?')) socket.emit('resign');
  });
  $('offer-draw')?.addEventListener('click', () => {
    if (gameState?.mode === 'bot') {
      showToast('Le offerte di patta sono disponibili nelle partite online.');
      return;
    }
    if (window.confirm('Offrire la patta all’avversario?')) socket.emit('offer_draw');
  });
  async function copyRoomCode() {
    const code = $('active-room')?.textContent;
    if (!code) return showToast('Nessun codice stanza disponibile.');
    try { await navigator.clipboard.writeText(code); showToast('Codice copiato.'); }
    catch { showToast(`Codice stanza: ${code}`); }
  }
  $('copy-room')?.addEventListener('click', copyRoomCode);
  $('copy-room-action')?.addEventListener('click', copyRoomCode);

  function lessonSquarePosition(squareName) {
    return { file: squareName.charCodeAt(0) - 97, rank: Number(squareName[1]) - 1 };
  }

  function lessonMoveTargets(rows, squareName) {
    const col = squareName.charCodeAt(0) - 97;
    const rank = Number(squareName[1]) - 1;
    const piece = rows[7 - rank]?.[col];
    if (!piece) return new Set();
    const white = piece === piece.toUpperCase();
    const targets = new Set();

    if (piece.toUpperCase() === 'P') {
      const direction = white ? 1 : -1;
      const startRank = white ? 1 : 6;
      const forwardOne = rank + direction;
      if (forwardOne >= 0 && forwardOne < 8 && !rows[7 - forwardOne]?.[col]) {
        targets.add(`${String.fromCharCode(97 + col)}${forwardOne + 1}`);
        const forwardTwo = rank + direction * 2;
        if (rank === startRank && forwardTwo >= 0 && forwardTwo < 8 && !rows[7 - forwardTwo]?.[col]) {
          targets.add(`${String.fromCharCode(97 + col)}${forwardTwo + 1}`);
        }
      }
      [-1, 1].forEach((df) => {
        const nf = col + df, nr = rank + direction;
        if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
          const target = rows[7 - nr]?.[nf];
          if (target && (target === target.toUpperCase()) !== white) targets.add(`${String.fromCharCode(97 + nf)}${nr + 1}`);
        }
      });
    } else if (piece.toUpperCase() === 'N') {
      [[2,1],[2,-1],[-2,1],[-2,-1],[1,2],[1,-2],[-1,2],[-1,-2]].forEach(([df, dr]) => {
        const nf = col + df, nr = rank + dr;
        if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
          const target = rows[7 - nr]?.[nf];
          if (!target || (target === target.toUpperCase()) !== white) targets.add(`${String.fromCharCode(97 + nf)}${nr + 1}`);
        }
      });
    } else {
      const type = piece.toUpperCase();
      const lines = type === 'K' ? [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]
        : type === 'B' ? [[1,1],[1,-1],[-1,1],[-1,-1]]
        : type === 'R' ? [[1,0],[-1,0],[0,1],[0,-1]]
        : [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
      lines.forEach(([df, dr]) => {
        let nf = col + df, nr = rank + dr;
        while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
          const target = rows[7 - nr]?.[nf];
          if (!target) targets.add(`${String.fromCharCode(97 + nf)}${nr + 1}`);
          else {
            if ((target === target.toUpperCase()) !== white) targets.add(`${String.fromCharCode(97 + nf)}${nr + 1}`);
            break;
          }
          nf += df;
          nr += dr;
        }
      });
    }
    return targets;
  }

  function lessonPieceAt(rows, squareName) {
    const { file, rank } = lessonSquarePosition(squareName);
    return rows[rank]?.[file];
  }

  function renderLessonBoard() {
    const board = $('learn-board');
    if (!board) return;
    const rows = parseFen(lessonFen);
    const targets = selectedLessonSquare ? lessonMoveTargets(rows, selectedLessonSquare) : new Set();
    board.replaceChildren();

    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const squareName = `${'abcdefgh'[col]}${8 - row}`;
        const piece = rows[row][col];
        const square = document.createElement('button');
        square.type = 'button';
        square.className = `square ${(row + col) % 2 === 0 ? 'light' : 'dark'}`;
        square.setAttribute('role', 'gridcell');
        square.setAttribute('aria-label', `${squareName}${piece ? ` ${piece}` : ''}`);
        if (piece) {
          square.textContent = pieces[piece] || '';
          square.classList.add(piece === piece.toUpperCase() ? 'piece-white' : 'piece-black');
        }
        if (targets.has(squareName)) square.classList.add('legal', ...(piece ? ['has-piece'] : []));
        if (selectedLessonSquare === squareName) square.classList.add('selected');
        square.addEventListener('click', () => {
          if (selectedLessonSquare && targets.has(squareName)) {
            const from = selectedLessonSquare;
            const sourcePiece = rows[8 - Number(from[1])]?.[from.charCodeAt(0) - 97];
            if (setLessonMove(from, squareName)) {
              const names = { P: 'Pedone', N: 'Cavallo', B: 'Alfiere', R: 'Torre', Q: 'Donna', K: 'Re' };
              selectedLessonSquare = null;
              renderLessonBoard();
              addTutorMessage(`Ottimo: hai mosso il ${names[sourcePiece?.toUpperCase()] || 'pezzo'} da ${from} a ${squareName}.`, 'bot');
              if ($('lesson-status')) $('lesson-status').textContent = `Mossa completata: ${from} → ${squareName}`;
            }
            return;
          }
          selectedLessonSquare = piece ? squareName : null;
          if ($('lesson-status')) {
            $('lesson-status').textContent = piece
              ? `Selezionato ${squareName}: scegli una casella verde.`
              : 'Seleziona prima un pezzo.';
          }
          renderLessonBoard();
        });
        board.append(square);
      }
    }
  }

  function setLessonMove(from, to) {
    const rows = parseFen(lessonFen);
    const source = lessonSquarePosition(from);
    const target = lessonSquarePosition(to);
    const piece = rows[7 - source.rank]?.[source.file];
    if (!piece) return false;
    rows[7 - source.rank][source.file] = '';
    rows[7 - target.rank][target.file] = piece === 'P' && target.rank === 7 ? 'Q' : piece;
    lessonFen = `${rows.map((row) => {
      let result = '';
      let empty = 0;
      row.forEach((value) => {
        if (value) {
          if (empty) { result += empty; empty = 0; }
          result += value;
        } else {
          empty += 1;
        }
      });
      if (empty) result += empty;
      return result;
    }).join('/')} w - - 0 1`;
    return true;
  }

  function startLearning() {
    lessonFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1';
    selectedLessonSquare = null;
    lobby.classList.add('hidden');
    if (gameView) gameView.classList.add('hidden');
    $('learn')?.classList.remove('hidden');
    $('tutor-messages')?.replaceChildren();
    addTutorMessage('Ciao! Sono Tutor Chess. Seleziona un pezzo sulla scacchiera e poi una casella verde per provarne il movimento.', 'bot');
    document.querySelectorAll('.piece-selector button').forEach((button) => button.classList.toggle('active', button.dataset.piece === 'P'));
    if ($('lesson-status')) $('lesson-status').textContent = 'Seleziona un pezzo e poi una casella evidenziata.';
    renderLessonBoard();
  }

  function lessonStart() {
    selectedLessonSquare = null;
    lessonTurn = 'white';
    $('lesson-panel').classList.remove('hidden');
    $('lesson-fen').textContent = lessonFen;
    $('lesson-pgn').textContent = '';
    lessonRenderBoard();
  }

  function lessonSubmit() {
    const rows = parseFen(lessonFen);
    const expected = rows.map((row) => row.map((piece) => piece ? (piece === piece.toUpperCase() ? piece.toLowerCase() : piece.toUpperCase()) : '').join('')).join('/');
    const cleanFen = lessonFen.replace(/ .*/, ' w KQkq - 0 1');
    const isCorrect = cleanFen === expected;
    const message = isCorrect ? 'Corretto!' : `Sbagliato. Aspettati: ${expected}`;
    showToast(message);
    if (isCorrect) {
      const nextLesson = Number(lessonFen.split(' ')[5]) + 1;
      const nextPosition = lessonPositions[Object.keys(lessonPositions)[nextLesson - 1]];
      if (nextLesson <= Object.keys(lessonPositions).length && nextPosition) {
        const newFen = cleanFen.replace(/(^[^ ]+ [^ ]+ [^ ]+ [^ ]+ [^ ]+ [^ ]+) [wb]/, `$1 ${nextLesson % 2 === 0 ? 'b' : 'w'}`);
        lessonFen = newFen;
        setTimeout(() => lessonStart(), 2200);
      } else {
        setTimeout(() => showToast('Hai completato il tutor!'), 1200);
        $('lesson-panel').classList.add('hidden');
      }
    }
  }

  $('start-lesson')?.addEventListener('click', lessonStart);
  $('submit-lesson')?.addEventListener('click', lessonSubmit);
  $('next-lesson')?.addEventListener('click', () => {
    const next = Number(lessonFen.split(' ')[5]) + 1;
    const position = lessonPositions[Object.keys(lessonPositions)[next - 1]];
    if (position) {
      lessonFen = lessonFen.replace(/(^[^ ]+ [^ ]+ [^ ]+ [^ ]+ [^ ]+ [^ ]+) [wb]/, `$1 ${next % 2 === 0 ? 'b' : 'w'}`);
      setTimeout(() => lessonRenderBoard(), 320);
    }
  });
  $('prev-lesson')?.addEventListener('click', () => {
    const prev = Number(lessonFen.split(' ')[5]) - 1;
    const position = lessonPositions[Object.keys(lessonPositions)[prev - 1]];
    if (position) {
      lessonFen = lessonFen.replace(/(^[^ ]+ [^ ]+ [^ ]+ [^ ]+ [^ ]+ [^ ]+) [wb]/, `$1 ${prev % 2 === 0 ? 'b' : 'w'}`);
      setTimeout(() => lessonRenderBoard(), 320);
    }
  });
  $('close-lesson')?.addEventListener('click', () => $('lesson-panel').classList.add('hidden'));
  $('start-learning')?.addEventListener('click', startLearning);
  $('back-from-learning')?.addEventListener('click', () => {
    $('learn')?.classList.add('hidden');
    lobby.classList.remove('hidden');
  });
  $('reset-lesson-board')?.addEventListener('click', () => {
    lessonFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1';
    selectedLessonSquare = null;
    if ($('lesson-status')) $('lesson-status').textContent = 'Scacchiera ripristinata. Seleziona un pezzo.';
    renderLessonBoard();
  });
  document.querySelectorAll('.piece-selector button').forEach((button) => {
    button.addEventListener('click', () => {
      document.querySelectorAll('.piece-selector button').forEach((item) => item.classList.toggle('active', item === button));
      const origin = lessonPositions[button.dataset.piece];
      selectedLessonSquare = origin;
      renderLessonBoard();
      const names = { K: 'il Re', Q: 'la Donna', R: 'la Torre', B: 'l’Alfiere', N: 'il Cavallo', P: 'il Pedone' };
      askTutor(`come si muove ${names[button.dataset.piece]}`);
      if ($('lesson-status')) $('lesson-status').textContent = `Selezionato ${names[button.dataset.piece]}: prova una casella verde.`;
    });
  });
  document.querySelectorAll('.lesson-suggestions button').forEach((button) => {
    button.addEventListener('click', () => askTutor(button.dataset.question));
  });
  $('tutor-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = $('tutor-input');
    askTutor(input.value);
    input.value = '';
  });

  socket.on('connect', () => {
    registerPresence();
    if ($('player-search')?.value.trim()) searchPlayers();
  });
  socket.on('connect_error', (error) => {
    if (error.message === 'Unauthorized') {
      $('lobby').classList.add('hidden');
      welcome.classList.remove('hidden');
    }
  });
  socket.on('disconnect', () => {
    if (gameState && !gameState.game_over) {
      showToast('Sei stato disconnesso. Riconnettiti per continuare a giocare.');
      gameState = null;
      selected = null;
      setTimeout(() => {
        $('lobby').classList.remove('hidden');
        $('game').classList.add('hidden');
      }, 3000);
    }
  });
  socket.on('reconnect_attempt', () => {
    $('reconnect-toast')?.classList.remove('show');
  });
  socket.on('reconnect', (attempt) => {
    $('reconnect-toast')?.classList.add('show');
    setTimeout(() => $('reconnect-toast')?.classList.remove('show'), 1500);
  });
  socket.on('game_state', renderState);
  socket.on('player_search_results', renderPlayerSearchResults);
  socket.on('room_invite', ({ from_name, room }) => {
    const accepted = window.confirm(`${from_name} ti invita a giocare. Vuoi entrare nella stanza ${room}?`);
    socket.emit('answer_invite', { room, accepted });
  });
  socket.on('toast', ({ message }) => showToast(message));
  socket.on('error_notice', ({ message }) => showToast(message));
  socket.on('chat_message', ({ message }) => {
    const list = $('chat-messages');
    const item = document.createElement('div');
    item.className = 'chat-message';
    item.textContent = message;
    list.append(item);
    list.scrollTop = list.scrollHeight;
  });
  socket.on('tutor_hint', ({ fen }) => {
    lessonFen = fen;
    lessonRenderBoard();
  });
  socket.on('tutor_solution', ({ fen }) => {
    lessonFen = fen;
    lessonRenderBoard();
  });
  socket.on('tutor_complete', () => {
    showToast('Hai completato il tutor!');
    $('lesson-panel').classList.add('hidden');
  });
  socket.on('tutor_start', ({ fen }) => {
    lessonFen = fen;
    lessonStart();
  });
})();