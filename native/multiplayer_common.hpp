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
  } else {
    std::array<int, 81> o{}, v{};
    for (int i = 0; i < C; i++) {
      o[i] = owner(s.b[i]);
      v[i] = count(s.b[i]);
    }
    ++v[m];
    std::vector<int> wave;
    if (v[m] >= 4)
      wave.push_back(m);
    unsigned pulses = 0;
    while (!wave.empty()) {
      std::vector<int> next;
      for (int i : wave) {
        for (int j : adj[i]) {
          o[j] = s.turn;
          ++v[j];
          if (v[j] >= 4)
            next.push_back(j);
        }
        o[i] = v[i] = 0;
        if ((++pulses & 1023) == 0 && Clock::now() >= deadline)
          throw Timeout{};
      }
      unsigned alive = 0;
      for (int i = 0; i < C; i++)
        if (v[i])
          alive |= 1 << (o[i] - 1);
      if (alive && !(alive & (alive - 1))) {
        s.winner = s.turn;
        s.b.fill(0);
        break;
      }
      wave = std::move(next);
    }
    if (!s.winner)
      for (int i = 0; i < C; i++) {
        if (v[i] > 3)
          throw std::logic_error("unstable result");
        s.b[i] = v[i] ? (o[i] - 1) * 3 + v[i] : 0;
      }
  }
  s.turn = s.turn % N + 1;
  if (s.placed == N && !s.winner) {
    unsigned present = 0;
    for (int i = 0; i < C; i++)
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
  Canon best{};
  bool first = true;
  for (int t = 0; t < 8; t++) {
    State out = s;
    Key k;
    k.meta = depth | (s.turn << 10) | (s.placed << 14);
    for (int i = 0; i < C; i++)
      out.b[SYM[t][i]] = s.b[i];
    for (int i = 0; i < C; i++)
      k.x[i / 16] |= uint64_t(out.b[i]) << (4 * (15 - i % 16));
    if (first || k.x < best.key.x) {
      best = {k, out, t};
      first = false;
    }
  }
  return best;
}
