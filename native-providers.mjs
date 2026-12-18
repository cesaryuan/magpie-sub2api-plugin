import { createHash, randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { detectImageMime } from "./icon.mjs"
import { formatRateMultiplier } from "./models.mjs"
import { applyNativeConfigToProvider, DEFAULT_NAME_TEMPLATE, renderNameTemplate, resolveNativeConfig } from "./native-config.mjs"

const ENDPOINTS = { chat: "/v1", responses: "/v1", anthropic: "", gemini: "/v1beta" }
const ICON_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/x-icon": "ico", "image/svg+xml": "svg" }

/** Build the default balance endpoint shared by generated cards and legacy card lookup. */
function nativeBalanceUrl(site, siteType = "sub2api") {
  return siteType === "newapi" ? `${site}/api/user/self` : `${site}/v1/usage`
}

/** Configure New API /api/user/self balance token (and legacy New-Api-User header) without overwriting manual edits. */
function applyNewApiBalanceAuth(provider, { site, balanceToken, balanceUserId, quotaPerUnit = 500_000, isNew = false, previousToken = "" }) {
  const token = typeof balanceToken === "string" ? balanceToken.trim() : ""
  if (!token) return
  const expectedUrl = nativeBalanceUrl(site, "newapi")
  const unit = typeof quotaPerUnit === "number" && Number.isFinite(quotaPerUnit) && quotaPerUnit > 0 ? quotaPerUnit : 500_000
  let hasPrefix = false
  try { hasPrefix = new URL(site).pathname !== "/" } catch {}
  const needsExplicitPath = unit !== 500_000 || hasPrefix

  if (isNew || !provider.balanceURL) {
    provider.balanceURL = expectedUrl
    provider.balanceToken = token
    if (needsExplicitPath && !provider.balancePath) {
      provider.balancePath = `$data.quota / ${unit}`
    }
  } else if (provider.balanceURL === expectedUrl) {
    if (!provider.balanceToken || (previousToken && provider.balanceToken === previousToken)) {
      provider.balanceToken = token
    }
  }

  // Legacy non-nap_ New API access tokens require the New-Api-User header on /api/user/self.
  const uid = balanceUserId != null && /^\d{1,15}$/.test(String(balanceUserId).trim()) ? String(balanceUserId).trim() : ""
  if (uid && !token.startsWith("nap_") && provider.balanceURL === expectedUrl && provider.balanceToken === token) {
    const headers = provider.headers && typeof provider.headers === "object" && !Array.isArray(provider.headers)
      ? { ...provider.headers }
      : {}
    const hasUserHeader = Object.keys(headers).some((key) => key.toLowerCase() === "new-api-user")
    if (!hasUserHeader) {
      headers["New-Api-User"] = uid
      provider.headers = headers
    }
  }
}

/** Hash stable source identifiers without putting account names in provider IDs. */
function digest(value) {
  return createHash("sha256").update(value).digest("hex").slice(0, 20)
}

/** Compute Magpie's 10-hex-char lowercase key fingerprint (sha256[:5]). */
export function magpieKeyId(key) {
  if (typeof key !== "string" || !key) return ""
  return createHash("sha256").update(key, "utf8").digest().subarray(0, 5).toString("hex")
}

/** Round a price multiplier to Magpie's 3-decimal positive priceRate precision, or null when invalid/unset. */
function roundPriceRate(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null
  const rounded = Number(value.toFixed(3))
  return rounded > 0 && rounded <= 1000 ? rounded : null
}

/** Resolve automatic Magpie priceRate / keyPriceRates from Sub2API key/group rate multipliers. */
function resolveAutoRates(mode, members, resolvedConfig, topUpRate) {
  const manualPriceRate = typeof resolvedConfig.effective.priceRate === "number" && resolvedConfig.effective.priceRate > 0

  const rawKeyRates = {}
  const distinctRates = new Set()
  let allHaveRate = members.length > 0

  for (const member of members) {
    const rate = roundPriceRate(member?.rateMultiplier)
    const kid = magpieKeyId(member?.key)
    if (rate === null) {
      allHaveRate = false
    } else {
      distinctRates.add(rate)
      if (kid) rawKeyRates[kid] = rate
    }
  }

  if (mode === "group") {
    let groupRate = null
    for (const member of members) {
      const rate = roundPriceRate(member?.rateMultiplier)
      if (rate !== null) {
        groupRate = rate
        break
      }
    }
    const autoPriceRate = !manualPriceRate && groupRate !== null
      ? roundPriceRate(topUpRate > 0 ? groupRate * topUpRate : groupRate)
      : null
    return { autoPriceRate, autoKeyPriceRates: null, rawGroupRate: groupRate, rawKeyRates }
  }

  if (manualPriceRate) {
    return { autoPriceRate: null, autoKeyPriceRates: null, rawGroupRate: null, rawKeyRates }
  }

  if (topUpRate > 0) {
    // Never write keyPriceRates when topUpRate > 0 because Magpie gives keyPriceRates precedence over topUpRate × groupRate.
    const uniformRate = allHaveRate && distinctRates.size === 1 ? [...distinctRates][0] : null
    const autoPriceRate = uniformRate !== null ? roundPriceRate(uniformRate * topUpRate) : null
    return { autoPriceRate, autoKeyPriceRates: null, rawGroupRate: uniformRate, rawKeyRates }
  }

  if (allHaveRate && distinctRates.size === 1) {
    const uniformRate = [...distinctRates][0]
    return { autoPriceRate: uniformRate, autoKeyPriceRates: null, rawGroupRate: uniformRate, rawKeyRates }
  }

  if (Object.keys(rawKeyRates).length > 0) {
    return { autoPriceRate: null, autoKeyPriceRates: rawKeyRates, rawGroupRate: null, rawKeyRates }
  }

  return { autoPriceRate: null, autoKeyPriceRates: null, rawGroupRate: null, rawKeyRates }
}

/** Reconcile one automatic rate with its last saved value, preserving edits in Magpie. */
function syncPriceField(fields, field, desired, previous, keepMissing) {
  const current = fields[field]
  if (current != null && current !== previous) return undefined
  if (desired != null) {
    fields[field] = desired
    return desired
  }
  if (keepMissing) return current
  delete fields[field]
  return undefined
}

/** Update automatic provider and per-key rates and record which values the next sync may replace. */
function syncAutoRatesOnProvider(provider, members, mode, config, priorTopUpRate, previous, legacyGroupRate, { isNew = false, applyConfig = false } = {}) {
  const auto = resolveAutoRates(mode, members, config, provider.topUpRate || 0)
  const manual = config.effective.priceRate > 0
  if (manual && !isNew && !applyConfig) {
    // Key-only sync leaves an existing card's manual/previous pricing intact while pruning removed keys.
    const memberIds = new Set(members.map((member) => magpieKeyId(member.key)).filter(Boolean))
    if (provider.keyPriceRates) {
      const kept = {}
      for (const [id, rate] of Object.entries(provider.keyPriceRates)) {
        if (memberIds.has(id)) kept[id] = rate
      }
      if (Object.keys(kept).length) provider.keyPriceRates = kept
      else delete provider.keyPriceRates
    }
    const preserved = {}
    if (previous?.priceRate != null) preserved.priceRate = previous.priceRate
    if (previous?.keyPriceRates) {
      const keptManaged = {}
      for (const [id, rate] of Object.entries(previous.keyPriceRates)) {
        if (memberIds.has(id)) keptManaged[id] = rate
      }
      if (Object.keys(keptManaged).length) preserved.keyPriceRates = keptManaged
    }
    return preserved
  }
  const managed = {}
  const keys = provider.keyPriceRates ?? {}
  const currentKeys = {}
  const ownedKeys = {}
  for (const member of members) {
    const id = magpieKeyId(member.key)
    if (!id) continue
    if (keys[id] != null) currentKeys[id] = keys[id]
    // Older installations have no ownership record. Adopt a rate that agrees with the relay.
    const legacyRate = mode === "site" && !priorTopUpRate ? auto.rawKeyRates[id] : undefined
    const previousRate = previous ? previous.keyPriceRates?.[id] : legacyRate
    const keepMissing = !manual && !provider.topUpRate && member.rateMultiplier == null
    const rate = syncPriceField(currentKeys, id, auto.autoKeyPriceRates?.[id], previousRate, keepMissing)
    if (rate != null) ownedKeys[id] = rate
  }
  if (Object.keys(currentKeys).length) provider.keyPriceRates = currentKeys
  else delete provider.keyPriceRates
  if (Object.keys(ownedKeys).length) managed.keyPriceRates = ownedKeys

  if (manual) {
    // An explicit plugin setting can later be cleared to resume automatic pricing.
    managed.priceRate = provider.priceRate
  } else {
    const legacyRate = roundPriceRate((legacyGroupRate ?? auto.rawGroupRate) * (priorTopUpRate || 1))
    const previousRate = previous ? previous.priceRate : legacyRate
    const keepMissing = members.some((key) => key.rateMultiplier == null)
    const rate = syncPriceField(provider, "priceRate", auto.autoPriceRate, previousRate, keepMissing)
    if (rate != null) managed.priceRate = rate
  }
  return managed
}

/** Sanitize a provider ID segment into Magpie's safe slug alphabet. */
function sanitizeIdPart(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_.]+|[-_.]+$/g, "")
}

/** Derive a concise base provider ID for native cards on this site. */
export function nativeBaseId(site, slotId = "", slotPinned = false) {
  const cleanSlot = sanitizeIdPart(slotId)
  if (cleanSlot && (cleanSlot !== "sub2api" || slotPinned)) {
    return cleanSlot.slice(0, 48).replace(/[-_.]+$/, "") || "sub2api"
  }
  let host = ""
  try {
    host = new URL(site).hostname.toLowerCase().replace(/^(?:www|api)\./, "")
  } catch {}
  const hostSlug = sanitizeIdPart(host).slice(0, 36).replace(/[-_.]+$/, "") || "site"
  return `sub2api-${hostSlug}`
}

/** Distinguish user-owned native records from the plugin's settings-only record. */
function isNativeProvider(provider) {
  return Boolean(provider && (provider.vertex || provider.decide || Object.keys(ENDPOINTS).some((proto) => provider[proto])))
}

/** Resolve a file symlink so the atomic replacement leaves a portable config link intact. */
function configFile(configDir, name) {
  const file = path.join(configDir, name)
  try {
    return fs.realpathSync(file)
  } catch (error) {
    if (error.code !== "ENOENT") throw error
    if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw error
    return file
  }
}

/** Read the bytes used to reject a stale write, with null for a new file. */
function readConfigBytes(file) {
  try {
    return fs.readFileSync(file)
  } catch (error) {
    if (error.code === "ENOENT") return null
    throw error
  }
}

/** Read the config object and retain its original bytes for verification and rollback. */
function configSnapshot(file, name) {
  const bytes = readConfigBytes(file)
  if (bytes === null) return { bytes, data: {} }
  const source = bytes.toString("utf8").replace(/^\uFEFF/, "")
  if (name === "settings.json" && !source.trim()) return { bytes, data: {} }
  let data
  try {
    data = JSON.parse(source)
  } catch {
    throw new Error(`${name} 无法解析，请在 Magpie 中检查配置`)
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`${name} 的配置格式无效`)
  }
  return { bytes, data }
}

/** Read a missing providers file as a new catalog. */
function providerSnapshot(file) {
  const { bytes, data } = configSnapshot(file, "providers.json")
  if (data.providers != null && !Array.isArray(data.providers)) {
    throw new Error("providers.json 的供应商配置格式无效")
  }
  data.providers ??= []
  return { bytes, data }
}

/** Reject a plan if Magpie has since persisted another generation of the file. */
function verifySnapshot(file, snapshot, label = "供应商配置") {
  const current = readConfigBytes(file)
  if (snapshot === null ? current !== null : !current?.equals(snapshot)) {
    throw new Error(`${label}已在其他窗口修改，请重新预览`)
  }
}

/** Save all confirmed changes in a single replacement. */
function commitConfig(file, snapshot, bytes, label) {
  const tmp = `${file}.sub2api-${randomBytes(8).toString("hex")}.tmp`
  try {
    fs.writeFileSync(tmp, bytes, { flag: "wx", mode: 0o600, flush: true })
    for (let attempt = 0; ; attempt++) {
      verifySnapshot(file, snapshot, label)
      try {
        fs.renameSync(tmp, file)
        break
      } catch (error) {
        // On Windows Magpie can briefly open settings.json without sharing delete access.
        if (process.platform !== "win32" || attempt >= 4 || !["EPERM", "EBUSY"].includes(error.code)) throw error
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * 2 ** attempt)
      }
    }
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

/** Derive an icon reference for the preview without writing to the icon directory. */
function inlineIcon(icon) {
  if (typeof icon !== "string" || !/^data:image\//i.test(icon)) return null
  const comma = icon.indexOf(",")
  if (comma < 0) return null
  const header = icon.slice(5, comma)
  const payload = icon.slice(comma + 1)
  let bytes
  try {
    if (/;base64$/i.test(header)) {
      const clean = payload.replace(/\s+/g, "")
      if (!clean || clean.length > Math.ceil((1 << 20) / 3) * 4) return null
      bytes = Buffer.from(clean, "base64")
    } else {
      if (!payload || payload.length > (1 << 20)) return null
      bytes = Buffer.from(decodeURIComponent(payload), "utf8")
    }
  } catch {
    return null
  }
  if (!bytes.length || bytes.length > (1 << 20)) return null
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
export function groupKeys(keys) {
  const groups = new Map()
  for (const key of keys) {
    const group = key.groupId == null ? "ungrouped" : `group:${key.groupId}`
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group).push(key)
  }
  return groups
}

/** Check whether an OpenAI group has an OpenAI-compatible base for image requests. */
export function openAIImageGroupStatus(keys) {
  let known = keys.length > 0
  for (const key of keys) {
    const name = String(key.platform ?? "").trim().toLowerCase()
    if (key.groupId == null || (name && name !== "openai")) return false
    // Magpie hides the OpenAI base while drawing with a Key pinned to Gemini or Anthropic.
    if (!keyProtocols(key).some((protocol) => protocol === "chat" || protocol === "responses")) return false
    // Missing platform metadata can be transient, so preserve previously discovered routes.
    if (!name) known = false
  }
  return known ? true : undefined
}

/** Check whether a grouped Gemini-only key set can be hosted as a Gemini image plugin provider. */
export function geminiImageGroupStatus(keys, protocolChoice = "auto") {
  let known = keys.length > 0
  for (const key of keys) {
    if (key.groupId == null) return false
    const protos = keyProtocols(key)
    const name = String(key.platform ?? "").trim().toLowerCase()
    // The auto-mode chat fallback carries no platform evidence when the relay omits that field.
    if (!name && protocolChoice === "auto" && protos.length === 1 && protos[0] === "chat") {
      known = false
      continue
    }
    if (protos.length !== 1 || protos[0] !== "gemini") return false
    if (name && !name.includes("gemini") && !name.includes("google")) return false
    if (!name) known = false
  }
  return known ? true : undefined
}

/** Pick the primary Key ID for a group (lowest numeric ID first for stability across quota changes). */
function primaryKeyId(members) {
  const sorted = members.slice().sort((a, b) => {
    const an = Number(a.id), bn = Number(b.id)
    if (Number.isFinite(an) && Number.isFinite(bn) && an !== bn) return an - bn
    return String(a.id ?? "").localeCompare(String(b.id ?? ""))
  })
  return sanitizeIdPart(sorted[0]?.id) || digest(JSON.stringify(sorted.map((k) => k.id))).slice(0, 8)
}

/** Extract template variables for a group-mode native provider. */
function groupTemplateVars(siteName, group, members, identity) {
  const groupLabel = members.find((key) => key.groupName)?.groupName ||
    (group === "ungrouped" ? "未分组" : `分组 ${members[0].groupId}`)
  const rate = formatRateMultiplier(members.find((key) => key.rateMultiplier !== undefined)?.rateMultiplier)
  const keyNames = [...new Set(members.map((key) => String(key.name ?? "").trim()).filter(Boolean))]
  const keyPart = keyNames.length
    ? keyNames.slice(0, 2).join("/") + (keyNames.length > 2 ? ` 等${keyNames.length}个` : "")
    : ""
  const first = members[0] || {}
  const platforms = [...new Set(members.map((key) => String(key.platform ?? "").trim()).filter(Boolean))]
  return {
    site: siteName,
    group: groupLabel,
    rate,
    key: keyPart,
    keyId: first.id != null ? String(first.id) : "",
    groupId: first.groupId != null ? String(first.groupId) : "",
    platform: platforms.join("/"),
    account: identity || "",
  }
}

/** Build the display name for a native provider using the resolved name template. */
function targetCardName(template, vars) {
  return renderNameTemplate(template, vars)
}

/** Compute the plugin-generated display name for a native card, disambiguating duplicate titles. */
function resolveGeneratedCardName(desired, identity, providers, removedProviders, selfProvider = null) {
  const title = desired.slice(0, 120)
  const duplicateName = providers.some((item) => item && item !== selfProvider && !removedProviders.has(item) && item.name === title)
  return duplicateName ? `${title} · ${identity}`.slice(0, 160) : title
}

/** Check whether a pre-upgrade card still carries an unedited plugin-generated name. */
function isLegacyGeneratedName(currentName, desiredName, defaultName, identity, legacyGroupRate) {
  if (!currentName) return true
  if (legacyGroupRate != null) return true
  const candidates = new Set([desiredName, defaultName].filter(Boolean))
  for (const base of [...candidates]) {
    const trimmed = base.slice(0, 120)
    candidates.add(trimmed)
    if (identity) candidates.add(`${trimmed} · ${identity}`.slice(0, 160))
  }
  return candidates.has(currentName)
}

const LEGACY_DEFAULT_NAME_TEMPLATE = "{site} · {group} · {rate}"

/** Recover a legacy group rate only when the card still has its generated name. */
function rateFromGeneratedName(name, template, vars) {
  if (!vars) return undefined
  // Check both the active template (if it embeds {rate}) and the legacy default so pre-upgrade cards keep repricing.
  const templates = /\{rate\}/i.test(template) && template !== LEGACY_DEFAULT_NAME_TEMPLATE
    ? [template, LEGACY_DEFAULT_NAME_TEMPLATE]
    : [LEGACY_DEFAULT_NAME_TEMPLATE]
  for (const tpl of templates) {
    for (const [label] of String(name).matchAll(/\d+(?:\.\d+)?x/g)) {
      if (targetCardName(tpl, { ...vars, rate: label }) === name) return Number(label.slice(0, -1))
    }
  }
}

/** Format an auto-generated key label with the upstream Key ID (#id) placed at the end. */
function autoKeyLabel(source) {
  const idTag = source.id != null && source.id !== "" ? `#${source.id}` : ""
  return [source.groupName, source.name, idTag].filter(Boolean).join(" · ").slice(0, 120)
}

/** Legacy auto-generated key label format (`#id · group · name`) so sync can seamlessly upgrade it. */
function legacyAutoKeyLabel(source) {
  const idTag = source.id != null && source.id !== "" ? `#${source.id}` : ""
  return [idTag, source.groupName, source.name].filter(Boolean).join(" · ").slice(0, 120)
}

/** Use the native label when a user has manually named this key, else use the upstream metadata with #id at the end. */
function keyLabel(prior, source) {
  if (prior?.name && prior.name !== legacyAutoKeyLabel(source)) return prior.name
  return autoKeyLabel(source)
}

/** Return the list of endpoint protocols a key serves (supports multi-protocol keys like antigravity). */
function keyProtocols(key) {
  if (Array.isArray(key?.protocols) && key.protocols.length) {
    const valid = [...new Set(key.protocols.filter((proto) => Object.prototype.hasOwnProperty.call(ENDPOINTS, proto)))]
    if (valid.length) return valid
  }
  if (typeof key?.protocol === "string" && Object.prototype.hasOwnProperty.call(ENDPOINTS, key.protocol)) {
    return [key.protocol]
  }
  return ["chat"]
}

/** Return a single protocol tag when the key is bound to one endpoint, or "" when it serves multiple endpoints. */
function singleKeyProtocol(key) {
  const protos = keyProtocols(key)
  return protos.length === 1 ? protos[0] : ""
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
    const proto = tagged ? singleKeyProtocol(source) : ""
    if (proto) entry.protocol = proto
    else delete entry.protocol
    return entry
  })

  for (const field of ["keyName", "keyProtocol", "keyWeight", "keyPlan", "keys"]) delete provider[field]
  provider.key = active ?? ""
  if (active) {
    const source = bySecret.get(active)
    const prior = saved.get(active)
    provider.keyName = keyLabel(prior, source)
    const proto = tagged ? singleKeyProtocol(source) : ""
    if (proto) provider.keyProtocol = proto
    if (prior?.weight) provider.keyWeight = prior.weight
    if (prior?.plan) provider.keyPlan = prior.plan
  }
  if (entries.length) provider.keys = entries
}

/** Label a changed native card without exposing its Key or configured headers. */
function card(provider) {
  return { id: provider.id, name: provider.name || provider.id }
}

/** Collect all IDs currently occupied by active (non-removed) providers. */
function pickAvailableId(preferred, providers, removedProviders, selfProvider = null) {
  const used = new Set()
  for (const p of providers) {
    if (!p || p === selfProvider || removedProviders.has(p)) continue
    if (p.id) used.add(p.id)
  }
  if (!used.has(preferred)) return preferred
  for (let n = 2; ; n++) {
    const candidate = `${preferred}-${n}`
    if (!used.has(candidate)) return candidate
  }
}

/** Identify the account's saved native cards, including renamed cards and legacy GUID cards. */
function nativeRecords(data, site, identity, {
  verify = false, slotId = "", slotPinned = false, knownCards = null, otherKnownIds = null, otherBaseIds = null,
  allowUntracked = true,
} = {}) {
  const baseId = nativeBaseId(site, slotId, slotPinned)
  const shadowedBySibling = (id) => {
    if (!(otherBaseIds instanceof Set) || !otherBaseIds.size) return false
    for (const other of otherBaseIds) {
      if (other && other.length > baseId.length && (id === other || id.startsWith(`${other}-`))) return true
    }
    return false
  }
  const legacySiteId = `native-sub2api-${digest(JSON.stringify([site, identity]))}`
  const legacyGroupPrefix = `${legacySiteId}-g-`
  const trackedSiteId = typeof knownCards?.site === "string" && knownCards.site ? knownCards.site : ""
  const trackedGroupById = new Map()
  if (knownCards?.groups && typeof knownCards.groups === "object") {
    for (const [groupKey, cardId] of Object.entries(knownCards.groups)) {
      if (typeof cardId === "string" && cardId) trackedGroupById.set(cardId, groupKey)
    }
  }
  const hasKnownTracking = Boolean(trackedSiteId || trackedGroupById.size)
  const otherIds = otherKnownIds instanceof Set ? otherKnownIds : new Set()

  const records = []
  const seenProviders = new Set()
  const seenMatchedIds = new Set()

  const matchLegacy = (id) => {
    if (id === legacySiteId) return { mode: "site", matchedId: id, legacy: true }
    if (typeof id === "string" && id.startsWith(legacyGroupPrefix) && /^[a-f0-9]{20}$/.test(id.slice(legacyGroupPrefix.length))) {
      return { mode: "group", matchedId: id, legacy: true, legacyDigest: id.slice(legacyGroupPrefix.length) }
    }
    return null
  }

  for (const provider of data.providers) {
    if (!provider || !isNativeProvider(provider) || seenProviders.has(provider)) continue
    const allIds = [provider.id, ...(provider.was ?? [])].filter((id) => typeof id === "string" && id)
    if (allIds.some((id) => otherIds.has(id))) continue

    let found = null
    // 1. Tracked card IDs persisted in account metadata
    if (trackedSiteId && allIds.includes(trackedSiteId)) {
      found = { mode: "site", matchedId: trackedSiteId, legacy: false }
    }
    if (!found) {
      for (const id of allIds) {
        if (trackedGroupById.has(id)) {
          found = { mode: "group", matchedId: id, legacy: false, groupKey: trackedGroupById.get(id) }
          break
        }
      }
    }
    // 2. Legacy GUID card IDs (for seamless backward compatibility & migration)
    if (!found) {
      for (const id of allIds) {
        const leg = matchLegacy(id)
        if (leg) { found = leg; break }
      }
    }
    // Older native sessions may lack tracked IDs. Require generated settings as well as the
    // short ID, since independently created cards can share the site's URL and ID prefix.
    if (!found && !hasKnownTracking && allowUntracked && provider.website === site &&
        provider.balanceURL === nativeBalanceUrl(site) && belongsToSite(provider, site)) {
      if (allIds.includes(baseId)) {
        found = { mode: "site", matchedId: baseId, legacy: false }
      } else {
        const prefix = `${baseId}-`
        for (const id of allIds) {
          if (!id.startsWith(prefix) || shadowedBySibling(id)) continue
          const suffix = id.slice(prefix.length)
          if (!suffix || !/^[a-z0-9._-]+$/.test(suffix)) continue
          found = { mode: "group", matchedId: id, legacy: false, keySlug: suffix }
          break
        }
      }
    }

    if (!found) continue
    if (!belongsToSite(provider, site)) {
      if (verify) throw new Error(`原生供应商 ${found.matchedId} 的地址或标识已变更，请检查 Magpie 中的配置`)
      continue
    }
    if (verify && seenMatchedIds.has(found.matchedId)) {
      throw new Error(`原生供应商 ${found.matchedId} 的地址或标识已变更，请检查 Magpie 中的配置`)
    }
    seenProviders.add(provider)
    seenMatchedIds.add(found.matchedId)
    records.push({ provider, ...found })
  }

  return { baseId, legacySiteId, legacyGroupPrefix, records }
}

/** Plan the settings.json model kinds and retain only markers this plugin created. */
function planImageSettings(configDir, targets, changes, nativeCards) {
  if (!targets.length) return null
  const file = configFile(configDir, "settings.json")
  const { bytes, data } = configSnapshot(file, "settings.json")
  const kinds = { ...data.modelKinds }
  const managed = {}
  let changed = false

  for (const { provider, previousId, previous, models } of targets) {
    const { id } = provider
    const prior = new Set(previous)
    const wanted = new Set(models ?? previous)
    const owned = []
    let updated = false
    for (const model of prior) {
      const formerRef = `${previousId}/${model}`
      if (previousId !== id && kinds[formerRef] === "image") {
        delete kinds[formerRef]
        updated = true
      }
      const ref = `${id}/${model}`
      if (!wanted.has(model) && kinds[ref] === "image") {
        delete kinds[ref]
        updated = true
      }
    }
    for (const model of wanted) {
      const ref = `${id}/${model}`
      if (kinds[ref] == null) {
        kinds[ref] = "image"
        owned.push(model)
        updated = true
      } else if (kinds[ref] === "image" && prior.has(model)) {
        owned.push(model)
      }
    }
    if (owned.length) managed[id] = owned
    if (updated) {
      changed = true
      if (![...changes.created, ...changes.updated, ...changes.deleted].some((entry) => entry.id === id)) {
        changes.updated.push(card(provider))
      }
    }
  }
  if (Object.keys(managed).length) nativeCards.imageModels = managed
  if (!changed) return null
  data.modelKinds = kinds
  return { file, bytes, next: Buffer.from(JSON.stringify(data, null, 2) + "\n") }
}

/** Preview native changes for one account and mode against the current providers file. */
export function planNativeProviders({
  configDir, site, siteType = "sub2api", balanceToken = "", balanceUserId = null, quotaPerUnit = 500_000,
  identity, name, icon, keys, mode, prune = false, applyConfig = false, exclusive = false, pluginCards = [],
  slotId = "", slotPinned = false, knownCards = null, otherKnownIds = null, otherBaseIds = null,
  nativeConfig = null, modelsByTarget = null, imageModelsByTarget = null, allowUntracked = true,
  migratedGroups = null, migratedKeySlugs = null,
}) {
  const file = configFile(configDir, "providers.json")
  const { bytes, data } = providerSnapshot(file)
  const before = JSON.stringify(data)
  const resolvedConfig = nativeConfig?.effective && nativeConfig?.explicitKeys
    ? nativeConfig
    : resolveNativeConfig(nativeConfig?.global, nativeConfig?.site)
  const { baseId, legacySiteId, legacyGroupPrefix, records } = nativeRecords(data, site, identity, {
    verify: mode !== "delete", slotId, slotPinned, knownCards, otherKnownIds, otherBaseIds, allowUntracked,
  })

  const changes = { created: [], updated: [], deleted: [] }
  const removedProviders = new Set()
  const history = []
  const references = new Set()
  const imageTargets = []

  /** Match previously added markers to the provider's current or former ID. */
  function planImages(provider, record, models) {
    const managed = knownCards?.imageModels
    const previousId = managed?.[provider.id] ? provider.id : record?.matchedId
    const previous = managed?.[previousId] ?? []
    if (models?.length || previous.length) {
      imageTargets.push({ provider, previousId, previous, models })
    }
  }

  // Pass 1: retire deleted non-native plugin records first so a new native site card
  // can cleanly reuse the site's provider ID without colliding with the retiring plugin record.
  const deferredPluginCards = []
  for (const pluginCard of pluginCards) {
    if (pluginCard.action === "deleted" && !pluginCard.accountOnly) {
      const overlaps = data.providers.some((p) => p?.id === pluginCard.id && isNativeProvider(p))
      const id = overlaps ? `${pluginCard.id}-plugin` : pluginCard.id
      const stored = data.providers.find((p) => p?.id === id && !isNativeProvider(p))
      changes.deleted.push({ ...pluginCard, id })
      if (stored) removedProviders.add(stored)
      references.add(id)
      history.push({ id, name: pluginCard.name, icon: stored?.icon, was: stored?.was, gave: stored?.gave })
    } else {
      deferredPluginCards.push(pluginCard)
    }
  }

  const nameTemplate = resolvedConfig.effective.nameTemplate
  const targetList = []
  if (mode === "group") {
    for (const [group, members] of groupKeys(keys)) {
      const keySlug = primaryKeyId(members)
      const shortId = `${baseId}-${keySlug}`
      const legacyId = `${legacyGroupPrefix}${digest(group)}`
      const keySlugs = new Set(members.map((k) => sanitizeIdPart(k.id)).filter(Boolean))
      const fetchedModels = modelsByTarget instanceof Map ? modelsByTarget.get(group) : modelsByTarget?.[group]
      const nameVars = groupTemplateVars(name, group, members, identity)
      targetList.push({
        targetKey: group,
        mode: "group",
        preferredId: shortId,
        legacyId,
        keySlugs,
        name: targetCardName(nameTemplate, nameVars),
        defaultName: targetCardName(DEFAULT_NAME_TEMPLATE, nameVars),
        nameVars,
        keys: members,
        fetchedModels: Array.isArray(fetchedModels) ? fetchedModels : null,
      })
    }
  } else if (mode === "site" && keys.length) {
    const fetchedModels = modelsByTarget instanceof Map ? modelsByTarget.get("site") : modelsByTarget?.site
    const siteNameVars = { site: name, account: identity || "" }
    targetList.push({
      targetKey: "site",
      mode: "site",
      preferredId: baseId,
      legacyId: legacySiteId,
      keySlugs: null,
      name: targetCardName(nameTemplate, siteNameVars),
      defaultName: targetCardName(DEFAULT_NAME_TEMPLATE, siteNameVars),
      keys,
      fetchedModels: Array.isArray(fetchedModels) ? fetchedModels : null,
    })
  }

  const matchedRecords = new Set()
  const nextKnownGroups = {}
  const nextTopUpRates = {}
  const managedRates = {}
  const managedNames = {}
  let nextKnownSite = ""
  const picture = inlineIcon(icon)
  let addedNative = false

  for (const target of targetList) {
    let record = null
    if (target.mode === "site") {
      record = records.find((r) => !matchedRecords.has(r) && r.mode === "site") || null
    } else {
      record =
        records.find((r) => !matchedRecords.has(r) && r.mode === "group" && r.groupKey === target.targetKey) ||
        records.find((r) => !matchedRecords.has(r) && r.mode === "group" && r.matchedId === target.legacyId) ||
        records.find((r) => !matchedRecords.has(r) && r.mode === "group" && r.keySlug && target.keySlugs.has(r.keySlug)) ||
        records.find((r) => {
          if (matchedRecords.has(r) || r.mode !== "group") return false
          const allIds = [r.provider.id, ...(r.provider.was ?? [])]
          return allIds.some((id) => id.startsWith(`${baseId}-`) && target.keySlugs.has(id.slice(baseId.length + 1)))
        }) ||
        null
    }

    let provider = record?.provider || null
    const isNew = !provider
    const old = isNew ? null : structuredClone(provider)
    const priorTopUpRate = old?.topUpRate || 0
    const legacyGroupRate = rateFromGeneratedName(old?.name, nameTemplate, target.nameVars)
    const baseAPI = keyProtocols(target.keys[0])[0]
    const imageModels = openAIImageGroupStatus(target.keys) === false ? [] : imageModelsByTarget?.get(target.targetKey)

    if (isNew) {
      const id = pickAvailableId(target.preferredId, data.providers, removedProviders)
      const generatedName = resolveGeneratedCardName(target.name, identity, data.providers, removedProviders)
      provider = {
        id, name: generatedName,
        website: site, baseAPI,
        ...(siteType !== "newapi" ? { balanceURL: nativeBalanceUrl(site) } : {}),
        // Magpie only infers the balance field for an unprefixed Sub2API URL.
        ...(siteType !== "newapi" && new URL(site).pathname !== "/" ? { balancePath: "$remaining" } : {}),
      }
      managedNames[provider.id] = provider.name
      if (picture) provider.icon = `file:${picture.name}`
      for (const key of target.keys) {
        for (const proto of keyProtocols(key)) provider[proto] ||= site + ENDPOINTS[proto]
      }
      replaceKeys(provider, target.keys)
      applyNativeConfigToProvider(provider, resolvedConfig, {
        isNew: true, fetchedModels: target.fetchedModels, site, siteType, quotaPerUnit,
      })
      if (siteType === "newapi") {
        applyNewApiBalanceAuth(provider, { site, balanceToken, balanceUserId, quotaPerUnit, isNew: true })
      }
      data.providers.push(provider)
      changes.created.push(card(provider))
      addedNative = true
    } else {
      matchedRecords.add(record)
      // Seamlessly migrate un-renamed legacy GUID IDs to the new concise ID, keeping old ID in `was`.
      if (record.legacy && provider.id === target.legacyId) {
        const nextId = pickAvailableId(target.preferredId, data.providers, removedProviders, provider)
        if (nextId !== provider.id) {
          const oldId = provider.id
          provider.was = [...new Set([...(provider.was ?? []), oldId])]
          provider.id = nextId
          if (Array.isArray(data.order)) {
            data.order = data.order.map((entry) => (entry === oldId ? nextId : entry))
          }
        }
      }
      for (const key of target.keys) {
        for (const proto of keyProtocols(key)) provider[proto] ||= site + ENDPOINTS[proto]
      }
      if (!provider.icon && picture) {
        provider.icon = `file:${picture.name}`
        addedNative = true
      }
      const currentName = typeof provider.name === "string" ? provider.name : ""
      const previousManagedName = knownCards?.managedNames?.[old.id] ?? knownCards?.managedNames?.[record.matchedId]
      const desiredName = resolveGeneratedCardName(target.name, identity, data.providers, removedProviders, provider)
      const nameIsManaged = previousManagedName != null
        ? (!currentName || currentName === previousManagedName)
        : isLegacyGeneratedName(currentName, desiredName, target.defaultName, identity, legacyGroupRate)
      const forceTemplateRename = applyConfig && resolvedConfig.explicitKeys.has("nameTemplate")
      if (nameIsManaged || forceTemplateRename) {
        provider.name = desiredName
        managedNames[provider.id] = provider.name
      } else if (previousManagedName) {
        // Keep the last plugin-written name so future syncs still recognize the manual rename without rewriting auth.
        managedNames[provider.id] = previousManagedName
      }
      replaceKeys(provider, target.keys)
      const previousManagedRate = knownCards?.topUpRates?.[old.id] ?? knownCards?.topUpRates?.[record.matchedId]
      if (applyConfig) {
        const resetTopUpRate = priorTopUpRate > 0 && (
          priorTopUpRate === previousManagedRate || resolvedConfig.resetTopUpRates?.includes(priorTopUpRate)
        )
        applyNativeConfigToProvider(provider, resolvedConfig, {
          isNew: false, fetchedModels: target.fetchedModels, site, siteType, quotaPerUnit, resetTopUpRate,
        })
      }
      if (siteType === "newapi") {
        applyNewApiBalanceAuth(provider, { site, balanceToken, balanceUserId, quotaPerUnit, isNew: false })
      }
    }

    const priorRates = knownCards?.managedRates?.[old?.id] ?? knownCards?.managedRates?.[record?.matchedId]
    managedRates[provider.id] = syncAutoRatesOnProvider(
      provider, target.keys, target.mode, resolvedConfig, priorTopUpRate, priorRates, legacyGroupRate,
      { isNew, applyConfig },
    )
    if (old && Object.keys({ ...old, ...provider }).some((field) => JSON.stringify(old[field]) !== JSON.stringify(provider[field]))) {
      changes.updated.push(card(provider))
    }
    if (isNew || applyConfig) {
      if (resolvedConfig.explicitKeys.has("topUpRate") && provider.topUpRate > 0) {
        nextTopUpRates[provider.id] = provider.topUpRate
      }
    } else {
      const previousManagedRate = knownCards?.topUpRates?.[old.id] ?? knownCards?.topUpRates?.[record.matchedId]
      if (previousManagedRate > 0 && provider.topUpRate === previousManagedRate) {
        nextTopUpRates[provider.id] = previousManagedRate
      }
    }
    if (target.mode === "site") nextKnownSite = provider.id
    else nextKnownGroups[target.targetKey] = provider.id
    planImages(provider, record, imageModels)
  }

  const migratedGroupSet = migratedGroups instanceof Set
    ? migratedGroups
    : new Set(Array.isArray(migratedGroups) ? migratedGroups : [])
  const migratedSlugSet = migratedKeySlugs instanceof Set
    ? migratedKeySlugs
    : new Set(Array.isArray(migratedKeySlugs) ? migratedKeySlugs : [])

  for (const record of records) {
    if (matchedRecords.has(record)) continue
    const { provider, mode: previousMode } = record
    const migrated = previousMode === "group" && (
      (record.groupKey && migratedGroupSet.has(record.groupKey)) ||
      (record.keySlug && migratedSlugSet.has(record.keySlug)) ||
      [provider.id, ...(provider.was ?? [])].some((id) => id.startsWith(`${baseId}-`) && migratedSlugSet.has(id.slice(baseId.length + 1)))
    )
    const keepCard = migrated ? false : (previousMode === mode ? !prune : !exclusive)
    planImages(provider, record, keepCard ? undefined : [])
    if (keepCard) {
      const priorRates = knownCards?.managedRates?.[provider.id] ?? knownCards?.managedRates?.[record.matchedId]
      if (priorRates) managedRates[provider.id] = priorRates
      const managedRate = knownCards?.topUpRates?.[provider.id] ?? knownCards?.topUpRates?.[record.matchedId]
      if (managedRate > 0) nextTopUpRates[provider.id] = managedRate
      const managedName = knownCards?.managedNames?.[provider.id] ?? knownCards?.managedNames?.[record.matchedId]
      if (managedName) managedNames[provider.id] = managedName
      if (previousMode === "site" && !nextKnownSite) nextKnownSite = provider.id
      else if (previousMode === "group" && record.groupKey) nextKnownGroups[record.groupKey] = provider.id
      if (previousMode !== mode || (!provider.key && !provider.keys?.length)) continue
      replaceKeys(provider, [])
      changes.updated.push({ ...card(provider), cleared: true })
      continue
    }
    removedProviders.add(provider)
    for (const refName of [provider.id, ...(provider.was ?? [])]) references.add(refName)
    changes.deleted.push(card(provider))
    // Match Magpie's deletion record so old calls stay attributed to the original card.
    const { id: deletedId, name: deletedName, icon: deletedIcon, was, gave } = provider
    history.push({ id: deletedId, name: deletedName, icon: deletedIcon, was, gave })
  }

  // Pass 2: record remaining plugin cards (destinations or shared plugin accounts)
  // after native deletions are decided so overlap detection reflects surviving cards.
  for (const pluginCard of deferredPluginCards) {
    const overlaps = data.providers.some((p) => p?.id === pluginCard.id && isNativeProvider(p) && !removedProviders.has(p))
    const id = overlaps ? `${pluginCard.id}-plugin` : pluginCard.id
    let stored = data.providers.find((p) => p?.id === id && !isNativeProvider(p) && !removedProviders.has(p))
    let settingsChanged = false
    if (pluginCard.companion) {
      const topUpRate = typeof resolvedConfig.effective.topUpRate === "number" && resolvedConfig.effective.topUpRate > 0
        ? resolvedConfig.effective.topUpRate
        : 0
      const manualPriceRate = typeof resolvedConfig.effective.priceRate === "number" && resolvedConfig.effective.priceRate > 0
        ? resolvedConfig.effective.priceRate
        : null
      const autoRates = Array.isArray(pluginCard.keys) && pluginCard.keys.length
        ? resolveAutoRates("site", pluginCard.keys, resolvedConfig, topUpRate)
        : null
      const desiredPriceRate = autoRates?.autoPriceRate ?? null
      const companionName = typeof pluginCard.name === "string" && pluginCard.name.trim()
        ? pluginCard.name.trim().slice(0, 120)
        : ""
      const isNewCompanion = pluginCard.action === "created"
      if (stored && (isNewCompanion || pluginCard.action === "updated")) {
        const prev = JSON.stringify(stored)
        for (const flag of ["hidden", "quiet", "tucked", "forgot", "off"]) delete stored[flag]
        if (JSON.stringify(stored) !== prev) settingsChanged = true
      }
      const previousManagedName = knownCards?.managedNames?.[id]
      if (isNewCompanion) {
        const nextEntry = stored ? { ...stored } : { id }
        if (companionName) nextEntry.name = companionName
        if (resolvedConfig.effective.unlisted === true) nextEntry.unlisted = true
        if (!stored && (Object.keys(nextEntry).length > 1 || desiredPriceRate !== null || manualPriceRate !== null)) {
          data.providers.push(nextEntry)
          stored = nextEntry
          settingsChanged = true
        } else if (stored && JSON.stringify(nextEntry) !== JSON.stringify(stored)) {
          Object.assign(stored, nextEntry)
          settingsChanged = true
        }
        if (stored?.name && companionName && stored.name === companionName) {
          managedNames[id] = stored.name
        }
      } else if (stored) {
        const prev = JSON.stringify(stored)
        const currentName = typeof stored.name === "string" ? stored.name : ""
        const nameIsManaged = previousManagedName != null
          ? (!currentName || currentName === previousManagedName)
          : (!currentName || currentName === companionName)
        const forceTemplateRename = applyConfig && resolvedConfig.explicitKeys.has("nameTemplate")
        if (companionName && (nameIsManaged || forceTemplateRename)) {
          stored.name = companionName
          managedNames[id] = stored.name
        } else if (previousManagedName) {
          managedNames[id] = previousManagedName
        }
        if (applyConfig && resolvedConfig.explicitKeys.has("unlisted")) {
          if (resolvedConfig.effective.unlisted === true) stored.unlisted = true
          else delete stored.unlisted
        }
        if (JSON.stringify(stored) !== prev) settingsChanged = true
      }
      if (stored) {
        const oldPrice = stored.priceRate
        const prior = knownCards?.managedRates?.[id]
        const previous = prior ? prior.priceRate : desiredPriceRate
        managedRates[id] = {}
        if (manualPriceRate !== null) {
          if (isNewCompanion || applyConfig) {
            stored.priceRate = manualPriceRate
            managedRates[id].priceRate = manualPriceRate
          } else if (prior?.priceRate != null) {
            managedRates[id].priceRate = prior.priceRate
          }
        } else {
          const keepMissing = pluginCard.keys?.some((key) => key.rateMultiplier == null)
          const rate = syncPriceField(stored, "priceRate", desiredPriceRate, previous, keepMissing)
          if (rate != null) managedRates[id].priceRate = rate
        }
        if (oldPrice !== stored.priceRate) settingsChanged = true
      }
    } else if (mode === "plugin" && stored && pluginCard.role === "destination") {
      for (const flag of ["hidden", "quiet", "tucked", "forgot", "off"]) delete stored[flag]
      if (knownCards?.geminiImagePlugin === id && typeof stored.name === "string" && stored.name.endsWith("（插件）")) {
        delete stored.name
      }
    }
    const { keys: _ignoredKeys, companion: _ignoredCompanion, ...publicCard } = pluginCard
    if (pluginCard.action === "created" || pluginCard.action === "updated" || pluginCard.action === "deleted") {
      changes[pluginCard.action].push({ ...publicCard, id })
    } else if (settingsChanged) {
      changes.updated.push({ ...publicCard, id, action: "updated" })
    }
  }

  if (removedProviders.size) {
    data.providers = data.providers.filter((provider) => !removedProviders.has(provider))
    const survivingIds = new Set(data.providers.map((p) => p?.id).filter(Boolean))
    if (Array.isArray(data.order)) data.order = data.order.filter((id) => survivingIds.has(id))
  }

  // If a retired plugin card ID was reused by a new native card in the same plan,
  // don't drop it from surviving references or history falsely if still active,
  // though keeping `references` for retired plugin IDs still alerts users to verify picks.
  const nativeCards = {}
  if (nextKnownSite) nativeCards.site = nextKnownSite
  if (Object.keys(nextKnownGroups).length) nativeCards.groups = nextKnownGroups
  if (Object.keys(nextTopUpRates).length) nativeCards.topUpRates = nextTopUpRates
  if (Object.keys(managedRates).length) nativeCards.managedRates = managedRates
  if (Object.keys(managedNames).length) nativeCards.managedNames = managedNames
  const imageSettings = planImageSettings(configDir, imageTargets, changes, nativeCards)

  return {
    file, bytes, data, history, references, picture: addedNative ? picture : null, changes,
    nativeCards, imageSettings,
    configChanged: history.length > 0 || JSON.stringify(data) !== before,
  }
}

/** Look up which previously generated modes still have cards for this account. */
export function existingNativeModes(configDir, site, identity, opts = {}) {
  const { data } = providerSnapshot(configFile(configDir, "providers.json"))
  const { records } = nativeRecords(data, site, identity, opts)
  return [...new Set(records.map((record) => record.mode))]
}

/** Return the current Magpie provider IDs of active (non-disabled) native cards for this account. */
export function existingNativeProviderIds(configDir, site, identity, opts = {}) {
  const { data } = providerSnapshot(configFile(configDir, "providers.json"))
  const { records } = nativeRecords(data, site, identity, opts)
  return records
    .filter(({ provider }) => provider && !provider.off && !provider.hidden && (provider.key || provider.keys?.length))
    .map(({ provider }) => provider.id)
}

/** Ensure the preview is still current before any credentials are changed. */
export function verifyNativePlan(configDir, { file, bytes, imageSettings }) {
  if (configFile(configDir, "providers.json") !== file) throw new Error("供应商配置路径已变更，请重新预览")
  verifySnapshot(file, bytes)
  if (imageSettings) {
    if (configFile(configDir, "settings.json") !== imageSettings.file) {
      throw new Error("模型类型设置路径已变更，请重新预览")
    }
    verifySnapshot(imageSettings.file, imageSettings.bytes, "模型类型设置")
  }
}

/** Apply the provider and image settings together, restoring the provider if the settings write fails. */
export function applyNativeProviders(configDir, plan) {
  let { data } = plan
  const { file, bytes, history, picture, configChanged, imageSettings } = plan
  verifyNativePlan(configDir, plan)
  if (!configChanged && !imageSettings) return
  if (picture) {
    verifySnapshot(file, bytes)
    storeInlineIcon(configDir, picture)
  }
  if (history.length) {
    const at = new Date().toISOString()
    data = { ...data, deleted: [...(data.deleted ?? []), ...history.map((provider) => ({ ...provider, at }))] }
  }
  const written = {}
  if (configChanged) {
    const next = Buffer.from(JSON.stringify(data, null, 2) + "\n")
    if (!bytes?.equals(next)) {
      commitConfig(file, bytes, next)
      written.providers = next
    }
  }
  if (imageSettings) {
    try {
      commitConfig(imageSettings.file, imageSettings.bytes, imageSettings.next, "模型类型设置")
    } catch (error) {
      try {
        restoreConfig(plan, written.providers)
      } catch {
        throw new Error("保存生图模型设置失败，且无法恢复供应商配置", { cause: error })
      }
      throw error
    }
    written.imageSettings = imageSettings.next
  }
  return written
}

/** Restore one file only if it still holds the bytes written by this operation. */
function restoreConfig({ file, bytes }, written, label) {
  if (!written) return
  if (bytes === null) {
    verifySnapshot(file, written, label)
    fs.unlinkSync(file)
  } else {
    commitConfig(file, written, bytes, label)
  }
}

/** Update balanceToken on existing New API native cards after reauth without altering other card settings. */
export function syncNativeBalanceToken({
  configDir, site, identity, balanceToken, previousToken = "", balanceUserId = null, quotaPerUnit = 500_000,
  slotId = "", slotPinned = false, knownCards = null, otherKnownIds = null, otherBaseIds = null, allowUntracked = true,
}) {
  const token = typeof balanceToken === "string" ? balanceToken.trim() : ""
  if (!token) return false
  const file = configFile(configDir, "providers.json")
  const { bytes, data } = providerSnapshot(file)
  const before = JSON.stringify(data)
  const { records } = nativeRecords(data, site, identity, {
    verify: false, slotId, slotPinned, knownCards, otherKnownIds, otherBaseIds, allowUntracked,
  })
  if (!records.length) return false
  for (const { provider } of records) {
    applyNewApiBalanceAuth(provider, { site, balanceToken: token, previousToken, balanceUserId, quotaPerUnit, isNew: false })
  }
  if (JSON.stringify(data) === before) return false
  const next = Buffer.from(JSON.stringify(data, null, 2) + "\n")
  if (bytes?.equals(next)) return false
  commitConfig(file, bytes, next)
  return true
}

/** Undo both configuration writes if a later account update fails. */
export function restoreNativeProviders(plan, written) {
  if (!written) return
  try {
    restoreConfig(plan.imageSettings ?? {}, written.imageSettings, "模型类型设置")
  } finally {
    restoreConfig(plan, written.providers)
  }
}
