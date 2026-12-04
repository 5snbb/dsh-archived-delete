# dsh-archived-delete

[English](./README.en.md) | 中文

[![License: MIT](./LICENSE)](./LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.2.2.x-4d6bfe)](https://github.com/deepseek-ai/deepseek-harness)
[![GitHub release](https://img.shields.io/github/v/release/5snbb/dsh-archived-delete)](https://github.com/5snbb/dsh-archived-delete/releases/latest)

在 DeepSeek Harness 里**永久删除已归档对话**的社区插件：不必先取消归档，就能在归档列表里单条删除、批量勾选删除或一键全部删除。删除前有二次确认，删除时由宿主真正移除会话日志、投影缓存、归档记录与工作区记账，而不是只把前端数据藏起来。

## 功能

- **单条删除**：已归档会话行上新增红色「删除」按钮，右键菜单同步新增「删除已归档对话」。
- **批量管理**：会话行与右键菜单新增「批量管理已归档对话」，弹窗列出全部已归档对话，支持全选、按条勾选、按条删除、删除所选、删除全部。
- **二次确认**：任何删除路径都要先经过确认框，确认框会列出目标会话标题与数量。
- **服务端真删除**：会话日志目录、派生投影缓存、cost-meter 详情/`recent.json`/`ledger.json`、附件目录、OPS 溢出账本与 `%TEMP%` 日志、归档集合、工作区记账、pin 记录一并清理，删空的项目目录也会移除，删除后还会重新校验。
- **防写回**：cost-meter 把账本缓存在内存里，删除后落盘仍可能把会话写回来；每次删除会延迟再扫两遍（1.5s / 10s），归档列表每次刷新也会扫一遍，写回的条目会被再次清掉。
- **只删已归档**：未归档对话既没有入口，服务端也会再次比对归档集合并拒绝越权删除。
- **中英双语**：界面文案跟随宿主语言（`zh` / `en`）。
- **零运行时依赖**：不引入第三方包，不修改 DSH 源码，只使用 DSH 的公开服务与 slot 契约。

## 兼容性

| 项目 | 要求 |
| --- | --- |
| DeepSeek Harness | `>=0.2.2-rc.5 <0.3.0`（在 0.2.2-rc.5 实测） |
| Node.js | `>=22` |
| 平台 | Windows、macOS、Linux（纯 Node + 浏览器 bundle，无平台专用代码） |
| 安装方式 | GitHub 源码安装、tarball、本地目录 `link:` |

插件包声明了 `dsh.bundle.patch`、`dsh.client` 与 `engines.dsh`；DSH 启动 profile 时会检查 `engines.dsh` 的范围。

## 安装

> 安装前请确认 `dsh` CLI 可用：`dsh --version`。

### 方式一：从 GitHub 安装（推荐）

```sh
dsh plugin --profile desktop add github:5snbb/dsh-archived-delete
```

- `desktop` 是目标 profile 名，Web 端可换成 `web`，TUI 可换成 `tui`（本插件只提供 Web 界面，其他 profile 只会启用宿主半边）。
- 安装会把依赖写进 `$DSH_HOME/profiles/<profile>/package.json`，并把 `dsh-archived-delete` 追加到 `dsh.profile.bundles`。
- 需要锁定版本时使用 tag 或 commit：`github:5snbb/dsh-archived-delete#v1.0.1`。
- 本仓库提交的是可直接运行的 JavaScript（`lib/index.js` 与 `client.js`），没有 `prepare` 构建步骤，因此 pnpm 不会要求额外授权 `allowBuilds`。

### 方式二：安装 tarball

```sh
npm pack                       # 生成 dsh-archived-delete-1.0.1.tgz
dsh plugin --profile desktop add ./dsh-archived-delete-1.0.1.tgz
```

每个 Release 还附带预构建的 `dsh-archived-delete-1.0.1.tgz`，无需本地打包即可安装：

```sh
curl -LO https://github.com/5snbb/dsh-archived-delete/releases/download/v1.0.1/dsh-archived-delete-1.0.1.tgz
dsh plugin --profile desktop add ./dsh-archived-delete-1.0.1.tgz
```

### 方式三：本地目录 link（开发用）

```sh
dsh plugin --profile desktop add ./dsh-archived-delete
```

等价于在 `$DSH_HOME/profiles/desktop/package.json` 中手工写入：

```json
{
  "dependencies": {
    "dsh-archived-delete": "link:D:/path/to/dsh-archived-delete"
  },
  "dsh": {
    "profile": {
      "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-archived-delete"]
    }
  }
}
```

### 启用与自检

```sh
# 1. 确认 patch 层已进入组合配置
dsh --profile desktop --dump-config | grep -i archived-delete

# 2. 重启 DSH Desktop，或重新执行 dsh --profile desktop
# 3. 打开 Web UI 后探测宿主半点
curl http://127.0.0.1:<port>/api-ext/archived-delete/health
# => {"ok":true,"value":{"plugin":"dsh-archived-delete","pid":1234,"at":1730000000000}}
```

界面上，归档列表中的会话行会出现删除按钮；任意会话的右键菜单会出现「删除已归档对话 / 批量管理已归档对话…」。若两处入口都没有出现，先确认插件层已加载，再刷新页面。

### 卸载

```sh
dsh plugin --profile desktop remove dsh-archived-delete
```

该命令会同时移除依赖与 `dsh.profile.bundles` 中的层，重启后宿主路由与界面入口一起消失。

## 使用

1. 在 DSH 中归档你要清理的对话（本插件只处理已归档会话）。
2. 打开归档列表：
   - 单条：点击会话行右侧的垃圾桶按钮，或右键选择「删除已归档对话」。
   - 批量：点击会话行的清单按钮，或右键选择「批量管理已归档对话…」，在弹窗中勾选后删除所选，也可以直接「删除全部」。
3. 在确认框中确认，删除成功后会刷新会话列表；失败原因会显示在弹窗里。

> 删除不可恢复。运行中的会话必须先停止，否则服务端会返回 `session-running`。

## HTTP 接口

宿主半边注册三个只允许回环地址、并做同源校验的 JSON 路由：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api-ext/archived-delete/delete` | 删除一批已归档会话，body `{ "sessionIds": ["session-..."] }`，每批最多 100 个 |
| `GET` | `/api-ext/archived-delete/list` | 列出归档集合及每个会话残留的会话目录 |
| `GET` | `/api-ext/archived-delete/health` | 探活 |

```sh
curl -s http://127.0.0.1:<port>/api-ext/archived-delete/list
curl -s -X POST http://127.0.0.1:<port>/api-ext/archived-delete/delete \
  -H 'content-type: application/json' \
  -d '{"sessionIds":["session-00000000-0000-4000-8000-000000000000"]}'
```

返回逐条结果；部分失败时 HTTP 仍为 200，顶层 `ok` 为 `false`：

```json
{
  "ok": true,
  "value": {
    "deleted": 1,
    "failed": 0,
    "results": [{ "id": "session-...", "ok": true, "files": 1, "caches": 1, "workspaces": 1 }]
  }
}
```

## 工作原理

DSH 0.2.2 尚未提供 `session.delete` RPC，因此插件在宿主侧复用 DSH 自己的服务完成真正的删除：

| 步骤 | 使用的 DSH 能力 |
| --- | --- |
| 只删已归档 | `ctx.workspaceRegistry.archivedSessionIds` |
| 停止空闲 Agent | `ctx.agents` + Agent fiber 卸载（运行中拒绝删除） |
| 摘除实时会话 | `ctx.sessions` 的 SessionStore `detach()`（触发 `session/disposed`） |
| 删除磁盘日志 | `ctx.sessionPersistence.stat()` 定位 + 会话目录递归删除 |
| 删除派生缓存 | `~/.dsh/storages/session_projcache/sessions/<id>.json` |
| 移除归档与工作区记账 | `registry.unarchiveSession()`、`unpinSession()`、`Workspace.detachSession()` |
| 校验确实删除 | 重新调用 `sessionPersistence.stat()` 并扫描会话目录 |

删除流程串行执行，同一批内逐条返回结果，单条失败不会中断其余条目。实现思路参考并致谢 [fountunt/dsh-session-cleaner](https://github.com/fountunt/dsh-session-cleaner)（MIT）与 [DDDDMUC/dsh-delete-session](https://github.com/DDDDMUC/dsh-delete-session)（MIT）。

## 安全与隐私

- 不联网、不上报、不收集遥测；不读取会话内容，只依赖宿主服务给出的元信息与路径。
- 只接受同源请求：`Host` 必须是回环地址，`Origin` 缺省（curl/CLI）或与 `Host` 同源，或为 Desktop 的 `dsh-app://app`；其余一律 403。
- 请求体上限 1 MiB，单批上限 100 个会话 id，id 需匹配 `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`。
- 未归档会话永不删除：入口不渲染，服务端二次校验归档集合并返回 `not-archived`。
- 仓库与发布产物不包含个人路径、密钥或本地会话数据。

## 故障排查

| 现象 | 处理 |
| --- | --- |
| 界面没有删除入口 | `dsh --profile <profile> --dump-config` 确认有 `archived-delete` 层；确认当前 profile 是 `desktop` 或 `web` 并重启 |
| `health` 返回 404 | 宿主半边未启用：检查 profile 的 `dsh.profile.bundles` 与 `node_modules/dsh-archived-delete` 是否存在 |
| 删除报 `not-archived` | 该会话没有归档，或归档状态已被其他窗口改变；刷新后重试 |
| 删除报 `session-running` | 先停止该会话正在进行的回合，再删除 |
| 删除报 `files-busy` | 会话仍被宿主打开；关闭对应标签页或重启 DSH 后重试 |
| 安装时 pnpm 提示构建被阻止 | 本包没有 `prepare` 脚本；若仍被拦截，检查是否安装了被 fork 后加了构建步骤的版本 |

## 发布

```sh
npm run verify                  # 语法检查 + 离线测试
npm pack                        # 生成 dsh-archived-delete-<version>.tgz
git tag -a v<version> -m "dsh-archived-delete <version>" && git push origin v<version>
scripts/publish-release.sh      # 建 release 并上传 tgz，可重复执行
```

`scripts/publish-release.sh` 从 Windows 凭据库读取 GitHub token（输出里不会打印它），按 `package.json` 的版本创建 release，release 正文取自本文件 `CHANGELOG.md` 的对应小节；如果 release 或附件已存在就跳过，只补齐缺的部分。

## 开发

```text
dsh-archived-delete/
├── package.json          # dsh.bundle / dsh.client / engines.dsh 声明
├── cordis.patch.yml      # 组合包 patch：插入 archived-delete 行
├── lib/index.js          # 宿主半边：三个 JSON 路由 + 删除流水线
├── client.js             # 浏览器半边：行操作、菜单项、批量管理与确认弹窗
├── test/                 # 离线测试（删除流水线 + manifest 契约）
└── .github/workflows/    # CI：node --check + node:test
```

```sh
npm run check   # 语法检查
npm test        # 离线测试，使用临时 DSH_HOME，不接触真实会话
npm run verify  # 两者都跑
```

开发时可用 `dsh plugin --profile desktop add ./dsh-archived-delete` 做 link 安装，DSH Desktop 默认开启 HMR：宿主半边保存后热加载，客户端半边刷新页面后生效。

## License

[MIT](./LICENSE)
