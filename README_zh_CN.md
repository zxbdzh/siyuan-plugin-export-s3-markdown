# S3 导出与资源管理

[English](README.md) · 思源 3.2.1 及以上 · [第一次导出](#第一次导出) · [常见问题](#常见问题)

[![GitHub release](https://img.shields.io/github/v/release/zxbdzh/siyuan-plugin-export-s3-markdown?color=3572A5)](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/releases/latest) [![MITNC-1.0](https://img.shields.io/badge/license-MITNC--1.0-3572A5)](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/blob/main/LICENSE) [![GitHub stars](https://img.shields.io/github/stars/zxbdzh/siyuan-plugin-export-s3-markdown?color=3572A5)](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/stargazers)

把思源笔记复制为带图片和附件链接的 Markdown，或下载 HTML 和离线 ZIP。插件只改导出的副本，原文和本地附件保持不变。启动、粘贴和拖入编辑器都不会触发上传。

**从 1.0.3 升级后，请先重新绑定凭据。** 插件标识仍为 `siyuan-plugin-export-s3-markdown`。可在思源集市检查更新，或从 [GitHub 发行页](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/releases/latest) 获取 `package.zip`。

## 第一次导出

1. 打开插件设置，在「存储目标」选服务商或通用 S3，填写上传地址、区域、桶名、寻址方式和前缀。只想离线使用时可以跳过设置。
2. 在「会话内凭据」填访问密钥和可选的临时令牌，或填思源密钥库条目名。点击「保存设置」。**检查连接**只读，不会向桶里写入、删除测试文件，也无法证明有上传权限。
3. 打开文章，从顶栏或文档树右键选择「复制 Markdown」。核对附件去向和文件清单。默认只勾选本地图片，想让读者打开手册时，另勾选 PDF 的「上传」。
4. 点「复制」，核对接收方、文件大小和路径后再确认。只上传附件时，正文留在本地。未选附件仍指向原路径，其他设备可能打不开。
5. 发布前在未登录存储服务的浏览器中检查读者链接。私有内容可改用「资源与任务」里的临时分享，或直接交付本地 ZIP。

**离线交付**可选「导出副本…」→「ZIP · Markdown」，把每组「附件去向」设为「不上传」，勾选「本地包」，保持「另外上传成品」关闭。解压后保留目录结构。单独上传文件、随本地 ZIP 打包、随上云 ZIP 打包各自独立。

## 上传成功后看不到图

| 设置 | 填写示例 | 用途 |
| --- | --- | --- |
| 上传地址 | `https://store.example.test` | 请求存储服务，另填桶名 `photos` |
| 云端前缀 | `siyuan-assets` | 对象路径的开头 |
| 访问域名 | `https://cdn.example.test/blog` | 读者访问入口，示例中已绑定该桶 |

对于对象 `siyuan-assets/a.png`，读者链接是 `https://cdn.example.test/blog/siyuan-assets/a.png`。访问域名不要重复添加桶名或对象前缀。留空时按上传地址和寻址方式生成链接。「公开」是你的标记，插件不会修改桶权限或验证 CDN 回源。

预设覆盖 AWS S3、阿里云 OSS、腾讯云 COS、Cloudflare R2、MinIO、七牛 Kodo、火山引擎 TOS、Backblaze B2 和 Ceph RGW，另有通用 S3。各入口已用模拟请求检查。实际权限、分片、临时分享、存储类型和加密取决于服务及部署。

- **Docker 或浏览器**从当前浏览器直连存储。跨域规则只允许实际思源来源，按需开放 `HEAD`、`PUT`、`GET` 和签名请求头。分片还要 `POST`，中止分片需要 `DELETE`。向浏览器公开 `ETag`，指定加密时还需公开 `x-amz-server-side-encryption`。
- **PicList** 只传本地图片。填服务根地址，插件追加 `/upload`。默认表单字段为 `image`，需要密钥时填写 PicList 的 API key。浏览器中的 `127.0.0.1` 指浏览器所在设备。请检查跨域规则和 HTTPS 页面能否访问目标。

## 选择范围和输出

- **选区或块**从编辑器右键或块菜单导出。多篇、子文档和整本笔记本先核对范围，再导出 ZIP。批量排除加密笔记本和受限文档。已解锁的加密文档须单独选取并确认。
- **导出方案**保存格式、标题、编号、文头、前后缀、命名和附件规则。可给笔记本指定默认目标，方案和笔记本设置冲突时需在清单中选择。多目标的上云包逐组确认。
- **外部图片**保留原链接，可手动转存符合要求的公开 HTTPS 图片。普通 Markdown、HTML 和 ZIP 可在本地生成。
- **思源原生格式**仅处理单篇完整的非加密文档，依赖宿主和 Pandoc，只保存到本地。桌面 Word 不合并子文档。EPUB 等原生 ZIP 在思源 3.2.1 会带子文档，3.9.0 取决于思源导出设置。引用和嵌入可能展开，分享前请检查包内内容。

## bm.md 排版

在插件设置顶部点 **bm.md 排版**。16 款排版主题和 14 款代码主题的缩略图取自 bm.md 官方渲染结果，离线也能比较。在「正文与链接」调整换行和脚注，在「图表」选择 Mermaid 和信息图样式。修改后点「保存设置」。

要看这些选项组合后的效果，核对服务地址，点 **开启在线预览**，再点 **放大** 查看完整样文。预览只向该地址发送内置样文和排版参数（含自定义 CSS），不读取笔记或附件。开启校正时，样文会先发往同一服务校正。切换设置会自动更新，关闭预览、关闭设置或修改服务地址即停止请求。

预览结果只缓存在内存中。断网时，相同设置可直接显示已缓存的样文；没有缓存时，按提示在恢复连接后重试。粘贴到公众号等编辑器后，请再检查样式和图表。

**导出笔记需单独确认。** 单篇导出时，将「输出」改为 **bm.md**，核对接收地址和主题。确认后才发送正文、链接和排版参数；开启校正时，先向同一服务提交正文校正，再发送校正稿排版。不会自动投稿。留空服务地址可停用外部排版。

## 升级与恢复

- 普通设置首次迁移一次。未迁移的旧明文、含授权参数的地址须另行处理。思源密钥库可用时，填写条目名，条目内容为含 `accessKeyId`、`secretAccessKey` 和可选 `sessionToken` 的 JSON 对象。没有该接口或权限时用会话凭据，重启后重填。
- 核对设置后可单独确认「清理旧明文凭据」。此操作不可撤销，其他设备和备份中的旧副本仍可能存在。不要把密钥放入地址、前后缀、元数据或反馈截图。
- 在「资源与任务」查找记录、复制链接、下载或按指定前缀认领旧资源。移除记录会随工作空间同步，已完成的云端对象保留。临时链接在有效期内可被持有者使用，凭据失效可能使链接提前失效。
- S3 单文件满 16 MiB 使用分片。恢复时重选原文件并核对目标。结果未知时先核对云端文件，核对会下载该对象，可能产生流量费。放弃任务只尝试中止尚未合并的分片，残留分片可能计费。PicList 超时后请先查图床再决定是否重传。

仓库中的 [docs/upgrade.md](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/blob/main/docs/upgrade.md) 说明旧字段如何迁移，[docs/compatibility.md](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/blob/main/docs/compatibility.md) 列出各服务的支持范围，[docs/acceptance.md](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/blob/main/docs/acceptance.md) 提供离线复验步骤。反馈前请按 [SECURITY.md](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/blob/main/SECURITY.md) 脱敏，用虚构样例替换真实地址和笔记内容。

## 常见问题

<details>
<summary>没有云存储账号，能用吗？</summary>

可以。选「ZIP · Markdown」，将所需文件放进本地包，关闭成品上传。外链图片仍可能需要联网。

</details>

<details>
<summary>检查连接通过，为什么还不能上传？</summary>

检查只读，不代表有写入权限。可在自己的测试目标用小图验证，再用未登录的浏览器检查读者链接。

</details>

<details>
<summary>移除记录会删除云端文件吗？</summary>

不会。移除记录只改索引，不会撤回对象。若分享链接或凭据泄露，请先看[安全指南](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/blob/main/SECURITY.md)。

</details>

## 反馈与贡献

[反馈问题](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/new?template=bug.yml) · [厂商兼容](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/new?template=compatibility.yml) · [提出建议](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/new?template=feature.yml) · [贡献指南](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/blob/main/CONTRIBUTING.md)

[项目仓库与操作指南](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown) · [旧版视频教程](https://b23.tv/WTEFxxz) · MITNC-1.0
