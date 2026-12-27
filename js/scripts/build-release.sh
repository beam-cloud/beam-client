#!/usr/bin/env bash
# Builds the beam-js package for a release:
#
#   js/scripts/build-release.sh 1.1.7 out/
#
# The Release workflow runs this, then the approver runs it again on their own
# machine and compares the two. So the result may only depend on the commit and
# the version: it builds a clean copy, with the dependencies in the lockfile.
set -euo pipefail

usage="usage: build-release.sh VERSION OUTPUT_DIR"
version=${1:?$usage}
mkdir -p "${2:?$usage}"
out=$(cd "$2" && pwd)
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?$ ]] || { echo "Not a release version: $version" >&2; exit 1; }

cd "$(dirname "${BASH_SOURCE[0]}")/.."
source=$PWD
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
tar --exclude=./dist --exclude=./node_modules -cf - . | tar -xf - -C "$work"
cd "$work"

# Dependencies' install scripts aren't needed to build, so they don't run.
npm ci --ignore-scripts --no-audit --no-fund --loglevel=error
npm version "$version" --no-git-tag-version --allow-same-version >/dev/null
npm run build --silent >&2
assets=lib/resources/abstraction/vm-image-assets.ts
cmp -s "$assets" "$source/$assets" || { echo "js/$assets is out of date. Run \`npm run build\` in js, and commit it." >&2; exit 1; }
npm run test:package --silent >&2
npm pack --ignore-scripts --loglevel=error --pack-destination "$out" >/dev/null
ls "$out"
