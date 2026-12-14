import os
import sys
import unittest

sys.path.insert(0, os.environ.get("WORKSPACE", "."))

from textutils import slugify  # noqa: E402


class TestSlugify(unittest.TestCase):
    def test_examples(self):
        self.assertEqual(slugify("Hello, World!"), "hello-world")
        self.assertEqual(slugify("  A--B  "), "a-b")
        self.assertEqual(slugify("Café Über"), "cafe-uber")
        self.assertEqual(slugify("!!!"), "")

    def test_edge_cases(self):
        self.assertEqual(slugify(""), "")
        self.assertEqual(slugify("One"), "one")
        self.assertEqual(slugify("a_b c.d"), "a-b-c-d")
        self.assertEqual(slugify("123 Go!"), "123-go")
        self.assertEqual(slugify("--already--slugged--"), "already-slugged")


if __name__ == "__main__":
    unittest.main()
