"""Generator transaction regressions. Run: py -B checks/test-avatar-generation.py

All writes are to temporary directories. Full generation checks need the hash-verified local art sources.
"""
from __future__ import annotations

import copy
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock
from PIL import Image

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts/generate-avatar-refined.py"
spec = importlib.util.spec_from_file_location("refined_generator", SCRIPT)
assert spec and spec.loader
g = importlib.util.module_from_spec(spec)
spec.loader.exec_module(g)


def snapshot(root: Path) -> dict[str, bytes]:
    return {p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob("*") if p.is_file()}


class GeneratorSafety(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="avatar-generation-test-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.art = self.root / "art"
        shutil.copytree(ROOT / "scripts/avatar-art", self.art)
        self.output = self.root / "output"
        # Keep fault-injection tests small as catalog coverage grows. The integration test below checks the
        # complete real tree; transaction tests need protected files plus replacement/new/stale representatives.
        self.bundles = g.held_bundles()
        self.held = {rel for bundle in self.bundles for rel in bundle.values()}
        samples = {f"{tier}/{rel}" for tier in ("master", "hd", "sd") for rel in self.held}
        samples.add("hd/outfits/bulky/outfit-free-masc.png")
        for rel in samples:
            dst=self.output/rel
            dst.parent.mkdir(parents=True,exist_ok=True)
            shutil.copy2(ROOT/"public/avatars/refined"/rel,dst)
        self.manifest = self.root / "manifest.ts"
        self.manifest.write_bytes((ROOT / "src/content/avatars/refinedSprites.ts").read_bytes())
        (self.output / "stale.png").write_bytes(b"stale asset: preserve on failure")
        (self.output / "notes.txt").write_bytes(b"unmanaged file")
        self.prod = json.loads((self.art / "production.json").read_text())
        self.items = json.loads((self.art / "items.json").read_text())
        previous_art = g.ap.ART_SPEC
        self.addCleanup(setattr, g.ap, "ART_SPEC", previous_art)

    def write_spec(self, prod):
        (self.art / "production.json").write_text(json.dumps(prod), encoding="utf-8")

    def run_main(self):
        with mock.patch.object(sys, "argv", [str(SCRIPT), "--art", str(self.art),
                                           "--out", str(self.output), "--manifest", str(self.manifest)]):
            return g.main()

    def assert_outputs_unchanged(self, before):
        self.assertEqual(snapshot(self.output), before[0])
        self.assertEqual(self.manifest.read_bytes(), before[1])
        self.assertFalse(list(self.root.rglob(".avatar-publish-*")))

    def baseline(self):
        return snapshot(self.output), self.manifest.read_bytes()

    def test_reported_base_collision_fails_before_any_render_or_write(self):
        self.prod["bases"].append({"build": "fit-f", "tones": ["deep"], "expressions": []})
        self.write_spec(self.prod)
        molds = json.loads((self.art / "molds.json").read_text())
        molds["fit-f"] = copy.deepcopy(molds["bulky"])
        (self.art / "molds.json").write_text(json.dumps(molds))
        before = self.baseline()
        with mock.patch.object(g, "refine_body") as render, mock.patch.object(g, "write_tiers") as write:
            with self.assertRaisesRegex(SystemExit, "pool overlaps the held bundle"):
                self.run_main()
            render.assert_not_called()
            write.assert_not_called()
        self.assert_outputs_unchanged(before)

    def test_all_protected_path_categories_are_preflighted(self):
        cases = []
        for key in ("body", "face", "expression"):
            prod = {"bases": [{"build": "fit-f", "tones": ["deep"], "expressions": ["hero"]}],
                    "hair": [], "items": [], "sets": []}
            cases.append((key, prod, [{key: self.bundles[0][key]}]))
        for key, colour, on in (("front", "prateado", []), ("shadow", "preto", [["fit-f", "deep"]])):
            prod = {"bases": [], "hair": [{"style": "hair-free-spiky", "colours": [colour], "on": on}],
                    "items": [], "sets": []}
            cases.append((key, prod, self.bundles))
        for key, prod, bundles in cases:
            with self.subTest(key=key), self.assertRaisesRegex(SystemExit, "pool overlaps"):
                g.production_paths(prod, self.items, bundles)
        aliased = copy.deepcopy(cases[0][1])
        aliased["bases"][0]["build"] = "FIT-F"
        with self.assertRaisesRegex(SystemExit, "pool overlaps"):
            g.production_paths(aliased, self.items, self.bundles)
        for build in ("fit-f.", "fit-f ", "../fit-f"):
            aliased["bases"][0]["build"] = build
            with self.subTest(build=build), self.assertRaisesRegex(SystemExit, "Invalid asset path"):
                g.production_paths(aliased, self.items, self.bundles)

    def test_reuse_is_exact_reference_and_cannot_unlock_overwrites(self):
        plain = g.production_paths(self.prod, self.items, self.bundles)
        self.prod["reuse"] = sorted(self.held)
        self.assertEqual(g.production_paths(self.prod, self.items, self.bundles), plain | self.held)
        self.prod["bases"].append({"build": "fit-f", "tones": ["deep"], "expressions": []})
        with self.assertRaisesRegex(SystemExit, "pool overlaps"):
            g.production_paths(self.prod, self.items, self.bundles)
        for reuse in (["face/not-approved.png"], "face/fit-f/deep.png", [42]):
            prod = {"bases": [], "hair": [], "items": [], "reuse": reuse}
            with self.subTest(reuse=reuse), self.assertRaisesRegex(SystemExit, "exact held C2 paths"):
                g.production_paths(prod, self.items, self.bundles)

    def test_reused_base_and_hair_reference_are_typed_and_never_producers(self):
        prod={"bases":[{"build":"fit-f","tones":["deep"],"reuseBase":True,"expressions":["curious"]}],
              "hair":[],"items":[],"reuse":sorted(self.held)}
        planned=g.production_paths(prod,self.items,self.bundles)
        self.assertEqual(planned,self.held|{"expressions/fit-f/deep/curious.png"})
        prod["reuse"].remove(self.bundles[0]["face"])
        with self.assertRaisesRegex(SystemExit,"reuseBase requires"):
            g.production_paths(prod,self.items,self.bundles)
        prod={"bases":[],"items":[],"reuse":sorted(self.held),"hair":[{
            "style":"hair-free-spiky","colours":["prateado"],"on":[],"reference":self.bundles[0]["front"]}]}
        self.assertEqual(g.production_paths(prod,self.items,self.bundles),self.held)
        prod["hair"][0]["reference"]=self.bundles[0]["body"]
        with self.assertRaisesRegex(SystemExit,"held front"):
            g.production_paths(prod,self.items,self.bundles)

    def test_rim_repair_preserves_coverage_and_approved_hair(self):
        im=Image.new("RGBA",(16,16))
        for y in range(4,12):
            for x in range(5,12):im.putpixel((x,y),(100,110,130,255))
        im.putpixel((4,6),(226,236,250,120))
        fixed=g.refine_hair_rim(im)
        self.assertEqual(im.getchannel("A").tobytes(),fixed.getchannel("A").tobytes())
        for factor in (1,2,4):
            layer=g.ap.to_layer(fixed)
            self.assertFalse(list(g.background_rim(layer if factor==1 else g.reduce(*layer,factor))))
        held=Image.open(ROOT/"public/avatars/refined/master"/self.bundles[0]["front"]).convert("RGBA")
        self.assertEqual(g.refine_hair_rim(held).tobytes(),held.tobytes())

    def test_heavy_skirt_covers_the_original_base_shorts(self):
        molds=json.loads((ROOT/"scripts/avatar-art/molds.json").read_text())
        for build in ("heavy-m","heavy-f"):
            with self.subTest(build=build):
                item=self.items["outfit-free-fem"]
                cut=item["builds"][build]
                body=g.load(ROOT/f"public/avatars/refined/master/base-body/{build}/light.png")
                def uncovered(layer):
                    w,_,pixels=body
                    return sum(c[3]>=200 and c[2]>c[0]+10 and layer[2][y*w+x][3]==0
                               for y in range(molds[build]["waist"]-6,molds[build]["crotch"]+5)
                               for x in range(w) for c in [pixels[y*w+x]])
                old_cut={k:v for k,v in cut.items() if k!="skirtHem"}
                self.assertGreater(uncovered(g.ap.tailored_outfit(molds[build],item,old_cut,body)),0)
                self.assertEqual(uncovered(g.ap.tailored_outfit(molds[build],item,cut,body)),0)

    def test_eyewear_has_clear_optical_interiors_and_opaque_details(self):
        molds=json.loads((ROOT/"scripts/avatar-art/molds.json").read_text())
        for id in ("acc-glasses-navy","acc-spectacles-gold","acc-shades-cool"):
            for build,mold in molds.items():
                if build.startswith('_'):continue
                with self.subTest(item=id,build=build):
                    item=self.items[id]
                    layer=g.ap.eyewear(mold,item,item['builds'][build],(192,352,[]))
                    self.assertTrue({p[3] for p in layer[2]}<={0,255})
                    dx,dy=mold['head']['features']
                    self.assertEqual(layer[2][(46+dy)*192+95+dx][3],255 if item.get('lens') else 0)

    def test_late_generation_error_preserves_assets_manifest_and_stale_files(self):
        before = self.baseline()
        tiny = (4, 4, [(0, 0, 0, 0)] * 16)
        def fail_after_writing(stage, written, production):
            (stage / "partial.png").write_bytes(b"incomplete")
            raise RuntimeError("late recipe failure")
        with mock.patch.object(g, "check_sources"), mock.patch.object(g, "refine_body", return_value=tiny), \
             mock.patch.object(g, "refine_face", return_value=(tiny, tiny)), \
             mock.patch.object(g, "refine_hair", return_value=tiny), \
             mock.patch.object(g, "hair_shadow", return_value=tiny), \
             mock.patch.object(g, "produce", side_effect=fail_after_writing):
            with self.assertRaisesRegex(RuntimeError, "late recipe failure"):
                self.run_main()
        self.assert_outputs_unchanged(before)

    def stage_publication(self):
        stage = self.root / "stage"
        shutil.copytree(self.output, stage / "assets")
        for name in ("stale.png", "z-stale.png", "notes.txt"):
            (stage / "assets" / name).unlink(missing_ok=True)
        # Changes cover replacement, creation, manifest publication and removal of stale files.
        (stage / "assets/hd/outfits/bulky/outfit-free-masc.png").write_bytes(b"new staged bytes")
        (stage / "assets/new.png").write_bytes(b"new asset")
        (self.output / "z-stale.png").write_bytes(b"last stale file")
        (stage / "manifest.ts").write_bytes(b"new manifest")
        return stage

    def test_publication_failures_roll_back_every_managed_file(self):
        for failure in ("asset", "manifest", "stale"):
            with self.subTest(failure=failure):
                stage = self.stage_publication()
                before = self.baseline()
                replace = Path.replace
                def fail_once(src, dst):
                    hit = ((failure == "asset" and src.name.startswith("new-") and dst.name == "new.png") or
                           (failure == "manifest" and src.name.startswith("new-") and dst == self.manifest) or
                           (failure == "stale" and src == self.output / "z-stale.png"))
                    if hit:
                        raise OSError("injected publication failure")
                    return replace(src, dst)
                with mock.patch.object(Path, "replace", fail_once):
                    with self.assertRaisesRegex(OSError, "injected publication failure"):
                        g.publish_output(stage, self.output, self.manifest, self.held)
                self.assert_outputs_unchanged(before)
                shutil.rmtree(stage)

    def test_preparation_failure_and_invalid_manifest_do_not_publish(self):
        stage = self.stage_publication()
        before = self.baseline()
        write = Path.write_bytes
        def fail_prepare(path, data):
            if path.name.startswith("new-"):
                raise OSError("injected preparation failure")
            return write(path, data)
        with mock.patch.object(Path, "write_bytes", fail_prepare):
            with self.assertRaisesRegex(OSError, "injected preparation failure"):
                g.publish_output(stage, self.output, self.manifest, self.held)
        self.assert_outputs_unchanged(before)
        with self.assertRaises(OSError):
            g.publish_output(stage, self.output, self.root, self.held)
        self.assert_outputs_unchanged(before)

    def test_existing_protected_mismatch_is_never_overwritten(self):
        stage = self.stage_publication()
        rel = self.bundles[0]["face"]
        (stage / "assets/master" / rel).write_bytes(b"different held face")
        before = self.baseline()
        with self.assertRaisesRegex(SystemExit, "refusing to overwrite"):
            g.publish_output(stage, self.output, self.manifest, self.held)
        self.assert_outputs_unchanged(before)

    def test_success_removes_only_stale_pngs_and_leaves_held_files_untouched(self):
        stage = self.stage_publication()
        held_files = [self.output / tier / rel for tier in ("master", "hd", "sd") for rel in self.held]
        before = {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in held_files}
        g.publish_output(stage, self.output, self.manifest, self.held)
        self.assertEqual(self.manifest.read_bytes(), b"new manifest")
        self.assertEqual((self.output / "new.png").read_bytes(), b"new asset")
        self.assertFalse((self.output / "stale.png").exists())
        self.assertFalse((self.output / "z-stale.png").exists())
        self.assertEqual((self.output / "notes.txt").read_bytes(), b"unmanaged file")
        self.assertEqual({p: (p.read_bytes(), p.stat().st_mtime_ns) for p in held_files}, before)
        with mock.patch.object(Path, "replace") as replace:
            g.publish_output(stage, self.output, self.manifest, self.held)
            replace.assert_not_called()


class RealGeneration(unittest.TestCase):
    def test_determinism_reuse_and_approved_bytes(self):
        try:
            g.check_sources()
        except SystemExit as error:
            self.skipTest(f"Local source art required: {error}")
        approved = snapshot(ROOT / "public/avatars/refined")
        manifest = (ROOT / "src/content/avatars/refinedSprites.ts").read_bytes()
        with tempfile.TemporaryDirectory(prefix="avatar-generation-integration-") as folder:
            root = Path(folder)
            prod=json.loads((ROOT/"scripts/avatar-art/production.json").read_text())
            held={rel for bundle in g.held_bundles() for rel in bundle.values()}
            self.assertTrue(held<=set(prod.get("reuse",[])))
            output=root/"generated"
            out_manifest=root/"manifest.ts"
            mtimes=None
            for seed in (41, 9001):
                subprocess.run([sys.executable, "-B", str(SCRIPT), "--out", str(output), "--manifest", str(out_manifest)],
                               check=True, env={**os.environ, "PYTHONHASHSEED": str(seed)}, capture_output=True, text=True)
                self.assertEqual(snapshot(output), approved)
                self.assertEqual(out_manifest.read_bytes(), manifest)
                current={output/tier/rel:(output/tier/rel).stat().st_mtime_ns
                         for tier in ("master","hd","sd") for rel in held}
                if mtimes is not None:self.assertEqual(current,mtimes)
                mtimes=current
            text = out_manifest.read_text()
            pool = text.split("new Set(", 1)[1].split(");", 1)[0]
            self.assertTrue(held <= set(json.loads(pool)))
        self.assertEqual(snapshot(ROOT / "public/avatars/refined"), approved)
        self.assertEqual((ROOT / "src/content/avatars/refinedSprites.ts").read_bytes(), manifest)


if __name__ == "__main__":
    unittest.main(verbosity=2)
