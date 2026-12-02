// On-the-fly safety-game solving, with cycles retained in denial certificates.
#include "multiplayer_common.hpp"
struct Edge {
  int move, id, symmetry;
};
struct Node {
  State s;
  std::vector<Edge> children;
  std::vector<int> parents;
  bool expanded = false, bad = false, eliminated = false;
  int rank = 0;
  uint64_t closed = 0, seen = 0;
};
struct Search {
  std::vector<Node> nodes;
  std::unordered_map<Key, int, Hash> index;
  uint64_t generation = 1, traversal = 0, expansions = 0;
  size_t cap;
  int root_orientation;
  Search(State s, size_t max) : cap(max) {
    nodes.reserve(std::min(max, size_t(1000000)));
    auto first = add(s, -1);
    root_orientation = INV[first.second];
  }
  bool target(int id) const { return CONTROL & (1 << (nodes[id].s.turn - 1)); }
  std::pair<int, int> add(const State &s, int parent) {
    State normalized = s;
    int sym = 0;
    Key k;
    if (!s.winner) {
      auto c = canonical(s, 0);
      k = c.key;
      sym = c.symmetry;
      normalized = c.s;
      auto found = index.find(k);
      if (found != index.end()) {
        if (parent >= 0)
          nodes[found->second].parents.push_back(parent);
        return {found->second, sym};
      }
    }
    int id = nodes.size();
    Node n;
    n.s = normalized;
    if (parent >= 0)
      n.parents.push_back(parent);
    unsigned alive = 0;
    for (int i = 0; i < C; i++)
      if (s.b[i])
        alive |= 1 << (owner(s.b[i]) - 1);
    n.eliminated = s.placed == N && !(alive & GOAL) && !s.winner;
    if (n.eliminated)
      n.expanded = true;
    if (s.winner) {
      n.expanded = true;
      n.bad = GOAL & (1 << (s.winner - 1));
    }
    nodes.push_back(std::move(n));
    if (!s.winner)
      index.emplace(k, id);
    return {id, sym};
  }
  void propagate(int id) {
    std::deque<int> q{id};
    bool changed = false;
    while (!q.empty()) {
      int at = q.front();
      q.pop_front();
      auto &n = nodes[at];
      if (n.bad || !n.expanded || n.s.winner || n.eliminated)
        continue;
      bool is_target = target(at), bad = is_target ? false : true;
      int rank = 0;
      for (auto e : n.children) {
        if (is_target) {
          if (nodes[e.id].bad) {
            bad = true;
            rank = nodes[e.id].rank + 1;
            break;
          }
        } else {
          bad &= nodes[e.id].bad;
          rank = std::max(rank, nodes[e.id].rank + 1);
        }
      }
      if (bad) {
        n.bad = true;
        n.rank = rank;
        changed = true;
        for (int p : n.parents)
          q.push_back(p);
      }
    }
    if (changed)
      ++generation;
  }
  void expand(int id) {
    State s = nodes[id].s;
    struct Candidate {
      int move, score;
      State s;
    };
    std::vector<Candidate> choices;
    for (int m : moves(s)) {
      State t = play(s, m);
      int score = 0;
      bool maximizing = target(id);
      for (int i = 0; i < C; i++)
        if (t.b[i])
          score +=
              (bool(GOAL & (1 << (owner(t.b[i]) - 1))) == maximizing ? 1 : -1) *
              (8 + count(t.b[i]) * count(t.b[i]));
      if (t.winner)
        score +=
            bool(GOAL & (1 << (t.winner - 1))) == maximizing ? 100000 : -100000;
      if (!maximizing && !t.winner && index.count(canonical(t, 0).key))
        score += 1000000;
      choices.push_back({m, score, t});
    }
    std::stable_sort(choices.begin(), choices.end(),
                     [](const Candidate &a, const Candidate &b) {
                       return a.score > b.score;
                     });
    for (const auto &c : choices) {
      auto child = add(c.s, id);
      nodes[id].children.push_back({c.move, child.first, child.second});
    }
    nodes[id].expanded = true;
    ++expansions;
    propagate(id);
  }
  int frontier() {
    ++traversal;
    struct Frame {
      int id;
      size_t next;
    };
    std::vector<Frame> stack{{0, 0}};
    nodes[0].seen = traversal;
    uint64_t visits = 0;
    while (!stack.empty()) {
      if ((++visits & 1023) == 0 && Clock::now() >= deadline)
        throw Timeout{};
      auto &f = stack.back();
      auto &n = nodes[f.id];
      if (!n.expanded)
        return f.id;
      if (n.bad)
        throw std::logic_error("bad safety node selected");
      if (n.closed == generation || n.s.winner || n.eliminated) {
        stack.pop_back();
        continue;
      }
      int child = -1;
      if (target(f.id)) {
        if (f.next < n.children.size())
          child = n.children[f.next++].id;
      } else if (f.next == 0) {
        f.next = 1;
        for (auto e : n.children)
          if (!nodes[e.id].bad) {
            child = e.id;
            break;
          }
      }
      if (child < 0) {
        n.closed = generation;
        stack.pop_back();
        continue;
      }
      if (nodes[child].bad)
        throw std::logic_error("unpropagated losing node");
      if (nodes[child].seen == traversal || nodes[child].closed == generation)
        continue;
      nodes[child].seen = traversal;
      stack.push_back({child, 0});
    }
    return -1;
  }
  int run() {
    while (nodes.size() + C <= cap) {
      if (Clock::now() >= deadline)
        break;
      if (nodes[0].bad)
        return 1;
      int leaf = frontier();
      if (leaf < 0)
        return 2;
      expand(leaf);
    }
    return nodes[0].bad ? 1 : 0;
  }
  void certificate(std::ostream &out, bool safety) {
    out << "{\"root\":" << root_orientation << ",\"nodes\":{";
    std::vector<std::pair<int, int>> todo{{0, root_orientation}};
    std::unordered_set<int> seen;
    bool first = true;
    while (!todo.empty()) {
      auto [id, t] = todo.back();
      todo.pop_back();
      int vid = id * 8 + t;
      if (!seen.insert(vid).second)
        continue;
      if (!first)
        out << ',';
      first = false;
      out << '"' << vid
          << "\":{\"eliminated\":" << (nodes[id].eliminated ? "true" : "false")
          << ",\"children\":[";
      bool firstedge = true;
      for (auto e : nodes[id].children) {
        bool choose = target(id) != safety;
        if (choose && (safety ? nodes[e.id].bad : !nodes[e.id].bad))
          continue;
        int next = COMP[t][INV[e.symmetry]];
        if (!firstedge)
          out << ',';
        firstedge = false;
        out << "{\"move\":" << SYM[t][e.move] << ",\"id\":" << e.id * 8 + next
            << '}';
        todo.push_back({e.id, next});
        if (choose)
          break;
      }
      out << "]}";
    }
    out << "}}\n";
  }
};
int main(int argc, char **argv) {
  double seconds = argc > 1 ? std::stod(argv[1]) : 30;
  size_t cap = argc > 2 ? std::stoull(argv[2]) : 1000000;
  int p = argc > 3 ? std::stoi(argv[3]) : 3;
  State s;
  int turn, placed;
  if (!(std::cin >> W >> N >> turn >> placed) || W < 2 || W > 9 || N < 2 ||
      N > 4 || p < 1 || p > N || turn < 1 || turn > N || placed < 0 ||
      placed > N || cap < 100 || !(seconds > 0))
    return 2;
  CONTROL = GOAL = 1 << (p - 1);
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
  if (placed == N && alive && !(alive & (alive - 1)))
    for (int q = 1; q <= N; q++)
      if (alive & (1 << (q - 1)))
        s.winner = q;
  auto start = Clock::now();
  deadline = start + std::chrono::duration_cast<Clock::duration>(
                         std::chrono::duration<double>(seconds));
  Search search(s, cap);
  int result = 0;
  try {
    result = search.run();
  } catch (const Timeout &) {
  }
  if (result && argc > 4) {
    std::ofstream out(argv[4]);
    search.certificate(out, result == 2);
    if (!out)
      return 3;
  }
  std::cout << "{\"status\":\""
            << (result == 1   ? "FORCED_WIN"
                : result == 2 ? "DENIED"
                              : "UNKNOWN")
            << "\",\"nodes\":" << search.nodes.size()
            << ",\"expansions\":" << search.expansions << ",\"seconds\":"
            << std::chrono::duration<double>(Clock::now() - start).count()
            << "}\n";
}
