// Finite-horizon proof-number search with a transposition DAG.
// Depth is part of the key, so edges are acyclic. Horizon leaves disprove only
// this bounded claim, never the unbounded game. Only successful proofs escape.
#include "symmetry.hpp"
#include <unordered_map>
#include <unordered_set>
#include <fstream>
#include <deque>
constexpr uint64_t INF=uint64_t(1)<<50;
struct Hash {
 size_t operator()(Key k)const{uint64_t x=uint64_t(k)^uint64_t(k>>64)*0x9e3779b97f4a7c15ULL;x^=x>>30;x*=0xbf58476d1ce4e5b9ULL;return x^(x>>27);}
};
struct Edge{int move,id,symmetry;};
struct Added{int id,symmetry;};
struct Node{
 State s;uint64_t pn=1,dn=1;int depth=0;bool expanded=false;
 std::vector<Edge> children;std::vector<int> parents;
};
struct Search{
 std::vector<Node> nodes;std::unordered_map<Key,int,Hash> index;
 bool opponent;int root_orientation=0;int limit;size_t cap;uint64_t hits=0;
 Search(State s,bool other,int depth,size_t cap):opponent(other),limit(depth),cap(cap){nodes.reserve(std::min(cap,size_t(1000000)));root_orientation=INVERSE_SYM[add(s,0,-1).symmetry];}
 bool is_or(int id)const{return (nodes[id].depth%2==0)!=opponent;}
 Added add(const State&s,int depth,int parent){
  bool terminal=moves(s).empty();Key k=0;int t=0;State normalized=s;
  if(!terminal){auto canon=canonical(s);t=canon.symmetry;k=(canon.key<<10)|depth;normalized=transformed(s,t);auto it=index.find(k);if(it!=index.end()){if(parent>=0)nodes[it->second].parents.push_back(parent);++hits;return {it->second,t};}}
  Node n;n.s=normalized;n.depth=depth;if(parent>=0)n.parents.push_back(parent);
  if(terminal){bool win=(depth%2==1)!=opponent;n.pn=win?0:INF;n.dn=win?INF:0;n.expanded=true;}
  else if(depth==limit){n.pn=INF;n.dn=0;n.expanded=true;}
  int id=nodes.size();nodes.push_back(std::move(n));if(!terminal)index.emplace(k,id);return {id,t};
 }
 void propagate(int id){
  std::deque<int> pending{id};
  while(!pending.empty()){
   int p=pending.front();pending.pop_front();auto &n=nodes[p];if(n.children.empty())continue;
   bool either=is_or(p);uint64_t mn=INF,sum=0;
   for(auto e:n.children){mn=std::min(mn,either?nodes[e.id].pn:nodes[e.id].dn);sum=std::min(INF,sum+(either?nodes[e.id].dn:nodes[e.id].pn));}
   uint64_t pn=either?mn:sum,dn=either?sum:mn;
   if(pn==n.pn && dn==n.dn)continue;
   n.pn=pn;n.dn=dn;
   for(int parent:n.parents)pending.push_back(parent);
  }
 }
 void expand(int id){
  State s=nodes[id].s;int depth=nodes[id].depth;
  struct Child{int move,order;State s;};std::vector<Child> children;
  for(int m:moves(s)){
   State t=play(s,m);int score=0;
   for(int i=0;i<25;i++)if(t.b[i])score+=(t.b[i]<0?1:-1)*(10+std::abs(t.b[i])+int(adjacent[i].size()));
   if(s.phase==1){int dist=10;for(int i=0;i<25;i++)if(s.b[i]<0)dist=std::min(dist,std::abs(i/5-m/5)+std::abs(i%5-m%5));if(dist==1)score-=10000;if(dist==2)score+=1000;}
   children.push_back({m,score,t});
  }
  std::stable_sort(children.begin(),children.end(),[](const Child&a,const Child&b){return a.order>b.order;});
  for(auto&child:children){auto c=add(child.s,depth+1,id);nodes[id].children.push_back({child.move,c.id,c.symmetry});}
  nodes[id].expanded=true;propagate(id);
 }
 bool run(double seconds){
  auto deadline=Clock::now()+std::chrono::duration_cast<Clock::duration>(std::chrono::duration<double>(seconds));
  unsigned count=0;
  while(nodes[0].pn && nodes[0].dn && nodes.size()+25<=cap){
   if((count++&255)==0 && Clock::now()>=deadline)break;
   int id=0;
   while(!nodes[id].children.empty()){
    bool either=is_or(id);uint64_t minimum=INF;int best=-1;
    for(auto e:nodes[id].children){auto n=either?nodes[e.id].pn:nodes[e.id].dn;if(best<0||n<minimum){best=e.id;minimum=n;}}
    id=best;
   }
   if(nodes[id].expanded)throw std::logic_error("selected solved DAG leaf");
   expand(id);
  }
  return nodes[0].pn==0;
 }
 void certificate(std::ostream&out){
  out<<"{\"root\":"<<root_orientation<<",\"nodes\":{";std::vector<std::pair<int,int>> stack{{0,root_orientation}};std::unordered_set<int> visited;bool first=true;
  while(!stack.empty()){
   auto [id,orientation]=stack.back();stack.pop_back();int virtual_id=id*8+orientation;if(!visited.insert(virtual_id).second)continue;
   if(!first)out<<',';first=false;out<<'"'<<virtual_id<<"\":{\"children\":[";bool firstedge=true;
   for(auto e:nodes[id].children){
    if(is_or(id)&&nodes[e.id].pn)continue;
    int child_orientation=COMPOSE[orientation][INVERSE_SYM[e.symmetry]];
    if(!firstedge)out<<',';firstedge=false;
    out<<"{\"move\":"<<SYM[orientation][e.move]<<",\"id\":"<<e.id*8+child_orientation<<'}';
    stack.push_back({e.id,child_orientation});if(is_or(id))break;
   }
   out<<"]}";
  }
  out<<"}}\n";
 }

};
int main(int argc,char**argv){
 init();double seconds=argc>1?std::stod(argv[1]):10;bool opponent=argc>2?std::stoi(argv[2])!=0:false;int depth=argc>3?std::stoi(argv[3]):64;size_t cap=argc>4?std::stoull(argv[4]):1000000;
 State s;if(!(std::cin>>s.phase)||s.phase<0||s.phase>2)return 2;for(int&v:s.b)if(!(std::cin>>v)||v<-3||v>3)return 2;
 if(!(seconds>0)||depth<1||depth>1000||cap<26)return 2;
 auto start=Clock::now();Search search(s,opponent,depth,cap);bool win=search.run(seconds);int move=-1;
 if(win){for(auto e:search.nodes[0].children)if(search.nodes[e.id].pn==0){move=SYM[search.root_orientation][e.move];break;}if(argc>5){std::ofstream out(argv[5]);search.certificate(out);if(!out)return 3;}}
 std::cout<<"{\"outcome\":\""<<(win?(opponent?"LOSS":"WIN"):"UNKNOWN")<<"\",\"move\":"<<move<<",\"nodes\":"<<search.nodes.size()<<",\"hits\":"<<search.hits<<",\"proof\":"<<search.nodes[0].pn<<",\"disproof\":"<<search.nodes[0].dn<<",\"seconds\":"<<std::chrono::duration<double>(Clock::now()-start).count()<<"}\n";
}
