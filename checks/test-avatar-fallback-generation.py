"""Real fallback regeneration must preserve approved expression bytes and never write obsolete hair.

Run: py -B checks/test-avatar-fallback-generation.py. Writes only to a temporary directory.
"""
from pathlib import Path
import importlib.util
import shutil
import sys
import tempfile
import unittest
from unittest import mock

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("fallback_expressions", ROOT / "scripts/generate-reboot-face-hair.py")
generator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(generator)


class FallbackGeneration(unittest.TestCase):
    def test_exact_expression_bytes_and_no_hair_writes(self):
        source = ROOT / "art-sources/avatar-models/expressions"
        if not source.is_dir():
            self.skipTest("Restore the private expression sources before full regeneration verification")
        with tempfile.TemporaryDirectory(prefix="avatar-fallback-regression-") as folder:
            scratch = Path(folder)
            art, hd, sd = scratch / "art", scratch / "hd", scratch / "sd"
            shutil.copytree(source, art / "expressions")
            expected = {}
            for tier, destination in [("sprites-hd", hd), ("sprites", sd)]:
                shutil.copytree(ROOT / "public/avatars" / tier / "base-body", destination / "base-body")
                for file in (ROOT / "public/avatars" / tier / "expressions").rglob("*.png"):
                    expected[(tier, file.relative_to(ROOT / "public/avatars" / tier).as_posix())] = file.read_bytes()
                (destination / "hair").mkdir()
                (destination / "hair/preview-sentinel.png").write_bytes(b"unchanged legacy preview")
            with mock.patch.multiple(generator, ART=art, HD_ROOT=hd, SD_ROOT=sd,
                                     EXPRESSION_SHEET=art / "expressions/expressions.jpeg"):
                self.assertEqual(generator.main(), 0)
            actual = {(tier, file.relative_to(destination).as_posix()): file.read_bytes()
                      for tier, destination in [("sprites-hd", hd), ("sprites", sd)]
                      for file in destination.rglob("*.png")
                      if file.relative_to(destination).parts[0] != "base-body"}
            for tier in ["sprites-hd", "sprites"]:
                self.assertEqual(actual.pop((tier, "hair/preview-sentinel.png")), b"unchanged legacy preview")
            self.assertEqual(len(expected), 192)
            self.assertEqual(actual, expected)


if __name__ == "__main__":
    unittest.main()
