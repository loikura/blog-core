# YoruNote · 图文站核心

图文发布、正文图片排版、站点资料编辑、站长登录和 SQLite 数据服务。包含可装配的主站入口和数据库迁移。

## 运行

需要 Node.js 24 或以上。把下列模块仓库克隆到本仓库的同一级，再在本仓库目录运行。

```sh
node assemble.mjs
npm ci
npm start
```

复制 `.env.example` 为 `.env` 后可设定端口，并用自己的随机值设置 `ADMIN_KEY`。不设置密钥时可浏览页面。数据库由迁移自动创建，默认运行在本机回环地址。公开版本使用新数据库。

## 模块

- [网页交互](https://github.com/loikura/SiteDock) · 侧边导航、拖动、主题和过场。
- [分层插画动效](https://github.com/loikura/LayerMotion) · 局部动画、粒子与拼贴。
- [放映室](https://github.com/loikura/StoryReel) · 轮播和胶片翻页。
- [番剧工具箱](https://github.com/loikura/AnimeKit) · 制作站、评分同步、中文片名和图像导出。
- [播出时间线](https://github.com/loikura/AnimeSchedule) · 搜索、日期刻度和滚轮横移。
- [像素街景](https://github.com/loikura/PixelStreet) · 响应式背景与霓虹动画。

装配脚本只复制这些模块的 `public/`、`server/` 和 `drizzle/` 文件；同级目录可使用新仓库名或原目录名。请按模块 README 放入自己有权使用的封面、字体、背景或过场素材。原站的数据库、个人媒体和第三方动画资源未收入源码仓库。

## 许可

原创代码采用 [MIT](LICENSE)，允许使用、修改和再分发。第三方依赖及另行下载的素材按各自许可使用。
