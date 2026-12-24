# 1.2.0 候选版验收

**A1–A9 的离线场景通过，A10 的本地打包检查通过。** 尚未创建正式标签或发布。验证基于 [1.2.0 验收条件](1.2.0.md)、[v1.0.3](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/tree/v1.0.3) 的配置字段和虚构数据。离线自检不依赖用户工作空间，未使用真实笔记、厂商账号、外部排版服务或图床。

本轮使用 Node.js 24.22.1、pnpm 12.18.0 和 Chromium。导出与管理 27 项通过；存储 12 项沿用前次结果，本轮排版改动未重跑，`svelte-check` 为 0 错误、0 警告。浏览器自检直接加载生产构建的入口和样式，思源、网络和剪贴板由本地页面模拟。

## 逐项结果

| 编号 | 本地验证通过的行为与证据 | 尚需真实环境或发布后核对 |
| --- | --- | --- |
| A1 · [#6](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/6) | 无 `Buffer` 的浏览器把 `封面.png` 作为 `image/png` 发到模拟 PicList。失败时不复制缺图稿，成功时只替换图片链接。两次表单都逐字节匹配，PDF 不可选 | Docker 网页端与实际 PicList 的地址、跨域及认证 |
| A2 · [#6](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/6) 与 [#1](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/1) | 存储用例对照路径式、虚拟主机式、网关路径和独立访问域名，覆盖中文、空格、括号和百分号。导出用例区分私有、未确认和声明公开。浏览器核对上传端点和复制出的 CDN 地址 | 域名实际绑定、CDN 回源、未登录读者访问 |
| A3 · [#7](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/7) 与 [#2](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/2) | 启动和粘贴无传输。默认只选本地图片，另选 PDF 后二者各写一次，逐字节匹配。第二次复制复用链接。PDF 保留 `#page=2`，未选的音视频、压缩包、外链、代码及原文保持不变 | 真实读者应用能否打开云端文件并跳页 |
| A4 · 导出范围 | 导出用例覆盖无图、选区、文头与前后缀、整本、重名、包内互链及多目标。排除加密批量和受限文档，不读取被跳过的正文和附件。上云 ZIP 不继承本地包勾选。手工解压定位到 PNG 与双页 PDF。原生包缺所选格式时拒绝交付 | 宿主权限、实际转换质量、不同版本的子文档设置 |
| A5 · 存储兼容 | 九种预设和通用 S3 各自验证地址、只读检查、上传、存在性、下载、列前缀和临时链接。检查或列桶被拒仍可单独上传。分片与恢复按共用实现模拟，详见[兼容表](compatibility.md) | 每家服务的实际授权、签名、分片、加密、费用及跨域 |
| A6 · 资源管理 | 内容相同且原对象标识仍匹配时复用，内容改变另存。认领只登记，不能作复用依据。移除记录只写本地移除标记。模拟两台设备各自新增后交换记录，两端都保留。索引断言检查样例凭据和正文 | 工作空间真实同步、同时编辑同一条记录的冲突 |
| A7 · 恢复与放弃 | 部分失败不交付，重试跳过成功项。源变化、分片缺失、授权过期时停止。清单失效后保存已收到的回执，不发下一片或合并。合并中重启、修改缓存、重打包和 PicList 超时均有防重传用例。放弃仅中止指定分片会话 | 真实网络中断、对象可见性延迟、残留分片与费用。PicList 需手动核对 |
| A8 · 升级与外发 | 旧配置只迁移一次，重绑会话凭据，损坏响应不回显原文。修改上传地址解除旧授权。取消外部排版不发送正文、不改剪贴板，切回本地 HTML 仍保留图片、PDF 页码和文尾。目标变化使清单失效 | 实际密钥库权限、第三方排版响应和离线宿主能力 |
| A9 · 界面与启停 | 旧版入口、英文深色、移动端自检均为 `PASS`。顶栏与文档树输出相同。重启后仍为 6 个事件、4 条命令。另核对窄屏、键盘确认、切换文档、失败重试和管理页核对后的提示清理 | 真机触控、系统剪贴板、实际主题、下载权限与多窗口 |
| A10 · [#4](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/4) | `package.json`、`plugin.json` 均为 `1.2.0`，更新日志首项为已发布的 `v1.2.0`。正式标签为 `v1.2.0`。本地 `package.zip` 通过清单、文件内容、图片尺寸及 CRC 检查 | 已核对正式 Release、附件下载和集市更新 |

## 如何复验

按[贡献指南](../CONTRIBUTING.md)准备依赖，在仓库根目录按顺序执行。按需只运行受影响的测试文件。

```sh
node --test --test-concurrency=1 tests/export.test.ts
node --test --test-concurrency=1 tests/storage.test.ts
pnpm check
pnpm build
```

### 浏览器自检

用 Chromium 打开本地 [tests/browser.html](../tests/browser.html)。保留 `tests/` 与 `dist/` 的相对位置。在地址栏为文件路径分别加上下表的查询参数，每次重新载入。无需启动思源或服务器。顶部由 `Ready` 变为 `PASS` 表示整条流程通过，`FAIL` 后显示首个未满足的条件。

| 地址后缀 | 场景 |
| --- | --- |
| `?old&smoke` | 中文浅色，模拟没有活动编辑器接口的旧版宿主 |
| `?en&dark&smoke` | 英文深色，模拟桌面网页端 |
| `?mobile&smoke` | 模拟移动网页端。检查窄屏时另将浏览器视口调到约 390 像素宽 |

[自检脚本](../tests/browser.html)会迁移虚构配置并重绑，先后从顶栏和文档树复制，停用再启用，模拟 PicList 一次失败和一次成功，最后取消外部排版并复制本地 HTML。通过后可在该页开发者工具检查 `window.s3qa.puts` 的两次写入、`window.s3qa.pic` 的两份表单文件和 `window.s3qa.copies` 的四次复制。前两份 Markdown 应逐字相同。页面刷新后模拟记录会重置。

在任一后缀后追加 `&bm`（如 `?mobile&smoke&bm`），可继续检查 bm.md。上述三组及默认桌面 `?smoke&bm` 均通过，全部使用模拟服务：

- **导出**：选择 Blueprint 和 `catppuccin-mocha`，修改换行、Mermaid 和信息图。保存后跳转，标题不被遮挡。模拟重启后，确认前无新增外发，确认后只发送一次排版请求。第五份复制内容保留静态 SVG、代码中的 `<tag>` 和外链的新窗口设置。
- **预览**：重新打开设置不会自动联网。开启后检查内置样文、图表标签、本地插图与放大内容。模拟断网时，未缓存的组合提示失败，切回原设置可查看缓存。改 CSS 后重新排版。切换主题、停止预览或修改地址都应中止旧请求，迟到的响应不得覆盖新样文。预览不增加笔记和附件读取次数，也不改剪贴板。`window.s3qa.render` 此时记录的是最后一次模拟样文请求，不是之前的导出正文。

### 单独实测：bm.md 官方接口

这一步不属于离线自检。仅用内置样文和测试参数请求 [bm.md 官方接口](https://bm.md/api/openapi.json)，没有读取或发送真实笔记。中文 Blueprint 样文先校正再排版，自定义标题颜色、脚注和引用标题均生效。英文 Kami 搭配深色 Mermaid、手绘信息图和 Spectral 时，曾收到 HTTP 200 但整篇没有主题样式。让内置手绘图的文字继承字体后，复测确认正文、标题和代码都有内联样式，放大后图形与标签可见。此处理不改写用户笔记中的图表。未验证其他编辑器粘贴后的效果。

### 另行操作的浏览器检查

- **本地附件包** 在自检通过的页面从顶栏选「导出副本…」，输出选「ZIP · Markdown」，附件去向选「不上传」。保留两项「本地包」，关闭「另外上传成品」。导出前后比较 `window.s3qa.outbound.length`，本轮均为 6。解压后按 Markdown 里的相对链接定位附件。PNG 可解码，PDF 共两页，第二页显示 `Manual 2`。
- **选区与切换** 在模拟页控制台分别调用 `window.s3qa.selection()`、`window.s3qa.selection('part')`、`window.s3qa.selection('unsupported')`，从生成的菜单选「复制 Markdown」。前两次将附件去向设为「不上传」，点击复制并确认保留本地链接。在 `window.s3qa.copies.at(-1)` 核对粗体和链接，第二次只保留链接中的一个字及原目标。第三次应提示转换失败，不复制整篇。另在顶栏清单打开后更换 `window.s3qa.protyle.block.rootID`，旧清单不得发送。重新加载页面恢复样例。
- **原生包** 先勾选「另外上传成品」，再把输出切为 EPUB。确认框应说明子文档范围。取消后 `window.s3qa.reads` 不增加 EPUB 转换记录，确认后只下载含 `sample.epub` 的模拟 ZIP，`window.s3qa.outbound` 不增加。模拟文件只验证交付路径。实际转换依赖思源和 Pandoc。
- **任务核对** 重新打开不带 `smoke` 的页面，在设置里输入虚构的会话凭据并保存。设置 `window.s3qa.loseReply = true`，在「资源与任务」上传一份虚构文件。出现「结果未知」后设回 `false`，选「核对云端文件」并确认。`window.s3qa.puts.length` 应仍为 1，任务进入资源列表，旧提示消失。另用 `window.s3qa.fail = true` 模拟拒绝，设回 `false` 后重选同一文件并用键盘确认重试。

### 发布包

[打包脚本](../scripts/package.mjs)只写入 9 个文件。包根为 `plugin.json`、`index.js`、`index.css`、`icon.png`、`preview.png`、`README.md`、`README_zh_CN.md`，语言文件为 `i18n/en_US.json` 与 `i18n/zh_CN.json`。图标为 160 × 160，预览为 1024 × 768。发布包不包含工作空间配置或测试夹具。

[发布工作流](../.github/workflows/release.yml)会检查正式标签与版本是否一致。本地向打包脚本传入 `GITHUB_REF_TYPE=tag`、`GITHUB_REF_NAME=v1.2.0` 后通过正式包保护检查。发布工作流会在推送标签后再次执行类型检查、离线测试和打包，并把 `package.zip` 附到 Release。开放问题 [#6](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/6) 和 [#7](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/7) 已在本版修复并关闭。
