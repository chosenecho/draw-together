# Changelog

## [0.7.4](https://github.com/ChosenEcho/draw-together/compare/v0.7.3...v0.7.4) - 2027-01-01

- 由模型结合画面和对话理解圈线、标记和手绘素材的用途，取消默认删除标记的处理。
- 保留用户指定的内容，避免误删用途不明的笔画。

## [0.7.3](https://github.com/ChosenEcho/draw-together/compare/v0.7.2...v0.7.3) - 2027-01-01

- 本维护版仅支持 DSH `0.4.0-rc.2`，绘画功能不变。
- 加强工作区路径、保存冲突、撤销重做和切换作品的回归检查，补充属性测试和变异测试。

## [0.7.2](https://github.com/ChosenEcho/draw-together/compare/v0.7.1...v0.7.2) - 2026-12-29

- 新增对 DSH `0.4.0-rc.2` 的支持，继续支持 `0.4.0-rc.1`。

## [0.7.1] - 2026-12-29

### Changed

- 项目许可证更新为 [MITNC-1.1（No Capture）](LICENSE)。
- 补充回归测试，检查切换画作后旧操作不会改动新画作，以及多窗口下的编辑权、撤销与重做记录。绘画功能保持不变。

## [0.7.0] - 2026-12-28

- 画布工具、文本框、画作管理、保存与导出提示均支持八种语言。手动或由 AI 新建画作时，默认名称跟随当前会话的 DSH 语言。
- 切换语言保留已有文件名、画布和编辑中的文字。

## [0.6.0] - 2026-12-27

### Changed

- Requires DSH `0.4.0-rc.1` exactly. DSH 0.3 is no longer supported.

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
[0.7.1]: https://github.com/ChosenEcho/draw-together/compare/v0.7.0...v0.7.1
