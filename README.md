# 我爱上课 · 校园生活助手

**在一个地方看课表、记作业、写手账和查资料。**

我爱上课是一个面向校园日常的 Web 开发课程项目。它用淡蓝色界面整合六个页面，支持手机浏览，并配有能眨眼、跟随鼠标视线的 AI 小助手。

![我爱上课首页使用的校园图书馆插画](public/images/campus.png)

## 六个页面

| 页面 | 可以做什么 |
| --- | --- |
| 首页 | 查看今日课程、待完成任务和最近的个人手账，快速进入常用页面。 |
| 我的课表 | 按周查看星期和节次。支持导入教务系统导出的电子 PDF、CSV 或粘贴表格，确认预览后保存。手机端保留一周七列。 |
| 任务计划 | 按完成状态查看作业。站长可以设置截止日期、关联课程、勾选完成。 |
| 生活手账 | 站长发布图文记录，选择仅自己可见、仅站长可见或分享到广场；登录用户可以浏览广场记录并放大照片。 |
| 学习资料 | 搜索资料、在线阅读 Markdown、放大图片和播放 MP4 或 WebM。Markdown 可以随正文上传引用的媒体。 |
| 站长简介 | 查看站长介绍、GitHub 仓库入口和项目制作初衷。 |

右下角的小助手可展开或收起。它使用 Canvas 实现视线跟随和眨眼，通过服务端连接 DeepSeek，聊天由站长账号使用；回复会先读站长自己的手账和最近学习资料，再关心用户、回答或排期。

## 快速体验

需要 Node.js 22.12 或更新版本。在项目目录运行以下命令。

```sh
npm ci
npm run dev
```

打开 [本地开发地址](http://127.0.0.1:5173)，点右上角「登录」→「体验演示」，即可用样例课表、任务和手账体验普通账号。演示模式无需配置 MongoDB，数据在后端重启后清空。Windows PowerShell 若限制运行 `npm.ps1`，可将命令里的 `npm` 换成 `npm.cmd`。

## 启用本地保存与站长账号

1. 安装 MongoDB Community Server，将 [环境配置模板](.env.example) 复制为项目根目录的 `.env`。
2. 设置 `MONGODB_URI=mongodb://127.0.0.1:27018` 和 `MONGODB_DATABASE=keban`。首次创建站长时设置 `ADMIN_USERNAME` 和 `ADMIN_PASSWORD`，密码为 8–72 个字符。
3. 一个终端运行 `npm run db:local`，另一个终端运行 `npm run dev`。如果脚本找不到 `mongod`，可在启动数据库的终端中设置 `MONGOD_PATH`。
4. 用站长账号登录。站长可以维护课表、任务和资料，并发布自己的手账；普通账号可以浏览站点内容并查看分享到广场的手账。私人手账仅作者可见；「仅站长可见」的手账除作者外只对站长开放。

MongoDB 默认使用 `.local-data/mongodb/`。资料和手账上传的附件文件存放在 `server/uploads/`，数据库保存业务记录和附件信息。`.env`、本地数据和上传文件已列入 [Git 忽略配置](.gitignore)。

### 可选配置

| 配置项 | 怎么启用 |
| --- | --- |
| AI 聊天与排期 | 在 `.env` 配置 `DEEPSEEK_API_KEY` 后重启后端，默认模型为 `deepseek-flash`。小助手会读取当前账号自己的手账、最近学习资料、课表和待办来关心用户、回答问题、安排任务时间；手账只取本人记录，不读取其他用户的手账。启用后，这些内容会作为上下文发送给 DeepSeek。 |
| 全站背景音乐 | 把音频放到 `public/music/home-bgm.mp3`，全站右上角会出现音乐开关；进入站点会尝试自动播放，如果被浏览器拦截，点一下开关即可开始。 |
| 校园短片 | 把视频放到 `public/movie/campus-life.mp4`，站长简介就会显示播放器。 |
| 仓库入口 | 在 [AboutView.vue](src/views/AboutView.vue) 中把完整仓库地址填入 `githubRepositoryUrl`。 |

### 构建和运行

```sh
npm run build
npm start
```

打开终端显示的地址。Express 会同时提供构建后的页面和 API。迁移已有站点时，数据库和附件目录需要一起迁移。

## 部署

完整的服务器、子域名、HTTPS 和 Nginx 步骤见 [部署手册](docs/deploy.md)；带真实服务器地址的脚本请从 [脚本模板](scripts/deploy.example.sh) 复制为本地 `deploy.sh` 后填写，`deploy.sh`、`.env` 和私钥都不会进入仓库。

## 项目实现

| 模块 | 技术与代码入口 |
| --- | --- |
| 页面与布局 | Vue 3、Vue Router、Vite 和响应式 CSS。[路由](src/main.js) · [全站布局](src/App.vue) |
| 教务课表导入 | PDF.js 在浏览器读取文字和坐标，按星期列提取排课并生成预览。[课表解析](src/lib/schedulePdf.js) |
| 笔记与媒体预览 | markdown-it 渲染正文，浏览器原生弹窗和视频控件负责媒体展示。[Markdown 组件](src/components/ResourceMarkdown.vue) |
| API、登录与上传 | Express、MongoDB 原生驱动、Multer 和会话 Cookie。[接口](server/index.js) · [登录](server/auth.js) · [上传](server/files.js) |
| AI 交互 | Canvas 绘制眼睛与眨眼，CSS 驱动身体动作，Express 把本人手账、站内资料、课表和待办作为上下文转发给 DeepSeek。[角色动画](src/components/GuidePortrait.vue) · [AI 接口](server/ai.js) · [上下文](server/ai-context.js) |

> 课表导入面向可选中文字的电子 PDF。格式差异较大时，可用 CSV 或粘贴表格。Markdown 可用 `![截图](截图.png)` 或 `[演示](演示.mp4)` 引用同次上传的附件。

## 素材说明

站长照片由本人提供。小助手原画由站长创作，使用 ImageGen 去除白底与阴影、保留全身和原坐标。首页图书馆插画使用 ImageGen 生成，画面主题为晴天下的校园图书馆、淡蓝天空和绿树。
