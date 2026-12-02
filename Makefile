CXX ?= c++
CXXFLAGS ?= -O3 -std=c++17 -Wall -Wextra -Werror

.PHONY: all test verify clean
all: native/solver native/proof_number

native/solver: native/solver.cpp native/engine.hpp native/symmetry.hpp
	$(CXX) $(CXXFLAGS) $< -o $@
test: all
	python3 -m unittest discover -s tests -v
clean:
	rm -f native/solver native/proof_number
native/proof_number: native/proof_number.cpp native/engine.hpp native/symmetry.hpp
	$(CXX) $(CXXFLAGS) $< -o $@

verify:
	python3 verify_solution.py
