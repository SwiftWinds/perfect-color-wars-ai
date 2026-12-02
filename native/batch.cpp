// Resumable opening decomposition. Every completed result includes a full
// proof.
#define COLOR_WARS_DFPN_LIBRARY
#include "dfpn.cpp"
#include <cmath>
#include <filesystem>
#include <sstream>
namespace fs = std::filesystem;
struct Job {
  std::string id;
  State s;
  int solved = 0;
  uint64_t visits = 0;
};
template <class T> void write_value(std::ostream &out, const T &v) {
  out.write(reinterpret_cast<const char *>(&v), sizeof(v));
}
template <class T> void read_value(std::istream &in, T &v) {
  in.read(reinterpret_cast<char *>(&v), sizeof(v));
  if (!in)
    throw std::runtime_error("Truncated checkpoint");
}
void write_key(std::ostream &out, const Key &k) {
  for (auto x : k.x)
    write_value(out, x);
  write_value(out, k.meta);
}
void read_key(std::istream &in, Key &k) {
  for (auto &x : k.x)
    read_value(in, x);
  read_value(in, k.meta);
}
uint64_t fingerprint(const std::string &s) {
  uint64_t h = 14695981039346656037ULL;
  for (unsigned char c : s) {
    h ^= c;
    h *= 1099511628211ULL;
  }
  return h;
}
uint64_t file_fingerprint(const std::string &path) {
  std::ifstream in(path, std::ios::binary);
  if (!in)
    throw std::runtime_error("Cannot fingerprint executable");
  std::ostringstream s;
  s << in.rdbuf();
  return fingerprint(s.str());
}
void save(const fs::path &path, const Search &s, const std::vector<Job> &jobs,
          int round, int cursor, uint64_t signature, uint64_t manifest) {
  auto temporary = path.string() + ".tmp";
  std::ofstream out(temporary, std::ios::binary | std::ios::trunc);
  uint64_t magic = 0x43574446504e0001ULL;
  write_value(out, magic);
  write_value(out, signature);
  write_value(out, manifest);
  for (int v : {W, N, CONTROL, GOAL, int(s.table.size()), int(s.bounds.size()),
                round, cursor, int(jobs.size())})
    write_value(out, v);
  write_value(out, s.nodes);
  write_value(out, s.hits);
  for (const auto &job : jobs) {
    write_value(out, job.solved);
    write_value(out, job.visits);
  }
  uint64_t count = 0;
  for (const auto &e : s.table)
    count += e.valid;
  write_value(out, count);
  for (const auto &e : s.table)
    if (e.valid) {
      write_key(out, e.key);
      write_value(out, e.m.pn);
      write_value(out, e.m.dn);
      write_value(out, e.best);
    }
  count = 0;
  for (const auto &e : s.bounds)
    count += e.valid;
  write_value(out, count);
  for (const auto &e : s.bounds)
    if (e.valid) {
      write_key(out, e.key);
      write_value(out, e.win);
      write_value(out, e.fail);
    }
  out.close();
  if (!out)
    throw std::runtime_error("Cannot save checkpoint");
  fs::rename(temporary, path);
}
void load(const fs::path &path, Search &s, std::vector<Job> &jobs, int &round,
          int &cursor, uint64_t signature, uint64_t manifest) {
  if (!fs::exists(path))
    return;
  std::ifstream in(path, std::ios::binary);
  uint64_t magic, sig, man;
  read_value(in, magic);
  read_value(in, sig);
  read_value(in, man);
  if (magic != 0x43574446504e0001ULL || sig != signature || man != manifest)
    throw std::runtime_error(
        "Checkpoint belongs to a different binary or job manifest");
  for (int expected :
       {W, N, CONTROL, GOAL, int(s.table.size()), int(s.bounds.size())}) {
    int got;
    read_value(in, got);
    if (got != expected)
      throw std::runtime_error("Checkpoint configuration mismatch");
  }
  read_value(in, round);
  read_value(in, cursor);
  int jobcount;
  read_value(in, jobcount);
  if (round < 0 || cursor < 0 || cursor > int(jobs.size()) ||
      jobcount != int(jobs.size()))
    throw std::runtime_error("Invalid checkpoint cursor");
  read_value(in, s.nodes);
  read_value(in, s.hits);
  for (auto &job : jobs) {
    read_value(in, job.solved);
    read_value(in, job.visits);
    if (job.solved < 0 || job.solved > 2)
      throw std::runtime_error("Invalid solved flag");
  }
  uint64_t count;
  read_value(in, count);
  if (count > s.table.size())
    throw std::runtime_error("Invalid checkpoint table size");
  for (uint64_t i = 0; i < count; i++) {
    Entry e;
    read_key(in, e.key);
    read_value(in, e.m.pn);
    read_value(in, e.m.dn);
    read_value(in, e.best);
    if (e.m.pn > INF || e.m.dn > INF)
      throw std::runtime_error("Invalid checkpoint metrics");
    e.valid = true;
    s.table[Hash{}(e.key) & (s.table.size() - 1)] = e;
  }
  read_value(in, count);
  if (count > s.bounds.size())
    throw std::runtime_error("Invalid checkpoint bound size");
  for (uint64_t i = 0; i < count; i++) {
    Bound e;
    read_key(in, e.key);
    read_value(in, e.win);
    read_value(in, e.fail);
    if (e.win < 0 || e.win > 1001 || e.fail < 0 || e.fail > 1001)
      throw std::runtime_error("Invalid checkpoint horizon");
    e.valid = true;
    s.bounds[Hash{}(e.key) & (s.bounds.size() - 1)] = e;
  }
  if (in.peek() != std::char_traits<char>::eof())
    throw std::runtime_error("Unexpected checkpoint trailing data");
}
int main(int argc, char **argv) {
  try {
    if (argc < 7) {
      std::cerr << "usage: batch seconds depth table_bits target directory "
                   "stop_on_opponent < jobs\n";
      return 2;
    }
    double seconds = std::stod(argv[1]);
    int depth = std::stoi(argv[2]), bits = std::stoi(argv[3]),
        target = std::stoi(argv[4]);
    fs::path directory = argv[5];
    bool stop = std::stoi(argv[6]);
    if (!(seconds > 0) || depth < 1 || depth > 1000 || bits < 10 || bits > 25 ||
        target < 1 || target > 4)
      return 2;
    DUAL = true;
    CONTROL = GOAL = 1 << (target - 1);
    std::vector<Job> jobs;
    std::unordered_set<std::string> identifiers;
    std::string line, manifest_text;
    while (std::getline(std::cin, line)) {
      if (line.empty())
        continue;
      manifest_text += line + '\n';
      std::istringstream in(line);
      Job job;
      int w, n, t, p;
      if (!(in >> job.id >> w >> n >> t >> p) ||
          job.id.find_first_not_of("0123456789abcdefghijklmnopqrstuvwxyz_-") !=
              std::string::npos ||
          w < 2 || w > 9 || n < 2 || n > 4 || target > n || t < 1 || t > n ||
          p < 0 || p > n)
        return 2;
      if (!identifiers.insert(job.id).second)
        return 2;
      if (jobs.empty()) {
        W = w;
        N = n;
        init();
      } else if (W != w || N != n)
        return 2;
      job.s.turn = t;
      job.s.placed = p;
      for (int i = 0; i < C; i++) {
        int v;
        if (!(in >> v) || v < 0 || v > 3 * N)
          return 2;
        job.s.b[i] = v;
      }
      unsigned alive = 0;
      for (int i = 0; i < C; i++)
        if (job.s.b[i])
          alive |= 1 << (owner(job.s.b[i]) - 1);
      if (p == N && alive && !(alive & (alive - 1)))
        for (int q = 1; q <= N; q++)
          if (alive & (1 << (q - 1)))
            job.s.winner = q;
      if (!job.s.winner && moves(job.s).empty())
        return 2;
      jobs.push_back(job);
    }
    if (jobs.empty())
      return 2;
    fs::create_directories(directory);
    Search search(bits);
    int round = 0, cursor = 0;
    uint64_t signature = file_fingerprint(argv[0]),
             manifest = fingerprint(manifest_text);
    auto checkpoint = directory / "checkpoint.bin";
    load(checkpoint, search, jobs, round, cursor, signature, manifest);
    for (auto &job : jobs)
      if (job.solved && !fs::exists(directory / (job.id + ".json")))
        job.solved = 0;
    std::cout << "{\"event\":\"start\",\"jobs\":" << jobs.size()
              << ",\"round\":" << round << ",\"cursor\":" << cursor
              << ",\"visits\":" << search.nodes << "}" << std::endl;
    auto start = Clock::now(),
         end = start + std::chrono::duration_cast<Clock::duration>(
                           std::chrono::duration<double>(seconds)),
         last_save = start;
    bool stopped = false;
    while (Clock::now() < end && !stopped) {
      bool all = true;
      for (const auto &job : jobs)
        all &= job.solved != 0;
      if (all)
        break;
      if (cursor == int(jobs.size())) {
        cursor = 0;
        ++round;
      }
      auto &job = jobs[cursor];
      if (job.solved) {
        ++cursor;
        continue;
      }
      double slice = std::min(20.0, 0.025 * std::pow(4.0, std::min(round, 10)));
      deadline = std::min(end, Clock::now() +
                                   std::chrono::duration_cast<Clock::duration>(
                                       std::chrono::duration<double>(slice)));
      uint64_t before = search.nodes;
      Metrics result;
      try {
        result = search.search(job.s, depth, INF, INF);
      } catch (const Timeout &) {
        result = search.get(job.s, depth);
      }
      job.visits += search.nodes - before;
      if (!result.pn || !result.dn) {
        search.proof.clear();
        search.proof_index.clear();
        search.opponent_proof = result.dn == 0;
        deadline = std::min(end, Clock::now() + std::chrono::seconds(60));
        try {
          auto root = search.build(job.s, depth);
          auto file = directory / (job.id + ".json");
          std::ofstream out(file.string() + ".tmp");
          search.write(out, root.first, INV[root.second]);
          out.close();
          if (!out)
            throw std::runtime_error("Cannot write proof");
          fs::rename(file.string() + ".tmp", file);
          job.solved = search.opponent_proof ? 2 : 1;
        } catch (const Timeout &) {
        }
        search.proof.clear();
        search.proof_index.clear();
      }
      std::cout << "{\"job\":\"" << job.id << "\",\"round\":" << round
                << ",\"status\":\""
                << (job.solved == 1   ? "PROVEN"
                    : job.solved == 2 ? "OPPONENT_PROVEN"
                                      : "UNKNOWN")
                << "\",\"visits\":" << job.visits << ",\"pn\":" << result.pn
                << ",\"dn\":" << result.dn << "}" << std::endl;
      stopped = stop && job.solved == 2;
      ++cursor;
      if (job.solved || Clock::now() - last_save >= std::chrono::seconds(60)) {
        save(checkpoint, search, jobs, round, cursor, signature, manifest);
        last_save = Clock::now();
      }
    }
    save(checkpoint, search, jobs, round, cursor, signature, manifest);
    int solved = 0;
    for (const auto &j : jobs)
      solved += j.solved != 0;
    std::cout << "{\"event\":\"checkpoint\",\"solved\":" << solved
              << ",\"jobs\":" << jobs.size() << ",\"visits\":" << search.nodes
              << ",\"round\":" << round << ",\"cursor\":" << cursor << "}"
              << std::endl;
    return 0;
  } catch (const std::exception &e) {
    std::cerr << e.what() << '\n';
    return 3;
  }
}
