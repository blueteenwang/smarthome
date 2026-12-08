# Owlnest reference furniture

These are **generic editable reference furniture models**, not recovered household furniture. No private photographs or household data are included.

- Creator: Kenney (www.kenney.nl), Furniture Kit 2.0, CC0 1.0 Universal.
- Original pack: https://kenney.nl/assets/furniture-kit
- Included license: `LICENSE-Kenney.txt`.
- Source repository: https://github.com/MestrieEsteban/ha-owlnest
- Pinned upstream commit: `c2985bd5995c9ca8bfedc35a6c0e820d96cad0f4`.
- Source directory: `custom_components/owlnest/frontend/furniture/`.
- The GLB bytes are unmodified. The runtime changes unlit materials to standard lit materials, rotates the source front +Z to product front −Z, centers the footprint, sets its base to Y=0, and scales the requested metre bounds. These display changes do not imply endorsement.
- Only these eight same-origin, self-contained, texture-free models may be loaded. Arbitrary URLs and external model resources are rejected.
- Source hashes and sizes are also recorded in `model-hashes.json`.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `loungeDesignSofa.glb` | 9128 | `b4f4e6850118e409da301df678228c703b6ac02e94fbb9dbde61543af817fa53` |
| `loungeDesignChair.glb` | 9136 | `f0766a7d5698974b711adac18a2108f0e74e3a036fa4e4e0ccf91195b0ee5abf` |
| `tableCoffee.glb` | 8256 | `e38bea760fbd514efbb75528d09b4752c91af44677bbb97e6d4386c263525179` |
| `table.glb` | 8196 | `ff1a94498d023957f4bc3ff6f55a7a82977d336dbf01a573b3364f03afe5ff61` |
| `bedDouble.glb` | 23368 | `c49b33e7d797d2ba1111895587dba7ff63b17a712eb9b4ceeb40a598f73e476c` |
| `televisionModern.glb` | 6368 | `d89519ad0a5f28b5b0dccb0d83209dccf610cda959578238dd21bbf9e219cfc6` |
| `kitchenFridge.glb` | 20116 | `8af4f4bbb1b5525ad8226e97926a5af60fa8fb20a3cb74dbda5328a9d320dbab` |
| `cabinetTelevision.glb` | 10524 | `811719593d676ff76f7b5904d52c845ce0396af2bc9a6a2636c4818ead320b99` |

Total binary bytes: 95,092.

Reproduce: retrieve each matching filename from the pinned upstream directory above, keep the license, and verify every SHA-256 against this manifest before including it. Do not copy the upstream demo or user models.
