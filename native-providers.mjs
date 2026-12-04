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

/** Save all updated groups together and check for a competing Magpie save before replacing the file. */
function commitProviders(file, snapshot, data) {
  const tmp = `${file}.sub2api-${randomBytes(8).toString("hex")}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600, flush: true })
    const current = providerSnapshot(file).bytes
    if (snapshot === null ? current !== null : !current?.equals(snapshot)) {
      throw new Error("供应商配置已在其他窗口修改，请重新同步")
    }
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

/** Reuse the icon already fetched by the plugin, in Magpie's content-addressed icon format. */
function storeInlineIcon(configDir, icon) {
  const match = /^data:image\/[a-z0-9.+-]+;base64,([a-z0-9+/=]+)$/i.exec(icon ?? "")
  if (!match || match[1].length > Math.ceil((1 << 20) / 3) * 4) return ""
  const bytes = Buffer.from(match[1], "base64")
  const ext = ICON_TYPES[detectImageMime(bytes)]
  if (!ext) return ""
  const name = `${digest(bytes).slice(0, 16)}.${ext}`
  const dir = path.join(configDir, "icons")
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, name), bytes, { flag: "wx" })
  } catch (error) {
    if (error.code !== "EEXIST") return ""
  }
  return `file:${name}`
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

/** Add or update the native cards belonging to one signed-in site account and sync mode. */
export function syncNativeProviders({ configDir, site, identity, name, icon, keys, mode }) {
  const file = providerFile(configDir)
  const { bytes, data } = providerSnapshot(file)
  const before = JSON.stringify(data)
  const siteId = `native-sub2api-${digest(JSON.stringify([site, identity]))}`
  const prefix = `${siteId}-g-`
  const owns = mode === "group"
    ? (id) => typeof id === "string" && id.startsWith(prefix) && /^[a-f0-9]{20}$/.test(id.slice(prefix.length))
    : (id) => id === siteId
  const existing = new Map()
  for (const provider of data.providers) {
    if (!provider) continue
    // Magpie keeps former IDs after a rename, so a rename in the native editor survives a sync.
    const id = [provider.id, ...(provider.was ?? [])].find(owns)
    if (!id) continue
    if (existing.has(id) || !belongsToSite(provider, site)) {
      throw new Error(`原生供应商 ${id} 的地址或标识已变更，请检查 Magpie 中的配置`)
    }
    existing.set(id, provider)
  }

  const targets = new Map()
  if (mode === "group") {
    for (const [group, members] of groupKeys(keys)) {
      const label = members.find((key) => key.groupName)?.groupName ||
        (group === "ungrouped" ? "未分组" : `分组 ${members[0].groupId}`)
      targets.set(`${prefix}${digest(group)}`, { name: `${name} · ${label}`, keys: members })
    }
  } else if (keys.length) {
    targets.set(siteId, { name, keys })
  }
  if (!existing.size && !targets.size) {
    throw new Error("该 Sub2API 账户当前没有可用的模型 Key")
  }

  let created = 0, updated = 0, emptied = 0
  let storedIcon
  for (const [id, target] of targets) {
    let provider = existing.get(id)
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
      storedIcon ??= storeInlineIcon(configDir, icon)
      if (storedIcon) provider.icon = storedIcon
      data.providers.push(provider)
      created++
    }
    const old = JSON.stringify(provider)
    for (const key of target.keys) provider[key.protocol] ||= site + ENDPOINTS[key.protocol]
    replaceKeys(provider, target.keys)
    if (existing.has(id) && old !== JSON.stringify(provider)) updated++
  }
  for (const [id, provider] of existing) {
    if (targets.has(id) || (!provider.key && !provider.keys?.length)) continue
    replaceKeys(provider, [])
    emptied++
  }
  if (JSON.stringify(data) !== before) commitProviders(file, bytes, data)
  return { created, updated, emptied }
}
