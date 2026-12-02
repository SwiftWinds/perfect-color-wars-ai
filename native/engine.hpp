#pragma once
// Shared transition kernel for the recorded JindoBlu wave rules.
// Zero means UNKNOWN, never draw. No heuristic evaluation enters the proof.
#include <algorithm>
#include <array>
#include <chrono>
#include <cstdint>
#include <iostream>
#include <stdexcept>
#include <vector>
using Clock = std::chrono::steady_clock;
using Key = unsigned __int128;
struct State { std::array<int,25> b{}; int phase=0; };
std::array<std::vector<int>,25> adjacent;
void init() {
    for(int i=0;i<25;i++) {
        if(i>=5) adjacent[i].push_back(i-5);
        if(i<20) adjacent[i].push_back(i+5);
        if(i%5) adjacent[i].push_back(i-1);
        if(i%5<4) adjacent[i].push_back(i+1);
    }
}
std::vector<int> moves(const State& s) {
    bool pos=false,neg=false;
    for(int v:s.b) {pos|=v>0;neg|=v<0;}
    if(s.phase==2 && (!pos||!neg)) return {};
    std::vector<int> out;
    for(int i=0;i<25;i++) if(s.phase<2 ? s.b[i]==0 : s.b[i]>0) out.push_back(i);
    return out;
}
State play(State s,int move) {
    if(s.phase<2) {s.b[move]=3; ++s.phase;}
    else if(++s.b[move]>=4) {
        // Every over-threshold arrival queues a pulse; victory is checked per wave.
        std::vector<int> wave{move};
        int negatives=0;for(int v:s.b) negatives+=v<0;
        bool won=false;
        while(!wave.empty() && !won) {
            std::vector<int> next;
            for(int i:wave) {
                for(int j:adjacent[i]) {
                    if(s.b[j]<0) --negatives;
                    s.b[j]=std::abs(s.b[j])+1;
                    if(s.b[j]>=4) next.push_back(j);
                }
                s.b[i]=0;
            }
            won=!negatives;
            wave=std::move(next);
        }
    }
    for(int&v:s.b)v=-v;
    return s;
}
