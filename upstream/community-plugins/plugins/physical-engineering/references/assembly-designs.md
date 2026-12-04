# Build and rehearse a multi-part assembly

Use this workflow for an enclosure, fixture, or other assembly with multiple fitted parts and a bill of materials. Start with the user's brief and a directory in their workspace. The builder runs the CAD source you write, checks its exports against your declared limits and packages the result.

## Prepare the runtime once

Use the installed plugin root containing `scripts/engineering.py` as `PE_PLUGIN`. From the workspace, substitute the actual absolute installation path below. The supported host is macOS arm64 with Python 3.14 and uv. Setup downloads the pinned packages. Skip the setup command when that runtime is already prepared.

```sh
export PE_PLUGIN="/absolute/path/to/physical-engineering"
export PE_RUNTIME="${PE_RUNTIME:-$HOME/.cache/physical-engineering/runtime}"
python3 "$PE_PLUGIN/scripts/engineering.py" setup --runtime "$PE_RUNTIME"
```

## Start a new design

Record the mating features, coordinate system and measurable limits from the brief. Create an empty recipe directory and write the files in the table below. The [two-jaw gauge walkthrough](new-assembly.md) includes the complete contents of a small design you can build in an empty workspace.

```sh
mkdir -p "$PWD/my-design/geometry" "$PWD/my-design/catalog"
```

Once you have authored the files, build and inspect a first delivery, then repeat from just that delivery.

```sh
python3 "$PE_PLUGIN/scripts/engineering.py" assembly-build "$PWD/my-design" "$PWD/first-take"
python3 "$PE_PLUGIN/scripts/engineering.py" assembly-verify "$PWD/first-take"
sh "$PWD/first-take/rebuild.sh" "$PWD/rehearsal"
```

Use a new or empty output directory for each build. Open **viewer.html** for the assembly, exploded view, isolated component and underside. Open **bom.xlsx** for the formatted parts and support sheets. The generated files work locally after setup.

If the user wants to adapt an existing example, pick one of these commands instead of creating the empty directory. `assembly-init` copies the entire recipe. Omitting `--from` selects the sensor enclosure.

```sh
python3 "$PE_PLUGIN/scripts/engineering.py" assembly-init "$PWD/my-design" --from sensor-enclosure
# Or, for a revision of the reference aircraft
python3 "$PE_PLUGIN/scripts/engineering.py" assembly-init "$PWD/my-design" --from whoop-65
```

## Author a design

| Input | What the designer supplies |
| --- | --- |
| assembly.json | Design ID, display title, component to isolate, exploded-view offsets, BOM worksheet names and inspection requirements |
| geometry/build.py | Editable CAD generator. Its single argument is the output directory. Export a named assembly.step and matching assembly.glb, installed-coordinate component STEP files under components/, and bed-oriented STL files under print/. Use unique node names among siblings. The viewer reads named groups directly below the single GLB root. |
| catalog/parts.csv | Stable ID, scope, group, part, fitted quantity and unit, purchasing or make instructions, specification and source. Use the first configured scope for fitted items. Include hardware, connectors, wiring and applied materials. Classify supporting supplies in the other scope. A local source link names a file shipped in the handoff. |
| boards.md and optional boards/ | Record the board revision, mounting datums, connectors and service space. Document which details come from a manufacturer, a measurement or an assumption. Place supplied native ECAD sources in boards/ to carry them into the delivery. Electrical fabrication readiness requires its own design checks. |
| handoff.md | Assembly notes, open physical tests, and instructions specific to this design. This becomes the delivered README. |

The recipe's geometry script is executable Python. Review externally supplied scripts before use. All of a design's geometry modules and source assets belong in its geometry directory. Have the script write the geometry exports only. The builder owns the board attachments, BOM, viewer, preview, measurement report, README, rebuild script and manifest.

For a custom board, follow the [product workflow](product-workflow.md) to author the schematic and layout, check them in KiCad and export fabrication files. Carry the revision, native sources, local libraries and reports in `boards/`. Add [procurement data](procurement.md) in `catalog/procurement.json` to trace each installed reference to a purchase line and a local quote request. Omit that file to keep the original two-sheet workbook. Review actual supplier terms separately.

## Describe what to measure

For the general inspector, declare the actual STEP occurrence paths for each installed BOM ID under `inspection.parts`. Declare the world-coordinate bounding-box center in millimeters, the associated component STEP or print path where applicable, and measured gaps between named parts. A component pair can have the correct size while being in the wrong location. Define placement datums and limits from the brief before checking the exports. Use `inspection.unmodeled` to give reasons for installed items represented only in the BOM. The sensor enclosure recipe gives a complete example.

For separate STEP models, add [fit checks](fit.md) under `inspection.fits`. These can test a populated board against a housing, apply an installation transform or measure clearance around a full turn. Keep the original limit when you revise a failed interface.

The Whoop 65 recipe selects an aircraft-specific inspector for rotor sweep, motor mounts, controller mounting, latch engagement and battery support. A design with different geometry can use the general inspector and declare its own parts and limits. Additional required properties beyond those checks should remain explicitly unresolved until a suitable measurement exists.

For each printed occurrence, the default print pose preserves the installed orientation, centers its bounds in X and Y and places the bottom at Z = 0. If a different face should sit on the bed, declare `"print_rotation_deg": [90, 0, 0]` (or the required angles) alongside its `print` path and export the STL in that pose. The inspector applies right-handed rotations about fixed world X, then Y, then Z before centering and lowering the part onto the bed.

## Reproduce the result

The build snapshots the design and tools into **source/**, checks the actual exports, reopens the workbook, and inventories the delivered files by SHA-256. A failed step leaves the last completed delivery intact. To remeasure an archived delivery using its own checker, run `python3 source/scripts/engineering.py assembly-verify .` from the delivery directory.

Use **rebuild.sh** to generate a separate output from the delivered source. It remeasures the original delivery, checks the file inventory, and compares the placed solids in the original and rebuilt assembly and component STEP files. For each named leaf, it checks the solid count, bounding box and volume of material that differs in either direction. The new manifest records the baseline manifest hash, tolerances and worst differences per STEP file under `reproduction.step_comparison`.

You can export intermediate design stages under `features/*.step`. Reproduction compares those solids too. STEP headers can contain different export timestamps. In `reviews/*.json`, a field ending in `sha256` may track a changed digest only when it matches the corresponding compared export. All other review values must agree.

The print meshes, colored assembly, viewer, still image, board guide, BOM and source must match byte for byte. A physical prototype, electrical test or flight is additional evidence.

## Account for cut stock and other measured quantities

By default each modeled occurrence contributes one unit to its BOM line. One bracket with `Qty` set to `1.0` counts the same as `1`. For a line bought by length, mass or another measured unit, give every occurrence on that line an `amount` in the BOM's `Unit`. For example, these two rail pieces use `0.3` m of stock in total.

```json
"RAIL": [
  {"node": "short_rail", "center_mm": [50, 0, 5], "amount": "0.1"},
  {"node": "long_rail", "center_mm": [100, 20, 5], "amount": "0.2"}
]
```

Put that entry inside `inspection.parts` and set the RAIL catalog row to `Qty=0.3`, `Unit=m`. Use positive decimal strings or positive integers for amounts. The verifier sums them exactly and compares the total to the catalog quantity. It checks your accounting against the named STEP occurrences. The amounts are design inputs. Measure actual stock use separately, including any cutting loss. Items with no modeled occurrence still need an explanation in `inspection.unmodeled`.
