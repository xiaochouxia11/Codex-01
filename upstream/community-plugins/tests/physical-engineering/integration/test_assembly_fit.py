"""Inspect real STEP interfaces, including retained failing candidates."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile

import build123d as bd

ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = ROOT / 'plugins/physical-engineering/scripts'
sys.path.insert(0, str(SCRIPTS))
import assembly_fit
import verify_assembly


class AssemblyFit(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix='fit-')
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.fixed = self.root / 'fixed.step'
        self.moving = self.root / 'moving.step'

    def test_contact_containment_and_transformed_clearance(self):
        bd.export_step(bd.Box(8, 10, 12), self.fixed)
        bd.export_step(bd.Box(2, 4, 6), self.moving)

        def inspect(z):
            return assembly_fit.inspect(self.fixed, self.moving, dict(
                min_mm=0, rotate_deg=[90, 0, 0], translate_mm=[0, 0, z]))['summary']

        inside = inspect(0)
        self.assertEqual(inside['status'], 'fail')
        self.assertAlmostEqual(inside['pairwise_overlap_mm3'], 48)
        self.assertEqual(inspect(8)['status'], 'pass')
        self.assertAlmostEqual(inspect(8.75)['measured_mm'], .75)

    def test_full_turn_and_play_must_fit_even_if_static_part_clears(self):
        # A rotary dial inside a ring. The full dial, including its displacement,
        # must clear the fixed rim at every angle.
        bd.export_step(bd.Cylinder(10, 2) - bd.Cylinder(8, 4), self.fixed)
        bd.export_step(bd.Box(12, 2, 1), self.moving)

        def inspect(**options):
            return assembly_fit.inspect(self.fixed, self.moving, dict(min_mm=1, **options))['summary']

        self.assertEqual(inspect()['status'], 'pass')
        swept = inspect(sweep_radius_mm=6.5, radial_play_mm=.6)
        self.assertAlmostEqual(swept['measured_mm'], .9)
        self.assertEqual(swept['status'], 'fail')
        self.assertGreater(inspect(sweep_radius_mm=6.5, radial_play_mm=2)['overlap_count'], 0)
        with self.assertRaisesRegex(ValueError, 'extends beyond'):
            inspect(sweep_radius_mm=5)
        with self.assertRaises(ValueError):
            inspect(radial_play_mm=.5)

    def test_recipe_gates_on_real_component_clearance(self):
        recipe = SCRIPTS.parent / 'fixtures/sensor-enclosure'
        out = self.root / 'out'
        out.mkdir()
        subprocess.run([sys.executable, '-B', recipe / 'geometry/build.py', out], check=True, capture_output=True)
        (out / 'bom.csv').write_bytes((recipe / 'catalog/parts.csv').read_bytes())
        config = json.loads((recipe / 'assembly.json').read_text())
        fit = dict(id='installed', fixed='components/lid.step', moving='components/sensor_board.step', min_mm=6.3)
        config['inspection']['fits'] = [fit]
        for limit, status in [(6.3, 'fail'), (6.1, 'pass')]:
            fit['min_mm'] = limit
            (self.root / 'assembly.json').write_text(json.dumps(config))
            report = verify_assembly.verify(out, self.root)
            self.assertEqual(report['status'], status, report.get('error'))
            result = next(c for c in report['checks'] if c['id'] == 'fit-installed')
            self.assertEqual(result['status'], status)
            self.assertAlmostEqual(result['actual']['measured_mm'], 6.2)

    def test_filmed_board_against_three_archived_revisions(self):
        # Only the actual exported STEP inputs are used. No saved fit reports
        # or project-specific code are read or executed by this regression.
        archive = ROOT / 'docs/media/physical-engineering/lantern-65/Lantern-65-design-kit.zip'
        with ZipFile(archive) as kit:
            self.moving.write_bytes(kit.read('Lantern-65/Flight-controller/assembly/Whoop-F405-A-mechanical.step'))
            for i, (name, expected, count, gap) in enumerate([
                ('boards/intermediate-frame/frame.step', 'fail', 6, 0.),
                ('boards/board-window-trial/frame.step', 'fail', 0, .428897),
                ('components/frame.step', 'pass', 0, .694849),
            ]):
                self.fixed.write_bytes(kit.read('Lantern-65/Aircraft/' + name))
                output = self.root / f'candidate {i}'
                proc = subprocess.run([sys.executable, '-B', SCRIPTS / 'engineering.py', 'assembly-fit',
                                       self.fixed, self.moving, output, '--min-mm', '.5',
                                       '--translate-mm', '0', '0', '6', '--runtime', os.environ.get('PE_RUNTIME', sys.prefix)],
                                      capture_output=True, text=True, timeout=300)
                self.assertEqual(proc.returncode, 0 if expected == 'pass' else 2, proc.stdout + proc.stderr)
                report = json.loads((output / 'fit.json').read_text())
                result = report['summary']
                self.assertEqual(result['status'], expected)
                self.assertEqual(result['overlap_count'], count)
                self.assertAlmostEqual(result['measured_mm'], gap, places=5)
                self.assertTrue((output / 'fit.step').is_file())
                self.assertEqual((output / 'interference.step').exists(), bool(count))
                if count:
                    solids = bd.import_step(output / 'interference.step').solids()
                    self.assertEqual(len(solids), count)
                    self.assertAlmostEqual(sum(s.volume for s in solids), 15.189398, places=4)
                    self.assertAlmostEqual(result['pairwise_overlap_mm3'], 15.189398, places=4)
