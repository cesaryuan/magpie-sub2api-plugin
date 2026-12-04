import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import { login, loginWithToken, meta, normalizeSite } from "./internal.mjs"
import { cleanSiteName, compactPersistedIcon, inlineIconValue, validateIconValue } from "./icon.mjs"
import {
  applyNativeProviders, existingNativeModes, existingNativeProviderIds, planNativeProviders, restoreNativeProviders, verifyNativePlan,
} from "./native-providers.mjs"
import { resolveNativeConfig } from "./native-config.mjs"

const ARCHIVE = "native-sub2api-session#"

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
  input, slots, readKeys, makePluginAuth, nativeProtocol, nativeProtocols, extractRawEmail, formatAccountLabel,
  credentialsChanged, credentialUpdate, siteMeta, readCachedSiteMeta, globalNativeDefaults = {}, fetchNativeModels,
}) {
  const dir = input.directory
  const slotById = new Map(slots.map((slot) => [slot.id, slot]))
  let applyQueue = Promise.resolve()

  /** Collect persisted native card IDs for one account from its stored auth entries. */
  function knownCardsFor(entries) {
    const groups = {}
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
    }
    if (!siteCard && !Object.keys(groups).length) return null
    return { ...(siteCard ? { site: siteCard } : {}), ...(Object.keys(groups).length ? { groups } : {}) }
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
  function effectiveSlotFor(site, auth, fallbackProvider = "") {
    const rawSaved = meta(auth, "sub2apiSlot")
    const savedSlotId = typeof rawSaved === "string" && rawSaved && !rawSaved.startsWith("native-sub2api-session")
      ? rawSaved
      : ""
    const nonArchiveProvider = typeof fallbackProvider === "string" && fallbackProvider &&
      !fallbackProvider.startsWith("native-sub2api-session") && !fallbackProvider.startsWith(ARCHIVE)
      ? fallbackProvider
      : ""
    const slot = pickSlot(site, undefined, savedSlotId || nonArchiveProvider)
    const effectiveSlotId = slot?.id || (savedSlotId && savedSlotId !== "sub2api" ? savedSlotId : "")
    return { slot, effectiveSlotId }
  }

  /** Return account labels, modes, and cached site names/icons for immediate UI rendering. */
  function list() {
    const found = state()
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
        ...(siteName ? { siteName } : {}),
        ...(icon ? { icon } : {}),
      }
    })
    return {
      sites: configuredSites,
      metaPending,
      accounts: [...found.accounts].map(([id, account]) => {
        const { site, email, entries } = account
        const session = entries.find((entry) => entry.configured) || entries.find((entry) => !entry.archived) || entries[0]
        const { slot, effectiveSlotId } = effectiveSlotFor(site, session.auth, session.archived ? "" : session.provider)
        const lookupOpts = {
          slotId: effectiveSlotId,
          slotPinned: Boolean(slot?.site),
          knownCards: knownCardsFor(entries),
          otherKnownIds: otherKnownIdsFor(found.accounts, id),
        }
        const modes = existingNativeModes(dir, site, email.toLowerCase(), lookupOpts)
        const nativeIds = existingNativeProviderIds(dir, site, email.toLowerCase(), lookupOpts)
        if (entries.some((entry) => !entry.archived)) modes.unshift("plugin")
        const remembered = meta(session.auth, "sub2apiMode")
        const acctSiteName = cleanSiteName(meta(session.auth, "siteName"))
        const acctIcon = validateIconValue(meta(session.auth, "siteIcon"))
        return {
          id, site, modes, nativeIds, mode: modes.includes(remembered) ? remembered : modes[0] || remembered,
          label: formatAccountLabel(email, site, acctSiteName),
          ...(acctSiteName ? { siteName: acctSiteName } : {}),
          ...(/^data:image\//i.test(acctIcon) ? { icon: acctIcon } : {}),
        }
      }),
    }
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
    const { site, email, entries } = current
    const source = entries.find((entry) => entry.configured) || entries.find((entry) => !entry.archived) || entries[0]
    const pluginEntries = entries.filter((entry) => !entry.archived)
    const knownCards = knownCardsFor(entries)
    const otherKnownIds = otherKnownIdsFor(found.accounts, selected)
    const siteName = cleanSiteName(meta(source.auth, "siteName"))
    const { slot, effectiveSlotId } = effectiveSlotFor(site, source.auth, source.archived ? "" : source.provider)
    const name = slot?.explicitName ? slot.name : siteName || new URL(site).host
    const cards = [...new Set(pluginEntries.map((entry) => entry.provider))].map((provider) => {
      const remains = Object.keys(found.auths).some((key) => key.split("#")[0] === provider && !entries.some((entry) => entry.key === key))
      return {
        id: provider,
        name: slotById.get(provider)?.name || siteName || provider,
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
      slotPinned: Boolean(slot?.site),
      knownCards,
      otherKnownIds,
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

  /** Prepare the new mode and identify exactly which accounts and cards will be replaced. */
  async function prepare({ account: selected, slot: slotId, site: address, method, email: enteredEmail, password, token, mode, prune }) {
    if (mode === "delete") return prepareDelete(selected)
    let found = state()
    const current = found.accounts.get(selected)
    const signal = AbortSignal.timeout(45_000)
    const source = current?.entries.find((entry) => entry.configured) || current?.entries[0]
    if (selected && !source) throw new Error("该账号已退出，请重新登录")
    let site, auth
    if (source) {
      site = current.site
      auth = source.auth
    } else {
      site = normalizeSite(slotById.get(slotId)?.site || address)
      if (method === "password") auth = await login(site, enteredEmail?.trim(), password, { signal })
      else if (method === "token") auth = await loginWithToken(site, token, { signal })
      else throw new Error("请选择 Sub2API 登录方式")
    }

    const email = extractRawEmail(auth, site)
    if (!email) throw new Error("无法识别站点账号")
    const id = accountId(site, email)
    const previous = found.accounts.get(id)?.entries ?? []
    const pluginEntries = previous.filter((entry) => !entry.archived)
    const archive = previous.find((entry) => entry.archived)
    const slot = pickSlot(site, selected ? undefined : slotId, meta(auth, "sub2apiSlot") || pluginEntries[0]?.provider)
    if (mode === "plugin" && !slot) throw new Error("请先在站点设置保存此站点，再添加为插件供应商")
    const target = mode === "plugin" ? pluginEntries.find((entry) => entry.provider === slot.id) : archive
    const targetKey = target?.key || (mode === "plugin" ? `${slot.id}#${id}` : ARCHIVE + id)
    const savedMode = meta(auth, "sub2apiMode")
    const knownCards = knownCardsFor(previous)
    const otherKnownIds = otherKnownIdsFor(found.accounts, id)
    const lookupOpts = { slotId: slot?.id || "", slotPinned: Boolean(slot?.site), knownCards, otherKnownIds }
    const switching = (savedMode && savedMode !== mode) || pluginEntries.some((entry) => entry.key !== targetKey) ||
      existingNativeModes(dir, site, email.toLowerCase(), lookupOpts).some((kind) => kind !== mode)
    let expectedSource = source?.auth
    // Preview may renew a rotating Sub2API token. Save the renewal only for the
    // current login, even if the user cancels the provider changes.
    const result = await readKeys(auth, {
      signal,
      /** Rotate only the session that was used to prepare this preview. */
      async save(updated) {
        if (!source || !credentialsChanged(auth, updated)) return
        const latest = state().auths[source.key]
        if (latest && !credentialsChanged(auth, latest)) {
          const next = credentialUpdate(latest, updated)
          await put(source.key, next)
          expectedSource = next
        }
      },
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
    let siteName = cleanSiteName(meta(result.auth, "siteName"))
    let icon = validateIconValue(slot?.icon) || validateIconValue(meta(result.auth, "siteIcon"))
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
    const name = slot?.explicitName ? slot.name : siteName || new URL(site).host
    const metadata = { ...result.auth.metadata, site, loginEmail: email, sub2apiMode: mode,
      ...(slot ? { sub2apiSlot: slot.id } : {}),
      ...(siteName ? { siteName } : {}),
      ...(icon ? { siteIcon: compactPersistedIcon(icon) } : {}) }
    const next = { ...result.auth, metadata }
    if (mode === "plugin") {
      Object.assign(next, makePluginAuth(next, result.keys, result.selected, email))
    } else {
      // Keep the panel session available for future sync without publishing a provider login.
      next.key = ""
      for (const field of ["apiKeys", "apiKeyId", "apiPlatform", "modelRoutes"]) delete metadata[field]
    }

    // Moving from a shared slot removes only this login. The card is deleted
    // after its last login migrates, so it never takes another site's routes.
    const old = now.filter((entry) => entry.key !== targetKey)
    const cards = [...new Set(old.filter((entry) => !entry.archived).map((entry) => entry.provider))].map((provider) => {
      const remains = Object.keys(found.auths).some((key) => key.split("#")[0] === provider && !old.some((entry) => entry.key === key))
      return { id: provider, name: slotById.get(provider)?.name || provider,
        action: remains ? "updated" : "deleted", accountOnly: remains, role: "source", account: email }
    })
    if (mode === "plugin") {
      const shares = Object.keys(found.auths).some((key) => key.split("#")[0] === slot.id)
      cards.push({ id: slot.id, name: slot.name, action: shares ? "updated" : "created",
        accountOnly: shares, role: "destination", account: email })
    }

    const keysWithProtocol = result.keys.map((key) => {
      const protocols = typeof nativeProtocols === "function"
        ? nativeProtocols(result.auth, key)
        : [nativeProtocol(result.auth, key)]
      return { ...key, protocol: protocols[0], ...(protocols.length > 1 ? { protocols } : {}) }
    })
    const nativeConfig = resolveNativeConfig(globalNativeDefaults, slot?.nativeDefaults)
    let modelsByTarget = null
    if (mode !== "plugin" && keysWithProtocol.length && nativeConfig.effective.modelSelection === "all" && typeof fetchNativeModels === "function") {
      try {
        modelsByTarget = await fetchNativeModels(site, keysWithProtocol, mode, { signal })
      } catch {}
    }

    const plan = planNativeProviders({
      configDir: dir, site, identity: email.toLowerCase(), name, icon,
      keys: keysWithProtocol,
      mode, prune: prune === true, exclusive: true, pluginCards: cards,
      slotId: slot?.id || "", slotPinned: Boolean(slot?.site),
      knownCards, otherKnownIds, nativeConfig, modelsByTarget,
    })
    if (plan.nativeCards && Object.keys(plan.nativeCards).length) {
      next.metadata.nativeCards = plan.nativeCards
    } else {
      delete next.metadata.nativeCards
    }
    const touched = [...new Set([targetKey, ...old.map((entry) => entry.key)])]
    return {
      plan, changes: plan.changes, references: referencesFor(dir, plan),
      account: id, label: formatAccountLabel(email, site, siteName), saveSession: !source,
      touched, snapshot: found.auths, next, targetKey, old,
    }
  }

  /** Apply one preview, restoring the old mode if one of the persistence steps fails. */
  async function applyChange(entry) {
    verifyNativePlan(dir, entry.plan)
    if (JSON.stringify(referencesFor(dir, entry.plan)) !== JSON.stringify(entry.references)) {
      throw new Error("引用旧供应商的模型配置已变更，请重新预览")
    }
    const { auths } = state()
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
  }

  /** Serialize confirmations so two previews cannot overwrite each other inside the host. */
  function apply(entry) {
    const task = applyQueue.then(() => applyChange(entry))
    applyQueue = task.catch(() => {})
    return task
  }

  return { list, siteMetaList: fetchSiteMetaList, prepare, apply }
}
