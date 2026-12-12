import { readRecords, recordRound, turnsSurvived } from './records.mjs';
import { initial, winner, legal, play, aiMove, adjacent } from './game.mjs';
const $ = id => document.getElementById(id);
let state = initial(), history = [], book, busy = true, generation = 0, lastMove = -1;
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
  const available = new Set(!busy && state.ply % 2 === 0 ? legal(state) : []);
  [...board.children].forEach((button, i) => {
    const value = cells[i], count = Math.abs(value);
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
  $('blue-score').textContent = cells.filter(v => v > 0).length;
  $('red-score').textContent = cells.filter(v => v < 0).length;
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
  const ended = winner(state);
  const turn = Math.floor(state.ply / 2) + 1;
  $('turn-count').textContent = ended ? `${turnsSurvived(state.ply)} turns` : `Turn ${turn}`;
  $('shell').classList.toggle('ai-turn', state.ply % 2 === 1 || ended === -1);
  $('shell').classList.toggle('opening', !state.ply && !busy);
  $('undo').disabled = busy || history.length < 2;
  $('hint').textContent = '';
  if (!book) {
    $('headline').textContent = 'Loading…';
  } else if (ended) {
    $('headline').textContent = ended === -1 ? 'AI took the board' : 'You took the board';
  } else if (busy) {
    $('headline').textContent = state.ply % 2 ? 'AI’s turn…' : 'Your move…';
  } else {
    const opening = !state.ply;
    const action = matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Select';
    const charged = state.board.every(v => v <= 0 || v === 3);
    $('headline').textContent = opening ? 'Pick a starting tile' :
      charged ? `${action} blue to burst!` : `${action} blue to add a dot`;
    $('hint').textContent = opening ? 'Place three blue dots on any tile' :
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
        flight.className = `flight${sign < 0 ? ' red' : ''}`;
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
  if (busy || state.ply % 2 || !legal(state).includes(move)) return;
  cursor = move;
  busy = true; const token = ++generation; render();
  try {
    if (!await animate(move, token)) return;
    if (!winner(state)) {
      await pause(reducedMotion.matches ? 150 : 380);
      if (token !== generation) return;
      if (!await animate(aiMove(state, book), token)) return;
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
function saveGame() { storage.set('colorwars-game', JSON.stringify({ id: roundId, moves: history })); }
function restart() {
  ++generation;
  cancelMotion();
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  cursor = 12;
  state = initial(); history = []; lastMove = -1; roundId = crypto.randomUUID();
  storage.remove('colorwars-game');
  readyForTurn();
  focusTile(cursor);
}
function showResults() {
  const turns = turnsSurvived(state.ply), oldBest = Math.max(0, ...records.map(r => r.turns));
  const result = recordRound(records, { id: roundId, turns, time: Date.now() });
  records = result.records; storage.set('colorwars-records', JSON.stringify(records));
  $('survival-turns').textContent = turns;
  $('record-badge').textContent = result.isNewRecord ? 'NEW PERSONAL BEST!' : 'ROUND COMPLETE';
  $('results').classList.toggle('new-record', result.isNewRecord);
  $('record-message').textContent = result.isNewRecord
    ? (oldBest ? `You beat your best of ${oldBest} turns` : 'Your first score is on the board')
    : `Your best is ${Math.max(turns, oldBest)} turns`;
  updateBest();
  // A round can finish while the player is reading help or confirming a restart.
  const modal = document.querySelector('#instructions[open], #confirm[open]');
  if (modal) {
    const token = generation;
    modal.addEventListener('close', () => {
      if (token === generation) openLeaderboard(true);
    }, { once: true });
  } else openLeaderboard(true);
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
  if (!winner(state) && (state.ply || busy)) $('confirm').showModal();
  else restart();
});
$('confirm-restart').addEventListener('click', restart);
$('best').addEventListener('click', () => openLeaderboard(Boolean(winner(state))));
$('play-again').addEventListener('click', () => {
  if ($('summary').hidden) $('results').close();
  else restart();
});
$('undo').addEventListener('click', () => {
  if (busy || history.length < 2) return;
  ++generation; cancelMotion(); history.splice(-2); state = initial();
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
  const response = await fetch('./book.json'); if (!response.ok) throw new Error('AI download failed');
  book = await response.json();
  try {
    const data = JSON.parse(storage.get('colorwars-game') || '[]');
    const saved = Array.isArray(data) ? data : data.moves;
    if (typeof data.id === 'string') roundId = data.id;
    if (!Array.isArray(saved) || saved.length % 2) throw new Error('Incomplete saved turn');
    for (const move of saved) {
      if (state.ply % 2 && move !== aiMove(state, book)) throw new Error('Invalid saved AI move');
      state = play(state, move).state; history.push(move);
    }
    lastMove = history.at(-1) ?? -1;
  } catch { state = initial(); history = []; storage.remove('colorwars-game'); }
  readyForTurn();
  if (winner(state)) showResults();
} catch (error) {
  $('headline').textContent = 'Couldn’t load the AI';
  $('restart').querySelector('span').textContent = 'Retry';
  $('restart').addEventListener('click', () => location.reload(), { once: true });
  console.error(error);
}
