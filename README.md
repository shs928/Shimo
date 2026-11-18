# 拾墨 · Shimo

> 拾起墨迹，收集知识碎片。

拾墨（Shimo）——轻量、文件优先的个人知识库。Markdown 文件就是你的知识资产，可在线编辑、支持层级目录、回收站与全文搜索。本地一键启动，后续可部署云端。

## 部署（发行版，无需源码）

面向其他用户的「一键本地部署」发行包，构建与发布由 GitHub Actions 自动完成：

- **Windows 便携版**：下载 `Shimo-<版本>-win64.zip` → 解压 → 双击 `Shimo.exe`，免装任何依赖，包内不含源码。
- **Docker 镜像**：一条 `docker run` 命令，支持 Win/Mac/Linux。

详见 **[docs/部署指南.md](docs/部署指南.md)**（含用户安装步骤、AI 凭据配置、备份迁移、发版流程）。

## 快速开始

要求：Python 3.10+（Windows / macOS / Linux）。

### Windows

双击 `scripts/start.bat`，或命令行运行：

```bat
scripts\start.bat
```

首次运行会自动创建虚拟环境、安装依赖，然后打开 http://127.0.0.1:8848。

### macOS / Linux

```bash
bash scripts/start.sh
```

### 前端构建（仅开发时需要）

发布压缩包已包含 `frontend/dist`，普通用户无需 Node。修改前端后需在 `frontend/` 下执行：

```bash
npm install
npm run build
```

## 使用

1. 首次打开会进入初始化页，设置访问密码。
2. 三栏工作台依次显示目录、笔记列表和文稿。可以浏览最近笔记、按目录查找、全文搜索，在左栏新建、从模板创建或导入。手机按目录、列表、文稿逐层浏览。
3. 编辑器提供阅读、源码和分屏。用工具栏排版或插入内容，在正文右键进行剪切、复制、纯文本粘贴和字数统计。停止输入约 1.2 秒后自动保存，也可用文稿顶部的保存按钮。
4. 保存遇到外部修改时可比较两份版本。未同步的 Markdown 草稿可在当前浏览器恢复。分享菜单可复制需登录同一拾墨实例的链接，或下载 Markdown。
5. 从文稿打开大纲、属性、链接、图谱或版本历史。可在设置里切换三栏笔记本和文件树工作台。
6. 「知识库问答」使用全库检索。进入文稿助手的 Agent 模式后，可以选择仅操作当前笔记。首次使用 AI 需配置 Provider 与相应模型。
7. 删除的文件进入回收站（`.trash/`），可恢复或清空。

## 数据在哪里

```
vault/   你的知识文件（Markdown、附件），拷贝即备份
data/    应用数据（会话、配置），可整体删除不影响 vault 内容
```

## 开发

```bash
# 后端测试
python -m pytest tests/ -q

# 启动后端（开发，已构建前端）
python -m app
```

## 配置

环境变量（可选）：

| 变量 | 说明 |
|---|---|
| `SHIMO_HOST` / `SHIMO_PORT` | 监听地址，默认 `127.0.0.1:8848` |
| `SHIMO_VAULT_PATH` / `SHIMO_DATA_PATH` | Vault / 数据目录路径 |
| `SHIMO_INITIAL_PASSWORD` | 首次初始化密码（云端部署用） |

## 当前进度

### 已实现

- [x] 真实文件树（懒加载、展开/折叠、面包屑、键盘导航、拖拽导入反馈）
- [x] CodeMirror 在线编辑 + Markdown 预览（编辑/阅读/分屏）
- [x] 自动保存、手动保存、保存状态展示
- [x] ETag 乐观锁（多端修改冲突检测）
- [x] 新建 / 移动（预检）/ 删除（回收站）/ 恢复 / 清空
- [x] 单用户密码认证（Argon2id + HttpOnly Cookie + CSRF 防护）
- [x] 路径安全（穿越/绝对路径/符号链接/非法文件名拦截）
- [x] BOM / CRLF 保留的无损写入
- [x] 三栏笔记工作台（目录、笔记列表、文稿），可切换文件树布局并保留浅深主题
- [x] 知识库首页（全库问答、提问灵感、复制回答、引用跳转、继续阅读、新建与模板入口）
- [x] AI 问答（RAG：FTS/向量检索 + SSE 流式 + 来源引用）
- [x] 多 Provider 管理（OpenAI 兼容服务，含环境变量注入）
- [x] 自由对话（持久化会话、自动建会话、标题自动命名）+ 选中文本 AI 操作（右键菜单）
- [x] 语义搜索端点 + 后台增量向量索引（模型变更自动重建）
- [x] AI Agent（function calling：检索/读写笔记/SQL/图片，写操作需确认，fail-closed 权限）
- [x] MCP 外部服务器工具接入（SDK 2.x，streamable_http/sse，allowlist 控制）
- [x] API Key 存系统凭据库（keyring），JSON 永不落盘
- [x] 图片生成 SSRF 防护（非公网 IP/重定向/MIME/Pillow 校验）
- [x] 版本历史（快照/去重/diff/恢复，Agent 更新同链路）
- [x] 文件监听 + SSE 实时事件（外部修改自动刷新/冲突提示）
- [x] 工作区恢复（标签、目录、面板和展开状态，桌面与移动端隔离）及浏览器草稿恢复
- [x] 引用随重命名更新（受影响清单 + 确认 + 回滚）
- [x] ZIP 导入导出（防 Zip Slip、冲突策略、历史快照）
- [x] 备份恢复（知识/完整备份，SHA1 校验，原子替换）
- [x] PDF/Word/TXT/CSV 只读预览
- [x] 索引失败可观测（失败清单 + 重试）
- [x] Provider 协议错误处理（契约校验、结构化错误）
- [x] 发行：Dockerfile / docker-compose / Caddy 示例 / PWA / /health/ready
- [x] 发行：Windows 便携版 exe（PyInstaller onedir + 自动发布 CI：GitHub Release + GHCR 镜像）

### 路线图（后续）

- 移动端完整适配打磨、图谱全屏交互增强
- Playwright E2E 全流程覆盖（配置已就绪）

