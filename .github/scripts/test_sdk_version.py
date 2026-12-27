import unittest

from sdk_version import latest_version, next_version

PYPI = ["0.1.2rc1", "0.1.99", "0.1.302", "0.1.303", "0.1.303.post1", "junk"]
NPM = ["1.0.0-rc.33", "1.1.5", "1.1.6"]


class NextVersionTest(unittest.TestCase):
    def test_releases_the_next_patch(self):
        self.assertEqual(next_version("pypi", PYPI, "release"), "0.1.304")
        self.assertEqual(next_version("npm", NPM, "release"), "1.1.7")

    def test_counts_pre_releases_up(self):
        self.assertEqual(next_version("pypi", PYPI, "pre-release"), "0.1.304rc1")
        self.assertEqual(next_version("pypi", PYPI + ["0.1.304rc9", "0.1.304rc10"], "pre-release"), "0.1.304rc11")
        self.assertEqual(next_version("npm", NPM + ["1.1.7-rc.1"], "pre-release"), "1.1.7-rc.2")

    def test_releases_what_the_pre_releases_were_for(self):
        self.assertEqual(next_version("pypi", PYPI + ["0.2.0rc1"], "release"), "0.2.0")
        self.assertEqual(next_version("pypi", PYPI + ["0.2.0rc1", "0.2.0"], "release"), "0.2.1")

    def test_accepts_a_newer_version_you_choose(self):
        self.assertEqual(next_version("pypi", PYPI, "release", "0.2.0"), "0.2.0")
        self.assertEqual(next_version("npm", NPM, "pre-release", "2.0.0-rc.1"), "2.0.0-rc.1")

    def test_finds_the_newest_published_version(self):
        self.assertEqual(latest_version("pypi", PYPI, "pre-release"), "0.1.303")
        self.assertEqual(latest_version("pypi", PYPI + ["0.1.304rc1", "0.1.304rc2"], "pre-release"), "0.1.304rc2")
        self.assertEqual(latest_version("pypi", PYPI + ["0.1.304rc1", "0.1.304rc2"], "release"), "0.1.303")
        self.assertEqual(latest_version("pypi", PYPI + ["0.1.304rc1", "0.1.304"], "pre-release"), "0.1.304")

    def test_refuses_any_other_version(self):
        for registry, published, kind, wanted in [
            ("pypi", PYPI, "release", "0.1.303"),            # already published
            ("pypi", PYPI, "release", "0.1.100"),            # older than the latest
            ("pypi", PYPI, "pre-release", "0.1.303rc1"),     # for a version that is out
            ("pypi", PYPI, "release", "0.1.304rc1"),         # a pre-release, released as a release
            ("pypi", PYPI, "pre-release", "0.1.304"),        # and the other way round
            ("pypi", PYPI, "pre-release", "0.1.304-rc.1"),   # npm's spelling
            ("pypi", PYPI, "release", "0.1.304; echo hi"),
            ("npm", NPM, "release", "v1.1.7"),
        ]:
            with self.subTest(wanted), self.assertRaises(SystemExit):
                next_version(registry, published, kind, wanted)


if __name__ == "__main__":
    unittest.main()
