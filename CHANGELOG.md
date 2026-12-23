# 更新日志 · Changelog

## v1.2.0 — 未发布 / Unreleased

- 从顶栏、文档树、编辑器或资源页发起同一套导出。导出副本支持 Markdown、HTML 和 ZIP，不修改笔记。
- 修复 [#6](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/6)：PicList 在浏览器直接发送图片；S3 的上传地址与读者访问域名分开设置。
- 支持 [#7](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/7)：可勾选 PDF、音视频、压缩包等附件。默认只勾选本地图片，本地 ZIP 与上云 ZIP 分开选择。
- 新增九种 S3 预设和通用入口、分片恢复、结果核对、临时分享和旧资源只读认领。移除记录不删除云端对象。
- **升级需重新绑定凭据。** 保留原插件标识与普通设置，连接检查不再创建或删除测试文件。旧明文由用户另行确认清理。
- Rebuilt export and resource management. Browser PicList uploads no longer require Node.js. Select non-image attachments and set a separate public URL. Rebind credentials after upgrading; connection checks are read-only.

## v1.0.3

- 增加 Markdown 排版与图片上传接口。见 [v1.0.3](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/releases/tag/v1.0.3)。
