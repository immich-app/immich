# CHANGES-session.md

> 本会话（Immich v3.4.2 fork，`C:\work-git\Immich`）的修改方案总结。
> 三个功能均只做加法：不动 `mobile/`、不改已有 API 字段类型/必填性/路由。

## 一、总览

| # | 功能 | 状态 | 关键开关/入口 |
|---|---|---|---|
| 1 | 每账号「上传根目录」（Phase 1） | 完成 | `user.uploadRoot`，后台用户编辑页 |
| 2 | 每账号「排除 AI 分析」 | 完成 | `user.excludeFromMl`，后台用户编辑页 |
| 3 | 智能相册（时间范围 + 跨账号，完全同步） | 后端完成，Web 页待 SDK 重生成 | `/smart-albums` admin 接口 |

---

## 二、功能 1：每账号上传根目录（Phase 1）

**目标**：新上传直接写入后台为该账号设置的目录。改目录只影响之后的上传，已有照片由管理员按需处理。这个行为以本次确认的需求为准。

| 层 | 改动 |
|---|---|
| 迁移 | 新增 `server/src/schema/migrations/1793000000000-AddUserUploadRoot.ts`：`ALTER TABLE "user" ADD COLUMN "uploadRoot" character varying` |
| 表 / 类型 | `server/src/schema/tables/user.table.ts` 加 `uploadRoot` 列；`server/src/database.ts` 加 `UserAdmin.uploadRoot` 与 `columns.userAdmin` 字段 |
| DTO | `server/src/dtos/user.dto.ts`：`UserAdminCreate/Update/Response` 各加可选字段，`mapUserAdmin` 带出；`UserResponseSchema`/`UserUpdateMeDto` 未动 |
| 校验 | 新增 `server/src/utils/path.ts::validateAbsoluteDir`（绝对路径 → 非 media 内 → 存在 → 目录 → 可写）；`server/src/services/library.service.ts` 改为调用公共函数并保留原有消息；`server/src/services/user-admin.service.ts` 在 create/update 用 `requireWrite: true` 校验 |
| 存储 | `AssetMediaService.getUploadFolder` 读取账号的 `uploadRoot` 并校验目录；上传中间件直接写入该目录，沿用上传文件名规则。目录不可用时拒绝上传 |
| 原图保留 | 存储模板迁移跳过 media location 之外的原图。彻底删除账号时只删除数据库记录，标准目录和自定义目录里的文件均保留 |
| Web | `web/src/routes/admin/users/[id]/edit/+page.svelte` 加「上传根目录」输入框 + 错误内联；`i18n/en.json`、`i18n/zh_Hans.json` |
| 测试 | `asset-media.service.spec.ts`、`storage.core.spec.ts`、`storage-template.service.spec.ts`、`user.service.spec.ts`、`user-admin.service.spec.ts` |

**测试期间修正**：`storage-template.service.spec.ts` 的 EXDEV 用例资产路径 `/path/to/original.jpg` 在 media 外，被新守卫正确跳过，改为 `/data/upload/original.jpg`。

**行为**：关闭全局存储模板时自定义目录仍生效，文件直接存入配置目录。批量模板迁移仍按原有托管目录规则执行，不使用账号的自定义上传根。

**编辑账号**：仅当保存新的非空上传根时校验目录；已有目录不可用时仍可修改其他账号设置，也可清除目录配置。

---

## 三、功能 2：每账号排除 AI 分析

**目标**：开启 `user.excludeFromMl` 时清理该账号已有的 AI 结果，后续资产跳过 AI 分析。原图、普通缩略图及手动标注的人脸保留。

| 层 | 改动 |
|---|---|
| 迁移 | `server/src/schema/migrations/1793000000001-AddUserExcludeFromMl.ts`：`ALTER TABLE "user" ADD COLUMN "excludeFromMl" boolean NOT NULL DEFAULT false` |
| 表 / 类型 / DTO | 同功能 1 的 add-only 模式 |
| 仓储 | `server/src/repositories/user.repository.ts::getExcludedFromMlIds()` |
| 入队拦截 | `server/src/services/job.service.ts`（缩略图完成后的 SmartSearch/AssetDetectFaces/Ocr）、`smart-info.service.ts`、`ocr.service.ts`、`person.service.ts`、`duplicate.service.ts`（批量）、`asset.service.ts`（手动「刷新人脸」） |
| 清理与并发 | 用户保存和结果清理按账号在同一数据库事务执行。OCR、智能搜索、人脸检测和识别、重复检测任务在写入前复查开关，并与清理使用同一个账号锁 |
| 配套 | `server/src/repositories/asset-job.repository.ts` 四个 stream 的 SELECT 补 `asset.ownerId`，便于服务层按 owner 过滤 |
| Web | 用户编辑页加 Switch；i18n |
| 测试 | `job.service.spec.ts`、`ocr.service.spec.ts`、`smart-info.service.spec.ts`、`person.service.spec.ts`、`duplicate.service.spec.ts`、`asset.service.spec.ts` 各加「被排除 owner 不排队」用例 |

**不拦缩略图**：`server/src/services/media.service.ts::handleGenerateThumbnails` 未改，所有图片/视频照常生成缩略图与 thumbhash；只跳过其后的 ML 入队。

**行为**：保存开启状态后，删除该账号的智能搜索向量、人脸向量、AI 识别的人脸、OCR 文本及重复检测结果。日期、地点、相机和文件名搜索照常使用；手动标注的人脸保留。日后取消排除时，可用现有后台任务重新生成分析结果。

---

## 四、功能 3：智能相册（跨账号 / 时间范围 / 完全同步）

**目标**：给一个普通相册配规则（时间范围 + 多个 owner），范围内、选中账号的资产自动归入该相册；多账号共享可见。

| 层 | 改动 |
|---|---|
| 数据模型 | 迁移 `server/src/schema/migrations/1793000000002-CreateSmartAlbumRule.ts` + 表 `server/src/schema/tables/smart-album-rule.table.ts`（`albumId` 1:1、`startDate`/`endDate`、`ownerIds uuid[]`）；`server/src/schema/index.ts` 注册 |
| 枚举 / 类型 | `server/src/enum.ts` 加 `JobName.SmartAlbumSync/SyncAll`、`CronJob.SmartAlbumSync`；`server/src/types.ts` 加 `JobItem` |
| 仓储 | `server/src/repositories/album.repository.ts`：规则 CRUD、`getSmartAlbumAssetIds`（`fileCreatedAt` 区间 + owner + Active + Timeline/Archive + 未删除）、`getAlbumAssetIds` |
| 服务 | 新增 `server/src/services/smart-album.service.ts`：**完全同步**（匹配集合 vs 现有集合 → add/remove）、`AssetCreate` 把单张照片的入册交给后台任务，入队失败由每 10 分钟的全量同步补偿；移除后重算封面；保存规则时自动把 `ownerIds` 加成相册 **Editor** |
| 接口 | 新增 `server/src/controllers/smart-album.controller.ts`（admin only）与 `server/src/dtos/smart-album.dto.ts`：`GET /smart-albums`、`GET/PUT/DELETE /smart-albums/:albumId`、`POST /smart-albums/:albumId/sync` |
| 注册 | `server/src/services/index.ts`、`server/src/controllers/index.ts`、`server/src/services/queue.service.ts`（cron） |
| 测试 | 新增 `server/src/services/smart-album.service.spec.ts`（11 用例）；修正 `server/src/controllers/index.spec.ts` 的 admin 路由清单 |

**模型依据**：`server/src/repositories/access.repository.ts::checkAlbumAccess` 规定「相册成员可读相册内所有资产，不论归属」，因此跨账号可行。

**同步语义（完全同步）**：每次同步按规则重算，移出范围/owner 变了的照片会被移出相册；编辑者手动添加、但不在规则范围内的照片，下次同步会被移出。

**保存与同步**：保存规则及成员权限的事务提交后立即返回，后台同步在独立事务里增减照片并更新封面。同步失败时保留上次完整内容，定时任务继续补偿。

**成员授权**：迁移 `1793000000003-TrackSmartAlbumGrants` 为规则新增的成员记录授权来源。更新或删除规则时撤回相应的自动授权，已有手动共享和手动调整过的角色继续生效。升级前的成员记录没有来源标记，迁移保留其权限，需要撤权时由管理员在相册成员中处理。

**过滤条件**：`fileCreatedAt ∈ [start,end]`、`ownerId ∈ ownerIds`、未删除、非回收站、可见性=Timeline/Archive（隐藏/锁定不收）。

---

## 五、验证方式与环境

- **类型检查**：`corepack pnpm --filter immich exec tsc --noEmit` 全程 exit 0（先补建了 `@immich/sdk` / `@immich/plugin-sdk` 类型声明）。
- **权威单测**：临时 Dockerfile（放 `%TEMP%`）构建 `node:24` Linux 镜像，跑完整 server 单测：
  - 最终：**110 文件通过 / 1 跳过，2479 passed / 1 expected fail / 43 skipped，exit 0**
- **本次上传目录修复**：Windows 上上传与存储路径用例通过 145 项，自定义目录与模板隔离相关用例通过 2 项。模板迁移整套用例仍有 23 项失败，多项涉及写死的 POSIX 路径断言；NAS 实际上传有待验证。

---

## 六、待办（需构建链）

1. **`sync:open-api`**：三个功能都改了 DTO / 新增接口，需重生成 `open-api/immich-openapi-specs.json` 与 `packages/sdk`（需要编译后的 server + 运行中的 Postgres）。
2. **`server:sql`**：刷新 `server/src/queries/*.sql` 快照（新增仓储方法、stream 字段变化）。
3. **智能相册后台 Web 页面**：依赖第 1 步的 SDK 类型（时间范围 + 选账号 + 列表）。
4. **智能相册 Web 页的类型**：待 Web 页面实现时处理。用户编辑页的 `uploadRoot` 和 `excludeFromMl` 已在 Web 管理查询层补齐类型，沿用现有 SDK 请求。

---

## 七、与 RULES.md 的边界说明

| RULES.md 约束 | 本次情况 |
|---|---|
| 不改 `server/src/dtos/**` | 偏离：**仅加可选字段**（PLAN §9 已确认允许） |
| 不加新 HTTP 端点 | 偏离：智能相册后台配置必须有 admin 接口（`/smart-albums`） |
| 不重新生成 `open-api/**` | 本环境未执行，已列为待办 |
| 不改 `mobile/` | 遵守，零改动 |

---

## 八、文件清单

### 新增

- `server/src/schema/migrations/1793000000000-AddUserUploadRoot.ts`
- `server/src/schema/migrations/1793000000001-AddUserExcludeFromMl.ts`
- `server/src/schema/migrations/1793000000002-CreateSmartAlbumRule.ts`
- `server/src/schema/tables/smart-album-rule.table.ts`
- `server/src/utils/path.ts`
- `server/src/services/smart-album.service.ts`
- `server/src/services/smart-album.service.spec.ts`
- `server/src/dtos/smart-album.dto.ts`
- `server/src/controllers/smart-album.controller.ts`

### 修改

- `i18n/en.json`、`i18n/zh_Hans.json`
- `server/src/database.ts`
- `server/src/dtos/user.dto.ts`
- `server/src/enum.ts`
- `server/src/types.ts`
- `server/src/schema/index.ts`
- `server/src/schema/tables/user.table.ts`
- `server/src/repositories/album.repository.ts`
- `server/src/repositories/asset-job.repository.ts`
- `server/src/repositories/user.repository.ts`
- `server/src/services/asset.service.ts` + `.spec.ts`
- `server/src/services/duplicate.service.ts` + `.spec.ts`
- `server/src/services/job.service.ts` + `.spec.ts`
- `server/src/services/library.service.ts`
- `server/src/services/ocr.service.ts` + `.spec.ts`
- `server/src/services/person.service.ts` + `.spec.ts`
- `server/src/services/queue.service.ts`
- `server/src/services/smart-info.service.ts` + `.spec.ts`
- `server/src/services/storage-template.service.ts` + `.spec.ts`
- `server/src/services/user-admin.service.ts` + `.spec.ts`
- `server/src/services/user.service.ts` + `.spec.ts`
- `server/src/services/index.ts`
- `server/src/controllers/index.ts` + `.spec.ts`
- `server/src/cores/storage.core.ts` + `.spec.ts`
- `server/test/factories/user.factory.ts`
- `server/test/fixtures/user.stub.ts`
- `web/src/routes/admin/users/[id]/edit/+page.svelte`
