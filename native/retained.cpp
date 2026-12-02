// Retained exact search with checked elimination leaves and resumable caches.
// Depth-first proof-number search. Only finite winning proofs are reported.
#include "multiplayer_common.hpp"
#include <filesystem>
#include <sstream>
struct Capacity {};

State normalize_roles(State s) {
  if (s.placed != N || GOAL != (1 << (N - 1)) || CONTROL != GOAL)
    return s;
  bool present[5]{};
  for (int i = 0; i < C; i++)
    if (s.b[i])
      present[owner(s.b[i])] = true;
  int map[5]{};
  map[N] = N;
  int next = 1;
  for (int p = 1; p < N; p++)
    if (present[p])
      map[p] = next++;
  for (int p = 1; p < N; p++)
    if (!present[p])
      map[p] = next++;
  for (int i = 0; i < C; i++)
    if (s.b[i])
      s.b[i] = (map[owner(s.b[i])] - 1) * 3 + count(s.b[i]);
  s.turn = map[s.turn];
  if (s.winner)
    s.winner = map[s.winner];
  return s;
}
Canon cache_canonical(const State &s, int depth) {
  return canonical(normalize_roles(s), depth);
}
Canon canonical_key(const Key &k) {
  State s;
  s.turn = (k.meta >> 10) & 15;
  s.placed = (k.meta >> 14) & 15;
  for (int i = 0; i < C; i++)
    s.b[i] = (k.x[i / 16] >> (4 * (15 - i % 16))) & 15;
  return cache_canonical(s, k.meta & 1023);
}
bool DUAL = false;
struct Metrics {
  uint64_t pn = 1, dn = 1;
};
struct Entry {
  Metrics m;
  int8_t best = -1;
};
struct Bound {
  int win = 1001, fail = 1001;
};
struct Edge {
  int move, id, symmetry;
};
struct ProofNode {
  State s;
  std::vector<Edge> children;
};
struct Search {
  std::unordered_map<Key, Entry, Hash> table;
  size_t capacity;
  std::unordered_map<Key, Bound, Hash> bounds;
  std::vector<ProofNode> proof;
  std::unordered_map<Key, int, Hash> proof_index;
  uint64_t nodes = 0, hits = 0;
  uint64_t bound_revision = 0;

  Search(int bits) : capacity(size_t(1) << bits) {
    table.reserve(std::min(capacity, size_t(1000000)));
    bounds.reserve(100000);
  }
  Metrics get(const State &s, int depth, const Key *known_key = nullptr) {
    if (s.winner)
      return GOAL & (1 << (s.winner - 1)) ? Metrics{0, INF} : Metrics{INF, 0};
    unsigned present = 0;
    for (int i = 0; i < C; i++)
      if (s.b[i])
        present |= 1 << (owner(s.b[i]) - 1);
    if (s.placed == N && !(present & GOAL))
      return {INF, 0};
    if (!depth)
      return {INF, INF};
    auto k = known_key ? *known_key : cache_canonical(s, depth).key;
    auto solved = get_bound(k, depth);
    if (!solved.pn || !solved.dn)
      return solved;
    auto it = table.find(k);
    if (it != table.end()) {
      ++hits;
      return it->second.m;
    }
    int a = 8, b = 8;
    for (int i = 0; i < C; i++)
      if (s.b[i]) {
        int v = 8 + count(s.b[i]) * count(s.b[i]);
        if (GOAL & (1 << (owner(s.b[i]) - 1)))
          a += v;
        else
          b += v;
      }
    if (s.placed == N && !(present & ~GOAL))
      return {1, 512};
    return {uint64_t(std::clamp(64 * b / a, 1, 512)),
            uint64_t(std::clamp(64 * a / b, 1, 512))};
  }
  Metrics get_bound(const Key &key, int depth) {
    auto base = key;
    base.meta &= ~uint32_t(1023);
    auto bi = bounds.find(base);
    if (bi != bounds.end()) {
      if (bi->second.win <= depth) {
        ++hits;
        return {0, INF};
      }
      if (bi->second.fail <= depth) {
        ++hits;
        return {INF, 0};
      }
    }
    return {};
  }
  void put(const Key &k, Metrics m, int best) {
    if (table.find(k) == table.end() &&
        table.size() + bounds.size() >= capacity)
      throw Capacity{};
    table[k] = {m, int8_t(best)};
    if (!m.pn || !m.dn) {
      auto base = k;
      base.meta &= ~uint32_t(1023);
      auto &b = bounds[base];
      int d = k.meta & 1023;
      auto &limit = !m.pn ? b.win : b.fail;
      if (d < limit) {
        limit = d;
        ++bound_revision;
      }
      if (b.win <= 1000 && b.fail <= 1000)
        throw std::logic_error("Contradictory solved horizons");
    }
  }
  Metrics search(const State &s, int depth, uint64_t tp, uint64_t td,
                 const Canon *known_canon = nullptr) {
    if ((++nodes & 1023) == 0 && Clock::now() >= deadline)
      throw Timeout{};
    Metrics cur = get(s, depth, known_canon ? &known_canon->key : nullptr);
    if (!cur.pn || !cur.dn || (tp < INF && cur.pn >= tp) ||
        (td < INF && cur.dn >= td) || (cur.pn == INF && cur.dn == INF))
      return cur;
    auto canon = known_canon ? *known_canon : cache_canonical(s, depth);
    auto k = canon.key;
    bool any = CONTROL & (1 << (s.turn - 1));
    struct Child {
      int move, score;
      State s;
      Metrics m;
      Canon canon;
    };
    std::vector<Child> children;
    unsigned alive = 0;
    for (int i = 0; i < C; i++)
      if (s.b[i])
        alive |= 1 << (owner(s.b[i]) - 1);
    int fm = GOAL;
    if (s.placed == N && !(alive & ~GOAL))
      fm = 1 << (s.turn - 1);
    if (s.placed == N && !(alive & GOAL))
      fm = ((1 << N) - 1) ^ (1 << (s.turn - 1));
    std::unordered_set<Key, Hash> unique;
    unsigned terminal_seen = 0;
    for (int m : moves(s)) {
      State t = play(s, m);
      Canon child_canon{};
      if (t.winner) {
        unsigned bit = 1 << t.winner;
        if (terminal_seen & bit)
          continue;
        terminal_seen |= bit;
      } else {
        child_canon = cache_canonical(t, depth - 1);
        if (!unique.insert(child_canon.key).second)
          continue;
      }
      int score = 0;
      for (int i = 0; i < C; i++)
        if (t.b[i])
          score += (bool(fm & (1 << (owner(t.b[i]) - 1))) == any ? 1 : -1) *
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
      children.push_back({m, score, t, get(t, depth - 1, &child_canon.key),
                          child_canon});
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
      if (!cur.pn || !cur.dn || (tp < INF && cur.pn >= tp) ||
          (td < INF && cur.dn >= td) || (cur.pn == INF && cur.dn == INF))
        return cur;
      if (mn == INF) {
        uint64_t alternative = INF;
        int selected = -1;
        for (size_t i = 0; i < children.size(); i++) {
          uint64_t v = any ? children[i].m.dn : children[i].m.pn;
          if (v && v < alternative) {
            alternative = v;
            selected = i;
          }
        }
        if (selected < 0)
          throw std::logic_error(
              "No unresolved child for finite opposite proof");
        best = selected;
      }
      auto &c = children[best];
      uint64_t cp =
          any ? std::min(tp, second + 1)
              : (tp == INF ? INF : std::min(INF, tp - cur.pn + c.m.pn));
      uint64_t cd =
          any ? (td == INF ? INF : std::min(INF, td - cur.dn + c.m.dn))
              : std::min(td, second + 1);
      auto revision = bound_revision;
      c.m = search(c.s, depth - 1, cp, cd, &c.canon);
      // Children have distinct keys at this depth. A descent can affect a
      // sibling only by proving a new bound at a smaller remaining depth.
      if (revision != bound_revision && depth > 1)
        for (size_t i = 0; i < children.size(); i++) {
          auto &sibling = children[i];
          if (int(i) == best || !sibling.m.pn || !sibling.m.dn)
            continue;
          auto solved = get_bound(sibling.canon.key, depth - 1);
          if (!solved.pn || !solved.dn)
            sibling.m = solved;
        }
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
    unsigned present = 0;
    for (int i = 0; i < C; i++)
      if (s.b[i])
        present |= 1 << (owner(s.b[i]) - 1);
    if (opponent_proof && s.placed == N && !(present & GOAL)) {
      int id = proof.size();
      proof.push_back({s, {}});
      return {id, 0};
    }
    auto bk = cache_canonical(s, 0).key;
    auto known = bounds.find(bk);
    if (known != bounds.end()) {
      int d = opponent_proof ? known->second.fail : known->second.win;
      if (d <= bound)
        bound = d;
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
    auto cached = cache_canonical(canon.s, bound);
    auto k = cached.key;
    Entry e;
    auto existing = table.find(k);
    if (existing != table.end())
      e = existing->second;
    if (existing != table.end() && e.best >= 0) {
      auto it = std::find(legal.begin(), legal.end(),
                          SYM[INV[cached.symmetry]][e.best]);
      if (it != legal.end())
        std::iter_swap(legal.begin(), it);
    }
    if (any) {
      for (size_t i = 0; i < legal.size(); i++) {
        auto m = get(play(canon.s, legal[i]), bound - 1);
        if ((opponent_proof ? m.dn : m.pn) == 0) {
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
      unsigned present = 0;
      for (int i = 0; i < C; i++)
        if (proof[id].s.b[i])
          present |= 1 << (owner(proof[id].s.b[i]) - 1);
      bool eliminated = opponent_proof && !proof[id].s.winner &&
                        proof[id].s.placed == N && !(present & GOAL);
      out << '\"' << virtual_id
          << "\":{\"eliminated\":" << (eliminated ? "true" : "false")
          << ",\"children\":[";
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
namespace fs = std::filesystem;
template <class T> void wr(std::ostream &o, const T &v) {
  o.write(reinterpret_cast<const char *>(&v), sizeof(v));
}
template <class T> void rd(std::istream &i, T &v) {
  i.read(reinterpret_cast<char *>(&v), sizeof(v));
  if (!i)
    throw std::runtime_error("Truncated cache");
}
void wk(std::ostream &o, const Key &k) {
  for (auto v : k.x)
    wr(o, v);
  wr(o, k.meta);
}
void rk(std::istream &i, Key &k) {
  for (auto &v : k.x)
    rd(i, v);
  rd(i, k.meta);
}
uint64_t fingerprint(const std::string &path) {
  std::ifstream in(path, std::ios::binary);
  if (!in)
    throw std::runtime_error("Cannot read executable fingerprint");
  uint64_t h = 14695981039346656037ULL;
  char c;
  while (in.get(c)) {
    h ^= uint8_t(c);
    h *= 1099511628211ULL;
  }
  return h;
}

void read_tables(std::istream &in, Search &s, bool normalize = true) {
  uint64_t count;
  rd(in, count);
  if (count > s.capacity)
    throw std::runtime_error("Increase entry limit");
  for (uint64_t i = 0; i < count; i++) {
    Key k;
    Entry e;
    rk(in, k);
    rd(in, e.m.pn);
    rd(in, e.m.dn);
    rd(in, e.best);
    if (e.best < -1 || e.best >= C)
      throw std::runtime_error("Invalid cached move");
    if (e.m.pn > INF || e.m.dn > INF)
      throw std::runtime_error("Invalid metrics");
    if (normalize) {
      if (e.m.pn && e.m.dn == INF)
        e.m.dn = 64;
      auto canonical = canonical_key(k);
      k = canonical.key;
      if (e.best >= 0)
        e.best = SYM[canonical.symmetry][e.best];
    }
    auto previous = s.table.find(k);
    if (previous == s.table.end() || (!e.m.pn || !e.m.dn)) {
      if (previous != s.table.end() && ((!e.m.pn && !previous->second.m.dn) ||
                                        (!e.m.dn && !previous->second.m.pn)))
        throw std::logic_error("Contradictory role-normalized proofs");
      s.table[k] = e;
    }
  }
  rd(in, count);
  if (count + s.table.size() > s.capacity)
    throw std::runtime_error("Increase entry limit");
  for (uint64_t i = 0; i < count; i++) {
    Key k;
    Bound b;
    rk(in, k);
    rd(in, b.win);
    rd(in, b.fail);
    if (b.win < 0 || b.win > 1001 || b.fail < 0 || b.fail > 1001)
      throw std::runtime_error("Invalid horizons");
    if (normalize)
      k = canonical_key(k).key;
    auto previous = s.bounds.find(k);
    if (previous == s.bounds.end())
      s.bounds[k] = b;
    else {
      previous->second.win = std::min(previous->second.win, b.win);
      previous->second.fail = std::min(previous->second.fail, b.fail);
      if (previous->second.win <= 1000 && previous->second.fail <= 1000)
        throw std::logic_error("Contradictory role bounds");
    }
  }
  if (in.peek() != std::char_traits<char>::eof())
    throw std::runtime_error("Trailing cache data");
}
void import_old(const fs::path &path, Search &s, const std::string &exe) {
  std::ifstream in(path, std::ios::binary);
  uint64_t magic, sig, manifest;
  rd(in, magic);
  rd(in, sig);
  rd(in, manifest);
  if (magic != 0x43574446504e0001ULL || sig != fingerprint(exe))
    throw std::runtime_error("Unrecognized source checkpoint");
  for (int expected : {W, N, CONTROL, GOAL}) {
    int v;
    rd(in, v);
    if (v != expected)
      throw std::runtime_error("Wrong imported game or target");
  }
  int unused;
  for (int j = 0; j < 4; j++)
    rd(in, unused);
  int jobs;
  rd(in, jobs);
  if (jobs < 1 || jobs > 200000)
    throw std::runtime_error("Invalid job count");
  rd(in, s.nodes);
  rd(in, s.hits);
  for (int j = 0; j < jobs; j++) {
    int solved;
    uint64_t visits;
    rd(in, solved);
    rd(in, visits);
  }
  read_tables(in, s);
}
void save(const fs::path &path, const Search &s, uint64_t sig, const Key &root,
          int depth) {
  std::ofstream out(path.string() + ".tmp", std::ios::binary);
  uint64_t magic = 0x43574446504e0005ULL;
  wr(out, magic);
  wr(out, sig);
  wk(out, root);
  for (int v : {W, N, CONTROL, GOAL, depth})
    wr(out, v);
  wr(out, s.nodes);
  wr(out, s.hits);
  uint64_t count = s.table.size();
  wr(out, count);
  for (const auto &pair : s.table) {
    const auto &e = pair.second;
    wk(out, pair.first);
    wr(out, e.m.pn);
    wr(out, e.m.dn);
    wr(out, e.best);
  }
  count = s.bounds.size();
  wr(out, count);
  for (const auto &pair : s.bounds) {
    const auto &b = pair.second;
    wk(out, pair.first);
    wr(out, b.win);
    wr(out, b.fail);
  }
  out.close();
  if (!out)
    throw std::runtime_error("Cannot save cache");
  fs::rename(path.string() + ".tmp", path);
}
void load(const fs::path &path, Search &s, uint64_t sig, const Key &root,
          int depth) {
  std::ifstream in(path, std::ios::binary);
  uint64_t magic, stored;
  rd(in, magic);
  rd(in, stored);
  Key r;
  rk(in, r);
  if (magic != 0x43574446504e0005ULL || stored != sig || !(r == root))
    throw std::runtime_error("Wrong executable or root for cache");
  for (int expected : {W, N, CONTROL, GOAL, depth}) {
    int v;
    rd(in, v);
    if (v != expected)
      throw std::runtime_error("Wrong cache configuration");
  }
  rd(in, s.nodes);
  rd(in, s.hits);
  read_tables(in, s, false);
}
void seed_bounds(Search &s, const char *path) {
  std::ifstream in(path);
  if (!in)
    throw std::runtime_error("Cannot open seed file");
  int w, n, t, placed, won, rank;
  size_t added = 0;
  while (in >> w) {
    if (!(in >> n >> t >> placed >> won >> rank))
      throw std::runtime_error("Truncated seed record");
    if (w != W || n != N || placed != N || t < 1 || t > N || rank < 1 ||
        rank > 1000 || won < 0 || won > 1 || GOAL != (1 << (N - 1)))
      throw std::runtime_error("Wrong seed configuration");
    State q;
    q.turn = t;
    q.placed = placed;
    for (int i = 0; i < C; i++) {
      int v;
      if (!(in >> v) || v < 0 || v > 3 * N)
        throw std::runtime_error("Bad seed board");
      q.b[i] = v;
    }
    auto key = cache_canonical(q, 0).key;
    auto &bound = s.bounds[key];
    if (won)
      bound.win = std::min(bound.win, rank);
    else
      bound.fail = std::min(bound.fail, rank);
    if (bound.win <= 1000 && bound.fail <= 1000)
      throw std::runtime_error("Contradictory seed");
    if (s.bounds.size() + s.table.size() > s.capacity)
      throw std::runtime_error("Increase entry limit for endgame seeds");
    ++added;
  }
  if (!in.eof())
    throw std::runtime_error("Bad seed input");
  std::cerr << "Seeded " << added << " checked endgames" << std::endl;
}
int main(int argc, char **argv) {
  try {
    if (argc < 6)
      return 2;
    double seconds = std::stod(argv[1]);
    int depth = std::stoi(argv[2]), bits = std::stoi(argv[3]),
        target = std::stoi(argv[4]);
    fs::path dir = argv[5];
    DUAL = true;
    State root;
    int turn, placed;
    if (!(std::cin >> W >> N >> turn >> placed) || W < 2 || W > 9 || N < 2 ||
        N > 4 || target < 1 || target > N || turn < 1 || turn > N ||
        placed < 0 || placed > N || bits < 10 || bits > 26 || depth < 1 ||
        depth > 1000 || !(seconds > 0))
      return 2;
    root.turn = turn;
    root.placed = placed;
    CONTROL = GOAL = 1 << (target - 1);
    init();
    for (int i = 0; i < C; i++) {
      int v;
      if (!(std::cin >> v) || v < 0 || v > 3 * N)
        return 2;
      root.b[i] = v;
    }
    unsigned alive = 0;
    for (int i = 0; i < C; i++)
      if (root.b[i])
        alive |= 1 << (owner(root.b[i]) - 1);
    if (placed == N && alive && !(alive & (alive - 1)))
      for (int p = 1; p <= N; p++)
        if (alive & (1 << (p - 1)))
          root.winner = p;
    fs::create_directories(dir);
    Search s(bits);
    auto key = canonical(root, 0).key;
    auto sig = fingerprint(argv[0]);
    auto file = dir / "cache.bin";
    if (fs::exists(file))
      load(file, s, sig, key, depth);
    else if (argc > 7)
      import_old(argv[6], s, argv[7]);
    if (const char *seeds = std::getenv("CW_ENDGAME_SEEDS"))
      seed_bounds(s, seeds);
    std::cout << "{\"event\":\"start\",\"entries\":" << s.table.size()
              << ",\"bounds\":" << s.bounds.size() << ",\"visits\":" << s.nodes
              << "}" << std::endl;
    auto start = Clock::now(),
         end = start + std::chrono::duration_cast<Clock::duration>(
                           std::chrono::duration<double>(seconds));
    Metrics m;
    bool full = false;
    while (Clock::now() < end) {
      deadline = std::min(end, Clock::now() + std::chrono::seconds(30));
      try {
        m = s.search(root, depth, INF, INF);
      } catch (const Timeout &) {
        m = s.get(root, depth);
      } catch (const Capacity &) {
        m = s.get(root, depth);
        full = true;
      }
      save(file, s, sig, key, depth);
      std::cout << "{\"event\":\"checkpoint\",\"entries\":" << s.table.size()
                << ",\"bounds\":" << s.bounds.size()
                << ",\"visits\":" << s.nodes << ",\"pn\":" << m.pn
                << ",\"dn\":" << m.dn
                << ",\"capacity\":" << (full ? "true" : "false") << "}"
                << std::endl;
      if (!m.pn || !m.dn || full || (m.pn == INF && m.dn == INF))
        break;
    }
    bool certified = false;
    if (!m.pn || !m.dn) {
      s.opponent_proof = !m.dn;
      deadline = Clock::now() + std::chrono::seconds(120);
      try {
        auto p = s.build(root, depth);
        std::ofstream out(dir / "proof.json");
        s.write(out, p.first, INV[p.second]);
        if (!out)
          return 3;
        certified = true;
      } catch (const Timeout &) {
      } catch (const Capacity &) {
      }
    }
    std::cout << "{\"status\":\""
              << (certified ? (s.opponent_proof ? "DENIED" : "PROVEN")
                            : "UNKNOWN")
              << "\",\"visits\":" << s.nodes << ",\"seconds\":"
              << std::chrono::duration<double>(Clock::now() - start).count()
              << "}" << std::endl;
    return 0;
  } catch (const std::exception &e) {
    std::cerr << e.what() << '\n';
    return 3;
  }
}
