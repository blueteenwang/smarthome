# Detailed reference furniture

`reference-sofa.glb` is a generic detailed replacement for the isolated realism prototype. It is **not** reconstructed from any household photo, and does not claim to match the user's furniture. No household information is included.

- Asset: Sheen Wood Leather Sofa, KhronosGroup/glTF-Sample-Assets.
- [Original download](https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/SheenWoodLeatherSofa/glTF-Binary/SheenWoodLeatherSofa.glb)
- [Upstream description and attribution](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/main/Models/SheenWoodLeatherSofa/README.md)
- [Upstream license](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/main/Models/SheenWoodLeatherSofa/LICENSE.md)
- Original asset: Fran Calvente, © 2021 Public domain, [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/legalcode), [Poly Haven sofa_03](https://polyhaven.com/a/sofa_03).
- Improvements: Eric Chadwick, © 2024 Darmstadt Graphics Group GmbH, [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/legalcode) (CC-BY-4.0).
- The model binary is unmodified. Runtime display rotates it 180° about Y (back +Z, front −Z), centers X/Z, places the base at Y=0, and scales it to the requested dimensions. Those display changes are not endorsed by the original authors.
- Downloaded 2026-11-09; 10,107,912 bytes.
- SHA-256: `5349e042ad41e695e89f1110230c4ee0c75b2bc62ef830c7016be6ecf665bfb6`.

The binary contains 6 meshes, 139,476 positions, 6 materials, 15 texture references and 13 embedded WebP images. No animation, skin or external resource URI. Before decoding, the loader caps binary bytes, counts, vertices, embedded image dimensions and total decoded pixels. It loads only this fixed same-origin URL, on demand, with one memoized template; it does no import-time I/O. WebP support is required.

Each returned model owns cloned geometry, materials and texture objects. Their immutable decoded image data is shared with the template to avoid repeated decoding; disposing a clone must only dispose GPU resources, never close shared ImageBitmaps. `disposeReferenceModel` handles all texture slots. The template remains cached for the page lifetime. The prototype must remain opt-in; normal household views retain their existing lightweight furniture.
