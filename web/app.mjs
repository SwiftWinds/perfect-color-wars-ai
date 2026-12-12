import { firstMove } from './first.mjs';
import { readRecords, recordRound, turnsSurvived } from './records.mjs';
import { initial, winner, legal, play, aiMove, adjacent } from './game.mjs';
const $ = id => document.getElementById(id);
let state = initial(), history = [], book, busy = true, generation = 0, lastMove = -1;
// Engine colors encode move order. Display the human as blue in both modes.
let second = false;
const humanTurn = () => state.ply % 2 === Number(second);
const humanTurns = () => turnsSurvived(state.ply - Number(second));
const display = value => second ? -value : value;
const computerMove = () => second ? firstMove(state, book, history[1]) : aiMove(state, book);
let cancelSearch, linesRequest;
const winBounds = [];

function stopSearch() {
  cancelSearch?.();
  winBounds.length = history.length;
}

async function verifiedMove() {
  if (second && state.ply >= 4 && !book.lines) {
    const token = generation;
    // Only the edge-center and diagonal openings need the extra lines.
    if ([2, 6, 8, 10, 14, 16, 18, 22].includes(history[1])) {
      linesRequest ??= fetch('./lines.bin').then(async response => {
        if (!response.ok) throw new Error('Proof download failed');
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength % 12) throw new Error('Incomplete proof download');
        book.lines = new DataView(bytes);
      }).catch(() => { linesRequest = undefined; }); // A failed download cannot authorize a guess
      await linesRequest;
      if (token !== generation) return null;
    }
  }
  const known = computerMove();
  if (!second || !state.ply) return known;
  // Never trade a forced win for an indefinitely reset search horizon.
  // Between our decisions exactly two plies have elapsed. A sole
  // non-refuted option inherits any previous guarantee.
  const ply = state.ply;
  const bound = (winBounds[ply - 2] ?? Infinity) - 2;
  if (known !== null) {
    // Opening transpositions can replace a line with an equally good
    // result of different length. They are only used through ply eight.
    winBounds[ply] = ply <= 8 ? Infinity : bound;
    return known;
  }
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
  try {
    const result = await new Promise((resolve, reject) => {
      cancelSearch = () => resolve(null);
      render();
      $('headline').textContent = 'AI is solving…';
      $('hint').textContent = 'Checking possible moves. You can undo or start a new game.';
      worker.onmessage = ({ data }) => {
        if (data.answer) resolve(data.answer);
        else {
          const count = data.visits < 1e9 ? (data.visits / 1e6).toFixed(1) + 'M' : (data.visits / 1e9).toFixed(1) + 'B';
          $('headline').textContent = 'Solving · ' + count + ' checked';
        }
      };
      worker.onerror = reject;
      worker.postMessage({ state, bound, book });
    });
    if (!result) return null;
    winBounds[ply] = result.rank || bound;
    return result.move;
  } finally {
    worker.terminate();
    cancelSearch = undefined;
  }
}
const storage = { get(key) { try { return localStorage.getItem(key); } catch { return null; } }, set(key, value) { try { localStorage.setItem(key, value); } catch {} }, remove(key) { try { localStorage.removeItem(key); } catch {} } };
let sound = storage.get('colorwars-sound') !== 'false', audio;
let roundId = crypto.randomUUID(), records = readRecords(storage.get('colorwars-records'));
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const animations = new Set();
function motion(element, frames, options) {
  if (reducedMotion.matches) return Promise.resolve();
  const animation = element.animate(frames, options); animations.add(animation);
  return animation.finished.catch(() => {}).finally(() => animations.delete(animation));
}
function cancelMotion() { for (const orb of board.querySelectorAll('.orb')) for (const a of orb.getAnimations()) a.cancel(); for (const animation of animations) animation.cancel(); animations.clear(); $('flights').replaceChildren(); }
const board = $('board');
for (let i = 0; i < 25; i++) {
  const button = document.createElement('button');
  button.className = 'cell'; button.dataset.cell = i;
  const orb = document.createElement('span'); orb.className = 'orb empty'; orb.setAttribute('aria-hidden', 'true');
  for (let dot = 0; dot < 4; dot++) orb.append(document.createElement('i'));
  button.append(orb); board.append(button);
}
function tone(burst = false) {
  if (!sound) return;
  try {
    audio ??= new AudioContext();
    const oscillator = audio.createOscillator(), gain = audio.createGain();
    oscillator.type = 'sine'; oscillator.frequency.setValueAtTime(burst ? 260 : 460, audio.currentTime);
    oscillator.frequency.exponentialRampToValueAtTime(burst ? 520 : 320, audio.currentTime + .1);
    gain.gain.setValueAtTime(.035, audio.currentTime); gain.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .12);
    oscillator.connect(gain).connect(audio.destination); oscillator.start(); oscillator.stop(audio.currentTime + .13);
  } catch { /* Audio is optional; the game remains playable */ }
}
// Rove one tab stop across the board. Keep unavailable tiles inspectable with
// arrow keys and retain focus through both halves of a turn.
let cursor = 12;
function focusTile(i) {
  board.children[cursor].tabIndex = -1;
  cursor = i;
  board.children[i].tabIndex = 0;
  board.children[i].focus({ preventScroll: true });
}
board.addEventListener('keydown', event => {
  const directions = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -5, ArrowDown: 5 };
  const delta = directions[event.key];
  if (!delta) return;
  event.preventDefault();
  const current = Number(event.target.dataset.cell);
  const next = current + delta;
  if (next < 0 || next >= 25) return;
  if (Math.abs(delta) === 1 && Math.floor(current / 5) !== Math.floor(next / 5)) return;
  focusTile(next);
});

function draw(cells = state.board) {
  const available = new Set(!busy && humanTurn() ? legal(state) : []);
  [...board.children].forEach((button, i) => {
    const value = display(cells[i]), count = Math.abs(value);
    button.classList.toggle('playable', available.has(i));
    button.classList.toggle('last', i === lastMove);
    button.tabIndex = i === cursor ? 0 : -1;
    button.setAttribute('aria-disabled', String(!available.has(i)));
    // The opening preview uses the same hidden piece as the actual placement.
    if (button.dataset.value === String(value)) return;
    const piece = value ? `${value > 0 ? 'blue' : 'red'}, ${count} ${count === 1 ? 'dot' : 'dots'}` : 'empty';
    button.dataset.value = value;
    button.dataset.owner = Math.sign(value);
    button.setAttribute('aria-label', `Row ${Math.floor(i / 5) + 1}, column ${i % 5 + 1}, ${piece}`);
    const orb = button.firstElementChild;
    orb.classList.toggle('empty', !value);
    orb.classList.toggle('red', value < 0);
    orb.dataset.dots = Math.min(4, count || 3);
  });
  $('blue-score').textContent = cells.filter(v => display(v) > 0).length;
  $('red-score').textContent = cells.filter(v => display(v) < 0).length;
}

function readyForTurn() {
  busy = false;
  const moves = legal(state);
  // If a burst or a capture took the current tile, move to the closest blue one.
  if (moves.length && !moves.includes(cursor)) {
    const distance = i => Math.abs(i % 5 - cursor % 5) + Math.abs(Math.floor(i / 5) - Math.floor(cursor / 5));
    cursor = moves.sort((a, b) => distance(a) - distance(b))[0];
  }
  render();
  if (board.contains(document.activeElement)) focusTile(cursor);
}

function render() {
  draw();
  const ended = display(winner(state));
  $('order').disabled = !book;
  $('order').textContent = second ? 'You go second · Play first ⇄' : 'You go first · Play second ⇄';
  const turn = humanTurns() + Number(humanTurn());
  $('turn-count').textContent = ended ? `${humanTurns()} turns` : `Turn ${turn}`;
  $('shell').classList.toggle('ai-turn', ended ? ended === -1 : !humanTurn());
  $('shell').classList.toggle('opening', state.ply < 2 && !busy);
  $('undo').disabled = (busy && !cancelSearch) || !humanTurns();
  $('hint').textContent = '';
  if (!book) {
    $('headline').textContent = 'Loading…';
  } else if (ended) {
    $('headline').textContent = ended === -1 ? 'AI took the board' : 'You took the board';
  } else if (busy) {
    $('headline').textContent = !humanTurn() ? 'AI’s turn…' : 'Your move…';
  } else {
    const opening = state.ply < 2;
    const action = matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Select';
    const charged = state.board.every(v => display(v) <= 0 || display(v) === 3);
    $('headline').textContent = opening ? 'Pick a starting tile' :
      charged ? `${action} blue to burst!` : `${action} blue to add a dot`;
    $('hint').textContent = opening ? 'Place three blue dots on an empty tile' :
      `Your turn. Tiles held by you, ${$('blue-score').textContent}. Tiles held by the AI, ${$('red-score').textContent}.`;
  }
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function animate(move, token) {
  if (token !== generation) return false;
  const result = play(state, move), sign = state.ply % 2 ? -1 : 1;
  lastMove = move; tone();
  const added = [...state.board];
  added[move] = state.ply < 2 ? sign * 3 : added[move] + sign;
  draw(added);
  const tapped = board.children[move].firstElementChild;
  await motion(tapped, [{ transform: 'scale(1)' }, { transform: 'scale(1.13)', offset: .4 }, { transform: 'scale(1)' }], { duration: 160, easing: 'ease-out' });
  for (const frame of result.frames) {
    if (token !== generation) return false;
    const flights = [], moves = [];
    for (const source of [...new Set(frame.burst)]) {
      const from = board.children[source];
      moves.push(motion(from.firstElementChild, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.3)' }], { duration: 170, easing: 'ease-in', fill: 'forwards' }));
      if (reducedMotion.matches) continue;
      for (const target of adjacent[source]) {
        const to = board.children[target], flight = document.createElement('span');
        flight.className = `flight${display(sign) < 0 ? ' red' : ''}`;
        const size = from.clientWidth * .77;
        const left = from.offsetLeft + (from.clientWidth - size) / 2;
        const top = from.offsetTop + (from.clientHeight - size) / 2 - from.clientHeight * .025;
        Object.assign(flight.style, { left: `${left}px`, top: `${top}px`, width: `${size}px`, height: `${size}px` });
        $('flights').append(flight); flights.push(flight);
        moves.push(motion(flight, [
          { transform: 'translate(0,0) scale(.65)', opacity: .95 },
          { transform: `translate(${to.offsetLeft-from.offsetLeft}px,${to.offsetTop-from.offsetTop}px) scale(.7)`, opacity: .95 }
        ], { duration: 200, easing: 'cubic-bezier(.35,0,.4,1)', fill: 'forwards' }));
      }
    }
    await Promise.all(moves);
    for (const flight of flights) flight.remove();
    if (token !== generation) return false;
    // Clear the temporary burst transforms before showing the exact engine result.
    for (const source of new Set(frame.burst)) board.children[source].firstElementChild.getAnimations().forEach(a => a.cancel());
    draw(frame.board); tone(true);
    if (!reducedMotion.matches) await pause(35);
  }
  if (token !== generation) return false;
  state = result.state; history.push(move); render(); return true;
}
async function humanMove(move) {
  if (busy || !humanTurn() || !legal(state).includes(move)) return;
  cursor = move;
  busy = true; const token = ++generation; render();
  try {
    if (!await animate(move, token)) return;
    if (!winner(state)) {
      await pause(reducedMotion.matches ? 150 : 380);
      if (token !== generation) return;
      const answer = await verifiedMove();
      if (token !== generation || answer === null) return;
      if (!await animate(answer, token)) return;
    }
    if (token !== generation) return;
    readyForTurn();
    saveGame();
    if (winner(state)) showResults();
  } catch (error) {
    if (token !== generation) return;
    $('headline').textContent = 'Move interrupted. Start a new game';
    console.error(error);
  }
}
board.addEventListener('click', event => {
  const button = event.target.closest('[data-cell]');
  if (!button || busy || winner(state)) return;
  if (button.classList.contains('playable')) {
    humanMove(Number(button.dataset.cell));
  } else {
    for (const piece of board.querySelectorAll('.playable .orb')) {
      motion(piece, [{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }], { duration: 280 });
    }
  }
});
function saveGame() { storage.set('colorwars-game', JSON.stringify({ id: roundId, second, moves: history })); }
function restart(goSecond = second) {
  second = goSecond;
  ++generation;
  cancelMotion();
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  cursor = 12;
  state = initial(); history = []; stopSearch(); lastMove = -1; roundId = crypto.randomUUID();
  if (second) {
    lastMove = computerMove();
    state = play(state, lastMove).state;
    history.push(lastMove);
  }
  saveGame();
  readyForTurn();
  focusTile(cursor);
}
function showResults() {
  if (second) {
    const turns = humanTurns();
    $('outcome-title').textContent = winner(state) === -1 ? 'You won!' : 'AI wins';
    $('outcome-detail').textContent = `You played second · ${turns} ${turns === 1 ? 'turn' : 'turns'}`;
    afterDialog(() => $('outcome').showModal());
    return;
  }
  const turns = humanTurns(), oldBest = Math.max(0, ...records.map(r => r.turns));
  const result = recordRound(records, { id: roundId, turns, time: Date.now() });
  records = result.records; storage.set('colorwars-records', JSON.stringify(records));
  $('survival-turns').textContent = turns;
  $('record-badge').textContent = result.isNewRecord ? 'NEW PERSONAL BEST!' : 'ROUND COMPLETE';
  $('results').classList.toggle('new-record', result.isNewRecord);
  $('record-message').textContent = result.isNewRecord
    ? (oldBest ? `You beat your best of ${oldBest} turns` : 'Your first score is on the board')
    : `Your best is ${Math.max(turns, oldBest)} turns`;
  updateBest();
  afterDialog(() => openLeaderboard(true));
}
function afterDialog(show) {
  // A round can finish while the player is reading help or confirming a restart.
  const modal = document.querySelector('dialog[open]');
  if (modal) {
    const token = generation;
    modal.addEventListener('close', () => {
      if (token === generation) show();
    }, { once: true });
  } else show();
}
function updateBest() {
  const best = records[0]?.turns;
  $('best-count').textContent = best ?? '–';
  $('best').setAttribute('aria-label', best ? `Best score, ${best} turns. View scores` : 'Best scores');
}
function openLeaderboard(finished = false) {
  $('summary').hidden = !finished;
  $('play-again').textContent = finished ? 'Try again' : 'Back to game';
  $('empty-records').hidden = records.length > 0;
  $('leaderboard').replaceChildren(...records.map((r, i) => {
    const current = finished && r.id === roundId;
    const row = document.createElement('li'); row.className = current ? 'current-round' : '';
    const rank = document.createElement('span'); rank.className = 'rank'; rank.textContent = i + 1;
    const when = document.createElement('span'); when.textContent = current ? 'This round' : new Date(r.time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const score = document.createElement('strong'); score.textContent = `${r.turns} turns`;
    row.append(rank, when, score); return row;
  }));
  $('results').showModal();
  $('results').scrollTop = 0;
  $('leaderboard').scrollTop = 0;
}
$('restart').addEventListener('click', () => {
  if (!book) return;
  $('warning').hidden = Boolean(winner(state)) || (!busy && !humanTurns());
  $('confirm-restart').classList.toggle('primary', !second);
  $('second').classList.toggle('primary', second);
  $('confirm').showModal();
});
$('order').addEventListener('click', () => {
  if (busy || (humanTurns() && !winner(state))) $('restart').click();
  else restart(!second);
});
$('confirm-restart').addEventListener('click', () => restart(false));
$('second').addEventListener('click', () => restart(true));
$('rematch').addEventListener('click', () => restart(true));
$('best').addEventListener('click', () => openLeaderboard(!second && Boolean(winner(state))));
$('play-again').addEventListener('click', () => {
  if ($('summary').hidden) $('results').close();
  else restart();
});
$('undo').addEventListener('click', () => {
  if ((busy && !cancelSearch) || !humanTurns()) return;
  ++generation; cancelMotion(); history.splice(humanTurn() ? -2 : -1);
  stopSearch();
  state = initial();
  for (const move of history) state = play(state, move).state;
  lastMove = history.at(-1) ?? -1;
  saveGame();
  readyForTurn();
  focusTile(cursor);
});
function updateSound() {
  $('sound').setAttribute('aria-pressed', String(sound));
  $('sound').title = sound ? 'Mute sound' : 'Turn sound on';
}
$('sound').addEventListener('click', () => {
  sound = !sound;
  storage.set('colorwars-sound', String(sound));
  updateSound();
  tone();
});
$('help').addEventListener('click', () => $('instructions').showModal());
updateSound();
updateBest();
render();
try {
  const [response, extra] = await Promise.all([fetch('./book.json'), fetch('./first.json')]);
  if (!response.ok) throw new Error('AI download failed');
  if (!extra.ok) throw new Error('First-player strategy download failed');
  const strategy = await response.json();
  Object.assign(strategy.entries, await extra.json());
  book = strategy;
  const token = generation;
  try {
    const data = JSON.parse(storage.get('colorwars-game') || '[]');
    const saved = Array.isArray(data) ? data : data.moves;
    if (typeof data.id === 'string') roundId = data.id;
    second = data.second === true;
    if (!Array.isArray(saved)) throw new Error('Incomplete saved turn');
    for (const move of saved) {
      if (!humanTurn()) {
        const answer = await verifiedMove();
        if (generation !== token) break;
        if (answer !== move) {
          // A previous version may have guessed here. Keep the valid
          // prefix and replace that reply before accepting further input.
          if (!second) throw new Error('Invalid saved AI move');
          state = play(state, answer).state;
          history.push(answer);
          saveGame();
          break;
        }
      }
      state = play(state, move).state; history.push(move);
    }
    if (generation === token) {
      if (!winner(state) && !humanTurn()) throw new Error('Incomplete saved turn');
      lastMove = history.at(-1) ?? -1;
    }
  } catch {
    if (generation === token) restart(second);
  }
  if (generation === token) {
    readyForTurn();
    if (winner(state)) showResults();
  }
} catch (error) {
  $('headline').textContent = 'Couldn’t load the AI';
  $('restart').querySelector('span').textContent = 'Retry';
  $('restart').addEventListener('click', () => location.reload(), { once: true });
  console.error(error);
}
