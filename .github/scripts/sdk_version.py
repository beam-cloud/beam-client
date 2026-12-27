#!/usr/bin/env python3
"""Pick the next SDK version from the ones already published.

    sdk_version.py pypi:beta9 pre-release            0.1.304rc1, then 0.1.304rc2
    sdk_version.py pypi:beta9 release                0.1.304
    sdk_version.py pypi:beta9 release 0.2.0          0.2.0, if it's newer than every release
    sdk_version.py npm:@beamcloud/beam-js release    1.1.8 (pre-releases are 1.1.8-rc.1)
    sdk_version.py --latest pypi:beta9 release       the newest release that is out
    sdk_version.py --latest pypi:beta9 pre-release   the same, or a pre-release that is newer

beta9 and beam-client each have a copy of this file. Keep them the same.
"""

import json
import re
import sys
import urllib.parse
import urllib.request

VERSION = re.compile(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:(?:rc|-rc\.)([1-9]\d*))?")


def parse(version):
    """((major, minor, patch), rc number or None), or None if it isn't a version we'd release."""
    match = VERSION.fullmatch(version)
    if not match:
        return None
    major, minor, patch, rc = match.groups()
    return (int(major), int(minor), int(patch)), int(rc) if rc else None


def spell(registry, base, rc=None):
    text = ".".join(map(str, base))
    if rc is None:
        return text
    return f"{text}rc{rc}" if registry == "pypi" else f"{text}-rc.{rc}"


def next_version(registry, published, kind, wanted=""):
    known = [parsed for parsed in map(parse, published) if parsed]
    released = max((base for base, rc in known if rc is None), default=(0, 0, 0))
    if wanted:
        parsed = parse(wanted)
        if not parsed or spell(registry, *parsed) != wanted:
            raise SystemExit(f"{wanted!r} is not a version like {spell(registry, (0, 1, 304))} "
                             f"or {spell(registry, (0, 1, 304), 1)}.")
        if (parsed[1] is not None) != (kind == "pre-release"):
            raise SystemExit(f"{wanted} is not a {kind}.")
        if wanted in published:
            raise SystemExit(f"{wanted} is already published.")
        if parsed[0] <= released:
            raise SystemExit(f"{wanted} is not newer than {spell(registry, released)}, the latest release.")
        return wanted
    # Release what the newest pre-releases were for, or else the next patch.
    candidates = [base for base, rc in known if rc is not None and base > released]
    base = max(candidates, default=(*released[:2], released[2] + 1))
    if kind == "release":
        return spell(registry, base)
    return spell(registry, base, max((rc for b, rc in known if b == base and rc is not None), default=0) + 1)


def latest_version(registry, published, kind):
    known = [parsed for parsed in map(parse, published) if parsed and (parsed[1] is None or kind == "pre-release")]
    if not known:
        raise SystemExit("Nothing is published yet.")
    # A release is newer than its own pre-releases.
    return spell(registry, *max(known, key=lambda v: (v[0], v[1] is None, v[1] or 0)))


def published_versions(registry, name):
    url = (f"https://pypi.org/pypi/{name}/json" if registry == "pypi"
           else f"https://registry.npmjs.org/{urllib.parse.quote(name, safe='@')}")
    with urllib.request.urlopen(url, timeout=30) as resp:
        data = json.load(resp)
    return list(data["releases"] if registry == "pypi" else data["versions"])


def main(argv):
    latest = argv[:1] == ["--latest"]
    argv = argv[1:] if latest else argv
    if len(argv) not in (2, 3) or argv[1] not in ("pre-release", "release"):
        raise SystemExit(__doc__)
    registry, _, name = argv[0].partition(":")
    if registry not in ("pypi", "npm") or not name:
        raise SystemExit(__doc__)
    if latest and len(argv) == 3:
        raise SystemExit(__doc__)
    print((latest_version if latest else next_version)(registry, published_versions(registry, name), *argv[1:]))


if __name__ == "__main__":
    main(sys.argv[1:])
