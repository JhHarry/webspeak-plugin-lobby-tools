# 开黑工具箱 · Lobby Tools

WebSpeak 功能应用（API v2）：把**开黑分队**和**多人战术板**合并在一个窗口里。

A WebSpeak API v2 application that combines a **team drawer** and a **collaborative tactical board** in one window.

---

## 功能 / Features

### 开黑分队 / Team draw
- 自动读取当前频道成员，可勾选排除观战成员
- 2 / 3 / 4 队，自动计算每队人数（余数依次给前队并标注）
- 均衡随机（洗牌轮流分配）与蛇形选人（两队时随机队长轮流挑人）
- 重摇避免与上一轮完全相同；一键复制结果文本
- 分队结果写入后端并同步给所有在线成员（含后来打开面板的人）

### 战术板 / Tactical board
- 画笔、直线、箭头、矩形、圆形、文字、橡皮，6 色 3 档粗细
- 撤销（频道全局最后一条）、清空二次确认、背景（无 / 网格 / 纯色）
- 导出 PNG
- 多人实时同步（SSE + POST，按频道隔离，无 WebSocket 依赖）

### 分组联动 / Group-aware boards
- **未分组**：所有人共用一块板
- **已分组**：每队一块独立板，成员只能读写自己队的板；不在任何队伍中的成员无法进入
- 隔离由后端按 `req.webspeak.self.id` 与 `req.webspeak.scope.key` 强制校验，前端无法绕过
- 结束分组回到共用板；各队画板内容保留，下次分组继续使用

---

## 安装 / Install

1. 实例需运行包含插件运行时 API v2 的 WebSpeak（v0.3.0 或更高）。
2. 从 [Releases](../../releases) 下载 `community.lobby-tools-<version>.wplugin`，在 `/admin/plugins` 导入。
3. 审核代码后勾选信任并启用，作用域选择 `server` 或 `instance`。
4. 公网实例需要独立 HTTPS 应用源（管理端「应用运行时」），并支持 SSE 长连接与 WebSocket 升级。

---

## 配置 / Configuration

**无必填配置。** 公开配置与私密配置均可留空。

| 配置项 | 类型 | 默认 | 说明 |
|---|---|---|---|
| （公开）| — | `{}` | 当前版本没有可配置字段 |
| （私密）| — | 无 | 后端不需要任何凭据 |

`config.example.json` 仅作占位示例。

---

## 数据与权限 / Data & permissions

- **纯数据本地化**：后端只在本插件的 `dataDir` 下写入画板状态（`state-<scope-hash>.json`）与快照（`snapshot-<board-hash>.png`）。
- **不访问外部网络**：后端没有出站请求，不依赖任何第三方服务。
- **不保存个人身份**：只在内存中按宿主的公开 `self.id` 判断队伍归属，不落盘、不打日志。
- **权限**：Node 后端以 WebSpeak 服务账户权限运行；进程隔离与堆上限用于生命周期管理，不是恶意代码沙箱。管理员应在启用前审核源码。

限制：单条操作 ≤ 64 KiB；每条自由笔画最多 2000 个采样点；每块画板保留最多 3000 条操作、总字节 ≤ 8 MiB；快照 ≤ 3 MiB。

---

## 已知限制 / Known limitations

- 后端不可用（`context.serverUrl` 为空）时为离线模式：分队与笔迹只留在本页，不跨端同步。
- 后来打开且不在任何队伍中的成员通过 4 秒轮询获取分组状态，最多约 4 秒延迟；已在线的成员即时收到广播。
- 撤销作用于当前画板的最后一条操作，可能撤销队友刚完成的笔画；背景与清空不支持撤销。
- 不支持缩放、平移、对象选择或分层。

---

## 开发 / Development

```sh
npm run build          # 生成 dist/community.lobby-tools-<version>.wplugin
npm test               # 后端冒烟测试（隔离、SSE、限流）
node scripts/metadata.mjs <FULL_PACKAGE_COMMIT_SHA>   # 生成/校验 plugin.json
```

源码结构：

```
manifest.json
client/           应用前端（独立源 iframe，无第三方依赖）
server/main.mjs   Node 后端（仅 node: 内置模块）
scripts/          构建与元数据脚本
tests/            后端冒烟测试
dist/             构建产物
```

要求 Node 22 或更高。宿主不执行 `npm install`，本应用也没有任何 npm 依赖。

---

## 许可证 / License

MIT
