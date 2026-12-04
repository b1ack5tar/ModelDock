# ModelDock

ModelDock（模型坞）是一个本地优先的多模型 AI 对话工作台。它在同一界面中统一管理 DeepSeek、OpenAI、Anthropic 以及自定义 OpenAI / Anthropic 兼容协议的模型服务。

## 核心功能

- **多提供商与多模型管理**：内置 DeepSeek、OpenAI、Anthropic 最新推荐模型，支持自定义提供商与协议切换（OpenAI Chat Completions / Anthropic Messages），并支持一键**测试连接并同步线上模型列表**
- **流式生成与思考过程**：支持按会话隔离的并发流式生成、停止生成（同步取消上游请求）、重新生成、编辑历史消息并重发、删除单条消息，以及可折叠的推理**思考过程**展示
- **附件与多模态支持**：支持点击选择、剪贴板粘贴与拖拽上传图片、PDF、文本与代码文件，支持图片大图预览与文件下载
- **Markdown 与双主题代码高亮**：支持 GFM 表格、亮色/暗色自适应语法高亮、代码语言栏与一键复制
- **对话管理与全文检索**：支持标题与消息正文全文检索、重命名、单对话独立系统提示词编辑与本地持久化
- **数据安全与备份恢复**：不包含 API Key 的 JSON 数据备份与恢复，服务端代理内置同源/反代校验、请求体流式限流与 SSRF 防护

对话、设置和 API Key 均按浏览器独立保存在本地 IndexedDB 中，不会自动同步到其他设备。清除浏览器数据可能导致本地数据丢失，建议定期导出备份。

API Key 仅持久化在当前浏览器中，请求模型或同步模型列表时会提交到同源的 `/api/chat` 或 `/api/models` 代理，再由代理转发至目标模型服务。请仅在可信设备和可信部署环境中使用；若部署到公网，应在应用前增加身份认证和访问控制。

## 界面预览

### 主对话工作台（亮色 / 暗色）

支持图片与文件附件、可折叠的推理思考过程、亮色/暗色自适应语法高亮、消息正文全文检索与结构化错误重试：

![ModelDock 主对话界面（亮色模式）](docs/screenshots/chat-light.png)

![ModelDock 暗色模式、全文检索与异常反馈](docs/screenshots/chat-dark.png)

### 单对话系统提示词与偏好配置

支持为单个对话独立编辑系统提示词，并在设置中管理内置与自定义 API 提供商、一键同步线上模型与调整生成参数：

![单对话独立系统提示词](docs/screenshots/system-prompt.png)

![API 提供商与模型管理](docs/screenshots/settings-providers.png)

![通用设置](docs/screenshots/settings-general.png)

## 本地运行

需要 Node.js 20.9 或更高版本。首次运行前安装依赖：

```bash
npm install
```

### 开发环境

启动带热更新的本地开发服务器：

```bash
npm run dev
```

打开 [http://localhost:3000](http://localhost:3000) 使用应用。

### 生产环境

项目已启用 Next.js `output: 'standalone'` 独立输出。先创建生产构建，再启动生产服务器：

```bash
npm run build
npm run start
```

生产服务器默认运行在 [http://localhost:3000](http://localhost:3000)，可通过 `PORT` 和 `HOSTNAME` 环境变量自定义监听端口与地址。

### Docker 部署

项目提供多阶段构建的 [`Dockerfile`](Dockerfile) 与 [`docker-compose.yml`](docker-compose.yml)，基于 Next.js `standalone` 模式打包轻量生产镜像。

使用 Docker Compose 一键构建并启动：

```bash
docker compose up -d --build
```

或直接使用 Docker CLI 构建与运行：

```bash
docker build -t modeldock .
docker run -d --name modeldock -p 3000:3000 --restart unless-stopped modeldock
```

如需在生产容器中访问本机或局域网模型服务，或在反向代理后指定允许的来源，可在 `docker-compose.yml` 或 `docker run -e` 中传入下方环境变量。

### 部署环境变量（可选）

| 环境变量 | 说明 |
| :--- | :--- |
| `ALLOW_PRIVATE_BASE_URLS` | 生产环境默认禁止代理访问内网/回环地址（SSRF 防护）；如需在生产构建中连接本机或局域网模型服务，可设为 `true`（云元数据地址始终禁止） |
| `ALLOWED_ORIGINS` | 反向代理部署时额外允许的同源 Origin 列表（逗号分隔），默认已兼容 `X-Forwarded-Host` / `X-Forwarded-Proto` |

## 提供商配置

启动应用后，在「设置 → API 提供商」中填写对应的 API Key，可直接点击「测试并同步模型」拉取最新可用模型，或使用「恢复预设」更新内置推荐模型，也可添加自定义的 OpenAI / Anthropic 兼容提供商。

每条消息最多添加 4 个附件，单个文件最大 5 MB（文本文件最大 1 MB），单条消息附件总大小最大 8 MB；图片和 PDF 的实际支持情况取决于所选模型。

## 质量检查

提交代码前建议依次运行：

```bash
npm run lint
npm run typecheck
npm run test
npm run build
```
