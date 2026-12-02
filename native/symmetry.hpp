#pragma once
#include "engine.hpp"
const auto SYM = [] {
    std::array<std::array<int,25>,8> maps{};
    for(int t=0;t<8;t++)for(int i=0;i<25;i++) {
        int r=i/5,c=i%5;
        if(t>=4)c=4-c;
        for(int k=0;k<t%4;k++){int tmp=r;r=c;c=4-tmp;}
        maps[t][i]=r*5+c;
    }
    return maps;
}();
const auto INV = [] {
    std::array<std::array<int,25>,8> maps{};
    for(int t=0;t<8;t++)for(int i=0;i<25;i++)maps[t][SYM[t][i]]=i;
    return maps;
}();
struct Canonical {Key key;int symmetry;};
Canonical canonical(const State&s) {
    Canonical best{~Key(0),0};
    for(int t=0;t<8;t++) {
        Key k=Key(s.phase)<<75;
        for(int i=0;i<25;i++)k|=Key(s.b[i]+3)<<(3*(24-SYM[t][i]));
        if(k<best.key)best={k,t};
    }
    return best;
}

State transformed(const State&s,int t) {
    State out;out.phase=s.phase;
    for(int i=0;i<25;i++)out.b[SYM[t][i]]=s.b[i];
    return out;
}
const auto COMPOSE=[] {
    std::array<std::array<int,8>,8> out{};
    for(int a=0;a<8;a++)for(int b=0;b<8;b++)for(int c=0;c<8;c++) {
        bool same=true;
        for(int i=0;i<25;i++)same &= SYM[a][SYM[b][i]]==SYM[c][i];
        if(same)out[a][b]=c;
    }
    return out;
}();
const auto INVERSE_SYM=[] {
    std::array<int,8> out{};
    for(int a=0;a<8;a++)for(int b=0;b<8;b++)if(COMPOSE[a][b]==0)out[a]=b;
    return out;
}();
