---
title: Learning C with a configuration parser
slug: c-config-parser
summary: A small key-and-value config format parsed in C, with every allocation made through functions the caller supplies and every error reported, never a crash.
description: An in-progress C learning project: a configuration parser checked with AddressSanitizer, failing-allocator tests and libFuzzer.
language: C
year: 2026
order: 2
learning: true
---

## Problem

C gives you memory and trusts you with it. A parser for a simple config format is a good way to learn that responsibility, because untrusted input reaches every error path and any mistake shows up as a leak or an out-of-bounds read.

## Method

- Define a small format: sections, keys, strings, integers and booleans, with line and column numbers in every error.
- Write a version that allocates nothing, pointing into the input, then one that copies into memory from allocation functions the caller passes in.
- Return an error code and a message for every failure; never call `exit` or `abort` from the library.
- Compile with `-Wall -Wextra -Werror` under both GCC and Clang.

## Validation

- Unit tests under AddressSanitizer and UndefinedBehaviorSanitizer, so leaks and overruns fail the build.
- A failing allocator that refuses the first, second, third allocation and so on, to prove every failure path cleans up.
- libFuzzer on random and mutated input.

## Result

In progress. Code size and test results will appear here once the parser passes every check above. Nothing is claimed until then.

## What I'd improve

- Decide whether comments and multi-line strings are worth the extra complexity.
- Write a C++ wrapper later, as a bridge to the C++ project.
