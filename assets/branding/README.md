# Little crow app icon

Original vector artwork for Oncall ADE: one blue-black crow with natural folded wings,
a long gently curved slate beak, pale-blue rim light and a pale-blue rounded tile.
No stock assets, external fonts or image-generation service are required.

The editable source is `scripts/generate-icons.swift`; `little-crow.svg` is the
portable vector output. From the repository root on macOS:

```sh
swift scripts/generate-icons.swift
```

This uses Apple's CoreGraphics/ImageIO and `iconutil` to produce deterministic
16–1024px PNGs, a multi-resolution macOS ICNS and Windows ICO in
`apps/desktop/src-tauri/icons`. Other platforms build from these checked-in assets;
Swift is not a runtime or application-build dependency.

- Tauri's `bundle.icon` selects the same PNG, ICNS and ICO assets.
- `scripts/package-demo.sh` copies ICNS into the actual App bundle and sets
  `CFBundleIconFile` **before** signing; `package-macos.sh` reuses that entry point.
- `scripts/package-ubuntu.sh` stages the 256px PNG in hicolor and uses `Icon=oncall-ade`.
- The frontend build copies the matching 32px PNG as its favicon.

The preview is `apps/desktop/src-tauri/icons/512x512.png`.
