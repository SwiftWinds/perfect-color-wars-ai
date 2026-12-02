#pragma once
// Exact, depth-indexed proof DAG for explicit multiplayer coalition claims.
#include <algorithm>
#include <array>
#include <chrono>
#include <cstdint>
#include <deque>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <unordered_map>
#include <unordered_set>
#include <vector>
using Clock = std::chrono::steady_clock;
constexpr uint64_t INF = uint64_t(1) << 50;
int W, N, C, CONTROL, GOAL;
std::vector<int> adj[81];
int SYM[8][81], COMP[8][8], INV[8];
Clock::time_point deadline;
struct Timeout {};
struct State {
  std::array<uint8_t, 81> b{};
  uint8_t turn = 1, placed = 0, winner = 0;
};
int owner(int v) { return v ? (v - 1) / 3 + 1 : 0; }
int count(int v) { return v ? (v - 1) % 3 + 1 : 0; }
void init() {
  C = W * W;
  for (int i = 0; i < C; i++) {
    if (i >= W)
      adj[i].push_back(i - W);
    if (i < C - W)
      adj[i].push_back(i + W);
    if (i % W)
      adj[i].push_back(i - 1);
    if (i % W < W - 1)
      adj[i].push_back(i + 1);
    for (int t = 0; t < 8; t++) {
      int r = i / W, c = i % W;
      if (t >= 4)
        c = W - 1 - c;
      for (int k = 0; k < t % 4; k++) {
        int x = r;
        r = c;
        c = W - 1 - x;
      }
      SYM[t][i] = r * W + c;
    }
  }
  for (int a = 0; a < 8; a++)
    for (int b = 0; b < 8; b++)
      for (int c = 0; c < 8; c++) {
        bool ok = true;
        for (int i = 0; i < C; i++)
          ok &= SYM[a][SYM[b][i]] == SYM[c][i];
        if (ok)
          COMP[a][b] = c;
      }
  for (int a = 0; a < 8; a++)
    for (int b = 0; b < 8; b++)
      if (COMP[a][b] == 0)
        INV[a] = b;
}
std::vector<int> moves(const State &s) {
  std::vector<int> m;
  if (s.winner)
    return m;
  for (int i = 0; i < C; i++)
    if (s.placed < N ? s.b[i] == 0 : owner(s.b[i]) == s.turn)
      m.push_back(i);
  return m;
}

State play(State s, int m) {
  if (s.placed < N) {
    s.b[m] = (s.turn - 1) * 3 + 3;
    s.placed++;
  } else if (count(s.b[m]) != 3) {
    ++s.b[m];
  } else {
    std::array<int, 81> counts{}, colors{};
    // Along a shortest path the pulse count drops by at most three each wave.
    // This many pulses reach every cell. The remaining counts fit in a byte
    // even if a cell receives pulses from all four neighbors on a 9×9 board.
    const unsigned capture_all = 3 * (2 * (W - 1) - 1) + 1;
    std::array<uint8_t, 81> pulses{}, incoming{};
    for (int i = 0; i < C; ++i) {
      counts[i] = count(s.b[i]);
      colors[i] = owner(s.b[i]);
    }
    counts[m] = 4;
    pulses[m] = 1;
    std::array<int, 81> wave{}, following{}, touched{};
    wave[0] = m;
    int wave_size = 1;
    unsigned waves = 0;
    while (wave_size) {
      int touched_count = 0, following_count = 0;
      // A wave occupies only one checkerboard parity. Its sources do not touch
      // each other, so the order of pulses cannot affect the result.
      for (int index = 0; index < wave_size; ++index) {
        int i = wave[index];
        for (int j : adj[i]) {
          if (!incoming[j])
            touched[touched_count++] = j;
          incoming[j] += pulses[i];
        }
        counts[i] = colors[i] = 0;
        pulses[i] = 0;
      }
      bool captures_all = false;
      for (int index = 0; index < touched_count; ++index) {
        int j = touched[index];
        uint64_t increment = incoming[j];
        incoming[j] = 0;
        uint64_t until_three = counts[j] < 3 ? 3 - counts[j] : 0;
        if (increment > until_three) {
          const unsigned queued = increment - until_three;
          if (queued >= capture_all) {
            captures_all = true;
            break;
          }
          following[following_count++] = j;
          pulses[j] = queued;
        }
        // Values beyond 3 are interchangeable until this cell is cleared.
        counts[j] = increment > until_three ? 4 : counts[j] + int(increment);
        colors[j] = s.turn;
      }
      unsigned alive = 0;
      for (int i = 0; i < C; ++i)
        if (counts[i]) alive |= 1 << (colors[i] - 1);
      if (captures_all || (alive && !(alive & (alive - 1)))) {
        s.winner = s.turn;
        s.b.fill(0);
        break;
      }
      std::copy_n(following.begin(), following_count, wave.begin());
      wave_size = following_count;
      if ((++waves & 31) == 0 && Clock::now() >= deadline)
        throw Timeout{};
    }
    if (!s.winner)
      for (int i = 0; i < C; ++i)
        s.b[i] = counts[i] ? (colors[i] - 1) * 3 + counts[i] : 0;
  }
  s.turn = s.turn % N + 1;
  if (s.placed == N && !s.winner) {
    unsigned present = 0;
    for (int i = 0; i < C; ++i)
      if (s.b[i])
        present |= 1 << (owner(s.b[i]) - 1);
    while (!(present & (1 << (s.turn - 1))))
      s.turn = s.turn % N + 1;
  }
  return s;
}
struct Key {
  std::array<uint64_t, 6> x{};
  uint32_t meta = 0;
  bool operator==(const Key &o) const { return x == o.x && meta == o.meta; }
};
struct Hash {
  size_t operator()(const Key &k) const {
    uint64_t h = k.meta + 0x9e3779b97f4a7c15ULL;
    for (uint64_t x : k.x) {
      x ^= x >> 30;
      x *= 0xbf58476d1ce4e5b9ULL;
      h ^= x + (h << 6) + (h >> 2);
    }
    return h;
  }
};
struct Canon {
  Key key;
  State s;
  int symmetry;
};

Canon canonical(const State &s, int depth) {
  int best = 0;
  for (int t = 1; t < 8; ++t) {
    const auto &candidate = SYM[INV[t]];
    const auto &previous = SYM[INV[best]];
    for (int i = 0; i < C; ++i) {
      auto a = s.b[candidate[i]], b = s.b[previous[i]];
      if (a != b) {
        if (a < b) best = t;
        break;
      }
    }
  }
  Canon result{{}, s, best};
  result.key.meta = depth | (s.turn << 10) | (s.placed << 14);
  const auto &source = SYM[INV[best]];
  for (int i = 0; i < C; ++i) {
    auto v = s.b[source[i]];
    result.s.b[i] = v;
    result.key.x[i / 16] |= uint64_t(v) << (4 * (15 - i % 16));
  }
  return result;
}
