# Segment-first AIGC Prompt Builder

面向短视频创作的本地桌面端 AIGC 提示词生成工具。应用可以下载公开视频链接或读取本地视频，将视频切分为 2-5 秒的语义片段，生成 contact sheet，调用阿里云百炼 / DashScope 的 `qwen3-vl-8b-instruct` 做视觉理解，并为每个片段输出适合 Grok 与 Seedance 网页端使用的 prompts。

## 功能特性

- Electron + Next.js 桌面应用。
- 用户选择本地输出目录，任务结果不写入安装目录。
- 使用 Electron `safeStorage` 本地加密保存 DashScope API key。
- 支持本地视频上传和公开视频 URL，MVP 阶段限制视频不超过 30 秒。
- 使用 FFmpeg / FFprobe / yt-dlp 处理媒体下载、探测与校验。
- 使用 Python worker、OpenCV、PySceneDetect 依赖完成帧指标、分段和 contact sheet。
- 每个 segment 输出 start / middle / end 三张代表帧。
- 生成 `contact_sheet.jpg`、`segment_manifest.json`、`frame_metrics.json`、`final_edit_plan.md`。
- 每个 segment 生成 `grok_prompt.md`、`seedance_prompt.md`、`negative_prompt.md`。
- `negative_prompt.md` 会独立保留，同时也会自动附加到 Grok 和 Seedance prompt 文件末尾，方便网页端整段复制。

## 系统架构

```text
Electron 主进程
  -> 启动 Next.js standalone 服务
  -> 暴露安全 IPC：选择目录、打开路径、本地加密保存 API key

Next.js 应用
  -> 提供配置、视频输入、任务进度和结果展示界面
  -> 提供 settings、jobs、assets、目录打开等 API routes

任务管线
  -> 保存上传视频，或通过 yt-dlp 下载公开视频 URL
  -> 使用 ffprobe 获取视频时长与分辨率
  -> 调用 scripts/segment_worker.py 生成帧指标、分段和 contact sheet
  -> 调用 DashScope OpenAI-compatible API，模型为 qwen3-vl-8b-instruct
  -> 生成每段 prompt 和 final edit plan
```

## 输出结构

用户在桌面端选择一个输出根目录。每次任务会生成独立 job 目录：

```text
<outputRoot>/<job_id>/
  input.mp4 或 download.mp4
  temp_frames/
  contact_sheet.jpg
  frame_metrics.json
  segment_manifest.json
  final_edit_plan.md
  job_result.json
  segments/
    seg_001/
      frame_start.jpg
      frame_mid.jpg
      frame_end.jpg
      segment_caption.json
      grok_prompt.md
      seedance_prompt.md
      negative_prompt.md
```

生成的视频、帧图、运行时配置、日志和密钥文件都不会提交到 git。

## 环境依赖

主要面向 Windows 桌面端使用。

必需依赖：

- Node.js 与 npm
- Python 3.10+
- FFmpeg 与 FFprobe
- yt-dlp
- 阿里云百炼 / DashScope API key，并具备 `qwen3-vl-8b-instruct` 模型调用权限

安装 JavaScript 依赖：

```powershell
npm install
```

安装 Python 依赖：

```powershell
python -m pip install -r requirements-python.txt
```

安装或更新媒体工具：

```powershell
winget install --id Gyan.FFmpeg -e --accept-package-agreements --accept-source-agreements
python -m pip install -U yt-dlp
```

也可以运行辅助脚本：

```powershell
.\scripts\setup-vendor.ps1
```

仓库不会提交 `vendor/bin/*.exe`。FFmpeg、FFprobe、yt-dlp 可以来自系统 PATH、环境变量，或你本地自行放入的 `vendor/bin`。

## 开发命令

启动 Next.js 开发服务：

```powershell
npm run dev
```

类型检查：

```powershell
npm run typecheck
```

构建 Next.js：

```powershell
npm run build
```

构建并启动桌面版：

```powershell
npm run desktop:dev
```

## 桌面端使用流程

1. 启动桌面应用。
2. 选择输出根目录。
3. 在界面中保存 DashScope API key。
4. 上传本地视频，或输入公开视频 URL。
5. 点击生成按钮。
6. 等待任务完成。
7. 打开任务目录，将 `grok_prompt.md` 或 `seedance_prompt.md` 复制到对应网页端使用。

API key 说明：

- 桌面端使用 Electron `safeStorage` 将 API key 加密保存在本机用户数据目录。
- API key 不会写入仓库。
- 非 Electron 开发模式可以临时在 shell 或 `.env.local` 中设置 `DASHSCOPE_API_KEY`，但 `.env*` 已被 `.gitignore` 排除。

## Windows 打包

推荐使用快速目录版：

```powershell
npm run dist:win
```

输出位置：

```text
dist/win-unpacked/AIGC Prompt Builder.exe
```

生成 portable 单文件版：

```powershell
npm run dist:win:portable
```

目录版启动通常更快。portable 单文件 exe 更方便分发，但 Windows 安全软件可能会在启动时扫描或解压，导致启动明显变慢。

## API 概览

主任务接口：

```text
POST /api/jobs
```

请求类型为 `multipart/form-data`：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `sourceType` | 是 | `upload` 或 `url` |
| `file` | 上传模式必填 | 本地视频文件 |
| `url` | URL 模式必填 | yt-dlp 支持的公开视频 URL |

其他常用接口：

- `GET /api/settings`
- `POST /api/settings`
- `GET /api/jobs/<jobId>`
- `GET /api/jobs/<jobId>/asset/<path>`
- `POST /api/jobs/<jobId>/open-output`

## 网页端创作建议

当前工具面向 Grok / Seedance 网页端工作流，而不是直接调用它们的 API。

推荐流程：

1. 先打开某个 segment 的目录。
2. 使用 `grok_prompt.md` 生成关键图或参考图。
3. 如果网页端有单独的 negative prompt 输入框，可以把文件末尾的 `Negative Prompt` 段落剪切到该输入框。
4. 使用 Grok 生成的图作为 Seedance 参考图。
5. 将 `seedance_prompt.md` 粘贴到 Seedance，生成对应片段视频。
6. 按 `final_edit_plan.md` 的 segment 顺序进行后期拼接。

## 常见问题

### Python 依赖缺失

如果 worker 报 OpenCV 或 PySceneDetect 导入错误：

```powershell
python -m pip install -r requirements-python.txt
```

### 视频 URL 无法下载

URL 输入依赖 yt-dlp。公开链接可能可用，但登录态、私密、失效或强风控页面不保证能下载。遇到这种情况，建议手动下载视频后使用本地上传。

### 中文或非 ASCII 路径

Python worker 已使用兼容 Unicode 路径的图片读写方式。如果第三方工具仍然在某些路径下失败，建议选择英文输出目录。

### API key 安全

不要把 API key 写进代码、README、issue、日志或截图。桌面端请通过界面保存，开发调试时只在本机 shell 或 `.env.local` 中临时配置。

### portable exe 启动慢

portable 单文件 exe 可能被 Windows 安全策略扫描或临时解压，启动会比目录版慢。日常使用推荐 `dist/win-unpacked/` 目录版。

## 仓库脱敏策略

公开仓库会排除：

- API key、token、cookie 和 `.env*`。
- 运行时 settings、secrets、debug log。
- 生成的 job 输出。
- 下载的视频和抽帧图片。
- Electron 打包产物。
- `vendor/bin` 下的大体积媒体二进制。

`example/` 目录用于后续人工添加脱敏后的示例素材和 prompt，不应放入真实平台链接、私密视频或真实任务输出。
