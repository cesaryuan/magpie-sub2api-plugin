# magpie-plugin-sub2api

给 [Magpie](https://github.com/yetone/magpie) 添加 **Sub2API 模型供应商**。在插件设置页登录站点账号，选择插件供应商、按分组的原生供应商，或合并所有 Key 的单个原生供应商。

已登录的账号也可以同步为 **Magpie 原生自定义供应商**，用 Magpie 自己的网关直接访问 Sub2API，并在原生供应商界面管理卡片。

## 功能

- 多站点、多账户：每次添加账户填写自己的 Sub2API 站点地址，模型请求使用该账户的站点和密钥。
- 支持 HTTPS，HTTP 仅允许本机回环地址；反向代理的路径前缀也可保留。
- 支持三种登录方式：
  1. **Sub2API 站点账号**：使用邮箱和密码直接登录；
  2. **Sub2API 浏览器令牌**：适用于开启 Cloudflare Turnstile、验证码或登录协议弹窗的站点——在浏览器完成登录后，按说明复制含 `auth_token` 与 `refresh_token` 的 JSON 粘贴即可，同样一次性自动拉取账号下所有分组的 API Key、模型、余额与站点图标；
  3. **New API 访问令牌**：在 New API 站点的 **个人设置 → 访问令牌 / 系统访问令牌** 中生成并复制访问令牌（如 `nap_...`，旧版无前缀令牌可附带填写用户 ID `New-Api-User`），自动拉取可用令牌（含自动解密掩码 Key）、分组倍率、端点协议、余额、站点名称与图标，并支持插件模式、原生按分组模式、原生合并模式与定时同步。
- 登录后，插件随 Magpie 的模型目录刷新同步站点新增、停用或删除的 Key，不用重新添加账号。
- 在 Sub2API 网页手动管理 Key；也可在插件的登录流程中直接创建或删除站点 Key。
- 同一账户的多把 Key 会分别读取模型并合并；不同分组中同名的模型会以分组命名的独立模型 ID 暴露，不会随意挑一把 Key 路由。
- 自动识别图像模型（如 `gpt-image-*`、`dall-e-*`、`gemini-*-image*`、`*banana*`、`flux*`、`seedream*`、`imagen*` 以及声明仅输出图像的模型），在 Magpie 中单列为「图像模型」，并支持 `/v1/images/generations`、`/v1/images/edits`（含 `multipart/form-data`）与聊天生图回退路由。
- 支持自定义供应商名称与多中转站独立供应商：通过插件 `options.name` 自定义默认供应商名称，并通过 `options.sites`（最多 16 个额外站点）把不同 Sub2API 中转站拆分成各自独立的 Magpie 供应商卡片，互不混淆图标、模型列表与路由。
- 在 Magpie 中登录或刷新模型时自动获取站点图标与网站名称（优先读取站点 `/api/v1/settings/public` 的 `site_logo` / `site_name`，再回退 New API `/api/status` 的 `system_name` / `logo`，最后回退解析首页 `<link rel="icon">`、`<title>` 与 `/favicon.ico`），在供应商卡片展示图标并在账号信息中显示网站名，便于区分多个中转站。
- 查询站点账户余额。
- 签到前先读取状态；只在签到功能启用且今天未签到时领取。

## API Key 管理

### 已登录账号：站点管理、自动同步

1. 在该账号的 **Sub2API 网页 → API 密钥**中创建、停用或删除 Key。新增时选择模型分组。
2. Magpie 下次刷新插件模型目录时会用已保存的站点会话同步到原账号，不用在 Magpie 重新输入账号或密码。正在运行网关的 Magpie 0.1.4572 通常在启动约一分钟后同步一次，之后每小时刷新。要立即同步，可在 Sub2API 供应商里点 **获取模型 / Fetch models**，或运行 `magpie provider refresh sub2api`。

设置页可登录账号和同步已有 Key。创建或删除站点上的 Key 可使用 Sub2API 网页或下面的插件登录流程。站点会话无法续期时，同步不会用失败的读取覆盖已有 Key。

### 可选：在登录流程中管理 Key

用同一站点、同一邮箱进入插件登录流程，也可直接创建或删除站点 Key。成功后会更新原来的 Magpie 账号，而不是新建一个。

登录问题中的 **API Key 操作**：

- **use（默认）**：保持原行为，读取账号现有的可用 Key，选出活动 Key。
- **add**：先登录站点，读取现有 Key 和 `/api/v1/groups/available` 分组；选择分组并填写新 Key 名称后，调用 `POST /api/v1/keys`（只发送 `{name, group_id}`）。创建后重新读取 Key 列表，优先使用新建且可用的 Key。
- **delete**：先登录站点，读取现有 Key；选择要删除的 Key 后，还会出现单独的 yes/no 确认问题，说明这会在站点上删除 Key、可能影响使用同一 Key 的其他应用；只有选择 `yes` 才会调用 `DELETE /api/v1/keys/:id`。删除后重新读取列表并选择另一把可用 Key。

安全限制：

- 在插件登录流程中新增或删除 Key 时，需要输入站点密码；在站点后台修改后的自动同步不需要重新输入。
- 选择列表只显示 Key 编号、分组、平台、名称和可用状态，**不会显示 Key 明文**。错误和日志也不会回显 Key。
- 删除前会检查是否还剩至少一把可用 Key；若删除后没有可用 Key，会拒绝删除，避免账户无法使用。请先新增再删除。
- 创建/删除请求不会自动重试，包括收到 401 后不会刷新令牌再重放（避免重复创建/删除）；网络中断导致结果不确定时，插件会重新读取列表确认；无法确认时报告“结果未知”，由用户刷新站点后决定下一步。
- Key 列表最多保存 32 把可用 Key 用于模型发现；更多 Key 仍保留在站点上，只是不会全部进入本次账户元数据。
- 站点若要求 Cloudflare Turnstile、验证码、TOTP 或登录协议弹窗，直接邮箱密码登录会失败并提示改用「**Sub2API 浏览器令牌**」登录方式；插件不会绕过人机验证。

## 模型与分组

每次读取模型列表时，插件会用账户中**每一把可用且已保存的 API Key** 请求 `/v1/models`，把结果合并。每把 Key 的分组平台决定该模型的协议：

- Anthropic → `@ai-sdk/anthropic`（Messages）
- OpenAI / Grok → `@ai-sdk/openai`（Responses）
- Gemini / Google → `@ai-sdk/google`（Gemini 原生 `/v1beta`）
- Antigravity 混合分组 → 按模型分流（`claude*` → Messages，`gemini*` → Gemini 原生，其他 → Chat Completions）
- 其他或未知平台 → `@ai-sdk/openai-compatible`（Chat Completions）

若某个模型的 API ID 同时出现在不同分组，插件会为每个分组暴露独立的 API ID，格式为 `g<分组>[:k<Key编号>]/原始ID`，例如 `g12:k11/claude-sonnet`。采用前缀形式后，Magpie 仍能取最后一个 `/` 之后的原始模型 ID 去匹配 `models.dev` 中的上下文窗口、最大输出、图像输入与推理档位等元数据；同时插件通过 `former` 字段和请求解析继续兼容旧的 `原始ID@sub2api:g<分组>[:k<Key编号>]` 配置。单分组模型的显示名称保持站点返回的原始名称；同一原始 ID 跨分组时，为避免模型选择器里出现无法区分的同名项，显示名称会追加安全的分组标签（优先分组名称，其次分组编号），例如 `Claude Sonnet · 分组 Group One`。若站点在 Key/分组接口或 `/v1/models` 中返回了计费倍率（`rate_multiplier` / `effective_rate_multiplier` 等），显示名称末尾还会自动附带倍率标识（如 `· 0.5x`）。请求到达插件时：

1. 从请求体的 `model` 解码出分组和（若存在）Key 编号；
2. 优先选择该分组中列出该模型、协议匹配的可用 Key；
3. 把请求体的 `model` 改回站点原始模型 ID，再发往 Sub2API。

因此同一原始模型 ID 在不同分组/协议下不会误用其他分组的 Key。若请求路径的协议与所选分组平台不一致，插件返回 404，而不是把请求发给错误的分组。旧账户只有 `auth.key`、没有分组信息时仍可工作；无法确定分组时会按请求路径和已知平台选择 Key。

登录时选择的“模型协议”仍可强制覆盖自动判断：选 `messages`、`responses`、`gemini` 或 `chat` 后，所有模型都按该协议暴露。通常保留 `auto`。

图像模型（`gpt-image-*`、`dall-e-*`、`chatgpt-image-*`、`gemini-*-image*`、`*banana*`、`flux*`、`seedream*`、`imagen*`、`qwen-image*`、`cogview*`、`wanx*`、`sdxl*` 等，或上游 `/v1/models` 显式声明仅输出图像的模型）会自动标记为仅图像输出并使用 `@ai-sdk/openai-compatible`，以便 Magpie 将其识别并单列到 **图像模型** 区域，请求也会自动路由到对应的 `/v1/images/generations`、`/v1/images/edits`（支持 JSON 与 `multipart/form-data`）以及聊天生图回退接口 `/v1/chat/completions`。

## 签到兼容性

插件兼容两种签到接口：

- **Sub2API Pro 或兼容部署**：GET `/api/v1/redeem/checkin/status` 查询状态，POST `/api/v1/redeem/checkin` 领取。
- **apikey.casa 同类部署**：GET 和 POST 均使用 `/api/v1/redeem/checkin`，状态字段为 `checked_in` 和 `reward`。

插件优先查询 Pro 状态接口，仅在该接口返回 HTTP 404 或 405 时尝试同路径 GET，并校验对应的状态字段；不会因认证失败、网络错误或响应格式错误而尝试其他接口。两种接口的领取请求均为空请求体。关闭签到、权限不足、今天已签和网络错误会分别报告，不会伪报领取成功。签到响应不明确时只重新查询状态，不会重发领取请求。其他版本或定制部署仍可能不兼容。

## 安装

```bash
magpie plugin add github:gufeng0/sub2api-magpie-plugin
```

安装后在 Magpie 侧栏打开 **Sub2API 站点 → 账号与供应商 → 管理供应商**，即可登录和选择供应商模式。已有站点的行上也有 **管理供应商** 入口。

本地开发也可以从项目目录安装：`magpie plugin add /path/to/sub2api-magpie-plugin`。不要同时安装 GitHub 版本和本地版本，以免重复占用 `sub2api` 供应商。

也可以用 `magpie plugin login sub2api` 走 Magpie 的插件供应商登录流程，按提示输入：

1. **站点地址**：例如 `https://your-site.example`，不含 `/v1` 或 `/api/v1`。
2. **登录邮箱**和**密码**：Sub2API 的站点账户，不是上游 OpenAI/Claude 账户。
3. **API Key 操作**：通常选 `use`；需要新增或删除时选 `add` 或 `delete`。
4. **模型协议**：通常选自动；也可指定 Chat Completions、OpenAI Responses 或 Anthropic Messages。
5. `add`/`delete` 时按动态问题选择分组或要删除的 Key；`add` 还需填写新 Key 名称，`delete` 还需在单独的确认问题中选择 `yes`。

### 浏览器令牌登录（适用于开启 Turnstile / 验证码 / 登录协议的站点）

如果站点开启了 Cloudflare Turnstile 或登录协议校验，选择登录方式 **Sub2API 浏览器令牌（Turnstile / 验证码站点）**：

1. 在浏览器打开该 Sub2API 站点并正常登录。
2. 按 `F12` 打开开发者工具 → **Console（控制台）**，运行下面命令复制包含访问令牌与刷新令牌的 JSON（支持自动续期与同步新增 Key）：
   ```js
   (()=>{const a=localStorage.getItem('auth_token'),r=localStorage.getItem('refresh_token');if(!a||!r){console.warn('未找到登录令牌，请先登录站点后再运行');return}const s=JSON.stringify({auth_token:a,refresh_token:r});['auth_token','refresh_token','token_expires_at','auth_user'].forEach(k=>localStorage.removeItem(k));console.info('已清除当前浏览器的本地登录态，避免与 Magpie 共用一次性 Refresh Token 导致会话过期。这不会撤销刚导出的令牌，也不影响 Magpie 使用；后续如需在网页使用，重新登录即可创建独立会话。');return s})()
   ```
   > 说明：Sub2API 的 `refresh_token` 为一次性轮转机制。该命令在输出后仅清除当前浏览器的本地 `localStorage` 登录态（不调用退出接口，不会撤销导出的令牌），可避免浏览器后续刷新页面时把 Magpie 持有的 `refresh_token` 消耗掉；需要继续在网页使用时重新登录即可创建独立会话。
3. 回到 Magpie 粘贴到「浏览器登录令牌」输入框（支持上述 JSON 或包含 `auth_token` 与 `refresh_token` 的完整登录响应 JSON）。

登录后在 Magpie 供应商列表选择 **Sub2API**。模型来自账户中所有可用 Key 的站点分组，在代理中使用 `sub2api/<站点返回的模型 ID>`。同 ID 跨分组时使用带 `g<分组>[:k<Key编号>]/` 前缀的模型 ID（同时兼容旧的 `@sub2api:` 后缀），并为显示名称追加分组标签；单分组模型名称不变。再次登录可添加另一个站点或账户；每个账户独立使用自己的密钥和模型目录。

生产环境请使用 HTTPS。需要每日签到时，再在 **设置 → 额度 → 预热与签到 → 插件 → Sub2API** 开启。

## 自定义供应商名称与多个 Sub2API 中转站

默认情况下插件只注册一个名为 **Sub2API** 的供应商（所有站点账号都挂在它下面）。如果你有多个 Sub2API 中转站、希望在 Magpie 里分别显示成独立供应商卡片（各自有独立名称、独立站点图标、独立模型列表和路由），可以直接使用插件内置的图形化设置页：

1. 在 Magpie 左侧边栏打开 **Sub2API 站点**（或进入 **设置 → 插件** 中的「Sub2API 站点设置」面板，也可在任意 Sub2API 供应商菜单里点击 **管理 Sub2API 站点**）。
2. 点击 **+ 添加站点**，填写**站点地址（必填）**；**显示名称可留空**，保存后插件会自动从站点获取网站名称与图标（也可手动填写自定义名称；展开「高级选项」可自定义 ID、图标或勾选「复用默认 `sub2api` 账号」免重新登录）。
3. 点击 **保存配置**，Magpie 会自动写入配置并即时重载供应商，无需手动编辑 JSON。

也可以在 **插件 → 选项** 或 `~/.config/magpie/plugins.json` 中手动填写等价 JSON：

```json
{
  "sites": [
    { "id": "sub2api", "site": "https://site-a.example.com" },
    { "id": "site-b", "name": "中转站 B", "site": "https://site-b.example.com" }
  ]
}
```

配置说明：

- `sites`（推荐，最多 17 个并列站点）：每个条目都会在 Magpie 中注册为独立的供应商卡片，支持 `site`（必填）、`name`（可选）、`id`（可选）、`icon`（可选）、`autoIcon`（可选）。
  - `"id": "sub2api"` 会直接复用默认 `sub2api` 供应商 ID（已有登录账号无需重新登录）；其他 `id` 会规范化为 `sub2api-<id>`（如 `sub2api-site-b`）。
  - `name` 留空时，插件加载会自动读取该站点的网站名（优先 `/api/v1/settings/public` 的 `site_name`，其次首页 `<title>`，失败回退域名）。
  - `icon` 留空时自动从站点获取图标。
- 如果只需要改默认单个供应商的名称/站点，也可以简写为 `{ "name": "我的中转站", "site": "https://site-a.example.com" }`。未配置任何选项时只注册默认的 **Sub2API** 供应商，不会产生多余条目。

修改 `plugins.json` 后重启/重载 Magpie 生效。

## 在设置页添加或切换供应商

1. 打开 **Sub2API 站点 → 管理供应商**，选择已登录的账号，也可在这里输入站点地址和邮箱密码，或粘贴浏览器令牌。已配置多个站点时，可在某一站点的行上直接打开。
2. 选择 **插件供应商**、**原生供应商 · 按分组**或 **原生供应商 · 合并所有 Key**。插件模式保留签到、自动同步 Key 和插件模型路由。按分组模式为每个有可用 Key 的分组生成一张卡片。合并模式由 Magpie 为同一张卡片里的模型选择 Key。
3. 点击 **预览变更**。确认窗口列出将新增、更新、删除的卡片，并提示引用旧卡片的路由组、备用供应商和 Magpie 记录的 Agent 模型选择。点击 **确认应用**保存，或取消返回。
4. 在 **供应商 / Providers** 打开生成的卡片。原生卡片首次使用可点 **获取模型 / Fetch models**，再调整名称、模型、路由、备用供应商或充值汇率。

使用支持插件页面服务的 Magpie。桌面版也可从 **设置 → 插件 → Sub2API 站点设置** 打开管理供应商，浏览器版使用左侧边栏的 **Sub2API 站点**。

切换模式会移除同一个站点账号的旧卡片及其设置，保留历史用量。旧插件卡片有多个账号时，只移除当前账号。原生模式仍保存站点登录会话，供重新同步 Key 或切回插件模式使用。预览后若账号或供应商配置被其他操作修改，需重新预览。

在同一原生模式再次同步时，保留卡片设置及仍有效 Key 的排序和权重。失去所有可用 Key 的分组默认保留卡片并清空 Key，也可勾选删除。原生卡片直接访问中转站，余额查询默认使用 Sub2API 的 Key 用量接口。

在「Sub2API 站点」页顶部点击「定时同步」。此功能默认关闭，可全局开启，也可为各站点单独选择。同步间隔按分钟设置，默认 180 分钟（3 小时），参与同步的站点共用此间隔。Magpie 网关运行时，自动同步会更新现有分组并创建有可用 Key 的新分组卡。分组失去可用 Key 时会清空 Key，保留卡片和设置。

## 凭据与模型

Magpie 将插件登录数据保存到本机 `plugin-auth.json`（文件权限由 Magpie 管理），包括站点地址、邮箱、密码、JWT、刷新令牌和模型 API Key。面板 JWT 只用于站点接口，API Key 只用于 `/v1` 模型接口。凭据不会发送到用户填写的站点以外的地址，也不会写入插件源码或日志。

`metadata.apiKeys` 保存每把可用 Key 的原始 Key 值及安全的路由信息（编号、平台、分组编号、分组名称、额度），用于模型发现和按分组选择 Key；Key 名称只用于本次选择标签，Key 明文不会写入选择列表、错误消息或日志。`metadata.modelRoutes` 保存最近一次模型发现得到的 API ID → 原始模型/Key 的映射；它不包含凭据。`auth.key` 仍保存当前活动 Key，兼容旧账户和旧版 Magpie。

账号默认显示为 `邮箱 · 网站名 · 站点地址`（未获取到自定义网站名时显示 `邮箱 · 站点地址`），既能快速区分不同中转站，也避免不同站点使用相同邮箱时被 Magpie 合并；在 Magpie 账号列表里也可以手动修改单个账号的显示别名。真实登录邮箱另存为 `metadata.loginEmail`，刷新和重新登录仍使用它。

在 Magpie 中首次登录或刷新模型时，插件会自动获取站点图标与网站名称（依次检查 `/api/v1/settings/public`、首页 `<link rel="icon">` / `<title>` 与 `/favicon.ico`），通过 `auth.icon` 交由 Magpie 缓存展示；如需关闭自动抓取，可在插件选项中设置 `{"autoIcon": false}`。

首次登录（`use`）时插件会从 `/api/v1/keys` 读取账号拥有的 Key，优先选剩余额度最多的有效 Key，无限额 Key 排在有额度的 Key 之前；没有可用 Key 时请先创建并启用 API Key。自动同步只读取站点 Key，不会创建或删除站点上的 Key。

若站点启用了验证码或 TOTP，当前版本没有交互验证流程，登录会提示该限制；不会绕过验证。该站点能否直接用密码登录，取决于部署的验证策略。

## 兼容性说明

- 动态分组/Key 选择使用 Magpie 的登录 `ask` 钩子；已在 Magpie 0.1.4572 的插件主机代码中确认支持。更旧的 Magpie 或 OpenCode 原生登录只会显示静态问题，`add`/`delete` 会失败并提示需要交互式问题。
- 本插件不调用 Sub2API 的管理员接口，也不修改站点账户本身；新增/删除的是当前登录用户自己的 Key。
- 模型发现的并发请求有 15 秒总预算、单 Key 8 秒超时；部分 Key 失败时保留成功 Key 的模型，全部失败时 Magpie 会保留上一次模型列表。
- 不预置或编造模型名称、价格；站点未提供上下文与输出限制时返回 0，交由 Magpie 按模型 ID 从 `models.dev` 匹配真实上下文与输出上限。

## 开发

```bash
npm test
```

只运行已登录账号的自动同步测试：

```bash
node --test test/sync.test.mjs
```

自动化测试使用模拟接口，覆盖登录、Key 增删与同步、分组路由、请求转发、账户隔离和两种签到接口。在 Magpie 0.1.4572 的隔离配置目录中另用本地模拟站点验证：只登录一次，站点新增跨组 Key 后手动刷新模型，两个组的模型分别列出；陆续删除两个 Key、再重新添加，模型目录相应更新，始终是原账号。未使用真实账户验证。

此插件为独立实现，未复制 Sub2API 服务端代码；按上游登录、API Key、分组和模型接口，以及上述两种每日签到接口对接。不同版本或定制部署可能有差异。插件本身使用 MIT 许可；Sub2API 服务端使用 LGPL-3.0。使用前请确认符合站点运营方条款。
