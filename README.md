# S3 Export & Assets

[简体中文](README_zh_CN.md) · SiYuan 3.2.1 or later · [First export](#export-your-first-article) · [FAQ](#faq)

[![GitHub release](https://img.shields.io/github/v/release/zxbdzh/siyuan-plugin-export-s3-markdown?color=3572A5)](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/releases/latest) [![MITNC-1.0](https://img.shields.io/badge/license-MITNC--1.0-3572A5)](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/blob/main/LICENSE) [![GitHub stars](https://img.shields.io/github/stars/zxbdzh/siyuan-plugin-export-s3-markdown?color=3572A5)](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/stargazers)

Copy Markdown with links to your images and attachments, download HTML or hand over a self-contained ZIP. The plugin changes only the exported copy. Your notes and local files stay intact. Starting SiYuan, pasting or dropping files into the editor never starts an upload.

**Upgrading from 1.0.3 requires binding credentials again.** The plugin ID remains `siyuan-plugin-export-s3-markdown`. Check the SiYuan Bazaar for updates or get `package.zip` from [GitHub Releases](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/releases/latest).

## Export your first article

1. Open the plugin settings. Under **Storage targets**, choose a preset or Generic S3 and enter the endpoint, region, bucket, addressing mode and prefix. Skip configuration for local exports.
2. Enter session credentials, optionally including a temporary token, or supply the name of a SiYuan key store entry. Select **Save settings**. **Check connection** is read-only. It cannot verify upload permission.
3. Choose **Copy Markdown** in the top bar or document tree menu. Check the destination and file list. Only local images are selected by default. Select **Upload** next to the PDF if readers need the manual.
4. Select **Copy** and review the recipient, sizes and paths before confirming. An attachment upload keeps the article on your device. Unselected local links may be inaccessible to readers.
5. Before publishing, check a reader link in a browser signed out of the storage service. For private files, use a temporary link from **Resources and tasks** or deliver a local ZIP.

**For an offline copy**, choose **Export a copy…** → **ZIP · Markdown**. Set each destination to **Local only**, select **Local ZIP** for the required files and leave **Also upload output** off. Keep the folder structure when extracting. Individual uploads, local ZIP contents and cloud ZIP contents have separate controls.

## When uploads work but readers cannot see images

| Setting | Example | Purpose |
| --- | --- | --- |
| Endpoint | `https://store.example.test` | Storage API address. Specify bucket `photos` separately. |
| Cloud prefix | `siyuan-assets` | Start of the object key |
| Public base | `https://cdn.example.test/blog` | Reader URL mapped to that bucket |

The key `siyuan-assets/a.png` gives readers `https://cdn.example.test/blog/siyuan-assets/a.png`. Avoid repeating the bucket or key prefix in the public base. Leave it empty to derive URLs from the endpoint and addressing mode. Marking a target public does not change permissions or check CDN access.

Presets cover AWS S3, Alibaba Cloud OSS, Tencent Cloud COS, Cloudflare R2, MinIO, Qiniu Kodo, Volcengine TOS, Backblaze B2 and Ceph RGW. Generic S3 is also available. Request checks use simulated services. Multipart, sharing, storage classes and encryption depend on your provider, permissions and deployment.

- **Docker and browser clients** connect directly from the browser. Limit CORS to the SiYuan origin. Allow the required signed headers and methods such as `HEAD`, `PUT` and `GET`. Multipart also uses `POST` and abort uses `DELETE`. Expose `ETag` and, for explicit encryption, `x-amz-server-side-encryption`.
- **PicList** accepts local images only. Enter the service base URL. The plugin appends `/upload` and uses the form field `image` by default. Enter the PicList API key if required. In a browser, `127.0.0.1` points to the browser device. Check CORS and whether an HTTPS page can reach the service.

## Scope and formats

- Export a selection or blocks from the editor or block menu. Review multiple documents, descendants or a notebook before exporting ZIP. Batch exports exclude encrypted notebooks and restricted documents. Select and confirm an unlocked encrypted document individually.
- Schemes save the output format, title, numbering, front matter, prefix, suffix, naming and attachment rules. Assign default targets by notebook. Resolve conflicts in the export dialog. Confirm cloud ZIPs separately for each destination.
- External images keep their URLs unless you explicitly import supported public HTTPS images. Regular Markdown, HTML and ZIP output works locally.
- **Native exports** require a complete, unencrypted document, host support and Pandoc. They are saved locally. Desktop Word excludes descendants. Native ZIPs such as EPUB include descendants in SiYuan 3.2.1 and follow SiYuan export settings in 3.9.0. References and embeds may expand. Check contents before sharing.

## bm.md formatting

Choose **bm.md styles** at the top of settings. Compare 16 article themes and 14 code themes offline using thumbnails rendered by bm.md. Adjust line breaks and footnotes under **Text & links**, and Mermaid and infographic styles under **Charts**. Select **Save settings** to keep your changes.

To see the combined result, check the service URL, select **Enable live preview**, then **Expand** to read the full sample. The plugin sends only the built-in sample and formatting options (including custom CSS) to that service. It never reads notes or attachments for previews. If linting is enabled, the same service lints the sample first. Changes refresh the preview automatically. Stopping the preview, closing settings or editing the service URL cancels pending requests.

Previews are cached in memory only. Offline, return to a previously viewed combination to see it if still cached. Otherwise, retry when connected. Check the styles and charts again after pasting into another editor.

**Exporting a note requires separate confirmation.** For a single document, choose **bm.md** under **Output**. Check the recipient and themes before confirming. Only then does the plugin send the note text, links and formatting options. With linting enabled, the plugin sends the text to the same service for correction before submitting the corrected copy for formatting. Nothing is published automatically. Clear the service URL to disable external formatting.

## Upgrade and recovery

- Ordinary settings migrate once. Re-enter credentials and review any addresses that contained authorization parameters. For the SiYuan key store, use a named JSON entry containing `accessKeyId`, `secretAccessKey` and optionally `sessionToken`. If the key store is unavailable, use session credentials and re-enter them after restart.
- **Clear old plaintext credentials** requires separate confirmation and cannot be undone. Copies on other devices or in backups may remain. Keep secrets out of URLs, templates, metadata and screenshots.
- Open **Resources and tasks** to search, copy links, download or claim old objects by prefix. Removing a record syncs with the workspace and leaves completed cloud files intact. Anyone with a temporary link may use it until it expires. Credentials may expire sooner.
- S3 files of 16 MiB or more use multipart uploads. Select the original file and verify the target to resume. If the outcome is unknown, verify first. Verification downloads the object and may incur charges. Abandoning a task only attempts to abort unfinished parts, which may incur storage fees. Check PicList manually after a timeout before resending.

The repository includes migration steps in [docs/upgrade.md](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/blob/main/docs/upgrade.md), a provider comparison in [docs/compatibility.md](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/blob/main/docs/compatibility.md) and repeatable offline checks in [docs/acceptance.md](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/blob/main/docs/acceptance.md). Follow [SECURITY.md](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/blob/main/SECURITY.md) before reporting problems. Use fictional examples and omit tokens, private URLs and note contents.

## FAQ

<details>
<summary>Can I export without a cloud account?</summary>

Yes. Choose **ZIP · Markdown**, keep the required files local and disable output upload. External images may still need a network connection.

</details>

<details>
<summary>The connection check passed. Can I upload now?</summary>

It was a read-only check, not a write test. Try a small disposable image on a target you control. Open the resulting reader link while signed out.

</details>

<details>
<summary>Does removing a record delete the object?</summary>

No. It changes the index, not the uploaded object. If a link or credential leaked, follow the [security guide](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/blob/main/SECURITY.md).

</details>

## Feedback and contributions

[Report a bug](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/new?template=bug.yml) · [Provider compatibility](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/new?template=compatibility.yml) · [Request a feature](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/issues/new?template=feature.yml) · [Contributing](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown/blob/main/CONTRIBUTING.md)

[Repository and guides](https://github.com/zxbdzh/siyuan-plugin-export-s3-markdown) · [Earlier video tutorial in Chinese](https://b23.tv/WTEFxxz) · MITNC-1.0
