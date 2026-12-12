import { candidates } from './alternatives.mjs';
import { firstMove } from './first.mjs';
import {
  evaluatePosition, loadBounds, loadLines, positionProof, quickMove, signedBound
} from './evaluation.mjs';
import {
  analysisCache, analysisKey, continuation, replyBatches, resumeAnalysis, searchProof
} from './analysis-cache.mjs';
import { perfectBookMove, perfectReply, provenReplies } from './perfect.mjs';
import { readRecords, recordRound, turnsSurvived } from './records.mjs';
import { initial, winner, legal, play, aiMove, adjacent } from './game.mjs';
const $ = id => document.getElementById(id);
let state = initial(), history = [], book, busy = true, generation = 0, lastMove = -1;
// Engine colors encode move order. Display the human as blue in both modes.
let second = true;
const humanTurn = () => state.ply % 2 === Number(second);
const humanTurns = () => turnsSurvived(state.ply - Number(second));
const display = value => second ? -value : value;
// The second-player policy remains fixed for survival records. The first
// player can use a finished reply immediately, without awaiting the worker.
const computerMove = () => second
  ? firstMove(state, book, history[1], cache.read(analysisKey(state, true)))
  : aiMove(state, book);
const storage = { get(key) { try { return localStorage.getItem(key); } catch { return null; } }, set(key, value) { try { localStorage.setItem(key, value); } catch {} }, remove(key) { try { localStorage.removeItem(key); } catch {} } };
let showEval = storage.get('colorwars-eval') === 'true';
let showMove = storage.get('colorwars-best-move') === 'true';
let perfect = storage.get('colorwars-perfect') === 'true';
let solving;
const winLimits = [];
const replies = provenReplies();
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
  $('play-first').disabled = $('play-second').disabled = !book;
  $('play-first').setAttribute('aria-pressed', String(!second));
  $('play-second').setAttribute('aria-pressed', String(second));
  updateEvaluation();
  const turn = humanTurns() + Number(humanTurn());
  $('turn-count').textContent = ended ? `${humanTurns()} turns` : `Turn ${turn}`;
  $('shell').classList.toggle('ai-turn', ended ? ended === -1 : !humanTurn());
  $('shell').classList.toggle('opening', state.ply < 2 && !busy);
  $('perfect-toggle').setAttribute('aria-pressed', String(perfect));
  $('undo').disabled = (busy && !solving) || !humanTurns();
  $('hint').textContent = '';
  if (!book) {
    $('headline').textContent = 'Loading…';
  } else if (ended) {
    $('headline').textContent = ended === -1 ? 'AI took the board' : 'You took the board';
  } else if (solving) {
    $('headline').textContent = 'AI is solving…';
    $('hint').textContent = 'This can take a long time. Undo or switch off Perfect AI for a quick reply.';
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
  }
  if (token !== generation) return false;
  const carry = continuation(state, second, analysis, move);
  if (carry && !winner(result.state)) cache.remember(analysisKey(result.state, second), carry);
  state = result.state; history.push(move); render(); return true;
}
async function solveTurn(token) {
  const ply = state.ply;
  // A win must get closer after each move and reply, even if we switch
  // between proofs. A sole unrefuted move inherits the previous guarantee.
  const limit = (winLimits[ply - 2] ?? Infinity) - 2;
  // Already covered defenses must never start another search or flash
  // the solving indicator. Still record the tighter count for this branch.
  const ready = replies.find(state, limit) ?? perfectBookMove(state, book, history[1], limit);
  if (ready) return playProof(ready, limit);
  const job = solving = new AbortController();
  render();
  try {
    const answer = await perfectReply(state, book, history[1], limit, job.signal, visits => {
      const checked = visits < 1e9 ? (visits / 1e6).toFixed(1) + 'M' : (visits / 1e9).toFixed(1) + 'B';
      $('headline').textContent = 'Solving · ' + checked + ' checked';
    }, replies.remember);
    if (token !== generation) return;
    if (!answer) return computerMove(); // The player switched Perfect AI off.
    return playProof(answer, limit);
  } finally {
    if (solving === job) {
      solving = undefined;
      render();
    }
  }
}
function playProof({ move, rank, mate }, limit) {
  winLimits[state.ply] = rank || limit;
  if (mate || Number.isFinite(winLimits[state.ply])) {
    const id = analysisKey(state, second);
    const result = mate ? { mate, move } : { bound: -Math.ceil(winLimits[state.ply] / 2), move };
    replies.remember(id, result);
    const best = cache.record(id, result);
    // Only carry a guarantee that belongs to the move actually played.
    analysis = best.move === move ? best : result;
    displayEvaluation();
  }
  return move;
}
async function humanMove(move) {
  if (busy || !humanTurn() || !legal(state).includes(move)) return;
  cursor = move;
  busy = true; const token = ++generation; render();
  try {
    if (!await animate(move, token)) return;
    if (token !== generation) return;
    if (!winner(state)) {
      // The second-seat survival policy already covers every legal reply.
      const response = second && perfect ? await solveTurn(token) : computerMove();
      if (token !== generation || !await animate(response, token)) return;
    }
    if (token !== generation) return;
    readyForTurn();
    saveGame();
    if (winner(state)) showResults();
  } catch (error) {
    if (token !== generation) return;
    if (second && perfect && !humanTurn()) {
      // A missing worker cannot justify making an estimated move. Restore
      // the playable board so the player can retry or change modes.
      undoTurn();
      $('headline').textContent = 'AI unavailable · Try again';
    } else {
      $('headline').textContent = 'Move interrupted. Start a new game';
    }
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
function restart(goSecond = second, focus = true) {
  second = goSecond;
  ++generation;
  solving?.abort();
  solving = undefined;
  winLimits.length = 0;
  replies.clear();
  cancelMotion();
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  cursor = 12;
  state = initial(); history = []; lastMove = -1; roundId = crypto.randomUUID();
  if (second) {
    lastMove = firstMove(state, book);
    state = play(state, lastMove).state;
    history.push(lastMove);
  }
  saveGame();
  readyForTurn();
  if (focus) focusTile(cursor);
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
  $('try-second').hidden = !finished;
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
function startGame(goSecond = second) {
  if (!book) return;
  const switching = goSecond !== second;
  const playing = busy || (humanTurns() > 0 && !winner(state));
  if (switching && !playing) return restart(goSecond);
  $('warning').hidden = !playing;
  $('other-order').hidden = switching;
  $('confirm-title').textContent = switching ? 'Switch sides?' : 'New game';
  $('confirm-restart').textContent = goSecond ? 'Play second' : 'Play first';
  $('other-order').textContent = goSecond ? 'Play first' : 'Play second';
  $('confirm-restart').onclick = () => restart(goSecond);
  $('confirm').showModal();
}
$('restart').addEventListener('click', () => startGame());
$('other-order').addEventListener('click', () => restart(!second));
$('play-first').addEventListener('click', () => { if (second) startGame(false); });
$('play-second').addEventListener('click', () => { if (!second) startGame(true); });
$('rematch').addEventListener('click', () => restart(true));
$('try-first').addEventListener('click', () => restart(false));
$('try-second').addEventListener('click', () => restart(true));
$('best').addEventListener('click', () => openLeaderboard(!second && Boolean(winner(state))));
$('play-again').addEventListener('click', () => {
  if ($('summary').hidden) $('results').close();
  else restart();
});
$('undo').addEventListener('click', () => {
  if ((busy && !solving) || !humanTurns()) return;
  undoTurn();
});
function undoTurn() {
  ++generation;
  solving?.abort();
  solving = undefined;
  cancelMotion();
  history.splice(humanTurn() ? -2 : -1);
  winLimits.length = history.length;
  state = initial();
  for (const move of history) state = play(state, move).state;
  lastMove = history.at(-1) ?? -1;
  saveGame();
  readyForTurn();
  focusTile(cursor);
}
const cache = analysisCache();
// The build hashes the worker and all of its dependencies into this URL.
const workerURL = new URL('./analysis-worker.mjs', import.meta.url);
cache.restore(storage.get('colorwars-analysis'), workerURL.href);
function saveAnalysis() {
  const snapshot = cache.snapshot(workerURL.href);
  if (snapshot) storage.set('colorwars-analysis', snapshot);
}
let analyst, worker, running, cancelTimer, analyzedState, analysis;
let pondering, replyTurn = false;
function updateReplies(active) {
  if (pondering && (!active || pondering.state !== state)) {
    clearTimeout(pondering.timer);
    pondering = undefined;
    replyTurn = false;
  }
  if (pondering || !active || !second || state.ply < 3) return;
  // Skip very quick taps. The budget runs only while the player thinks,
  // even with both displays hidden. No reply is awaited after a click.
  const job = pondering = { state };
  job.timer = setTimeout(() => {
    job.until = performance.now() + 1000;
    job.batches = replyBatches(job.state, cache);
    requestDepth();
  }, 120);
}
function stopAnalysis() {
  analyst = undefined;
  // Most depths finish quickly. Reuse the worker and its tables unless
  // an expensive, obsolete iteration would hold up the next search.
  if (running && running !== pondering && !cancelTimer) {
    cancelTimer = setTimeout(() => {
      worker.terminate();
      worker = running = cancelTimer = undefined;
      requestDepth();
    }, 80);
  }
}
function requestDepth() {
  if (running) return;
  let job = analyst;
  if (pondering?.batches && (!analyst || replyTurn)) {
    const batch = performance.now() < pondering.until && pondering.batches.next().value;
    if (batch) {
      job = pondering;
      job.request = { ...batch, perfect };
    } else {
      pondering.batches = undefined;
    }
  }
  if (!job) return;
  replyTurn = job === analyst;
  try {
    if (!worker) {
      worker = new Worker(workerURL, { type: 'module' });
      worker.onmessage = ({ target, data: { result, lines, policy } }) => {
        if (target !== worker) return;
        clearTimeout(cancelTimer);
        cancelTimer = undefined;
        const job = running;
        running = undefined;
        if (policy) for (const [id, line] of policy) replies.remember(id, line);
        for (const [id, line] of lines) {
          replies.remember(id, line);
          cache.remember(id, line);
        }
        if (!job.id) {
          requestDepth();
          return;
        }
        const best = cache.record(job.id, result);
        if (analyst !== job) {
          // The old depth finished before cancellation. A queued search
          // can now start with its results, or skip an already solved board.
          if (analyst) {
            analyst = undefined;
            updateEvaluation();
          }
          requestDepth();
          return;
        }
        analysis = best;
        if (best.mate) stopAnalysis();
        displayEvaluation();
        requestDepth();
      };
      worker.onerror = worker.onmessageerror = event => {
        if (event.target === worker) failAnalysis();
      };
    }
    running = job;
    worker.postMessage(job.request);
    job.request = {}; // Continue the same generator on subsequent depths.
  } catch { failAnalysis(); }
}
function failAnalysis() {
  clearTimeout(cancelTimer);
  worker?.terminate();
  worker = running = cancelTimer = analyst = undefined;
  displayEvaluation();
}
let recommended;
function displayMove() {
  const cell = board.children[analysis?.move];
  const next = showMove && cell?.classList.contains('playable') ? cell : undefined;
  if (recommended === next) return;
  recommended?.classList.remove('recommended');
  recommended?.removeAttribute('aria-describedby');
  recommended = next;
  recommended?.classList.add('recommended');
  recommended?.setAttribute('aria-describedby', 'move-hint');
  const i = analysis?.move;
  $('move-hint').textContent = next
    ? `Best move, row ${Math.floor(i / 5) + 1}, column ${i % 5 + 1}` : '';
}
let exploring;
function stopAlternatives() {
  exploring?.worker.terminate();
  exploring = undefined;
}
function exploreWins() {
  if (busy || document.hidden || !humanTurn() || winner(state) ||
      !((analysis?.mate ?? analysis?.bound) > 0)) return;
  // Keep each certified attack even if a faster one replaces the star.
  const move = analysis.move;
  const carry = continuation(state, second, analysis, move);
  if (move != null && carry) cache.rememberWin(analysisKey(play(state, move).state, second), carry);
  if (exploring?.state === state) return;
  const children = candidates(state, second, cache);
  // The exact principal move is already solved. Keep looking at every
  // other board, including moves omitted by the main search.
  if (analysis.mate && move != null && carry) {
    children.delete(analysisKey(play(state, move).state, second));
  }
  if (!children.size) return;
  try {
    const worker = new Worker(new URL('./alternatives-worker.mjs', import.meta.url), { type: 'module' });
    const job = exploring = { state, worker };
    worker.onmessage = ({ data: { id, move, result } }) => {
      if (job !== exploring || job.state !== state) return;
      const turns = result.mate ?? result.bound;
      if (turns > 0) cache.rememberWin(id, result);
      else cache.remember(id, result);
      if (turns > 0 && !analysis.mate && (turns + 1 < analysis.bound ||
          (turns + 1 === analysis.bound && analysis.move == null))) {
        analysis = cache.record(analysisKey(state, second), { bound: turns + 1, move });
        displayEvaluation();
      }
    };
    worker.onerror = worker.onmessageerror = () => {
      if (job === exploring) stopAlternatives();
    };
    worker.postMessage({ children, second, book });
  } catch { stopAlternatives(); }
}
function displayEvaluation() {
  if (showEval || showMove) exploreWins();
  displayMove();
  if ($('evaluation').hidden) return;
  const { percent, label } = evaluatePosition(state, book, second, analysis);
  const turns = analysis?.mate ?? analysis?.bound;
  const moves = Math.abs(turns);
  const description = moves
    ? (turns > 0 ? 'You' : 'AI') + ' can force a win ' + (analysis.mate ? 'in ' : 'within ')
      + moves + (moves === 1 ? ' move' : ' moves') + (analysis.mate ? '' : ' (best found so far)')
    : label;
  $('eval-label').textContent = label;
  $('evaluation').title = description;
  $('eval-depth').hidden = !analyst;
  $('eval-depth').textContent = analysis?.depth ? 'Depth ' + analysis.depth : 'Analyzing';
  $('eval-bar').style.setProperty('--share', percent + '%');
  $('eval-bar').setAttribute('aria-valuenow', percent);
  $('eval-bar').setAttribute('aria-valuetext', description);
}
function updateEvaluation() {
  $('eval-toggle').setAttribute('aria-pressed', String(showEval));
  $('move-toggle').setAttribute('aria-pressed', String(showMove));
  $('evaluation').hidden = !showEval || !book;
  const visible = showEval || showMove;
  const improve = perfect && second;
  const enabled = (visible || improve) && book;
  const waiting = book && humanTurn() && !busy && !winner(state) && !document.hidden;
  updateReplies(waiting);
  const id = analysisKey(state, second);
  const active = enabled && waiting && (visible || (improve && cache.read(id)?.bound < 0));
  if (!active || analyzedState !== state) {
    stopAlternatives();
    stopAnalysis();
  }
  const changed = analyzedState !== state;
  if (changed) {
    analyzedState = state;
    analysis = cache.read(id);
  }
  if (!enabled) return displayMove();
  if (changed || !analysis || (active && !analyst && !analysis.mate)) {
    analysis = cache.record(id, resumeAnalysis(state, second, book, cache.read(id)));
  }
  if (showMove && active && analysis.move == null && !analysis.bound) {
    analysis = { ...analysis, move: quickMove(state) };
  }
  if (active && !analyst && !analysis.mate) {
    const proof = searchProof(state, second, analysis);
    const request = {
      state, second, proof, perfect: improve, incremental: true, after: analysis.depth,
      book: proof?.rank > 7 ? book : undefined
    };
    analyst = { id, request };
    requestDepth();

    // Extra certificates can arrive after several completed depths. Restart
    // for a better guarantee or a missing move that achieves this one.
    const current = state;
    function refresh(loaded) {
      if (!loaded || state !== current || !(showEval || showMove) || analysis?.mate) return;
      const proof = positionProof(state, book);
      const bound = signedBound(state, second, proof);
      const fillsMove = bound === analysis?.bound && proof?.move != null && analysis?.move == null;
      if (!bound || (!fillsMove && Math.abs(bound) >= Math.abs(analysis?.bound ?? Infinity))) return;
      stopAnalysis();
      updateEvaluation();
    }
    loadBounds(book).then(refresh);
    if (second && history.length >= 3) loadLines(book, history[1]).then(refresh);
  }
  displayEvaluation();
}
document.addEventListener('visibilitychange', () => {
  updateEvaluation();
  if (document.hidden) saveAnalysis();
});
window.addEventListener('pagehide', () => { updateReplies(false); stopAlternatives(); stopAnalysis(); saveAnalysis(); });
window.addEventListener('pageshow', updateEvaluation);
$('eval-toggle').addEventListener('click', () => {
  showEval = !showEval;
  storage.set('colorwars-eval', String(showEval));
  updateEvaluation();
});
$('move-toggle').addEventListener('click', () => {
  showMove = !showMove;
  storage.set('colorwars-best-move', String(showMove));
  updateEvaluation();
});
$('perfect-toggle').addEventListener('click', () => {
  perfect = !perfect;
  storage.set('colorwars-perfect', String(perfect));
  $('perfect-toggle').setAttribute('aria-pressed', String(perfect));
  if (!perfect) solving?.abort();
  if (second) stopAnalysis();
  updateEvaluation();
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
  try {
    const data = JSON.parse(storage.get('colorwars-game'));
    if (!data) {
      restart(true, false);
    } else {
      const saved = Array.isArray(data) ? data : data.moves;
      if (typeof data.id === 'string') roundId = data.id;
      second = data.second === true;
      if (!Array.isArray(saved) || (second && saved[0] !== firstMove(state, book))) {
        throw new Error('Invalid saved opening');
      }
      for (const move of saved) {
        // Keep legal replies from earlier versions when playing second.
        // Survival records still require the verified second-player policy.
        if (!second && !humanTurn() && aiMove(state, book) !== move) {
          throw new Error('Invalid saved AI move');
        }
        state = play(state, move).state;
        history.push(move);
      }
      if (!winner(state) && !humanTurn()) throw new Error('Incomplete saved turn');
      lastMove = history.at(-1) ?? -1;
      readyForTurn();
      if (winner(state)) showResults();
    }
  } catch {
    restart(true, false);
  }
} catch (error) {
  $('headline').textContent = 'Couldn’t load the AI';
  $('restart').querySelector('span').textContent = 'Retry';
  $('restart').addEventListener('click', () => location.reload(), { once: true });
  console.error(error);
}
