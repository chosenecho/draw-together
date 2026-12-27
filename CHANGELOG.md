# Changelog

## [Unreleased]

### Fixed

- The gallery can preview and open an existing SVG in a subfolder named after another workspace root. Autosave and recovery keep the selected file binding.
- Removed folders can no longer be mistaken for new subfolders during the same canvas session. Nested resources retain their own access checks, and users can recover unsaved strokes by explicitly saving a copy in an available folder.

## [0.5.1] - 2026-12-27

### Changed

- The new icon pairs an angled brush with a coral stroke to distinguish Draw Together from the upright pen nib of Write Together.
- Updated the visual guidelines and the installation links in the README.

## [0.5.0] - 2026-12-26

### Changed

- The package is now `dsh-drawing-together`. Save your work and back up your Harness configuration. Disable and remove `dsh-drawing` before installing the new package in the same profile. Restart Harness and reopen the workspace. Do not enable both packages together.
- The drawing panel now uses a compact toolbar and localized controls. Existing workspaces, the drawing storage domain and local draft keys are retained.

### Added

- Place, move and resize editable text boxes. Undo edits and reopen saved SVG drawings.
- Regression checks for package identity, installation contents and recovery of drawings saved by 0.4.4.

## [0.4.4] - 2026-12-26

### Changed

- Supports DeepSeek Harness `0.3.0-rc.1` through `0.3.0-rc.5`, inclusive.

## [0.4.3] - 2026-12-25

### Changed

- The installed plugin list now shows 一起画画 or Draw Together and a short description in your language.
- The README walks you through sketching a path, adding a fence and editing a single tree.

## [0.4.2] - 2026-12-25

### Changed

- The toolbar now shows 撤销 (Undo) and 重做 (Redo) with their keyboard shortcuts. On Windows, use Ctrl+Z to undo and Ctrl+Shift+Z or Ctrl+Y to redo.

### Fixed

- Quickly alternating Undo and Redo now restores the original drawing in order. Edits that leave the drawing unchanged preserve the redo history.
- When you mark where to draw with a line, circle or arrow, the AI now treats the mark as a guide to replace with the finished drawing. You can explicitly ask to keep a mark. Undo restores the original guide and Redo restores the finished drawing.
- Fixed false autosave conflicts on Windows when only file metadata changed. The plugin still checks the file identity and contents before saving.

[0.4.2]: https://github.com/ChosenEcho/draw-together/compare/v0.4.1...v0.4.2
[0.4.3]: https://github.com/ChosenEcho/draw-together/compare/v0.4.2...v0.4.3
