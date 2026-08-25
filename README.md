# Base64 Image Localizer（Base64 图片本地化）

一个 Obsidian 插件，用于把笔记里大量内嵌的 **Base64 图片** 批量或单文件导出为本地附件文件，
并（默认）替换笔记中的 Base64 引用。解决“Base64 文本塞满笔记、搜索时误命中导致查询变慢”的痛点。

> 仅识别标准 `data:image/...;base64,...` 形式的图片，包括：
> - Markdown 图片：`![alt](data:image/png;base64,iVBOR...)`
> - HTML 图片：`<img src="data:image/png;base64,iVBOR...">`

---

## 功能

### 功能 1：文件夹级 —— 所有 base64 图片保存本地
- **入口**：在文件管理器中 **右键点击文件夹** → 选择「将所有 base64 图片保存本地」。
- **行为**：递归扫描该文件夹（含子文件夹）下的全部 `.md` 文件，把其中所有 Base64 图片导出为文件。
  **重要**：每张图片会保存到 **它所归属的那个 `.md` 文件所在文件夹下的 `attachments` 子文件夹**，
  而不是统一堆到最外层文件夹。例如 `A/B/Note.md` 中的图片会存到 `A/B/attachments/`，
  `A/B/Deep/Note2.md` 中的图片会存到 `A/B/Deep/attachments/`，彼此互不影响。
- 笔记中的 Base64 会按设置替换为指向本地附件的相对链接（默认开启）。

### 功能 2：文件级 —— 将 base64 图片保存本地
- **入口（二选一）**：
  1. 在文件管理器中 **右键点击某个 `.md` 文件** → 选择「将 base64 图片保存本地」；
  2. 在 **已打开的笔记编辑窗口中右键** → 选择「将 base64 图片保存本地」。
- **行为**：把当前文件里的所有 Base64 图片导出到 **该文件所在文件夹下的 `attachments` 子文件夹**，
  并按设置替换引用。

### 提示与反馈
- 无论成功或失败，都会通过 Obsidian 右下角的 **Notice 通知** 给出明确提示：
  - 未找到 Base64 图片；
  - 成功数量 / 失败数量；
  - 保存到的目标目录；
  - 处理过程中的异常错误（同时打印到开发者控制台）。

---

## 安装

### 方式 A：直接复制构建产物（推荐，无需 Node 环境）
把你本地仓库里 `obsidian-base64-localizer/` 目录（或单独取出以下文件）复制到你的笔记库：

```
<你的笔记库>/.obsidian/plugins/base64-image-localizer/
├── main.js
├── manifest.json
└── (可选) README.md
```

然后：
1. 打开 Obsidian → 设置 → 第三方插件；
2. 确保「安全模式」已关闭；
3. 在已安装插件列表中找到 **Base64 Image Localizer** 并启用。

> 仓库中的 `main.ts`、`package.json`、`tsconfig.json`、`esbuild.config.mjs`、`versions.json` 属于源代码与构建配置，
> **无需** 放进 `.obsidian/plugins/` 目录；如果你不打算二次开发，可以不复制它们。

### 方式 B：自行从源码构建
需要本机有 Node.js（≥ 16）：

```bash
cd obsidian-base64-localizer
npm install
npm run build        # 等价于 node esbuild.config.mjs production，生成 main.js
# 开发时可运行 npm run dev 进入监听模式（自动重建）
```

构建完成后，把生成的 `main.js` 与上述方式 A 的文件一起放入插件目录即可。

---

## 设置项

在 Obsidian 设置 → 第三方插件 → Base64 Image Localizer → 选项 中可配置：

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| 处理后替换笔记中的 base64 引用 | 开启 | 开启：保存图片的同时把笔记里的 Base64 替换为本地附件链接（**推荐**，可直接消除导致搜索变慢的 Base64 文本）。关闭：仅导出图片，**保留** 原 Base64 文本。 |
| 附件子文件夹名称 | `attachments` | 导出图片存放的文件夹名，位于所处理文件/文件夹目录下。可改为任意名称。 |

---

## 使用建议与注意事项

1. **首次使用前建议备份笔记库**（或开启 Obsidian 的文件恢复 / 版本历史）。
   插件默认会修改笔记内容（把 Base64 替换为附件链接），虽然逻辑已做容错，但谨慎起见先备份。
2. **文件名规则**：单文件处理时图片命名为 `<笔记名>-image-1.png` 等；
   文件夹处理时同样以各自来源笔记名为前缀，避免不同文件间的重名冲突；若附件目录已存在同名文件会自动追加 `-1`、`-2` 等后缀。
3. **相对链接**：替换后的引用使用相对路径（如 `attachments/xxx.png` 或 `../attachments/xxx.png`），
   即使之后移动笔记文件，只要保持附件与笔记的相对位置，链接依然有效。
4. **支持格式**：png / jpg(jpeg) / gif / webp / bmp / svg / ico / avif / tiff / apng，
   其它 `image/*` 类型会按 MIME 子类型推断扩展名。
5. **只处理 Base64**：非 Base64 的普通图片链接（本地路径、`http(s)://` 外链）不受影响。
6. 若某张图片 Base64 损坏导致解码失败，插件会跳过该图并在通知中计入“失败数量”，不会中断整体处理。

---

## 目录结构（源码）

```
obsidian-base64-localizer/
├── main.ts              # 插件核心逻辑（TypeScript 源码）
├── manifest.json        # 插件描述
├── versions.json        # 版本与最低 app 版本映射
├── package.json
├── tsconfig.json
├── esbuild.config.mjs   # 构建配置
├── main.js              # 构建产物（运行时实际加载的文件）
└── README.md
```

---

## License
MIT
