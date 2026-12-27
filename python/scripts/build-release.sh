#!/usr/bin/env bash
# Builds the beam-client wheel and sdist for a release:
#
#   python/scripts/build-release.sh 0.2.246 0.1.304 out/
#
# The second version is the oldest beta9 it accepts. The Release workflow runs
# this, then the approver runs it again on their own machine and compares the
# two. So the result may only depend on the commit and the versions: it builds a
# clean copy, with pinned build tools.
set -euo pipefail

usage="usage: build-release.sh VERSION BETA9_VERSION OUTPUT_DIR"
version=${1:?$usage} beta9=${2:?$usage}
mkdir -p "${3:?$usage}"
out=$(cd "$3" && pwd)
for v in "$version" "$beta9"; do
  [[ $v =~ ^[0-9]+\.[0-9]+\.[0-9]+(rc[0-9]+)?$ ]] || { echo "Not a release version: $v" >&2; exit 1; }
done

cd "$(dirname "${BASH_SOURCE[0]}")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
tar --exclude=./dist --exclude=./.venv --exclude=__pycache__ -cf - . | tar -xf - -C "$work"

VERSION=$version BETA9=$beta9 python3 - "$work/pyproject.toml" <<'PY'
import os, re, sys
path = sys.argv[1]
text = open(path).read()
for key, value in (("version", os.environ["VERSION"]), ("beta9", "^" + os.environ["BETA9"])):
    text, count = re.subn(rf'(?m)^{key} = "[^"]*"$', f'{key} = "{value}"', text)
    assert count == 1, f"expected one {key} line in {path}, found {count}"
open(path, "w").write(text)
PY

export SOURCE_DATE_EPOCH=1704067200
uv build --quiet --python 3.11 --build-constraints "$work/build-constraints.txt" --require-hashes --out-dir "$out" "$work"
rm -f "$out/.gitignore"
ls "$out"
