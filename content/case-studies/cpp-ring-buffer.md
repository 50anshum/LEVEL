---
title: Learning C++ with a lock-free ring buffer
slug: cpp-ring-buffer
summary: A fixed-size queue for one writer and one reader, built first with a mutex and then with std::atomic, to learn RAII, templates and memory ordering.
description: An in-progress C++ learning project: a single-producer, single-consumer ring buffer, checked with ThreadSanitizer, property tests and benchmarks.
language: C++
year: 2026
order: 3
learning: true
---

## Problem

Modern C++ promises safety through types and RAII without giving up speed. Two threads sharing memory is where that promise is hardest to keep, and a ring buffer for one writer and one reader is small enough to finish.

## Method

- Build the simple version first: a `std::mutex` around a `std::deque<T>`, behind a push and pop API.
- Replace it with a fixed-capacity array and two `std::atomic<std::size_t>` indices, using acquire and release ordering.
- Make it a template over the element type and capacity, and keep ownership clear with RAII.
- Pad the two indices onto separate cache lines, then measure whether that actually helps.

## Validation

- Property tests: random sequences of pushes and pops must behave exactly like `std::deque`.
- ThreadSanitizer on stress tests with one producer and one consumer.
- A Google Benchmark comparison of the mutex and lock-free versions on the same machine.

## Result

In progress. Measurements will appear here once both versions pass every check above. Nothing is claimed until then.

## What I'd improve

- Questions I expect to revisit: whether relaxed loads are enough on each thread's own index, and how to report a full buffer without blocking.
- Try C++20 `std::atomic::wait` for a blocking variant.
