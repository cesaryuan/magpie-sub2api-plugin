(() => {
  "use strict";

  const DEFAULT_ID = "sub2api";
  const MAX_SITES = 17;
  const NATIVE_SYNC_PORT = 38974;
  const NATIVE_SYNC_DEFAULT_MINUTES = 180;
  const NATIVE_SYNC_MAX_MINUTES = Math.floor(0x7fffffff / 60_000);
  const MODES = ["plugin", "group", "site"];
  const CHANGE_ACTIONS = ["created", "updated", "deleted"];

  const I18N = {
    zh: {
      title: "Sub2API 站点",
      subtitle: "点击任意站点行展开编辑，可直接在行内切换供应商模式或登录账号。",
      add: "+ 添加站点",
      addBottom: "+ 添加新站点",
      save: "保存",
      saving: "保存中…",
      discard: "放弃",
      cancel: "取消",
      saved: "站点配置已保存。",
      savedWithTopUpRate: (rate) => `站点配置已保存，已自动设置充值折扣 ${rate}。`,
      deletedSite: "已删除站点。",
      reorderedSite: "已更新站点顺序。",
      saveFailed: "保存失败：",
      loadFailed: "读取配置失败：",
      showJson: "查看 JSON",
      hideJson: "收起 JSON",
      emptyTitle: "尚未添加 Sub2API 站点",
      emptyText: "添加中转站地址后，即可在同一列表中登录账号并切换插件或原生供应商模式。",
      emptyBtn: "+ 添加第一个站点",
      emptySignInBtn: "直接登录站点账号",
      siteLabel: "站点地址",
      sitePlaceholder: "https://sub2api.example.com",
      nameLabel: "显示名称（可选）",
      namePlaceholder: "留空自动获取",
      nameAutoPlaceholder: (n) => `自动：${n}`,
      idLabel: "自定义 ID（可选）",
      idPlaceholder: "留空自动生成",
      iconLabel: "自定义图标 URL（可选）",
      iconPlaceholder: "留空自动获取",
      up: "上移",
      down: "下移",
      remove: "删除",
      confirmRemove: "确认删除",
      unnamed: "未命名站点",
      draft: "待保存",
      active: "已启用",
      disabledTag: "已禁用",
      switchDisableTip: "禁用站点（将删除关联的供应商卡片，保留登录会话）",
      switchEnableTip: "启用站点",
      disabledSite: "已禁用站点。",
      disableNeedsService: "请先在侧栏的 Sub2API 站点页面连接账号服务，再禁用站点。",
      enabledSite: "已启用站点。",
      siteDisabledHint: "该站点已禁用，关联供应商已移除。重新启用站点后可直接恢复供应商。",
      notLoggedIn: "未登录",
      count: (n) => `共 ${n} / ${MAX_SITES} 个站点`,
      countDefault: "默认模式 · 1 个 Sub2API 供应商",
      errSiteRequired: "请填写站点地址",
      errUrl: "请输入有效的 HTTPS 根地址（本机支持 HTTP），不含 /v1 或 /api/v1",
      errIcon: "图标需为 https:// 或 data:image/ 地址",
      errRateLimit: "保存过于频繁，请 1 秒后再试。",
      accountsHeading: "登录账号",
      accountSignedIn: "已登录",
      accountsEmpty: "尚未登录此站点账号",
      duplicateSiteBtn: "+ 添加同站站点",
      duplicateSiteTip: "每个站点最多绑定 1 个账号；点击可基于当前地址新建一个独立站点以登录其他账号",
      refreshBalance: "刷新余额",
      refreshingBalance: "刷新中…",
      refreshBalanceTip: "查询所有已登录站点账号的当前余额",
      balanceLoading: "余额…",
      balanceCheck: "查余额",
      balanceExpired: "会话过期",
      balanceUnavailable: "余额不可用",
      balanceRefreshTip: "账户余额 · 点击刷新",
      balanceExpiredTip: "登录会话已过期 · 点击重新输入登录凭证",
      balanceRetryTip: "点击重试查询余额",
      balanceRetryBtn: "重试查余额",
      openKeysPageTip: "打开该站点的 API 密钥页面",
      openKeysFailed: "无法自动打开浏览器，请手动访问：",
      accountsSaveFirst: "保存站点地址后即可查看或登录账号。",
      accountsConnecting: "正在连接本地账号服务…",
      accountsConnectBtn: "连接查看账号",
      accountsOpenSidebar: "请在侧栏「Sub2API 站点」页管理账号和模式。",
      accountsExpired: "本地账号服务会话已过期。",
      reconnect: "重新连接",
      signInBtn: "登录账号",
      addAccountBtn: "+ 添加账号",
      signInOtherBtn: "登录其他站点",
      methodPassword: "邮箱和密码",
      methodToken: "浏览器令牌",
      methodNewApi: "New API 令牌",
      emailLabel: "登录邮箱",
      emailPlaceholder: "you@example.com",
      passwordLabel: "密码",
      passwordPlaceholder: "站点登录密码",
      tokenLabel: "浏览器令牌（JSON）",
      tokenPlaceholder: '{"auth_token":"...","refresh_token":"..."}',
      tokenHint: "在站点网页登录后，按 F12 打开控制台运行以下命令并复制输出结果粘贴到上方（支持带前后单引号）。命令在输出后会自动清除当前浏览器的本地登录态，避免浏览器与 Magpie 共用一次性 Refresh Token 导致会话过期；这不会撤销导出的令牌，后续在网页重新登录会创建独立会话：",
      tokenSnippet: "(()=>{const a=localStorage.getItem('auth_token'),r=localStorage.getItem('refresh_token');if(!a||!r){console.warn('未找到登录令牌，请先登录站点后再运行');return}const s=JSON.stringify({auth_token:a,refresh_token:r});['auth_token','refresh_token','token_expires_at','auth_user'].forEach(k=>localStorage.removeItem(k));console.info('已清除当前浏览器的本地登录态，避免与 Magpie 共用一次性 Refresh Token 导致会话过期。这不会撤销刚导出的令牌，也不影响 Magpie 使用；后续如需在网页使用，重新登录即可创建独立会话。');return s})()",
      tokenCopy: "复制代码",
      tokenCopied: "已复制",
      tokenInvalid: "请粘贴同时包含 auth_token 和 refresh_token 的 JSON（不支持仅输入单个 auth_token）",
      newApiTokenLabel: "New API 访问令牌",
      newApiTokenPlaceholder: "nap_...",
      newApiUserIdLabel: "用户 ID（旧版令牌可选）",
      newApiUserIdPlaceholder: "nap_ 令牌可留空自动识别",
      newApiTokenHint: "在 New API 站点的「个人设置 → 访问令牌 / 系统访问令牌」中生成并复制访问令牌（如 nap_...）。支持直接粘贴令牌或含 access_token 的 JSON；仅旧版无 nap_ 前缀令牌需要填写用户 ID（New-Api-User）。",
      newApiTokenInvalid: "请输入有效的 New API 访问令牌（如 nap_...）",
      newApiUserIdInvalid: "用户 ID 须为正整数",
      modePlugin: "插件",
      modeGroup: "原生·分组",
      modeSite: "原生·合并",
      modeFullPlugin: "插件供应商",
      modeFullGroup: "原生 · 按分组",
      modeFullSite: "原生 · 合并 Key",
      modeHintPlugin: "保留插件路由、自动同步 Key 与每日签到。",
      modeHintGroup: "每个分组生成独立原生卡片，同名模型可分开选择。",
      modeHintSite: "该账号所有 Key 合并到一张原生卡片，由 Magpie 统一调度。",
      currentModePrefix: "当前：",
      pruneLabel: "删除无可用 Key 的原生供应商",
      pruneTip: "勾选后，同步 Key 时会删除站点上已无可用 Key 的原生供应商卡片；未勾选则仅清空失效 Key 并保留卡片设置",
      applyConfigLabel: "应用供应商配置",
      applyConfigTip: "勾选后，同步 Key 时会将插件「供应商配置」中已修改的项写入现有原生卡片；默认不勾选，仅同步 Key、自动倍率与未自定义的名称，保留你在 Magpie 中手动调整的卡片配置",
      actionSwitch: "切换模式",
      actionSwitchTip: "预览并切换该账号在 Magpie 中的供应商模式",
      actionSync: "同步 Key",
      actionSyncTip: "从站点重新拉取最新 API Key 与分组并同步（默认同步 Key、自动倍率与未自定义的名称，不覆盖手动修改的卡片配置）",
      actionDeleteAccount: "删除账号",
      actionDeleteAccountTip: "移除该站点账号及其关联的 Magpie 供应商（不影响站点上的账号和 API Key）",
      actionLoginPreview: "登录并预览",
      actionUpdateCredentials: "更新凭证",
      reauthHeading: "会话已过期，重新输入凭证即可恢复（不影响现有供应商卡片）",
      updatingCredentials: "正在验证并更新登录凭证…",
      updateCredentialsSuccess: "登录凭证已更新。",
      planning: "正在读取站点 Key 并计算变更…",
      planningDelete: "正在检查该账号关联的供应商配置…",
      planningDisable: "正在检查禁用站点将删除的供应商…",
      applying: "正在应用变更…",
      deletingAccount: "正在删除账号…",
      disablingSite: "正在禁用站点…",
      unchanged: "当前供应商已是最新状态，无需修改。",
      applySuccess: "变更已应用，可在 Magpie 供应商页面查看。",
      applySuccessWithTopUpRate: (rate) => `变更已应用，已自动设置充值折扣 ${rate}。`,
      deleteAccountSuccess: "已删除站点账号。",
      unmatchedTitle: "其他已登录账号",
      unmatchedHint: "未绑定到上方站点列表的账号（或同站超出 1 个的账号），可切换模式、查看余额或添加相同站点承接。",
      confirmTitle: "确认供应商变更",
      confirmApply: "确认应用",
      confirmDeleteAccountTitle: "确认删除账号",
      confirmDeleteAccountApply: "确认删除",
      confirmDeleteAccountNote: "将移除本地保存的登录会话，不会影响 Sub2API 站点上的账号和 API Key。",
      confirmDeleteAccountNoProviders: "当前无关联供应商卡片，仅清除本地登录记录。",
      confirmDisableSiteTitle: "确认禁用站点",
      confirmDisableSiteApply: "确认禁用",
      confirmDisableSiteNote: "禁用站点将删除以下关联的供应商卡片，但会保留站点配置与本地登录会话，重新启用后可直接恢复。",
      confirmDeleteHint: "删除卡片会移除该卡片的模型选择与路由设置，历史用量记录会保留。",
      confirmSaveSession: "同时保存本次登录，便于之后同步 Key 或切换模式。",
      confirmApplyConfigNote: "本次同步会将插件「供应商配置」中已修改的项写入现有原生卡片。",
      confirmAutoTopUpNote: (rate) => `已自动读取站点充值折扣 ${rate}，应用后将写入该站点供应商配置。`,
      changeCreated: "新增",
      changeUpdated: "更新",
      changeDeleted: "删除",
      changeCleared: "清空失效 Key",
      changeAccountAdded: "添加账号",
      changeAccountRemoved: "移除此账号（保留共享卡片）",
      affectedTitle: "以下配置仍引用旧供应商",
      affectedHint: "切换后请重新为这些配置选择模型。",
      affectedHintDelete: "删除后请重新为这些配置选择模型。",
      affectedHintDisable: "禁用后请重新为这些配置选择模型。",
      refAgent: "Agent",
      refGroup: "路由组",
      refProvider: "供应商",
      serviceErrorPrefix: "账号服务不可用：",
      expandAria: "展开或收起站点详情",
      globalNativeBtn: "供应商配置",
      autoSyncTitle: "定时同步",
      autoSyncHint: "Magpie 网关运行时，定期同步原生供应商的站点 Key。",
      autoSyncDefault: "默认启用",
      autoSyncInterval: "同步间隔（分钟）",
      autoSyncIntervalError: (max) => `请输入 1 到 ${max} 之间的整数分钟。`,
      autoSyncInherit: "继承默认",
      autoSyncOn: "开启",
      autoSyncOff: "关闭",
      autoSyncSaved: "定时同步设置已保存。",
      siteNativeBtn: "供应商配置",
      nativeConfigTip: "生成的供应商的默认配置",
      dragTip: "拖动调整站点顺序",
      globalNativeTitle: "供应商配置",
      siteNativeTitle: (n) => `供应商配置 · ${n}`,
      scopeGlobal: "全局默认",
      scopeSite: "站点覆盖",
      globalNativeSub: "生成的供应商的全局默认配置；非默认项会标记「已修改」（点击可恢复默认），单个站点可覆盖任意项。",
      siteNativeSub: "优先于全局配置；「已修改」表示沿用全局的非默认项，「站点」表示与全局不同（点击可恢复继承全局）。",
      nativeSaved: "供应商配置已保存，将应用于新建供应商。如需同步到已有卡片，请勾选「应用供应商配置」后同步，或在站点配置页点击「保存并应用」。",
      nativeDraftUpdated: "已暂存站点供应商配置，保存该站点后生效。",
      saveAndApply: "保存并应用",
      saveAndApplyTip: "保存站点供应商配置，并预览应用到当前已生成的原生卡片",
      nativeResetGlobal: "恢复默认",
      nativeResetSite: "恢复使用全局配置",
      modifiedBadge: "已修改",
      modifiedBadgeTip: "当前项已修改（非默认），点击恢复默认",
      globalInheritedModifiedTip: "当前项沿用全局配置（非默认），可在全局「供应商配置」中修改或恢复默认",
      siteOverrideBadge: "站点",
      siteOverrideTip: "当前项与全局配置不同，点击恢复继承全局",
      advToggle: "高级",
      secRouting: "路由",
      secModels: "模型",
      secLimits: "限额与费用",
      secConnection: "连接",
      edNameTemplate: "名称模板",
      edNameTemplatePh: "{site} · {group}",
      edNameTemplateHint: "自定义生成的原生供应商名称，空变量与多余分隔符会自动清理；点击下方变量可插入：",
      edNamePreviewGroup: "分组：",
      edNamePreviewSite: "合并：",
      edVarSite: "站点名",
      edVarGroup: "分组名",
      edVarRate: "倍率",
      edVarKey: "Key 名",
      edVarKeyId: "Key ID",
      edVarPlatform: "平台",
      edVarAccount: "账号",
      edModels: "模型",
      edModelAll: "全部模型",
      edModelList: "供应商列表",
      edModelBest: "同系列最新",
      edModelFree: "仅免费模型",
      edModelNone: "仅统计用量",
      edModelsHint: "全部模型：生成时自动拉取站点模型列表并默认全选（突破 24 个上限，且自动纳入新增模型）。",
      edUnlisted: "只通过路由分组使用",
      edUnlistedHint: "它的模型不出现在 Agent 的可选列表里；所在的路由分组仍会使用它们。",
      edRefreshEvery: "自动刷新模型",
      edRefreshManual: "仅手动",
      edRefresh6h: "每 6 小时",
      edRefresh1d: "每天",
      edRouting: "路由",
      edRouteSmart: "额度优先",
      edRouteOrder: "按顺序",
      edRouteDrain: "用完再换",
      edRouteRotate: "轮询",
      edRouteUsage: "最少使用",
      edRouteWeight: "按权重",
      edRouteFast: "速度优先",
      edSink: "被限流时",
      edSinkKeep: "保持原位",
      edSinkBack: "移至末尾",
      edAffinity: "会话保持",
      edAffAuto: "自动",
      edAffSession: "整个会话",
      edAffTurn: "单轮对话",
      edAffOff: "关闭",
      edAffStrict: "严格绑定",
      edRests: "暂停",
      edRestsTick: "额度用尽或限流时暂时跳过",
      edRestsHint: "取消勾选后，遇到 429 或额度不足不会让密钥进入冷却。",
      edErrors: "错误",
      edErrMagpie: "由 Magpie 处理",
      edErrPass: "原样透传",
      edStreaming: "流式输出",
      edStreamTick: "向供应商请求流式回复",
      edStreamHint: "取消勾选后向供应商请求非流式完整回复，再由 Magpie 流式返回给客户端。",
      edContexts: "上下文窗口",
      edContextsPh: "例如 128k · 或 gpt-5=1m，逗号分隔",
      edContextsHint: "留空则按供应商与 models.dev 默认值。",
      edCompaction: "压缩",
      edCompactionTick: "在此供应商上使用 Codex 原生压缩",
      edWebSearch: "联网搜索",
      edWebSearchTick: "由该供应商自行处理联网搜索",
      edCodexAsSent: "Codex 客户端",
      edCodexAsSentTick: "按 Codex 原始请求格式透传（减少特征校验失败）",
      edMaxConcurrency: "同时请求数",
      edMaxAccounts: "同时使用的账号数",
      edMaxRPM: "每分钟请求数",
      edMaxSessions: "同时会话数",
      edQueueLimit: "排队上限",
      edQueueWait: "排队等待（秒）",
      edFirstToken: "迟迟不出字（秒）",
      edNoLimit: "不限制",
      edNoBound: "无上限",
      edWaitForever: "一直等待",
      edDefault: "默认",
      edPriceRate: "价格倍率",
      edPriceRatePh: "1，按官方价",
      edPriceRateHint: "按官方价乘以此倍率统计费用；留空则自动读取站点分组倍率（分组写入供应商价格倍率，合并在未填充值折扣时按 Key 写入）。",
      edTopUpRate: "充值折扣",
      edTopUpRatePh: "例如 0.07（¥7 / $100）",
      edTopUpRateHint: "填写中转站 $1 的实际成本（如 ¥7 充 $100 填 0.07），Magpie 会自动读取 Sub2API 分组倍率并相乘计费。",
      edTopUpReadBtn: "从站点读取",
      edTopUpReading: "读取中…",
      edTopUpReadTip: "尝试读取站点内置支付的充值倍率（balance_recharge_multiplier）换算填入；发卡或无此接口时请手动填写",
      edTopUpReadOk: (mult, rate, cur) => `已读取站点充值倍率 ${mult}${cur ? ` (${cur})` : ""} → 换算每 $1 成本约 ${rate}（请按实际充值渠道核对后保存）。`,
      edTopUpReadFailed: "未能从站点读取充值折扣，请手动填写。",
      edRateReadHours: "读取倍率间隔",
      edRateReadHoursPh: "6（小时，1–168）",
      edCountFree: "对我免费",
      edCountFreeTick: "将其模型视为免费",
      edBilling: "计费方式",
      edBillingAuto: "自动",
      edBillingPlan: "套餐",
      edBillingPayg: "按量付费",
      edBalance: "余额查询",
      edBalancePathPh: "余额字段路径（留空自动识别）",
      edNoBalanceProbe: "关闭自动余额探测",
      edHeaders: "请求头",
      edAddHeader: "+ 添加请求头",
      edExtraBody: "额外请求体",
      edExtraBodyPh: '{"key": "value"}',
      edReplyHeaders: "透传响应头",
      edReplyHeadersPh: "X-Trace-Id, X-Foo",
      edPassHeaders: "透传请求头",
      edPassHeadersPh: "X-Tenant-Id",
      edProxy: "代理",
      edProxyFollow: "跟随全局",
      edProxyDirect: "直连",
      edProxyCustom: "自定义",
      edProxyPh: "http://127.0.0.1:7890",
      edAuthHeader: "密钥请求头",
      edAuthBoth: "两者都发",
      edUserAgent: "User-Agent",
      edUserAgentTick: "发送 Agent 自身的 User-Agent",
      edMasking: "脱敏",
      edMaskingTick: "原样发送请求（不脱敏）",
      edCert: "证书",
      edCertTick: "不校验证书",
      edHttp1: "HTTP 版本",
      edHttp1Tick: "仅使用 HTTP/1.1",
      edSocket: "WebSocket",
      edSockDefault: "默认",
      edSockAuto: "自动",
      edSockOn: "开启",
      edSockOff: "关闭",
      edCatalog: "目录",
      edCatalogPh: "models.dev ID，例如 openai, anthropic",
      errIntField: (label, min, max) => `${label}需为 ${min}–${max} 之间的整数`,
      errDecField: (label, max, dec) => `${label}需为 0–${max} 之间的数字（最多 ${dec} 位小数）`,
      errContexts: (part) => `上下文窗口格式无效：${part}`,
      errExtraBody: "额外请求体必须是有效的 JSON 对象",
      errProxyUrl: "请填写自定义代理地址，例如 http://127.0.0.1:7890",
    },
    en: {
      title: "Sub2API Sites",
      subtitle: "Click any site row to edit details, or switch provider modes and sign in inline.",
      add: "+ Add site",
      addBottom: "+ Add new site",
      save: "Save",
      saving: "Saving…",
      discard: "Discard",
      cancel: "Cancel",
      saved: "Site saved.",
      savedWithTopUpRate: (rate) => `Site saved; top-up rate auto-set to ${rate}.`,
      deletedSite: "Site removed.",
      reorderedSite: "Site order updated.",
      saveFailed: "Save failed: ",
      loadFailed: "Failed to load options: ",
      showJson: "Show JSON",
      hideJson: "Hide JSON",
      emptyTitle: "No Sub2API sites yet",
      emptyText: "Add a relay site URL to sign in and switch between plugin and native providers in one place.",
      emptyBtn: "+ Add first site",
      emptySignInBtn: "Sign in to a site",
      siteLabel: "Site URL",
      sitePlaceholder: "https://sub2api.example.com",
      nameLabel: "Display name (optional)",
      namePlaceholder: "Auto-fetched",
      nameAutoPlaceholder: (n) => `Auto: ${n}`,
      idLabel: "Custom ID (optional)",
      idPlaceholder: "Auto-generated",
      iconLabel: "Custom icon URL (optional)",
      iconPlaceholder: "Auto-fetched",
      up: "Move up",
      down: "Move down",
      remove: "Remove",
      confirmRemove: "Confirm remove",
      unnamed: "Untitled site",
      draft: "Unsaved",
      active: "Active",
      disabledTag: "Disabled",
      switchDisableTip: "Disable site (removes linked provider cards, keeps login session)",
      switchEnableTip: "Enable site",
      disabledSite: "Site disabled.",
      disableNeedsService: "Connect to the account service from Sub2API Sites in the sidebar before disabling the site.",
      enabledSite: "Site enabled.",
      siteDisabledHint: "This site is disabled and its providers have been removed. Re-enable to restore.",
      notLoggedIn: "Not signed in",
      count: (n) => `${n} / ${MAX_SITES} sites`,
      countDefault: "Default · 1 Sub2API provider",
      errSiteRequired: "Site URL is required",
      errUrl: "Enter a valid HTTPS root URL (HTTP allowed for localhost) without /v1 or /api/v1",
      errIcon: "Icon must be an https:// URL or data:image/ URI",
      errRateLimit: "Please wait a second before saving again.",
      accountsHeading: "Account",
      accountSignedIn: "Signed in",
      accountsEmpty: "No account signed in for this site",
      duplicateSiteBtn: "+ Add same site",
      duplicateSiteTip: "Each site supports at most 1 account; add another site entry with the same URL for multi-account",
      refreshBalance: "Refresh balance",
      refreshingBalance: "Refreshing…",
      refreshBalanceTip: "Fetch current wallet balances for all signed-in accounts",
      balanceLoading: "Balance…",
      balanceCheck: "Balance",
      balanceExpired: "Expired",
      balanceUnavailable: "Unavailable",
      balanceRefreshTip: "Account balance · Click to refresh",
      balanceExpiredTip: "Session expired · Click to re-enter credentials",
      balanceRetryTip: "Click to retry balance check",
      balanceRetryBtn: "Retry check",
      openKeysPageTip: "Open this site's API Keys page",
      openKeysFailed: "Unable to open browser automatically. Please visit: ",
      accountsSaveFirst: "Save the site URL to view or sign in accounts.",
      accountsConnecting: "Connecting to local account service…",
      accountsConnectBtn: "Connect to view accounts",
      accountsOpenSidebar: "Open Sub2API Sites from the sidebar to manage accounts and modes.",
      accountsExpired: "Local account session expired.",
      reconnect: "Reconnect",
      signInBtn: "Sign in",
      addAccountBtn: "+ Add account",
      signInOtherBtn: "Sign in to another site",
      methodPassword: "Email & password",
      methodToken: "Browser token",
      methodNewApi: "New API token",
      emailLabel: "Email",
      emailPlaceholder: "you@example.com",
      passwordLabel: "Password",
      passwordPlaceholder: "Account password",
      tokenLabel: "Browser token (JSON)",
      tokenPlaceholder: '{"auth_token":"...","refresh_token":"..."}',
      tokenHint: "After signing in on the site, run this in the F12 browser console and paste the output above (wrapping quotes are handled automatically). It also clears local browser login state so the browser will not consume the single-use refresh token handed to Magpie; this does not revoke the exported token and signing in again creates an independent session:",
      tokenSnippet: "(()=>{const a=localStorage.getItem('auth_token'),r=localStorage.getItem('refresh_token');if(!a||!r){console.warn('Login tokens not found; sign in to the site first.');return}const s=JSON.stringify({auth_token:a,refresh_token:r});['auth_token','refresh_token','token_expires_at','auth_user'].forEach(k=>localStorage.removeItem(k));console.info('Cleared local browser login state so it will not consume the single-use refresh token handed to Magpie. This does not revoke the exported token or affect Magpie; sign in again in the browser anytime to start an independent session.');return s})()",
      tokenCopy: "Copy",
      tokenCopied: "Copied",
      tokenInvalid: "Paste a JSON object containing both auth_token and refresh_token (single auth_token is not supported)",
      newApiTokenLabel: "New API access token",
      newApiTokenPlaceholder: "nap_...",
      newApiUserIdLabel: "User ID (optional for legacy tokens)",
      newApiUserIdPlaceholder: "Leave empty for nap_ tokens",
      newApiTokenHint: "Generate and copy an access token (e.g. nap_...) from New API Personal Settings. Only legacy non-nap_ access tokens require the numeric User ID (New-Api-User).",
      newApiTokenInvalid: "Enter a valid New API access token (e.g. nap_...)",
      newApiUserIdInvalid: "User ID must be a positive integer",
      modePlugin: "Plugin",
      modeGroup: "Native · Group",
      modeSite: "Native · Merged",
      modeFullPlugin: "Plugin provider",
      modeFullGroup: "Native · by group",
      modeFullSite: "Native · all keys",
      modeHintPlugin: "Uses plugin routing, automatic key sync, and daily check-in.",
      modeHintGroup: "Creates one native provider card per group so overlapping models stay separate.",
      modeHintSite: "Merges all keys into one native provider card managed directly by Magpie.",
      currentModePrefix: "Current: ",
      pruneLabel: "Delete native providers without usable keys",
      pruneTip: "When checked, Sync keys deletes native provider cards with no usable keys; otherwise clears expired keys and keeps card settings",
      applyConfigLabel: "Apply provider config",
      applyConfigTip: "When checked, Sync keys writes modified plugin provider config fields onto existing native cards; otherwise only keys, automatic rates, and unmodified names are synced, preserving manual edits in Magpie",
      actionSwitch: "Switch",
      actionSwitchTip: "Preview and switch this account's provider mode in Magpie",
      actionSync: "Sync keys",
      actionSyncTip: "Fetch the latest API keys and groups from the site and sync (syncs keys, automatic rates, and unmodified names by default, preserving manual card edits)",
      actionDeleteAccount: "Remove",
      actionDeleteAccountTip: "Remove this account and its Magpie providers (does not affect the remote account or API keys)",
      actionLoginPreview: "Sign in & preview",
      actionUpdateCredentials: "Update credentials",
      reauthHeading: "Session expired; re-enter credentials to restore (existing provider cards stay intact)",
      updatingCredentials: "Verifying and updating credentials…",
      updateCredentialsSuccess: "Credentials updated.",
      planning: "Reading keys and preparing preview…",
      planningDelete: "Checking linked providers…",
      planningDisable: "Checking providers to remove on disable…",
      applying: "Applying changes…",
      deletingAccount: "Removing account…",
      disablingSite: "Disabling site…",
      unchanged: "Your providers are already up to date.",
      applySuccess: "Changes applied. View results in Providers.",
      applySuccessWithTopUpRate: (rate) => `Changes applied; top-up rate auto-set to ${rate}.`,
      deleteAccountSuccess: "Account removed.",
      unmatchedTitle: "Other signed-in accounts",
      unmatchedHint: "Accounts not linked to a site row above (or extra accounts on the same URL).",
      confirmTitle: "Review provider changes",
      confirmApply: "Apply changes",
      confirmDeleteAccountTitle: "Remove account",
      confirmDeleteAccountApply: "Remove account",
      confirmDeleteAccountNote: "Removes the saved local session without affecting your remote Sub2API account or API keys.",
      confirmDeleteAccountNoProviders: "No linked provider cards remain; only the local login record will be removed.",
      confirmDisableSiteTitle: "Disable site",
      confirmDisableSiteApply: "Disable site",
      confirmDisableSiteNote: "Disabling this site removes the provider cards below while keeping your site config and local session so you can restore them later.",
      confirmDeleteHint: "Removing a card clears its model picks and routing rules. Usage history is preserved.",
      confirmSaveSession: "This sign-in will be saved for future syncs and mode switches.",
      confirmApplyConfigNote: "Modified plugin provider config fields will also be applied to existing native cards.",
      confirmAutoTopUpNote: (rate) => `Auto-read site top-up rate ${rate}; it will be saved to this site's provider config.`,
      changeCreated: "Add",
      changeUpdated: "Update",
      changeDeleted: "Delete",
      changeCleared: "Clear unusable keys",
      changeAccountAdded: "Add account",
      changeAccountRemoved: "Remove this account (keep shared card)",
      affectedTitle: "Still referencing old providers",
      affectedHint: "Choose new models for these configurations after switching.",
      affectedHintDelete: "Choose new models for these configurations after removal.",
      affectedHintDisable: "Choose new models for these configurations after disabling.",
      refAgent: "Agent",
      refGroup: "Routing group",
      refProvider: "Provider",
      serviceErrorPrefix: "Account service unavailable: ",
      expandAria: "Expand or collapse site details",
      globalNativeBtn: "Provider config",
      autoSyncTitle: "Scheduled sync",
      autoSyncHint: "Sync site keys for native providers while the Magpie gateway runs.",
      autoSyncDefault: "Enable by default",
      autoSyncInterval: "Sync interval (minutes)",
      autoSyncIntervalError: (max) => `Enter a whole number of minutes from 1 to ${max}.`,
      autoSyncInherit: "Use default",
      autoSyncOn: "On",
      autoSyncOff: "Off",
      autoSyncSaved: "Scheduled sync settings saved.",
      siteNativeBtn: "Provider config",
      nativeConfigTip: "Default configuration for generated providers",
      dragTip: "Drag to reorder sites",
      globalNativeTitle: "Provider config",
      siteNativeTitle: (n) => `Provider config · ${n}`,
      scopeGlobal: "Global default",
      scopeSite: "Site override",
      globalNativeSub: "Global defaults for generated native providers; non-default fields show a Modified badge (click to reset). Sites can override any field.",
      siteNativeSub: "Overrides global defaults; Modified marks inherited non-default global fields, and Site marks fields differing from global (click to inherit).",
      nativeSaved: "Provider config saved for new providers. To update existing cards, check 'Apply provider config' before syncing or use 'Save & apply' in site config.",
      nativeDraftUpdated: "Site provider config staged; save this site to persist.",
      saveAndApply: "Save & apply",
      saveAndApplyTip: "Save site provider config and preview applying it to existing native cards",
      nativeResetGlobal: "Restore defaults",
      nativeResetSite: "Use global defaults",
      modifiedBadge: "Modified",
      modifiedBadgeTip: "Modified from built-in default — click to restore default",
      globalInheritedModifiedTip: "Inherited non-default value from global config",
      siteOverrideBadge: "Site",
      siteOverrideTip: "Differs from global config — click to inherit from global",
      advToggle: "Advanced",
      secRouting: "Routing",
      secModels: "Models",
      secLimits: "Limits and cost",
      secConnection: "Connection",
      edNameTemplate: "Name template",
      edNameTemplatePh: "{site} · {group}",
      edNameTemplateHint: "Customize generated native provider names; empty variables and extra separators are cleaned automatically. Click a variable to insert:",
      edNamePreviewGroup: "Group: ",
      edNamePreviewSite: "Merged: ",
      edVarSite: "Site",
      edVarGroup: "Group",
      edVarRate: "Rate",
      edVarKey: "Key name",
      edVarKeyId: "Key ID",
      edVarPlatform: "Platform",
      edVarAccount: "Account",
      edModels: "Models",
      edModelAll: "All models",
      edModelList: "Vendor's list",
      edModelBest: "Best in family",
      edModelFree: "Free only",
      edModelNone: "Usage only",
      edModelsHint: "All models: fetches the group/site model list and selects every chat model by default (no 24-model cap).",
      edUnlisted: "Only through routing groups",
      edUnlistedHint: "Its models leave the list agents pick from; the routing groups they are in still use them.",
      edRefreshEvery: "Auto refresh",
      edRefreshManual: "Manual",
      edRefresh6h: "Every 6h",
      edRefresh1d: "Daily",
      edRouting: "Routing",
      edRouteSmart: "Quota first",
      edRouteOrder: "In order",
      edRouteDrain: "Until used up",
      edRouteRotate: "In turn",
      edRouteUsage: "Least used",
      edRouteWeight: "By weight",
      edRouteFast: "Speed first",
      edSink: "Rate limited",
      edSinkKeep: "Keeps place",
      edSinkBack: "Goes to back",
      edAffinity: "Stays",
      edAffAuto: "Auto",
      edAffSession: "Session",
      edAffTurn: "Within turn",
      edAffOff: "Off",
      edAffStrict: "Strict",
      edRests: "Rests",
      edRestsTick: "Set it aside when out of quota or rate limited",
      edRestsHint: "Off: a 429 or out-of-quota refusal rests nothing.",
      edErrors: "Errors",
      edErrMagpie: "Magpie handles",
      edErrPass: "Pass through",
      edStreaming: "Streaming",
      edStreamTick: "Ask the provider to stream replies",
      edStreamHint: "Off: requests full non-streamed replies and streams them to the agent.",
      edContexts: "Context window",
      edContextsPh: "e.g. 128k · or gpt-5=1m, comma separated",
      edContextsHint: "Empty leaves it to the vendor and models.dev.",
      edCompaction: "Compaction",
      edCompactionTick: "Codex compacts on this provider",
      edWebSearch: "Web search",
      edWebSearchTick: "Searches the web by itself",
      edCodexAsSent: "Codex client",
      edCodexAsSentTick: "Forward Codex Responses requests as sent",
      edMaxConcurrency: "Requests at once",
      edMaxAccounts: "Accounts at once",
      edMaxRPM: "Requests per minute",
      edMaxSessions: "Sessions at once",
      edQueueLimit: "Queue size",
      edQueueWait: "Queue wait (s)",
      edFirstToken: "Slow to start (s)",
      edNoLimit: "No limit",
      edNoBound: "No bound",
      edWaitForever: "Wait as needed",
      edDefault: "Default",
      edPriceRate: "Price rate",
      edPriceRatePh: "1, official price",
      edPriceRateHint: "Multiplies official list prices; leave empty to auto-fill from the relay's group rate multipliers.",
      edTopUpRate: "Top-up rate",
      edTopUpRatePh: "e.g. 0.07 (¥7 per $100)",
      edTopUpRateHint: "Cost per relay dollar; Magpie reads each Sub2API key's group rate and multiplies them.",
      edTopUpReadBtn: "Read from site",
      edTopUpReading: "Reading…",
      edTopUpReadTip: "Probe the site's built-in payment settings for balance_recharge_multiplier; enter manually if unsupported",
      edTopUpReadOk: (mult, rate, cur) => `Read site recharge multiplier ${mult}${cur ? ` (${cur})` : ""} → ~${rate} per $1 (verify against your actual top-up cost before saving).`,
      edTopUpReadFailed: "Could not read top-up rate from this site; please enter manually.",
      edRateReadHours: "Read rates every",
      edRateReadHoursPh: "6 (hours, 1–168)",
      edCountFree: "Free for me",
      edCountFreeTick: "Count its models as free",
      edBilling: "Billing",
      edBillingAuto: "Auto",
      edBillingPlan: "Plan",
      edBillingPayg: "Pay as you go",
      edBalance: "Balance",
      edBalancePathPh: "Balance field path (auto if empty)",
      edNoBalanceProbe: "Disable automatic balance probe",
      edHeaders: "Headers",
      edAddHeader: "+ Add header",
      edExtraBody: "Extra body",
      edExtraBodyPh: '{"key": "value"}',
      edReplyHeaders: "Reply headers",
      edReplyHeadersPh: "X-Trace-Id, X-Foo",
      edPassHeaders: "Request headers to pass",
      edPassHeadersPh: "X-Tenant-Id",
      edProxy: "Proxy",
      edProxyFollow: "Global",
      edProxyDirect: "Direct",
      edProxyCustom: "Custom",
      edProxyPh: "http://127.0.0.1:7890",
      edAuthHeader: "Key header",
      edAuthBoth: "Both",
      edUserAgent: "User-Agent",
      edUserAgentTick: "Send the agent's own User-Agent",
      edMasking: "Masking",
      edMaskingTick: "Send requests unmasked",
      edCert: "Certificate",
      edCertTick: "Don't check its certificate",
      edHttp1: "HTTP version",
      edHttp1Tick: "Use HTTP/1.1 only",
      edSocket: "WebSocket",
      edSockDefault: "Default",
      edSockAuto: "Auto",
      edSockOn: "On",
      edSockOff: "Off",
      edCatalog: "Catalog",
      edCatalogPh: "models.dev ids, e.g. openai, anthropic",
      errIntField: (label, min, max) => `${label} must be an integer between ${min} and ${max}`,
      errDecField: (label, max, dec) => `${label} must be between 0 and ${max} (at most ${dec} decimals)`,
      errContexts: (part) => `Invalid context window entry: ${part}`,
      errExtraBody: "Extra body must be a valid JSON object",
      errProxyUrl: "Enter a custom proxy URL, e.g. http://127.0.0.1:7890",
    },
  };

  let nextRowKey = 1;

  function isObject(v) {
    return v !== null && typeof v === "object" && !Array.isArray(v);
  }

  function isLoopback(host) {
    const h = String(host || "").toLowerCase();
    return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
  }

  function validateSiteUrl(raw) {
    const text = String(raw || "").trim();
    if (!text) return { ok: true, normalized: "" };
    if (text.length > 2048 || /[\u0000-\u0020\u007f\\?#]/.test(text)) return { ok: false, normalized: "" };
    const schemeSep = text.indexOf("://");
    if (schemeSep < 1) return { ok: false, normalized: "" };
    const afterScheme = text.slice(schemeSep + 3);
    const pathStart = afterScheme.indexOf("/");
    const authority = pathStart >= 0 ? afterScheme.slice(0, pathStart) : afterScheme;
    const rawPath = pathStart >= 0 ? afterScheme.slice(pathStart) : "";
    if (authority.includes("@")) return { ok: false, normalized: "" };
    if (rawPath.includes("//") || rawPath.includes("%")) return { ok: false, normalized: "" };
    if (rawPath.split("/").some((seg) => seg === "." || seg === "..")) return { ok: false, normalized: "" };
    let parsed;
    try { parsed = new URL(text); } catch { return { ok: false, normalized: "" }; }
    if (parsed.username || parsed.password) return { ok: false, normalized: "" };
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback(parsed.hostname))) {
      return { ok: false, normalized: "" };
    }
    const p = (parsed.pathname === "/" ? "" : parsed.pathname).replace(/\/+$/, "");
    if (/(?:^|\/)(?:api\/)?v1$/i.test(p)) return { ok: false, normalized: "" };
    return { ok: true, normalized: parsed.origin + p };
  }

  function validateIconUrl(raw) {
    const text = String(raw || "").trim();
    if (!text) return true;
    if (text.length > 384 * 1024) return false;
    return /^(?:https:\/\/|data:image\/)/i.test(text);
  }

  function stripWrappingQuotes(text) {
    let v = String(text || "").trim();
    while (v.length >= 2 && (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'")) ||
      (v.startsWith("`") && v.endsWith("`")) ||
      (v.startsWith("\u2018") && v.endsWith("\u2019")) ||
      (v.startsWith("\u201c") && v.endsWith("\u201d"))
    )) {
      v = v.slice(1, -1).trim();
    }
    return v;
  }

  function validateBrowserTokenJson(raw) {
    const text = String(raw || "").trim();
    if (!text || text.length > 16384) return false;
    const tryParseObj = (cand) => {
      const s = String(cand || "").trim();
      if (s.startsWith("{") && s.endsWith("}")) {
        try {
          const parsed = JSON.parse(s);
          if (isObject(parsed)) return parsed;
        } catch {}
        if (s.includes('\\"')) {
          try {
            const parsed = JSON.parse(s.replace(/\\"/g, '"').replace(/\\'/g, "'").replace(/\\\\/g, "\\"));
            if (isObject(parsed)) return parsed;
          } catch {}
        }
      }
      if (s.startsWith('"') && s.endsWith('"')) {
        try {
          const decoded = JSON.parse(s);
          if (typeof decoded === "string") return tryParseObj(decoded);
        } catch {}
      }
      return null;
    };
    const cands = [text];
    const unquoted = stripWrappingQuotes(text);
    if (unquoted && unquoted !== text) cands.push(unquoted);
    for (const c of cands) {
      const obj = tryParseObj(c);
      if (!obj) continue;
      const src = isObject(obj.data) && !obj.access_token && !obj.auth_token && !obj.accessToken && !obj.token && !obj.refresh_token && !obj.refreshToken
        ? obj.data
        : obj;
      const clean = (v) => {
        if (typeof v !== "string") return "";
        const s = stripWrappingQuotes(v).replace(/^authorization\s*:\s*/i, "").replace(/^bearer\s+/i, "").trim();
        return s && !/^(?:null|undefined)$/i.test(s) && !/[\s\u0000-\u001f\u007f]/.test(s) ? s : "";
      };
      const at = clean(src.access_token ?? src.auth_token ?? src.accessToken ?? src.token);
      const rt = clean(src.refresh_token ?? src.refreshToken);
      if (at && rt) return true;
    }
    return false;
  }

  function validateNewApiTokenInput(raw) {
    const text = String(raw || "").trim();
    if (!text || text.length > 8192) return false;
    const clean = (v) => {
      if (typeof v !== "string") return "";
      const s = stripWrappingQuotes(v).replace(/^authorization\s*:\s*/i, "").replace(/^bearer\s+/i, "").trim();
      return s && !/^(?:null|undefined)$/i.test(s) && !/[\s\u0000-\u001f\u007f]/.test(s) ? s : "";
    };
    const unquoted = stripWrappingQuotes(text);
    for (const c of unquoted && unquoted !== text ? [text, unquoted] : [text]) {
      if (c.startsWith("{") && c.endsWith("}")) {
        try {
          const obj = JSON.parse(c);
          if (isObject(obj)) {
            const src = isObject(obj.data) && !obj.access_token && !obj.token && !obj.accessToken && !obj.key ? obj.data : obj;
            return Boolean(clean(src.access_token ?? src.token ?? src.accessToken ?? src.key));
          }
        } catch {}
        return false;
      }
    }
    return Boolean(clean(text));
  }

  function validateNewApiUserId(raw) {
    const text = String(raw ?? "").trim();
    if (!text) return true;
    return /^[1-9]\d{0,14}$/.test(text);
  }

  const DEFAULT_NAME_TEMPLATE = "{site} · {group}";

  const BUILTIN_NATIVE_DEFAULTS = Object.freeze({
    nameTemplate: DEFAULT_NAME_TEMPLATE,
    modelSelection: "all",
    unlisted: true,
  });

  const NATIVE_FIELD_DEFAULTS = Object.freeze({
    nameTemplate: DEFAULT_NAME_TEMPLATE,
    modelSelection: "all",
    unlisted: true,
    refreshEvery: "",
    catalog: "",
    routing: "",
    sink: false,
    affinity: "",
    limitRestOff: false,
    passErrors: false,
    streamOff: false,
    contexts: "",
    nativeCompaction: false,
    searches: false,
    codexAsSent: false,
    maxConcurrency: null,
    maxAccounts: null,
    maxRPM: null,
    maxSessions: null,
    queueLimit: null,
    queueWait: null,
    firstToken: null,
    priceRate: null,
    topUpRate: null,
    rateReadHours: null,
    countFree: false,
    billing: "",
    noBalanceProbe: false,
    balanceMethod: "",
    balancePath: "",
    headers: {},
    extraBody: null,
    replyHeaders: [],
    passHeaders: [],
    proxy: "",
    authHeader: "",
    magpieUserAgent: false,
    unredacted: false,
    insecureTLS: false,
    http1: false,
    socket: "",
  });

  const NATIVE_ADVANCED_KEYS = new Set(
    Object.keys(NATIVE_FIELD_DEFAULTS).filter((k) => !["nameTemplate", "modelSelection", "unlisted", "refreshEvery"].includes(k)),
  );

  function renderNameTemplate(template, vars = {}) {
    const raw = typeof template === "string" && template.trim() ? template.trim() : DEFAULT_NAME_TEMPLATE;
    const lookup = {
      site: String(vars.site ?? "").trim(),
      group: String(vars.group ?? "").trim(),
      rate: String(vars.rate ?? "").trim(),
      key: String(vars.key ?? "").trim(),
      keyid: vars.keyId != null && vars.keyId !== "" ? String(vars.keyId).trim() : "",
      groupid: vars.groupId != null && vars.groupId !== "" ? String(vars.groupId).trim() : "",
      platform: String(vars.platform ?? "").trim(),
      account: String(vars.account ?? "").trim(),
    };
    const allowed = new Set(Object.keys(lookup));
    const E = "\u0000";
    let out = raw.replace(/\{([a-zA-Z]+)\}/g, (match, name) => {
      const k = name.toLowerCase();
      if (!allowed.has(k)) return match;
      return lookup[k] || E;
    });
    for (let pass = 0; pass < 8; pass++) {
      const prev = out;
      out = out.replace(/([(\[（【{])\s*[\u0000\s·|/\-—_,，:：]*\u0000[\u0000\s·|/\-—_,，:：]*([)\]）】}])/g, E);
      out = out.replace(/\u0000(?:\s*[·|/\-—_,，:：]+\s*|\s+)\u0000/g, E);
      out = out.replace(/\s*[·|/\-—_,，:：]+\s*\u0000/g, E);
      out = out.replace(/^\s*\u0000\s*[·|/\-—_,，:：]+\s*/g, "");
      if (out === prev) break;
    }
    out = out.replace(/\u0000+/g, " ").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
    return out || lookup.site || "Sub2API";
  }

  function parseContextsText(text) {
    if (typeof text !== "string" || !text.trim()) return { map: {} };
    const map = {};
    for (const part of text.split(/[,，\n]/).map((x) => x.trim()).filter(Boolean)) {
      const i = part.lastIndexOf("=");
      const id = i < 0 ? "*" : part.slice(0, i).trim();
      const raw = (i < 0 ? part : part.slice(i + 1)).trim().toLowerCase().replace(/_/g, "");
      const m = /^(\d+(?:\.\d+)?)([km]?)$/.exec(raw);
      if (!m || !id) return { error: part };
      const n = Math.round(parseFloat(m[1]) * (m[2] === "m" ? 1e6 : m[2] === "k" ? 1e3 : 1));
      if (n > 0) map[id] = n;
    }
    return { map };
  }

  function sanitizeNativeConfig(raw) {
    if (!isObject(raw)) return {};
    const out = {};
    const bools = [
      "unlisted", "sink", "limitRestOff", "passErrors", "streamOff", "nativeCompaction",
      "searches", "codexAsSent", "countFree", "noBalanceProbe", "magpieUserAgent",
      "unredacted", "insecureTLS", "http1",
    ];
    for (const f of bools) {
      if (Object.prototype.hasOwnProperty.call(raw, f) && typeof raw[f] === "boolean") out[f] = raw[f];
    }
    const enums = {
      modelSelection: new Set(["all", "list", "best", "free", "none"]),
      routing: new Set(["", "order", "drain", "pace-drain", "rotate", "usage", "pace", "weight", "free", "fast"]),
      affinity: new Set(["", "session", "turn", "off", "strict"]),
      billing: new Set(["", "plan", "payg"]),
      authHeader: new Set(["", "x-api-key", "bearer"]),
      socket: new Set(["", "auto", "on", "off"]),
      balanceMethod: new Set(["", "POST"]),
      refreshEvery: new Set(["", "6h", "1d"]),
    };
    for (const [f, allowed] of Object.entries(enums)) {
      if (Object.prototype.hasOwnProperty.call(raw, f) && typeof raw[f] === "string" && allowed.has(raw[f])) {
        out[f] = raw[f];
      }
    }
    const ints = {
      maxConcurrency: [0, 1000], maxAccounts: [0, 1000], maxRPM: [0, 10000],
      maxSessions: [0, 1000], queueLimit: [0, 10000], queueWait: [0, 3600],
      firstToken: [0, 600], rateReadHours: [1, 168],
    };
    for (const [f, [min, max]] of Object.entries(ints)) {
      if (!Object.prototype.hasOwnProperty.call(raw, f)) continue;
      const v = raw[f];
      if (v === null || v === "") { out[f] = null; continue; }
      const n = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v.trim()) : NaN;
      if (Number.isInteger(n) && n >= min && n <= max) out[f] = n;
    }
    const decs = { priceRate: [0, 1000, 3], topUpRate: [0, 1000, 4] };
    for (const [f, [min, max, d]] of Object.entries(decs)) {
      if (!Object.prototype.hasOwnProperty.call(raw, f)) continue;
      const v = raw[f];
      if (v === null || v === "") { out[f] = null; continue; }
      const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v.trim()) : NaN;
      if (Number.isFinite(n) && n >= min && n <= max && Math.abs(n * 10 ** d - Math.round(n * 10 ** d)) <= 1e-6) {
        out[f] = Number(n.toFixed(d));
      }
    }
    // Preserve the former value for resetting cards that predate rate tracking.
    if (!Object.prototype.hasOwnProperty.call(out, "topUpRate") &&
        typeof raw.resetTopUpRate === "number" && raw.resetTopUpRate > 0 && raw.resetTopUpRate <= 1000) {
      out.resetTopUpRate = raw.resetTopUpRate;
    }
    for (const f of ["nameTemplate", "contexts", "proxy", "balancePath", "catalog"]) {
      if (!Object.prototype.hasOwnProperty.call(raw, f) || typeof raw[f] !== "string") continue;
      const clean = raw[f].replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 512);
      if (f === "contexts" && clean && parseContextsText(clean).error) continue;
      out[f] = clean;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "headers") && (raw.headers === null || isObject(raw.headers))) {
      const h = {};
      if (raw.headers) {
        const seen = new Map();
        for (const [k, v] of Object.entries(raw.headers)) {
          if (typeof k !== "string" || typeof v !== "string") continue;
          const name = k.replace(/[\u0000-\u001f\u007f]+/g, "").trim().slice(0, 120);
          const val = v.replace(/[\u0000-\u001f\u007f]+/g, "").trim().slice(0, 1024);
          if (!name || !val) continue;
          const lower = name.toLowerCase();
          if (seen.has(lower)) delete h[seen.get(lower)];
          seen.set(lower, name);
          h[name] = val;
        }
      }
      out.headers = h;
    }
    if (Object.prototype.hasOwnProperty.call(raw, "extraBody")) {
      const v = raw.extraBody;
      if (v === null || v === "") out.extraBody = null;
      else if (isObject(v)) out.extraBody = Object.keys(v).length ? JSON.parse(JSON.stringify(v)) : null;
    }
    for (const f of ["replyHeaders", "passHeaders"]) {
      if (!Object.prototype.hasOwnProperty.call(raw, f)) continue;
      const list = Array.isArray(raw[f]) ? raw[f] : typeof raw[f] === "string" ? raw[f].split(/[,，\n]/) : null;
      if (!list) continue;
      const clean = [];
      const seen = new Set();
      for (const item of list) {
        if (typeof item !== "string") continue;
        const s = item.replace(/[\u0000-\u001f\u007f]+/g, "").trim().slice(0, 120);
        if (!s || seen.has(s.toLowerCase())) continue;
        seen.add(s.toLowerCase());
        clean.push(s);
      }
      out[f] = clean;
    }
    return out;
  }

  const NATIVE_INT_FIELDS = new Set([
    "maxConcurrency", "maxAccounts", "maxRPM", "maxSessions",
    "queueLimit", "queueWait", "firstToken", "rateReadHours",
  ]);
  const NATIVE_DEC_FIELDS = { priceRate: 3, topUpRate: 4 };
  const NATIVE_STRING_LIST_FIELDS = new Set(["replyHeaders", "passHeaders"]);

  function canonicalJson(val) {
    if (Array.isArray(val)) return `[${val.map(canonicalJson).join(",")}]`;
    if (isObject(val)) {
      const entries = Object.keys(val).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(val[k])}`);
      return `{${entries.join(",")}}`;
    }
    return JSON.stringify(val);
  }

  function normalizeNativeFieldValue(field, value) {
    if (field === "nameTemplate") {
      return typeof value === "string" && value.trim() ? value.trim() : DEFAULT_NAME_TEMPLATE;
    }
    if (field === "modelSelection") {
      return typeof value === "string" && value.trim() ? value.trim() : NATIVE_FIELD_DEFAULTS.modelSelection;
    }
    if (typeof NATIVE_FIELD_DEFAULTS[field] === "boolean") {
      return typeof value === "boolean" ? value : NATIVE_FIELD_DEFAULTS[field];
    }
    if (NATIVE_INT_FIELDS.has(field)) {
      if (value === null || value === undefined || value === "") return null;
      const s = typeof value === "number" ? String(value) : String(value).trim();
      if (!s) return null;
      const n = Number(s);
      return Number.isFinite(n) ? n : s;
    }
    if (field in NATIVE_DEC_FIELDS) {
      if (value === null || value === undefined || value === "") return null;
      const s = typeof value === "number" ? String(value) : String(value).trim();
      if (!s) return null;
      const n = Number(s);
      if (!Number.isFinite(n)) return s;
      const dec = NATIVE_DEC_FIELDS[field];
      return Math.abs(n * 10 ** dec - Math.round(n * 10 ** dec)) <= 1e-6 ? Number(n.toFixed(dec)) : n;
    }
    if (field === "headers") {
      const pairs = Array.isArray(value) ? value : (isObject(value) ? Object.entries(value) : []);
      const out = {};
      const seen = new Map();
      for (const pair of pairs) {
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const name = String(pair[0] || "").replace(/[\u0000-\u001f\u007f]+/g, "").trim().slice(0, 120);
        const val = String(pair[1] || "").replace(/[\u0000-\u001f\u007f]+/g, "").trim().slice(0, 1024);
        if (!name || !val) continue;
        const lower = name.toLowerCase();
        if (seen.has(lower)) delete out[seen.get(lower)];
        seen.set(lower, name);
        out[name] = val;
      }
      return out;
    }
    if (field === "extraBody") {
      if (value === null || value === undefined || value === "") return null;
      if (typeof value === "string") {
        const clean = value.trim();
        if (!clean) return null;
        try {
          const parsed = JSON.parse(clean);
          if (isObject(parsed)) return Object.keys(parsed).length ? parsed : null;
          return clean;
        } catch {
          return clean;
        }
      }
      if (isObject(value)) return Object.keys(value).length ? value : null;
      return null;
    }
    if (NATIVE_STRING_LIST_FIELDS.has(field)) {
      const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,，\n]/) : [];
      const out = [];
      const seen = new Set();
      for (const item of list) {
        if (typeof item !== "string") continue;
        const s = item.replace(/[\u0000-\u001f\u007f]+/g, "").trim().slice(0, 120);
        if (!s || seen.has(s.toLowerCase())) continue;
        seen.add(s.toLowerCase());
        out.push(s);
      }
      return out;
    }
    return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim() : "";
  }

  function nativeFieldValueEqual(field, a, b) {
    return canonicalJson(normalizeNativeFieldValue(field, a)) === canonicalJson(normalizeNativeFieldValue(field, b));
  }

  function nativeFieldBadgeStatus(field, currentValue, { scope = "global", globalConfig = null } = {}) {
    const defVal = NATIVE_FIELD_DEFAULTS[field];
    const cleanGlobal = sanitizeNativeConfig(globalConfig);
    const effectiveGlobal = Object.prototype.hasOwnProperty.call(cleanGlobal, field) ? cleanGlobal[field] : defVal;
    if (scope === "site") {
      if (!nativeFieldValueEqual(field, currentValue, effectiveGlobal)) return "site";
      return nativeFieldValueEqual(field, effectiveGlobal, defVal) ? "" : "modified";
    }
    return nativeFieldValueEqual(field, currentValue, defVal) ? "" : "modified";
  }

  function countNativeFieldStatuses(config, { scope = "global", globalConfig = null, keys = null } = {}) {
    const clean = sanitizeNativeConfig(config);
    const cleanGlobal = sanitizeNativeConfig(globalConfig);
    const targetKeys = keys || Object.keys(NATIVE_FIELD_DEFAULTS);
    let siteCount = 0;
    let modifiedCount = 0;
    for (const field of targetKeys) {
      let current;
      if (Object.prototype.hasOwnProperty.call(clean, field)) {
        current = clean[field];
      } else if (scope === "site" && Object.prototype.hasOwnProperty.call(cleanGlobal, field)) {
        current = cleanGlobal[field];
      } else {
        current = NATIVE_FIELD_DEFAULTS[field];
      }
      const status = nativeFieldBadgeStatus(field, current, { scope, globalConfig: cleanGlobal });
      if (status === "site") siteCount++;
      else if (status === "modified") modifiedCount++;
    }
    return { siteCount, modifiedCount };
  }

  function countNativeOverrides(cfg) {
    return Object.keys(sanitizeNativeConfig(cfg)).length;
  }

  function nativeValuesEqual(a, b) {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  }

  /** Read an explicit sync setting, including settings saved under the old native defaults. */
  function configuredAutoSync(source) {
    if (typeof source?.autoSyncKeys === "boolean") return source.autoSyncKeys;
    const previous = source?.nativeDefaults?.autoSyncKeys;
    return typeof previous === "boolean" ? previous : undefined;
  }

  /** Check a whole-minute interval against the runtime timer's range. */
  function validAutoSyncInterval(minutes) {
    return Number.isInteger(minutes) && minutes >= 1 && minutes <= NATIVE_SYNC_MAX_MINUTES;
  }

  function normalizeRowSnapshot(row) {
    const siteCheck = validateSiteUrl(row.site);
    return {
      id: String(row.id || "").trim(),
      name: String(row.name || "").trim(),
      site: siteCheck.ok ? siteCheck.normalized : String(row.site || "").trim(),
      icon: String(row.icon || "").trim(),
      autoIcon: row.autoIcon !== false,
      disabled: Boolean(row.disabled),
      autoReadTopUpRate: row.autoReadTopUpRate !== false,
      autoSyncKeys: row.autoSyncKeys,
      nativeDefaults: sanitizeNativeConfig(row.nativeDefaults),
    };
  }

  function isRowDirty(row) {
    if (!row) return false;
    if (row.isDraft || !row._saved) return true;
    const cur = normalizeRowSnapshot(row);
    const prev = row._saved;
    return (
      cur.id !== prev.id ||
      cur.name !== prev.name ||
      cur.site !== prev.site ||
      cur.icon !== prev.icon ||
      cur.autoIcon !== prev.autoIcon ||
      cur.disabled !== prev.disabled ||
      cur.autoReadTopUpRate !== prev.autoReadTopUpRate ||
      !nativeValuesEqual(cur.nativeDefaults, prev.nativeDefaults)
    );
  }

  function computeProviderIds(rows) {
    const used = new Set();
    return rows.map((row, idx) => {
      const rawId = row.reuseDefault ? DEFAULT_ID : String(row.id || "").trim();
      let host = "";
      const urlCheck = validateSiteUrl(row.site);
      if (urlCheck.ok && urlCheck.normalized) {
        try { host = new URL(urlCheck.normalized).host; } catch {}
      }
      const source = rawId || String(row.name || "").trim() || host;
      let slug = source.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/-+/g, "-").replace(/^[-_]+|[-_]+$/g, "");
      if (slug === DEFAULT_ID) {
        if (!used.has(DEFAULT_ID)) {
          used.add(DEFAULT_ID);
          return DEFAULT_ID;
        }
        slug = "";
      }
      if (slug.startsWith(`${DEFAULT_ID}-`)) slug = slug.slice(DEFAULT_ID.length + 1);
      if (!slug || !/^[a-z0-9]/.test(slug)) slug = `site-${idx + 1}`;
      const base = `${DEFAULT_ID}-${slug}`.slice(0, 48).replace(/[-_]+$/, "") || `${DEFAULT_ID}-site-${idx + 1}`;
      let candidate = base;
      for (let n = 2; used.has(candidate); n++) {
        const suffix = `-${n}`;
        candidate = `${base.slice(0, 48 - suffix.length)}${suffix}`;
      }
      used.add(candidate);
      return candidate;
    });
  }

  function makeRow({
    id = "", name = "", site = "", icon = "", autoIcon = true, disabled = false,
    nativeDefaults = {}, autoReadTopUpRate = true, autoSyncKeys, isDraft = false,
  }) {
    const row = {
      _key: "r" + (nextRowKey++),
      id,
      name,
      site,
      icon,
      autoIcon: autoIcon !== false,
      disabled: Boolean(disabled),
      autoReadTopUpRate: autoReadTopUpRate !== false,
      autoSyncKeys,
      nativeDefaults: sanitizeNativeConfig(nativeDefaults),
      isDraft,
      open: isDraft,
      confirmDelete: false,
      _saved: null,
    };
    if (!isDraft) {
      row._saved = normalizeRowSnapshot(row);
    }
    return row;
  }

  function optionsToRows(options) {
    const opts = isObject(options) ? options : {};
    const rows = [];
    const topName = typeof opts.name === "string" ? opts.name.trim() : "";
    const topSite = typeof opts.site === "string" ? opts.site.trim() : "";
    const topIcon = typeof opts.icon === "string" ? opts.icon.trim() : "";
    if (topName || topSite || topIcon) {
      rows.push(makeRow({
        id: DEFAULT_ID,
        name: topName || "Sub2API",
        site: topSite,
        icon: topIcon,
        autoIcon: opts.autoIcon !== false,
        disabled: opts.disabled === true,
      }));
    }
    if (Array.isArray(opts.sites)) {
      let hasDefault = rows.some((r) => r.id === DEFAULT_ID);
      for (const item of opts.sites) {
        if (!isObject(item) || rows.length >= MAX_SITES) continue;
        const id = typeof item.id === "string" ? item.id.trim() : "";
        const name = typeof item.name === "string" ? item.name.trim() : "";
        const site = typeof item.site === "string" ? item.site.trim() : "";
        const icon = typeof item.icon === "string" ? item.icon.trim() : "";
        if (!id && !name && !site) continue;
        const isDef = id.toLowerCase() === DEFAULT_ID && !hasDefault;
        if (isDef) hasDefault = true;
        rows.push(makeRow({
          id: isDef ? DEFAULT_ID : id.replace(/^sub2api-/i, ""),
          name,
          site,
          icon,
          autoIcon: item.autoIcon !== false,
          disabled: item.disabled === true,
          autoReadTopUpRate: item.autoReadTopUpRate,
          autoSyncKeys: configuredAutoSync(item),
          nativeDefaults: item.nativeDefaults,
        }));
      }
    }
    return rows;
  }

  function rowsToOptions(rows) {
    if (!Array.isArray(rows) || !rows.length) return {};
    const ids = computeProviderIds(rows);
    const sites = [];
    for (let i = 0; i < rows.length && sites.length < MAX_SITES; i++) {
      const row = rows[i];
      const name = String(row.name || "").trim();
      const siteCheck = validateSiteUrl(row.site);
      const site = siteCheck.ok ? siteCheck.normalized : String(row.site || "").trim();
      const icon = String(row.icon || "").trim();
      const computedId = ids[i];
      const storedId = computedId === DEFAULT_ID
        ? DEFAULT_ID
        : computedId.startsWith(`${DEFAULT_ID}-`)
          ? computedId.slice(DEFAULT_ID.length + 1)
          : computedId;
      const entry = { id: storedId };
      if (name) entry.name = name;
      if (site) entry.site = site;
      if (icon) entry.icon = icon;
      if (row.autoIcon === false) entry.autoIcon = false;
      if (row.disabled === true) entry.disabled = true;
      const nd = sanitizeNativeConfig(row.nativeDefaults);
      if (row.autoReadTopUpRate === false) entry.autoReadTopUpRate = false;
      if (typeof row.autoSyncKeys === "boolean") entry.autoSyncKeys = row.autoSyncKeys;
      if (Object.keys(nd).length) entry.nativeDefaults = nd;
      sites.push(entry);
    }
    return sites.length ? { sites } : {};
  }

  function validateRow(row, t) {
    const err = {};
    const site = String(row.site || "").trim();
    const siteCheck = validateSiteUrl(site);
    if (!site) {
      err.site = t.errSiteRequired;
    } else if (!siteCheck.ok) {
      err.site = t.errUrl;
    }
    if (row.icon && !validateIconUrl(row.icon)) {
      err.icon = t.errIcon;
    }
    return { ok: !err.site && !err.icon, errors: err, normalized: siteCheck.ok ? siteCheck.normalized : "" };
  }

  function validateRows(rows, t) {
    const errors = rows.map(() => ({}));
    let hasError = false;
    rows.forEach((row, idx) => {
      const res = validateRow(row, t);
      errors[idx] = res.errors;
      if (!res.ok) hasError = true;
    });
    return { ok: !hasError, errors };
  }

  function siteHostOf(raw) {
    const check = validateSiteUrl(raw);
    if (!check.ok || !check.normalized) return "";
    try { return new URL(check.normalized).host; } catch { return ""; }
  }

  function siteKeysUrl(raw, siteType = "sub2api") {
    const check = validateSiteUrl(raw);
    if (!check.ok || !check.normalized) return "";
    return siteType === "newapi" ? `${check.normalized}/console/token` : `${check.normalized}/keys`;
  }

  function accountDisplayText(acc, { showSite = true } = {}) {
    if (!acc) return "";
    const label = String(acc.label || "").trim();
    const email = String(acc.email || "").trim();
    if (showSite) return label || email;
    if (email) return email;
    const head = label.split(/\s*·\s*/)[0]?.trim();
    return head || label;
  }

  function shouldAutoProbeTopUpRate(row) {
    if (!row || !row.isDraft || row.disabled) return false;
    const nd = isObject(row.nativeDefaults) ? row.nativeDefaults : {};
    return !Object.prototype.hasOwnProperty.call(nd, "topUpRate");
  }

  function applyAutoTopUpRate(nativeDefaults, rate) {
    const current = sanitizeNativeConfig(nativeDefaults);
    if (Object.prototype.hasOwnProperty.call(current, "topUpRate")) return current;
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0 || rate > 1000) return current;
    return sanitizeNativeConfig({ ...current, topUpRate: Number(rate.toFixed(4)) });
  }

  /** Record a removed recharge default so older native cards can clear that value on sync. */
  function nativeDefaultsWithRateReset(previous, next) {
    const cleaned = sanitizeNativeConfig(next);
    if (Object.prototype.hasOwnProperty.call(cleaned, "topUpRate")) return cleaned;
    const formerRate = previous?.topUpRate ?? previous?.resetTopUpRate;
    return sanitizeNativeConfig({ ...cleaned, resetTopUpRate: formerRate });
  }

  /** Drop explicit fields whose value already matches the inherited baseline or built-in default. */
  function pruneUnchangedNativeConfig(config, { scope = "global", globalConfig = null } = {}) {
    const clean = sanitizeNativeConfig(config);
    const cleanGlobal = scope === "site" ? sanitizeNativeConfig(globalConfig) : {};
    const out = {};
    for (const [field, val] of Object.entries(clean)) {
      if (!Object.prototype.hasOwnProperty.call(NATIVE_FIELD_DEFAULTS, field)) {
        out[field] = val;
        continue;
      }
      const defVal = NATIVE_FIELD_DEFAULTS[field];
      const baseline = scope === "site" && Object.prototype.hasOwnProperty.call(cleanGlobal, field)
        ? cleanGlobal[field]
        : defVal;
      if (!nativeFieldValueEqual(field, val, baseline)) {
        out[field] = val;
      }
    }
    return out;
  }

  function monogramOf(title, host) {
    const clean = String(title || host || "S2").trim();
    const first = [...clean][0] || "S";
    if (/[\u4e00-\u9fff]/.test(first)) return first;
    const words = clean.replace(/[^A-Za-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
    if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
    return clean.replace(/[^A-Za-z0-9]/g, "").slice(0, 2).toUpperCase() || "S2";
  }

  function toneOf(seed) {
    let h = 0;
    const text = String(seed || "");
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
    return Math.abs(h) % 6;
  }

  /** Serialize the last saved values for edits that don't belong to this operation. */
  function savedSiteRow(row) {
    return { ...row, ...row._saved };
  }

  function buildCommitRows(allRows, commitKey) {
    const committed = [];
    for (const row of allRows) {
      if (row._key === commitKey) {
        committed.push(row);
      } else if (!row.isDraft && row._saved) {
        committed.push(savedSiteRow(row));
      }
    }
    return committed;
  }

  // Expose pure helpers for Node unit tests
  globalThis.__sub2apiSettingsHelpers = {
    validateSiteUrl,
    validateIconUrl,
    validateBrowserTokenJson,
    validateNewApiTokenInput,
    validateNewApiUserId,
    siteKeysUrl,
    accountDisplayText,
    shouldAutoProbeTopUpRate,
    applyAutoTopUpRate,
    computeProviderIds,
    optionsToRows,
    rowsToOptions,
    validateRow,
    validateRows,
    isRowDirty,
    buildCommitRows,
    BUILTIN_NATIVE_DEFAULTS,
    DEFAULT_NAME_TEMPLATE,
    renderNameTemplate,
    sanitizeNativeConfig,
    pruneUnchangedNativeConfig,
    parseContextsText,
    countNativeOverrides,
    nativeFieldValueEqual,
    nativeFieldBadgeStatus,
    countNativeFieldStatuses,
  };

  if (typeof document === "undefined" || !document.getElementById) return;

  const launchHash = new URLSearchParams(location.hash.slice(1));
  let serviceKey = launchHash.get("key") || "";

  let lang = "zh";
  let options = {};
  let rows = [];
  let rowErrors = new Map();
  let activeProviders = new Map();
  let savingKey = "";
  let globalBusy = false;
  let showJson = false;

  // Local account / native-provider service state
  let serviceState = "idle"; // idle | connecting | ready | panel_only | expired | error
  let serviceError = "";
  let accounts = [];
  let siteMetaMap = new Map(); // normalizedSite -> { siteName, icon }
  let siteMetaFetching = false;
  let balanceMap = new Map(); // accountId -> { balance?, amount?, error?, signIn?, fetchedAt }
  let balanceLoadingIds = new Set();
  let balancesRefreshingAll = false;
  let accountDrafts = new Map(); // accountId -> { mode, prune }
  let openSignInKey = ""; // row._key or "__other__"
  let signInDrafts = new Map(); // key -> { method, site, email, password, token, mode }
  let pendingPlan = null;
  let applyingPlan = false;
  let nativeModal = null; // { scope: "global" | "site", rowKey: string, title: string, draft: object, rawText: object, headerRows: array, advOpen: boolean }
  const syncOverrideInputs = new Map();

  const el = {
    title: document.getElementById("page-title"),
    subtitle: document.getElementById("page-subtitle"),
    btnRefreshBalance: document.getElementById("btn-refresh-balance"),
    btnAutoSync: document.getElementById("btn-auto-sync"),
    btnGlobalNative: document.getElementById("btn-global-native"),
    btnAdd: document.getElementById("btn-add"),
    btnAddBottom: document.getElementById("btn-add-bottom"),
    notice: document.getElementById("notice"),
    list: document.getElementById("sites-list"),
    unmatchedSection: document.getElementById("unmatched-section"),
    unmatchedTitle: document.getElementById("unmatched-title"),
    unmatchedHint: document.getElementById("unmatched-hint"),
    btnOtherSignIn: document.getElementById("btn-other-signin"),
    unmatchedList: document.getElementById("unmatched-list"),
    countInfo: document.getElementById("count-info"),
    btnConnectService: document.getElementById("btn-connect-service"),
    btnJson: document.getElementById("btn-json"),
    jsonBox: document.getElementById("json-box"),
    jsonPreview: document.getElementById("json-preview"),
    dialog: document.getElementById("confirmation"),
    confirmTitle: document.getElementById("confirm-title"),
    confirmSummary: document.getElementById("confirm-summary"),
    changes: document.getElementById("changes"),
    affected: document.getElementById("affected"),
    affectedTitle: document.getElementById("affected-title"),
    affectedHint: document.getElementById("affected-hint"),
    affectedList: document.getElementById("affected-list"),
    confirmCancel: document.getElementById("confirm-cancel"),
    confirmApply: document.getElementById("confirm-apply"),
    nativeDialog: document.getElementById("native-config-dialog"),
    nativeDialogTitle: document.getElementById("native-dialog-title"),
    nativeDialogScope: document.getElementById("native-dialog-scope"),
    nativeDialogSubtitle: document.getElementById("native-dialog-subtitle"),
    nativeDialogClose: document.getElementById("native-dialog-close"),
    nativeDialogError: document.getElementById("native-dialog-error"),
    nativeDialogBody: document.getElementById("native-dialog-body"),
    nativeDialogReset: document.getElementById("native-dialog-reset"),
    nativeDialogCancel: document.getElementById("native-dialog-cancel"),
    nativeDialogSaveApply: document.getElementById("native-dialog-save-apply"),
    nativeDialogSave: document.getElementById("native-dialog-save"),
    syncDialog: document.getElementById("auto-sync-dialog"),
    syncTitle: document.getElementById("auto-sync-title"),
    syncHint: document.getElementById("auto-sync-hint"),
    syncError: document.getElementById("auto-sync-error"),
    syncDefault: document.getElementById("auto-sync-default"),
    syncDefaultLabel: document.getElementById("auto-sync-default-label"),
    syncInterval: document.getElementById("auto-sync-interval"),
    syncIntervalLabel: document.getElementById("auto-sync-interval-label"),
    syncSites: document.getElementById("auto-sync-sites"),
    syncCancel: document.getElementById("auto-sync-cancel"),
    syncSave: document.getElementById("auto-sync-save"),
  };

  const t = () => (lang.startsWith("zh") ? I18N.zh : I18N.en);

  function isOnServiceOrigin() {
    return Boolean(window.magpie?.isServiceOrigin && serviceKey);
  }

  function isDesktopWindow() {
    return location.protocol === "wails:" || location.hostname === "wails.localhost";
  }

  function canReachService() {
    return isOnServiceOrigin() || Boolean(window.magpie?.service) || isDesktopWindow();
  }

  function isSidebarPageSurface() {
    if (isOnServiceOrigin()) return true;
    if (window.magpie?.service) return true;
    return isDesktopWindow() && window.innerWidth > 0 && window.innerHeight > 120;
  }

  function validLease(session) {
    return Boolean(
      session &&
      typeof session === "object" &&
      /^[a-f0-9]{64}$/.test(session.key || "") &&
      Number.isFinite(session.expires) &&
      session.expires > Date.now() + 180_000,
    );
  }

  function configuredServicePort(opts) {
    const configured = Number(opts?.nativeSyncPort);
    return Number.isInteger(configured) && configured >= 1024 && configured <= 65535 ? configured : NATIVE_SYNC_PORT;
  }

  function modeShortLabel(mode, dict) {
    if (mode === "group") return dict.modeGroup;
    if (mode === "site") return dict.modeSite;
    return dict.modePlugin;
  }

  function modeFullLabel(mode, dict) {
    if (mode === "group") return dict.modeFullGroup;
    if (mode === "site") return dict.modeFullSite;
    return dict.modeFullPlugin;
  }

  function modeHint(mode, dict) {
    if (mode === "group") return dict.modeHintGroup;
    if (mode === "site") return dict.modeHintSite;
    return dict.modeHintPlugin;
  }

  function modeItems(dict) {
    return [
      { value: "plugin", label: dict.modePlugin, tip: `${dict.modeFullPlugin}：${dict.modeHintPlugin}` },
      { value: "group", label: dict.modeGroup, tip: `${dict.modeFullGroup}：${dict.modeHintGroup}` },
      { value: "site", label: dict.modeSite, tip: `${dict.modeFullSite}：${dict.modeHintSite}` },
    ];
  }

  function setNotice(kind, message) {
    el.notice.className = "notice" + (message ? ` show ${kind}` : "");
    el.notice.textContent = message || "";
    window.magpie?.reportSize?.();
  }

  function getAccountDraft(acc) {
    let draft = accountDrafts.get(acc.id);
    if (!draft) {
      draft = { mode: acc.mode || (acc.modes?.[0] ?? "plugin"), prune: false, applyConfig: false };
      accountDrafts.set(acc.id, draft);
    }
    return draft;
  }

  function reauthKeyFor(accountId) {
    return `reauth:${accountId}`;
  }

  function getSignInDraft(key, defaultMode = "group", defaults = null) {
    let draft = signInDrafts.get(key);
    if (!draft) {
      const m = defaults?.method;
      draft = {
        method: m === "token" || m === "newapi" ? m : "password",
        site: "",
        email: typeof defaults?.email === "string" ? defaults.email : "",
        password: "",
        token: "",
        userId: defaults?.userId != null && defaults.userId !== "" ? String(defaults.userId) : "",
        mode: defaultMode,
      };
      signInDrafts.set(key, draft);
    }
    return draft;
  }

  function openReauthDrawer(acc, ownerRow = null) {
    const key = reauthKeyFor(acc.id);
    if (ownerRow && !ownerRow.open) {
      ownerRow.open = true;
      openSignInKey = key;
    } else {
      openSignInKey = openSignInKey === key ? "" : key;
    }
    if (openSignInKey === key) {
      const defaultMethod = acc.authMethod === "newapi" || acc.siteType === "newapi"
        ? "newapi"
        : acc.authMethod === "token"
          ? "token"
          : "password";
      const draft = getSignInDraft(key, acc.mode || "group", {
        method: defaultMethod,
        email: acc.email || "",
        userId: acc.userId != null ? String(acc.userId) : "",
      });
      if (!draft.email && acc.email) draft.email = acc.email;
      if (!draft.userId && acc.userId != null) draft.userId = String(acc.userId);
    }
    render();
  }

  function reportSizeLater() {
    if (typeof window.magpie?.reportSize === "function") {
      requestAnimationFrame(() => window.magpie.reportSize());
    }
  }

  // ---- Service Communication ----

  async function serviceRequest(route, payload, { retries = 4, retry403 = false } = {}) {
    if (!isOnServiceOrigin()) {
      throw new Error(t().accountsExpired);
    }
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const headers = { Authorization: "Bearer " + serviceKey };
        if (payload !== undefined) headers["Content-Type"] = "application/json";
        const res = await fetch(new URL("api/" + route, location.href), {
          method: payload !== undefined ? "POST" : "GET",
          headers,
          body: payload !== undefined ? JSON.stringify(payload) : undefined,
          credentials: "omit",
          signal: AbortSignal.timeout(55_000),
        });
        if (res.status === 502 && attempt < retries) {
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        if (res.status === 403 && retry403 && attempt < retries) {
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        let data = {};
        try { data = await res.json(); } catch {}
        if (!res.ok) {
          if (res.status === 403) {
            serviceState = "expired";
            render();
            throw new Error(t().accountsExpired);
          }
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        return data;
      } catch (err) {
        lastErr = err;
        const isTransient = err?.name === "TypeError" || /failed to fetch|load failed|network/i.test(String(err?.message || ""));
        if (isTransient && attempt < retries) {
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  }

  async function connectToService({ mintIfNeeded = true } = {}) {
    if (!canReachService()) {
      serviceState = "panel_only";
      render();
      return;
    }
    serviceState = "connecting";
    serviceError = "";
    render();
    try {
      let session = options.nativeSyncSession;
      if (!validLease(session)) {
        if (!mintIfNeeded) {
          serviceState = "idle";
          render();
          return;
        }
        const keyBytes = new Uint8Array(32);
        crypto.getRandomValues(keyBytes);
        const key = Array.from(keyBytes, (b) => b.toString(16).padStart(2, "0")).join("");
        session = { key, expires: Date.now() + 15 * 60_000 };
        options = await window.magpie.options.set({ ...options, nativeSyncSession: session });
        if (window.magpie?.isServiceOrigin) {
          serviceKey = session.key;
          try { history.replaceState(null, "", "#" + new URLSearchParams({ key: session.key }).toString()); } catch {}
          await loadServiceAccounts({ retries: 10, retry403: true });
          render();
          return;
        }
        const next = new URL(location.href);
        next.searchParams.set("_sync", String(Date.now()));
        next.hash = "open-service";
        location.replace(next.href);
        return;
      }
      const port = configuredServicePort(options);
      const base = window.magpie?.service || `http://127.0.0.1:${port}/`;
      const target = new URL(base);
      target.hash = new URLSearchParams({ key: session.key }).toString();
      location.replace(target.href);
    } catch (err) {
      serviceState = "error";
      serviceError = String(err?.message || err || "");
      render();
    }
  }

  async function refreshActiveProviders() {
    try {
      const list = await window.magpie.read("providers:list");
      if (Array.isArray(list)) {
        activeProviders = new Map(
          list
            .filter((p) => p && typeof p.id === "string" && p.id)
            .map((p) => [p.id, typeof p.name === "string" ? p.name : ""]),
        );
      }
    } catch {}
  }

  function absorbSiteMeta(entries) {
    let changed = false;
    for (const item of Array.isArray(entries) ? entries : []) {
      const site = typeof item?.site === "string" ? item.site : "";
      if (!site) continue;
      const prev = siteMetaMap.get(site) || { siteName: "", icon: "" };
      const siteName = typeof item.siteName === "string" && item.siteName.trim() ? item.siteName.trim() : prev.siteName;
      const icon = typeof item.icon === "string" && /^data:image\//i.test(item.icon.trim()) ? item.icon.trim() : prev.icon;
      if (siteName !== prev.siteName || icon !== prev.icon) {
        siteMetaMap.set(site, { siteName, icon });
        changed = true;
      }
    }
    return changed;
  }

  async function refreshSiteMetaInBackground() {
    if (!isOnServiceOrigin() || siteMetaFetching) return;
    siteMetaFetching = true;
    try {
      const data = await serviceRequest("site-meta", undefined, { retries: 1 });
      if (absorbSiteMeta(data?.sites)) {
        render();
      }
    } catch {} finally {
      siteMetaFetching = false;
    }
  }

  function absorbBalances(entries) {
    if (!isObject(entries)) return false;
    let changed = false;
    const validIds = new Set(accounts.map((a) => a.id));
    for (const id of [...balanceMap.keys()]) {
      if (!validIds.has(id)) {
        balanceMap.delete(id);
        changed = true;
      }
    }
    for (const [id, entry] of Object.entries(entries)) {
      if (!validIds.has(id) || !isObject(entry)) continue;
      const prev = balanceMap.get(id);
      if (JSON.stringify(prev) !== JSON.stringify(entry)) {
        balanceMap.set(id, entry);
        changed = true;
      }
    }
    return changed;
  }

  function activeBalanceAccountIds() {
    const ids = computeProviderIds(rows);
    const disabledSlotIds = new Set();
    rows.forEach((r, index) => {
      if (!r.isDraft && r.disabled) disabledSlotIds.add(ids[index]);
    });
    return accounts
      .filter((acc) => !acc.slotId || !disabledSlotIds.has(acc.slotId))
      .map((acc) => acc.id);
  }

  async function refreshBalances({ accountId = "", force = false } = {}) {
    if (!isOnServiceOrigin()) return;
    const targetIds = accountId ? [accountId] : activeBalanceAccountIds();
    if (!targetIds.length) return;
    for (const id of targetIds) balanceLoadingIds.add(id);
    if (!accountId && force) balancesRefreshingAll = true;
    render();
    try {
      const payload = (force || accountId)
        ? { ...(accountId ? { account: accountId } : {}), force }
        : undefined;
      const data = await serviceRequest("balances", payload, { retries: 1 });
      absorbBalances(data?.balances);
    } catch {} finally {
      for (const id of targetIds) balanceLoadingIds.delete(id);
      if (!accountId && force) balancesRefreshingAll = false;
      render();
    }
  }

  async function openExternalKeysPage(e, keysUrl, normalizedSite, siteType = "sub2api") {
    if (!keysUrl) return;
    if (typeof window.magpie?.open === "function") {
      e.preventDefault();
      try {
        await window.magpie.open(keysUrl);
      } catch {
        setNotice("err", t().openKeysFailed + keysUrl);
      }
      return;
    }
    if (isOnServiceOrigin() && normalizedSite && (isLoopback(location.hostname) || isDesktopWindow())) {
      e.preventDefault();
      try {
        await serviceRequest("open-url", { site: normalizedSite, ...(siteType === "newapi" ? { siteType } : {}) }, { retries: 0 });
      } catch (err) {
        if (serviceState !== "expired") {
          setNotice("err", t().openKeysFailed + keysUrl);
        }
      }
    }
    // Otherwise let native <a href target="_blank" rel="noopener noreferrer"> handle navigation.
  }

  async function loadServiceAccounts({ retries = 4, retry403 = false } = {}) {
    if (!isOnServiceOrigin()) return;
    try {
      const data = await serviceRequest("accounts", undefined, { retries, retry403 });
      accounts = Array.isArray(data?.accounts) ? data.accounts : [];
      absorbSiteMeta(data?.sites);
      absorbSiteMeta(accounts);
      const validIds = new Set(accounts.map((a) => a.id));
      for (const id of [...balanceMap.keys()]) {
        if (!validIds.has(id)) balanceMap.delete(id);
      }
      for (const acc of accounts) {
        if (acc.balance) balanceMap.set(acc.id, acc.balance);
        const existing = accountDrafts.get(acc.id);
        if (!existing || !MODES.includes(existing.mode)) {
          accountDrafts.set(acc.id, { mode: acc.mode || acc.modes?.[0] || "plugin", prune: false, applyConfig: false });
        }
      }
      serviceState = "ready";
      serviceError = "";
      if (data?.metaPending) {
        void refreshSiteMetaInBackground();
      }
      const balanceTargets = activeBalanceAccountIds();
      if (balanceTargets.length && (data?.balancePending || balanceTargets.some((id) => !balanceMap.has(id)))) {
        void refreshBalances({ force: false });
      }
    } catch (err) {
      if (serviceState !== "expired") {
        serviceState = "error";
        serviceError = String(err?.message || err || "");
      }
    }
  }

  // ---- Persistence Helpers ----

  async function persistSiteRows(targetRows, {
    successMessage = "", savedKey = "", silentError = false, onError = null, globalAutoSyncKeys, autoSyncIntervalMinutes,
  } = {}) {
    const dict = t();
    const { name, site, id, icon, autoIcon, disabled, sites, ...retained } = options;
    const autoSyncKeys = globalAutoSyncKeys ?? configuredAutoSync(options);
    if (autoSyncKeys !== undefined) retained.autoSyncKeys = autoSyncKeys;
    if (autoSyncIntervalMinutes !== undefined) retained.autoSyncIntervalMinutes = autoSyncIntervalMinutes;
    // Move the old global switch out of the provider defaults the next time options are saved.
    if (retained.nativeDefaults && Object.prototype.hasOwnProperty.call(retained.nativeDefaults, "autoSyncKeys")) {
      const { autoSyncKeys: previous, ...defaults } = retained.nativeDefaults;
      if (Object.keys(defaults).length) retained.nativeDefaults = defaults;
      else delete retained.nativeDefaults;
    }
    if (isOnServiceOrigin() && serviceKey) {
      retained.nativeSyncSession = { key: serviceKey, expires: Date.now() + 15 * 60_000 };
    }
    const payload = { ...retained, ...rowsToOptions(targetRows) };
    savingKey = savedKey || "__all__";
    render();
    try {
      const saved = await window.magpie.options.set(payload);
      options = saved || payload;
      const freshSavedRows = optionsToRows(options);
      const savedByKey = new Map(targetRows.map((row, index) => [row._key, freshSavedRows[index]]));
      const updatedRows = [];
      for (const cur of rows) {
        const fresh = savedByKey.get(cur._key);
        if (fresh && (cur._key === savedKey || !isRowDirty(cur))) {
          fresh._key = cur._key;
          fresh.open = cur.open;
          updatedRows.push(fresh);
        } else if (fresh) {
          // A partial save updates the saved baseline while the row keeps its other edits.
          cur._saved = fresh._saved;
          cur.autoSyncKeys = fresh.autoSyncKeys;
          updatedRows.push(cur);
        } else if (cur.isDraft) {
          updatedRows.push(cur);
        }
      }
      rows = updatedRows;
      rowErrors.delete(savedKey);
      if (successMessage) setNotice("ok", successMessage);
      await refreshActiveProviders();
      if (isOnServiceOrigin()) {
        await loadServiceAccounts({ retries: 8 });
      }
      for (const delay of [1600, 3600]) {
        setTimeout(() => {
          if (window.magpie?.visible !== false) {
            refreshActiveProviders().then(() => render());
          }
        }, delay);
      }
      return true;
    } catch (err) {
      if (!silentError) {
        const msg = String(err?.message || err || "");
        const friendly = /once a second|429/i.test(msg) ? dict.errRateLimit : dict.saveFailed + msg;
        if (typeof onError === "function") onError(friendly);
        else setNotice("err", friendly);
      }
      return false;
    } finally {
      savingKey = "";
      render();
    }
  }

  async function saveSingleRow(row) {
    if (savingKey || globalBusy) return;
    const dict = t();
    const check = validateRow(row, dict);
    if (!check.ok) {
      rowErrors.set(row._key, check.errors);
      row.open = true;
      render();
      return;
    }
    rowErrors.delete(row._key);

    const shouldProbe = shouldAutoProbeTopUpRate(row);
    const previousDefaults = row.nativeDefaults;
    const previousAutoRead = row.autoReadTopUpRate;
    if (row._saved?.site !== check.normalized) row.autoReadTopUpRate = true;
    let autoTopUpRate = null;
    let probeReason = "";
    if (shouldProbe && isOnServiceOrigin() && check.normalized) {
      savingKey = row._key;
      render();
      try {
        const res = await serviceRequest("site-recharge-rate", {
          site: check.normalized,
          slot: "",
          timeoutMs: 3500,
        }, { retries: 0 });
        if (res?.ok && typeof res.topUpRate === "number" && res.topUpRate > 0) {
          autoTopUpRate = res.topUpRate;
          row.nativeDefaults = applyAutoTopUpRate(row.nativeDefaults, autoTopUpRate);
        } else if (typeof res?.reason === "string") {
          probeReason = res.reason;
        }
      } catch {}
    }

    // First login probes whenever the rate is unset, including older saved sites with no retry flag.
    if (shouldProbe && probeReason === "payment_disabled") row.autoReadTopUpRate = false;
    const commitRows = buildCommitRows(rows, row._key);
    const ok = await persistSiteRows(commitRows, {
      successMessage: autoTopUpRate ? dict.savedWithTopUpRate(autoTopUpRate) : dict.saved,
      savedKey: row._key,
    });
    if (!ok) {
      row.nativeDefaults = previousDefaults;
      row.autoReadTopUpRate = previousAutoRead;
      render();
    }
  }

  function discardSingleRow(row) {
    rowErrors.delete(row._key);
    setNotice("", "");
    if (row.isDraft || !row._saved) {
      rows = rows.filter((r) => r._key !== row._key);
    } else {
      row.id = row._saved.id;
      row.name = row._saved.name;
      row.site = row._saved.site;
      row.icon = row._saved.icon;
      row.autoIcon = row._saved.autoIcon;
      row.disabled = row._saved.disabled;
      row.autoReadTopUpRate = row._saved.autoReadTopUpRate;
      row.autoSyncKeys = row._saved.autoSyncKeys;
      row.nativeDefaults = sanitizeNativeConfig(row._saved.nativeDefaults);
      row.confirmDelete = false;
    }
    render();
  }

  function addDraftRow() {
    const dict = t();
    if (rows.length >= MAX_SITES) {
      setNotice("err", `最多支持 ${MAX_SITES} 个站点`);
      return;
    }
    setNotice("", "");
    const draft = makeRow({ isDraft: true });
    rows.push(draft);
    render();
    const input = el.list.querySelector(`[data-row-key="${draft._key}"] .site-panel input`);
    if (input) input.focus();
  }

  function duplicateSiteRow(sourceRow) {
    if (rows.length >= MAX_SITES) {
      setNotice("err", `最多支持 ${MAX_SITES} 个站点`);
      return;
    }
    setNotice("", "");
    const check = validateSiteUrl(sourceRow.site);
    const normalized = check.ok ? check.normalized : String(sourceRow.site || "").trim();
    const draft = makeRow({
      id: "",
      name: "",
      site: normalized,
      icon: sourceRow.icon || "",
      autoIcon: sourceRow.autoIcon !== false,
      disabled: false,
      nativeDefaults: sanitizeNativeConfig(sourceRow.nativeDefaults),
      isDraft: true,
    });
    const idx = rows.findIndex((r) => r._key === sourceRow._key);
    if (idx >= 0) rows.splice(idx + 1, 0, draft);
    else rows.push(draft);
    render();
    const inputs = el.list.querySelectorAll(`[data-row-key="${draft._key}"] .site-panel input`);
    if (inputs[1]) inputs[1].focus();
  }

  async function moveRowTo(from, to) {
    if (from === to || from < 0 || to < 0 || from >= rows.length || to >= rows.length || savingKey || globalBusy) return;
    const previous = rows.slice();
    const [moved] = rows.splice(from, 1);
    rows.splice(to, 0, moved);
    setNotice("", "");
    const savedRows = rows.filter((r) => !r.isDraft && r._saved).map(savedSiteRow);
    if (!moved.isDraft && savedRows.length) {
      if (!await persistSiteRows(savedRows, { successMessage: t().reorderedSite })) {
        rows = previous;
        render();
      }
    } else {
      render();
    }
  }

  function startRowDrag(e, handle, item) {
    if (e.button !== 0 || e.isPrimary === false || rows.length < 2 || savingKey || globalBusy) return;
    const items = [...el.list.querySelectorAll(":scope > .site-item")];
    const from = items.indexOf(item);
    if (from < 0) return;

    const pointer = e.pointerId;
    const y0 = e.clientY;
    const scrollY0 = window.scrollY;
    const baseTops = items.map((n) => n.getBoundingClientRect().top);
    const heights = items.map((n) => n.offsetHeight);
    const grab = y0 - baseTops[from];
    let dragging = false;
    let ended = false;
    let to = from;
    let y = y0;
    let frame = 0;

    const paint = () => {
      frame = 0;
      if (!dragging || !items.every((n) => n.isConnected)) return finish(false);
      const scrollDelta = window.scrollY - scrollY0;
      const tops = baseTops.map((t) => t - scrollDelta);
      const h = heights[from];
      const lo = tops[0] - tops[from];
      const hi = tops[tops.length - 1] + heights[heights.length - 1] - h - tops[from];
      const d = Math.max(lo, Math.min(hi, y - grab - tops[from]));
      item.style.transform = `translateY(${d}px)`;

      const mid = tops[from] + d + h / 2;
      to = from;
      if (d > 0) {
        while (to < items.length - 1 && mid >= tops[to + 1] + heights[to + 1] / 2) to++;
      } else {
        while (to > 0 && mid <= tops[to - 1] + heights[to - 1] / 2) to--;
      }
      if (d <= lo && from > 0) to = 0;
      else if (d >= hi && from < items.length - 1) to = items.length - 1;

      items.forEach((n, i) => {
        if (i === from) return;
        const shift = i > from && i <= to ? -h : i < from && i >= to ? h : 0;
        n.style.transform = shift ? `translateY(${shift}px)` : "";
      });
    };

    const onMove = (ev) => {
      if (ev.pointerId !== pointer) return;
      y = ev.clientY;
      if (!dragging) {
        if (Math.abs(y - y0) < 4) return;
        dragging = true;
        handle.dataset.dragged = "1";
        el.list.classList.add("is-sorting");
        item.classList.add("is-dragging");
        window.getSelection?.()?.removeAllRanges();
        try { handle.setPointerCapture(pointer); } catch {}
      }
      ev.preventDefault();
      if (!frame) frame = requestAnimationFrame(paint);
    };

    const onKey = (ev) => {
      if (ev.key === "Escape") finish(false);
    };

    const finish = (save, ev) => {
      if (ended || (ev?.pointerId != null && ev.pointerId !== pointer)) return;
      if (save && dragging && ev) {
        y = ev.clientY;
        cancelAnimationFrame(frame);
        paint();
      }
      ended = true;
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
      try { if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer); } catch {}
      el.list.classList.remove("is-sorting");
      item.classList.remove("is-dragging");
      items.forEach((n) => { n.style.transform = ""; });
      if (save && dragging && to !== from) moveRowTo(from, to);
      setTimeout(() => { delete handle.dataset.dragged; }, 0);
    };

    const onUp = (ev) => finish(true, ev);
    const onCancel = (ev) => finish(false, ev);

    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
  }

  async function confirmDeleteRow(row) {
    rowErrors.delete(row._key);
    setNotice("", "");
    if (row.isDraft) {
      rows = rows.filter((r) => r._key !== row._key);
      render();
      return;
    }
    const remaining = rows
      .filter((r) => r._key !== row._key && !r.isDraft && r._saved)
      .map(savedSiteRow);
    await persistSiteRows(remaining, { successMessage: t().deletedSite });
  }

  async function persistSiteDisabled(row, nextDisabled, { successMessage = "" } = {}) {
    const prevDisabled = Boolean(row.disabled);
    row.disabled = nextDisabled;
    const commitRows = rows
      .filter((r) => !r.isDraft && r._saved)
      .map((r) => ({
        ...savedSiteRow(r),
        disabled: r._key === row._key ? nextDisabled : r._saved.disabled,
      }));
    const ok = await persistSiteRows(commitRows, { successMessage });
    if (!ok) {
      row.disabled = prevDisabled;
      render();
    }
    return ok;
  }

  async function toggleSiteDisabled(row, nextDisabled) {
    const dict = t();
    if (globalBusy || savingKey) return;
    if (row.isDraft) {
      row.disabled = nextDisabled;
      render();
      return;
    }
    const savedRows = rows.filter((item) => !item.isDraft && item._saved).map(savedSiteRow);
    const providerId = computeProviderIds(savedRows)[savedRows.findIndex((item) => item._key === row._key)];
    const normalizedSite = row._saved?.site;

    if (nextDisabled) {
      if (!isOnServiceOrigin() || !providerId || !normalizedSite) {
        setNotice("err", dict.disableNeedsService);
        return;
      }
      globalBusy = true;
      setNotice("info", dict.planningDisable);
      render();
      try {
        // A disconnected or stale account list cannot tell us whether native cards need cleanup.
        const latest = await serviceRequest("accounts", undefined, { retries: 0 });
        if (!Array.isArray(latest.accounts)) throw new Error(dict.disableNeedsService);
        const siteAccount = latest.accounts.find((acc) => acc.slotId === providerId && acc.site === normalizedSite);
        if (siteAccount) {
          const plan = await serviceRequest("preview", { account: siteAccount.id, slot: providerId, mode: "disable" });
          const hasProviderChanges = Boolean(plan.changes?.deleted?.length || plan.changes?.updated?.length);
          if (hasProviderChanges) {
            setNotice("", "");
            plan._disableRowKey = row._key;
            pendingPlan = plan;
            renderConfirmDialog(plan);
            el.dialog.showModal();
            reportSizeLater();
            return;
          }
          await serviceRequest("apply", { id: plan.id });
          balanceMap.delete(siteAccount.id);
          balanceLoadingIds.delete(siteAccount.id);
        }
        await persistSiteDisabled(row, true, { successMessage: dict.disabledSite });
      } catch (err) {
        setNotice("err", String(err?.message || err || ""));
      } finally {
        globalBusy = false;
        render();
      }
      return;
    }

    const ok = await persistSiteDisabled(row, false, { successMessage: dict.enabledSite });
    if (!ok || serviceState !== "ready" || !providerId || !normalizedSite) return;
    const restored = accounts.find((acc) => acc.slotId === providerId && acc.site === normalizedSite);
    if (restored && (!Array.isArray(restored.modes) || restored.modes.length === 0)) {
      await runPreview({ account: restored.id, mode: restored.mode || "group", prune: false });
    }
  }

  // ---- Provider Mode Preview & Apply ----

  async function runReauth(payload, { clearSecretsFrom = null } = {}) {
    const dict = t();
    globalBusy = true;
    setNotice("info", dict.updatingCredentials);
    render();
    try {
      await serviceRequest("reauth", payload);
      if (clearSecretsFrom) {
        clearSecretsFrom.password = "";
        clearSecretsFrom.token = "";
      }
      openSignInKey = "";
      balanceMap.delete(payload.account);
      setNotice("ok", dict.updateCredentialsSuccess);
      await loadServiceAccounts({ retries: 4 });
      void refreshBalances({ accountId: payload.account, force: true });
    } catch (err) {
      setNotice("err", String(err?.message || err || ""));
    } finally {
      globalBusy = false;
      render();
    }
  }

  async function runPreview(payload, { clearSecretsFrom = null, autoTopUpRowKey = "" } = {}) {
    const dict = t();
    globalBusy = true;
    setNotice("info", payload?.mode === "delete" ? dict.planningDelete : dict.planning);
    render();
    try {
      const plan = await serviceRequest("preview", payload);
      if (clearSecretsFrom) {
        clearSecretsFrom.password = "";
        clearSecretsFrom.token = "";
      }
      const hasChanges = Boolean(plan.removeAccount) || plan.saveSession || CHANGE_ACTIONS.some((a) => plan.changes?.[a]?.length);
      if (!hasChanges) {
        setNotice("ok", dict.unchanged);
        return;
      }
      setNotice("", "");
      if (autoTopUpRowKey) plan._autoTopUpRowKey = autoTopUpRowKey;
      pendingPlan = plan;
      renderConfirmDialog(plan);
      el.dialog.showModal();
      reportSizeLater();
    } catch (err) {
      setNotice("err", String(err?.message || err || ""));
    } finally {
      globalBusy = false;
      render();
    }
  }

  async function applyPendingPlan() {
    if (!pendingPlan || applyingPlan) return;
    const dict = t();
    const isDelete = Boolean(pendingPlan.removeAccount);
    const isDisable = Boolean(pendingPlan.disableSite);
    const disableRowKey = pendingPlan._disableRowKey || "";
    const autoTopUpRowKey = pendingPlan._autoTopUpRowKey || "";
    const autoTopUpRate = typeof pendingPlan.autoTopUpRate === "number" && pendingPlan.autoTopUpRate > 0
      ? pendingPlan.autoTopUpRate
      : null;
    const appliedAccount = pendingPlan.account;
    applyingPlan = true;
    el.confirmApply.disabled = true;
    el.confirmCancel.disabled = true;
    el.confirmApply.textContent = isDelete ? dict.deletingAccount : isDisable ? dict.disablingSite : dict.applying;
    try {
      await serviceRequest("apply", { id: pendingPlan.id });
      el.dialog.close();
      pendingPlan = null;
      openSignInKey = "";
      if (isDisable) {
        balanceMap.delete(appliedAccount);
        balanceLoadingIds.delete(appliedAccount);
        const targetRow = rows.find((r) => r._key === disableRowKey);
        if (targetRow) {
          await persistSiteDisabled(targetRow, true, { successMessage: dict.disabledSite });
        } else {
          setNotice("ok", dict.disabledSite);
          await Promise.all([refreshActiveProviders(), loadServiceAccounts({ retries: 4 })]);
        }
      } else if (isDelete) {
        accountDrafts.delete(appliedAccount);
        balanceMap.delete(appliedAccount);
        balanceLoadingIds.delete(appliedAccount);
        setNotice("ok", dict.deleteAccountSuccess);
        await Promise.all([refreshActiveProviders(), loadServiceAccounts({ retries: 4 })]);
        setTimeout(() => {
          if (window.magpie?.visible !== false) {
            refreshActiveProviders().then(() => render());
          }
        }, 1500);
      } else {
        balanceMap.delete(appliedAccount);
        let autoSaved = false;
        if (autoTopUpRowKey && autoTopUpRate) {
          const targetRow = rows.find((r) => r._key === autoTopUpRowKey && !r.isDraft && r._saved);
          if (targetRow && !Object.prototype.hasOwnProperty.call(targetRow.nativeDefaults || {}, "topUpRate")) {
            const prevDefaults = targetRow.nativeDefaults;
            const nextDefaults = applyAutoTopUpRate(targetRow._saved.nativeDefaults, autoTopUpRate);
            targetRow.nativeDefaults = applyAutoTopUpRate(targetRow.nativeDefaults, autoTopUpRate);
            const commitRows = rows
              .filter((r) => !r.isDraft && r._saved)
              .map((r) => ({
                ...savedSiteRow(r),
                nativeDefaults: r._key === targetRow._key ? nextDefaults : r._saved.nativeDefaults,
              }));
            autoSaved = await persistSiteRows(commitRows, {
              successMessage: dict.applySuccessWithTopUpRate(autoTopUpRate),
              silentError: true,
            });
            if (!autoSaved) {
              targetRow.nativeDefaults = prevDefaults;
            }
          }
        }
        if (!autoSaved) {
          setNotice("ok", dict.applySuccess);
          await Promise.all([refreshActiveProviders(), loadServiceAccounts({ retries: 4 })]);
        }
        const fresh = accounts.find((a) => a.id === appliedAccount);
        if (fresh) {
          accountDrafts.set(fresh.id, { mode: fresh.mode || fresh.modes?.[0] || "plugin", prune: false, applyConfig: false });
        }
        void refreshBalances({ accountId: appliedAccount, force: true });
      }
    } catch (err) {
      el.dialog.close();
      pendingPlan = null;
      setNotice("err", String(err?.message || err || ""));
    } finally {
      applyingPlan = false;
      el.confirmApply.disabled = false;
      el.confirmCancel.disabled = false;
      el.confirmApply.className = "btn btn-primary";
      el.confirmApply.textContent = t().confirmApply;
      render();
      reportSizeLater();
    }
  }

  function renderConfirmDialog(plan) {
    const dict = t();
    const isDelete = Boolean(plan.removeAccount);
    const isDisable = Boolean(plan.disableSite);
    const isDanger = isDelete || isDisable;
    el.confirmTitle.textContent = isDisable
      ? dict.confirmDisableSiteTitle
      : isDelete
        ? dict.confirmDeleteAccountTitle
        : dict.confirmTitle;
    el.confirmCancel.textContent = dict.cancel;
    el.confirmApply.className = isDanger ? "btn btn-danger-solid" : "btn btn-primary";
    el.confirmApply.textContent = isDisable
      ? (applyingPlan ? dict.disablingSite : dict.confirmDisableSiteApply)
      : isDelete
        ? (applyingPlan ? dict.deletingAccount : dict.confirmDeleteAccountApply)
        : (applyingPlan ? dict.applying : dict.confirmApply);
    const summaryParts = isDisable
      ? [
          plan.label,
          dict.confirmDisableSiteNote,
          plan.changes?.deleted?.length ? dict.confirmDeleteHint : "",
        ].filter(Boolean)
      : isDelete
        ? [
            plan.label,
            dict.confirmDeleteAccountNote,
            plan.changes?.deleted?.length
              ? dict.confirmDeleteHint
              : (!plan.changes?.updated?.length ? dict.confirmDeleteAccountNoProviders : ""),
          ].filter(Boolean)
        : [
            plan.label,
            plan.changes?.deleted?.length ? dict.confirmDeleteHint : "",
            plan.saveSession ? dict.confirmSaveSession : "",
            plan.applyConfig ? dict.confirmApplyConfigNote : "",
            typeof plan.autoTopUpRate === "number" && plan.autoTopUpRate > 0 ? dict.confirmAutoTopUpNote(plan.autoTopUpRate) : "",
          ].filter(Boolean);
    el.confirmSummary.textContent = summaryParts.join(" ");

    el.changes.replaceChildren();
    const titles = {
      created: dict.changeCreated,
      updated: dict.changeUpdated,
      deleted: dict.changeDeleted,
    };
    for (const action of CHANGE_ACTIONS) {
      const items = plan.changes?.[action] || [];
      if (!items.length) continue;
      const group = document.createElement("section");
      group.className = "change-group";
      const h = document.createElement("h3");
      if (action === "created") h.className = "is-created";
      if (action === "deleted") h.className = "is-deleted";
      const titleSpan = document.createElement("span");
      titleSpan.textContent = titles[action];
      const countSpan = document.createElement("span");
      countSpan.textContent = String(items.length);
      h.append(titleSpan, countSpan);

      const ul = document.createElement("ul");
      for (const item of items) {
        const li = document.createElement("li");
        const nameEl = document.createElement("span");
        nameEl.textContent = item.name;
        const note = item.cleared
          ? dict.changeCleared
          : item.accountOnly
            ? (item.role === "source" ? dict.changeAccountRemoved : dict.changeAccountAdded)
            : "";
        const sub = document.createElement("small");
        sub.textContent = note ? `${item.id} · ${note}` : item.id;
        li.append(nameEl, sub);
        ul.append(li);
      }
      group.append(h, ul);
      el.changes.append(group);
    }
    el.changes.hidden = el.changes.childElementCount === 0;

    const refs = plan.references || [];
    el.affected.hidden = !refs.length;
    el.affectedTitle.textContent = dict.affectedTitle;
    el.affectedHint.textContent = isDisable ? dict.affectedHintDisable : isDelete ? dict.affectedHintDelete : dict.affectedHint;
    const refKind = { agent: dict.refAgent, group: dict.refGroup, provider: dict.refProvider };
    el.affectedList.replaceChildren(...refs.map((ref) => {
      const li = document.createElement("li");
      li.textContent = `${refKind[ref.type] || ref.type} ${ref.name}: ${ref.models.join(", ")}`;
      return li;
    }));
  }

  // ---- UI Components ----

  function createAvatar(row, title, host, discoveredIcon = "") {
    const box = document.createElement("span");
    const rawIcon = typeof row.icon === "string" && /^data:image\//i.test(row.icon.trim())
      ? row.icon.trim()
      : typeof discoveredIcon === "string" && /^data:image\//i.test(discoveredIcon.trim())
        ? discoveredIcon.trim()
        : "";
    box.className = rawIcon
      ? "site-avatar has-img"
      : `site-avatar tone-${toneOf(host || title || row._key)}`;
    box.setAttribute("aria-hidden", "true");
    if (rawIcon) {
      const img = document.createElement("img");
      img.src = rawIcon;
      img.alt = "";
      box.append(img);
    } else {
      box.textContent = monogramOf(title, host);
    }
    return box;
  }

  function createSegmented(items, activeValue, { disabled = false, onChange }) {
    const group = document.createElement("div");
    group.className = "seg-group";
    group.setAttribute("role", "radiogroup");
    for (const item of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "seg-btn" + (item.value === activeValue ? " is-active" : "");
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", String(item.value === activeValue));
      btn.textContent = item.label;
      if (item.tip) {
        btn.dataset.tip = item.tip;
        btn.title = item.tip;
      }
      btn.disabled = disabled;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (item.value !== activeValue) onChange(item.value);
      });
      group.append(btn);
    }
    return group;
  }

  function createField({ label, value, placeholder, type = "text", error, onInput, onKeyDown, disabled = false, autocomplete }) {
    const wrap = document.createElement("div");
    wrap.className = "field";
    const lbl = document.createElement("label");
    lbl.textContent = label;
    const input = document.createElement("input");
    input.type = type;
    input.value = value || "";
    input.placeholder = placeholder || "";
    input.disabled = disabled;
    if (autocomplete) input.autocomplete = autocomplete;
    if (error) input.classList.add("invalid");
    input.addEventListener("input", (e) => onInput(e.target.value));
    if (onKeyDown) input.addEventListener("keydown", onKeyDown);
    wrap.append(lbl, input);
    if (error) {
      const errEl = document.createElement("span");
      errEl.className = "field-error";
      errEl.textContent = error;
      wrap.append(errEl);
    }
    return { wrap, input };
  }

  function createInlineModeControls(acc, dict, { disabled = false } = {}) {
    const draft = getAccountDraft(acc);
    const currentModes = Array.isArray(acc.modes) ? acc.modes : [];
    const currentPrimary = acc.mode || currentModes[0] || "";
    const isSwitching = currentPrimary && draft.mode !== currentPrimary;
    const canPrune = draft.mode !== "plugin" && currentModes.includes(draft.mode);
    const busy = globalBusy || Boolean(savingKey) || disabled;

    const wrap = document.createElement("div");
    wrap.className = "inline-account-bar";

    const seg = createSegmented(
      modeItems(dict),
      draft.mode,
      {
        disabled: busy,
        onChange: (nextMode) => {
          draft.mode = nextMode;
          if (nextMode === "plugin" || !currentModes.includes(nextMode)) {
            draft.prune = false;
            draft.applyConfig = false;
          }
          render();
        },
      },
    );

    const actionBtn = document.createElement("button");
    actionBtn.type = "button";
    actionBtn.className = "btn btn-sm " + (isSwitching ? "btn-primary" : "btn-subtle");
    actionBtn.textContent = isSwitching ? dict.actionSwitch : dict.actionSync;
    const actionTip = isSwitching ? dict.actionSwitchTip : dict.actionSyncTip;
    actionBtn.dataset.tip = actionTip;
    actionBtn.title = actionTip;
    actionBtn.disabled = busy;
    actionBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      runPreview({
        account: acc.id,
        mode: draft.mode,
        prune: canPrune && draft.prune,
        applyConfig: canPrune && Boolean(draft.applyConfig),
      });
    });

    wrap.append(seg, actionBtn);
    return { wrap, draft, canPrune };
  }

  function createBalanceBadge(acc, dict, { ownerRow = null } = {}) {
    const entry = balanceMap.get(acc.id);
    const loading = balanceLoadingIds.has(acc.id);
    const expired = !loading && !entry?.balance && entry?.signIn === "expired";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.disabled = globalBusy || Boolean(savingKey) || loading;
    let cls = "balance-pill";
    let text = dict.balanceCheck;
    let tip = dict.balanceRetryTip;

    if (loading) {
      cls += " is-loading";
      text = entry?.balance ? `${entry.balance} …` : dict.balanceLoading;
      tip = dict.balanceRefreshTip;
    } else if (entry?.balance) {
      const low = typeof entry.amount === "number" && Number.isFinite(entry.amount) && entry.amount <= 0;
      cls += low ? " is-zero" : " is-ok";
      text = entry.balance;
      tip = dict.balanceRefreshTip;
    } else if (expired) {
      cls += " is-warn";
      text = dict.balanceExpired;
      tip = dict.balanceExpiredTip;
      btn.setAttribute("aria-expanded", String(openSignInKey === reauthKeyFor(acc.id)));
    } else if (entry?.error) {
      cls += " is-err";
      text = dict.balanceUnavailable;
      tip = `${entry.error} · ${dict.balanceRetryTip}`;
    } else {
      cls += " is-muted";
    }

    btn.className = cls;
    btn.textContent = text;
    btn.dataset.tip = tip;
    btn.title = tip;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (expired) {
        openReauthDrawer(acc, ownerRow);
      } else {
        refreshBalances({ accountId: acc.id, force: true });
      }
    });
    return btn;
  }

  function createAccountSubRow(acc, dict, { disabled = false, showSite = true, ownerRow = null } = {}) {
    const currentModes = Array.isArray(acc.modes) ? acc.modes : [];
    const { wrap: controls, draft, canPrune } = createInlineModeControls(acc, dict, { disabled });
    const busy = globalBusy || Boolean(savingKey);

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "btn btn-sm btn-ghost btn-danger";
    deleteBtn.textContent = dict.actionDeleteAccount;
    deleteBtn.dataset.tip = dict.actionDeleteAccountTip;
    deleteBtn.title = dict.actionDeleteAccountTip;
    deleteBtn.disabled = busy;
    deleteBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      runPreview({ account: acc.id, mode: "delete" });
    });
    controls.append(deleteBtn);

    const box = document.createElement("div");
    box.className = "account-row";

    const line = document.createElement("div");
    line.className = "account-row-line";

    const identity = document.createElement("div");
    identity.className = "account-identity";
    const emailEl = document.createElement("span");
    emailEl.className = "account-email";
    emailEl.textContent = accountDisplayText(acc, { showSite });
    identity.append(emailEl);

    for (const m of currentModes) {
      const pill = document.createElement("span");
      pill.className = "mode-pill" + (m !== "plugin" ? " is-native" : "");
      pill.textContent = dict.currentModePrefix + modeFullLabel(m, dict);
      identity.append(pill);
    }
    if (!disabled) {
      identity.append(createBalanceBadge(acc, dict, { ownerRow }));
    }

    line.append(identity, controls);

    const metaRow = document.createElement("div");
    metaRow.className = "account-meta-row";
    const hint = document.createElement("p");
    hint.className = "field-hint";
    hint.textContent = modeHint(draft.mode, dict);
    metaRow.append(hint);

    if (canPrune) {
      const checks = document.createElement("div");
      checks.className = "account-meta-checks";

      const applyCfgLbl = document.createElement("label");
      applyCfgLbl.className = "check-label";
      applyCfgLbl.title = dict.applyConfigTip;
      const applyCfgCb = document.createElement("input");
      applyCfgCb.type = "checkbox";
      applyCfgCb.checked = !!draft.applyConfig;
      applyCfgCb.disabled = busy || disabled;
      applyCfgCb.addEventListener("change", () => { draft.applyConfig = applyCfgCb.checked; });
      applyCfgLbl.append(applyCfgCb, document.createTextNode(dict.applyConfigLabel));

      const pruneLbl = document.createElement("label");
      pruneLbl.className = "check-label";
      pruneLbl.title = dict.pruneTip;
      const pruneCb = document.createElement("input");
      pruneCb.type = "checkbox";
      pruneCb.checked = !!draft.prune;
      pruneCb.disabled = busy || disabled;
      pruneCb.addEventListener("change", () => { draft.prune = pruneCb.checked; });
      pruneLbl.append(pruneCb, document.createTextNode(dict.pruneLabel));

      checks.append(applyCfgLbl, pruneLbl);
      metaRow.append(checks);
    }

    box.append(line, metaRow);
    if (!disabled && openSignInKey === reauthKeyFor(acc.id)) {
      box.append(createSignInDrawer({
        drawerKey: reauthKeyFor(acc.id),
        slotId: acc.slotId || "",
        fixedSite: acc.site,
        reauthAccount: acc,
        dict,
      }));
    }
    return box;
  }

  function createSignInDrawer({ drawerKey, slotId = "", fixedSite = "", reauthAccount = null, dict }) {
    const isReauth = Boolean(reauthAccount);
    const defaultMethod = isReauth
      ? (reauthAccount.authMethod === "newapi" || reauthAccount.siteType === "newapi"
          ? "newapi"
          : reauthAccount.authMethod === "token"
            ? "token"
            : "password")
      : "password";
    const draft = getSignInDraft(drawerKey, reauthAccount?.mode || "group", {
      method: defaultMethod,
      email: reauthAccount?.email || "",
      userId: reauthAccount?.userId != null ? String(reauthAccount.userId) : "",
    });
    if (isReauth && !draft.email && reauthAccount.email) draft.email = reauthAccount.email;
    if (isReauth && !draft.userId && reauthAccount.userId != null) draft.userId = String(reauthAccount.userId);
    const drawer = document.createElement("div");
    drawer.className = isReauth ? "signin-drawer is-reauth" : "signin-drawer";

    const top = document.createElement("div");
    top.className = "signin-top";

    const methodSeg = createSegmented(
      [
        { value: "password", label: dict.methodPassword },
        { value: "token", label: dict.methodToken },
        { value: "newapi", label: dict.methodNewApi },
      ],
      draft.method,
      {
        disabled: globalBusy,
        onChange: (nextMethod) => {
          draft.method = nextMethod;
          render();
        },
      },
    );

    top.append(methodSeg);
    if (!isReauth) {
      const modeSeg = createSegmented(
        modeItems(dict),
        draft.mode,
        {
          disabled: globalBusy,
          onChange: (nextMode) => {
            draft.mode = nextMode;
            render();
          },
        },
      );
      top.append(modeSeg);
    } else {
      const reauthNote = document.createElement("span");
      reauthNote.className = "field-hint";
      reauthNote.textContent = dict.reauthHeading;
      top.append(reauthNote);
    }
    drawer.append(top);

    const submitBtn = document.createElement("button");
    submitBtn.type = "button";
    submitBtn.className = "btn btn-sm btn-primary";
    submitBtn.textContent = isReauth ? dict.actionUpdateCredentials : dict.actionLoginPreview;

    const updateReady = () => {
      const hasSite = Boolean(fixedSite || draft.site.trim());
      const hasCreds = draft.method === "token"
        ? validateBrowserTokenJson(draft.token)
        : draft.method === "newapi"
          ? validateNewApiTokenInput(draft.token) && validateNewApiUserId(draft.userId)
          : Boolean(draft.email.trim() && draft.password);
      submitBtn.disabled = globalBusy || !hasSite || !hasCreds;
    };

    const onEnter = (e) => {
      if (e.key === "Enter" && !submitBtn.disabled) {
        e.preventDefault();
        submitBtn.click();
      } else if (e.key === "Escape") {
        e.preventDefault();
        openSignInKey = "";
        render();
      }
    };

    const fields = document.createElement("div");
    fields.className = "signin-fields";

    if (!fixedSite) {
      fields.append(createField({
        label: dict.siteLabel,
        value: draft.site,
        placeholder: dict.sitePlaceholder,
        type: "url",
        disabled: globalBusy,
        autocomplete: "url",
        onInput: (val) => { draft.site = val; updateReady(); },
        onKeyDown: onEnter,
      }).wrap);
    }

    if (draft.method === "password") {
      fields.append(
        createField({
          label: dict.emailLabel,
          value: draft.email,
          placeholder: dict.emailPlaceholder,
          type: "email",
          disabled: globalBusy,
          autocomplete: "username",
          onInput: (val) => { draft.email = val; updateReady(); },
          onKeyDown: onEnter,
        }).wrap,
        createField({
          label: dict.passwordLabel,
          value: draft.password,
          placeholder: dict.passwordPlaceholder,
          type: "password",
          disabled: globalBusy,
          autocomplete: "current-password",
          onInput: (val) => { draft.password = val; updateReady(); },
          onKeyDown: onEnter,
        }).wrap,
      );
    } else if (draft.method === "newapi") {
      const tokErrEl = document.createElement("span");
      tokErrEl.className = "field-error";
      tokErrEl.hidden = true;
      const uidErrEl = document.createElement("span");
      uidErrEl.className = "field-error";
      uidErrEl.hidden = true;
      const updateNewApiValidity = () => {
        const trimmed = String(draft.token || "").trim();
        const invalidTok = Boolean(trimmed) && !validateNewApiTokenInput(trimmed);
        tokField.input.classList.toggle("invalid", invalidTok);
        tokErrEl.hidden = !invalidTok;
        tokErrEl.textContent = invalidTok ? dict.newApiTokenInvalid : "";

        const uidTrimmed = String(draft.userId || "").trim();
        const invalidUid = Boolean(uidTrimmed) && !validateNewApiUserId(uidTrimmed);
        uidField.input.classList.toggle("invalid", invalidUid);
        uidErrEl.hidden = !invalidUid;
        uidErrEl.textContent = invalidUid ? dict.newApiUserIdInvalid : "";
      };
      const tokField = createField({
        label: dict.newApiTokenLabel,
        value: draft.token,
        placeholder: dict.newApiTokenPlaceholder,
        type: "password",
        disabled: globalBusy,
        autocomplete: "off",
        onInput: (val) => {
          draft.token = val;
          updateNewApiValidity();
          updateReady();
        },
        onKeyDown: onEnter,
      });
      const uidField = createField({
        label: dict.newApiUserIdLabel,
        value: draft.userId,
        placeholder: dict.newApiUserIdPlaceholder,
        type: "text",
        disabled: globalBusy,
        autocomplete: "off",
        onInput: (val) => {
          draft.userId = val;
          updateNewApiValidity();
          updateReady();
        },
        onKeyDown: onEnter,
      });
      const tokHint = document.createElement("p");
      tokHint.className = "field-hint";
      tokHint.textContent = dict.newApiTokenHint;
      tokField.wrap.append(tokErrEl);
      uidField.wrap.append(uidErrEl, tokHint);
      updateNewApiValidity();
      fields.append(tokField.wrap, uidField.wrap);
    } else {
      const tokErrEl = document.createElement("span");
      tokErrEl.className = "field-error";
      tokErrEl.hidden = true;
      const updateTokenValidity = () => {
        const trimmed = String(draft.token || "").trim();
        const invalid = Boolean(trimmed) && !validateBrowserTokenJson(trimmed);
        tokField.input.classList.toggle("invalid", invalid);
        tokErrEl.hidden = !invalid;
        tokErrEl.textContent = invalid ? dict.tokenInvalid : "";
      };
      const tokField = createField({
        label: dict.tokenLabel,
        value: draft.token,
        placeholder: dict.tokenPlaceholder,
        type: "password",
        disabled: globalBusy,
        autocomplete: "off",
        onInput: (val) => {
          draft.token = val;
          updateTokenValidity();
          updateReady();
        },
        onKeyDown: onEnter,
      });
      const tokHint = document.createElement("p");
      tokHint.className = "field-hint";
      tokHint.textContent = dict.tokenHint;

      const snippetBox = document.createElement("div");
      snippetBox.className = "token-snippet-box";
      const snippetCode = document.createElement("code");
      snippetCode.className = "token-snippet-code";
      snippetCode.textContent = dict.tokenSnippet;
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "btn btn-sm btn-subtle token-snippet-copy";
      copyBtn.textContent = dict.tokenCopy;
      copyBtn.addEventListener("click", async () => {
        let ok = false;
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(dict.tokenSnippet);
            ok = true;
          }
        } catch {}
        if (!ok) {
          try {
            const ta = document.createElement("textarea");
            ta.value = dict.tokenSnippet;
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.append(ta);
            ta.select();
            ok = document.execCommand("copy");
            ta.remove();
          } catch {}
        }
        if (ok) {
          copyBtn.textContent = dict.tokenCopied;
          setTimeout(() => { copyBtn.textContent = dict.tokenCopy; }, 1500);
        }
      });
      snippetBox.append(snippetCode, copyBtn);

      tokField.wrap.append(tokErrEl, tokHint, snippetBox);
      updateTokenValidity();
      fields.append(tokField.wrap);
    }
    drawer.append(fields);

    const footer = document.createElement("div");
    footer.className = "signin-footer";

    if (isReauth) {
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "btn btn-sm btn-ghost";
      retryBtn.textContent = dict.balanceRetryBtn;
      retryBtn.disabled = globalBusy || balanceLoadingIds.has(reauthAccount.id);
      retryBtn.addEventListener("click", () => {
        refreshBalances({ accountId: reauthAccount.id, force: true });
      });
      footer.append(retryBtn);
    } else {
      const hint = document.createElement("p");
      hint.className = "field-hint";
      hint.textContent = modeHint(draft.mode, dict);
      footer.append(hint);
    }

    const actions = document.createElement("div");
    actions.className = "signin-footer-actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn btn-sm btn-ghost";
    cancelBtn.textContent = dict.cancel;
    cancelBtn.disabled = globalBusy;
    cancelBtn.addEventListener("click", () => {
      openSignInKey = "";
      render();
    });

    submitBtn.addEventListener("click", () => {
      if (isReauth) {
        const payload = {
          account: reauthAccount.id,
          method: draft.method,
        };
        if (draft.method === "token") {
          if (!validateBrowserTokenJson(draft.token)) {
            setNotice("err", dict.tokenInvalid);
            return;
          }
          payload.token = draft.token;
        } else if (draft.method === "newapi") {
          if (!validateNewApiTokenInput(draft.token)) {
            setNotice("err", dict.newApiTokenInvalid);
            return;
          }
          if (!validateNewApiUserId(draft.userId)) {
            setNotice("err", dict.newApiUserIdInvalid);
            return;
          }
          payload.token = draft.token;
          if (String(draft.userId || "").trim()) payload.userId = String(draft.userId).trim();
        } else {
          payload.email = draft.email;
          payload.password = draft.password;
        }
        runReauth(payload, { clearSecretsFrom: draft });
        return;
      }
      const ownerRow = rows.find((r) => r._key === drawerKey);
      const wantsAutoTopUp = Boolean(
        ownerRow?._saved?.autoReadTopUpRate &&
        !Object.prototype.hasOwnProperty.call(ownerRow.nativeDefaults || {}, "topUpRate")
      );
      const payload = {
        account: "",
        slot: slotId,
        site: fixedSite || draft.site.trim(),
        method: draft.method,
        mode: draft.mode,
        prune: false,
        ...(wantsAutoTopUp ? { autoReadTopUpRate: true } : {}),
      };
      if (draft.method === "token") {
        if (!validateBrowserTokenJson(draft.token)) {
          setNotice("err", dict.tokenInvalid);
          return;
        }
        payload.token = draft.token;
      } else if (draft.method === "newapi") {
        if (!validateNewApiTokenInput(draft.token)) {
          setNotice("err", dict.newApiTokenInvalid);
          return;
        }
        if (!validateNewApiUserId(draft.userId)) {
          setNotice("err", dict.newApiUserIdInvalid);
          return;
        }
        payload.token = draft.token;
        if (String(draft.userId || "").trim()) payload.userId = String(draft.userId).trim();
      } else {
        payload.email = draft.email;
        payload.password = draft.password;
      }
      runPreview(payload, { clearSecretsFrom: draft, ...(wantsAutoTopUp ? { autoTopUpRowKey: drawerKey } : {}) });
    });

    updateReady();
    actions.append(cancelBtn, submitBtn);
    footer.append(actions);
    drawer.append(footer);
    return drawer;
  }

  function previewOptionsJson() {
    const nd = sanitizeNativeConfig(options.nativeDefaults);
    const autoSyncKeys = configuredAutoSync(options);
    return {
      ...(autoSyncKeys !== undefined ? { autoSyncKeys } : {}),
      ...(validAutoSyncInterval(options.autoSyncIntervalMinutes) ? { autoSyncIntervalMinutes: options.autoSyncIntervalMinutes } : {}),
      ...(Object.keys(nd).length ? { nativeDefaults: nd } : {}),
      ...rowsToOptions(rows),
    };
  }

  async function persistGlobalNativeDefaults(nextDefaults, { onError = null } = {}) {
    const dict = t();
    const cleaned = nativeDefaultsWithRateReset(options.nativeDefaults, nextDefaults);
    const { nativeDefaults: _old, ...rest } = options;
    const autoSyncKeys = configuredAutoSync(options);
    if (autoSyncKeys !== undefined) rest.autoSyncKeys = autoSyncKeys;
    if (isOnServiceOrigin() && serviceKey) {
      rest.nativeSyncSession = { key: serviceKey, expires: Date.now() + 15 * 60_000 };
    }
    const payload = Object.keys(cleaned).length ? { ...rest, nativeDefaults: cleaned } : rest;
    savingKey = "__global_native__";
    render();
    try {
      const saved = await window.magpie.options.set(payload);
      options = saved || payload;
      setNotice("ok", dict.nativeSaved);
      if (isOnServiceOrigin()) {
        await loadServiceAccounts({ retries: 6 });
      }
      return true;
    } catch (err) {
      const msg = String(err?.message || err || "");
      const friendly = /once a second|429/i.test(msg) ? dict.errRateLimit : dict.saveFailed + msg;
      if (typeof onError === "function") onError(friendly);
      else setNotice("err", friendly);
      return false;
    } finally {
      savingKey = "";
      render();
    }
  }

  async function persistSiteNativeDefaults(row, nextDefaults, { onError = null, successMessage = undefined } = {}) {
    const dict = t();
    const previousDefaults = row.nativeDefaults;
    const cleaned = nativeDefaultsWithRateReset(row._saved?.nativeDefaults, nextDefaults);
    row.nativeDefaults = cleaned;
    if (row.isDraft || !row._saved) {
      setNotice("info", dict.nativeDraftUpdated);
      render();
      return true;
    }
    const commitRows = rows
      .filter((r) => !r.isDraft && r._saved)
      .map((r) => ({
        ...savedSiteRow(r),
        nativeDefaults: r._key === row._key ? cleaned : r._saved.nativeDefaults,
      }));
    const ok = await persistSiteRows(commitRows, {
      successMessage: successMessage === undefined ? dict.nativeSaved : successMessage,
      savedKey: "",
      onError,
    });
    if (!ok) {
      row.nativeDefaults = previousDefaults;
      render();
    }
    return ok;
  }

  /** Find the active native-mode account bound to a saved, enabled site row. */
  function nativeApplyTargetForRow(row) {
    if (!row || row.isDraft || !row._saved || row.disabled || serviceState !== "ready") return null;
    if (normalizeRowSnapshot(row).site !== row._saved.site) return null;
    const check = validateSiteUrl(row.site);
    if (!check.ok || !check.normalized) return null;
    const idx = rows.indexOf(row);
    if (idx < 0) return null;
    const providerId = computeProviderIds(rows)[idx];
    const acc = accounts.find((a) => a.slotId === providerId && a.site === check.normalized);
    if (!acc) return null;
    const nativeModes = (Array.isArray(acc.modes) ? acc.modes : []).filter((m) => m === "group" || m === "site");
    if (!nativeModes.length) return null;
    const mode = nativeModes.includes(acc.mode) ? acc.mode : nativeModes[0];
    return { account: acc.id, mode };
  }

  /** Show validation and save errors next to the scheduling controls. */
  function setSyncError(message = "") {
    el.syncError.textContent = message;
    el.syncError.classList.toggle("show", Boolean(message));
  }

  /** Open the scheduling dialog using the saved site list so unsaved site edits stay separate. */
  function openSyncSettings() {
    const dict = t();
    el.syncTitle.textContent = dict.autoSyncTitle;
    el.syncHint.textContent = dict.autoSyncHint;
    el.syncDefaultLabel.textContent = dict.autoSyncDefault;
    el.syncDefault.checked = configuredAutoSync(options) === true;
    el.syncIntervalLabel.textContent = dict.autoSyncInterval;
    el.syncInterval.max = NATIVE_SYNC_MAX_MINUTES;
    const minutes = options.autoSyncIntervalMinutes;
    el.syncInterval.value = String(validAutoSyncInterval(minutes) ? minutes : NATIVE_SYNC_DEFAULT_MINUTES);
    el.syncCancel.textContent = dict.cancel;
    el.syncSave.textContent = dict.save;
    setSyncError();
    el.syncSites.replaceChildren();
    syncOverrideInputs.clear();
    for (const row of rows) {
      if (row.isDraft || !row._saved?.site) continue;
      const saved = row._saved;
      const label = document.createElement("label");
      label.className = "sync-site-row";
      const name = document.createElement("span");
      name.className = "sync-site-name";
      name.textContent = saved.name || siteHostOf(saved.site);
      name.title = saved.site;
      const select = document.createElement("select");
      select.className = "sync-site-select";
      for (const [value, text] of [["", dict.autoSyncInherit], ["on", dict.autoSyncOn], ["off", dict.autoSyncOff]]) {
        const item = document.createElement("option");
        item.value = value;
        item.textContent = text;
        select.append(item);
      }
      select.value = saved.autoSyncKeys === true ? "on" : saved.autoSyncKeys === false ? "off" : "";
      syncOverrideInputs.set(row._key, select);
      label.append(name, select);
      el.syncSites.append(label);
    }
    el.syncDialog.showModal();
  }

  /** Save only the schedule and saved site values, leaving inline site drafts unsaved. */
  async function saveSyncSettings() {
    if (el.syncSave.disabled) return;
    const minutes = Number(el.syncInterval.value);
    if (!validAutoSyncInterval(minutes)) {
      setSyncError(t().autoSyncIntervalError(NATIVE_SYNC_MAX_MINUTES));
      el.syncInterval.focus();
      return;
    }
    const commitRows = rows.filter((row) => !row.isDraft && row._saved).map((row) => {
      const saved = savedSiteRow(row);
      const value = syncOverrideInputs.get(row._key)?.value;
      if (value !== undefined) saved.autoSyncKeys = value === "" ? undefined : value === "on";
      return saved;
    });
    setSyncError();
    el.syncSave.disabled = true;
    el.syncCancel.disabled = true;
    try {
      const ok = await persistSiteRows(commitRows, {
        globalAutoSyncKeys: el.syncDefault.checked,
        autoSyncIntervalMinutes: minutes,
        successMessage: t().autoSyncSaved,
        onError: setSyncError,
      });
      if (ok) el.syncDialog.close();
    } finally {
      el.syncSave.disabled = false;
      el.syncCancel.disabled = false;
    }
  }

  // ---- Magpie-Style Native Provider Config Modal ----

  function nativeModalError(msg) {
    if (!el.nativeDialogError) return;
    el.nativeDialogError.className = "notice err native-dialog-error" + (msg ? " show" : "");
    el.nativeDialogError.textContent = msg || "";
  }

  function nativeBaseFor(scope) {
    if (scope === "site") {
      return { ...NATIVE_FIELD_DEFAULTS, ...sanitizeNativeConfig(options.nativeDefaults) };
    }
    return { ...NATIVE_FIELD_DEFAULTS };
  }

  function formatExtraBody(val) {
    if (!isObject(val) || !Object.keys(val).length) return "";
    try { return JSON.stringify(val, null, 2); } catch { return ""; }
  }

  function headersToPairs(obj) {
    const entries = isObject(obj) ? Object.entries(obj) : [];
    return entries.length ? entries.map(([k, v]) => [k, v]) : [["", ""]];
  }

  function proxyKindOf(val) {
    const s = String(val || "").trim();
    if (!s) return "";
    if (s === "direct") return "direct";
    return "custom";
  }

  function openNativeModal({ scope, row = null }) {
    const dict = t();
    const initial = scope === "site"
      ? sanitizeNativeConfig(row?.nativeDefaults)
      : sanitizeNativeConfig(options.nativeDefaults);
    const base = nativeBaseFor(scope);
    const eff = (f) => (Object.prototype.hasOwnProperty.call(initial, f) ? initial[f] : base[f]);
    const effProxy = eff("proxy") || "";
    const advStats = countNativeFieldStatuses(initial, {
      scope,
      globalConfig: options.nativeDefaults,
      keys: NATIVE_ADVANCED_KEYS,
    });
    const advOpen = scope === "site" ? advStats.siteCount > 0 : advStats.modifiedCount > 0;
    nativeModal = {
      scope,
      rowKey: row ? row._key : "",
      title: row ? (row.name.trim() || siteHostOf(row.site) || dict.unnamed) : "",
      draft: JSON.parse(JSON.stringify(initial)),
      touched: new Set(Object.keys(initial).filter((field) => field in NATIVE_FIELD_DEFAULTS)),
      rawText: {
        nameTemplate: eff("nameTemplate") || "",
        contexts: eff("contexts") || "",
        maxConcurrency: eff("maxConcurrency") == null ? "" : String(eff("maxConcurrency")),
        maxAccounts: eff("maxAccounts") == null ? "" : String(eff("maxAccounts")),
        maxRPM: eff("maxRPM") == null ? "" : String(eff("maxRPM")),
        maxSessions: eff("maxSessions") == null ? "" : String(eff("maxSessions")),
        queueLimit: eff("queueLimit") == null ? "" : String(eff("queueLimit")),
        queueWait: eff("queueWait") == null ? "" : String(eff("queueWait")),
        firstToken: eff("firstToken") == null ? "" : String(eff("firstToken")),
        priceRate: eff("priceRate") == null ? "" : String(eff("priceRate")),
        topUpRate: eff("topUpRate") == null ? "" : String(eff("topUpRate")),
        rateReadHours: eff("rateReadHours") == null ? "" : String(eff("rateReadHours")),
        balancePath: eff("balancePath") || "",
        extraBody: formatExtraBody(eff("extraBody")),
        replyHeaders: Array.isArray(eff("replyHeaders")) ? eff("replyHeaders").join(", ") : "",
        passHeaders: Array.isArray(eff("passHeaders")) ? eff("passHeaders").join(", ") : "",
        proxyKind: proxyKindOf(effProxy),
        proxyUrl: proxyKindOf(effProxy) === "custom" ? effProxy : "",
        catalog: eff("catalog") || "",
      },
      headerRows: headersToPairs(eff("headers")),
      advOpen,
      topUpReading: false,
      topUpNote: null,
    };
    nativeModalError("");
    renderNativeModal();
    if (!el.nativeDialog.open) el.nativeDialog.showModal();
    reportSizeLater();
  }

  function closeNativeModal() {
    nativeModal = null;
    nativeModalError("");
    if (el.nativeDialog?.open) el.nativeDialog.close();
    reportSizeLater();
  }

  function renderNativeModal() {
    if (!nativeModal || !el.nativeDialogBody) return;
    const dict = t();
    const state = nativeModal;
    const isSite = state.scope === "site";
    const base = nativeBaseFor(state.scope);
    const hasOverride = (field) => state.touched.has(field);
    const valOf = (field) => (hasOverride(field) ? state.draft[field] : base[field]);

    const setField = (field, value, rerender = false) => {
      state.touched.add(field);
      state.draft[field] = value;
      if (rerender) renderNativeModal();
    };

    const resetSingleField = (field) => {
      state.touched.delete(field);
      delete state.draft[field];
      if (field === "topUpRate") state.topUpNote = null;
      const inherited = base[field];
      if (field === "headers") state.headerRows = headersToPairs(inherited);
      else if (field === "extraBody") state.rawText.extraBody = formatExtraBody(inherited);
      else if (field === "replyHeaders" || field === "passHeaders") {
        state.rawText[field] = Array.isArray(inherited) ? inherited.join(", ") : "";
      } else if (field === "proxy") {
        const k = proxyKindOf(inherited);
        state.rawText.proxyKind = k;
        state.rawText.proxyUrl = k === "custom" ? inherited : "";
      } else if (field in state.rawText) {
        state.rawText[field] = inherited == null ? "" : String(inherited);
      }
      nativeModalError("");
      renderNativeModal();
    };

    const currentFieldValue = (field) => {
      if (field === "headers") return state.headerRows;
      if (field === "proxy") {
        return state.rawText.proxyKind === "custom" ? state.rawText.proxyUrl : state.rawText.proxyKind;
      }
      if (field in state.rawText) return state.rawText[field];
      return hasOverride(field) ? state.draft[field] : base[field];
    };

    const rowEntries = [];
    const makeStaticBadge = (kind, text, tip = "") => {
      const span = document.createElement("span");
      span.className = `ed-badge is-static is-${kind}`;
      span.textContent = text;
      if (tip) span.title = tip;
      return span;
    };

    el.nativeDialogTitle.textContent = isSite ? dict.siteNativeTitle(state.title) : dict.globalNativeTitle;
    el.nativeDialogScope.textContent = isSite ? dict.scopeSite : dict.scopeGlobal;
    el.nativeDialogSubtitle.textContent = isSite ? dict.siteNativeSub : dict.globalNativeSub;
    el.nativeDialogReset.textContent = isSite ? dict.nativeResetSite : dict.nativeResetGlobal;
    el.nativeDialogCancel.textContent = dict.cancel;
    el.nativeDialogSave.textContent = dict.save;
    if (el.nativeDialogSaveApply) {
      const siteRow = isSite ? rows.find((r) => r._key === state.rowKey) : null;
      const canApply = Boolean(isSite && nativeApplyTargetForRow(siteRow));
      el.nativeDialogSaveApply.hidden = !canApply;
      el.nativeDialogSaveApply.textContent = dict.saveAndApply;
      el.nativeDialogSaveApply.title = dict.saveAndApplyTip;
      el.nativeDialogSaveApply.dataset.tip = dict.saveAndApplyTip;
    }

    const addRow = (grid, { label, fields = [], control, hint = "", top = false }) => {
      const lbl = document.createElement("label");
      lbl.className = "ed-label" + (top ? " is-top" : "");
      const badgeSlot = document.createElement("span");
      badgeSlot.className = "ed-badge-slot";
      lbl.append(badgeSlot, document.createTextNode(label));
      rowEntries.push({ lbl, badgeSlot, fields });
      const ctl = document.createElement("div");
      ctl.className = "ed-ctl";
      if (Array.isArray(control)) ctl.append(...control);
      else ctl.append(control);
      if (hint) {
        const h = document.createElement("p");
        h.className = "ed-hint";
        h.textContent = hint;
        ctl.append(h);
      }
      grid.append(lbl, ctl);
      return { lbl, ctl };
    };

    const makeSegs = (items, current, onPick) => {
      const box = document.createElement("div");
      box.className = "ed-segs";
      box.setAttribute("role", "radiogroup");
      for (const [value, text] of items) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "seg-btn" + (value === current ? " is-active" : "");
        b.setAttribute("role", "radio");
        b.setAttribute("aria-checked", String(value === current));
        b.textContent = text;
        b.addEventListener("click", () => { if (value !== current) onPick(value); });
        box.append(b);
      }
      return box;
    };

    const makeTick = (text, checked, onChange) => {
      const l = document.createElement("label");
      l.className = "ed-tick";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = !!checked;
      cb.addEventListener("change", () => onChange(cb.checked));
      l.append(cb, document.createTextNode(text));
      return l;
    };

    const makeInput = ({ value, placeholder = "", type = "text", cls = "", inputMode = "", onInput }) => {
      const inp = document.createElement("input");
      inp.type = type;
      inp.value = value ?? "";
      inp.placeholder = placeholder;
      if (cls) inp.className = cls;
      if (inputMode) inp.inputMode = inputMode;
      inp.addEventListener("input", () => onInput(inp.value));
      return inp;
    };

    const rootGrid = document.createElement("div");
    rootGrid.className = "ed-grid";

    // ---- Top Section: Provider Name Template, Models & Only Through Routing Groups ----
    const sampleSite = (isSite && state.title) ? state.title : "WYZ";
    const previewEl = document.createElement("div");
    previewEl.className = "ed-tpl-preview";
    const drawTplPreview = () => {
      const tpl = state.rawText.nameTemplate;
      const gName = renderNameTemplate(tpl, {
        site: sampleSite, group: "Claude", rate: "0.5x", key: "cc-main", keyId: "12", groupId: "7", platform: "anthropic", account: "user@example.com",
      });
      const sName = renderNameTemplate(tpl, {
        site: sampleSite, account: "user@example.com",
      });
      previewEl.replaceChildren();
      const s1 = document.createElement("span");
      s1.textContent = dict.edNamePreviewGroup;
      const sep = document.createElement("span");
      sep.textContent = "   |   ";
      const s2 = document.createElement("span");
      s2.textContent = dict.edNamePreviewSite;
      previewEl.append(s1, document.createTextNode(gName), sep, s2, document.createTextNode(sName));
    };
    const tplInput = makeInput({
      value: state.rawText.nameTemplate,
      placeholder: dict.edNameTemplatePh,
      onInput: (v) => {
        state.rawText.nameTemplate = v;
        state.touched.add("nameTemplate");
        drawTplPreview();
        syncBadges();
      },
    });
    const varsWrap = document.createElement("div");
    varsWrap.className = "ed-tpl-vars";
    for (const [token, desc] of [
      ["{site}", dict.edVarSite],
      ["{group}", dict.edVarGroup],
      ["{rate}", dict.edVarRate],
      ["{key}", dict.edVarKey],
      ["{keyId}", dict.edVarKeyId],
      ["{platform}", dict.edVarPlatform],
      ["{account}", dict.edVarAccount],
    ]) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "ed-tpl-chip";
      chip.textContent = `${token} ${desc}`;
      chip.addEventListener("click", () => {
        const cur = tplInput.value;
        const start = tplInput.selectionStart ?? cur.length;
        const end = tplInput.selectionEnd ?? cur.length;
        const before = cur.slice(0, start);
        const after = cur.slice(end);
        const needSep = before.trim() && !/[\s·|/\-—_,，:：(\[（【{]$/.test(before);
        const insert = (needSep ? " · " : "") + token;
        tplInput.value = before + insert + after;
        state.rawText.nameTemplate = tplInput.value;
        state.touched.add("nameTemplate");
        const caret = before.length + insert.length;
        tplInput.focus();
        try { tplInput.setSelectionRange(caret, caret); } catch {}
        drawTplPreview();
        syncBadges();
      });
      varsWrap.append(chip);
    }
    drawTplPreview();
    addRow(rootGrid, {
      label: dict.edNameTemplate,
      fields: ["nameTemplate"],
      control: [tplInput, varsWrap, previewEl],
      hint: dict.edNameTemplateHint,
      top: true,
    });

    const modelSeg = makeSegs(
      [
        ["all", dict.edModelAll],
        ["list", dict.edModelList],
        ["best", dict.edModelBest],
        ["free", dict.edModelFree],
        ["none", dict.edModelNone],
      ],
      valOf("modelSelection") || "all",
      (v) => setField("modelSelection", v, true),
    );
    const unlistedTick = makeTick(dict.edUnlisted, valOf("unlisted") === true, (checked) => {
      setField("unlisted", checked, true);
    });
    const unlistedHint = document.createElement("p");
    unlistedHint.className = "ed-hint";
    unlistedHint.textContent = dict.edUnlistedHint;

    addRow(rootGrid, {
      label: dict.edModels,
      fields: ["modelSelection", "unlisted"],
      control: [modelSeg, unlistedTick, unlistedHint],
      hint: dict.edModelsHint,
      top: true,
    });

    addRow(rootGrid, {
      label: dict.edRefreshEvery,
      fields: ["refreshEvery"],
      control: makeSegs(
        [["", dict.edRefreshManual], ["6h", dict.edRefresh6h], ["1d", dict.edRefresh1d]],
        valOf("refreshEvery") || "",
        (v) => setField("refreshEvery", v, true),
      ),
    });

    // ---- Advanced Disclosure (Magpie's exact 4 groups: Routing, Models, Limits & Cost, Connection) ----
    const advDetails = document.createElement("details");
    advDetails.className = "ed-adv";
    advDetails.open = state.advOpen;
    advDetails.addEventListener("toggle", () => {
      if (nativeModal) nativeModal.advOpen = advDetails.open;
    });
    const advSummary = document.createElement("summary");
    advSummary.textContent = dict.advToggle;
    advDetails.append(advSummary);

    const advGrid = document.createElement("div");
    advGrid.className = "ed-grid ed-adv-inner";

    const addSectionHead = (text) => {
      const head = document.createElement("div");
      head.className = "ed-adv-head";
      head.textContent = text;
      advGrid.append(head);
    };

    // 1. Routing
    addSectionHead(dict.secRouting);
    addRow(advGrid, {
      label: dict.edRouting,
      fields: ["routing"],
      control: makeSegs(
        [
          ["", dict.edRouteSmart],
          ["order", dict.edRouteOrder],
          ["drain", dict.edRouteDrain],
          ["rotate", dict.edRouteRotate],
          ["usage", dict.edRouteUsage],
          ["weight", dict.edRouteWeight],
          ["fast", dict.edRouteFast],
        ],
        valOf("routing") || "",
        (v) => setField("routing", v, true),
      ),
      top: true,
    });
    addRow(advGrid, {
      label: dict.edSink,
      fields: ["sink"],
      control: makeSegs(
        [["keep", dict.edSinkKeep], ["back", dict.edSinkBack]],
        valOf("sink") ? "back" : "keep",
        (v) => setField("sink", v === "back", true),
      ),
    });
    addRow(advGrid, {
      label: dict.edAffinity,
      fields: ["affinity"],
      control: makeSegs(
        [
          ["", dict.edAffAuto],
          ["session", dict.edAffSession],
          ["turn", dict.edAffTurn],
          ["off", dict.edAffOff],
          ["strict", dict.edAffStrict],
        ],
        valOf("affinity") || "",
        (v) => setField("affinity", v, true),
      ),
    });
    addRow(advGrid, {
      label: dict.edRests,
      fields: ["limitRestOff"],
      control: makeTick(dict.edRestsTick, !valOf("limitRestOff"), (checked) => setField("limitRestOff", !checked, true)),
      hint: dict.edRestsHint,
    });
    addRow(advGrid, {
      label: dict.edErrors,
      fields: ["passErrors"],
      control: makeSegs(
        [["magpie", dict.edErrMagpie], ["pass", dict.edErrPass]],
        valOf("passErrors") ? "pass" : "magpie",
        (v) => setField("passErrors", v === "pass", true),
      ),
    });
    addRow(advGrid, {
      label: dict.edStreaming,
      fields: ["streamOff"],
      control: makeTick(dict.edStreamTick, !valOf("streamOff"), (checked) => setField("streamOff", !checked, true)),
      hint: dict.edStreamHint,
    });

    // 2. Models
    addSectionHead(dict.secModels);
    addRow(advGrid, {
      label: dict.edContexts,
      fields: ["contexts"],
      control: makeInput({
        value: state.rawText.contexts,
        placeholder: dict.edContextsPh,
        onInput: (v) => { state.rawText.contexts = v; state.touched.add("contexts"); syncBadges(); },
      }),
      hint: dict.edContextsHint,
      top: true,
    });
    addRow(advGrid, {
      label: dict.edCompaction,
      fields: ["nativeCompaction"],
      control: makeTick(dict.edCompactionTick, !!valOf("nativeCompaction"), (checked) => setField("nativeCompaction", checked, true)),
    });
    addRow(advGrid, {
      label: dict.edWebSearch,
      fields: ["searches"],
      control: makeTick(dict.edWebSearchTick, !!valOf("searches"), (checked) => setField("searches", checked, true)),
    });
    addRow(advGrid, {
      label: dict.edCodexAsSent,
      fields: ["codexAsSent"],
      control: makeTick(dict.edCodexAsSentTick, !!valOf("codexAsSent"), (checked) => setField("codexAsSent", checked, true)),
    });

    // 3. Limits and cost
    addSectionHead(dict.secLimits);
    for (const [field, label, ph] of [
      ["maxConcurrency", dict.edMaxConcurrency, dict.edNoLimit],
      ["maxAccounts", dict.edMaxAccounts, dict.edNoLimit],
      ["maxRPM", dict.edMaxRPM, dict.edNoLimit],
      ["maxSessions", dict.edMaxSessions, dict.edNoLimit],
      ["queueLimit", dict.edQueueLimit, dict.edNoBound],
      ["queueWait", dict.edQueueWait, dict.edWaitForever],
      ["firstToken", dict.edFirstToken, dict.edDefault],
    ]) {
      addRow(advGrid, {
        label,
        fields: [field],
        control: makeInput({
          value: state.rawText[field],
          placeholder: ph,
          type: "number",
          cls: "ed-num",
          inputMode: "numeric",
          onInput: (v) => { state.rawText[field] = v; state.touched.add(field); syncBadges(); },
        }),
        top: true,
      });
    }
    addRow(advGrid, {
      label: dict.edPriceRate,
      fields: ["priceRate"],
      control: makeInput({
        value: state.rawText.priceRate,
        placeholder: dict.edPriceRatePh,
        cls: "ed-num",
        inputMode: "decimal",
        onInput: (v) => { state.rawText.priceRate = v; state.touched.add("priceRate"); syncBadges(); },
      }),
      hint: dict.edPriceRateHint,
      top: true,
    });
    let topUpNoteEl = null;
    let rateReadHoursRow = null;
    const isTopUpEnabled = () => Number(String(state.rawText.topUpRate ?? "").trim()) > 0;
    const topUpInput = makeInput({
      value: state.rawText.topUpRate,
      placeholder: dict.edTopUpRatePh,
      cls: "ed-num",
      inputMode: "decimal",
      onInput: (v) => {
        const prevOn = isTopUpEnabled();
        const hadNote = Boolean(topUpNoteEl && !topUpNoteEl.hidden);
        state.rawText.topUpRate = v;
        state.touched.add("topUpRate");
        state.topUpNote = null;
        if (topUpNoteEl) {
          topUpNoteEl.hidden = true;
          topUpNoteEl.textContent = "";
        }
        const nowOn = isTopUpEnabled();
        if (rateReadHoursRow) {
          rateReadHoursRow.lbl.hidden = !nowOn;
          rateReadHoursRow.ctl.hidden = !nowOn;
        }
        syncBadges();
        if (prevOn !== nowOn || hadNote) reportSizeLater();
      },
    });
    const rowIdx = isSite ? rows.findIndex((r) => r._key === state.rowKey) : -1;
    const targetRow = rowIdx >= 0 ? rows[rowIdx] : null;
    const targetSiteUrl = targetRow ? (validateSiteUrl(targetRow.site).normalized || "") : "";
    const targetSlotId = rowIdx >= 0 ? computeProviderIds(rows)[rowIdx] : "";
    let topUpControl = topUpInput;
    if (isSite && isOnServiceOrigin() && targetSiteUrl) {
      const actionWrap = document.createElement("div");
      actionWrap.className = "ed-inline-action";
      const btnReadTopUp = document.createElement("button");
      btnReadTopUp.type = "button";
      btnReadTopUp.className = "btn btn-sm btn-subtle";
      btnReadTopUp.textContent = state.topUpReading ? dict.edTopUpReading : dict.edTopUpReadBtn;
      btnReadTopUp.title = dict.edTopUpReadTip;
      btnReadTopUp.disabled = Boolean(state.topUpReading);
      btnReadTopUp.addEventListener("click", async () => {
        const modalRef = state;
        modalRef.topUpReading = true;
        modalRef.topUpNote = null;
        renderNativeModal();
        try {
          const res = await serviceRequest("site-recharge-rate", { site: targetSiteUrl, slot: targetSlotId }, { retries: 0 });
          if (nativeModal !== modalRef) return;
          if (res?.ok && typeof res.topUpRate === "number" && res.topUpRate > 0) {
            modalRef.rawText.topUpRate = String(res.topUpRate);
            modalRef.touched.add("topUpRate");
            modalRef.topUpNote = {
              kind: "ok",
              text: dict.edTopUpReadOk(res.multiplier, res.topUpRate, res.currency || ""),
            };
          } else {
            modalRef.topUpNote = {
              kind: "warn",
              text: res?.message || dict.edTopUpReadFailed,
            };
          }
        } catch (err) {
          if (nativeModal !== modalRef) return;
          modalRef.topUpNote = {
            kind: "warn",
            text: String(err?.message || dict.edTopUpReadFailed),
          };
        } finally {
          if (nativeModal === modalRef) {
            modalRef.topUpReading = false;
            renderNativeModal();
          }
        }
      });
      actionWrap.append(topUpInput, btnReadTopUp);
      topUpControl = actionWrap;
    }
    const topUpControls = [topUpControl];
    if (state.topUpNote?.text) {
      topUpNoteEl = document.createElement("p");
      topUpNoteEl.className = "ed-inline-note " + (state.topUpNote.kind === "ok" ? "is-ok" : "is-warn");
      topUpNoteEl.textContent = state.topUpNote.text;
      topUpControls.push(topUpNoteEl);
    }
    addRow(advGrid, {
      label: dict.edTopUpRate,
      fields: ["topUpRate"],
      control: topUpControls,
      hint: dict.edTopUpRateHint,
      top: true,
    });
    const showRateReadHours = isTopUpEnabled();
    rateReadHoursRow = addRow(advGrid, {
      label: dict.edRateReadHours,
      fields: ["rateReadHours"],
      control: makeInput({
        value: state.rawText.rateReadHours,
        placeholder: dict.edRateReadHoursPh,
        type: "number",
        cls: "ed-num",
        inputMode: "numeric",
        onInput: (v) => { state.rawText.rateReadHours = v; state.touched.add("rateReadHours"); syncBadges(); },
      }),
      top: true,
    });
    rateReadHoursRow.lbl.hidden = !showRateReadHours;
    rateReadHoursRow.ctl.hidden = !showRateReadHours;
    addRow(advGrid, {
      label: dict.edCountFree,
      fields: ["countFree"],
      control: makeTick(dict.edCountFreeTick, !!valOf("countFree"), (checked) => setField("countFree", checked, true)),
    });
    addRow(advGrid, {
      label: dict.edBilling,
      fields: ["billing"],
      control: makeSegs(
        [["", dict.edBillingAuto], ["plan", dict.edBillingPlan], ["payg", dict.edBillingPayg]],
        valOf("billing") || "",
        (v) => setField("billing", v, true),
      ),
    });
    const balRow = document.createElement("div");
    balRow.className = "ed-proxy-row";
    balRow.append(
      makeSegs(
        [["", "GET"], ["POST", "POST"]],
        valOf("balanceMethod") === "POST" ? "POST" : "",
        (v) => setField("balanceMethod", v, true),
      ),
      makeInput({
        value: state.rawText.balancePath,
        placeholder: dict.edBalancePathPh,
        onInput: (v) => { state.rawText.balancePath = v; state.touched.add("balancePath"); syncBadges(); },
      }),
    );
    const noProbeTick = makeTick(dict.edNoBalanceProbe, !!valOf("noBalanceProbe"), (checked) => setField("noBalanceProbe", checked, true));
    addRow(advGrid, {
      label: dict.edBalance,
      fields: ["balanceMethod", "balancePath", "noBalanceProbe"],
      control: [balRow, noProbeTick],
      top: true,
    });

    // 4. Connection
    addSectionHead(dict.secConnection);
    const headersWrap = document.createElement("div");
    headersWrap.className = "ed-headers";
    state.headerRows.forEach((pair, idx) => {
      const line = document.createElement("div");
      line.className = "ed-header-pair";
      const kInp = makeInput({
        value: pair[0],
        placeholder: "Header-Name",
        onInput: (v) => { pair[0] = v; state.touched.add("headers"); syncBadges(); },
      });
      const vInp = makeInput({
        value: pair[1],
        placeholder: "value",
        onInput: (v) => { pair[1] = v; state.touched.add("headers"); syncBadges(); },
      });
      const rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "btn btn-ghost btn-icon btn-danger";
      rmBtn.textContent = "×";
      rmBtn.addEventListener("click", () => {
        state.headerRows.splice(idx, 1);
        if (!state.headerRows.length) state.headerRows.push(["", ""]);
        state.touched.add("headers");
        renderNativeModal();
      });
      line.append(kInp, vInp, rmBtn);
      headersWrap.append(line);
    });
    const addHdrBtn = document.createElement("button");
    addHdrBtn.type = "button";
    addHdrBtn.className = "btn btn-sm btn-ghost";
    addHdrBtn.textContent = dict.edAddHeader;
    addHdrBtn.addEventListener("click", () => {
      state.headerRows.push(["", ""]);
      state.touched.add("headers");
      renderNativeModal();
    });
    headersWrap.append(addHdrBtn);
    addRow(advGrid, {
      label: dict.edHeaders,
      fields: ["headers"],
      control: headersWrap,
      top: true,
    });

    const extraBodyTa = document.createElement("textarea");
    extraBodyTa.className = "ed-textarea";
    extraBodyTa.value = state.rawText.extraBody;
    extraBodyTa.placeholder = dict.edExtraBodyPh;
    extraBodyTa.spellcheck = false;
    extraBodyTa.addEventListener("input", () => {
      state.rawText.extraBody = extraBodyTa.value;
      state.touched.add("extraBody");
      syncBadges();
    });
    addRow(advGrid, {
      label: dict.edExtraBody,
      fields: ["extraBody"],
      control: extraBodyTa,
      top: true,
    });

    addRow(advGrid, {
      label: dict.edReplyHeaders,
      fields: ["replyHeaders"],
      control: makeInput({
        value: state.rawText.replyHeaders,
        placeholder: dict.edReplyHeadersPh,
        onInput: (v) => { state.rawText.replyHeaders = v; state.touched.add("replyHeaders"); syncBadges(); },
      }),
      top: true,
    });
    addRow(advGrid, {
      label: dict.edPassHeaders,
      fields: ["passHeaders"],
      control: makeInput({
        value: state.rawText.passHeaders,
        placeholder: dict.edPassHeadersPh,
        onInput: (v) => { state.rawText.passHeaders = v; state.touched.add("passHeaders"); syncBadges(); },
      }),
      top: true,
    });

    const proxyRow = document.createElement("div");
    proxyRow.className = "ed-proxy-row";
    proxyRow.append(
      makeSegs(
        [["", dict.edProxyFollow], ["direct", dict.edProxyDirect], ["custom", dict.edProxyCustom]],
        state.rawText.proxyKind,
        (kind) => {
          state.rawText.proxyKind = kind;
          state.touched.add("proxy");
          if (kind !== "custom") state.draft.proxy = kind;
          renderNativeModal();
        },
      ),
    );
    if (state.rawText.proxyKind === "custom") {
      proxyRow.append(
        makeInput({
          value: state.rawText.proxyUrl,
          placeholder: dict.edProxyPh,
          type: "url",
          onInput: (v) => { state.rawText.proxyUrl = v; state.touched.add("proxy"); syncBadges(); },
        }),
      );
    }
    addRow(advGrid, {
      label: dict.edProxy,
      fields: ["proxy"],
      control: proxyRow,
      top: true,
    });

    addRow(advGrid, {
      label: dict.edAuthHeader,
      fields: ["authHeader"],
      control: makeSegs(
        [["", dict.edAuthBoth], ["x-api-key", "x-api-key"], ["bearer", "Authorization: Bearer"]],
        valOf("authHeader") || "",
        (v) => setField("authHeader", v, true),
      ),
    });
    addRow(advGrid, {
      label: dict.edUserAgent,
      fields: ["magpieUserAgent"],
      control: makeTick(dict.edUserAgentTick, !valOf("magpieUserAgent"), (checked) => setField("magpieUserAgent", !checked, true)),
    });
    addRow(advGrid, {
      label: dict.edMasking,
      fields: ["unredacted"],
      control: makeTick(dict.edMaskingTick, !!valOf("unredacted"), (checked) => setField("unredacted", checked, true)),
    });
    addRow(advGrid, {
      label: dict.edCert,
      fields: ["insecureTLS"],
      control: makeTick(dict.edCertTick, !!valOf("insecureTLS"), (checked) => setField("insecureTLS", checked, true)),
    });
    addRow(advGrid, {
      label: dict.edHttp1,
      fields: ["http1"],
      control: makeTick(dict.edHttp1Tick, !!valOf("http1"), (checked) => setField("http1", checked, true)),
    });
    addRow(advGrid, {
      label: dict.edSocket,
      fields: ["socket"],
      control: makeSegs(
        [["", dict.edSockDefault], ["auto", dict.edSockAuto], ["on", dict.edSockOn], ["off", dict.edSockOff]],
        valOf("socket") || "",
        (v) => setField("socket", v, true),
      ),
    });
    addRow(advGrid, {
      label: dict.edCatalog,
      fields: ["catalog"],
      control: makeInput({
        value: state.rawText.catalog,
        placeholder: dict.edCatalogPh,
        onInput: (v) => { state.rawText.catalog = v; state.touched.add("catalog"); syncBadges(); },
      }),
      top: true,
    });

    function syncBadges() {
      for (const entry of rowEntries) {
        const statuses = entry.fields.map((f) => nativeFieldBadgeStatus(f, currentFieldValue(f), {
          scope: state.scope,
          globalConfig: options.nativeDefaults,
        }));
        const status = statuses.includes("site") ? "site" : statuses.includes("modified") ? "modified" : "";
        entry.lbl.classList.toggle("has-badge", Boolean(status));
        entry.badgeSlot.replaceChildren();
        if (status === "site") {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = "ed-badge ed-override-chip is-site";
          chip.textContent = dict.siteOverrideBadge;
          chip.title = dict.siteOverrideTip;
          chip.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            entry.fields.forEach(resetSingleField);
          });
          entry.badgeSlot.append(chip);
        } else if (status === "modified") {
          if (isSite) {
            entry.badgeSlot.append(makeStaticBadge("modified", dict.modifiedBadge, dict.globalInheritedModifiedTip));
          } else {
            const chip = document.createElement("button");
            chip.type = "button";
            chip.className = "ed-badge is-modified";
            chip.textContent = dict.modifiedBadge;
            chip.title = dict.modifiedBadgeTip;
            chip.addEventListener("click", (e) => {
              e.preventDefault();
              e.stopPropagation();
              entry.fields.forEach(resetSingleField);
            });
            entry.badgeSlot.append(chip);
          }
        }
      }

      const topUpActive = isTopUpEnabled();
      let advSiteCount = 0;
      let advModifiedCount = 0;
      let totalSiteCount = 0;
      let totalModifiedCount = 0;
      for (const field of Object.keys(NATIVE_FIELD_DEFAULTS)) {
        if (field === "rateReadHours" && !topUpActive) continue;
        const status = nativeFieldBadgeStatus(field, currentFieldValue(field), {
          scope: state.scope,
          globalConfig: options.nativeDefaults,
        });
        if (status === "site") {
          totalSiteCount++;
          if (NATIVE_ADVANCED_KEYS.has(field)) advSiteCount++;
        } else if (status === "modified") {
          totalModifiedCount++;
          if (NATIVE_ADVANCED_KEYS.has(field)) advModifiedCount++;
        }
      }

      advSummary.replaceChildren(document.createTextNode(dict.advToggle));
      if (advSiteCount > 0) {
        advSummary.append(makeStaticBadge("site", `${dict.siteOverrideBadge} ${advSiteCount}`));
      }
      if (advModifiedCount > 0) {
        advSummary.append(makeStaticBadge("modified", `${dict.modifiedBadge} ${advModifiedCount}`));
      }
      const visibleTouched = [...state.touched].some((f) => f !== "rateReadHours" || topUpActive);
      el.nativeDialogReset.disabled = !visibleTouched && (isSite ? totalSiteCount === 0 : totalModifiedCount === 0);
    }

    syncBadges();
    advDetails.append(advGrid);
    rootGrid.append(advDetails);
    el.nativeDialogBody.replaceChildren(rootGrid);
  }

  async function saveNativeModal({ applyToExisting = false } = {}) {
    if (!nativeModal) return;
    const dict = t();
    const state = nativeModal;
    const result = {};

    const intSpecs = [
      ["maxConcurrency", dict.edMaxConcurrency, 0, 1000],
      ["maxAccounts", dict.edMaxAccounts, 0, 1000],
      ["maxRPM", dict.edMaxRPM, 0, 10000],
      ["maxSessions", dict.edMaxSessions, 0, 1000],
      ["queueLimit", dict.edQueueLimit, 0, 10000],
      ["queueWait", dict.edQueueWait, 0, 3600],
      ["firstToken", dict.edFirstToken, 0, 600],
      ["rateReadHours", dict.edRateReadHours, 1, 168],
    ];
    const hasTopUpRate = Number(String(state.rawText.topUpRate ?? "").trim()) > 0;
    for (const [field, label, min, max] of intSpecs) {
      if (field === "rateReadHours" && !hasTopUpRate) continue;
      if (!state.touched.has(field)) continue;
      const raw = String(state.rawText[field] ?? "").trim();
      if (!raw) { result[field] = null; continue; }
      if (!/^\d+$/.test(raw) || Number(raw) < min || Number(raw) > max) {
        nativeModalError(dict.errIntField(label, min, max));
        return;
      }
      result[field] = Number(raw);
    }

    const decSpecs = [
      ["priceRate", dict.edPriceRate, 1000, 3],
      ["topUpRate", dict.edTopUpRate, 1000, 4],
    ];
    for (const [field, label, max, dec] of decSpecs) {
      if (!state.touched.has(field)) continue;
      const raw = String(state.rawText[field] ?? "").trim();
      if (!raw) { result[field] = null; continue; }
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0 || n > max || Math.abs(n * 10 ** dec - Math.round(n * 10 ** dec)) > 1e-6) {
        nativeModalError(dict.errDecField(label, max, dec));
        return;
      }
      result[field] = Number(n.toFixed(dec));
    }

    if (state.touched.has("contexts")) {
      const text = String(state.rawText.contexts ?? "").trim();
      if (text) {
        const parsed = parseContextsText(text);
        if (parsed.error) {
          nativeModalError(dict.errContexts(parsed.error));
          return;
        }
      }
      result.contexts = text;
    }

    if (state.touched.has("extraBody")) {
      const text = String(state.rawText.extraBody ?? "").trim();
      if (!text) {
        result.extraBody = null;
      } else {
        try {
          const parsed = JSON.parse(text);
          if (!isObject(parsed)) {
            nativeModalError(dict.errExtraBody);
            return;
          }
          result.extraBody = Object.keys(parsed).length ? parsed : null;
        } catch {
          nativeModalError(dict.errExtraBody);
          return;
        }
      }
    }

    if (state.touched.has("headers")) {
      const map = {};
      for (const [k, v] of state.headerRows) {
        const name = String(k || "").trim();
        const val = String(v || "").trim();
        if (name && val) map[name] = val;
      }
      result.headers = map;
    }

    if (state.touched.has("replyHeaders")) {
      result.replyHeaders = String(state.rawText.replyHeaders ?? "").split(/[,，\n]/).map((s) => s.trim()).filter(Boolean);
    }
    if (state.touched.has("passHeaders")) {
      result.passHeaders = String(state.rawText.passHeaders ?? "").split(/[,，\n]/).map((s) => s.trim()).filter(Boolean);
    }

    if (state.touched.has("proxy")) {
      if (state.rawText.proxyKind === "custom") {
        const u = String(state.rawText.proxyUrl ?? "").trim();
        if (!u) {
          nativeModalError(dict.errProxyUrl);
          return;
        }
        result.proxy = u;
      } else {
        result.proxy = state.rawText.proxyKind;
      }
    }

    for (const field of ["nameTemplate", "balancePath", "catalog"]) {
      if (state.touched.has(field)) result[field] = String(state.rawText[field] ?? "").trim();
    }

    for (const field of state.touched) {
      if (field === "rateReadHours" && !hasTopUpRate) continue;
      if (field in result) continue;
      if (Object.prototype.hasOwnProperty.call(state.draft, field)) {
        result[field] = state.draft[field];
      }
    }

    const cleaned = pruneUnchangedNativeConfig(result, {
      scope: state.scope,
      globalConfig: options.nativeDefaults,
    });
    nativeModalError("");
    el.nativeDialogSave.disabled = true;
    if (el.nativeDialogSaveApply) el.nativeDialogSaveApply.disabled = true;
    try {
      const onError = (msg) => nativeModalError(msg);
      if (state.scope === "global") {
        const ok = await persistGlobalNativeDefaults(cleaned, { onError });
        if (ok) closeNativeModal();
      } else {
        const row = rows.find((r) => r._key === state.rowKey);
        if (!row) { closeNativeModal(); return; }
        const ok = await persistSiteNativeDefaults(row, cleaned, {
          onError,
          ...(applyToExisting ? { successMessage: "" } : {}),
        });
        if (ok) {
          closeNativeModal();
          if (applyToExisting) {
            const freshRow = rows.find((r) => r._key === state.rowKey);
            const target = nativeApplyTargetForRow(freshRow);
            if (target) {
              await runPreview({ account: target.account, mode: target.mode, prune: false, applyConfig: true });
            } else {
              setNotice("ok", dict.nativeSaved);
            }
          }
        }
      }
    } finally {
      el.nativeDialogSave.disabled = false;
      if (el.nativeDialogSaveApply) el.nativeDialogSaveApply.disabled = false;
    }
  }

  // ---- Main Render ----

  function updateChrome() {
    const dict = t();
    const busy = Boolean(savingKey) || globalBusy;
    document.title = dict.title;
    el.title.textContent = dict.title;
    el.subtitle.textContent = dict.subtitle;
    const globalModifiedCount = countNativeFieldStatuses(options.nativeDefaults, { scope: "global" }).modifiedCount;
    if (el.btnRefreshBalance) {
      const hasBalanceTargets = activeBalanceAccountIds().length > 0;
      el.btnRefreshBalance.hidden = !(serviceState === "ready" && hasBalanceTargets);
      el.btnRefreshBalance.textContent = balancesRefreshingAll ? dict.refreshingBalance : dict.refreshBalance;
      el.btnRefreshBalance.dataset.tip = dict.refreshBalanceTip;
      el.btnRefreshBalance.title = dict.refreshBalanceTip;
      el.btnRefreshBalance.disabled = busy || balancesRefreshingAll || balanceLoadingIds.size > 0;
    }
    el.btnAutoSync.textContent = dict.autoSyncTitle;
    el.btnAutoSync.disabled = busy;
    el.btnGlobalNative.replaceChildren(document.createTextNode(dict.globalNativeBtn));
    if (globalModifiedCount > 0) {
      const badge = document.createElement("span");
      badge.className = "cfg-badge is-modified";
      badge.textContent = `${dict.modifiedBadge} ${globalModifiedCount}`;
      el.btnGlobalNative.append(badge);
    }
    el.btnGlobalNative.dataset.tip = dict.nativeConfigTip;
    el.btnGlobalNative.title = dict.nativeConfigTip;
    el.btnGlobalNative.disabled = busy;
    el.btnAdd.textContent = dict.add;
    el.btnAdd.disabled = busy || rows.length >= MAX_SITES;
    el.btnAddBottom.textContent = dict.addBottom;
    el.btnAddBottom.hidden = rows.length === 0 || rows.length >= MAX_SITES;
    el.btnAddBottom.disabled = busy;
    el.btnJson.textContent = showJson ? dict.hideJson : dict.showJson;
    el.countInfo.textContent = rows.length ? dict.count(rows.length) : dict.countDefault;
    el.btnConnectService.textContent = serviceState === "expired" ? dict.reconnect : dict.accountsConnectBtn;
    el.btnConnectService.hidden = !canReachService() || serviceState === "ready" || serviceState === "connecting" || rows.length > 0;
    el.btnConnectService.disabled = busy;
    el.jsonBox.hidden = !showJson;
    if (showJson) {
      el.jsonPreview.textContent = JSON.stringify(previewOptionsJson(), null, 2);
    }
  }

  function renderUnmatched(dict) {
    const ids = computeProviderIds(rows);
    const activeSlotIds = new Set();
    rows.forEach((r, index) => {
      if (r.isDraft) return;
      const siteUrlChanged = r._saved && normalizeRowSnapshot(r).site !== r._saved.site;
      if (siteUrlChanged) return;
      const check = validateSiteUrl(r.site);
      if (check.ok && check.normalized) activeSlotIds.add(ids[index]);
    });
    const unmatched = accounts.filter((acc) => !acc.slotId || !activeSlotIds.has(acc.slotId));
    const drawerOpen = openSignInKey === "__other__";
    const showSection = serviceState === "ready" && (unmatched.length > 0 || drawerOpen);
    el.unmatchedSection.hidden = !showSection;
    if (!showSection) return;

    el.unmatchedTitle.textContent = dict.unmatchedTitle;
    el.unmatchedHint.textContent = dict.unmatchedHint;
    el.btnOtherSignIn.textContent = drawerOpen ? dict.cancel : dict.signInOtherBtn;
    el.btnOtherSignIn.disabled = globalBusy || Boolean(savingKey);

    el.unmatchedList.replaceChildren();
    for (const acc of unmatched) {
      el.unmatchedList.append(createAccountSubRow(acc, dict));
    }
    if (drawerOpen) {
      el.unmatchedList.append(createSignInDrawer({
        drawerKey: "__other__",
        slotId: "",
        fixedSite: "",
        dict,
      }));
    }
  }

  function render() {
    const dict = t();
    const ids = computeProviderIds(rows);
    const busy = Boolean(savingKey) || globalBusy;
    el.list.replaceChildren();
    el.list.classList.toggle("is-empty", rows.length === 0);
    el.list.classList.toggle("is-single", rows.length < 2);

    if (!rows.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      const h = document.createElement("h2");
      h.textContent = dict.emptyTitle;
      const p = document.createElement("p");
      p.textContent = dict.emptyText;
      const actions = document.createElement("div");
      actions.className = "empty-actions";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-primary";
      btn.textContent = dict.emptyBtn;
      btn.disabled = busy;
      btn.addEventListener("click", addDraftRow);
      actions.append(btn);

      if (serviceState === "ready") {
        const signInBtn = document.createElement("button");
        signInBtn.type = "button";
        signInBtn.className = "btn";
        signInBtn.textContent = dict.emptySignInBtn;
        signInBtn.disabled = busy;
        signInBtn.addEventListener("click", () => {
          openSignInKey = openSignInKey === "__other__" ? "" : "__other__";
          render();
        });
        actions.append(signInBtn);
      }

      empty.append(h, p, actions);
      el.list.append(empty);
      renderUnmatched(dict);
      updateChrome();
      reportSizeLater();
      return;
    }

    rows.forEach((row, index) => {
      const providerId = ids[index];
      const rowErr = rowErrors.get(row._key) || {};
      const dirty = isRowDirty(row);
      const isSavingThis = savingKey === row._key;
      const siteUrlChanged = !row.isDraft && row._saved && normalizeRowSnapshot(row).site !== row._saved.site;
      const urlCheck = validateSiteUrl(row.site);
      const normalizedSite = urlCheck.ok ? urlCheck.normalized : "";
      const host = siteHostOf(row.site);
      const discovered = normalizedSite ? siteMetaMap.get(normalizedSite) : null;
      const fetchedName = discovered?.siteName || activeProviders.get(providerId) || "";
      const displayTitleOf = (r) => r.name.trim() || fetchedName || siteHostOf(r.site) || dict.unnamed;
      const titleText = displayTitleOf(row);

      const siteAccount = (!row.isDraft && !siteUrlChanged && serviceState === "ready" && normalizedSite)
        ? (accounts.find((acc) => acc.slotId === providerId && acc.site === normalizedSite) || null)
        : null;
      const drawerOpen = openSignInKey === row._key;

      const item = document.createElement("article");
      item.className = "site-item" + (row.open ? " is-open" : "") + (row.disabled ? " is-disabled" : "") + (row.isDraft ? " is-draft" : dirty ? " is-dirty" : "");
      item.dataset.rowKey = row._key;

      // ---- Compact Magpie-style Main Row ----
      const mainRow = document.createElement("div");
      mainRow.className = "site-row";

      const dragHandle = document.createElement("button");
      dragHandle.type = "button";
      dragHandle.className = "drag-handle";
      if (rows.length >= 2) {
        dragHandle.title = dict.dragTip;
        dragHandle.setAttribute("aria-label", dict.dragTip);
      }
      const avatar = createAvatar(row, titleText, host, discovered?.icon || "");
      dragHandle.append(avatar);
      dragHandle.addEventListener("pointerdown", (e) => startRowDrag(e, dragHandle, item));
      dragHandle.addEventListener("click", (e) => {
        e.stopPropagation();
        if (dragHandle.dataset.dragged) return;
        row.open = !row.open;
        render();
      });

      const trigger = document.createElement("div");
      trigger.className = "site-row-trigger";
      trigger.setAttribute("role", "button");
      trigger.tabIndex = 0;
      trigger.setAttribute("aria-expanded", String(!!row.open));
      trigger.addEventListener("pointerdown", (e) => {
        if (e.target?.closest?.("a")) return;
        startRowDrag(e, trigger, item);
      });
      trigger.addEventListener("click", (e) => {
        if (e.target?.closest?.("a")) return;
        if (trigger.dataset.dragged) return;
        row.open = !row.open;
        render();
      });
      trigger.addEventListener("keydown", (e) => {
        if (e.target?.closest?.("a")) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          row.open = !row.open;
          render();
        }
      });

      const who = document.createElement("div");
      who.className = "site-who";

      const line1 = document.createElement("div");
      line1.className = "site-line1";
      const titleEl = document.createElement("span");
      titleEl.className = "site-title";
      titleEl.textContent = titleText;
      const idTag = document.createElement("span");
      idTag.className = "id-tag";
      idTag.textContent = providerId;
      line1.append(titleEl, idTag);
      if (row.isDraft) {
        const draftTag = document.createElement("span");
        draftTag.className = "status-draft";
        draftTag.textContent = dict.draft;
        line1.append(draftTag);
      } else if (row.disabled) {
        const disTag = document.createElement("span");
        disTag.className = "status-disabled";
        disTag.textContent = dict.disabledTag;
        line1.append(disTag);
      }

      const accountSuffix = siteAccount
        ? accountDisplayText(siteAccount, { showSite: false })
        : (!row.isDraft && !siteUrlChanged && serviceState === "ready" ? dict.notLoggedIn : "");
      const subEl = document.createElement("div");
      subEl.className = "site-sub";
      const renderSiteSub = () => {
        const curCheck = validateSiteUrl(row.site);
        const curNormalized = curCheck.ok ? curCheck.normalized : "";
        const curHost = siteHostOf(row.site);
        const curSiteChanged = !row.isDraft && row._saved && normalizeRowSnapshot(row).site !== row._saved.site;
        const curSiteType = !curSiteChanged && siteAccount?.siteType === "newapi" ? "newapi" : "sub2api";
        const curKeysUrl = siteKeysUrl(row.site, curSiteType);
        const suffix = curSiteChanged ? "" : accountSuffix;
        subEl.replaceChildren();
        if (curHost && curKeysUrl) {
          const link = document.createElement("a");
          link.className = "site-host-link";
          link.href = curKeysUrl;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = curHost;
          link.title = `${dict.openKeysPageTip} (${curKeysUrl})`;
          link.addEventListener("pointerdown", (e) => {
            e.stopPropagation();
          });
          link.addEventListener("click", (e) => {
            e.stopPropagation();
            void openExternalKeysPage(e, curKeysUrl, curNormalized, curSiteType);
          });
          subEl.append(link);
          if (suffix) {
            subEl.append(document.createTextNode(` · ${suffix}`));
          }
        } else {
          subEl.textContent = [curHost, suffix].filter(Boolean).join(" · ") || dict.sitePlaceholder;
        }
      };
      renderSiteSub();

      who.append(line1, subEl);
      trigger.append(who);

      // Right horizontal strip: contextual Save/Discard + inline mode switcher / sign-in + status + chevron
      const right = document.createElement("div");
      right.className = "row-inline-right";

      const saveGroup = document.createElement("div");
      saveGroup.className = "row-save-group";
      saveGroup.hidden = !dirty;

      const btnDiscard = document.createElement("button");
      btnDiscard.type = "button";
      btnDiscard.className = "btn btn-sm btn-ghost";
      btnDiscard.textContent = row.isDraft ? dict.cancel : dict.discard;
      btnDiscard.disabled = busy;
      btnDiscard.addEventListener("click", (e) => {
        e.stopPropagation();
        discardSingleRow(row);
      });

      const btnSaveRow = document.createElement("button");
      btnSaveRow.type = "button";
      btnSaveRow.className = "btn btn-sm btn-primary";
      btnSaveRow.textContent = isSavingThis ? dict.saving : dict.save;
      btnSaveRow.disabled = busy;
      btnSaveRow.addEventListener("click", (e) => {
        e.stopPropagation();
        saveSingleRow(row);
      });

      saveGroup.append(btnDiscard, btnSaveRow);
      right.append(saveGroup);

      if (row.open) {
        const siteDiffCount = countNativeFieldStatuses(row.nativeDefaults, {
          scope: "site",
          globalConfig: options.nativeDefaults,
        }).siteCount;
        const btnSiteNative = document.createElement("button");
        btnSiteNative.type = "button";
        btnSiteNative.className = "btn btn-sm " + (siteDiffCount ? "btn-subtle" : "btn-ghost");
        btnSiteNative.replaceChildren(document.createTextNode(dict.siteNativeBtn));
        if (siteDiffCount > 0) {
          const badge = document.createElement("span");
          badge.className = "cfg-badge is-site";
          badge.textContent = `${dict.siteOverrideBadge} ${siteDiffCount}`;
          btnSiteNative.append(badge);
        }
        btnSiteNative.dataset.tip = dict.nativeConfigTip;
        btnSiteNative.title = dict.nativeConfigTip;
        btnSiteNative.disabled = busy;
        btnSiteNative.addEventListener("click", (e) => {
          e.stopPropagation();
          openNativeModal({ scope: "site", row });
        });
        right.append(btnSiteNative);

        if (!row.isDraft) {
          if (row.confirmDelete) {
            const confirmWrap = document.createElement("span");
            confirmWrap.className = "row-confirm-delete";
            const btnConfirmDel = document.createElement("button");
            btnConfirmDel.type = "button";
            btnConfirmDel.className = "btn btn-sm btn-danger-solid";
            btnConfirmDel.textContent = dict.confirmRemove;
            btnConfirmDel.disabled = busy;
            btnConfirmDel.addEventListener("click", (e) => {
              e.stopPropagation();
              confirmDeleteRow(row);
            });

            const btnCancelDel = document.createElement("button");
            btnCancelDel.type = "button";
            btnCancelDel.className = "btn btn-sm btn-ghost";
            btnCancelDel.textContent = dict.cancel;
            btnCancelDel.disabled = busy;
            btnCancelDel.addEventListener("click", (e) => {
              e.stopPropagation();
              row.confirmDelete = false;
              render();
            });
            confirmWrap.append(btnConfirmDel, btnCancelDel);
            right.append(confirmWrap);
          } else {
            const btnDel = document.createElement("button");
            btnDel.type = "button";
            btnDel.className = "btn btn-sm btn-ghost btn-danger";
            btnDel.textContent = dict.remove;
            btnDel.disabled = busy;
            btnDel.addEventListener("click", (e) => {
              e.stopPropagation();
              rows.forEach((r) => { r.confirmDelete = false; });
              row.confirmDelete = true;
              render();
            });
            right.append(btnDel);
          }
        }
      }

      if (!row.isDraft && !row.disabled && !siteUrlChanged && serviceState === "ready") {
        if (!row.open && siteAccount) {
          right.append(createBalanceBadge(siteAccount, dict, { ownerRow: row }), createInlineModeControls(siteAccount, dict).wrap);
        } else if (!row.open && !siteAccount) {
          const btnSignIn = document.createElement("button");
          btnSignIn.type = "button";
          btnSignIn.className = "btn btn-sm btn-subtle";
          btnSignIn.textContent = dict.signInBtn;
          btnSignIn.disabled = busy;
          btnSignIn.addEventListener("click", (e) => {
            e.stopPropagation();
            row.open = true;
            openSignInKey = row._key;
            render();
          });
          right.append(btnSignIn);
        } else if (siteAccount && row.open) {
          const accBadge = document.createElement("span");
          accBadge.className = "mode-pill is-native";
          accBadge.textContent = dict.accountSignedIn;
          right.append(accBadge);
        }
      } else if (!row.isDraft && !row.disabled && !siteUrlChanged && serviceState !== "connecting" && serviceState !== "panel_only" && canReachService()) {
        const btnConn = document.createElement("button");
        btnConn.type = "button";
        btnConn.className = "btn btn-sm btn-subtle";
        btnConn.textContent = serviceState === "expired" ? dict.reconnect : dict.accountsConnectBtn;
        btnConn.disabled = busy;
        btnConn.addEventListener("click", (e) => {
          e.stopPropagation();
          connectToService({ mintIfNeeded: true });
        });
        right.append(btnConn);
      }

      if (!row.isDraft) {
        const switchBtn = document.createElement("button");
        switchBtn.type = "button";
        switchBtn.className = "site-switch " + (row.disabled ? "is-off" : "is-on");
        switchBtn.setAttribute("role", "switch");
        switchBtn.setAttribute("aria-checked", String(!row.disabled));
        const switchTip = row.disabled ? dict.switchEnableTip : dict.switchDisableTip;
        switchBtn.setAttribute("aria-label", switchTip);
        switchBtn.dataset.tip = switchTip;
        switchBtn.title = switchTip;
        switchBtn.disabled = busy;
        const switchThumb = document.createElement("span");
        switchThumb.className = "site-switch-thumb";
        switchThumb.setAttribute("aria-hidden", "true");
        switchBtn.append(switchThumb);
        switchBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          toggleSiteDisabled(row, !row.disabled);
        });
        right.append(switchBtn);
      }

      const chevron = document.createElement("button");
      chevron.type = "button";
      chevron.className = "chevron-btn";
      chevron.setAttribute("aria-label", dict.expandAria);
      chevron.setAttribute("aria-expanded", String(!!row.open));
      chevron.textContent = "›";
      chevron.addEventListener("click", (e) => {
        e.stopPropagation();
        row.open = !row.open;
        render();
      });
      right.append(chevron);

      mainRow.append(dragHandle, trigger, right);
      item.append(mainRow);

      // ---- Expanded Inline Workbench Panel (4-column horizontal edit + toolbar + accounts/login) ----
      const panel = document.createElement("div");
      panel.className = "site-panel";
      panel.hidden = !row.open;

      const syncCardDirtyUI = () => {
        const nowDirty = isRowDirty(row);
        item.classList.toggle("is-dirty", !row.isDraft && nowDirty);
        saveGroup.hidden = !nowDirty;
        const nextTitle = displayTitleOf(row);
        titleEl.textContent = nextTitle;
        idTag.textContent = computeProviderIds(rows)[index];
        renderSiteSub();
        if (showJson) {
          el.jsonPreview.textContent = JSON.stringify(previewOptionsJson(), null, 2);
        }
      };

      const handleFieldKey = (e) => {
        if (e.key === "Enter" && isRowDirty(row) && !busy) {
          e.preventDefault();
          saveSingleRow(row);
        } else if (e.key === "Escape" && isRowDirty(row) && !busy) {
          e.preventDefault();
          discardSingleRow(row);
        }
      };

      const editGrid = document.createElement("div");
      editGrid.className = "edit-grid";
      editGrid.append(
        createField({
          label: dict.siteLabel,
          value: row.site,
          placeholder: dict.sitePlaceholder,
          type: "url",
          error: rowErr.site,
          disabled: busy,
          onInput: (val) => {
            row.site = val;
            if (rowErrors.get(row._key)?.site) {
              rowErrors.set(row._key, { ...rowErrors.get(row._key), site: "" });
              render();
              return;
            }
            syncCardDirtyUI();
          },
          onKeyDown: handleFieldKey,
        }).wrap,
        createField({
          label: dict.nameLabel,
          value: row.name,
          placeholder: fetchedName ? dict.nameAutoPlaceholder(fetchedName) : dict.namePlaceholder,
          disabled: busy,
          onInput: (val) => {
            row.name = val;
            syncCardDirtyUI();
          },
          onKeyDown: handleFieldKey,
        }).wrap,
        createField({
          label: dict.idLabel,
          value: row.id,
          placeholder: dict.idPlaceholder,
          disabled: busy,
          onInput: (val) => {
            row.id = val;
            syncCardDirtyUI();
          },
          onKeyDown: handleFieldKey,
        }).wrap,
        createField({
          label: dict.iconLabel,
          value: row.icon,
          placeholder: dict.iconPlaceholder,
          error: rowErr.icon,
          disabled: busy,
          onInput: (val) => {
            row.icon = val;
            if (rowErrors.get(row._key)?.icon) {
              rowErrors.set(row._key, { ...rowErrors.get(row._key), icon: "" });
              render();
              return;
            }
            syncCardDirtyUI();
          },
          onKeyDown: handleFieldKey,
        }).wrap,
      );
      panel.append(editGrid);

      // Expanded accounts area: always show existing accounts & sign-in controls clearly
      const sub = document.createElement("div");
      sub.className = "panel-accounts";

      if (row.isDraft || siteUrlChanged) {
        const note = document.createElement("p");
        note.className = "field-hint";
        note.textContent = dict.accountsSaveFirst;
        sub.append(note);
      } else if (serviceState === "connecting") {
        const note = document.createElement("p");
        note.className = "field-hint";
        note.textContent = dict.accountsConnecting;
        sub.append(note);
      } else if (serviceState === "panel_only") {
        const note = document.createElement("p");
        note.className = "field-hint";
        note.textContent = dict.accountsOpenSidebar;
        sub.append(note);
      } else if (serviceState !== "ready") {
        const head = document.createElement("div");
        head.className = "panel-accounts-head";
        const note = document.createElement("p");
        note.className = "field-hint";
        note.textContent = serviceState === "expired"
          ? dict.accountsExpired
          : serviceError
            ? dict.serviceErrorPrefix + serviceError
            : dict.accountsEmpty;
        head.append(note);
        if (canReachService()) {
          const btnConn = document.createElement("button");
          btnConn.type = "button";
          btnConn.className = "btn btn-sm btn-subtle";
          btnConn.textContent = serviceState === "expired" ? dict.reconnect : dict.accountsConnectBtn;
          btnConn.disabled = busy;
          btnConn.addEventListener("click", () => connectToService({ mintIfNeeded: true }));
          head.append(btnConn);
        }
        sub.append(head);
      } else if (row.disabled) {
        const note = document.createElement("p");
        note.className = "field-hint";
        note.textContent = dict.siteDisabledHint;
        sub.append(note);
        if (siteAccount) {
          sub.append(createAccountSubRow(siteAccount, dict, { disabled: true, showSite: false }));
        }
      } else {
        const accHead = document.createElement("div");
        accHead.className = "panel-accounts-head";
        const accTitle = document.createElement("span");
        accTitle.className = "panel-accounts-title";
        accTitle.textContent = dict.accountsHeading;
        const accCount = document.createElement("span");
        accCount.textContent = siteAccount ? dict.accountSignedIn : dict.accountsEmpty;
        accTitle.append(accCount);
        accHead.append(accTitle);

        if (siteAccount) {
          if (rows.length < MAX_SITES) {
            const dupBtn = document.createElement("button");
            dupBtn.type = "button";
            dupBtn.className = "btn btn-sm btn-ghost";
            dupBtn.textContent = dict.duplicateSiteBtn;
            dupBtn.dataset.tip = dict.duplicateSiteTip;
            dupBtn.title = dict.duplicateSiteTip;
            dupBtn.disabled = busy;
            dupBtn.addEventListener("click", () => duplicateSiteRow(row));
            accHead.append(dupBtn);
          }
        } else if (!drawerOpen) {
          const addAccBtn = document.createElement("button");
          addAccBtn.type = "button";
          addAccBtn.className = "btn btn-sm btn-subtle";
          addAccBtn.textContent = dict.signInBtn;
          addAccBtn.disabled = busy;
          addAccBtn.addEventListener("click", () => {
            openSignInKey = row._key;
            render();
          });
          accHead.append(addAccBtn);
        }
        sub.append(accHead);

        if (siteAccount) {
          sub.append(createAccountSubRow(siteAccount, dict, { showSite: false, ownerRow: row }));
        } else if (drawerOpen) {
          sub.append(createSignInDrawer({
            drawerKey: row._key,
            slotId: providerId,
            fixedSite: normalizedSite,
            dict,
          }));
        }
      }

      panel.append(sub);

      item.append(panel);
      el.list.append(item);
    });

    renderUnmatched(dict);
    updateChrome();
    reportSizeLater();
  }

  // ---- Event Listeners ----

  if (el.btnRefreshBalance) {
    el.btnRefreshBalance.addEventListener("click", () => refreshBalances({ force: true }));
  }
  el.btnAutoSync.addEventListener("click", openSyncSettings);
  el.syncCancel.addEventListener("click", () => el.syncDialog.close());
  el.syncSave.addEventListener("click", saveSyncSettings);
  el.syncDialog.addEventListener("cancel", (e) => {
    if (el.syncSave.disabled) e.preventDefault();
  });
  el.syncDialog.addEventListener("close", () => {
    syncOverrideInputs.clear();
    reportSizeLater();
  });
  el.btnGlobalNative.addEventListener("click", () => openNativeModal({ scope: "global" }));
  el.btnAdd.addEventListener("click", addDraftRow);
  el.btnAddBottom.addEventListener("click", addDraftRow);
  el.nativeDialogClose.addEventListener("click", closeNativeModal);
  el.nativeDialogCancel.addEventListener("click", closeNativeModal);
  el.nativeDialogSave.addEventListener("click", () => saveNativeModal({ applyToExisting: false }));
  if (el.nativeDialogSaveApply) {
    el.nativeDialogSaveApply.addEventListener("click", () => saveNativeModal({ applyToExisting: true }));
  }
  el.nativeDialogReset.addEventListener("click", () => {
    if (!nativeModal) return;
    const base = nativeBaseFor(nativeModal.scope);
    nativeModal.draft = {};
    nativeModal.touched.clear();
    nativeModal.topUpReading = false;
    nativeModal.topUpNote = null;
    nativeModal.headerRows = headersToPairs(base.headers);
    const k = proxyKindOf(base.proxy);
    nativeModal.rawText = {
      nameTemplate: base.nameTemplate || "",
      contexts: base.contexts || "",
      maxConcurrency: base.maxConcurrency == null ? "" : String(base.maxConcurrency),
      maxAccounts: base.maxAccounts == null ? "" : String(base.maxAccounts),
      maxRPM: base.maxRPM == null ? "" : String(base.maxRPM),
      maxSessions: base.maxSessions == null ? "" : String(base.maxSessions),
      queueLimit: base.queueLimit == null ? "" : String(base.queueLimit),
      queueWait: base.queueWait == null ? "" : String(base.queueWait),
      firstToken: base.firstToken == null ? "" : String(base.firstToken),
      priceRate: base.priceRate == null ? "" : String(base.priceRate),
      topUpRate: base.topUpRate == null ? "" : String(base.topUpRate),
      rateReadHours: base.rateReadHours == null ? "" : String(base.rateReadHours),
      balancePath: base.balancePath || "",
      extraBody: formatExtraBody(base.extraBody),
      replyHeaders: Array.isArray(base.replyHeaders) ? base.replyHeaders.join(", ") : "",
      passHeaders: Array.isArray(base.passHeaders) ? base.passHeaders.join(", ") : "",
      proxyKind: k,
      proxyUrl: k === "custom" ? base.proxy : "",
      catalog: base.catalog || "",
    };
    nativeModalError("");
    renderNativeModal();
  });
  el.nativeDialog.addEventListener("close", () => {
    nativeModal = null;
    reportSizeLater();
  });
  el.btnConnectService.addEventListener("click", () => connectToService({ mintIfNeeded: true }));
  el.btnOtherSignIn.addEventListener("click", () => {
    openSignInKey = openSignInKey === "__other__" ? "" : "__other__";
    render();
  });
  el.btnJson.addEventListener("click", () => {
    showJson = !showJson;
    updateChrome();
    reportSizeLater();
  });
  el.confirmCancel.addEventListener("click", () => {
    if (!applyingPlan) {
      pendingPlan = null;
      el.dialog.close();
      reportSizeLater();
    }
  });
  el.confirmApply.addEventListener("click", applyPendingPlan);
  el.dialog.addEventListener("cancel", (e) => {
    if (applyingPlan) e.preventDefault();
  });
  el.dialog.addEventListener("close", () => {
    if (!applyingPlan) pendingPlan = null;
    reportSizeLater();
  });

  // ---- Boot ----

  async function boot() {
    if (!window.magpie) return;
    try {
      const theme = await window.magpie.ready;
      lang = String(theme?.lang || "zh").toLowerCase();
      window.magpie.onTheme((nextTheme) => {
        lang = String(nextTheme?.lang || "zh").toLowerCase();
        render();
        if (pendingPlan && el.dialog.open) renderConfirmDialog(pendingPlan);
        if (nativeModal && el.nativeDialog.open) renderNativeModal();
      });
      if (typeof window.magpie.onAction === "function") {
        window.magpie.onAction((action) => {
          const targetId = action?.provider?.id;
          if (!targetId) return;
          const ids = computeProviderIds(rows);
          const hit = ids.indexOf(targetId);
          if (hit >= 0) {
            rows[hit].open = true;
            render();
            const card = el.list.querySelector(`[data-row-key="${rows[hit]._key}"]`);
            if (card?.scrollIntoView) card.scrollIntoView({ behavior: "smooth", block: "nearest" });
          }
        });
      }

      const [opts] = await Promise.all([
        window.magpie.options.get(),
        refreshActiveProviders(),
      ]);
      options = isObject(opts) ? opts : {};
      rows = optionsToRows(options);

      if (isOnServiceOrigin()) {
        serviceState = "connecting";
        render();
        await loadServiceAccounts({ retries: 6 });
        render();
        return;
      }

      if (canReachService() && location.hash === "#open-service" && validLease(options.nativeSyncSession)) {
        await connectToService({ mintIfNeeded: false });
        return;
      }

      if (canReachService() && validLease(options.nativeSyncSession) && isSidebarPageSurface()) {
        await connectToService({ mintIfNeeded: false });
        return;
      }

      if (canReachService() && isSidebarPageSurface() && !new URL(location.href).searchParams.has("_sync")) {
        await connectToService({ mintIfNeeded: true });
        return;
      }

      serviceState = canReachService() ? "idle" : "panel_only";
      render();
    } catch (err) {
      setNotice("err", t().loadFailed + String(err?.message || err));
      render();
    }
  }

  boot();
})();
