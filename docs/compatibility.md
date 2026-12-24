# 1.2.0 兼容表

## S3 存储目标

每行代表一套**可编辑的配置起点**。默认区域或示例地址只适用于对应区域。上传地址填服务端点，桶名单独填。路径式把桶放在路径里，虚拟主机式把桶放在域名前。按实际部署选择，HTTPS 下含点的桶名、IP 地址不能使用本插件的虚拟主机式配置。

| 入口与资料 | 默认寻址 | 区域、地址和限制 | 可显式选存储类型 | 可显式选服务端加密 |
| --- | --- | --- | --- | --- |
| [AWS S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/VirtualHosting.html) | 虚拟主机 | 按桶所在区域改端点，KMS 需额外授权 | 有 | AES256、aws:kms |
| [阿里云 OSS](https://help.aliyun.com/zh/oss/developer-reference/compatibility-with-amazon-s3) | 虚拟主机 | 核对地域和 S3 兼容端点，示例区域 `oss-cn-hangzhou` | — | — |
| [腾讯云 COS](https://cloud.tencent.com/document/product/436/41284) | 虚拟主机 | 桶名含 APPID，示例区域 `ap-guangzhou` | — | — |
| [Cloudflare R2](https://developers.cloudflare.com/r2/api/s3/api/) | 路径式 | 填账户端点，区域 `auto`。长期公开访问使用[绑定域名](https://developers.cloudflare.com/r2/buckets/public-buckets/) | STANDARD、STANDARD_IA | — |
| [MinIO](https://docs.min.io/aistor/developers/s3-api-compatibility/) | 路径式 | 填对象服务地址和端口。核对部署版本与密钥服务 | STANDARD、REDUCED_REDUNDANCY | AES256、aws:kms |
| [七牛 Kodo](https://developer.qiniu.com/kodo/4096/s3-compatible-sdk) | 虚拟主机 | 按空间地域选 S3 端点，公开访问填空间域名 | — | — |
| [火山引擎 TOS](https://docs.volcengine.com/docs/torch-object-storage/compatibility-with-the-amazon-s-3-protocol?lang=zh) | 虚拟主机 | 用带 `tos-s3-` 的对应地域兼容端点 | — | — |
| [Backblaze B2](https://www.backblaze.com/docs/cloud-storage-call-the-s3-compatible-api) | 虚拟主机 | 选桶所在区域，使用有桶权限的应用密钥 | — | AES256 |
| [Ceph RGW](https://docs.ceph.com/en/latest/radosgw/s3/) | 路径式 | 核对网关、端口、区域和部署版本 | — | — |
| 通用 S3 | 路径式 | 按部署填写完整端点，初始区域 `us-east-1` | — | — |

“—”表示插件未对该预设开放相应选项，保留存储端默认值。所有 S3 入口可设文件类型、缓存、内联或下载方式及自定义元数据。请先核对服务是否接受对应请求头。要求加密却无法确认响应时会停止，需用户核实。详见 [PutObject 参数](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html)。

### 各操作的证据

| 操作 | 本地已核对 | 真实环境需要另外确认 |
| --- | --- | --- |
| 连接 | 10 个入口各发一次模拟 `HeadBucket`。不创建、删除测试文件。检查被拒后仍可独立上传 | 桶权限、网络、跨域、证书 |
| 上传、存在性、下载、列前缀 | 每个入口断言 `PutObject`、`HeadObject`、`GetObject`、`ListObjectsV2` 的命令和参数。共用逻辑另测分页和失败 | 实际端点、签名和每个操作的授权。认领需要指定非空前缀 |
| 长期地址 | 每个入口检查两类地址的生成规则，通用样例覆盖中文、空格、括号、百分号和网关前缀 | 域名是否已绑定桶、读者权限和 CDN 回源。插件不修改 ACL |
| [临时分享](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html) | 每个入口生成临时 GET 地址，检查使用上传端点。界面可选 1 小时、1 天或 7 天 | 服务是否接受预签名请求、凭据剩余有效期。不要改签名后的域名 |
| [分片与中止](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html) | 共用实现模拟创建、传片、分页核对、恢复、合并和中止。检查过期、暂停和丢失回执 | 各服务的分片权限、限制、计费和清理策略。未逐家进行分片实测 |
| 文件属性 | 核对预设开关、请求参数和拒绝不支持的组合 | 桶策略、加密响应头、实际写入属性与存储费用 |

验证层次详见[离线验收记录](acceptance.md)。没有使用真实桶或任何厂商账号。浏览器直传要按实际思源来源配置[跨域规则](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/cors.html)。允许所需的签名和内容请求头，并向客户端暴露 `ETag` 和所需的加密响应头。连接用 HEAD，上传用 PUT，读取和列举用 GET，分片另用 POST，中止未合并会话用 DELETE。权限只授予实际需要的操作和路径。

## 思源与其他服务

| 功能 | 范围与限制 |
| --- | --- |
| Markdown、HTML、ZIP | 通过块、文档树和笔记本接口读取，副本改链。旧版缺活动编辑器接口且有多个可见编辑器时，从文档树明确选择。嵌入查询不在插件中执行。ZIP 用 Markdown 组织文档、包内互链和本地附件 |
| Word | 桌面端当前完整非加密文档，指定思源所在电脑上的绝对目录。请求不合并子文档，依赖宿主转换能力与目录权限 |
| EPUB、RTF、ODT、MediaWiki、OrgMode、OPML、Textile、AsciiDoc、ReStructuredText | 当前完整非加密文档，调用原生转换并检查 ZIP 目录内有所选后缀。3.2.1 会带子文档，3.9.0 按思源设置决定。原生格式均只交付到本地，不改内部链接。未验证 Pandoc 实际排版 |
| 其他导出 | 工作空间备份、数据快照、属性视图 CSV 等不属于本文档副本流程。PDF 可作为附件上传，插件不提供打印成 PDF 的入口 |
| 授权与同步 | 3.2.1 可用会话凭据。密钥库需要宿主提供接口及相应权限。索引通过工作空间按记录保存，不同步会话凭据。加密笔记本不参与批量导出 |
| [PicList](https://www.piclist.cn/api) | 浏览器发送本地图片表单，验证文件名、类型和内容。没有 S3 队列、分片或对象核对功能。结果未知时需人工查看图床 |
| [bm.md](https://bm.md/api/openapi.json) | 官方渲染缩略图随包提供。在线预览默认关闭，开启后只发送内置样文和排版参数。已用样文实测官方校正与排版接口。发送笔记正文需另行确认；未验证自建服务或粘贴到公众号后的效果 |
| 外部图片 | 转存仅支持可跨域读取、无授权参数且无需跳转的公开 HTTPS 图片，读取和上传分别确认。未实测外部图床 |
| Docker、移动端 | 用浏览器模拟思源、无 Buffer 的执行环境和窄屏。实际跨域、移动系统剪贴板和下载权限由宿主决定。ZIP、附件读取及核对会占用内存 |

核对源码用的版本为思源 [3.2.1 块读取](https://github.com/siyuan-note/siyuan/blob/v3.2.1/kernel/api/block.go)、[3.9.0 块读取](https://github.com/siyuan-note/siyuan/blob/v3.9.0/kernel/api/block.go)、[3.2.1 导出](https://github.com/siyuan-note/siyuan/blob/v3.2.1/kernel/model/export.go)、[3.9.0 导出](https://github.com/siyuan-note/siyuan/blob/v3.9.0/kernel/model/export.go)和 [3.9.0 插件接口](https://github.com/siyuan-note/siyuan/blob/v3.9.0/app/src/plugin/index.ts)。其他版本以宿主实际返回和权限为准。
