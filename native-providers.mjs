import { createHash, randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { detectImageMime } from "./icon.mjs"

const ENDPOINTS = { chat: "/v1", responses: "/v1", anthropic: "", gemini: "/v1beta" }
const ICON_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/x-icon": "ico", "image/svg+xml": "svg" }

/** Hash stable source identifiers without putting account names in provider IDs. */
function digest(value) {
  return createHash("sha256").update(value).digest("hex").slice(0, 20)
}

/** Resolve a file symlink so the atomic replacement leaves a portable config link intact. */
function providerFile(configDir) {
  const file = path.join(configDir, "providers.json")
  try {
    return fs.realpathSync(file)
  } catch (error) {
    if (error.code !== "ENOENT") throw error
    if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw error
    return file
  }
}

/** Read a missing file as a new catalog. A damaged file must never be overwritten. */
function providerSnapshot(file) {
  let bytes
  try {
    bytes = fs.readFileSync(file)
  } catch (error) {
    if (error.code === "ENOENT") return { bytes: null, data: { providers: [] } }
    throw error
  }

  let data
  try {
    data = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""))
  } catch {
    throw new Error("providers.json 无法解析，请在 Magpie 中检查供应商配置")
  }
  if (!data || typeof data !== "object" || Array.isArray(data) ||
      (data.providers != null && !Array.isArray(data.providers))) {
    throw new Error("providers.json 的供应商配置格式无效")
  }
  data.providers ??= []
  return { bytes, data }
}

/** Reject a plan if Magpie has since persisted another catalog generation. */
function verifySnapshot(file, snapshot) {
  const current = providerSnapshot(file).bytes
  if (snapshot === null ? current !== null : !current?.equals(snapshot)) {
    throw new Error("供应商配置已在其他窗口修改，请重新预览")
  }
}

/** Save all confirmed changes in a single replacement. */
function commitProviders(file, snapshot, bytes) {
  const tmp = `${file}.sub2api-${randomBytes(8).toString("hex")}.tmp`
  try {
    fs.writeFileSync(tmp, bytes, { flag: "wx", mode: 0o600, flush: true })
    verifySnapshot(file, snapshot)
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

/** Derive an icon reference for the preview without writing to the icon directory. */
function inlineIcon(icon) {
  const match = /^data:image\/[a-z0-9.+-]+;base64,([a-z0-9+/=]+)$/i.exec(icon ?? "")
  if (!match || match[1].length > Math.ceil((1 << 20) / 3) * 4) return null
  const bytes = Buffer.from(match[1], "base64")
  const ext = ICON_TYPES[detectImageMime(bytes)]
  return ext ? { name: `${digest(bytes).slice(0, 16)}.${ext}`, bytes } : null
}

/** Store the previewed icon only when applying a plan with new cards. */
function storeInlineIcon(configDir, { name, bytes }) {
  const dir = path.join(configDir, "icons")
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, name), bytes, { flag: "wx" })
  } catch (error) {
    if (error.code !== "EEXIST") throw error
  }
}

/** Keep credentials scoped to the signed-in relay even after a native card was edited. */
function belongsToSite(provider, site) {
  const source = new URL(site)
  const base = source.pathname.replace(/\/$/, "")
  const endpoints = Object.keys(ENDPOINTS).map((field) => provider[field]).filter(Boolean)
  if (!endpoints.length || provider.preset || provider.vertex || provider.decide) return false
  return [...endpoints, provider.modelsURL, provider.mediaURL, provider.balanceURL, ...(provider.addresses ?? [])]
    .filter(Boolean)
    .every((value) => {
      try {
        const url = new URL(value)
        return !url.username && !url.password && url.origin === source.origin &&
          (!base || url.pathname === base || url.pathname.startsWith(`${base}/`))
      } catch {
        return false
      }
    })
}

/** Group by upstream group ID so renaming a group does not create a second native card. */
function groupKeys(keys) {
  const groups = new Map()
  for (const key of keys) {
    const group = key.groupId == null ? "ungrouped" : `group:${key.groupId}`
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group).push(key)
  }
  return groups
}

/** Use the native label when a user has named this key, else use the upstream metadata. */
function keyLabel(prior, source) {
  return prior?.name || [`#${source.id}`, source.groupName, source.name].filter(Boolean).join(" · ").slice(0, 120)
}

/** Replace the synchronized keys while keeping a surviving primary and its native settings. */
function replaceKeys(provider, keys) {
  const previous = (provider.keys ?? []).filter((key) => key?.key)
  const saved = new Map(previous.map((key) => [key.key, key]))
  if (provider.key) {
    saved.set(provider.key, { name: provider.keyName, weight: provider.keyWeight, plan: provider.keyPlan })
  }

  const bySecret = new Map(keys.map((key) => [key.key, key]))
  // Keep native ordering. Prefer an enabled key if the old primary is gone.
  const order = [...new Set([provider.key, ...previous.map((key) => key.key), ...bySecret.keys()])]
    .filter((key) => bySecret.has(key))
  const primaryIndex = order.findIndex((key) => !saved.get(key)?.off && !saved.get(key)?.offUntil)
  const active = primaryIndex < 0 ? null : order.splice(primaryIndex, 1)[0]
  const tagged = Object.keys(ENDPOINTS).filter((field) => provider[field]).length > 1
  const entries = order.map((secret) => {
    const source = bySecret.get(secret)
    const prior = saved.get(secret)
    const entry = { ...prior, key: secret, name: keyLabel(prior, source) }
    if (tagged) entry.protocol = source.protocol
    else delete entry.protocol
    return entry
  })

  for (const field of ["keyName", "keyProtocol", "keyWeight", "keyPlan", "keys"]) delete provider[field]
  provider.key = active ?? ""
  if (active) {
    const source = bySecret.get(active)
    const prior = saved.get(active)
    provider.keyName = keyLabel(prior, source)
    if (tagged) provider.keyProtocol = source.protocol
    if (prior?.weight) provider.keyWeight = prior.weight
    if (prior?.plan) provider.keyPlan = prior.plan
  }
  if (entries.length) provider.keys = entries
}

/** Label a changed native card without exposing its Key or configured headers. */
function card(provider) {
  return { id: provider.id, name: provider.name || provider.id }
}

/** Identify the site's saved cards, including cards renamed in Magpie. */
function nativeRecords(data, site, identity, verify = false) {
  const siteId = `native-sub2api-${digest(JSON.stringify([site, identity]))}`
  const groupPrefix = `${siteId}-g-`
  const records = new Map()
  /** Recognize a saved identifier from either mode. */
  const modeOf = (id) => {
    if (id === siteId) return "site"
    if (typeof id === "string" && id.startsWith(groupPrefix) && /^[a-f0-9]{20}$/.test(id.slice(groupPrefix.length))) return "group"
    return undefined
  }
  for (const provider of data.providers) {
    if (!provider) continue
    const id = [provider.id, ...(provider.was ?? [])].find(modeOf)
    if (!id) continue
    if (verify && (records.has(id) || !belongsToSite(provider, site))) {
      throw new Error(`原生供应商 ${id} 的地址或标识已变更，请检查 Magpie 中的配置`)
    }
    records.set(id, { provider, mode: modeOf(id) })
  }
  return { siteId, groupPrefix, records }
}

/** Preview native changes for one account and mode against the current providers file. */
export function planNativeProviders({
  configDir, site, identity, name, icon, keys, mode, prune = false, exclusive = false, pluginCards = [],
}) {
  const file = providerFile(configDir)
  const { bytes, data } = providerSnapshot(file)
  const before = JSON.stringify(data)
  const { siteId, groupPrefix, records } = nativeRecords(data, site, identity, true)

  const targets = new Map()
  if (mode === "group") {
    for (const [group, members] of groupKeys(keys)) {
      const label = members.find((key) => key.groupName)?.groupName ||
        (group === "ungrouped" ? "未分组" : `分组 ${members[0].groupId}`)
      targets.set(`${groupPrefix}${digest(group)}`, { name: `${name} · ${label}`, keys: members })
    }
  } else if (mode === "site" && keys.length) {
    targets.set(siteId, { name, keys })
  }
  const changes = { created: [], updated: [], deleted: [] }
  const picture = inlineIcon(icon)
  let addedNative = false
  for (const [id, target] of targets) {
    let provider = records.get(id)?.provider
    const { protocol } = target.keys[0]
    if (!provider) {
      const title = target.name.slice(0, 120)
      const duplicateName = data.providers.some((item) => item?.name === title)
      provider = {
        id, name: duplicateName ? `${title} · ${identity}`.slice(0, 160) : title,
        website: site, baseAPI: protocol, balanceURL: `${site}/v1/usage`,
        // Magpie only infers the balance field for an unprefixed Sub2API URL.
        ...(new URL(site).pathname !== "/" ? { balancePath: "$remaining" } : {}),
      }
      if (picture) provider.icon = `file:${picture.name}`
      data.providers.push(provider)
      changes.created.push(card(provider))
      addedNative = true
    }
    const old = structuredClone(provider)
    for (const key of target.keys) provider[key.protocol] ||= site + ENDPOINTS[key.protocol]
    replaceKeys(provider, target.keys)
    if (records.has(id) && Object.keys({ ...old, ...provider })
      .some((field) => JSON.stringify(old[field]) !== JSON.stringify(provider[field]))) {
      changes.updated.push(card(provider))
    }
  }
  const removed = new Set()
  const history = []
  const references = new Set()
  for (const [id, record] of records) {
    const { provider, mode: previousMode } = record
    if (targets.has(id) || (!exclusive && previousMode !== mode)) continue
    if (!prune && previousMode === mode) {
      if (!provider.key && !provider.keys?.length) continue
      replaceKeys(provider, [])
      changes.updated.push({ ...card(provider), cleared: true })
      continue
    }
    removed.add(provider.id)
    for (const name of [provider.id, ...(provider.was ?? [])]) references.add(name)
    changes.deleted.push(card(provider))
    // Match Magpie's deletion record so old calls stay attributed to the original card.
    const { id: deletedId, name, icon, was, gave } = provider
    history.push({ id: deletedId, name, icon, was, gave })
  }
  for (const pluginCard of pluginCards) {
    // Magpie qualifies a plugin id when a custom provider already uses it.
    /** Distinguish user-owned native records from the plugin's settings-only record. */
    const native = (p) => p?.vertex || p?.decide || Object.keys(ENDPOINTS).some((proto) => p?.[proto])
    const overlaps = data.providers.some((p) => p?.id === pluginCard.id && native(p))
    const id = overlaps ? `${pluginCard.id}-plugin` : pluginCard.id
    const stored = data.providers.find((p) => p?.id === id && !native(p))
    const shown = { ...pluginCard, id }
    changes[pluginCard.action].push(shown)
    if (pluginCard.action === "deleted" && !pluginCard.accountOnly) {
      if (stored) removed.add(id)
      references.add(id)
      history.push({ id, name: pluginCard.name, icon: stored?.icon, was: stored?.was, gave: stored?.gave })
    }
    if (mode === "plugin" && stored && pluginCard.role === "destination") {
      for (const flag of ["hidden", "quiet", "tucked", "forgot", "off"]) delete stored[flag]
    }
  }
  if (removed.size) {
    data.providers = data.providers.filter((provider) => !removed.has(provider?.id))
    if (Array.isArray(data.order)) data.order = data.order.filter((id) => !removed.has(id))
  }
  return { file, bytes, data, history, references, picture: addedNative ? picture : null, changes,
    configChanged: history.length > 0 || JSON.stringify(data) !== before }
}

/** Look up which previously generated modes still have cards for this account. */
export function existingNativeModes(configDir, site, identity) {
  const { data } = providerSnapshot(providerFile(configDir))
  const { records } = nativeRecords(data, site, identity)
  return [...new Set([...records.values()].map((record) => record.mode))]
}

/** Return the current Magpie provider IDs of active (non-disabled) native cards for this account. */
export function existingNativeProviderIds(configDir, site, identity) {
  const { data } = providerSnapshot(providerFile(configDir))
  const { records } = nativeRecords(data, site, identity)
  return [...records.values()]
    .filter(({ provider }) => provider && !provider.off && !provider.hidden && (provider.key || provider.keys?.length))
    .map(({ provider }) => provider.id)
}

/** Ensure the preview is still current before any credentials are changed. */
export function verifyNativePlan(configDir, { file, bytes }) {
  if (providerFile(configDir) !== file) throw new Error("供应商配置路径已变更，请重新预览")
  verifySnapshot(file, bytes)
}

/** Apply only the exact preview, failing if another window changed the provider catalog. */
export function applyNativeProviders(configDir, { file, bytes, data, history, picture, configChanged }) {
  verifyNativePlan(configDir, { file, bytes })
  if (!configChanged) return
  if (picture) {
    verifySnapshot(file, bytes)
    storeInlineIcon(configDir, picture)
  }
  if (history.length) {
    const at = new Date().toISOString()
    data = { ...data, deleted: [...(data.deleted ?? []), ...history.map((provider) => ({ ...provider, at }))] }
  }
  const written = Buffer.from(JSON.stringify(data, null, 2) + "\n")
  if (written.equals(bytes ?? Buffer.alloc(0))) return
  commitProviders(file, bytes, written)
  return written
}

/** Undo the catalog write if removing the old account fails after the replacement was saved. */
export function restoreNativeProviders({ file, bytes }, written) {
  if (!written) return
  if (bytes === null) {
    verifySnapshot(file, written)
    fs.unlinkSync(file)
  } else {
    commitProviders(file, written, bytes)
  }
}
