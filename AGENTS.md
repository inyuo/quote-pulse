# QuotePulse (quote-pulse) - Agent Instructions

## 项目概述
VS Code 扩展「行情脉冲 QuotePulse」，TypeScript + VS Code Extension API + 内联 webview（无前端框架）。
行情/基金/资讯数据来自公开行情接口；量化面板（净增持 / 大盘指数 / 数据碰撞）走独立服务端数据 API。

## 分支策略（重要，不可违背）

本仓库**只保留两个分支**：`main` 与 `dev`。

| 分支 | 定位 | 规则 |
|------|------|------|
| `dev` | **开发主分支**，承载全部最新功能 | 所有新功能、修复、重构都提交到这里；日常开发默认在此分支进行 |
| `main` | **稳定版分支**，只存放已验证可发布的版本 | 不在 `main` 上直接开发新功能；仅在发布稳定版时由 `dev` 合并而来 |

具体约定：

1. **禁止创建长期特性分支**。确需临时分支时，从 `dev` 切出、合并回 `dev` 后**立即删除**（本地与远程都删）。历史 `dependabot/*` 分支已于 2026-12-16 全部删除。
2. **新功能一律先落在 `dev`**：`git checkout dev` → 开发 → `git push origin dev`。
3. **`main` 仅在发布稳定版时更新**：确认 `dev` 稳定后，将 `dev` 合并（`git checkout main && git merge --ff-only dev`，或按需 `--no-ff` 保留合并记录）推送到 `origin/main`。是否合并、什么时候合并由用户决定，**不要擅自把 `dev` 合入 `main`**。
4. **`main` 与 `dev` 的历史关系**：`main` 上的提交应始终是 `dev` 的祖先（`dev` 包含 `main` 全部内容）。2026-12-16 已将 `dev` 快进合并入 `main`，当时两者指向同一提交；之后新功能继续只提交 `dev`，待下次发布稳定版时再由用户决定是否合并。
5. **不合并 `main` 回 `dev` 的冲突风险**：若 `main` 领先 `dev`（正常不会），先 `git checkout dev && git merge origin/main` 同步再开发。

## 常用命令

```bash
yarn compile          # TypeScript 编译（out/）
yarn lint             # ESLint（src/）
yarn test:unit        # tsc + mocha 单元测试
yarn package          # 打包 VSIX，自动清理历史包，产出 quote-pulse-1.0.0-<时间戳>.vsix
yarn release          # standard-version bump + 打 tag
```

> `vscode:prepublish` 钩子会自动触发 `compile`，打包前无需手动编译。
> 直接运行 `node scripts/package.js` 会报 `vsce: command not found`，必须走 `yarn package`。

## 提交规范

- 使用 [conventional commits](https://www.conventionalcommits.org/)：`feat|fix|docs|chore|refactor|test|perf|build|ci|style` + 可选 scope（如 `quant`）。
- `commitlint.config.js` 继承 `@commitlint/config-conventional`，`commit-msg` 钩子会校验。
- 例：`feat(quant): 选中单一策略显示该策略全量股票并保留共振标记`、`docs(repo): 明确 main/dev 分支策略`。

## 网络注意事项

- **本机 GitHub 直连不通**，`git push` / `git ls-remote` 必须走代理：
  ```bash
  https_proxy=http://127.0.0.1:7897 http_proxy=http://127.0.0.1:7897 git push origin dev
  ```
  默认代理 `127.0.0.1:49434` 隧道会 502 失败，不要用它。
- Gitee 直连可用。
- **每次代码变更后自动 commit + push**（用户长期约定）。

## 数据服务端（另一个独立仓库）

- 服务端是 **Gitee 私有仓库** `inyu_admin/invest-monitor`（本机 `/Users/jinyu/WorkSpace/invest-monitor`，服务器 `124.71.128.214:/root/.hermes/invest-monitor`），**不在本工作区**。
- 插件通过 `quote-pulse.dataApiBaseUrl` / `quote-pulse.dataApiKey` + `/api/v1/*` 只读调用；服务端不可用时数据走空态。
- 两个仓库**没有 submodule**，改数据服务请到 invest-monitor 仓库；**在本仓库找不到 `qp_service/` 是正常的**。
- `src/shared/lqData.ts` 与服务端 `qp_service/collide.py` 的标签口径必须保持一致。

## 量化面板当前形态（2026-12-16）

- 3 个 tab：`cjl`（量价分层）/ `index`（大盘指数，默认）/ `collision`（数据碰撞）。
- **北向资金 tab 已移除**：交易所自 2024-05-13 起停盘中实时披露、2024-08-19 起停每日净额，上游接口永久返回全 0，重试无意义。
- 数据碰撞走服务端 `/api/v1/quant/collision` 预计算快照，插件侧做标签筛选/搜索/排序；失败按 `unconfigured/unauthorized/unreachable/no_data/invalid_response` 分类提示且**失败不缓存**。
- 选中单一策略时展示该策略**全量**股票并保留共振标记；共振信息只读本地碰撞缓存，**绝不发起新的碰撞请求**（否则会卡在加载态）。

## 其他约定

- 命名空间统一 `quote-pulse.*`（命令 id / 配置键 / 菜单 / 模板 / 文档）；新增配置键需同步加入 `src/shared/configMigration.ts` 的迁移清单。
- `package.json` 是严格 JSON，**不要加尾逗号或注释**，否则 `vsce` 打包失败。
- `.codebuddy/` 目录（含 `memory/`）纳入版本库，新增记忆文件直接 `git add`。
- 详细历史见 `.codebuddy/memory/MEMORY.md` 与 `README.md` 的「本分支更新记录」。
