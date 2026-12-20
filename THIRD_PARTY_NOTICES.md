# Third-party notices

The imported [Waveshare CodexMeter source and simulator](https://github.com/waveshareteam/codex-meter/tree/7c6db73b923ce842ca4746ca735220ed9794d5e7) retain the upstream [`LICENSE`](LICENSE), MIT, Copyright (c) 2026 CodexMeter contributors, and all original source notices.

| Component | Source of versions and notices |
| --- | --- |
| GitHub Octicons | [Primer Octicons](https://github.com/primer/octicons) `mark-github`, `git-pull-request`, `code-review`, `issue-opened` (24px SVG and derived display masks), [MIT](LICENSE-Octicons), Copyright (c) 2026 GitHub Inc. |
| ESP-IDF, Waveshare BSP, and other firmware components | [Firmware lockfile](firmware/dependencies.lock) and each resolved component's license and notices |
| Simulator LVGL and cJSON | [Simulator dependency pins](ui-simulator/CMakeLists.txt), [LVGL license](https://github.com/lvgl/lvgl/blob/85aa60d18b3d5e5588d7b247abf90198f07c8a63/LICENCE.txt), and [cJSON license](https://github.com/DaveGamble/cJSON/blob/c859b25da02955fef659d658b8f324b5cde87be3/LICENSE) |
| Optional legacy Windows BLE helper dependencies | [Windows requirements](ble/requirements-windows.txt) and each installed package's license; fetched separately, not bundled as Python wheels |

## Source logos

The provider marks identify integrations only. Trademarks belong to the respective owners and do not imply endorsement.

- AI Agents uses the [Hermes desktop icon](https://github.com/NousResearch/hermes-agent/blob/364f6582025d4c9c85690e1030924699f175b02d/apps/desktop/assets/icon.png) ([MIT](LICENSE-Hermes)).
- Grafana, Trello and Microsoft Azure use the original-color SVGs from [Devicon](https://github.com/devicons/devicon/tree/32fe1d3b3f36ad11f90ab94f7db59738139c2bf6/icons) ([MIT](LICENSE-Devicon)).
- The [Amazon Web Services wordmark](https://commons.wikimedia.org/wiki/File:Amazon_Web_Services_Logo.svg) is shown on white for contrast.

The shared raster sources are in `ui-simulator/marks`. Run `python3 ui-simulator/source-icons.py`, rebuild the simulator, then run `python3 ui-simulator/source-previews.py PATH_TO_SIMULATOR` to update the embedded previews and web marks. No browser or device downloads icons from third parties.

The root MIT license does not relicense these dependencies. For each binary release, inspect the exact dependency and link outputs; retain the copyright and license texts required by the components actually distributed, including transitive components. This table is a starting point, not a complete binary bill of materials.

`hudsonbrendon/ai-usage-monitor` (MIT, Copyright (c) 2026 Hudson Brendon) and `openai/codex` (Apache-2.0) were inspected separately; neither repository was vendored or used as source code for this baseline.
