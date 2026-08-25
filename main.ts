import {
  Plugin,
  TFile,
  TFolder,
  TAbstractFile,
  Notice,
  Menu,
  Editor,
  MarkdownView,
  Setting,
  PluginSettingTab,
  App,
} from "obsidian";

interface Base64LocalizerSettings {
  /** 处理后是否在笔记中把 base64 替换为本地附件链接 */
  replaceInNote: boolean;
  /** 附件子文件夹名称（位于所处理文件/文件夹目录下） */
  attachmentsFolder: string;
}

const DEFAULT_SETTINGS: Base64LocalizerSettings = {
  replaceInNote: true,
  attachmentsFolder: "attachments",
};

interface ProcessResult {
  saved: number;
  errors: number;
}

export default class Base64ImageLocalizer extends Plugin {
  declare settings: Base64LocalizerSettings;

  async onload() {
    await this.loadSettings();
    this.addSettingTab(new Base64LocalizerSettingTab(this.app, this));

    // 文件管理器右键菜单：同时处理「文件夹（功能1）」与「md 文件（功能2）」
    this.registerEvent(
      this.app.workspace.on(
        "file-menu",
        (menu: Menu, file: TAbstractFile) => {
          if (file instanceof TFolder) {
            menu.addItem((item) =>
              item
                .setTitle("将所有 base64 图片保存本地")
                .setIcon("image")
                .onClick(async () => {
                  await this.processFolder(file);
                })
            );
          } else if (file instanceof TFile && file.extension === "md") {
            menu.addItem((item) =>
              item
                .setTitle("将 base64 图片保存本地")
                .setIcon("image")
                .onClick(async () => {
                  await this.processFileEntry(file);
                })
            );
          }
        }
      )
    );

    // 编辑器内右键菜单（功能2）
    this.registerEvent(
      this.app.workspace.on(
        "editor-menu",
        (menu: Menu, _editor: Editor, view: MarkdownView) => {
          if (view && view.file instanceof TFile) {
            menu.addItem((item) =>
              item
                .setTitle("将 base64 图片保存本地")
                .setIcon("image")
                .onClick(async () => {
                  await this.processFileEntry(view.file as TFile);
                })
            );
          }
        }
      )
    );
  }

  async onunload() {}

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  // ---------------- 工具方法 ----------------

  private extFromMime(mime: string): string {
    const map: Record<string, string> = {
      "image/png": "png",
      "image/jpeg": "jpg",
      "image/jpg": "jpg",
      "image/gif": "gif",
      "image/webp": "webp",
      "image/bmp": "bmp",
      "image/svg+xml": "svg",
      "image/x-icon": "ico",
      "image/avif": "avif",
      "image/tiff": "tiff",
      "image/apng": "png",
    };
    if (map[mime]) return map[mime];
    const sub = mime.split("/")[1] || "img";
    return sub.replace(/[^a-zA-Z0-9]/g, "");
  }

  private base64ToArrayBuffer(b64: string): ArrayBuffer {
    const clean = b64.replace(/\s/g, "");
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
  }

  private joinVault(...parts: string[]): string {
    return parts
      .filter((p) => p !== "" && p != null)
      .join("/")
      .replace(/\/+/g, "/");
  }

  /** 计算从笔记文件到附件文件夹的相对链接 */
  private relativeLink(
    fromFilePath: string,
    attachmentsDir: string,
    fileName: string
  ): string {
    const fromParts = fromFilePath.split("/");
    fromParts.pop(); // 去掉文件名
    const toParts = attachmentsDir.split("/").filter((p) => p !== "");
    let i = 0;
    while (
      i < fromParts.length &&
      i < toParts.length &&
      fromParts[i] === toParts[i]
    ) {
      i++;
    }
    const up = fromParts.length - i;
    const down = toParts.slice(i);
    return [...Array(up).fill(".."), ...down, fileName]
      .filter((p) => p !== "")
      .join("/");
  }

  private async ensureDir(path: string): Promise<void> {
    const adapter = this.app.vault.adapter;
    if (!(await adapter.exists(path))) {
      await adapter.mkdir(path);
    }
  }

  /** 在附件目录内生成一个不重名的文件名 */
  private async uniqueName(dir: string, desired: string): Promise<string> {
    const adapter = this.app.vault.adapter;
    if (!(await adapter.exists(this.joinVault(dir, desired)))) return desired;
    const dot = desired.lastIndexOf(".");
    const base = dot >= 0 ? desired.slice(0, dot) : desired;
    const ext = dot >= 0 ? desired.slice(dot) : "";
    let n = 1;
    while (await adapter.exists(this.joinVault(dir, `${base}-${n}${ext}`))) n++;
    return `${base}-${n}${ext}`;
  }

  /**
   * 匹配 markdown 与 html 形式的 base64 data URI 图片。
   * 注意：捕获组只排除终止符（`)`, `>` 以及 HTML 的引号），允许 base64 内部
   * 出现空格/换行；同时兼容 `<data:...>` 这种被尖括号包裹的写法。
   * 真正的 base64 校验在后续 mimeMatch + atob 中完成。
   */
  private static readonly BASE64_RE =
    /!\[(?<alt>[^\]]*)\]\(<?\s*(?<mdata>data:image\/[^)>]+)\s*>?\s*\)|<img\b[^>]*?src=["'](?<idata>data:image\/[^"'>]+)["'][^>]*>/gi;

  /** 每次处理时克隆一份正则，避免共享 lastIndex 造成的串扰 */
  private getBase64Regex(): RegExp {
    return new RegExp(
      Base64ImageLocalizer.BASE64_RE.source,
      Base64ImageLocalizer.BASE64_RE.flags
    );
  }

  // ---------------- 核心：处理单个文件 ----------------

  private async processFile(
    file: TFile,
    attachmentsDir: string,
    prefix: string
  ): Promise<ProcessResult> {
    const result: ProcessResult = { saved: 0, errors: 0 };
    const content = await this.app.vault.read(file);

    const RE = this.getBase64Regex();

    let counter = 1;
    let out = "";
    let lastIndex = 0;
    let m: RegExpExecArray | null;
    let matchedAny = false;

    while ((m = RE.exec(content)) !== null) {
      matchedAny = true;
      out += content.slice(lastIndex, m.index);

      const isMarkdown = !!(m.groups && m.groups.mdata);
      const dataUri =
        (m.groups && (m.groups.mdata || m.groups.idata)) || "";
      const mimeMatch = dataUri.match(
        /^data:(image\/[a-zA-Z0-9.+-]+);base64,/i
      );
      if (!mimeMatch) {
        out += m[0];
        lastIndex = m.index + m[0].length;
        continue;
      }

      const mime = mimeMatch[1].toLowerCase();
      const ext = this.extFromMime(mime);
      const b64 = dataUri.slice(dataUri.indexOf(",") + 1);

      let buffer: ArrayBuffer;
      try {
        buffer = this.base64ToArrayBuffer(b64);
      } catch (e) {
        result.errors++;
        out += m[0];
        lastIndex = m.index + m[0].length;
        continue;
      }

      const desired = `${prefix}-image-${counter}.${ext}`;
      counter++;
      const name = await this.uniqueName(attachmentsDir, desired);

      // 只有当确定要写出图片时才创建 attachments 目录（无图文件不创建空文件夹）
      try {
        await this.ensureDir(attachmentsDir);
        await this.app.vault.adapter.writeBinary(
          this.joinVault(attachmentsDir, name),
          buffer
        );
      } catch (e) {
        result.errors++;
        out += m[0];
        lastIndex = m.index + m[0].length;
        continue;
      }

      result.saved++;
      if (this.settings.replaceInNote) {
        const rel = this.relativeLink(file.path, attachmentsDir, name);
        if (isMarkdown) {
          const alt = (m.groups && m.groups.alt) || "";
          out += `![${alt}](${rel})`;
        } else {
          out += m[0].replace(dataUri, rel);
        }
      } else {
        out += m[0];
      }
      lastIndex = m.index + m[0].length;
    }

    out += content.slice(lastIndex);

    // 没有任何匹配时直接返回（matchedAny=false 时 out 等于原文）
    if (matchedAny && result.saved > 0 && this.settings.replaceInNote) {
      await this.app.vault.modify(file, out);
    }

    return result;
  }

  /**
   * 处理单个文件：图片保存到「该文件自身所在文件夹」下的 attachments 子目录。
   * 文件级（功能2）与文件夹级（功能1）复用此处，保证无论层级多深，
   * 图片都落到各自文件所属的 attachments 中（而非最外层）。
   */
  private async processFileToOwnDir(file: TFile): Promise<{
    result: ProcessResult;
    attachmentsDir: string;
  }> {
    const parent = file.parent ? file.parent.path : "";
    const attachmentsDir = this.joinVault(
      parent,
      this.settings.attachmentsFolder
    );

    const result = await this.processFile(
      file,
      attachmentsDir,
      file.basename
    );
    return { result, attachmentsDir };
  }

  // ---------------- 功能2：处理单个文件（入口） ----------------

  private async processFileEntry(file: TFile) {
    try {
      const { result: res, attachmentsDir } = await this.processFileToOwnDir(
        file
      );

      if (res.saved === 0 && res.errors === 0) {
        new Notice(`「${file.name}」未找到 base64 图片`);
      } else if (res.errors > 0) {
        new Notice(
          `「${file.name}」处理完成：成功 ${res.saved} 张，失败 ${res.errors} 张` +
            (this.settings.replaceInNote ? "，已更新引用" : "（未修改笔记）"),
          8000
        );
      } else {
        new Notice(
          `「${file.name}」成功保存 ${res.saved} 张图片到 ${attachmentsDir}` +
            (this.settings.replaceInNote
              ? "，已替换笔记中的 base64"
              : "（未修改笔记）")
        );
      }
    } catch (e) {
      console.error(e);
      new Notice(
        `处理「${file.name}」时出错：${e && (e as Error).message ? (e as Error).message : e}`,
        8000
      );
    }
  }

  // ---------------- 功能1：处理整个文件夹（入口） ----------------

  private async processFolder(folder: TFolder) {
    try {
      const files = this.app.vault.getFiles().filter((f) => {
        if (!(f instanceof TFile) || f.extension !== "md") return false;
        if (folder.path === "") return true;
        return f.path === folder.path || f.path.startsWith(folder.path + "/");
      });

      if (files.length === 0) {
        new Notice(`文件夹「${folder.name || "根目录"}」下没有 Markdown 文件`);
        return;
      }

      let totalSaved = 0;
      let totalErrors = 0;
      let filesWithImages = 0;
      // 记录各个文件实际写入的 attachments 目录（去重），用于汇总提示
      const dirSet = new Set<string>();

      for (const f of files) {
        // 关键：每个文件保存到「它自己所在文件夹」的 attachments，而非顶层
        const { result: res, attachmentsDir } = await this.processFileToOwnDir(
          f
        );
        totalSaved += res.saved;
        totalErrors += res.errors;
        if (res.saved > 0 || res.errors > 0) {
          filesWithImages++;
          dirSet.add(attachmentsDir);
        }
      }

      if (totalSaved === 0 && totalErrors === 0) {
        new Notice(`文件夹「${folder.name || "根目录"}」内未找到 base64 图片`);
      } else {
        const dirHint =
          dirSet.size === 1
            ? `到 ${[...dirSet][0]}`
            : `分别到各子文件夹下的 ${this.settings.attachmentsFolder}（共 ${dirSet.size} 个目录）`;
        new Notice(
          `文件夹处理完成：扫描 ${files.length} 个文件，其中 ${filesWithImages} 个含 base64；共保存 ${totalSaved} 张图片${dirHint}，失败 ${totalErrors} 张`,
          totalErrors > 0 ? 10000 : 6000
        );
      }
    } catch (e) {
      console.error(e);
      new Notice(
        `处理文件夹时出错：${e && (e as Error).message ? (e as Error).message : e}`,
        8000
      );
    }
  }
}

// ---------------- 设置面板 ----------------

class Base64LocalizerSettingTab extends PluginSettingTab {
  plugin: Base64ImageLocalizer;

  constructor(app: App, plugin: Base64ImageLocalizer) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Base64 图片本地化设置" });

    new Setting(containerEl)
      .setName("处理后替换笔记中的 base64 引用")
      .setDesc(
        "开启后，保存图片的同时会把笔记里的 base64 替换为本地附件链接（推荐，可直接消除导致搜索变慢的 base64 文本）；关闭则只导出图片、保留原 base64。"
      )
      .addToggle((t) =>
        t
          .setValue(this.plugin.settings.replaceInNote)
          .onChange(async (v) => {
            this.plugin.settings.replaceInNote = v;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("附件子文件夹名称")
      .setDesc("导出图片存放的文件夹名，位于所处理文件/文件夹目录下。")
      .addText((t) =>
        t
          .setValue(this.plugin.settings.attachmentsFolder)
          .onChange(async (v) => {
            const name = v.trim() || "attachments";
            this.plugin.settings.attachmentsFolder = name;
            await this.plugin.saveSettings();
          })
      );
  }
}
