"""Measure installed STEP clearances and retain the actual common solids for inspection."""
from __future__ import annotations

from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import sys

import build123d as bd
from OCP.BRepAlgoAPI import BRepAlgoAPI_Common, BRepAlgoAPI_Cut


def scalar(value):
    if type(value) not in (float, int) or not math.isfinite(value):
        raise ValueError("Fit dimensions and pose must be finite numbers")
    return value


def vector(values):
    if not isinstance(values, list) or len(values) != 3:
        raise ValueError("Use three coordinates for each fit rotation or translation")
    return [scalar(v) for v in values]


def coordinates(point):
    return [round(scalar(v), 7) for v in point]


def placed_leaves(shape, parent, name):
    world = parent * shape.location
    if not shape.children:
        part = bd.Compound.cast(shape.wrapped.Located(world.wrapped))
        if not part.is_valid or not part.solids() or any(scalar(s.volume) <= 0 for s in part.solids()):
            raise ValueError(f"Expected valid positive-volume STEP solids in {name}")
        yield name, part
        return
    counts = Counter()
    for child in shape.children:
        label = child.label or 'part'
        counts[label] += 1
        yield from placed_leaves(child, world, f'{name}/{label}[{counts[label]}]')


def boolean_solids(operation, a, b):
    result = operation(a.wrapped, b.wrapped)
    if not result.IsDone() or result.Shape().IsNull():
        raise ValueError("Incomplete solid operation during fit inspection")
    shape = bd.Compound.cast(result.Shape())
    if not shape.is_valid:
        raise ValueError("Invalid solid operation during fit inspection")
    return shape.solids()


def contains_box(outer, inner):
    return all(a <= b + 1e-6 for a, b in zip(outer.min, inner.min)) and all(
        a >= b - 1e-6 for a, b in zip(outer.max, inner.max))


def swept_envelope(leaves, radius, radial, axial):
    # The local Z axis is the shaft axis. The actual exported part must fit
    # inside the nominal cylinder before any allowance for motion is added.
    lo = min(p.bounding_box().min.Z for _, p in leaves)
    hi = max(p.bounding_box().max.Z for _, p in leaves)
    center = bd.Pos(0, 0, (lo + hi) / 2)
    nominal = center * bd.Cylinder(radius, hi - lo)
    for name, part in leaves:
        for solid in part.solids():
            if any(abs(scalar(s.volume)) > 1e-9 for s in boolean_solids(BRepAlgoAPI_Cut, solid, nominal)):
                raise ValueError(f"{name} extends beyond the declared sweep radius")
    return center * bd.Cylinder(radius + radial, hi - lo + 2 * axial)


def inspect(fixed_path, moving_path, settings, output=None):
    defaults = dict(translate_mm=[0, 0, 0], rotate_deg=[0, 0, 0], sweep_radius_mm=None,
                    radial_play_mm=0, axial_play_mm=0)
    if 'min_mm' not in settings or set(settings) - defaults.keys() - {'min_mm'}:
        raise ValueError("Expected a minimum clearance and supported fit settings")
    config = {**defaults, **settings}
    minimum, radial, axial = (scalar(config[k]) for k in ('min_mm', 'radial_play_mm', 'axial_play_mm'))
    radius = config['sweep_radius_mm']
    if min(minimum, radial, axial) < 0 or (radius is not None and scalar(radius) <= 0):
        raise ValueError("Use nonnegative limits and a positive sweep radius")
    if radius is None and (radial or axial):
        raise ValueError("Motion allowances require a sweep radius")
    x, y, z = vector(config['rotate_deg'])
    pose = bd.Pos(*vector(config['translate_mm'])) * bd.Rot(Z=z) * bd.Rot(Y=y) * bd.Rot(X=x)
    fixed = list(placed_leaves(bd.import_step(fixed_path), bd.Location(), 'fixed'))
    model = bd.import_step(moving_path)
    if radius is None:
        moving = list(placed_leaves(model, pose, 'moving'))
    else:
        local = list(placed_leaves(model, bd.Location(), 'moving'))
        moving = [('swept envelope', pose * swept_envelope(local, radius, radial, axial))]
    rows, collisions = [], []
    nearest = math.inf
    for left, a in fixed:
        for right, b in moving:
            for i, solid_a in enumerate(a.solids(), 1):
                for j, solid_b in enumerate(b.solids(), 1):
                    distance, p, q = solid_a.distance_to_with_closest_points(solid_b)
                    distance = scalar(distance)
                    if distance < 0:
                        raise ValueError("Invalid negative distance from CAD kernel")
                    patches = []
                    # Separate surfaces can still enclose a whole solid. In
                    # that case one bounding box must also enclose the other.
                    aa, bb = solid_a.bounding_box(), solid_b.bounding_box()
                    if distance <= 1e-6 or contains_box(aa, bb) or contains_box(bb, aa):
                        for common in boolean_solids(BRepAlgoAPI_Common, solid_a, solid_b):
                            volume = scalar(common.volume)
                            if volume <= 0:
                                raise ValueError("Invalid intersection volume")
                            box = common.bounding_box()
                            common.label = f'interference-{len(collisions) + 1}'
                            common.color = bd.Color('red')
                            collisions.append(common)
                            patches.append(dict(name=common.label, volume_mm3=volume,
                                                bounds_mm=[coordinates(box.min), coordinates(box.max)]))
                    if patches:
                        distance = 0.
                    nearest = min(nearest, distance)
                    rows.append(dict(fixed=left, moving=right, solid_indices=[i, j], distance_mm=distance,
                                     closest_mm=[coordinates(p), coordinates(q)], intersections=patches))
    if not rows:
        raise ValueError("No solid pairs to inspect")
    rows.sort(key=lambda row: row['distance_mm'])
    summary = dict(status='pass' if not collisions and nearest >= minimum else 'fail',
                   minimum_mm=minimum, measured_mm=nearest, overlap_count=len(collisions),
                   pairwise_overlap_mm3=sum(p['volume_mm3'] for row in rows for p in row['intersections']))
    if output is not None:
        members = []
        for name, part in fixed + moving:
            part.label = name
            members.append(part)
        exports = [('fit', members)]
        if collisions:
            exports.append(('interference', collisions))
        for label, shapes in exports:
            if not bd.export_step(bd.Compound(children=shapes, label=label), output / f'{label}.step'):
                raise ValueError(f"Could not export {label}.step")
    return dict(summary=summary, settings=config, pairs=rows)


def main():
    output, fixed, moving, settings = map(Path, sys.argv[1:])
    report = inspect(fixed, moving, json.loads(settings.read_text()), output)
    report['inputs'] = {key: dict(file=p.name, sha256=hashlib.sha256(p.read_bytes()).hexdigest())
                        for key, p in [('fixed', fixed), ('moving', moving)]}
    (output / 'fit.json').write_text(json.dumps(report, indent=2, allow_nan=False) + '\n')


if __name__ == '__main__':
    main()
