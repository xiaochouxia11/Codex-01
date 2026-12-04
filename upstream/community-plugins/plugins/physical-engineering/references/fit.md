# Measure two STEP files in their installed positions

Use this before committing to a housing, carrier or moving part. Keep each candidate in a separate directory. The inputs are STEP solids in millimeters. The first file stays fixed. The second rotates about its own file origin around fixed X, then Y, then Z, and finally translates in the fixed file's coordinates. All transforms default to identity.

For example, a board sits on a 6 mm spacer. Its exported underside is at Z = 0. The housing and the populated board must remain at least 0.5 mm apart. Use the actual datums from your design. Omit the translation if the component export is already placed.

```sh
python3 "$PE_PLUGIN/scripts/engineering.py" assembly-fit housing.step populated.step "$PWD/fit-01" \
  --translate-mm 0 0 6 --rotate-deg 0 0 0 --min-mm 0.5
```

Open **fit.step** for the installed pair. Read **fit.json** for the source hashes, pose, nearest points and individual solid pairs. When material intersects, **interference.step** contains just the overlapping regions in their installed positions. The reported volume sums the individual pairs. If the inputs have overlapping members, this can count a region more than once.

An accepted fit exits 0. A measured failure exits 2 and keeps its evidence. A refused or incomplete run exits 1. Treat missing evidence as unknown. Review the nearest pair even when there is no interference. For a local relief, change the authored feature, preserve the mating datums and re-export. Run the same check in a new directory. Inspect the resulting wall, fastener seats, connector access and print orientation.

## Check motion

For a wheel, impeller or dial, supply the moving STEP with the shaft on its local Z axis. Set `--sweep-radius-mm` from the drawing or measured extreme. The checker rejects material outside that radius, encloses the full turn in a solid cylinder spanning the exported Z range, and expands the radius by `--radial-play-mm` and each end by `--axial-play-mm`. It applies the installation pose to that envelope. Compare it against each fixed obstruction. Exclude the intentional shaft interface by supplying the appropriate fixed geometry.

This conservative envelope can fill real openings. It models specified travel only. Measure guard height, deflection, tolerance stack and operating behavior separately. Include the dimensions, axis and uncertainty behind each allowance.

## Keep the requirement in the handoff

Only the general `declared` inspector supports `inspection.fits`. The specialized `whoop-65` inspector rejects a nonempty list. Run `assembly-fit` separately for additional Whoop measurements and keep the report outside the verified handoff.

In a general assembly recipe add the following optional list inside `inspection`. Both file paths are relative to the delivery. Use generated installed component exports or native models shipped under `boards/`. Each entry takes the same settings as the command, with underscores in the field names. Give each check a unique ID.

```json
"fits": [
  {
    "id": "housing-to-populated-board",
    "fixed": "components/housing.step",
    "moving": "boards/control/export/board.step",
    "translate_mm": [0, 0, 6],
    "min_mm": 0.5
  }
]
```

Build, verification and reproduction now remeasure this pair. Any positive intersection fails, including when a zero minimum allows touching. Verify that the board export includes all installed packages, connector bodies and overhangs. Missing geometry cannot collide in this test.
