// Proof search for possible subgame-perfect winners under win-only preferences.
// Q(s,{w}): if actor=w, choose one successor Q(child,{w}). Otherwise prove
// some successor Q(child,{w}) AND every successor Q(child,players\{actor}).
// Q(s,mask) is the disjunction over its singleton winners.
#include "multiplayer_common.hpp"
#include <queue>
struct Edge {
  int move, id, symmetry;
};
struct Added {
  int id, symmetry;
};
std::unordered_set<Key, Hash> lemmas;
bool lemma_covers(const Key &query, int mask) {
  Key key = query;
  key.meta &= ((1u << 18) - 1) & ~1023u;
  for (int submask = mask; submask; submask = (submask - 1) & mask) {
    Key candidate = key;
    candidate.meta |= submask << 18;
    if (lemmas.count(candidate))
      return true;
  }
  return false;
}
struct Node {
  State s;
  uint64_t pn = 1, dn = 1;
  int depth = 0, mask = 0, kind = 0;
  bool expanded = false, lemma = false, queued = false;
  std::vector<Edge> children;
  std::vector<int> parents;
};
struct Search {
  std::vector<Node> nodes;
  std::unordered_map<Key, int, Hash> index;
  int limit, root_orientation = 0;
  size_t cap;
  uint64_t hits = 0;
  Search(State s, int mask, int depth, size_t cap) : limit(depth), cap(cap) {
    nodes.reserve(std::min(cap, size_t(1000000)));
    root_orientation = INV[add(s, 0, mask, 0, -1).symmetry];
  }
  bool is_or(int id) const {
    auto &n = nodes[id];
    return n.kind == 1 || (n.mask & (n.mask - 1)) || (n.mask & (1 << (n.s.turn - 1)));
  }
  Added add(const State &s, int depth, int mask, int kind, int parent) {
    if (s.winner)
      mask &= 1 << (s.winner - 1);
    else if (s.placed == N) {
      int alive = 0;
      for (int i = 0; i < C; i++)
        if (s.b[i])
          alive |= 1 << (owner(s.b[i]) - 1);
      mask &= alive;
    }
    State normalized = s;
    Key key;
    int t = 0;
    if (!s.winner) {
      auto canon = canonical(s, depth);
      key = canon.key;
      key.meta |= (mask << 18) | (kind << 22);
      t = canon.symmetry;
      normalized = canon.s;
      auto it = index.find(key);
      if (it != index.end()) {
        if (parent >= 0)
          nodes[it->second].parents.push_back(parent);
        ++hits;
        return {it->second, t};
      }
    }
    Node n;
    n.s = normalized;
    n.depth = depth;
    n.mask = mask;
    n.kind = kind;
    if (parent >= 0)
      n.parents.push_back(parent);
    if (s.winner) {
      bool won = mask & (1 << (s.winner - 1));
      n.pn = won ? 0 : INF;
      n.dn = won ? INF : 0;
      n.expanded = true;
    } else if (!kind && lemma_covers(key, mask)) {
      n.pn = 0;
      n.dn = INF;
      n.expanded = true;
      n.lemma = true;
    } else if (!mask) {
      n.pn = INF;
      n.dn = 0;
      n.expanded = true;
    } else if (depth == limit) {
      n.pn = INF;
      n.dn = 0;
      n.expanded = true;
    } else if (s.placed == N) {
      int alive = 0;
      for (int i = 0; i < C; i++)
        if (s.b[i])
          alive |= 1 << (owner(s.b[i]) - 1);
      if (!(mask & alive)) {
        n.pn = INF;
        n.dn = 0;
        n.expanded = true;
      }
    }
    int id = nodes.size();
    nodes.push_back(std::move(n));
    if (!s.winner)
      index.emplace(key, id);
    return {id, t};
  }
  void propagate(int id) {
    std::deque<int> pending;
    auto enqueue = [&](int p) {
      if (!nodes[p].queued) {
        nodes[p].queued = true;
        pending.push_back(p);
      }
    };
    enqueue(id);
    unsigned updates = 0;
    while (!pending.empty()) {
      if ((updates++ & 1023) == 0 && Clock::now() >= deadline)
        throw Timeout{};
      int p = pending.front();
      pending.pop_front();
      nodes[p].queued = false;
      auto &n = nodes[p];
      if (n.children.empty())
        continue;
      bool either = is_or(p);
      uint64_t mn = INF, sum = 0;
      for (auto e : n.children) {
        mn = std::min(mn, either ? nodes[e.id].pn : nodes[e.id].dn);
        sum = std::min(INF, sum + (either ? nodes[e.id].dn : nodes[e.id].pn));
      }
      uint64_t pn = either ? mn : sum, dn = either ? sum : mn;
      if (pn == n.pn && dn == n.dn)
        continue;
      n.pn = pn;
      n.dn = dn;
      for (int parent : n.parents)
        enqueue(parent);
    }
  }

  void link(int id, State s, int depth, int mask, int kind, int move) {
    auto c = add(s, depth, mask, kind, id);
    nodes[id].children.push_back({move, c.id, c.symmetry});
  }
  void expand(int id) {
    State s = nodes[id].s;
    int depth = nodes[id].depth, mask = nodes[id].mask, kind = nodes[id].kind;
    if (kind == 0 && (mask & (mask - 1))) {
      int actor = 1 << (s.turn - 1);
      if (mask & actor)
        link(id, s, depth, actor, 0, -1);
      for (int q = 1; q <= N; q++)
        if ((mask & (1 << (q - 1))) && q != s.turn)
          link(id, s, depth, 1 << (q - 1), 0, -1);
    } else {
      bool own = kind == 1 || (mask & (1 << (s.turn - 1)));
      if (!own)
        link(id, s, depth, mask, 1, -1);
      struct Child {
        int move, order;
        State s;
      };
      std::vector<Child> children;
      for (int m : moves(s)) {
        State t = play(s, m);
        int score = 0;
        for (int i = 0; i < C; i++)
          if (t.b[i])
            score += (owner(t.b[i]) == s.turn ? 1 : -1) * (10 + count(t.b[i]) + int(adj[i].size()));
        if (t.winner)
          score += 100000;
        if (s.placed < N) {
          int distance = 99;
          for (int i = 0; i < C; i++)
            if (s.b[i])
              distance = std::min(distance, std::abs(i / W - m / W) + std::abs(i % W - m % W));
          if (distance == 1)
            score -= 10000;
          if (distance == 2)
            score += 1000;
        }
        children.push_back({m, score, t});
      }
      std::stable_sort(children.begin(), children.end(),
                       [](const Child &a, const Child &b) { return a.order > b.order; });
      for (auto &c : children)
        link(id, c.s, depth + 1, own ? mask : ((1 << N) - 1) ^ (1 << (s.turn - 1)), 0, c.move);
    }
    nodes[id].expanded = true;
    propagate(id);
  }
  bool run() {
    unsigned iterations = 0;
    while (nodes[0].pn && nodes[0].dn && nodes.size() + C + 5 <= cap) {
      if ((iterations++ & 255) == 0 && Clock::now() >= deadline)
        break;
      int id = 0;
      while (!nodes[id].children.empty()) {
        bool either = is_or(id);
        uint64_t mn = INF;
        int best = -1;
        for (auto e : nodes[id].children) {
          uint64_t v = either ? nodes[e.id].pn : nodes[e.id].dn;
          if (best < 0 || v < mn) {
            best = e.id;
            mn = v;
          }
        }
        id = best;
      }
      if (nodes[id].expanded)
        throw std::logic_error("selected solved logical leaf");
      expand(id);
    }
    return nodes[0].pn == 0;
  }
  void certificate(std::ostream &out) {
    out << "{\"root\":" << root_orientation << ",\"nodes\":{";
    std::vector<std::pair<int, int>> stack{{0, root_orientation}};
    std::unordered_set<int> visited;
    bool first = true;
    while (!stack.empty()) {
      auto [id, t] = stack.back();
      stack.pop_back();
      int vid = id * 8 + t;
      if (!visited.insert(vid).second)
        continue;
      if (!first)
        out << ',';
      first = false;
      out << '"' << vid << "\":{\"lemma\":" << (nodes[id].lemma ? "true" : "false")
          << ",\"mask\":" << nodes[id].mask << ",\"kind\":" << nodes[id].kind << ",\"children\":[";
      bool firstedge = true;
      for (auto e : nodes[id].children) {
        if (is_or(id) && nodes[e.id].pn)
          continue;
        int next = COMP[t][INV[e.symmetry]];
        if (!firstedge)
          out << ',';
        firstedge = false;
        out << "{\"move\":" << (e.move < 0 ? -1 : SYM[t][e.move]) << ",\"id\":" << e.id * 8 + next
            << '}';
        stack.push_back({e.id, next});
        if (is_or(id))
          break;
      }
      out << "]}";
    }
    out << "}}\n";
  }
};
int main(int argc, char **argv) {
  double seconds = argc > 1 ? std::stod(argv[1]) : 10;
  int depth = argc > 2 ? std::stoi(argv[2]) : 96;
  size_t cap = argc > 3 ? std::stoull(argv[3]) : 1000000;
  int goal = argc > 4 ? std::stoi(argv[4]) : 1;
  State s;
  int turn, placed;
  if (!(std::cin >> W >> N >> turn >> placed) || W < 2 || W > 9 || N < 2 || N > 4 || turn < 1 ||
      turn > N || placed < 0 || placed > N || !(seconds > 0) || depth < 1 || depth > 1000 ||
      cap < 100 || cap > 100000000)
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
  unsigned initial_alive = 0;
  for (int i = 0; i < C; i++)
    if (s.b[i])
      initial_alive |= 1 << (owner(s.b[i]) - 1);
  if (s.placed == N && initial_alive && !(initial_alive & (initial_alive - 1)))
    for (int p = 1; p <= N; p++)
      if (initial_alive & (1 << (p - 1)))
        s.winner = p;
  if (argc > 6) {
    std::ifstream input(argv[6]);
    int t, placed, mask;
    while (input >> t >> placed >> mask) {
      State seed;
      seed.turn = t;
      seed.placed = placed;
      for (int i = 0; i < C; i++) {
        int v;
        input >> v;
        seed.b[i] = v;
      }
      auto k = canonical(seed, 0).key;
      k.meta |= mask << 18;
      lemmas.insert(k);
    }
  }
  auto start = Clock::now();
  deadline =
      start + std::chrono::duration_cast<Clock::duration>(std::chrono::duration<double>(seconds));
  Search search(s, goal, depth, cap);
  bool proven = false;
  try {
    proven = search.run();
  } catch (const Timeout &) {
  }
  if (proven && argc > 5 && std::string(argv[5]) != "-") {
    std::ofstream out(argv[5]);
    search.certificate(out);
    if (!out)
      return 3;
  }
  std::cout << "{\"status\":\"" << (proven ? "PROVEN" : "UNKNOWN") << "\",\"goal\":" << goal
            << ",\"nodes\":" << search.nodes.size() << ",\"hits\":" << search.hits
            << ",\"proof\":" << search.nodes[0].pn << ",\"disproof\":" << search.nodes[0].dn
            << ",\"seconds\":" << std::chrono::duration<double>(Clock::now() - start).count()
            << "}\n";
}
