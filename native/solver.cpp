#include "symmetry.hpp"
uint64_t hashkey(Key k) {
    uint64_t x=uint64_t(k)^uint64_t(k>>64)*0x9e3779b97f4a7c15ULL;
    x^=x>>30;x*=0xbf58476d1ce4e5b9ULL;x^=x>>27;x*=0x94d049bb133111ebULL;
    return x^(x>>31);
}
struct Entry { Key k=0; int depth=-1; int8_t value=0,flag=0,move=-1; };
struct Timeout {};
struct Solver {
    std::vector<Entry> table;
    Clock::time_point deadline;
    uint64_t nodes=0,hits=0;
    Solver(double seconds,int bits): table(size_t(1)<<bits), deadline(Clock::now()+std::chrono::duration_cast<Clock::duration>(std::chrono::duration<double>(seconds))) {}
    int search(const State&s,int depth,int alpha,int beta) {
        ++nodes;
        if((nodes&1023)==0 && Clock::now()>=deadline) throw Timeout{};
        auto legal=moves(s);
        if(legal.empty()) return -1;
        if(!depth) return 0;
        const auto canon=canonical(s); const Key k=canon.key; auto &slot=table[hashkey(k)&(table.size()-1)];
        Entry old=slot; int preferred=-1;
        if(old.depth>=0 && old.k==k) {
            preferred=old.move<0 ? -1 : INV[canon.symmetry][old.move];
            // A proved extreme is independent of horizon. All other bounds are
            // reusable only at the SAME depth (not arbitrary deeper horizons).
            bool proven=(old.value==1 && old.flag!=2)||(old.value==-1 && old.flag!=1);
            if(proven || old.depth==depth) {
                ++hits;
                if(old.flag==0) return old.value;
                if(old.flag==1) alpha=std::max(alpha,int(old.value));
                if(old.flag==2) beta=std::min(beta,int(old.value));
                if(alpha>=beta) return old.value;
            }
        }
        struct Child {int move,order;State state;};std::vector<Child> children;
        for(int m:legal) {
            State t=play(s,m);
            if(moves(t).empty()) {slot={k,depth,1,0,int8_t(SYM[canon.symmetry][m])};return 1;}
            int order=0;
            for(int v:t.b) order+=v>0 ? -8-v : v<0 ? 8-v : 0;
            if(m==preferred)order+=100000;
            children.push_back({m,order,t});
        }
        std::stable_sort(children.begin(),children.end(),[](const Child&a,const Child&b){return a.order>b.order;});
        int a0=alpha,b0=beta,best=-2,bestmove=-1;
        for(const auto &c:children) {
            int value=-search(c.state,depth-1,-beta,-alpha);
            if(value>best){best=value;bestmove=c.move;}
            alpha=std::max(alpha,value); if(alpha>=beta)break;
        }
        int8_t flag=best<=a0 ? 2 : best>=b0 ? 1 : 0;
        slot={k,depth,int8_t(best),flag,int8_t(SYM[canon.symmetry][bestmove])};
        return best;
    }
    int bestmove(const State&s) const {
        auto canon=canonical(s);
        auto &e=table[hashkey(canon.key)&(table.size()-1)];
        return e.k==canon.key&&e.depth>=0&&e.move>=0 ? INV[canon.symmetry][e.move] : -1;
    }
};
int main(int argc,char**argv) {
    init();
    double seconds=argc>1?std::stod(argv[1]):10;
    int maxdepth=argc>2?std::stoi(argv[2]):100;
    int bits=argc>3?std::stoi(argv[3]):20;
    if(!(seconds>0)||maxdepth<1||maxdepth>1000||bits<10||bits>25)return 2;
    State s;
    if(!(std::cin>>s.phase)||s.phase<0||s.phase>2)return 2;
    for(int&v:s.b)if(!(std::cin>>v)||v<-3||v>3)return 2;
    if(argc>4 && std::string(argv[4])=="children") {
        for(int m:moves(s)) {auto t=play(s,m);std::cout<<m<<' '<<t.phase;for(int v:t.b)std::cout<<' '<<v;std::cout<<'\n';}return 0;
    }
    auto start=Clock::now();Solver solver(seconds,bits);
    int completed=0,value=0,best=-1;
    if(moves(s).empty())value=-1;
    else for(int d=1;d<=maxdepth;d++) {
        try {value=solver.search(s,d,-2,2);completed=d;best=solver.bestmove(s);}
        catch(const Timeout&) {break;}
        std::cerr<<"depth="<<d<<" outcome="<<value<<" nodes="<<solver.nodes<<"\n";
        if(value)break;
    }
    double elapsed=std::chrono::duration<double>(Clock::now()-start).count();
    std::cout<<"{\"outcome\":\""<<(value==1?"WIN":value==-1?"LOSS":"UNKNOWN")<<"\",\"move\":"<<best<<",\"depth\":"<<completed<<",\"nodes\":"<<solver.nodes<<",\"hits\":"<<solver.hits<<",\"seconds\":"<<elapsed<<"}\n";
}
