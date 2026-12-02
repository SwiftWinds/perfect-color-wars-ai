import { readRecords, recordRound, turnsSurvived } from './records.mjs';
import { initial, winner, legal, play, aiMove, adjacent } from './game.mjs';
const $ = id => document.getElementById(id);
let state = initial(), history = [], book, busy = true, generation = 0, lastMove = -1;
const storage = { get(key) { try { return localStorage.getItem(key); } catch { return null; } }, set(key, value) { try { localStorage.setItem(key, value); } catch {} }, remove(key) { try { localStorage.removeItem(key); } catch {} } };
let sound = storage.get('colorwars-sound') === 'true', audio;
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
function draw(cells = state.board) {
  const available = new Set(!busy && state.ply % 2 === 0 ? legal(state) : []);
  [...board.children].forEach((button, i) => {
    const value = cells[i], dots = Math.min(4, Math.abs(value)), color = value > 0 ? 'blue' : 'red';
    button.classList.toggle('playable', available.has(i));
    button.classList.toggle('last', i === lastMove);
    button.dataset.owner = Math.sign(value);
    button.disabled = !available.has(i);
    button.setAttribute('aria-label', `Row ${Math.floor(i / 5) + 1}, column ${i % 5 + 1}, ${value ? `${color}, ${Math.abs(value)} dots` : 'empty'}`);
    const orb = button.firstElementChild;
    orb.classList.toggle('empty', !value);
    orb.classList.toggle('red', value < 0);
    orb.dataset.dots = dots;
  });
  $('blue-score').textContent = cells.filter(v => v > 0).length;
  $('red-score').textContent = cells.filter(v => v < 0).length;
}
function render() {
  const ended = winner(state);
  $('turn-count').textContent = ended ? `${turnsSurvived(state.ply)} TURNS SURVIVED` : `TURN ${Math.floor(state.ply / 2) + 1}`;
  $('shell').classList.toggle('ai-turn', state.ply % 2 === 1 || ended === -1);
  $('shell').classList.toggle('started', state.ply > 0);
  $('shell').classList.toggle('game-over', Boolean(ended));
  $('undo').disabled = busy || history.length < 2;
  $('sound').setAttribute('aria-pressed', String(sound)); $('sound').querySelector('span').textContent = sound ? 'Sound on' : 'Sound off';
  if (ended) {
    $('eyebrow').textContent = 'GAME OVER'; $('headline').textContent = ended === -1 ? 'Red takes the board' : 'You took the board';
    $('hint').textContent = `${state.ply} moves. One more round?`;
    $('status').textContent = 'Try a different opening — every game is a new challenge';
  } else if (state.ply % 2) {
    $('eyebrow').textContent = 'PERFECT AI'; $('headline').textContent = 'Red is making its move';
    $('hint').textContent = 'Watch for the chain reaction'; $('status').textContent = 'Thinking a few moves ahead? Try all of them.';
  } else {
    $('eyebrow').textContent = state.ply ? 'YOUR TURN' : 'MAKE THE FIRST MOVE';
    $('headline').textContent = state.ply ? 'Make your next move' : 'Pick your starting square';
    $('hint').textContent = state.ply ? 'Tap a blue circle to add a dot' : 'You start with three dots. Make them count.';
    $('status').textContent = state.ply ? `Move ${state.ply + 1} · Blue is yours` : '5 × 5 board · chain reactions at 4 dots';
  }
  draw();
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
        const size = from.clientWidth * .79;
        const left = from.offsetLeft + (from.clientWidth - size) / 2;
        const top = from.offsetTop + (from.clientHeight - size) / 2;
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
  busy = true; const token = ++generation; render();
  try {
    if (!await animate(move, token)) return;
    if (!winner(state)) {
      await pause(380);
      if (token !== generation) return;
      if (!await animate(aiMove(state, book), token)) return;
    }
    if (token !== generation) return;
    busy = false; render(); saveGame(); if (winner(state)) showResults();
  } catch (error) {
    if (token !== generation) return;
    busy = false; $('headline').textContent = 'Something interrupted the game'; $('hint').textContent = 'Start a new game to try again'; draw();
    console.error(error);
  }
}
board.addEventListener('click', event => { const button = event.target.closest('[data-cell]'); if (button) humanMove(Number(button.dataset.cell)); });
function saveGame() { storage.set('colorwars-game', JSON.stringify({ id: roundId, moves: history })); }
function restart() {
  ++generation; cancelMotion(); $('instructions').close(); $('results').close();
  state = initial(); history = []; lastMove = -1; roundId = crypto.randomUUID();
  busy = !book; storage.remove('colorwars-game'); render();
}
function showResults() {
  const turns = turnsSurvived(state.ply), oldBest = Math.max(0, ...records.map(r => r.turns));
  const result = recordRound(records, { id: roundId, turns, time: Date.now() });
  records = result.records; storage.set('colorwars-records', JSON.stringify(records));
  $('survival-turns').textContent = turns;
  $('record-badge').textContent = result.isNewRecord ? 'NEW PERSONAL BEST!' : 'ROUND COMPLETE';
  $('results').classList.toggle('new-record', result.isNewRecord);
  $('record-message').textContent = result.isNewRecord ? (oldBest ? `You beat your best of ${oldBest} turns` : 'Your first score is on the board') : `Personal best: ${Math.max(turns, oldBest)} turns`;
  $('leaderboard').replaceChildren(...records.map((r, i) => {
    const row = document.createElement('li'); row.className = r.id === roundId ? 'current-round' : '';
    const rank = document.createElement('span'); rank.className = 'rank'; rank.textContent = i + 1;
    const when = document.createElement('span'); when.textContent = r.id === roundId ? 'This round' : new Date(r.time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const score = document.createElement('strong'); score.textContent = `${r.turns} turns`;
    row.append(rank, when, score); return row;
  }));
  $('results').showModal();
}
$('restart').addEventListener('click', restart);
$('play-again').addEventListener('click', restart);
$('close-results').addEventListener('click', () => $('results').close());
$('undo').addEventListener('click', () => {
  if (busy || history.length < 2) return;
  ++generation; cancelMotion(); $('instructions').close(); history.splice(-2); state = initial();
  for (const move of history) state = play(state, move).state;
  lastMove = history.at(-1) ?? -1; saveGame(); render();
});
$('sound').addEventListener('click', () => { sound = !sound; storage.set('colorwars-sound', String(sound)); tone(); render(); });
$('menu').addEventListener('click', () => $('instructions').showModal());
$('resume').addEventListener('click', () => $('instructions').close());
$('instructions').querySelectorAll('.close').forEach(el => el.addEventListener('click', () => $('instructions').close()));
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
  busy = false; render(); if (winner(state)) showResults();
} catch (error) { $('headline').textContent = 'The AI couldn’t load'; $('hint').textContent = 'Refresh the page to reconnect'; console.error(error); }
