CXX ?= c++
CXXFLAGS ?= -O3 -std=c++17 -Wall -Wextra -Werror

.PHONY: all test verify clean
all: native/solver native/proof_number native/multiplayer native/equilibrium native/dfpn native/batch native/safety native/retained

native/solver: native/solver.cpp native/engine.hpp native/symmetry.hpp
	$(CXX) $(CXXFLAGS) $< -o $@
test: all
	python3 -m unittest discover -s tests -v
clean:
	rm -f native/solver native/proof_number native/multiplayer native/equilibrium native/dfpn native/batch native/safety native/retained
native/proof_number: native/proof_number.cpp native/engine.hpp native/symmetry.hpp
	$(CXX) $(CXXFLAGS) $< -o $@

verify:
	python3 verify_solution.py

native/multiplayer: native/multiplayer.cpp native/multiplayer_common.hpp
	$(CXX) $(CXXFLAGS) $< -o $@
native/equilibrium: native/equilibrium.cpp native/multiplayer_common.hpp
	$(CXX) $(CXXFLAGS) $< -o $@

native/dfpn: native/dfpn.cpp native/multiplayer_common.hpp
	$(CXX) $(CXXFLAGS) $< -o $@

native/batch: native/batch.cpp native/dfpn.cpp native/multiplayer_common.hpp
	$(CXX) $(CXXFLAGS) $< -o $@

native/safety: native/safety.cpp native/multiplayer_common.hpp
	$(CXX) $(CXXFLAGS) $< -o $@

native/retained: native/retained.cpp native/multiplayer_common.hpp
	$(CXX) $(CXXFLAGS) $< -o $@
