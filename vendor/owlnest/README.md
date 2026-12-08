# Owlnest structure core

This directory vendors a small, pinned subset of [Owlnest](https://github.com/MestrieEsteban/ha-owlnest), under its original [MIT license](LICENSE). Copyright (c) 2024–2026 Esteban Mestrie. This integration is independently maintained and is not endorsed by the upstream authors.

Pinned upstream revision: `c2985bd5995c9ca8bfedc35a6c0e820d96cad0f4`.

## Included and excluded

`index.mjs` exports the original `buildPlan`, planar face/point helpers, `emptyPlan` and `buildProcedural`. Eight runtime modules total about 76 KB before compression. They share the application's existing Three.js module at `/vendor/three/three.module.min.js`; they do not bundle a second Three.js copy.

The complete Home Assistant card, authentication and scene storage, import/upload services, rules engine, editor UI, example homes, screenshots, third-party furniture models, HDR environments and network resource loaders are **not** included. No upstream example contains the user's layout or device information because no example data is copied. The core performs no import-time I/O and does not invoke a model service or perform device actions. Floor/facade textures are drawn locally on demand and cached by the upstream texture module.

This is a structure-rendering integration, not a claim of automatic room recognition or photographic reconstruction. Owlnest's large furniture catalogue is not part of this subset. The included procedural objects are limited to `p_aquarium`, `p_frame`, `p_mirror`, `p_rug` and `p_radiator`; callers must allowlist these IDs. Other furniture continues through the application's current model presentation until separately integrated and licensed assets are reviewed.

## Data and rendering contract

- Input is upstream `PlanDoc` version 2, in metres. A plan node's `(x,y)` becomes scene `(x,z)`; `buildPlan` does not automatically recenter or rescale the geometry. The floor surface is at `y=0`, with a slab to `y=-0.02`.
- Plan data remains owned by the application. The caller projects its existing canonical layout; the core does not save or migrate it and does not change Home Assistant entity ownership.
- `buildPlan` returns a new `THREE.Group`. Floor names are `room_<PlanRoom.id>`, wall names begin `wall_<wallIndex>_`, and opening groups are `plan_opening_<openingId>`. Wall and opening geometry also carry the original `owlnestWall` attribute used to identify their source wall. Derived wall/plinth meshes additionally carry explicit source wall/side metadata so callers do not need to infer the side from paint colour.
- The core assumes a valid wall graph. Disconnected or overlapping contours, incorrect seeds, missing wall references and inconsistent openings must be validated by the caller. A closed face requires its boundary edges to be connected; the renderer cannot infer missing rooms.
- The caller owns render lifecycle and resource disposal. Upstream floor/facade textures may be shared across builds; disposing a scene must not close their canvas/image source. Rendering budgets, shadows and device controls remain application responsibilities.

## Reproducing the generated files

`upstream/plan/*.ts` are unmodified copies of the pinned upstream files. Their exact SHA-256 values are recorded in `UPSTREAM.json`. `GENERATED.json` records the resulting runtime module digests.

Using Node.js 24.18.0, without installing any package:

```sh
node vendor/owlnest/rebuild.mjs --check
node vendor/owlnest/rebuild.mjs
```

The script first verifies every upstream source digest, strips TypeScript types with Node's built-in `stripTypeScriptTypes`, rewrites local module extensions, and routes the bare Three.js import to the application's existing vendored copy. Output is readable, unminified ESM; source maps are not embedded.

One explicit extraction reduces `low-walls.ts` to its unchanged `WALL_ATTR` constant and `tagWall` function. `buildPlan` only needs these geometry annotations. This prevents pulling the upstream wall-view controller's furniture, GLTF-loading and catalogue dependencies into the structure core. The complete original `low-walls.ts` is retained for audit. Two additional compatibility changes are applied only to the generated `build.mjs`: wall sides remain separate even when their paint colours match, so the application can light each room independently; wall and plinth meshes carry `userData.owlnestWall` (source wall index) and `userData.owlnestSide` (0: cap/edge, 1: left, 2: right). Door and window geometry and all input coordinates remain unchanged. These exact-match transformations fail closed when the pinned upstream structure changes. No other rendering or geometry logic is changed.

`--check` performs no writes and fails when a source digest, generated module or generated manifest differs. A changed Node type-stripper version may produce different output; review and regenerate intentionally rather than changing digests to silence a mismatch. Upstream upgrades require a new pinned revision, source review, compatibility tests and renewed privacy checks.

## Bundled reference furniture

The separate `models/` directory contains eight reviewed Kenney CC0 references; see `models/README.md`, `models/model-hashes.json` and `models/LICENSE-Kenney.txt`. These are not part of the architectural-core extraction above and do not reproduce household furniture. Only fixed local assets are loaded by the application adapter.
