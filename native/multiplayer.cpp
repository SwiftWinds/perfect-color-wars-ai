#include "multiplayer_common.hpp"
#include <queue>
struct Edge {
  int move, id, symmetry;
};
struct Added {
  int id, symmetry;
};
struct Node {
  State s;
  uint64_t pn = 1, dn = 1;
  int depth = 0;
  bool expanded = false, queued = false;
  std::vector<Edge> children;
  std::vector<int> parents;
};
struct Search {
  std::vector<Node> nodes;
  std::unordered_map<Key, int, Hash> index;
  int limit, root_orientation = 0;
  size_t cap;
  uint64_t hits = 0;
  Search(State s, int depth, size_t cap) : limit(depth), cap(cap) {
    nodes.reserve(std::min(cap, size_t(1000000)));
    root_orientation = INV[add(s, 0, -1).symmetry];
  }
  bool is_or(int id) const { return CONTROL & (1 << (nodes[id].s.turn - 1)); }
  Added add(const State &s, int depth, int parent) {
    State normalized = s;
    Key key;
    int t = 0;
    if (!s.winner) {
      auto canon = canonical(s, depth);
      key = canon.key;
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
    if (parent >= 0)
      n.parents.push_back(parent);
    if (s.winner) {
      bool won = GOAL & (1 << (s.winner - 1));
      n.pn = won ? 0 : INF;
      n.dn = won ? INF : 0;
      n.expanded = true;
    } else if (depth == limit) {
      n.pn = INF;
      n.dn = 0;
      n.expanded = true;
    }
    unsigned alive = 0;
    for (int i = 0; i < C; i++)
      if (s.b[i])
        alive |= 1 << (owner(s.b[i]) - 1);
    if (!n.expanded && s.placed == N && !(alive & GOAL)) {
      n.pn = INF;
      n.dn = 0;
      n.expanded = true;
    }
    if (!n.expanded) {
      int friendly = 8, enemy = 8;
      for (int i = 0; i < C; i++)
        if (s.b[i]) {
          int value = 8 + count(s.b[i]) * count(s.b[i]);
          if (GOAL & (1 << (owner(s.b[i]) - 1)))
            friendly += value;
          else
            enemy += value;
        }
      for (int p = s.placed + 1; p <= N; p++) {
        if (GOAL & (1 << (p - 1)))
          friendly += 17;
        else
          enemy += 17;
      }
      n.pn = std::clamp(64 * enemy / friendly, 1, 512);
      n.dn = std::clamp(64 * friendly / enemy, 1, 512);
      if (s.placed == N && !(alive & ~GOAL)) {
        n.pn = 1;
        n.dn = 512;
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

  void expand(int id) {
    State s = nodes[id].s;
    int depth = nodes[id].depth;
    struct Child {
      int move, order;
      State s;
    };
    std::vector<Child> children;
    for (int m : moves(s)) {
      State t = play(s, m);
      int score = 0;
      bool ours = CONTROL & (1 << (s.turn - 1));
      for (int i = 0; i < C; i++)
        if (t.b[i]) {
          bool friendly = GOAL & (1 << (owner(t.b[i]) - 1));
          score += (friendly == ours ? 1 : -1) *
                   (10 + count(t.b[i]) + int(adj[i].size()));
        }
      if (t.winner)
        score +=
            ((bool(GOAL & (1 << (t.winner - 1))) == ours) ? 100000 : -100000);
      if (s.placed < N) {
        int enemy = 99, ally = 99;
        for (int i = 0; i < C; i++)
          if (s.b[i]) {
            int distance = std::abs(i / W - m / W) + std::abs(i % W - m % W);
            bool friendly = GOAL & (1 << (owner(s.b[i]) - 1));
            if (friendly == ours)
              ally = std::min(ally, distance);
            else
              enemy = std::min(enemy, distance);
          }
        if (enemy == 1)
          score -= 10000;
        if (enemy == 2)
          score += 1000;
        if (ally == 1)
          score += 5000;
      }
      children.push_back({m, score, t});
    }
    std::stable_sort(
        children.begin(), children.end(),
        [](const Child &a, const Child &b) { return a.order > b.order; });
    for (auto &child : children) {
      auto c = add(child.s, depth + 1, id);
      nodes[id].children.push_back({child.move, c.id, c.symmetry});
    }
    nodes[id].expanded = true;
    propagate(id);
  }
  bool run() {
    unsigned iterations = 0;
    while (nodes[0].pn && nodes[0].dn && nodes.size() + C <= cap) {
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
        throw std::logic_error("selected solved leaf");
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
      out << '"' << vid << "\":{\"children\":[";
      bool firstedge = true;
      for (auto e : nodes[id].children) {
        if (is_or(id) && nodes[e.id].pn)
          continue;
        int next = COMP[t][INV[e.symmetry]];
        if (!firstedge)
          out << ',';
        firstedge = false;
        out << "{\"move\":" << SYM[t][e.move] << ",\"id\":" << e.id * 8 + next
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
  CONTROL = argc > 4 ? std::stoi(argv[4]) : 1;
  GOAL = argc > 5 ? std::stoi(argv[5]) : 1;
  State s;
  int turn, placed;
  if (!(std::cin >> W >> N >> turn >> placed) || W < 2 || W > 9 || N < 2 ||
      N > 4 || turn < 1 || turn > N || placed < 0 || placed > N ||
      !(seconds > 0) || depth < 1 || depth > 1000 || cap < 100 ||
      cap > 100000000)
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
  auto start = Clock::now();
  deadline = start + std::chrono::duration_cast<Clock::duration>(
                         std::chrono::duration<double>(seconds));
  if (argc > 6 && std::string(argv[6]) == "children") {
    for (int m : moves(s)) {
      auto t = play(s, m);
      std::cout << m << ' ' << int(t.turn) << ' ' << int(t.placed) << ' '
                << int(t.winner);
      for (int i = 0; i < C; i++)
        std::cout << ' ' << int(t.b[i]);
      std::cout << '\n';
    }
    return 0;
  }
  Search search(s, depth, cap);
  bool proven = false;
  try {
    proven = search.run();
  } catch (const Timeout &) {
  }
  if (proven && argc > 6) {
    std::ofstream out(argv[6]);
    search.certificate(out);
    if (!out)
      return 3;
  }
  std::cout << "{\"status\":\"" << (proven ? "PROVEN" : "UNKNOWN")
            << "\",\"controllers\":" << CONTROL << ",\"goals\":" << GOAL
            << ",\"nodes\":" << search.nodes.size()
            << ",\"hits\":" << search.hits
            << ",\"proof\":" << search.nodes[0].pn
            << ",\"disproof\":" << search.nodes[0].dn << ",\"seconds\":"
            << std::chrono::duration<double>(Clock::now() - start).count()
            << "}\n";
}
