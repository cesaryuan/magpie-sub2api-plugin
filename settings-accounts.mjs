import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import { isDeepStrictEqual } from "node:util"
import { login, loginWithNewApiToken, loginWithToken, meta, normalizeSite } from "./internal.mjs"
import { cleanSiteName, compactPersistedIcon, inlineIconValue, validateIconValue } from "./icon.mjs"
import { formatRateMultiplier } from "./models.mjs"
import {
  applyNativeProviders, existingNativeModes, existingNativeProviderIds, nativeBaseId, planNativeProviders,
  restoreNativeProviders, syncNativeBalanceToken, verifyNativePlan,
} from "./native-providers.mjs"
import { renderNameTemplate, resolveNativeConfig } from "./native-config.mjs"

const ARCHIVE = "native-sub2api-session#"
const GEMINI_IMAGE_COMPANION = "gemini-image"
const BALANCE_CACHE_TTL = 60_000
const BALANCE_ERROR_TTL = 15_000
const BALANCE_CACHE_LIMIT = 64

function isCompanionEntry(entry) {
  return meta(entry?.auth, "sub2apiCompanion") === GEMINI_IMAGE_COMPANION
}

function primaryEntry(entries) {
  return entries.find((entry) => !isCompanionEntry(entry) && entry.configured)
    || entries.find((entry) => !entry.archived && !isCompanionEntry(entry))
    || entries.find((entry) => entry.archived)
    || entries[0]
}

function sanitizeKeySlug(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_.]+|[-_.]+$/g, "")
}

function keyGroupToken(key) {
  return key?.groupId == null ? "ungrouped" : `group:${key.groupId}`
}

/** Build the companion plugin card display name using the same name template as sibling native cards. */
function companionCardName(siteName, keys, template, identity) {
  const groupNames = [...new Set(keys.map((key) => String(key.groupName ?? "").trim()).filter(Boolean))]
  const groupLabel = groupNames.length === 1 ? groupNames[0] : "Gemini 生图"
  const rates = [...new Set(keys.map((key) => formatRateMultiplier(key.rateMultiplier)).filter(Boolean))]
  const rate = rates.length === 1 ? rates[0] : ""
  const keyNames = [...new Set(keys.map((key) => String(key.name ?? "").trim()).filter(Boolean))]
  const keyPart = keyNames.length
    ? keyNames.slice(0, 2).join("/") + (keyNames.length > 2 ? ` 等${keyNames.length}个` : "")
    : ""
  const first = keys[0] || {}
  const platforms = [...new Set(keys.map((key) => String(key.platform ?? "").trim()).filter(Boolean))]
  const rendered = renderNameTemplate(template, {
    site: siteName,
    group: groupLabel,
    rate,
    key: keyPart,
    keyId: first.id ?? "",
    groupId: groupNames.length === 1 ? (first.groupId ?? "") : "",
    platform: platforms.length === 1 ? platforms[0] : "",
    account: identity || "",
  })
  return `${rendered}（插件）`.slice(0, 120)
}

/** Resolve the stored display name for a plugin/companion provider card. */
function storedPluginCardName(entries, provider, fallback) {
  const match = entries.find((entry) => !entry.archived && entry.provider === provider && isCompanionEntry(entry))
  const companionName = match ? meta(match.auth, "sub2apiCompanionName") : ""
  if (typeof companionName === "string" && companionName.trim()) return companionName.trim()
  return fallback
}

/** Hash the relay and account to identify a login without exposing its email in an auth key. */
function accountId(site, email) {
  return createHash("sha256").update(JSON.stringify([site, email.toLowerCase()])).digest("hex").slice(0, 24)
}

/** Read one Magpie JSON file, allowing a missing file for a fresh profile. */
function readObject(dir, name) {
  try {
    const data = JSON.parse(readFileSync(path.join(dir, name), "utf8").replace(/^\uFEFF/, ""))
    if (data && typeof data === "object" && !Array.isArray(data)) return data
  } catch (error) {
    if (error.code === "ENOENT") return {}
  }
  throw new Error(`无法读取 Magpie 的 ${name}`)
}

/** Report routing groups and the model picks last saved by Magpie that refer to deleted cards. */
function referencesFor(dir, plan) {
  if (!plan.references.size) return []
  const applied = readObject(dir, "applied.json")
  const references = []
  /** Add known model references without exposing unrelated agent settings. */
  function add(type, name, values) {
    const models = [...new Set(values.filter((value) => {
      if (typeof value !== "string") return false
      const id = value.trim().replace(/^magpie\//, "").split("/")[0]
      return plan.references.has(id)
    }))]
    if (models.length) references.push({ type, name, models })
  }
  for (const [agent, state] of Object.entries(applied)) add("agent", agent, Object.values(state?.fields ?? {}))
  for (const group of plan.data.groups ?? []) {
    add("group", group.name || group.id, [...(group.members ?? []), ...(group.match ?? []), group.pick])
  }
  for (const provider of plan.data.providers) {
    if (provider) add("provider", provider.name || provider.id, provider.fallback ?? [])
  }
  return references
}

/** Provide the settings page with account discovery, mode previews and exclusive mode changes. */
export function createAccountSettings({
  input, slots, readKeys, readUsage, readRechargeRate, makePluginAuth, makeGeminiImageCompanionAuth, nativeProtocol, nativeProtocols, extractRawEmail, formatAccountLabel,
  credentialsChanged, credentialUpdate, siteMeta, readCachedSiteMeta, globalNativeDefaults = {}, globalAutoSyncKeys = false, fetchNativeModels,
}) {
  const dir = input.directory
  const slotById = new Map(slots.map((slot) => [slot.id, slot]))
  const pinnedSlots = slots.filter((slot) => slot.site)
  const balanceCache = new Map()
  const balanceFlights = new Map()
  let applyQueue = Promise.resolve()

  /** Collect persisted native card IDs for one account from its stored auth entries. */
  function knownCardsFor(entries) {
    const groups = {}
    const topUpRates = {}
    const managedRates = {}
    const managedNames = {}
    const imageModels = {}
    const geminiImageGroups = new Set()
    let geminiImagePlugin = ""
    let siteCard = ""
    for (const entry of entries ?? []) {
      const saved = meta(entry.auth, "nativeCards")
      if (!saved || typeof saved !== "object") continue
      if (!siteCard && typeof saved.site === "string" && saved.site) siteCard = saved.site
      if (saved.groups && typeof saved.groups === "object") {
        for (const [k, v] of Object.entries(saved.groups)) {
          if (typeof v === "string" && v && !groups[k]) groups[k] = v
        }
      }
      if (saved.topUpRates && typeof saved.topUpRates === "object") {
        for (const [id, rate] of Object.entries(saved.topUpRates)) {
          if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) topUpRates[id] = rate
        }
      }
      Object.assign(managedRates, saved.managedRates)
      if (saved.managedNames && typeof saved.managedNames === "object") {
        for (const [id, cardName] of Object.entries(saved.managedNames)) {
          if (typeof cardName === "string" && cardName) managedNames[id] = cardName
        }
      }
      for (const [id, models] of Object.entries(saved.imageModels ?? {})) {
        if (Array.isArray(models)) imageModels[id] = models.filter((model) => typeof model === "string" && model)
      }
      for (const g of Array.isArray(saved.geminiImageGroups) ? saved.geminiImageGroups : []) {
        if (typeof g === "string" && g) geminiImageGroups.add(g)
      }
      if (!geminiImagePlugin && typeof saved.geminiImagePlugin === "string" && saved.geminiImagePlugin) {
        geminiImagePlugin = saved.geminiImagePlugin
      }
    }
    if (!siteCard && !Object.keys(groups).length && !geminiImageGroups.size) return null
    return {
      ...(siteCard ? { site: siteCard } : {}),
      ...(Object.keys(groups).length ? { groups } : {}),
      ...(Object.keys(topUpRates).length ? { topUpRates } : {}),
      ...(Object.keys(managedRates).length ? { managedRates } : {}),
      ...(Object.keys(managedNames).length ? { managedNames } : {}),
      ...(Object.keys(imageModels).length ? { imageModels } : {}),
      ...(geminiImageGroups.size ? { geminiImageGroups: [...geminiImageGroups].sort() } : {}),
      ...(geminiImagePlugin ? { geminiImagePlugin } : {}),
    }
  }

  /** Only native sessions can adopt cards made before their IDs were tracked. */
  function allowUntrackedCards(entries) {
    return entries.some((entry) => entry.archived && meta(entry.auth, "sub2apiMode") !== "plugin")
  }

  /** Collect tracked native card IDs owned by every OTHER account so IDs never collide or cross-match. */
  function otherKnownIdsFor(accounts, excludeId) {
    const ids = new Set()
    for (const [otherId, acct] of accounts) {
      if (otherId === excludeId) continue
      const known = knownCardsFor(acct.entries)
      if (!known) continue
      if (known.site) ids.add(known.site)
      if (known.groups) {
        for (const id of Object.values(known.groups)) if (id) ids.add(id)
      }
    }
    return ids
  }

  /** Recognize archived native accounts and plugin accounts that belong to these site slots. */
  function state() {
    const auths = readObject(dir, "plugin-auth.json")
    const accounts = new Map()
    for (const [key, auth] of Object.entries(auths)) {
      const provider = key.split("#")[0]
      const archived = key.startsWith(ARCHIVE)
      const configured = slotById.get(provider)
      const legacy = /^sub2api(?:-[a-z0-9_-]+)?$/.test(provider) && (meta(auth, "loginEmail") || meta(auth, "email"))
      if (!archived && !configured && !legacy) continue
      const rawSite = meta(auth, "site") || configured?.site
      if (typeof rawSite !== "string" || !rawSite) continue
      let site
      try { site = normalizeSite(rawSite) } catch { continue }
      const email = extractRawEmail(auth, site)
      if (!email) continue
      const id = accountId(site, email)
      if (archived && key !== ARCHIVE + id) continue
      if (!accounts.has(id)) accounts.set(id, { site, email, entries: [] })
      accounts.get(id).entries.push({ key, auth, provider, archived, configured })
    }
    return { auths, accounts }
  }

  /** Pick the configured site for this URL and use an unpinned slot for manually entered URLs. */
  function pickSlot(site, selected, existing) {
    const candidates = [slotById.get(selected), slotById.get(existing)]
    return candidates.find((slot) => slot && (!slot.site || slot.site === site)) ||
      slots.find((slot) => slot.site === site) || slots.find((slot) => !slot.site)
  }

  /** Resolve the configured site slot plus a safe persisted slot ID even if the site row was removed. */
  function effectiveSlotFor(site, auth, fallbackProvider = "", { accountId: ownerId = "", bySlot = null } = {}) {
    const rawSaved = meta(auth, "sub2apiSlot")
    const savedSlotId = typeof rawSaved === "string" && rawSaved && !rawSaved.startsWith("native-sub2api-session")
      ? rawSaved
      : ""
    const nonArchiveProvider = typeof fallbackProvider === "string" && fallbackProvider &&
      !fallbackProvider.startsWith("native-sub2api-session") && !fallbackProvider.startsWith(ARCHIVE)
      ? fallbackProvider
      : ""
    let slot = pickSlot(site, undefined, savedSlotId || nonArchiveProvider)
    if (slot?.site && bySlot instanceof Map) {
      const occupant = bySlot.get(slot.id)
      if (occupant && occupant !== ownerId) {
        slot = slots.find((s) => !s.site) || null
      }
    }
    const removedSlotId = savedSlotId && savedSlotId !== "sub2api" && !slotById.has(savedSlotId) ? savedSlotId : ""
    const effectiveSlotId = slot?.id || removedSlotId
    return { slot, effectiveSlotId }
  }

  /** Assign at most one account to each pinned site slot deterministically (explicit affinity first, then same-URL). */
  function assignSlots(accounts) {
    const byAccount = new Map()
    const bySlot = new Map()
    const entriesList = [...accounts.entries()]
    for (const [id, account] of entriesList) {
      const session = primaryEntry(account.entries)
      const rawSaved = meta(session.auth, "sub2apiSlot")
      const savedSlotId = typeof rawSaved === "string" && rawSaved && !rawSaved.startsWith("native-sub2api-session") ? rawSaved : ""
      const pluginSlotId = !session.archived ? session.provider : ""
      const candidate = slotById.get(savedSlotId) || slotById.get(pluginSlotId)
      if (candidate && candidate.site === account.site && !bySlot.has(candidate.id)) {
        byAccount.set(id, candidate)
        bySlot.set(candidate.id, id)
      }
    }
    for (const [id, account] of entriesList) {
      if (byAccount.has(id)) continue
      const freeSlot = pinnedSlots.find((slot) => !slot.disabled && slot.site === account.site && !bySlot.has(slot.id))
      if (freeSlot) {
        byAccount.set(id, freeSlot)
        bySlot.set(freeSlot.id, id)
      }
    }
    return { byAccount, bySlot }
  }

  /** Collect native base IDs for sibling pinned slots sharing the same site URL. */
  function otherSlotBaseIdsFor(site, excludeSlotId = "") {
    const bases = new Set()
    for (const s of pinnedSlots) {
      if (s.site === site && s.id !== excludeSlotId) {
        bases.add(nativeBaseId(site, s.id, true))
      }
    }
    return bases
  }

  function isFreshBalance(entry) {
    if (!entry) return false
    return Date.now() - entry.fetchedAt < (entry.balance ? BALANCE_CACHE_TTL : BALANCE_ERROR_TTL)
  }

  /** Return account labels, modes, cached balances, and cached site names/icons for immediate UI rendering. */
  function list() {
    const found = state()
    const assignments = assignSlots(found.accounts)
    let metaPending = false
    const configuredSites = slots.filter((slot) => slot.site).map((slot) => {
      const cached = typeof readCachedSiteMeta === "function" ? readCachedSiteMeta(slot.site) : { icon: "", siteName: "", stale: true }
      const customIcon = validateIconValue(slot.icon)
      const siteName = cleanSiteName(cached.siteName)
      const rawIcon = customIcon || validateIconValue(cached.icon)
      const icon = /^data:image\//i.test(rawIcon) ? rawIcon : ""
      if (slot.autoIcon !== false && ((!siteName || !icon) || (customIcon && !icon))) {
        metaPending = true
      }
      return {
        id: slot.id,
        name: slot.name,
        site: slot.site,
        ...(slot.disabled ? { disabled: true } : {}),
        ...(siteName ? { siteName } : {}),
        ...(icon ? { icon } : {}),
      }
    })
    const accounts = [...found.accounts].map(([id, account]) => {
      const { site, email, entries } = account
      const session = primaryEntry(entries)
      const assignedSlot = assignments.byAccount.get(id) || null
      const { slot, effectiveSlotId } = assignedSlot
        ? { slot: assignedSlot, effectiveSlotId: assignedSlot.id }
        : effectiveSlotFor(site, session.auth, session.archived ? "" : session.provider, { accountId: id, bySlot: assignments.bySlot })
      const lookupOpts = {
        slotId: effectiveSlotId,
        slotPinned: Boolean(assignedSlot?.site),
        knownCards: knownCardsFor(entries),
        allowUntracked: allowUntrackedCards(entries),
        otherKnownIds: otherKnownIdsFor(found.accounts, id),
        otherBaseIds: otherSlotBaseIdsFor(site, effectiveSlotId),
      }
      const modes = existingNativeModes(dir, site, email.toLowerCase(), lookupOpts)
      const nativeIds = existingNativeProviderIds(dir, site, email.toLowerCase(), lookupOpts)
      if (entries.some((entry) => !entry.archived && !isCompanionEntry(entry))) modes.unshift("plugin")
      const remembered = meta(session.auth, "sub2apiMode")
      if (!modes.length && entries.some((entry) => isCompanionEntry(entry)) && (remembered === "group" || remembered === "site")) {
        modes.push(remembered)
      }
      const acctSiteName = cleanSiteName(meta(session.auth, "siteName"))
      const acctIcon = validateIconValue(meta(session.auth, "siteIcon"))
      const siteType = meta(session.auth, "siteType") === "newapi" ? "newapi" : "sub2api"
      const userId = siteType === "newapi" ? meta(session.auth, "userId") : undefined
      const authMethod = siteType === "newapi"
        ? "newapi"
        : typeof meta(session.auth, "password") === "string" && meta(session.auth, "password").length > 0
          ? "password"
          : "token"
      const cachedBalance = balanceCache.get(id)
      return {
        id, site, email, slotId: assignedSlot?.id || "", modes, nativeIds, authMethod,
        ...(siteType === "newapi" ? { siteType } : {}),
        ...(typeof userId === "number" && Number.isSafeInteger(userId) && userId > 0 ? { userId } : {}),
        mode: modes.includes(remembered) ? remembered : modes[0] || remembered,
        label: formatAccountLabel(email, site, acctSiteName),
        ...(acctSiteName ? { siteName: acctSiteName } : {}),
        ...(/^data:image\//i.test(acctIcon) ? { icon: acctIcon } : {}),
        ...(cachedBalance ? { balance: cachedBalance } : {}),
      }
    })
    const balancePending = Boolean(
      typeof readUsage === "function" &&
      found.accounts.size > 0 &&
      [...found.accounts.keys()].some((id) => !assignments.byAccount.get(id)?.disabled && !isFreshBalance(balanceCache.get(id))),
    )
    return {
      sites: configuredSites,
      metaPending,
      balancePending,
      accounts,
    }
  }

  /** Reload the latest persisted credentials for one entry and save only non-divergent rotations. */
  function sessionIo(source, onUpdated) {
    let known = source?.auth
    return {
      reload() {
        if (!source) return null
        const latest = state().auths[source.key]
        if (!latest) return null
        if (typeof credentialsChanged === "function" && typeof credentialUpdate === "function" &&
            known && credentialsChanged(known, latest)) {
          const rotatedOnly = credentialUpdate(known, latest)
          if (JSON.stringify(rotatedOnly) === JSON.stringify(latest)) {
            known = latest
            onUpdated?.(latest)
          }
        }
        return latest
      },
      async save(updated) {
        if (typeof credentialsChanged !== "function" || typeof credentialUpdate !== "function") return
        if (!source || !known || !credentialsChanged(known, updated)) return
        const latest = state().auths[source.key]
        if (!latest) return
        if (!credentialsChanged(latest, updated)) {
          const rotatedOnly = credentialUpdate(known, latest)
          if (JSON.stringify(rotatedOnly) === JSON.stringify(latest)) {
            known = latest
            onUpdated?.(latest)
          }
          return
        }
        if (!credentialsChanged(known, latest)) {
          const next = credentialUpdate(latest, updated)
          await put(source.key, next)
          known = next
          onUpdated?.(next)
        }
      },
    }
  }

  /** Fetch and cache one account's wallet balance, deduplicating concurrent reads and saving rotated tokens. */
  async function readAccountBalance(id, account, { force = false, signal } = {}) {
    const cached = balanceCache.get(id)
    if (!force && isFreshBalance(cached)) return cached
    const inFlight = balanceFlights.get(id)
    if (inFlight && (!force || inFlight.force)) return await inFlight.promise

    const startedAt = Date.now()
    const task = (async () => {
      const source = primaryEntry(account.entries)
      if (typeof readUsage !== "function") {
        return { error: "余额查询不可用", fetchedAt: Date.now() }
      }
      const io = sessionIo(source)
      let res
      try {
        res = await readUsage(source.auth, {
          signal,
          reload: io.reload,
          save: io.save,
        })
      } catch (err) {
        res = { error: err?.message || "余额查询失败" }
      }
      let entry
      if (typeof res?.balance === "string" && res.balance) {
        const amount = Number(res.balance.replace(/[^0-9.-]/g, ""))
        entry = {
          balance: res.balance,
          ...(Number.isFinite(amount) ? { amount } : {}),
          fetchedAt: Date.now(),
        }
      } else {
        entry = {
          error: res?.error || "余额不可用",
          ...(res?.signIn ? { signIn: res.signIn } : {}),
          fetchedAt: Date.now(),
        }
      }
      const existing = balanceCache.get(id)
      if (!existing || existing.fetchedAt <= startedAt || force) {
        balanceCache.delete(id)
        balanceCache.set(id, entry)
        while (balanceCache.size > BALANCE_CACHE_LIMIT) {
          balanceCache.delete(balanceCache.keys().next().value)
        }
      }
      return entry
    })()

    balanceFlights.set(id, { force, promise: task })
    try {
      return await task
    } finally {
      if (balanceFlights.get(id)?.promise === task) balanceFlights.delete(id)
    }
  }

  /** Fetch balances for one or all signed-in accounts using bounded concurrency. */
  async function balances({ account: targetId = "", force = false } = {}) {
    const found = state()
    let targets
    if (targetId) {
      const acct = found.accounts.get(targetId)
      if (!acct) return { balances: {} }
      targets = [[targetId, acct]]
    } else {
      const assignments = assignSlots(found.accounts)
      targets = [...found.accounts.entries()].filter(([id]) => !assignments.byAccount.get(id)?.disabled)
    }
    if (!targets.length) return { balances: {} }
    const signal = AbortSignal.timeout(15_000)
    const out = {}
    let cursor = 0
    const worker = async () => {
      for (;;) {
        const idx = cursor++
        if (idx >= targets.length) return
        const [id, account] = targets[idx]
        out[id] = await readAccountBalance(id, account, { force, signal })
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, targets.length) }, worker))
    return { balances: out }
  }

  /** Probe the site's built-in payment/settings endpoints for topUpRate (balance_recharge_multiplier). */
  async function siteRechargeRate({ site: rawSite, slot: slotId = "", timeoutMs = 10_000 } = {}) {
    const site = normalizeSite(rawSite)
    if (typeof readRechargeRate !== "function") {
      return { ok: false, reason: "unsupported", message: "当前服务不支持读取站点充值配置，请手动填写。" }
    }
    const found = state()
    const assignments = assignSlots(found.accounts)
    const assignedId = slotId ? assignments.bySlot.get(slotId) : ""
    let account = assignedId ? found.accounts.get(assignedId) : null
    if (account && account.site !== site) account = null
    if (!account) {
      for (const acct of found.accounts.values()) {
        if (acct.site === site) {
          account = acct
          break
        }
      }
    }
    const clampedTimeout = typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? Math.max(500, Math.min(10_000, Math.round(timeoutMs)))
      : 10_000
    const signal = AbortSignal.timeout(clampedTimeout)
    if (account?.entries?.length) {
      const source = primaryEntry(account.entries)
      const io = sessionIo(source)
      return await readRechargeRate(source.auth, {
        signal,
        reload: io.reload,
        save: io.save,
      })
    }
    return await readRechargeRate(site, { signal })
  }

  /** Fetch missing site names and CSP-safe data-URI icons in parallel for the settings UI. */
  async function fetchSiteMetaList() {
    const signal = AbortSignal.timeout(6_000)
    const targets = slots.filter((slot) => slot.site)
    const results = await Promise.all(targets.map(async (slot) => {
      const cached = typeof readCachedSiteMeta === "function" ? readCachedSiteMeta(slot.site) : { icon: "", siteName: "", stale: true }
      let siteName = cleanSiteName(cached.siteName)
      let icon = validateIconValue(slot.icon) || validateIconValue(cached.icon)
      if (siteMeta && slot.autoIcon !== false && (!siteName || !icon)) {
        try {
          const found = await siteMeta(slot.site, { signal, enabled: true })
          siteName ||= cleanSiteName(found?.siteName)
          icon ||= validateIconValue(found?.icon)
        } catch {}
      }
      if (icon && !/^data:image\//i.test(icon)) {
        try {
          icon = await inlineIconValue(icon, slot.site, { signal, timeoutMs: 4_000 })
        } catch {
          icon = ""
        }
      }
      return {
        id: slot.id,
        site: slot.site,
        ...(siteName ? { siteName } : {}),
        ...(/^data:image\//i.test(icon) ? { icon } : {}),
      }
    }))
    return { sites: results }
  }

  /** Persist credentials through Magpie's own auth store and change notification. */
  async function put(key, auth) {
    const client = input.client?.auth
    if (!client) throw new Error("Magpie 无法保存插件账号")
    if (auth) await client.set({ path: { id: key }, body: auth })
    else await client.remove({ path: { id: key } })
  }

  /** Preview deleting an account locally (never calls remote site APIs or alters upstream keys). */
  function prepareDelete(selected) {
    if (typeof selected !== "string" || !selected) {
      throw new Error("请选择要删除的账号")
    }
    const found = state()
    const current = found.accounts.get(selected)
    if (!current?.entries?.length) {
      throw new Error("该账号已退出，请刷新后重试")
    }
    const assignments = assignSlots(found.accounts)
    const { site, email, entries } = current
    const source = primaryEntry(entries)
    const pluginEntries = entries.filter((entry) => !entry.archived)
    const knownCards = knownCardsFor(entries)
    const otherKnownIds = otherKnownIdsFor(found.accounts, selected)
    const siteName = cleanSiteName(meta(source.auth, "siteName"))
    const assignedSlot = assignments.byAccount.get(selected) || null
    const { slot, effectiveSlotId } = assignedSlot
      ? { slot: assignedSlot, effectiveSlotId: assignedSlot.id }
      : effectiveSlotFor(site, source.auth, source.archived ? "" : source.provider, { accountId: selected, bySlot: assignments.bySlot })
    const name = slot?.explicitName ? slot.name : siteName || new URL(site).host
    const cards = [...new Set(pluginEntries.map((entry) => entry.provider))].map((provider) => {
      const remains = Object.keys(found.auths).some((key) => key.split("#")[0] === provider && !entries.some((entry) => entry.key === key))
      return {
        id: provider,
        name: storedPluginCardName(pluginEntries, provider, slotById.get(provider)?.name || siteName || provider),
        action: remains ? "updated" : "deleted",
        accountOnly: remains,
        role: "source",
        account: email,
      }
    })
    const plan = planNativeProviders({
      configDir: dir,
      site,
      identity: email.toLowerCase(),
      name,
      icon: "",
      keys: [],
      mode: "delete",
      prune: true,
      exclusive: true,
      pluginCards: cards,
      slotId: effectiveSlotId,
      slotPinned: Boolean(assignedSlot?.site),
      knownCards,
      allowUntracked: allowUntrackedCards(entries),
      otherKnownIds,
      otherBaseIds: otherSlotBaseIdsFor(site, effectiveSlotId),
    })
    return {
      plan,
      changes: plan.changes,
      references: referencesFor(dir, plan),
      account: selected,
      label: formatAccountLabel(email, site, siteName),
      saveSession: false,
      removeAccount: true,
      touched: [...new Set(entries.map((entry) => entry.key))],
      snapshot: found.auths,
      next: null,
      targetKey: null,
      old: entries,
    }
  }

  /** Preview disabling a site locally: remove linked provider cards while preserving panel session for re-enable. */
  function prepareDisable(selected, requestedSlotId) {
    if (typeof selected !== "string" || !selected) {
      throw new Error("请选择要禁用的站点账号")
    }
    const found = state()
    const current = found.accounts.get(selected)
    if (!current?.entries?.length) {
      throw new Error("该账号已退出，请刷新后重试")
    }
    const assignments = assignSlots(found.accounts)
    if (requestedSlotId && assignments.bySlot.get(requestedSlotId) !== selected) {
      throw new Error("该站点关联的账号已变更，请刷新后重试")
    }
    const { site, email, entries } = current
    const source = primaryEntry(entries)
    const pluginEntries = entries.filter((entry) => !entry.archived)
    const archive = entries.find((entry) => entry.archived)
    const knownCards = knownCardsFor(entries)
    const otherKnownIds = otherKnownIdsFor(found.accounts, selected)
    const siteName = cleanSiteName(meta(source.auth, "siteName"))
    const assignedSlot = assignments.byAccount.get(selected) || null
    const { slot, effectiveSlotId } = assignedSlot
      ? { slot: assignedSlot, effectiveSlotId: assignedSlot.id }
      : effectiveSlotFor(site, source.auth, source.archived ? "" : source.provider, { accountId: selected, bySlot: assignments.bySlot })
    const lookupOpts = {
      slotId: effectiveSlotId,
      slotPinned: Boolean(assignedSlot?.site),
      knownCards,
      allowUntracked: allowUntrackedCards(entries),
      otherKnownIds,
      otherBaseIds: otherSlotBaseIdsFor(site, effectiveSlotId),
    }
    const rememberedMode = meta(source.auth, "sub2apiMode") ||
      (pluginEntries.some((entry) => !isCompanionEntry(entry)) ? "plugin" : existingNativeModes(dir, site, email.toLowerCase(), lookupOpts)[0] || "group")
    const targetKey = archive?.key || (ARCHIVE + selected)
    const old = entries.filter((entry) => entry.key !== targetKey)

    const baseAuth = source.auth && typeof source.auth === "object" ? { ...source.auth } : {}
    const rawMeta = baseAuth.metadata && typeof baseAuth.metadata === "object" && !Array.isArray(baseAuth.metadata)
      ? { ...baseAuth.metadata }
      : {}
    if (!baseAuth.metadata || typeof baseAuth.metadata !== "object" || Array.isArray(baseAuth.metadata)) {
      for (const field of ["email", "username", "password", "accessToken", "refreshToken", "expiresAt", "protocol", "siteIcon", "siteName", "site", "siteType", "userId", "quotaPerUnit", "loginEmail", "sub2apiMode", "sub2apiSlot"]) {
        if (baseAuth[field] !== undefined && rawMeta[field] === undefined) rawMeta[field] = baseAuth[field]
        delete baseAuth[field]
      }
    }
    for (const field of ["apiKeys", "apiKeyId", "apiPlatform", "modelRoutes", "nativeCards"]) {
      delete baseAuth[field]
      delete rawMeta[field]
    }
    const metadata = {
      ...rawMeta,
      site,
      loginEmail: email,
      sub2apiMode: rememberedMode,
      ...(effectiveSlotId ? { sub2apiSlot: effectiveSlotId } : {}),
      ...(siteName ? { siteName } : {}),
    }
    const next = { ...baseAuth, type: baseAuth.type || "api", key: "", metadata }

    const name = slot?.explicitName ? slot.name : siteName || new URL(site).host
    const cards = [...new Set(pluginEntries.map((entry) => entry.provider))].map((provider) => {
      const remains = Object.keys(found.auths).some((key) => key.split("#")[0] === provider && !old.some((entry) => entry.key === key))
      return {
        id: provider,
        name: storedPluginCardName(pluginEntries, provider, slotById.get(provider)?.name || siteName || provider),
        action: remains ? "updated" : "deleted",
        accountOnly: remains,
        role: "source",
        account: email,
      }
    })
    const plan = planNativeProviders({
      configDir: dir,
      site,
      identity: email.toLowerCase(),
      name,
      icon: "",
      keys: [],
      mode: "delete",
      prune: true,
      exclusive: true,
      pluginCards: cards,
      slotId: effectiveSlotId,
      slotPinned: Boolean(assignedSlot?.site),
      knownCards,
      allowUntracked: allowUntrackedCards(entries),
      otherKnownIds,
      otherBaseIds: otherSlotBaseIdsFor(site, effectiveSlotId),
    })
    return {
      plan,
      changes: plan.changes,
      references: referencesFor(dir, plan),
      account: selected,
      slotId: requestedSlotId || "",
      label: formatAccountLabel(email, site, siteName),
      saveSession: false,
      disableSite: true,
      touched: [...new Set([targetKey, ...old.map((entry) => entry.key)])],
      snapshot: found.auths,
      next,
      targetKey,
      old,
    }
  }

  /** Prepare the new mode and identify exactly which accounts and cards will be replaced. */
  async function prepare({ account: selected, slot: slotId, site: address, method, email: enteredEmail, password, token, userId, mode, prune, applyConfig, autoReadTopUpRate }, { automatic = false } = {}) {
    if (mode === "delete") return prepareDelete(selected)
    if (mode === "disable") return prepareDisable(selected, slotId)
    let found = state()
    const current = found.accounts.get(selected)
    const signal = AbortSignal.timeout(45_000)
    const source = current ? primaryEntry(current.entries) : null
    if (automatic && (!source?.archived || meta(source.auth, "sub2apiMode") !== mode)) return null
    if (selected && !source) throw new Error("该账号已退出，请重新登录")
    let site, auth
    if (source) {
      site = current.site
      auth = source.auth
    } else {
      const requested = slotById.get(slotId)
      if (requested?.disabled) {
        throw new Error("该站点已禁用，请先启用站点")
      }
      if (requested?.site && address && normalizeSite(address) !== requested.site) {
        throw new Error("所选站点地址与当前配置不一致，请刷新后重试")
      }
      site = normalizeSite(requested?.site || address)
      if (method === "password") auth = await login(site, enteredEmail?.trim(), password, { signal })
      else if (method === "token") auth = await loginWithToken(site, token, { signal })
      else if (method === "newapi") auth = await loginWithNewApiToken(site, token, { signal, userId })
      else throw new Error("请选择站点登录方式")
    }

    const email = extractRawEmail(auth, site)
    if (!email) throw new Error("无法识别站点账号")
    const id = accountId(site, email)
    const assignments = assignSlots(found.accounts)
    const previous = found.accounts.get(id)?.entries ?? []
    const pluginEntries = previous.filter((entry) => !entry.archived && !isCompanionEntry(entry))
    const companionEntries = previous.filter((entry) => !entry.archived && isCompanionEntry(entry))
    const archive = previous.find((entry) => entry.archived)

    let slot = null
    if (!selected && slotId) {
      const requested = slotById.get(slotId)
      if (requested?.site) {
        const occupant = assignments.bySlot.get(requested.id)
        if (occupant && occupant !== id) {
          throw new Error("该站点已登录其他账号（每个站点最多支持 1 个账号），请先删除现有账号，或添加一个相同站点以登录多账号")
        }
        const existingBinding = assignments.byAccount.get(id)
        if (existingBinding && existingBinding.id !== requested.id) {
          throw new Error("该账号已在其他站点条目中登录，请使用其他账号或先删除原站点中的账号")
        }
        slot = requested
      } else {
        slot = requested || assignments.byAccount.get(id) ||
          pinnedSlots.find((s) => !s.disabled && s.site === site && !assignments.bySlot.has(s.id)) ||
          slots.find((s) => !s.site) || null
      }
    } else if (selected) {
      const assigned = assignments.byAccount.get(id)
      if (assigned) {
        slot = assigned
      } else {
        const existingPlugin = pluginEntries.map((e) => slotById.get(e.provider)).find((s) => s && (!s.site || s.site === site))
        if (mode === "plugin" && existingPlugin) {
          const occupant = assignments.bySlot.get(existingPlugin.id)
          if (!occupant || occupant === id) slot = existingPlugin
        }
        if (!slot) {
          slot = pinnedSlots.find((s) => !s.disabled && s.site === site && (!assignments.bySlot.has(s.id) || assignments.bySlot.get(s.id) === id)) ||
            slots.find((s) => !s.site) || null
        }
      }
    } else {
      slot = assignments.byAccount.get(id) ||
        pinnedSlots.find((s) => !s.disabled && s.site === site && !assignments.bySlot.has(s.id)) ||
        slots.find((s) => !s.site) || null
    }

    if (slot?.disabled) {
      if (automatic) return null
      throw new Error("该站点已禁用，请先启用站点")
    }
    if (automatic && !(slot?.autoSyncKeys ?? globalAutoSyncKeys)) return null

    if (mode === "plugin" && !slot) {
      const hasPinnedForSite = pinnedSlots.some((s) => s.site === site)
      throw new Error(hasPinnedForSite
        ? "该站点已绑定其他账号（每个站点最多支持 1 个账号），请先添加一个相同站点后再使用插件供应商"
        : "请先在站点设置保存此站点，再添加为插件供应商")
    }
    const target = mode === "plugin" ? previous.find((entry) => !entry.archived && entry.provider === slot.id) : archive
    const targetKey = target?.key || (mode === "plugin" ? `${slot.id}#${id}` : ARCHIVE + id)
    const savedMode = meta(auth, "sub2apiMode")
    const knownCards = knownCardsFor(previous)
    const otherKnownIds = otherKnownIdsFor(found.accounts, id)
    const otherBaseIds = otherSlotBaseIdsFor(site, slot?.id || "")
    const lookupOpts = {
      slotId: slot?.id || "", slotPinned: Boolean(slot?.site), knownCards, otherKnownIds, otherBaseIds,
      allowUntracked: allowUntrackedCards(previous),
    }
    const nativeModes = existingNativeModes(dir, site, email.toLowerCase(), lookupOpts)
    const switching = (savedMode && savedMode !== mode) || pluginEntries.some((entry) => entry.key !== targetKey) ||
      nativeModes.some((kind) => kind !== mode)
    // A scheduled refresh must follow the saved mode and must not recreate a manually removed last card.
    if (automatic && (switching || (!nativeModes.includes(mode) && !companionEntries.length))) return null
    let expectedSource = source?.auth
    const io = sessionIo(source, (next) => { expectedSource = next })
    // Preview may renew a rotating Sub2API token. Save the renewal only for the
    // current login, even if the user cancels the provider changes.
    const result = await readKeys(auth, {
      signal,
      reload: io.reload,
      save: io.save,
    })
    found = state()
    const now = found.accounts.get(id)?.entries ?? []
    if (now.length !== previous.length || previous.some((entry) => {
      const expected = entry.key === source?.key ? expectedSource : entry.auth
      return JSON.stringify(found.auths[entry.key]) !== JSON.stringify(expected)
    })) {
      throw new Error("账号已在其他窗口修改，请重新预览")
    }
    if (result.keys.length === 0 && (switching || !source || mode === "plugin")) {
      throw new Error("站点没有可用 Key，无法创建目标供应商")
    }
    let sessionAuth = result.auth
    let autoTopUpRate = null
    if (
      autoReadTopUpRate === true &&
      !source &&
      slot?.site &&
      !Object.prototype.hasOwnProperty.call(slot.nativeDefaults || {}, "topUpRate") &&
      typeof readRechargeRate === "function"
    ) {
      try {
        const timeoutSig = AbortSignal.timeout(3_500)
        const rateSig = typeof AbortSignal.any === "function" ? AbortSignal.any([signal, timeoutSig]) : timeoutSig
        const rateRes = await readRechargeRate(sessionAuth, {
          signal: rateSig,
          /** Keep any rotated tokens in the preview's session until the user confirms it. */
          save(updated) { sessionAuth = updated },
        })
        if (rateRes?.ok && typeof rateRes.topUpRate === "number" && Number.isFinite(rateRes.topUpRate) && rateRes.topUpRate > 0) {
          autoTopUpRate = rateRes.topUpRate
        }
      } catch {}
    }
    let siteName = cleanSiteName(meta(sessionAuth, "siteName"))
    let icon = validateIconValue(slot?.icon) || validateIconValue(meta(sessionAuth, "siteIcon"))
    if (typeof readCachedSiteMeta === "function" && (!siteName || !icon)) {
      const cached = readCachedSiteMeta(site)
      siteName ||= cleanSiteName(cached.siteName)
      icon ||= validateIconValue(cached.icon)
    }
    if (siteMeta && slot?.autoIcon !== false && (!siteName || !icon)) {
      const appearance = await siteMeta(site, { signal, enabled: true })
      siteName ||= cleanSiteName(appearance.siteName)
      icon ||= validateIconValue(appearance.icon)
    }
    // Ensure native cards receive a canonical base64 data URI even if the icon came from an https:// URL or URL-encoded SVG.
    if (icon) {
      const inlined = await inlineIconValue(icon, site, { signal, timeoutMs: 4_000 })
      if (inlined) icon = inlined
    }
    const baseAuth = sessionAuth && typeof sessionAuth === "object" ? { ...sessionAuth } : {}
    const rawMeta = baseAuth.metadata && typeof baseAuth.metadata === "object" && !Array.isArray(baseAuth.metadata)
      ? { ...baseAuth.metadata }
      : {}
    if (!baseAuth.metadata || typeof baseAuth.metadata !== "object" || Array.isArray(baseAuth.metadata)) {
      for (const field of ["email", "username", "password", "accessToken", "refreshToken", "expiresAt", "protocol", "siteIcon", "siteName", "site", "siteType", "userId", "quotaPerUnit", "loginEmail", "sub2apiMode", "sub2apiSlot"]) {
        if (baseAuth[field] !== undefined && rawMeta[field] === undefined) rawMeta[field] = baseAuth[field]
        delete baseAuth[field]
      }
    }
    for (const field of ["apiKeys", "apiKeyId", "apiPlatform", "modelRoutes"]) {
      delete baseAuth[field]
    }
    const name = slot?.explicitName ? slot.name : siteName || new URL(site).host
    const metadata = { ...rawMeta, site, loginEmail: email, sub2apiMode: mode,
      ...(slot ? { sub2apiSlot: slot.id } : {}),
      ...(siteName ? { siteName } : {}),
      ...(icon ? { siteIcon: compactPersistedIcon(icon) } : {}) }
    if (!slot) delete metadata.sub2apiSlot
    const next = { ...baseAuth, metadata }
    if (mode === "plugin") {
      delete metadata.sub2apiCompanion
      delete metadata.sub2apiCompanionGroups
      Object.assign(next, makePluginAuth(next, result.keys, result.selected, email))
    } else {
      // Keep the panel session available for future sync without publishing a provider login.
      next.key = ""
      for (const field of ["apiKeys", "apiKeyId", "apiPlatform", "modelRoutes", "sub2apiCompanion", "sub2apiCompanionGroups"]) delete metadata[field]
    }

    const keysWithProtocol = result.keys.map((key) => {
      const protocols = typeof nativeProtocols === "function"
        ? nativeProtocols(sessionAuth, key)
        : [nativeProtocol(sessionAuth, key)]
      return { ...key, protocol: protocols[0], ...(protocols.length > 1 ? { protocols } : {}) }
    })
    const effectiveSlotDefaults = autoTopUpRate
      ? { ...(slot?.nativeDefaults || {}), topUpRate: autoTopUpRate }
      : slot?.nativeDefaults
    const nativeConfig = resolveNativeConfig(globalNativeDefaults, effectiveSlotDefaults)
    const priorGeminiImageGroups = new Set([
      ...(knownCards?.geminiImageGroups ?? []),
      ...companionEntries.flatMap((entry) => {
        const list = meta(entry.auth, "sub2apiCompanionGroups")
        return Array.isArray(list) ? list.filter((g) => typeof g === "string" && g) : []
      }),
    ])
    let discoveredModels
    if (mode !== "plugin" && keysWithProtocol.length && typeof fetchNativeModels === "function") {
      try {
        discoveredModels = await fetchNativeModels(site, keysWithProtocol, mode, {
          signal, includeChat: nativeConfig.effective.modelSelection === "all", priorGeminiImageGroups,
          protocol: meta(sessionAuth, "protocol") || "auto",
        })
      } catch (error) {
        // An interrupted discovery cannot safely retire or migrate existing cards.
        throw new Error("无法读取模型目录，请稍后重新同步", { cause: error })
      }
    }

    const detectedGeminiImageGroups = mode !== "plugin" && discoveredModels?.geminiImageGroups instanceof Set
      ? discoveredModels.geminiImageGroups
      : new Set()
    let nativeKeys = keysWithProtocol
    let companion = null
    let migratedGroups = null
    let migratedKeySlugs = null
    const companionGroupList = []
    if (mode !== "plugin" && slot && typeof makeGeminiImageCompanionAuth === "function" && detectedGeminiImageGroups.size > 0) {
      const geminiImageKeys = keysWithProtocol.filter((key) => detectedGeminiImageGroups.has(keyGroupToken(key)))
      if (geminiImageKeys.length > 0) {
        const companionKey = `${slot.id}#${id}`
        const existingSlotEntry = now.find((entry) => entry.key === companionKey)
        const existingCompanion = existingSlotEntry && isCompanionEntry(existingSlotEntry) ? existingSlotEntry : null
        const activeGroups = [...new Set(geminiImageKeys.map(keyGroupToken))].sort()
        const companionLabel = companionCardName(name, geminiImageKeys, nativeConfig.effective.nameTemplate, email.toLowerCase())
        const companionAuth = makeGeminiImageCompanionAuth(next, geminiImageKeys, email, {
          mode,
          slotId: slot.id,
          groups: activeGroups,
          displayName: companionLabel,
          itemsByKey: discoveredModels?.geminiImageItemsByKey,
          priorAuth: existingCompanion?.auth,
        })
        if (companionAuth) {
          nativeKeys = keysWithProtocol.filter((key) => !detectedGeminiImageGroups.has(keyGroupToken(key)))
          migratedGroups = new Set(activeGroups)
          migratedKeySlugs = new Set(geminiImageKeys.map((key) => sanitizeKeySlug(key.id)).filter(Boolean))
          companionGroupList.push(...activeGroups)
          const changed = !existingSlotEntry || JSON.stringify(found.auths[companionKey]) !== JSON.stringify(companionAuth)
          companion = {
            key: companionKey,
            provider: slot.id,
            name: companionLabel,
            auth: companionAuth,
            changed,
            existed: Boolean(existingSlotEntry),
            wasCompanion: Boolean(existingCompanion),
            keys: geminiImageKeys,
          }
        }
      }
    }

    // Moving from a shared slot removes only this login. The card is deleted
    // after its last login migrates, so it never takes another site's routes.
    const old = now.filter((entry) => entry.key !== targetKey && entry.key !== companion?.key)
    const cards = [...new Set(old.filter((entry) => !entry.archived).map((entry) => entry.provider))].map((provider) => {
      const remains = Object.keys(found.auths).some((key) => key.split("#")[0] === provider && !old.some((entry) => entry.key === key))
      return {
        id: provider,
        name: storedPluginCardName(old, provider, slotById.get(provider)?.name || provider),
        action: remains ? "updated" : "deleted",
        accountOnly: remains,
        role: "source",
        account: email,
      }
    })
    if (mode === "plugin") {
      const shares = Object.keys(found.auths).some((key) => key.split("#")[0] === slot.id && key !== targetKey)
      const existsOnSlot = Object.keys(found.auths).some((key) => key.split("#")[0] === slot.id)
      cards.push({ id: slot.id, name: slot.name, action: existsOnSlot ? "updated" : "created",
        accountOnly: shares, role: "destination", account: email })
    } else if (companion) {
      const shares = Object.keys(found.auths).some((key) => key.split("#")[0] === companion.provider && key !== companion.key)
      const action = !companion.existed
        ? (shares ? "updated" : "created")
        : companion.changed
          ? "updated"
          : "unchanged"
      cards.push({
        id: companion.provider,
        name: companion.name,
        action,
        accountOnly: shares,
        role: "destination",
        account: email,
        companion: true,
        keys: companion.keys,
      })
    }

    const shouldApplyConfig = !automatic && applyConfig === true
    const siteType = meta(sessionAuth, "siteType") === "newapi" ? "newapi" : "sub2api"
    const balanceToken = siteType === "newapi" ? (meta(sessionAuth, "accessToken") || "") : ""
    const balanceUserId = siteType === "newapi" ? (meta(sessionAuth, "userId") ?? null) : null
    const quotaPerUnit = siteType === "newapi" ? meta(sessionAuth, "quotaPerUnit") : undefined
    const plan = planNativeProviders({
      configDir: dir, site, siteType, balanceToken, balanceUserId, quotaPerUnit,
      identity: email.toLowerCase(), name, icon,
      keys: nativeKeys,
      mode, prune: prune === true, applyConfig: shouldApplyConfig, exclusive: true, pluginCards: cards,
      ...lookupOpts, nativeConfig, ...discoveredModels,
      ...(migratedGroups ? { migratedGroups, migratedKeySlugs } : {}),
    })
    if (companion) {
      plan.nativeCards.geminiImageGroups = companionGroupList
      plan.nativeCards.geminiImagePlugin = companion.provider
    }
    if (plan.nativeCards && Object.keys(plan.nativeCards).length) {
      next.metadata.nativeCards = plan.nativeCards
    } else {
      delete next.metadata.nativeCards
    }
    const touched = [...new Set([targetKey, ...(companion ? [companion.key] : []), ...old.map((entry) => entry.key)])]
    return {
      plan, changes: plan.changes, references: referencesFor(dir, plan),
      account: id, slotId: slot?.site ? slot.id : "", label: formatAccountLabel(email, site, siteName),
      // Legacy cards may need only a session write to establish their automatic rate/name history.
      saveSession: !source ||
        !isDeepStrictEqual(knownCards?.managedRates, plan.nativeCards.managedRates) ||
        !isDeepStrictEqual(knownCards?.managedNames, plan.nativeCards.managedNames),
      ...(shouldApplyConfig ? { applyConfig: true } : {}),
      ...(autoTopUpRate ? { autoTopUpRate } : {}),
      ...(companion ? { companion: { key: companion.key, auth: companion.auth, changed: companion.changed } } : {}),
      touched, snapshot: found.auths, next, targetKey, old,
    }
  }

  /** Apply one preview, restoring the old mode if one of the persistence steps fails. */
  async function applyChange(entry) {
    verifyNativePlan(dir, entry.plan)
    if (JSON.stringify(referencesFor(dir, entry.plan)) !== JSON.stringify(entry.references)) {
      throw new Error("引用旧供应商的模型配置已变更，请重新预览")
    }
    const currentState = state()
    const { auths } = currentState
    if (!entry.removeAccount && entry.slotId) {
      const occupant = assignSlots(currentState.accounts).bySlot.get(entry.slotId)
      if (occupant && occupant !== entry.account) {
        throw new Error("该站点已被其他账号占用，请重新预览")
      }
    }
    const slotsAffected = new Set(entry.touched.map((key) => key.split("#")[0]))
    /** Compare slot membership so a newly added shared login stays protected. */
    const related = (all) => Object.keys(all).filter((key) => slotsAffected.has(key.split("#")[0])).sort()
    if (JSON.stringify(related(auths)) !== JSON.stringify(related(entry.snapshot)) ||
        entry.touched.some((key) => JSON.stringify(auths[key]) !== JSON.stringify(entry.snapshot[key]))) {
      throw new Error("账号已在其他窗口修改，请重新预览")
    }
    const undo = []
    try {
      if (entry.targetKey) {
        await put(entry.targetKey, entry.next)
        undo.push(() => put(entry.targetKey, auths[entry.targetKey]))
      }
      if (entry.companion?.changed) {
        await put(entry.companion.key, entry.companion.auth)
        undo.push(() => put(entry.companion.key, auths[entry.companion.key]))
      }
      const written = applyNativeProviders(dir, entry.plan)
      undo.push(() => restoreNativeProviders(entry.plan, written))
      for (const { key, auth } of entry.old) {
        await put(key, null)
        undo.push(() => put(key, auth))
      }
    } catch (error) {
      let restorationFailed = false
      for (const revert of undo.reverse()) {
        try { await revert() } catch { restorationFailed = true }
      }
      if (restorationFailed) {
        throw new Error(entry.removeAccount
          ? "删除失败，部分配置无法恢复，请重新打开设置检查账号和供应商"
          : "切换失败，部分配置无法恢复，请重新打开设置检查账号和供应商")
      }
      throw error
    }
    balanceCache.delete(entry.account)
  }

  /** Serialize confirmations so two previews cannot overwrite each other inside the host. */
  function apply(entry) {
    const task = applyQueue.then(() => applyChange(entry))
    applyQueue = task.catch(() => {})
    return task
  }

  /** Replace expired panel credentials for an existing account without modifying its provider cards. */
  async function reauth({ account: selected, method, email: enteredEmail, password, token, userId } = {}) {
    if (typeof selected !== "string" || !selected) {
      throw new Error("请选择要更新凭据的账号")
    }
    if (method !== "password" && method !== "token" && method !== "newapi") {
      throw new Error("请选择站点登录方式")
    }
    const found = state()
    const current = found.accounts.get(selected)
    if (!current?.entries?.length) {
      throw new Error("该账号已退出，请刷新后重试")
    }
    const site = current.site
    const signal = AbortSignal.timeout(20_000)
    const freshAuth = method === "password"
      ? await login(site, enteredEmail?.trim() || current.email, password, { signal })
      : method === "newapi"
        ? await loginWithNewApiToken(site, token, { signal, userId })
        : await loginWithToken(site, token, { signal })
    const authedEmail = extractRawEmail(freshAuth, site)
    if (!authedEmail) throw new Error("无法识别站点账号")
    if (accountId(site, authedEmail) !== selected) {
      throw new Error(`输入的凭据属于其他账号（${authedEmail}），请使用原账号重新登录或先删除当前账号`)
    }

    const freshMeta = freshAuth?.metadata && typeof freshAuth.metadata === "object" ? freshAuth.metadata : freshAuth
    const commit = async () => {
      const latest = state()
      const live = latest.accounts.get(selected)
      if (!live?.entries?.length) {
        throw new Error("该账号已退出，请刷新后重试")
      }
      const targets = live.entries.filter((entry) => !isCompanionEntry(entry))
      if (!targets.length) {
        throw new Error("该账号当前无可更新的登录会话，请重新登录")
      }
      const previousToken = meta(primaryEntry(live.entries)?.auth, "accessToken") || ""
      const undo = []
      try {
        for (const entry of targets) {
          const prev = latest.auths[entry.key]
          if (!prev || typeof prev !== "object") continue
          const next = { ...prev }
          const nested = prev.metadata && typeof prev.metadata === "object" && !Array.isArray(prev.metadata)
          const target = nested ? { ...prev.metadata } : next
          if (nested) next.metadata = target
          for (const field of ["accessToken", "refreshToken", "expiresAt", "siteType", "userId", "quotaPerUnit"]) {
            if (freshMeta[field] === undefined) delete target[field]
            else target[field] = freshMeta[field]
          }
          if (method === "password") target.password = freshMeta.password
          else delete target.password
          if (typeof freshMeta.username === "string" && freshMeta.username) {
            target.username = freshMeta.username
          }
          await put(entry.key, next)
          undo.push(() => put(entry.key, prev))
        }
      } catch (error) {
        for (const revert of undo.reverse()) {
          try { await revert() } catch {}
        }
        throw error
      }
      if (method === "newapi" && typeof freshMeta.accessToken === "string" && freshMeta.accessToken) {
        try {
          const assignments = assignSlots(latest.accounts)
          const assignedSlot = assignments.byAccount.get(selected) || null
          const primary = primaryEntry(live.entries)
          const { effectiveSlotId } = assignedSlot
            ? { effectiveSlotId: assignedSlot.id }
            : effectiveSlotFor(site, primary.auth, primary.archived ? "" : primary.provider, { accountId: selected, bySlot: assignments.bySlot })
          syncNativeBalanceToken({
            configDir: dir,
            site,
            identity: live.email.toLowerCase(),
            balanceToken: freshMeta.accessToken,
            previousToken,
            balanceUserId: freshMeta.userId ?? null,
            quotaPerUnit: freshMeta.quotaPerUnit,
            slotId: effectiveSlotId,
            slotPinned: Boolean(assignedSlot?.site),
            knownCards: knownCardsFor(live.entries),
            otherKnownIds: otherKnownIdsFor(latest.accounts, selected),
            otherBaseIds: otherSlotBaseIdsFor(site, effectiveSlotId),
            allowUntracked: allowUntrackedCards(live.entries),
          })
        } catch {}
      }
      balanceCache.delete(selected)
      return { ok: true, account: selected, authMethod: method }
    }

    const task = applyQueue.then(commit)
    applyQueue = task.catch(() => {})
    return await task
  }

  /** Refresh previously generated native cards via the same authoritative snapshot and save as manual sync. */
  async function refreshNativeCards(log) {
    for (const [id, { site, entries }] of state().accounts) {
      const archive = entries.find((entry) => entry.archived)
      const mode = meta(archive?.auth, "sub2apiMode")
      if (mode !== "site" && mode !== "group") continue
      const host = new URL(site).host
      try {
        const entry = await prepare({ account: id, mode }, { automatic: true })
        const hasChanges = entry && (
          entry.plan.configChanged ||
          entry.saveSession ||
          Boolean(entry.plan.imageSettings) ||
          Boolean(entry.companion?.changed) ||
          entry.old.length > 0
        )
        if (!hasChanges) continue
        await apply(entry)
        const { created, updated, deleted } = entry.changes
        const parts = [`新增 ${created.length} 张`, `更新 ${updated.length} 张`]
        if (deleted.length) parts.push(`删除 ${deleted.length} 张`)
        log(`${host} 原生卡 Key 已自动同步，${parts.join("，")}`)
      } catch {
        log(`${host} 原生卡 Key 自动同步失败，可在站点设置中手动同步查看详情`, "warn")
      }
    }
  }

  return { list, siteMetaList: fetchSiteMetaList, balances, siteRechargeRate, prepare, apply, reauth, refreshNativeCards }
}
