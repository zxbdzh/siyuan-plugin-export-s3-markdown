# 贡献指南

请用虚构笔记、测试附件和本地模拟服务复现问题。无需真实账号。发现凭据、隐私或越权问题时，先看[安全指南](SECURITY.md)。

## 报告问题

在仓库的 Issues 页面按问题选择[缺陷报告](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/new?template=bug.yml)、[功能建议](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/new?template=feature.yml)或[厂商兼容](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/new?template=compatibility.yml)。请注明插件版本、思源版本、客户端、触发入口和预期结果。兼容性按单个操作记录，区分协议说明、模拟结果和真实环境观察。

## 在本地验证

使用 Node.js 24 和 `package.json` 指定的 pnpm 版本。在仓库根目录运行 `pnpm install --frozen-lockfile`。安装依赖后，以下各项均可在离线环境运行。

| 改动 | 检查方法 |
| --- | --- |
| 配置迁移、导出、资源管理 | `node --test --test-concurrency=1 tests/export.test.ts` |
| S3 寻址、权限、分片 | `node --test --test-concurrency=1 tests/storage.test.ts` |
| 类型与 Svelte 组件 | `pnpm check` |
| 入口、界面、翻译或安装包 | `pnpm build` 生成 `dist/` 和 `package.zip`，再按[离线验收](docs/acceptance.md)运行浏览器自检 |

调试时可在测试文件名之前加 `--test-name-pattern="关键词"`。自检加载最近一次构建的文件，改动源码后请重新构建。无需把开发目录链接到日常使用的思源工作空间。

## 提交改动

- 保持一个改动只解决一个问题。修复缺陷时补上能复现原问题的用例。涉及外发的改动需要覆盖取消、部分失败和重试，核对实际发送的内容与次数。
- 保留插件标识和思源 3.2.1 的基础入口。按[设计与验收](docs/1.2.0.md)核对原文、凭据和资源归属。改预设时同步[兼容表](docs/compatibility.md)，改界面文案时同步中英文。
- 提交前运行 `git diff --check`，检查暂存内容并填写 [PR 模板](.github/pull_request_template.md)。说明已执行的验证、未验证的环境和回退影响。不要提交 `dist/`、`package.zip`、私有配置或真实截图数据。

[自动检查](.github/workflows/release.yml)在分支与 PR 上检查差异、类型、离线用例和打包结果。正式标签另有发布流程。候选包保留更新日志的「未发布」标记，不创建正式标签。
