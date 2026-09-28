#!/usr/bin/env bash
# scripts/compare-capture/build-cgtool.sh — compile the CGEvent helper.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p bin
swiftc -O -o bin/cgtool cgtool.swift
echo "built bin/cgtool"
