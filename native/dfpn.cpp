// Depth-first proof-number search. Only finite winning proofs are reported.
#include "multiplayer_common.hpp"
bool DUAL = false;
struct Metrics {
  uint64_t pn = 1, dn = 1;
};
struct Entry {
  Key key;
  Metrics m;
  int8_t best = -1;
  bool valid = false;
};
struct Bound {
  Key key;
  int win = 1001, fail = DUAL ? 1001 : -1;
  bool valid = false;
};
struct Edge {
  int move, id, symmetry;
};
struct ProofNode {
  State s;
  std::vector<Edge> children;
};
struct Search {
  std::vector<Entry> table;
  std::vector<Bound> bounds;
  std::vector<ProofNode> proof;
  std::unordered_map<Key, int, Hash> proof_index;
  uint64_t nodes = 0, hits = 0;
  Search(int bits)
      : table(size_t(1) << bits), bounds(size_t(1) << (bits - 1)) {}
  Metrics get(const State &s, int depth) {
    if (s.winner)
      return GOAL & (1 << (s.winner - 1)) ? Metrics{0, INF} : Metrics{INF, 0};
    if (!depth)
      return DUAL ? Metrics{INF, INF} : Metrics{INF, 0};
    auto k = canonical(s, depth).key;
    auto &e = table[Hash{}(k) & (table.size() - 1)];
    auto base = k;
    base.meta &= ~uint32_t(1023);
    auto &bnd = bounds[Hash{}(base) & (bounds.size() - 1)];
    if (bnd.valid && bnd.key == base) {
      if (bnd.win <= depth) {
        ++hits;
        return {0, INF};
      }
      if (DUAL ? bnd.fail <= depth : bnd.fail >= depth) {
        ++hits;
        return {INF, 0};
      }
    }
    // Solved bounds take precedence over older estimates for this horizon.
    if (e.valid && e.key == k) {
      ++hits;
      return e.m;
    }
    unsigned alive = 0;
    for (int i = 0; i < C; i++)
      if (s.b[i])
        alive |= 1 << (owner(s.b[i]) - 1);
    if (!DUAL && s.placed == N && !(alive & GOAL))
      return {INF, 0};
    int a = 8, b = 8;
    for (int i = 0; i < C; i++)
      if (s.b[i]) {
        int v = 8 + count(s.b[i]) * count(s.b[i]);
        if (GOAL & (1 << (owner(s.b[i]) - 1)))
          a += v;
        else
          b += v;
      }
    if (s.placed == N && !(alive & ~GOAL))
      return {1, 512};
    return {uint64_t(std::clamp(64 * b / a, 1, 512)),
            uint64_t(std::clamp(64 * a / b, 1, 512))};
  }
  void put(const Key &k, Metrics m, int best) {
    auto &e = table[Hash{}(k) & (table.size() - 1)];
    e = {k, m, int8_t(best), true};
    if (!m.pn || !m.dn) {
      auto base = k;
      base.meta &= ~uint32_t(1023);
      auto &b = bounds[Hash{}(base) & (bounds.size() - 1)];
      if (!b.valid || !(b.key == base)) {
        b = Bound{};
        b.key = base;
        b.valid = true;
      }
      int depth = k.meta & 1023;
      if (!m.pn)
        b.win = std::min(b.win, depth);
      if (!m.dn)
        b.fail = DUAL ? std::min(b.fail, depth) : std::max(b.fail, depth);
      if (DUAL ? (b.win <= 1000 && b.fail <= 1000) : b.win <= b.fail)
        throw std::logic_error("Contradictory solved horizons");
    }
  }
  Metrics search(const State &s, int depth, uint64_t tp, uint64_t td) {
    if ((++nodes & 1023) == 0 && Clock::now() >= deadline)
      throw Timeout{};
    Metrics cur = get(s, depth);
    if (!cur.pn || !cur.dn ||
        (DUAL ? ((tp < INF && cur.pn >= tp) || (td < INF && cur.dn >= td) ||
                 (cur.pn == INF && cur.dn == INF))
              : (cur.pn >= tp || cur.dn >= td)))
      return cur;
    auto canon = canonical(s, depth);
    auto k = canon.key;
    bool any = CONTROL & (1 << (s.turn - 1));
    struct Child {
      int move, score;
      State s;
      Metrics m;
    };
    std::vector<Child> children;
    unsigned alive = 0;
    for (int i = 0; i < C; i++)
      if (s.b[i])
        alive |= 1 << (owner(s.b[i]) - 1);
    int fm = (s.placed == N && !(alive & ~GOAL)) ? 1 << (s.turn - 1) : GOAL;
    for (int m : moves(s)) {
      State t = play(s, m);
      int score = 0;
      for (int i = 0; i < C; i++)
        if (t.b[i])
          score += ((bool(fm & (1 << (owner(t.b[i]) - 1))) == any) ? 1 : -1) *
                   (8 + count(t.b[i]) * count(t.b[i]));
      if (t.winner)
        score += bool(GOAL & (1 << (t.winner - 1))) == any ? 100000 : -100000;
      if (s.placed < N) {
        int enemy = 99, ally = 99;
        for (int i = 0; i < C; i++)
          if (s.b[i]) {
            int d = std::abs(i / W - m / W) + std::abs(i % W - m % W);
            if (bool(GOAL & (1 << (owner(s.b[i]) - 1))) == any)
              ally = std::min(ally, d);
            else
              enemy = std::min(enemy, d);
          }
        if (enemy == 1)
          score -= 10000;
        if (enemy == 2)
          score += 1000;
        if (ally == 1)
          score += 5000;
      }
      children.push_back({m, score, t, get(t, depth - 1)});
    }
    std::stable_sort(
        children.begin(), children.end(),
        [](const Child &a, const Child &b) { return a.score > b.score; });
    for (;;) {
      uint64_t mn = INF, sum = 0, second = INF;
      int best = 0;
      for (size_t i = 0; i < children.size(); i++) {
        auto &m = children[i].m;
        uint64_t v = any ? m.pn : m.dn;
        if (v < mn) {
          second = mn;
          mn = v;
          best = i;
        } else
          second = std::min(second, v);
        sum = std::min(INF, sum + (any ? m.dn : m.pn));
      }
      cur = any ? Metrics{mn, sum} : Metrics{sum, mn};
      put(k, cur, SYM[canon.symmetry][children[best].move]);
      if (!cur.pn || !cur.dn ||
          (DUAL ? ((tp < INF && cur.pn >= tp) || (td < INF && cur.dn >= td) ||
                   (cur.pn == INF && cur.dn == INF))
                : (cur.pn >= tp || cur.dn >= td)))
        return cur;
      // One goal may be horizon-blocked while its opposite is still provable.
      // Do not select an already solved child merely because all primary
      // proof numbers are infinite.
      if (DUAL && mn == INF) {
        uint64_t alternative = INF;
        int selected = -1;
        for (size_t i = 0; i < children.size(); ++i) {
          uint64_t value = any ? children[i].m.dn : children[i].m.pn;
          if (value && value < alternative) {
            alternative = value;
            selected = int(i);
          }
        }
        if (selected < 0)
          throw std::logic_error("No child for a finite opposite proof");
        best = selected;
      }
      auto &c = children[best];
      uint64_t cp =
          any ? std::min(tp, second + 1)
              : (DUAL && tp == INF ? INF : std::min(INF, tp - cur.pn + c.m.pn));
      uint64_t cd =
          any ? (DUAL && td == INF ? INF : std::min(INF, td - cur.dn + c.m.dn))
              : std::min(td, second + 1);
      c.m = search(c.s, depth - 1, cp, cd);
    }
  }
  bool opponent_proof = false;
  std::pair<int, int> build(const State &s, int bound) {
    if (Clock::now() >= deadline)
      throw Timeout{};
    if (s.winner) {
      if (bool(GOAL & (1 << (s.winner - 1))) == opponent_proof)
        throw std::logic_error("bad terminal proof");
      int id = proof.size();
      proof.push_back({s, {}});
      return {id, 0};
    }
    auto base = canonical(s, 0).key;
    const auto &known = bounds[Hash{}(base) & (bounds.size() - 1)];
    if (known.valid && known.key == base) {
      int solved_depth = opponent_proof ? known.fail : known.win;
      if (solved_depth <= bound)
        bound = solved_depth;
    }
    auto canon = canonical(s, bound);
    auto found = proof_index.find(canon.key);
    if (found != proof_index.end())
      return {found->second, canon.symmetry};
    int id = proof.size();
    proof.push_back({canon.s, {}});
    proof_index.emplace(canon.key, id);
    if (s.winner) {
      if (bool(GOAL & (1 << (s.winner - 1))) == opponent_proof)
        throw std::logic_error("bad terminal proof");
      return {id, canon.symmetry};
    }
    bool any = bool(CONTROL & (1 << (s.turn - 1))) != opponent_proof;
    auto legal = moves(canon.s);
    auto k = canonical(canon.s, bound).key;
    auto e = table[Hash{}(k) & (table.size() - 1)];
    if (e.valid && e.key == k && e.best >= 0) {
      auto it = std::find(legal.begin(), legal.end(), e.best);
      if (it != legal.end())
        std::iter_swap(legal.begin(), it);
    }
    // A transposed proof may be shallower than the current call. Prefer its
    // already-proved child instead of searching an unrelated move first.
    if (any) {
      for (size_t i = 0; i < legal.size(); ++i) {
        auto metrics = get(play(canon.s, legal[i]), bound - 1);
        if ((opponent_proof ? metrics.dn : metrics.pn) == 0) {
          std::swap(legal[0], legal[i]);
          break;
        }
      }
    }
    for (int m : legal) {
      auto child = play(canon.s, m);
      auto metrics = search(child, bound - 1, INF, INF);
      int result =
          (opponent_proof ? metrics.dn : metrics.pn) == 0 ? bound - 1 : -1;
      if (result < 0) {
        if (any)
          continue;
        throw std::logic_error("missing adversarial proof");
      }
      auto sub = build(child, result);
      proof[id].children.push_back({m, sub.first, sub.second});
      if (any)
        break;
    }
    if (proof[id].children.empty())
      throw std::logic_error("empty proof");
    return {id, canon.symmetry};
  }
  void write(std::ostream &out, int root, int orientation) {
    out << "{\"root\":" << root * 8 + orientation << ",\"nodes\":{";
    std::vector<std::pair<int, int>> todo{{root, orientation}};
    std::unordered_set<int> visited;
    bool first = true;
    while (!todo.empty()) {
      auto [id, t] = todo.back();
      todo.pop_back();
      int virtual_id = id * 8 + t;
      if (!visited.insert(virtual_id).second)
        continue;
      if (!first)
        out << ',';
      first = false;
      out << '"' << virtual_id << "\":{\"children\":[";
      bool firstedge = true;
      for (auto e : proof[id].children) {
        int next = COMP[t][INV[e.symmetry]];
        if (!firstedge)
          out << ',';
        firstedge = false;
        out << "{\"move\":" << SYM[t][e.move] << ",\"id\":" << e.id * 8 + next
            << '}';
        todo.push_back({e.id, next});
      }
      out << "]}";
    }
    out << "}}\n";
  }
};
#ifndef COLOR_WARS_DFPN_LIBRARY
int main(int argc, char **argv) {
  double seconds = argc > 1 ? std::stod(argv[1]) : 30;
  int depth = argc > 2 ? std::stoi(argv[2]) : 128;
  int bits = argc > 3 ? std::stoi(argv[3]) : 20;
  CONTROL = argc > 4 ? std::stoi(argv[4]) : 1;
  GOAL = argc > 5 ? std::stoi(argv[5]) : 1;
  DUAL = argc > 7 && std::string(argv[7]) == "dual";
  State s;
  int turn, placed;
  if (!(std::cin >> W >> N >> turn >> placed) || W < 2 || W > 9 || N < 2 ||
      N > 4 || turn < 1 || turn > N || placed < 0 || placed > N || depth < 1 ||
      depth > 1000 || bits < 10 || bits > 25 || !(seconds > 0))
    return 2;
  s.turn = turn;
  s.placed = placed;
  init();
  for (int i = 0; i < C; i++) {
    int v;
    if (!(std::cin >> v) || v < 0 || v > 3 * N)
      return 2;
    s.b[i] = v;
  }
  unsigned alive = 0;
  for (int i = 0; i < C; i++)
    if (s.b[i])
      alive |= 1 << (owner(s.b[i]) - 1);
  if (s.placed == N && alive && !(alive & (alive - 1)))
    for (int p = 1; p <= N; p++)
      if (alive & (1 << (p - 1)))
        s.winner = p;
  auto start = Clock::now();
  deadline = start + std::chrono::duration_cast<Clock::duration>(
                         std::chrono::duration<double>(seconds));
  Search search(bits);
  Metrics result;
  bool certified = false;
  try {
    result = search.search(s, depth, INF, INF);
  } catch (const Timeout &) {
    result = search.get(s, depth);
  }
  if (!result.pn || (DUAL && !result.dn)) {
    try {
      deadline = Clock::now() + std::chrono::seconds(120);
      search.opponent_proof = DUAL && result.dn == 0;
      auto root = search.build(s, depth);
      if (argc > 6 && std::string(argv[6]) != "-") {
        std::ofstream out(argv[6]);
        search.write(out, root.first, INV[root.second]);
        if (!out)
          return 3;
      }
      certified = true;
    } catch (const Timeout &) {
    }
  }
  std::cout << "{\"status\":\""
            << (certified
                    ? (search.opponent_proof ? "OPPONENT_PROVEN" : "PROVEN")
                    : "UNKNOWN")
            << "\",\"nodes\":" << search.nodes << ",\"hits\":" << search.hits
            << ",\"bounded_disproof\":" << (result.dn == 0 ? "true" : "false")
            << ",\"pn\":" << result.pn << ",\"dn\":" << result.dn
            << ",\"seconds\":"
            << std::chrono::duration<double>(Clock::now() - start).count()
            << "}\n";
}
#endif
