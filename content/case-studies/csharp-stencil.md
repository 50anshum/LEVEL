---
title: Learning C# with a diffusion stencil
slug: csharp-stencil
summary: The 2D heat equation on a grid, written in NumPy first and then in C# with Span, SIMD vectors and parallel loops, keeping both answers identical.
description: An in-progress C# learning project: a finite-difference diffusion stencil validated against a NumPy reference and measured with BenchmarkDotNet.
language: C#
year: 2026
order: 4
learning: true
---

## Problem

C# and .NET now offer low-level speed tools such as `Span<T>` and hardware SIMD vectors, alongside a safe managed runtime. A finite-difference stencil, where each cell is updated from its neighbours, is a clear test of how far that goes.

## Method

- Write the NumPy reference: explicit time steps of the 2D heat equation with a stable step size.
- Port it to C# as plain loops first, then use `Span<T>` to avoid allocations, `System.Numerics.Vector<T>` for SIMD, and `Parallel.For` across rows.
- Save both versions' grids to the same file format so they can be compared directly.

## Validation

- Both versions must agree to rounding error after many steps.
- With periodic boundaries the total heat must stay constant; any drift is a bug.
- A single hot cell must spread like the known Gaussian solution.
- BenchmarkDotNet timings for each step of the port, so the effect of each optimisation is visible.

## Result

In progress. Speed and accuracy numbers will appear here once the C# version matches the reference. Nothing is claimed until then.

## What I'd improve

- Try an implicit scheme, which allows much larger time steps.
- Compare the garbage collector's effect with and without pooled arrays.
