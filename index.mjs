import { createHash, randomBytes } from "node:crypto"
import fs from "node:fs"
import { hostname } from "node:os"
import path from "node:path"
import {
  ApiError, ID, MAX_SAVED_KEYS, apiBase, checkinOnce, createApiKey, deleteApiKey, geminiBase,
  isAmbiguousMutation, isNewApiAuth, keyUsageOnce, login, loginWithNewApiToken, loginWithToken, meta, normalizeSite,
  parseBrowserTokenInput, parseNewApiTokenInput, readAvailableGroups, readKeyList, readSiteRechargeRate, request,
  savedApiKeys, savedKeyRecords, usageOnce,
} from "./internal.mjs"
import {
  MODEL_DEFAULTS, catalogFromSources, formatRateMultiplier, isChatModelItem, isGeminiImageModel, isImageOnlyModel,
} from "./models.mjs"
import { cleanSiteName, compactPersistedIcon, discoverSiteIcon, validateIconValue } from "./icon.mjs"
import { sanitizeNativeConfig } from "./native-config.mjs"
import { geminiImageGroupStatus, groupKeys, openAIImageGroupStatus } from "./native-providers.mjs"
import { startNativeSettings } from "./native-settings.mjs"
import { createAccountSettings } from "./settings-accounts.mjs"

const LABEL = "Sub2API"
const MAX_EXTRA_SITES = 16
const LEGACY_MARKER = "@sub2api:"
const NAMESPACE_TOKEN = /^([gk])([A-Za-z0-9._~%-]{1,200})(?::k([A-Za-z0-9._~%-]{1,200}))?$/
const SITE_META_CACHE_TTL = 30 * 60 * 1000
const SITE_META_DISK_TTL = 24 * 60 * 60 * 1000
const SITE_META_CACHE_LIMIT = 64
const SITE_META_BOOT_TIMEOUT = 1_500
const SITE_META_FILE = "sub2api-site-meta.json"
const siteMetaCache = new Map()
const siteMetaFlights = new Map()
const OPERATION_OPTIONS = [
  { label: "使用现有 Key（默认）", value: "use" },
  { label: "新增 API Key", value: "add" },
  { label: "删除 API Key", value: "delete" },
]
const OPERATIONS = new Set(["use", "add", "delete"])
const DELETE_CONFIRM_OPTIONS = [
  { label: "取消，不删除", value: "no" },
  { label: "确认在站点删除", value: "yes" },
]
const PROTOCOL_OPTIONS = [
  { label: "自动（按站点分组）", value: "auto" },
  { label: "OpenAI Responses", value: "responses" },
  { label: "Anthropic Messages", value: "messages" },
  { label: "Gemini 原生", value: "gemini" },
  { label: "OpenAI Chat Completions", value: "chat" },
]
const PROTOCOLS = new Set(["auto", "responses", "messages", "gemini", "chat"])
const GEMINI_ACTION_PATH = /^(.*\/v1(?:beta)?)\/models\/(.+):(streamGenerateContent|generateContent|countTokens)\/?$/i
const ROUTE_CACHE_LIMIT = 32
const routeCache = new Map()
const NATIVE_SYNC_PORT = 38974
const NATIVE_SYNC_FIRST = 60_000
const NATIVE_SYNC_DEFAULT_MINUTES = 180
// Longer delays overflow the runtime's signed millisecond timer and fire almost immediately.
const NATIVE_SYNC_MAX_MINUTES = Math.floor(0x7fffffff / 60_000)
const nativeSyncJobs = new Map()
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value)
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key)
const nonEmpty = (value) => typeof value === "string" && value.length > 0

function protocolChoice(value) {
  return PROTOCOLS.has(value) ? value : "auto"
}

function operationChoice(value) {
  return OPERATIONS.has(value) ? value : "use"
}

function isHybridPlatform(platform) {
  const name = String(platform ?? "").toLowerCase()
  return name.includes("antigravity") || name === "newapi"
}

function isGeminiPlatform(platform) {
  const name = String(platform ?? "").toLowerCase()
  return name.includes("gemini") || name.includes("google")
}

function isGeminiImageCompanion(auth) {
  return meta(auth, "sub2apiCompanion") === "gemini-image"
}

function bareModelName(modelId) {
  const lower = String(modelId ?? "").trim().toLowerCase()
  const slash = lower.lastIndexOf("/")
  return slash >= 0 ? lower.slice(slash + 1) : lower
}

function npmToNativeProtocol(npm) {
  switch (npm) {
    case "@ai-sdk/anthropic": return "anthropic"
    case "@ai-sdk/openai": return "responses"
    case "@ai-sdk/google": return "gemini"
    case "@ai-sdk/openai-compatible": return "chat"
    default: return ""
  }
}

function npmFromEndpointTypes(modelId, rawItem) {
  const list = rawItem?.supported_endpoint_types
  if (!Array.isArray(list) || !list.length) return ""
  const eps = new Set(list.filter((ep) => typeof ep === "string").map((ep) => ep.trim().toLowerCase()))
  if (!eps.size) return ""
  const bare = bareModelName(modelId)
  if (bare.startsWith("claude") && eps.has("anthropic")) return "@ai-sdk/anthropic"
  if (bare.startsWith("gemini") && eps.has("gemini")) return "@ai-sdk/google"
  if (!isImageOnlyModel(rawItem || modelId) && /^(?:gpt-|o1(?:$|-)|o3(?:$|-)|o4(?:$|-)|codex|grok)/.test(bare) && eps.has("openai-response")) {
    return "@ai-sdk/openai"
  }
  if (eps.has("openai")) return "@ai-sdk/openai-compatible"
  if (eps.has("anthropic")) return "@ai-sdk/anthropic"
  if (eps.has("gemini")) return "@ai-sdk/google"
  if (eps.has("openai-response")) return "@ai-sdk/openai"
  return ""
}

function autoNpm(platform, modelId, rawItem) {
  const name = String(platform ?? "").toLowerCase()
  if (name === "newapi") {
    const byEndpoint = npmFromEndpointTypes(modelId, rawItem)
    if (byEndpoint) return byEndpoint
    const bare = bareModelName(modelId)
    if (bare.startsWith("claude")) return "@ai-sdk/anthropic"
    if (bare.startsWith("gemini")) return "@ai-sdk/google"
    return "@ai-sdk/openai-compatible"
  }
  if (name.includes("anthropic") || name.includes("claude")) return "@ai-sdk/anthropic"
  if (name === "openai-compatible") return "@ai-sdk/openai-compatible"
  if (name.includes("openai") || name.includes("grok")) return "@ai-sdk/openai"
  if (name.includes("gemini") || name.includes("google")) return "@ai-sdk/google"
  if (name.includes("antigravity")) {
    const bare = bareModelName(modelId)
    if (bare.startsWith("claude")) return "@ai-sdk/anthropic"
    if (bare.startsWith("gemini")) return "@ai-sdk/google"
  }
  return "@ai-sdk/openai-compatible"
}

function protocolNpm(choice, platform, modelId, rawItem) {
  if (choice === "messages") return "@ai-sdk/anthropic"
  if (choice === "responses") return "@ai-sdk/openai"
  if (choice === "gemini") return "@ai-sdk/google"
  if (choice === "chat") return "@ai-sdk/openai-compatible"
  return autoNpm(platform, modelId, rawItem)
}

function apiUrlForProtocol(site, npm) {
  return npm === "@ai-sdk/google" ? geminiBase(site) : apiBase(site)
}

function keyMatchesProtocol(choice, key, npm, rawModelId) {
  if (!npm) return true
  if (choice !== "auto") return protocolNpm(choice, key.platform) === npm
  if (Array.isArray(key.protocols) && key.protocols.length) {
    const proto = npmToNativeProtocol(npm)
    if (proto) return key.protocols.includes(proto)
  }
  const name = String(key.platform ?? "").toLowerCase()
  if (name === "newapi") {
    return npm === "@ai-sdk/anthropic" || npm === "@ai-sdk/google" || npm === "@ai-sdk/openai" || npm === "@ai-sdk/openai-compatible"
  }
  if (name.includes("antigravity")) {
    if (nonEmpty(rawModelId)) return protocolNpm("auto", key.platform, rawModelId) === npm
    return npm === "@ai-sdk/anthropic" || npm === "@ai-sdk/google" || npm === "@ai-sdk/openai-compatible"
  }
  return protocolNpm("auto", key.platform) === npm
}

function protocolForAuth(auth) {
  return protocolNpm(protocolChoice(meta(auth, "protocol")), meta(auth, "apiPlatform"))
}

/** Map a site's key to its native Magpie protocol list, honoring the sign-in override. */
function nativeProtocols(auth, key) {
  const choice = protocolChoice(meta(auth, "protocol"))
  if (choice === "auto" && Array.isArray(key.protocols) && key.protocols.length) {
    return [...key.protocols]
  }
  if (choice === "auto" && String(key.platform ?? "").toLowerCase().includes("antigravity")) return ["anthropic", "gemini"]
  switch (protocolNpm(choice, key.platform)) {
    case "@ai-sdk/anthropic": return ["anthropic"]
    case "@ai-sdk/openai": return ["responses"]
    case "@ai-sdk/google": return ["gemini"]
    default: return ["chat"]
  }
}

/** Map a site's key to a primary native Magpie protocol, honoring the sign-in override. */
function nativeProtocol(auth, key) {
  return nativeProtocols(auth, key)[0]
}

function safeMessage(error) {
  return error instanceof ApiError ? error.message : "Sub2API 操作失败"
}

function askMessage(error) {
  return new Error(safeMessage(error))
}

function errorBody(status, code, message) {
  return Response.json({ error: { type: "invalid_request_error", code, message } }, { status })
}

function badTarget(code = "sub2api_model_host_rejected", message = "模型请求目标不属于已配置的 Sub2API 站点") {
  return errorBody(403, code, message)
}

function parseGeminiUrl(raw) {
  const text = raw instanceof Request ? raw.url : String(raw)
  if (text.includes("#") || text.includes("\\") || /%2e/i.test(text) || /(?:^|[\\/])\.\.?(?:[\\/]|$)/.test(text)) {
    return null
  }
  let url
  try {
    url = new URL(text)
  } catch { return null }
  const match = GEMINI_ACTION_PATH.exec(url.pathname)
  if (!match) return null
  const decoded = []
  for (const segment of match[2].split("/")) {
    if (!segment) return null
    let value
    try { value = decodeURIComponent(segment) } catch { return null }
    if (!value || value === "." || value === ".." || value.includes("/") || value.includes("\\")) return null
    decoded.push(value)
  }
  return {
    prefix: match[1],
    modelId: decoded.join("/"),
    action: match[3],
  }
}

function encodeGeminiModelPath(model) {
  const cleaned = String(model ?? "").replace(/^models\//, "")
  if (!cleaned) return null
  const encoded = []
  for (const segment of cleaned.split("/")) {
    if (!segment || segment === "." || segment === ".." || segment.includes("\\")) return null
    encoded.push(encodeURIComponent(segment))
  }
  return encoded.join("/")
}

function protocolFromUrl(raw) {
  try {
    const path = new URL(raw instanceof Request ? raw.url : String(raw)).pathname.toLowerCase()
    if (/\/messages\/?$/.test(path)) return "@ai-sdk/anthropic"
    if (/\/responses\/?$/.test(path)) return "@ai-sdk/openai"
    if (/\/chat\/completions\/?$/.test(path)) return "@ai-sdk/openai-compatible"
    if (GEMINI_ACTION_PATH.test(path)) return "@ai-sdk/google"
  } catch {}
  return undefined
}

function isImagesUrl(raw) {
  try {
    const path = new URL(raw instanceof Request ? raw.url : String(raw)).pathname.toLowerCase()
    return /\/images\/(?:generations|edits|variations)\/?$/.test(path)
  } catch {}
  return false
}

function parseNamespaceToken(token) {
  const match = NAMESPACE_TOKEN.exec(token)
  if (!match) return null
  let id, keyId
  try {
    id = decodeURIComponent(match[2])
    keyId = match[3] ? decodeURIComponent(match[3]) : match[1] === "k" ? id : undefined
  } catch { return null }
  if (!id || id.length > 200 || (keyId && keyId.length > 200)) return null
  return { kind: match[1], id, ...(keyId ? { keyId } : {}) }
}

function isStrictPrefixToken(parsed) {
  if (parsed.kind === "g") return Boolean(parsed.keyId) || /^\d+$/.test(parsed.id)
  return /^\d+$/.test(parsed.id) || parsed.id === "active"
}

function parseNamespacedApiId(value) {
  if (typeof value !== "string") return null
  const at = value.lastIndexOf(LEGACY_MARKER)
  if (at > 0 && at + LEGACY_MARKER.length < value.length) {
    const raw = value.slice(0, at)
    const parsed = parseNamespaceToken(value.slice(at + LEGACY_MARKER.length))
    if (parsed) return { apiId: value, raw, ...parsed, strict: true }
  }
  const slash = value.indexOf("/")
  if (slash <= 0 || slash + 1 >= value.length) return null
  const parsed = parseNamespaceToken(value.slice(0, slash))
  if (!parsed) return null
  const raw = value.slice(slash + 1)
  return { apiId: value, raw, ...parsed, strict: isStrictPrefixToken(parsed) }
}

function selectableKeyId(id) {
  if (typeof id === "number") return Number.isSafeInteger(id) && id >= 0
  return typeof id === "string" && /^[A-Za-z0-9._-]{1,80}$/.test(id) && id !== "." && id !== ".."
}

function sameId(a, b) {
  return String(a) === String(b)
}

function keyOptionLabel(key) {
  const platform = key.platform ? ` · ${key.platform}` : ""
  const group = key.groupName ? ` · ${key.groupName}` : key.groupId !== undefined ? ` · 分组 ${key.groupId}` : ""
  const rate = formatRateMultiplier(key.rateMultiplier)
  const ratePart = rate ? ` · ${rate}` : ""
  const name = key.name ? ` · ${key.name}` : ""
  const state = key.usable ? "" : " · 不可用"
  return (`#${key.id}${group}${platform}${ratePart}${name}${state}`).slice(0, 180)
}

function groupOptionLabel(group) {
  const platform = group.platform ? ` · ${group.platform}` : ""
  const rate = formatRateMultiplier(group.rateMultiplier)
  const ratePart = rate ? ` · ${rate}` : ""
  return `#${group.id} · ${group.name}${platform}${ratePart}`.slice(0, 180)
}

function accountFingerprint(auth) {
  const site = meta(auth, "site")
  const email = meta(auth, "loginEmail") || meta(auth, "email")
  const protocol = protocolChoice(meta(auth, "protocol"))
  const ids = savedApiKeys(auth)
    .map((key) => `${key.id}:${key.platform ?? ""}:${key.groupId ?? ""}`)
    .sort().join(",")
  return `${site ?? ""}\n${email ?? ""}\n${protocol}\n${ids}`
}

function authRoutes(auth) {
  const cached = routeCache.get(accountFingerprint(auth))
  if (cached) return cached
  const stored = meta(auth, "modelRoutes")
  return isObject(stored) ? stored : {}
}

function rememberRoutes(auth, routes) {
  if (!isObject(routes) || !Object.keys(routes).length) return
  const fingerprint = accountFingerprint(auth)
  routeCache.delete(fingerprint)
  routeCache.set(fingerprint, routes)
  while (routeCache.size > ROUTE_CACHE_LIMIT) routeCache.delete(routeCache.keys().next().value)
}

function selectBestKey(keys, preferId) {
  const usable = keys.filter((key) => key.usable)
  if (!usable.length) return null
  if (preferId !== undefined) {
    const preferred = usable.find((key) => sameId(key.id, preferId))
    if (preferred) return preferred
  }
  return usable[0]
}

function hasPanelAuth(auth) {
  return nonEmpty(meta(auth, "accessToken")) || nonEmpty(meta(auth, "refreshToken"))
}

function hasId(value) {
  return value !== undefined && value !== null && value !== ""
}

function authIdentity(auth) {
  const site = meta(auth, "site") ?? ""
  const email = meta(auth, "loginEmail") || meta(auth, "email") || ""
  const account = typeof auth?.accountId === "string" ? auth.accountId : ""
  return `${site}\n${email}\n${account}`
}

function secretDigest(value) {
  return nonEmpty(value) ? createHash("sha256").update(value).digest("hex") : ""
}

function keyStateSignature(keys, activeId, activeKey) {
  const normalized = keys
    .filter((key) => key.usable)
    .map((key) => [
      String(key.id), secretDigest(key.key), key.platform ?? "",
      Array.isArray(key.protocols) ? key.protocols.join(",") : "",
      hasId(key.groupId) ? String(key.groupId) : "", key.groupName ?? "",
      typeof key.rateMultiplier === "number" && Number.isFinite(key.rateMultiplier) ? key.rateMultiplier : null,
      key.unlimited === true ? 1 : 0,
      typeof key.remaining === "number" && Number.isFinite(key.remaining) ? key.remaining : 0,
      key.expiresAt ?? null,
    ])
  const active = hasId(activeId) ? String(activeId) : secretDigest(activeKey)
  return JSON.stringify({ keys: normalized, active })
}

function routeKeySignature(keys) {
  return keys
    .filter((key) => key.usable)
    .map((key) => `${String(key.id)}:${secretDigest(key.key)}:${key.platform ?? ""}:${Array.isArray(key.protocols) ? key.protocols.join(",") : ""}:${hasId(key.groupId) ? String(key.groupId) : ""}`)
    .sort().join("\n")
}

function cappedKeys(keys, activeId) {
  const usable = keys.filter((key) => key.usable)
  const ordered = usable.slice().sort((a, b) => {
    const aa = hasId(activeId) && sameId(activeId, a.id) ? 1 : 0
    const bb = hasId(activeId) && sameId(activeId, b.id) ? 1 : 0
    return bb - aa
  })
  return ordered.slice(0, MAX_SAVED_KEYS)
}

const explicitlyUnusable = (key) => ["inactive", "expired", "exhausted"].includes(key.unavailable)

function selectSyncedKey(keys, auth) {
  const usable = keys.filter((key) => key.usable)
  if (!usable.length) return null
  const activeId = meta(auth, "apiKeyId")
  if (hasId(activeId)) {
    const active = usable.find((key) => sameId(key.id, activeId))
    if (active) return active
  }
  const current = typeof auth?.key === "string" ? auth.key.trim() : ""
  if (current) {
    const matching = usable.find((key) => key.key === current)
    if (matching) return matching
  }
  return selectBestKey(usable)
}

function syncedAuth(auth, keys, selected, invalidateRoutes) {
  const source = isObject(auth) ? auth : {}
  const next = { ...source }
  const nested = isObject(source.metadata)
  const target = nested ? { ...source.metadata } : next
  if (nested) next.metadata = target
  target.apiKeys = savedKeyRecords(keys.filter((key) => key.usable), selected?.id)
  if (selected) {
    target.apiKeyId = selected.id
    if (selected.platform) target.apiPlatform = selected.platform
    else delete target.apiPlatform
  } else {
    delete target.apiKeyId
    delete target.apiPlatform
  }
  if (invalidateRoutes) delete target.modelRoutes
  next.key = selected?.key ?? ""
  return next
}

function authSyncChanged(before, after) {
  for (const field of ["apiKeys", "apiKeyId", "apiPlatform", "modelRoutes", "accessToken", "refreshToken", "expiresAt"]) {
    if (JSON.stringify(meta(before, field)) !== JSON.stringify(meta(after, field))) return true
  }
  const beforeKey = typeof before?.key === "string" ? before.key : ""
  const afterKey = typeof after?.key === "string" ? after.key : ""
  return beforeKey !== afterKey
}

function credentialUpdate(auth, source) {
  const next = { ...(isObject(auth) ? auth : {}) }
  const nested = isObject(next.metadata)
  const target = nested ? { ...next.metadata } : next
  if (nested) next.metadata = target
  for (const field of ["accessToken", "refreshToken", "expiresAt"]) {
    const value = meta(source, field)
    if (value === undefined) delete target[field]
    else target[field] = value
  }
  return next
}

function credentialsChanged(before, after) {
  return ["accessToken", "refreshToken", "expiresAt"]
    .some((field) => JSON.stringify(meta(before, field)) !== JSON.stringify(meta(after, field)))
}

async function saveRotatedCredentials(auth, source, save) {
  if (!source) return auth
  const updated = credentialUpdate(auth, source)
  if (credentialsChanged(auth, updated)) {
    try { await save?.(updated) } catch {}
  }
  return updated
}

async function enrichKeysWithGroupRates(auth, keys, opts = {}) {
  const newApi = isNewApiAuth(auth)
  if (opts.enrichGroups !== true && !newApi) return { auth, keys }
  // Some key lists return the multiplier but omit the platform needed for native routing.
  const needsGroup = Array.isArray(keys) && keys.some((key) =>
    key.usable && hasId(key.groupId) && (key.rateMultiplier === undefined || !key.platform || (newApi && !Array.isArray(key.protocols))),
  )
  if (!needsGroup) return { auth, keys }
  let latestAuth = auth
  try {
    const groupsResult = await readAvailableGroups(auth, {
      signal: opts.signal,
      reload: opts.reload,
      async save(updated) {
        latestAuth = updated
        await opts.save?.(updated)
      },
    })
    const byGroup = new Map(groupsResult.groups.map((group) => [String(group.id), group]))
    for (const key of keys) {
      if (!hasId(key.groupId)) continue
      const group = byGroup.get(String(key.groupId))
      if (!group) continue
      if (key.rateMultiplier === undefined && group.rateMultiplier !== undefined) key.rateMultiplier = group.rateMultiplier
      if (!key.groupName && group.name) key.groupName = group.name
      if (!key.platform && group.platform) key.platform = group.platform
      if (!Array.isArray(key.protocols) && Array.isArray(group.protocols) && group.protocols.length) key.protocols = [...group.protocols]
    }
    return { auth: groupsResult.auth ?? latestAuth, keys }
  } catch {
    return { auth: latestAuth, keys }
  }
}

async function runPanelSync(auth, opts) {
  let persistedAuth = auth
  let list
  // Persist single-use refresh-token rotations immediately so concurrent callers
  // or a mid-sync timeout/restart never leave an already-consumed token on disk.
  const persistRotation = async (next) => {
    persistedAuth = await saveRotatedCredentials(persistedAuth, next, opts.save)
  }
  try {
    list = await readKeyList(auth, {
      signal: opts.signal,
      reload: opts.reload,
      save: persistRotation,
    })
  } catch {
    // A failed list read can follow a successful rotation; metadata writes need the new session.
    return { keys: savedApiKeys(persistedAuth), auth: persistedAuth, authoritative: false }
  }
  const keys = Array.isArray(list.keys) ? list.keys : []
  const partial = list.valid !== true || keys.some((key) => !key.usable && !explicitlyUnusable(key))
  if (partial) {
    // Invalid IDs, duplicate IDs, a masked row or any unreadable usable row: the
    // list is not proof of what the account has, so only rotate credentials.
    const kept = await saveRotatedCredentials(persistedAuth, list.auth, opts.save)
    return { keys: savedApiKeys(kept), auth: kept, authoritative: false }
  }
  const enriched = await enrichKeysWithGroupRates(list.auth ?? persistedAuth, keys, {
    signal: opts.signal,
    enrichGroups: opts.enrichGroups,
    reload: opts.reload,
    save: persistRotation,
  })
  const usable = enriched.keys.filter((key) => key.usable)
  const selected = selectSyncedKey(usable, persistedAuth)
  const effective = cappedKeys(usable, selected?.id)
  const invalidateRoutes = routeKeySignature(savedApiKeys(persistedAuth)) !== routeKeySignature(effective)
  const updated = syncedAuth(enriched.auth ?? persistedAuth, effective, selected, invalidateRoutes)
  if (invalidateRoutes) routeCache.delete(accountFingerprint(auth))
  if (authSyncChanged(persistedAuth, updated)) {
    try { await opts.save?.(updated) } catch {}
  }
  // The native copy can use the whole verified list. The plugin model cache stays capped.
  return { keys: effective, liveKeys: usable, auth: updated, authoritative: true, selected }
}

async function syncPanelKeys(auth, opts) {
  const identity = authIdentity(auth)
  const signature = keyStateSignature(savedApiKeys(auth), meta(auth, "apiKeyId"), auth?.key)
  const flights = opts.flights
  const held = flights.get(identity)
  if (held) {
    let result
    try { result = await held.promise } catch {}
    if (result && (held.signature === signature ||
      keyStateSignature(result.keys, result.selected?.id, result.selected?.key) === signature)) {
      return result
    }
  }
  const promise = runPanelSync(auth, opts)
  flights.set(identity, { signature, promise })
  try {
    return await promise
  } finally {
    if (flights.get(identity)?.promise === promise) flights.delete(identity)
  }
}

function resolveRouteKeys(auth, ids) {
  if (!Array.isArray(ids)) return []
  const keys = savedApiKeys(auth)
  const byId = new Map(keys.map((key) => [String(key.id), key]))
  return ids.map((id) => byId.get(String(id))).filter(Boolean)
}

function selectRouteForRequest(auth, apiId, npm, opts = {}) {
  const images = opts?.images === true
  const keys = savedApiKeys(auth)
  if (!keys.length) return { error: errorBody(401, "sub2api_model_key_missing", "Sub2API 模型 Key 缺失，请重新登录") }
  const choice = protocolChoice(meta(auth, "protocol"))
  const routes = authRoutes(auth)
  const route = apiId && own(routes, apiId) && isObject(routes[apiId]) ? routes[apiId] : null
  const parsed = parseNamespacedApiId(apiId)
  const rawModel = parsed ? parsed.raw : route && typeof route.id === "string" ? route.id : apiId
  const imageModel = images || route?.imageOnly === true || isImageOnlyModel(rawModel)
  const relaxForImage = images || (imageModel && (!npm || npm === "@ai-sdk/openai-compatible"))
  if (route) {
    if (!images && npm && route.npm && route.npm !== npm) {
      return { error: errorBody(404, "sub2api_model_protocol_mismatch", "该模型的 API 协议与账户中的分组不匹配") }
    }
    const candidates = resolveRouteKeys(auth, route.keys)
      .filter((key) => !parsed?.strict || (parsed.kind === "g"
        ? sameId(key.groupId, parsed.id)
        : sameId(key.id, parsed.id)))
      .filter((key) => relaxForImage || keyMatchesProtocol(choice, key, npm, rawModel))
    if (candidates.length) return { key: candidates[0], apiId, raw: typeof route.id === "string" ? route.id : apiId }
  }
  if (parsed) {
    let candidates = parsed.kind === "g"
      ? keys.filter((key) => key.groupId !== undefined && sameId(key.groupId, parsed.id))
      : keys.filter((key) => sameId(key.id, parsed.id))
    if (candidates.length || parsed.strict) {
      if (parsed.keyId) {
        // Without a discovered route, another key in this group may serve a different model list.
        candidates = candidates.filter((key) => sameId(key.id, parsed.keyId))
        if (!candidates.length) {
          return { error: errorBody(404, "sub2api_model_key_unavailable", "该模型关联的 Key 已不可用，请刷新模型列表") }
        }
      }
      const matching = !relaxForImage && npm
        ? candidates.filter((key) => keyMatchesProtocol(choice, key, npm, parsed.raw))
        : candidates
      if (matching.length) return { key: matching[0], apiId, raw: parsed.raw }
      return { error: errorBody(404, "sub2api_model_protocol_mismatch", "该模型的 API 协议与账户中的分组不匹配") }
    }
  }
  if (!relaxForImage && npm) {
    const candidates = keys.filter((key) => keyMatchesProtocol(choice, key, npm, rawModel))
    if (candidates.length) return { key: candidates[0], apiId, raw: route && typeof route.id === "string" ? route.id : apiId }
    return { error: errorBody(404, "sub2api_model_protocol_mismatch", "该模型的 API 协议与账户中的分组不匹配") }
  }
  if (relaxForImage) {
    const preferred = keys.find((key) => protocolNpm(choice, key.platform) !== "@ai-sdk/anthropic")
    if (preferred) return { key: preferred, apiId, raw: route && typeof route.id === "string" ? route.id : apiId }
  }
  return { key: keys[0], apiId, raw: apiId }
}

function headerValue(headers, name) {
  if (!headers) return ""
  if (typeof headers.get === "function") return headers.get(name) || ""
  if (Array.isArray(headers)) {
    const target = name.toLowerCase()
    const pair = headers.find((entry) => Array.isArray(entry) && String(entry[0]).toLowerCase() === target)
    return pair ? String(pair[1] ?? "") : ""
  }
  if (isObject(headers)) {
    const target = name.toLowerCase()
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === target) return String(v ?? "")
    }
  }
  return ""
}

function requestContentType(input, init) {
  const fromInit = headerValue(init?.headers, "content-type")
  if (fromInit) return fromInit
  if (input instanceof Request) return input.headers.get("content-type") || ""
  return ""
}

function extractMultipartBoundary(contentType) {
  if (typeof contentType !== "string" || !/multipart\/form-data/i.test(contentType)) return ""
  const match = /;\s*boundary\s*=\s*(?:"([^"]+)"|([^\s;]+))/i.exec(contentType)
  return match ? (match[1] ?? match[2] ?? "").trim() : ""
}

function indexOfBytes(haystack, needle, from = 0) {
  if (!needle.length || from < 0 || from + needle.length > haystack.length) return -1
  outer: for (let i = from; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer
    }
    return i
  }
  return -1
}

function findMultipartModelSpan(bytes, boundary) {
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength || !boundary) return null
  const enc = new TextEncoder()
  const delim = enc.encode(`--${boundary}`)
  const crlf2 = enc.encode("\r\n\r\n")
  const lf2 = enc.encode("\n\n")
  let pos = indexOfBytes(bytes, delim, 0)
  while (pos >= 0) {
    let cursor = pos + delim.length
    if (bytes[cursor] === 0x2d && bytes[cursor + 1] === 0x2d) break
    if (bytes[cursor] === 0x0d && bytes[cursor + 1] === 0x0a) cursor += 2
    else if (bytes[cursor] === 0x0a) cursor += 1
    else break
    let sepLen = 4
    let headerEnd = indexOfBytes(bytes, crlf2, cursor)
    if (headerEnd < 0) {
      headerEnd = indexOfBytes(bytes, lf2, cursor)
      sepLen = 2
    }
    if (headerEnd < 0) break
    const headerText = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(cursor, headerEnd))
    const valueStart = headerEnd + sepLen
    const nextPos = indexOfBytes(bytes, delim, valueStart)
    if (nextPos < 0) break
    let valueEnd = nextPos
    if (valueEnd >= 2 && bytes[valueEnd - 2] === 0x0d && bytes[valueEnd - 1] === 0x0a) valueEnd -= 2
    else if (valueEnd >= 1 && bytes[valueEnd - 1] === 0x0a) valueEnd -= 1
    if (/content-disposition\s*:[^\r\n]*\bname\s*=\s*(?:"model"|'model'|model(?:\s*;|\s*$))/i.test(headerText) &&
        !/\bfilename\s*=/i.test(headerText)) {
      const value = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(valueStart, valueEnd))
      return { start: valueStart, end: valueEnd, value }
    }
    pos = nextPos
  }
  return null
}

async function bodyBytes(body) {
  if (body instanceof Uint8Array) return body
  if (body instanceof ArrayBuffer) return new Uint8Array(body)
  if (typeof body === "string") return new TextEncoder().encode(body)
  if (body && typeof body === "object" && typeof body.arrayBuffer === "function") {
    return new Uint8Array(await body.arrayBuffer())
  }
  return null
}

function bodyText(body) {
  if (typeof body === "string") return body
  if (body instanceof Uint8Array) return new TextDecoder().decode(body)
  if (body instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(body))
  if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) return body.get("model") ? JSON.stringify({ model: body.get("model") }) : undefined
  if (typeof FormData !== "undefined" && body instanceof FormData) {
    const model = body.get("model")
    return typeof model === "string" && model ? JSON.stringify({ model }) : undefined
  }
  if (body && typeof body === "object" && typeof body.text === "function") return body.text()
  return undefined
}

function skipJsonWs(text, pos) {
  while (pos < text.length) {
    const c = text.charCodeAt(pos)
    if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09) pos++
    else break
  }
  return pos
}

function scanJsonStringEnd(text, start) {
  let i = start + 1
  for (;;) {
    const quote = text.indexOf('"', i)
    if (quote < 0) return -1
    let bs = quote - 1
    while (bs > start && text.charCodeAt(bs) === 0x5c) bs--
    if (((quote - 1 - bs) & 1) === 0) return quote + 1
    i = quote + 1
  }
}

function decodeJsonStringSlice(text, start, end) {
  const esc = text.indexOf("\\", start + 1)
  if (esc < 0 || esc >= end - 1) return text.slice(start + 1, end - 1)
  try {
    const parsed = JSON.parse(text.slice(start, end))
    return typeof parsed === "string" ? parsed : undefined
  } catch {
    return undefined
  }
}

function skipJsonValue(text, pos) {
  if (pos >= text.length) return -1
  const c = text.charCodeAt(pos)
  if (c === 0x22) return scanJsonStringEnd(text, pos)
  if (c === 0x7b || c === 0x5b) {
    let depth = 1
    for (let i = pos + 1; i < text.length; i++) {
      const ch = text.charCodeAt(i)
      if (ch === 0x22) {
        const end = scanJsonStringEnd(text, i)
        if (end < 0) return -1
        i = end - 1
      } else if (ch === 0x7b || ch === 0x5b) {
        depth++
      } else if (ch === 0x7d || ch === 0x5d) {
        depth--
        if (depth === 0) return i + 1
      }
    }
    return -1
  }
  let i = pos
  while (i < text.length) {
    const ch = text.charCodeAt(i)
    if (ch === 0x2c || ch === 0x7d || ch === 0x5d || ch === 0x20 || ch === 0x0a || ch === 0x0d || ch === 0x09) break
    i++
  }
  return i > pos ? i : -1
}

function extractTopLevelJsonModel(text) {
  if (typeof text !== "string" || !text) return undefined
  let pos = skipJsonWs(text, 0)
  if (text.charCodeAt(pos) !== 0x7b) return undefined
  pos = skipJsonWs(text, pos + 1)
  while (pos < text.length) {
    if (text.charCodeAt(pos) === 0x7d) return undefined
    if (text.charCodeAt(pos) !== 0x22) return undefined
    const keyEnd = scanJsonStringEnd(text, pos)
    if (keyEnd < 0) return undefined
    const key = decodeJsonStringSlice(text, pos, keyEnd)
    if (key === undefined) return undefined
    pos = skipJsonWs(text, keyEnd)
    if (text.charCodeAt(pos) !== 0x3a) return undefined
    pos = skipJsonWs(text, pos + 1)
    if (key === "model") {
      if (text.charCodeAt(pos) !== 0x22) return undefined
      const valEnd = scanJsonStringEnd(text, pos)
      return valEnd >= 0 ? decodeJsonStringSlice(text, pos, valEnd) : undefined
    }
    pos = skipJsonValue(text, pos)
    if (pos < 0) return undefined
    pos = skipJsonWs(text, pos)
    const sep = text.charCodeAt(pos)
    if (sep === 0x2c) {
      pos = skipJsonWs(text, pos + 1)
      continue
    }
    return undefined
  }
  return undefined
}

async function requestModelId(input, init) {
  const boundary = extractMultipartBoundary(requestContentType(input, init))
  if (boundary) {
    try {
      let bytes = null
      if (init && own(init, "body")) bytes = await bodyBytes(init.body)
      else if (input instanceof Request && input.body) bytes = new Uint8Array(await input.clone().arrayBuffer())
      const span = findMultipartModelSpan(bytes, boundary)
      if (span && typeof span.value === "string" && span.value) return span.value
    } catch {}
    return undefined
  }
  let text
  try {
    if (init && own(init, "body")) text = await bodyText(init.body)
    else if (input instanceof Request && input.body) text = await input.clone().text()
  } catch { return undefined }
  if (typeof text !== "string" || !text) return undefined
  if (text.length > 2 * 1024 * 1024) {
    return extractTopLevelJsonModel(text)
  }
  try {
    const parsed = JSON.parse(text)
    return isObject(parsed) && typeof parsed.model === "string" ? parsed.model : undefined
  } catch { return undefined }
}

async function rewriteModelBody(request, apiId, rawId) {
  if (!apiId || !rawId || apiId === rawId) return request
  const boundary = extractMultipartBoundary(request.headers.get("content-type") || "")
  if (boundary) {
    let bytes
    try { bytes = new Uint8Array(await request.clone().arrayBuffer()) } catch { return request }
    const span = findMultipartModelSpan(bytes, boundary)
    if (!span || span.value !== apiId) return request
    const replacement = new TextEncoder().encode(rawId)
    const next = new Uint8Array(bytes.byteLength - (span.end - span.start) + replacement.byteLength)
    next.set(bytes.subarray(0, span.start), 0)
    next.set(replacement, span.start)
    next.set(bytes.subarray(span.end), span.start + replacement.byteLength)
    const headers = new Headers(request.headers)
    headers.delete("content-length")
    return new Request(request, { body: next, headers })
  }
  let text
  try { text = await request.clone().text() } catch { return request }
  let parsed
  try { parsed = JSON.parse(text) } catch { return request }
  if (!isObject(parsed) || parsed.model !== apiId) return request
  parsed.model = rawId
  const headers = new Headers(request.headers)
  headers.delete("content-length")
  return new Request(request, { body: JSON.stringify(parsed), headers })
}

async function rewriteGeminiRequest(request, site, rawId) {
  const parsed = parseGeminiUrl(request.url)
  if (!parsed) return { error: errorBody(400, "sub2api_model_url_invalid", "模型请求地址无效") }
  const encodedModel = encodeGeminiModelPath(rawId || parsed.modelId)
  if (!encodedModel) return { error: errorBody(400, "sub2api_model_url_invalid", "模型请求地址无效") }
  let currentUrl, betaBase
  try {
    currentUrl = new URL(request.url)
    betaBase = new URL(geminiBase(site))
  } catch {
    return { error: errorBody(400, "sub2api_model_url_invalid", "模型请求地址无效") }
  }
  const targetUrl = new URL(betaBase.href)
  targetUrl.pathname = `${betaBase.pathname}/models/${encodedModel}:${parsed.action}`
  targetUrl.search = currentUrl.search
  if (targetUrl.href === request.url) return request
  const headers = new Headers(request.headers)
  headers.delete("content-length")
  const hasBody = request.method !== "GET" && request.method !== "HEAD" && request.body !== null
  const body = hasBody ? await request.clone().arrayBuffer() : undefined
  return new Request(targetUrl, {
    method: request.method,
    headers,
    body,
    signal: request.signal,
    redirect: "error",
  })
}

function modelRequest(input, init = {}, site, key, opts = {}) {
  const raw = input instanceof Request ? input.url : String(input)
  if (raw.includes("#") || raw.includes("\\") || /%2e/i.test(raw) || /(?:^|[\\/])\.\.?(?:[\\/]|$)/.test(raw)) {
    return { error: errorBody(400, "sub2api_model_url_invalid", "模型请求地址无效") }
  }
  let url, base, betaBase
  try {
    url = new URL(raw)
    base = new URL(apiBase(site))
    betaBase = new URL(geminiBase(site))
  } catch {
    return { error: errorBody(400, "sub2api_model_url_invalid", "模型请求地址无效") }
  }
  if (url.username || url.password || url.hash) return { error: errorBody(400, "sub2api_model_url_invalid", "模型请求地址无效") }
  const inV1 = url.origin === base.origin && (url.pathname === base.pathname || url.pathname.startsWith(base.pathname + "/"))
  const inV1Beta = url.origin === betaBase.origin && (url.pathname === betaBase.pathname || url.pathname.startsWith(betaBase.pathname + "/"))
  const allowBeta = opts?.gemini === true || url.pathname === betaBase.pathname + "/models" || GEMINI_ACTION_PATH.test(url.pathname)
  if (!inV1 && !(inV1Beta && allowBeta)) {
    return { error: badTarget() }
  }
  let request
  try {
    request = input instanceof Request
      ? (Object.keys(init).length ? new Request(input, init) : new Request(input))
      : new Request(url, init)
    const headers = new Headers(request.headers)
    for (const name of ["cookie", "authorization", "x-api-key", "x-goog-api-key", "api-key", "proxy-authorization"]) headers.delete(name)
    if (opts?.gemini === true) headers.set("x-goog-api-key", key)
    else headers.set("authorization", `Bearer ${key}`)
    request = new Request(request, { headers, redirect: "error" })
  } catch {
    return { error: errorBody(400, "sub2api_model_request_invalid", "模型请求构造失败") }
  }
  return { request }
}

async function runModelRequest({ input, init, site, auth }) {
  const images = isImagesUrl(input)
  const npm = images ? undefined : protocolFromUrl(input)
  const gemini = npm === "@ai-sdk/google"
  const apiId = gemini ? parseGeminiUrl(input)?.modelId : await requestModelId(input, init)
  const selected = selectRouteForRequest(auth, apiId, npm, { images })
  if (selected.error) return selected.error
  const built = modelRequest(input, init, site, selected.key.key, { gemini })
  if (built.error) return built.error
  let request = built.request
  try {
    request = gemini
      ? await rewriteGeminiRequest(request, site, selected.raw)
      : await rewriteModelBody(request, selected.apiId, selected.raw)
  } catch {
    return errorBody(400, "sub2api_model_request_invalid", "模型请求构造失败")
  }
  if (request?.error) return request.error
  try {
    return await fetch(request)
  } catch (error) {
    if (request.signal?.aborted || error?.name === "AbortError") throw error
    return errorBody(502, "sub2api_model_upstream_error", "请求 Sub2API 模型接口失败")
  }
}

function describeModelListErrors(errors) {
  const list = Array.isArray(errors) ? errors.filter((error) => error instanceof ApiError) : []
  if (!list.length) return ""
  const statuses = [...new Set(list.map((error) => error.status).filter((status) => Number.isInteger(status) && status >= 400))]
    .sort((a, b) => a - b)
  const statusTag = statuses.length ? `（HTTP ${statuses.join(" / ")}）` : ""
  if (list.some((error) => error.reason === "insufficient_balance")) return `账户余额不足${statusTag}`
  if (list.some((error) => error.status === 401 || error.reason === "credentials" || error.reason === "unauthorized")) {
    return `API Key 无效或已过期${statusTag || "（HTTP 401）"}`
  }
  const has403 = list.some((error) => error.status === 403 || error.reason === "forbidden")
  const has429 = list.some((error) => error.status === 429 || error.reason === "rate_limit")
  if (has403 && has429) return `访问被拒绝或请求受限${statusTag}`
  if (has403) return `访问被拒绝${statusTag || "（HTTP 403）"}`
  if (has429) return `请求受限或触发限流${statusTag || "（HTTP 429）"}`
  if (list.some((error) => error.status === 404 || error.status === 405 || error.reason === "unsupported")) {
    return `站点不支持 /v1/models${statusTag}`
  }
  if (list.some((error) => error.code === "timeout")) return "请求超时"
  if (list.some((error) => error.code === "network")) return "网络连接失败"
  if (list.some((error) => error.code === "redirect")) return "站点发生意外重定向"
  if (list.some((error) => (Number.isInteger(error.status) && error.status >= 500) || error.reason === "server_error")) {
    return `服务端错误${statusTag}`
  }
  if (list.some((error) => error.code === "invalid_response")) return "返回格式无效"
  if (statusTag) return `服务端拒绝请求${statusTag}`
  return ""
}

async function fetchModelListForKey(site, key, { signal, timeoutMs = 8_000, preferGemini = false } = {}) {
  let firstError = null
  try {
    const items = await request(site, "/v1/models", {
      token: key.key, format: "openai", signal, timeoutMs,
    })
    if (Array.isArray(items) && items.length) return items
    if (!preferGemini && !isGeminiPlatform(key.platform)) return Array.isArray(items) ? items : []
  } catch (error) {
    if (signal?.aborted) throw error
    if (!preferGemini && !isGeminiPlatform(key.platform)) throw error
    firstError = error
  }
  try {
    const items = await request(site, "/v1beta/models", {
      token: key.key, format: "gemini", signal, timeoutMs,
    })
    return Array.isArray(items) ? items : []
  } catch (error) {
    if (signal?.aborted) throw error
    // A relay can support only Gemini. Report a failing Gemini page once the OpenAI endpoint was ruled out.
    if (firstError && firstError.status !== 404 && firstError.status !== 405) throw firstError
    throw error
  }
}

async function discoverModelSources(site, keys, protocol, opts = {}) {
  const usable = keys.filter((key) => key.usable).slice(0, MAX_SAVED_KEYS)
  const timeout = typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(15_000) : undefined
  const signal = timeout && opts.signal ? AbortSignal.any([opts.signal, timeout]) : opts.signal ?? timeout
  const filterItems = typeof opts.filterItems === "function" ? opts.filterItems : null
  const sources = []
  let index = 0
  const worker = async () => {
    for (;;) {
      const current = index++
      if (current >= usable.length) return
      const key = usable[current]
      try {
        const rawItems = await fetchModelListForKey(site, key, {
          signal, timeoutMs: 8_000, preferGemini: protocol === "gemini",
        })
        const items = filterItems ? rawItems.filter(filterItems) : rawItems
        if (filterItems && !items.length) continue
        sources.push({
          items,
          npm: protocolNpm(protocol, key.platform),
          resolveNpm: (item, raw) => protocolNpm(protocol, key.platform, item?.id, raw),
          keyId: key.id,
          ...(key.groupId !== undefined ? { groupId: key.groupId } : {}),
          ...(key.groupName ? { groupName: key.groupName } : {}),
          ...(key.rateMultiplier !== undefined ? { rateMultiplier: key.rateMultiplier } : {}),
        })
      } catch (error) {
        if (opts.signal?.aborted) throw error
        if (Array.isArray(opts.errors)) opts.errors.push(error)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, usable.length) }, worker))
  return sources
}

async function buildModelRoutes(site, keys, protocol, opts = {}) {
  if (keys.filter((key) => key.usable).length < 2) return {}
  try {
    const sources = await discoverModelSources(site, keys, protocol, opts)
    if (!sources.length) return {}
    return catalogFromSources(sources, {
      apiUrl: apiBase(site),
      apiUrlForNpm: (npm) => apiUrlForProtocol(site, npm),
    }).routes
  } catch {
    return {}
  }
}

function autoSiteMetaEnabled(input, options) {
  if (isObject(options) && typeof options.autoIcon === "boolean") return options.autoIcon
  return Boolean(input?.magpie)
}

function formatAccountLabel(rawEmail, site, siteName) {
  const name = cleanSiteName(siteName)
  if (name) return `${rawEmail} · ${name} · ${site}`
  return `${rawEmail} · ${site}`
}

function extractRawEmail(auth, site) {
  const loginEmail = meta(auth, "loginEmail")
  if (nonEmpty(loginEmail)) return loginEmail
  const email = meta(auth, "email")
  if (!nonEmpty(email)) return ""
  const suffix = ` · ${site}`
  if (email.endsWith(suffix)) {
    const head = email.slice(0, -suffix.length)
    const split = head.indexOf(" · ")
    return split > 0 ? head.slice(0, split) : head
  }
  return email
}

function readJsonObjectBestEffort(filePath) {
  try {
    const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "")
    const parsed = JSON.parse(raw)
    return isObject(parsed) ? parsed : null
  } catch {
    return null
  }
}

function readCachedSiteMeta(dir, site) {
  if (!nonEmpty(site)) return { icon: "", siteName: "", stale: true }
  let canonical
  try { canonical = normalizeSite(site) } catch { return { icon: "", siteName: "", stale: true } }
  const now = Date.now()
  const mem = siteMetaCache.get(canonical)
  if (mem) {
    return {
      icon: mem.icon || "",
      siteName: mem.siteName || "",
      stale: now - mem.at >= SITE_META_CACHE_TTL || (!mem.fetched && (!mem.icon || !mem.siteName)),
    }
  }
  if (!nonEmpty(dir)) return { icon: "", siteName: "", stale: true }

  const disk = readJsonObjectBestEffort(path.join(dir, SITE_META_FILE))
  const entry = disk && isObject(disk[canonical]) ? disk[canonical] : null
  if (entry) {
    const icon = validateIconValue(entry.icon)
    const siteName = cleanSiteName(entry.siteName)
    const at = typeof entry.at === "number" && Number.isFinite(entry.at) ? entry.at : 0
    if (icon || siteName) {
      const complete = Boolean(icon && siteName)
      siteMetaCache.set(canonical, { icon, siteName, at, fetched: complete })
      while (siteMetaCache.size > SITE_META_CACHE_LIMIT) siteMetaCache.delete(siteMetaCache.keys().next().value)
      return { icon, siteName, stale: !complete || now - at >= SITE_META_DISK_TTL }
    }
  }

  // Warm seed from already signed-in accounts in plugin-auth.json (0ms, avoids cold network fetch after plugin updates)
  const auths = readJsonObjectBestEffort(path.join(dir, "plugin-auth.json"))
  if (auths) {
    let bestIcon = ""
    let bestName = ""
    for (const auth of Object.values(auths)) {
      if (!isObject(auth)) continue
      const authSite = meta(auth, "site")
      if (!nonEmpty(authSite)) continue
      let normalized
      try { normalized = normalizeSite(authSite) } catch { continue }
      if (normalized !== canonical) continue
      bestIcon ||= validateIconValue(meta(auth, "siteIcon"))
      bestName ||= cleanSiteName(meta(auth, "siteName"))
      if (bestIcon && bestName) break
    }
    if (bestIcon || bestName) {
      const complete = Boolean(bestIcon && bestName)
      siteMetaCache.set(canonical, { icon: bestIcon, siteName: bestName, at: now, fetched: complete })
      while (siteMetaCache.size > SITE_META_CACHE_LIMIT) siteMetaCache.delete(siteMetaCache.keys().next().value)
      return { icon: bestIcon, siteName: bestName, stale: !complete }
    }
  }
  return { icon: "", siteName: "", stale: true }
}

function persistSiteMeta(dir, canonical, { icon = "", siteName = "" } = {}) {
  if (!nonEmpty(dir) || !nonEmpty(canonical)) return
  const compactIcon = compactPersistedIcon(icon)
  const cleanName = cleanSiteName(siteName)
  if (!compactIcon && !cleanName) return
  const filePath = path.join(dir, SITE_META_FILE)
  try {
    const existing = readJsonObjectBestEffort(filePath) ?? {}
    const next = { ...existing }
    next[canonical] = {
      ...(cleanName ? { siteName: cleanName } : {}),
      ...(compactIcon ? { icon: compactIcon } : {}),
      at: Date.now(),
    }
    const keys = Object.keys(next)
    if (keys.length > SITE_META_CACHE_LIMIT) {
      keys.sort((a, b) => (Number(next[a]?.at) || 0) - (Number(next[b]?.at) || 0))
      for (const oldKey of keys.slice(0, keys.length - SITE_META_CACHE_LIMIT)) delete next[oldKey]
    }
    const tmp = `${filePath}.${process.pid}-${randomBytes(4).toString("hex")}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(next), { mode: 0o600 })
    try {
      fs.renameSync(tmp, filePath)
    } catch {
      fs.rmSync(tmp, { force: true })
    }
  } catch {}
}

async function ensureSiteMeta(site, { signal, enabled = false, dir = "" } = {}) {
  if (!enabled || !nonEmpty(site)) return { icon: "", siteName: "" }
  let canonical
  try { canonical = normalizeSite(site) } catch { return { icon: "", siteName: "" } }
  const now = Date.now()
  const cached = siteMetaCache.get(canonical)
  if (cached && now - cached.at < SITE_META_CACHE_TTL && (cached.fetched || (cached.icon && cached.siteName))) {
    return { icon: cached.icon, siteName: cached.siteName }
  }
  const inFlight = siteMetaFlights.get(canonical)
  if (inFlight) {
    const found = await inFlight
    if (dir) persistSiteMeta(dir, canonical, found)
    return found
  }
  const task = (async () => {
    const found = await discoverSiteIcon(canonical, { signal })
    const merged = {
      icon: found.icon || cached?.icon || "",
      siteName: found.siteName || cached?.siteName || "",
    }
    const savedAt = Date.now()
    if (merged.icon || merged.siteName || !signal?.aborted) {
      siteMetaCache.delete(canonical)
      siteMetaCache.set(canonical, {
        icon: merged.icon,
        siteName: merged.siteName,
        at: savedAt,
        fetched: Boolean(merged.icon && merged.siteName) || !signal?.aborted,
      })
      while (siteMetaCache.size > SITE_META_CACHE_LIMIT) siteMetaCache.delete(siteMetaCache.keys().next().value)
    }
    if (dir) persistSiteMeta(dir, canonical, merged)
    return merged
  })()
  siteMetaFlights.set(canonical, task)
  try {
    return await task
  } finally {
    if (siteMetaFlights.get(canonical) === task) siteMetaFlights.delete(canonical)
  }
}

function mergeSiteMeta(auth, site, { icon = "", siteName = "" } = {}) {
  const persistedIcon = compactPersistedIcon(icon)
  const cleanName = cleanSiteName(siteName)
  if (!persistedIcon && !cleanName) return { auth, changed: false }
  const source = isObject(auth) ? auth : {}
  const next = { ...source }
  const nested = isObject(source.metadata)
  const target = nested ? { ...source.metadata } : next
  if (nested) next.metadata = target
  let changed = false
  if (persistedIcon && target.siteIcon !== persistedIcon) {
    target.siteIcon = persistedIcon
    changed = true
  }
  if (cleanName && target.siteName !== cleanName) {
    target.siteName = cleanName
    changed = true
  }
  if (cleanName) {
    const rawEmail = extractRawEmail(source, site)
    if (rawEmail) {
      if (!nonEmpty(target.loginEmail)) {
        target.loginEmail = rawEmail
        changed = true
      }
      const nextEmail = formatAccountLabel(rawEmail, site, cleanName)
      if (target.email !== nextEmail) {
        target.email = nextEmail
        changed = true
      }
    }
  }
  return { auth: changed ? next : auth, changed }
}

function successResult(auth, keys, selected, { protocol, routes, siteIcon, siteName } = {}) {
  const usable = keys.filter((key) => key.usable)
  const rawEmail = auth?.metadata?.email ?? auth?.email
  const identitySite = auth?.metadata?.site ?? auth?.site
  const persistedIcon = compactPersistedIcon(siteIcon)
  const cleanName = cleanSiteName(siteName)
  const metadata = {
    ...(isObject(auth?.metadata) ? auth.metadata : {}),
    email: formatAccountLabel(rawEmail, identitySite, cleanName),
    loginEmail: rawEmail,
    protocol,
    apiKeyId: selected.id,
    ...(selected.platform ? { apiPlatform: selected.platform } : {}),
    apiKeys: savedKeyRecords(usable, selected.id),
    ...(isObject(routes) && Object.keys(routes).length ? { modelRoutes: routes } : {}),
    ...(persistedIcon ? { siteIcon: persistedIcon } : {}),
    ...(cleanName ? { siteName: cleanName } : {}),
  }
  if (!selected.platform) delete metadata.apiPlatform
  auth.key = selected.key
  auth.metadata = metadata
  return { type: "success", key: selected.key, metadata }
}

async function authorizeUse(site, auth, protocol, opts) {
  const list = await readKeyList(auth, opts)
  const enriched = await enrichKeysWithGroupRates(list.auth, list.keys, opts)
  const selected = selectBestKey(enriched.keys)
  if (!selected) throw new ApiError("no_valid_key", "No usable Sub2API model API key was found; create or enable one on the site and try again.", { reason: "no_valid_key" })
  const routes = await buildModelRoutes(site, enriched.keys, protocol, opts)
  return successResult(enriched.auth, enriched.keys, selected, { protocol, routes })
}

function normalizedKeyLabel(name) {
  return String(name ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\b(?:sk|rk|pk|AIza|ghp_|github_pat_|xox[baprs]-)[A-Za-z0-9._-]{6,}/gi, "***")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
}

function createdKey(keys, beforeIds, name, groupId) {
  const added = keys.filter((key) => !beforeIds.has(String(key.id)))
  const truncated = normalizedKeyLabel(name)
  const matching = added.filter((key) => (key.name === name || key.name === truncated) &&
    (groupId === undefined || (key.groupId !== undefined && sameId(key.groupId, groupId))))
  if (matching.length === 1) return matching[0]
  if (added.length === 1 && groupId !== undefined && added[0].groupId !== undefined && sameId(added[0].groupId, groupId)) {
    return added[0]
  }
  return null
}

async function authorizeAdd(site, auth, inputs, protocol, opts) {
  if (inputs?.groupId === undefined || inputs?.groupId === null || !nonEmpty(inputs?.keyName)) {
    throw new ApiError("interactive_required", "Interactive group and key-name questions are required for adding a key.", { reason: "interactive_required" })
  }
  const current = await readKeyList(auth, opts)
  let groupsResult
  try { groupsResult = await readAvailableGroups(current.auth, opts); } catch (error) { throw error; }
  const groupId = String(inputs.groupId)
  const group = groupsResult.groups.find((item) => sameId(item.id, groupId))
  if (!group) throw new ApiError("group_unavailable", "The selected Sub2API group is no longer available.", { reason: "group_unavailable" })
  const beforeIds = new Set(current.keys.map((key) => String(key.id)))
  let latestAuth = groupsResult.auth
  let after, created
  try {
    const createOpts = {
      ...opts,
      async save(updated) {
        latestAuth = updated
        await opts.save?.(updated)
      },
    }
    const result = await createApiKey(groupsResult.auth, { name: inputs.keyName, groupId: group.id }, createOpts)
    latestAuth = result.auth
    after = await readKeyList(result.auth, opts)
    created = createdKey(after.keys, beforeIds, result.name, group.id)
  } catch (error) {
    if (!isAmbiguousMutation(error)) throw error
    try { after = await readKeyList(latestAuth, opts) } catch { after = null }
    created = after ? createdKey(after.keys, beforeIds, String(inputs.keyName).trim(), group.id) : null
    if (!created) throw new ApiError("key_create_ambiguous", "The API key may have been created, but the result could not be confirmed; refresh the site before retrying.", { status: error?.status, reason: "key_create_ambiguous" })
  }
  if (!created) throw new ApiError("key_create_missing", "The new API key was not found in the account key list.", { reason: "key_create_missing" })
  for (const key of after.keys) {
    if (key.groupId !== undefined && sameId(key.groupId, group.id)) {
      if (!key.platform && group.platform) key.platform = group.platform
      if (!key.groupName && group.name) key.groupName = group.name
      if (key.rateMultiplier === undefined && group.rateMultiplier !== undefined) key.rateMultiplier = group.rateMultiplier
    }
  }
  const selected = selectBestKey(after.keys, created.id) || selectBestKey(after.keys)
  if (!selected) throw new ApiError("no_valid_key", "The new key is not usable yet; enable it on the site and try again.", { reason: "no_valid_key" })
  const routes = await buildModelRoutes(site, after.keys, protocol, opts)
  return successResult(after.auth, after.keys, selected, { protocol, routes })
}

async function authorizeDelete(site, auth, inputs, protocol, opts) {
  if (inputs?.deleteConfirm !== "yes") {
    throw new ApiError("delete_not_confirmed", "API key deletion was not confirmed.", { reason: "delete_not_confirmed" })
  }
  if (inputs?.deleteKeyId === undefined || inputs?.deleteKeyId === null || !nonEmpty(String(inputs.deleteKeyId))) {
    throw new ApiError("interactive_required", "An interactive API-key selection is required for deleting a key.", { reason: "interactive_required" })
  }
  const current = await readKeyList(auth, opts)
  const target = current.keys.find((key) => sameId(key.id, inputs.deleteKeyId))
  if (!target) throw new ApiError("key_missing", "The selected API key is no longer in the account key list.", { reason: "key_missing" })
  if (!selectableKeyId(target.id)) throw new ApiError("invalid_key_id", "The selected API key cannot be deleted safely.", { reason: "invalid_key_id" })
  const remaining = current.keys.filter((key) => !sameId(key.id, target.id) && key.usable)
  if (!remaining.length) {
    throw new ApiError("last_key", "Deleting this key would leave no usable model key; add another key first.", { reason: "last_key" })
  }
  let latestAuth = current.auth
  let after
  try {
    const deleteOpts = {
      ...opts,
      async save(updated) {
        latestAuth = updated
        await opts.save?.(updated)
      },
    }
    const result = await deleteApiKey(current.auth, target.id, deleteOpts)
    latestAuth = result.auth
    after = await readKeyList(result.auth, opts)
  } catch (error) {
    if (!isAmbiguousMutation(error) && !(error instanceof ApiError && error.status === 404)) throw error
    try { after = await readKeyList(latestAuth, opts) } catch { after = null }
    if (!after || after.keys.some((key) => sameId(key.id, target.id))) {
      throw new ApiError("key_delete_ambiguous", "The API key may not have been deleted; refresh the site before retrying.", { status: error?.status, reason: "key_delete_ambiguous" })
    }
  }
  if (after.keys.some((key) => sameId(key.id, target.id))) {
    throw new ApiError("key_delete_ambiguous", "The API key is still present after deletion.", { reason: "key_delete_ambiguous" })
  }
  const selected = selectBestKey(after.keys)
  if (!selected) throw new ApiError("no_valid_key", "No usable Sub2API model API key remains.", { reason: "no_valid_key" })
  const routes = await buildModelRoutes(site, after.keys, protocol, opts)
  return successResult(after.auth, after.keys, selected, { protocol, routes })
}

async function listsForAsk(authLoader) {
  const auth = await authLoader()
  let keys, groups, keyError, groupError, current = auth
  try {
    const result = await readKeyList(current)
    keys = result.keys
    current = result.auth
  } catch (error) { keyError = error }
  try {
    const result = await readAvailableGroups(current)
    groups = result.groups
  } catch (error) { groupError = error }
  return { keys, groups, keyError, groupError }
}

async function askOperationFollowUp(answers, authLoader) {
  const operation = operationChoice(answers.operation)
  if (operation === "use") return null
  try {
    if (operation === "add") {
      if (answers.groupId === undefined || answers.groupId === null || !nonEmpty(String(answers.groupId))) {
        const { groups, groupError } = await listsForAsk(authLoader)
        if (groupError) throw groupError
        if (!groups?.length) throw new ApiError("no_group", "This account has no available Sub2API groups.", { reason: "no_group" })
        return {
          type: "select", key: "groupId", message: "选择新 API Key 所属分组",
          options: groups.map((group) => ({ label: groupOptionLabel(group), value: String(group.id) })),
        }
      }
      if (!nonEmpty(answers.keyName)) {
        return {
          type: "text", key: "keyName", message: "新 API Key 名称（仅用于区分，不会显示 Key 明文）",
          placeholder: "magpie",
          validate: (value) => {
            const text = String(value ?? "").trim()
            if (!text || text.length > 120) return "请输入 1–120 个字符的名称"
            if (/[\u0000-\u001f\u007f]/.test(text)) return "名称不能包含控制字符"
            return undefined
          },
        }
      }
      return null
    }
    if (operation === "delete") {
      if (answers.deleteKeyId === undefined || answers.deleteKeyId === null || !nonEmpty(String(answers.deleteKeyId))) {
        const { keys, keyError } = await listsForAsk(authLoader)
        if (keyError) throw keyError
        const selectable = (keys ?? []).filter((key) => selectableKeyId(key.id))
        if (!selectable.length) throw new ApiError("no_key", "This account has no API keys that can be deleted here.", { reason: "no_key" })
        return {
          type: "select", key: "deleteKeyId", message: "选择要删除的 API Key（只显示名称、分组和编号，不显示 Key 明文）",
          options: selectable.map((key) => ({ label: keyOptionLabel(key), value: String(key.id) })),
        }
      }
      if (answers.deleteConfirm !== "yes" && answers.deleteConfirm !== "no") {
        return {
          type: "select", key: "deleteConfirm",
          message: "确认删除？这会在 Sub2API 站点上立即删除该 API Key，可能影响使用同一 Key 的其他应用。",
          options: DELETE_CONFIRM_OPTIONS,
        }
      }
      return null
    }
  } catch (error) {
    throw askMessage(error)
  }
  return null
}

const SITE_PROMPT = {
  type: "text", key: "site", message: "Sub2API 站点地址（根地址，不含 /api/v1 或 /v1）",
  placeholder: "https://sub2api.example.com",
  validate(value) {
    try { normalizeSite(value); return undefined } catch { return "请输入有效的 HTTPS 站点根地址（本机回环测试可使用 HTTP）" }
  },
}
const OPERATION_PROMPT = {
  type: "select", key: "operation",
  message: "API Key 操作（use 保持现有行为；add/delete 会重新登录并替换该账户的插件凭据）",
  options: OPERATION_OPTIONS,
}
const PROTOCOL_PROMPT = {
  type: "select", key: "protocol",
  message: "模型接口协议（auto：Anthropic→Messages，OpenAI/Grok→Responses，Gemini→Gemini 原生，Antigravity 按模型分流，其他→Chat）",
  options: PROTOCOL_OPTIONS,
}
const PROMPTS = [
  SITE_PROMPT,
  {
    type: "text", key: "email", message: "Sub2API 登录邮箱",
    validate: (value) => String(value ?? "").includes("@") ? undefined : "请输入登录邮箱",
  },
  {
    type: "password", key: "password", message: "Sub2API 登录密码（仅用于站点登录，不会发送给模型接口）",
    validate: (value) => String(value ?? "") ? undefined : "请输入登录密码",
  },
  OPERATION_PROMPT,
  PROTOCOL_PROMPT,
]
const PROMPT_BY_KEY = Object.fromEntries(PROMPTS.map((prompt) => [prompt.key, prompt]))

const TOKEN_PROMPT = {
  type: "password", key: "token",
  message: "浏览器登录令牌 JSON（在网页登录后，F12 控制台运行 (()=>{const a=localStorage.getItem('auth_token'),r=localStorage.getItem('refresh_token');if(!a||!r){console.warn('未找到登录令牌，请先登录站点后再运行');return}const s=JSON.stringify({auth_token:a,refresh_token:r});['auth_token','refresh_token','token_expires_at','auth_user'].forEach(k=>localStorage.removeItem(k));console.info('已清除当前浏览器的本地登录态，避免与 Magpie 共用一次性 Refresh Token 导致会话过期。这不会撤销刚导出的令牌，也不影响 Magpie 使用；后续如需在网页使用，重新登录即可创建独立会话。');return s})() 并复制输出结果，前后带单引号也可直接粘贴）",
  placeholder: '{"auth_token":"...","refresh_token":"..."}',
  validate(value) {
    try { parseBrowserTokenInput(value); return undefined } catch { return "请粘贴同时包含 auth_token 和 refresh_token 的 JSON（不支持仅输入单个 auth_token）" }
  },
}
const TOKEN_PROMPTS = [
  SITE_PROMPT,
  TOKEN_PROMPT,
  OPERATION_PROMPT,
  PROTOCOL_PROMPT,
]
const NEWAPI_TOKEN_PROMPT = {
  type: "password", key: "token",
  message: "New API 访问令牌（在 New API 个人设置中生成并复制 nap_... 令牌；旧版令牌可粘贴含 access_token 与 user_id 的 JSON）",
  placeholder: "nap_...",
  validate(value) {
    try { parseNewApiTokenInput(value); return undefined } catch { return "请输入有效的 New API 访问令牌（如 nap_...）" }
  },
}
const NEWAPI_TOKEN_PROMPTS = [
  SITE_PROMPT,
  NEWAPI_TOKEN_PROMPT,
  OPERATION_PROMPT,
  PROTOCOL_PROMPT,
]

function cleanProviderName(value, fallback = LABEL) {
  if (typeof value !== "string") return fallback
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60)
  return cleaned || fallback
}

function normalizePinnedSite(value) {
  if (typeof value !== "string" || !value.trim()) return ""
  try { return normalizeSite(value) } catch { return "" }
}

function normalizeProviderId(raw, fallbackIndex, used, { allowDefault = false } = {}) {
  let slug = typeof raw === "string"
    ? raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/-+/g, "-").replace(/^[-_]+|[-_]+$/g, "")
    : ""
  if (slug === ID) {
    if (allowDefault && !used.has(ID)) {
      used.add(ID)
      return ID
    }
    slug = ""
  }
  if (slug.startsWith(`${ID}-`)) slug = slug.slice(ID.length + 1)
  if (!slug || !/^[a-z0-9]/.test(slug)) slug = `site-${fallbackIndex}`
  const base = `${ID}-${slug}`.slice(0, 48).replace(/[-_]+$/, "") || `${ID}-site-${fallbackIndex}`
  let candidate = base
  for (let n = 2; used.has(candidate); n++) {
    const suffix = `-${n}`
    candidate = `${base.slice(0, 48 - suffix.length)}${suffix}`
  }
  used.add(candidate)
  return candidate
}

/** Read the scheduled sync switch, including settings saved before it had its own dialog. */
function configuredAutoSync(options) {
  if (typeof options?.autoSyncKeys === "boolean") return options.autoSyncKeys
  const previous = options?.nativeDefaults?.autoSyncKeys
  return typeof previous === "boolean" ? previous : undefined
}

function parseSiteSlotEntry(entry, index, used, { allowDefault = false } = {}) {
  if (!isObject(entry)) return null
  const site = normalizePinnedSite(entry.site)
  const rawId = typeof entry.id === "string" ? entry.id.trim() : ""
  const rawName = typeof entry.name === "string" ? entry.name.trim() : ""
  if (!site && !rawId && !rawName) return null
  let host = ""
  if (site) {
    try { host = new URL(site).host } catch {}
  }
  const id = normalizeProviderId(rawId || rawName || host, index, used, { allowDefault })
  const name = cleanProviderName(rawName, host || `${LABEL} #${index}`)
  const icon = validateIconValue(entry.icon)
  const autoIcon = typeof entry.autoIcon === "boolean" ? entry.autoIcon : undefined
  const autoSyncKeys = configuredAutoSync(entry)
  const nativeDefaults = sanitizeNativeConfig(entry.nativeDefaults)
  return {
    id, name, explicitName: Boolean(rawName), site, icon, autoIcon,
    ...(autoSyncKeys !== undefined ? { autoSyncKeys } : {}),
    ...(entry.disabled === true ? { disabled: true } : {}),
    ...(Object.keys(nativeDefaults).length ? { nativeDefaults } : {}),
  }
}

function resolveProviderSlots(options) {
  const opts = isObject(options) ? options : {}
  const topName = typeof opts.name === "string" ? opts.name.trim() : ""
  const topSite = normalizePinnedSite(opts.site)
  const topIcon = validateIconValue(opts.icon)
  const hasTopOverride = Boolean(topName || topSite || topIcon)
  const rawSites = Array.isArray(opts.sites) ? opts.sites : []
  const maxSlots = MAX_EXTRA_SITES + 1
  const used = new Set()
  const slots = []

  if (hasTopOverride || rawSites.length === 0) {
    used.add(ID)
    let topHost = ""
    if (topSite) {
      try { topHost = new URL(topSite).host } catch {}
    }
    slots.push({
      id: ID,
      name: cleanProviderName(topName, topHost || LABEL),
      explicitName: Boolean(topName),
      site: topSite,
      icon: topIcon,
      autoIcon: typeof opts.autoIcon === "boolean" ? opts.autoIcon : undefined,
      ...(opts.disabled === true ? { disabled: true } : {}),
    })
  }

  for (const entry of rawSites) {
    if (slots.length >= maxSlots) break
    const slot = parseSiteSlotEntry(entry, slots.length + 1, used, { allowDefault: !hasTopOverride })
    if (slot) slots.push(slot)
  }

  if (!slots.length) {
    slots.push({
      id: ID,
      name: LABEL,
      explicitName: false,
      site: "",
      icon: "",
      autoIcon: typeof opts.autoIcon === "boolean" ? opts.autoIcon : undefined,
    })
  }
  return slots
}

function normalizeSiteSlots(options) {
  return resolveProviderSlots(options).slice(1)
}

async function createSub2APIProvider(input, options, slotConfig = null) {
  const providerId = slotConfig?.id || ID
  const explicitName = slotConfig ? slotConfig.explicitName === true : Boolean(typeof options?.name === "string" && options.name.trim())
  let providerName = cleanProviderName(slotConfig ? slotConfig.name : options?.name, LABEL)
  const pinnedSite = slotConfig ? slotConfig.site : normalizePinnedSite(options?.site)
  const explicitIcon = validateIconValue(slotConfig?.icon || options?.icon)
  const syncFlights = new Map()
  const siteMetaAuto = typeof slotConfig?.autoIcon === "boolean"
    ? slotConfig.autoIcon
    : autoSiteMetaEnabled(input, options)
  let discoveredIcon = explicitIcon || ""

  if (pinnedSite && siteMetaAuto && (!explicitName || !explicitIcon)) {
    const cached = readCachedSiteMeta(input?.directory, pinnedSite)
    if (!explicitName && cached.siteName) providerName = cleanProviderName(cached.siteName, providerName)
    if (!explicitIcon && cached.icon) discoveredIcon = cached.icon

    if (!explicitName && !cached.siteName) {
      // Only block boot for brand-new sites that have neither an explicit name nor a local cached name.
      const bootSignal = typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(SITE_META_BOOT_TIMEOUT) : undefined
      const found = await ensureSiteMeta(pinnedSite, { signal: bootSignal, enabled: true, dir: input?.directory })
      if (found.siteName) providerName = cleanProviderName(found.siteName, providerName)
      if (!explicitIcon && found.icon) discoveredIcon = found.icon
    } else if (nonEmpty(input?.directory) && ((!explicitIcon && !cached.icon) || cached.stale)) {
      // Refresh icon/metadata asynchronously in the background so host startup stays instant.
      const bgSignal = typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(3_500) : undefined
      void ensureSiteMeta(pinnedSite, { signal: bgSignal, enabled: true, dir: input.directory }).then((found) => {
        if (!explicitName && found.siteName) providerName = cleanProviderName(found.siteName, providerName)
        if (!explicitIcon && found.icon) discoveredIcon = found.icon
      }).catch(() => {})
    }
  }

  const accountPrompts = pinnedSite ? PROMPTS.filter((prompt) => prompt.key !== "site") : PROMPTS
  const tokenPrompts = pinnedSite ? TOKEN_PROMPTS.filter((prompt) => prompt.key !== "site") : TOKEN_PROMPTS
  const newApiTokenPrompts = pinnedSite ? NEWAPI_TOKEN_PROMPTS.filter((prompt) => prompt.key !== "site") : NEWAPI_TOKEN_PROMPTS
  const resolveInputSite = (inputs) => normalizeSite(pinnedSite || inputs?.site)

  const attachSiteMeta = async (site, result, { signal } = {}) => {
    if (!result || result.type !== "success" || !siteMetaAuto) return result
    const found = await ensureSiteMeta(site, { signal, enabled: true, dir: input?.directory })
    if (!explicitIcon && found.icon) discoveredIcon = found.icon
    const merged = mergeSiteMeta(result, site, found)
    if (merged.changed && isObject(merged.auth?.metadata)) {
      result.metadata = merged.auth.metadata
    }
    return result
  }

  const completeAuthorize = async (site, auth, inputs, { signal } = {}) => {
    const operation = operationChoice(inputs?.operation)
    const protocol = protocolChoice(inputs?.protocol)
    const opts = { signal, enrichGroups: siteMetaAuto }
    let result
    if (operation === "use") result = await authorizeUse(site, auth, protocol, opts)
    else if (operation === "add") result = await authorizeAdd(site, auth, inputs, protocol, opts)
    else if (operation === "delete") result = await authorizeDelete(site, auth, inputs, protocol, opts)
    else return { type: "failed", error: "Unsupported API key operation." }
    return await attachSiteMeta(site, result, { signal })
  }

  const persistAuth = async (updated) => {
    try { await input?.client?.auth?.set?.({ path: { id: providerId }, body: updated }) } catch {}
  }

  /** Match the previewed companion label when this slot exclusively hosts a Gemini image companion. */
  const resolveProviderDisplayName = () => {
    if (!nonEmpty(input?.directory)) return providerName
    const auths = readJsonObjectBestEffort(path.join(input.directory, "plugin-auth.json"))
    if (!auths) return providerName
    const entries = Object.entries(auths)
      .filter(([key, value]) => (key === providerId || key.startsWith(`${providerId}#`)) && isObject(value))
      .map(([, value]) => value)
    if (!entries.length || !entries.every((entry) => isGeminiImageCompanion(entry))) return providerName
    const explicit = entries
      .map((entry) => meta(entry, "sub2apiCompanionName"))
      .find((value) => typeof value === "string" && value.trim())
    if (explicit) {
      return explicit.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || providerName
    }
    const groupNames = [...new Set(
      entries.flatMap((entry) => savedApiKeys(entry)).map((key) => String(key.groupName ?? "").trim()).filter(Boolean),
    )]
    const fallback = groupNames.length === 1
      ? `${providerName} · ${groupNames[0]}（插件）`
      : `${providerName} · Gemini 生图（插件）`
    return fallback.slice(0, 120)
  }

  return {
    config(config) {
      config.provider ??= {}
      config.provider[providerId] ??= {
        get name() {
          return resolveProviderDisplayName()
        },
        npm: "@ai-sdk/openai-compatible",
        api: "https://sub2api.invalid/v1",
        models: {},
      }
    },

    auth: {
      provider: providerId,
      get icon() {
        return explicitIcon || discoveredIcon || undefined
      },
      methods: [
        {
          type: "api",
          keyless: true,
          label: `${providerName} 站点账号`,
          prompts: accountPrompts,
          async ask(inputs) {
            const answers = isObject(inputs) ? inputs : {}
            if (!pinnedSite && !nonEmpty(answers.site)) return PROMPT_BY_KEY.site
            if (!nonEmpty(answers.email) || !String(answers.email).includes("@")) return PROMPT_BY_KEY.email
            if (!nonEmpty(answers.password)) return PROMPT_BY_KEY.password
            if (!OPERATIONS.has(answers.operation)) return PROMPT_BY_KEY.operation
            if (!PROTOCOLS.has(answers.protocol)) return PROMPT_BY_KEY.protocol
            return await askOperationFollowUp(answers, () => login(resolveInputSite(answers), answers.email, answers.password, {}))
          },
          async authorize(inputs, { signal } = {}) {
            try {
              const site = resolveInputSite(inputs)
              const operation = operationChoice(inputs?.operation)
              if (operation === "delete" && inputs?.deleteConfirm !== "yes") {
                return { type: "failed", error: "API key deletion was not confirmed." }
              }
              const auth = await login(site, inputs?.email, inputs?.password, { signal })
              return await completeAuthorize(site, auth, inputs, { signal })
            } catch (error) {
              return { type: "failed", error: safeMessage(error) }
            }
          },
        },
        {
          type: "api",
          keyless: true,
          label: `${providerName} 浏览器令牌（Turnstile / 验证码站点）`,
          prompts: tokenPrompts,
          async ask(inputs) {
            const answers = isObject(inputs) ? inputs : {}
            if (!pinnedSite && !nonEmpty(answers.site)) return SITE_PROMPT
            if (!nonEmpty(answers.token)) return TOKEN_PROMPT
            if (!OPERATIONS.has(answers.operation)) return OPERATION_PROMPT
            if (!PROTOCOLS.has(answers.protocol)) return PROTOCOL_PROMPT
            return await askOperationFollowUp(answers, () => loginWithToken(resolveInputSite(answers), answers.token, {}))
          },
          async authorize(inputs, { signal } = {}) {
            try {
              const site = resolveInputSite(inputs)
              const operation = operationChoice(inputs?.operation)
              if (operation === "delete" && inputs?.deleteConfirm !== "yes") {
                return { type: "failed", error: "API key deletion was not confirmed." }
              }
              const auth = await loginWithToken(site, inputs?.token, { signal })
              return await completeAuthorize(site, auth, inputs, { signal })
            } catch (error) {
              return { type: "failed", error: safeMessage(error) }
            }
          },
        },
        {
          type: "api",
          keyless: true,
          label: `${providerName} New API 访问令牌`,
          prompts: newApiTokenPrompts,
          async ask(inputs) {
            const answers = isObject(inputs) ? inputs : {}
            if (!pinnedSite && !nonEmpty(answers.site)) return SITE_PROMPT
            if (!nonEmpty(answers.token)) return NEWAPI_TOKEN_PROMPT
            if (!OPERATIONS.has(answers.operation)) return OPERATION_PROMPT
            if (!PROTOCOLS.has(answers.protocol)) return PROTOCOL_PROMPT
            return await askOperationFollowUp(answers, () => loginWithNewApiToken(resolveInputSite(answers), answers.token, { userId: answers.userId }))
          },
          async authorize(inputs, { signal } = {}) {
            try {
              const site = resolveInputSite(inputs)
              const operation = operationChoice(inputs?.operation)
              if (operation === "delete" && inputs?.deleteConfirm !== "yes") {
                return { type: "failed", error: "API key deletion was not confirmed." }
              }
              const auth = await loginWithNewApiToken(site, inputs?.token, { signal, userId: inputs?.userId })
              return await completeAuthorize(site, auth, inputs, { signal })
            } catch (error) {
              return { type: "failed", error: safeMessage(error) }
            }
          },
        },
      ],

      async loader(getAuth) {
        const initial = await getAuth()
        let baseURL = ""
        try { baseURL = apiBase(meta(initial, "site") || pinnedSite) } catch {}
        const initialKey = savedApiKeys(initial)[0]?.key ?? ""
        return {
          baseURL,
          apiKey: initialKey,
          async fetch(input, init = {}) {
            const auth = await getAuth()
            const site = meta(auth, "site") || pinnedSite
            if (!site) return badTarget("sub2api_site_missing", `${providerName} 站点缺失，请重新登录`)
            return runModelRequest({ input, init, site, auth })
          },
        }
      },

      async usage(getAuth, _provider, { signal } = {}) {
        const auth = await getAuth()
        if (isGeminiImageCompanion(auth)) return keyUsageOnce(auth, { signal })
        return usageOnce(auth, { signal, save: persistAuth, reload: getAuth })
      },

      async checkin(getAuth, _provider, { signal } = {}) {
        const auth = await getAuth()
        if (isGeminiImageCompanion(auth)) {
          return { outcome: "ineligible", message: "每日签到由主账号会话统一管理。" }
        }
        return checkinOnce(auth, { signal, save: persistAuth, reload: getAuth })
      },
    },

    provider: {
      id: providerId,
      async models(provider, { auth, signal } = {}) {
        if (!auth) return {}
        const companion = isGeminiImageCompanion(auth)
        const site = meta(auth, "site") || pinnedSite, protocol = companion ? "gemini" : protocolChoice(meta(auth, "protocol"))
        if (!site) throw new Error(`${providerName} 站点缺失，请重新登录`)
        if (!explicitIcon) {
          const savedIcon = validateIconValue(meta(auth, "siteIcon"))
          if (savedIcon) discoveredIcon = savedIcon
        }
        let keys = savedApiKeys(auth), effectiveAuth = auth
        if (!companion && hasPanelAuth(auth)) {
          const synced = await syncPanelKeys(auth, { signal, save: persistAuth, flights: syncFlights, enrichGroups: siteMetaAuto })
          keys = synced.keys
          effectiveAuth = synced.auth
          if (!keys.some((key) => key.usable)) {
            if (synced.authoritative) return {}
            throw new Error(`${providerName} 模型 Key 缺失，请重新登录`)
          }
        } else if (!keys.length) {
          if (companion) return {}
          throw new Error(`${providerName} 模型 Key 缺失，请重新登录`)
        }
        const modelErrors = []
        try {
          const sources = await discoverModelSources(site, keys, protocol, {
            signal,
            errors: modelErrors,
            ...(companion ? { filterItems: isGeminiImageModel } : {}),
          })
          if (!sources.length) {
            if (companion && !modelErrors.length) return {}
            throw new Error("no model source")
          }
          const catalog = catalogFromSources(sources, {
            apiUrl: apiBase(site),
            apiUrlForNpm: (npm) => apiUrlForProtocol(site, npm),
          })
          if (!catalog.models) {
            if (companion && !modelErrors.length) return {}
            throw new Error("no models")
          }
          rememberRoutes(effectiveAuth, catalog.routes)
          if (!companion && siteMetaAuto && (!discoveredIcon || !cleanSiteName(meta(effectiveAuth, "siteName")))) {
            const found = await ensureSiteMeta(site, { signal, enabled: true, dir: input?.directory })
            if (!explicitIcon && found.icon) discoveredIcon = found.icon
            const merged = mergeSiteMeta(effectiveAuth, site, found)
            if (merged.changed) await persistAuth(merged.auth)
          }
          return catalog.models
        } catch {
          const detail = describeModelListErrors(modelErrors)
          throw new Error(detail ? `${providerName} 模型列表读取失败：${detail}` : `${providerName} 模型列表读取失败`)
        }
      },
    },
  }
}

/** Discover chat picks, OpenAI Images API models, and pure Gemini image groups for native cards. */
async function fetchNativeModels(site, keys, mode, { signal, includeChat = true, priorGeminiImageGroups = null, protocol = "auto" } = {}) {
  const groups = [...groupKeys(keys)]
  const priorGemini = priorGeminiImageGroups instanceof Set
    ? priorGeminiImageGroups
    : new Set(Array.isArray(priorGeminiImageGroups) ? priorGeminiImageGroups : [])
  const entries = groups.map(([groupKey, members]) => {
    const openAIStatus = openAIImageGroupStatus(members)
    const geminiStatus = geminiImageGroupStatus(members, protocol)
    return {
      groupKey,
      members,
      images: openAIStatus === true,
      gemini: geminiStatus === true,
      keepPriorGemini: geminiStatus === undefined && priorGemini.has(groupKey),
    }
  })
  const toFetch = entries.filter(({ images, gemini, keepPriorGemini }) => !keepPriorGemini && (includeChat || images || gemini))
    .flatMap(({ members, gemini }) => members.map((key) => ({ key, gemini })))
  const timeout = typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(10_000) : undefined
  const effSignal = timeout && signal ? AbortSignal.any([signal, timeout]) : signal ?? timeout
  const modelsByTarget = new Map()
  const imageModelsByTarget = new Map()
  const geminiImageGroups = new Set()
  const geminiImageItemsByKey = new Map()
  const itemsByKey = new Map()
  let cursor = 0
  /** Bound concurrent reads across all keys, including keys sharing a group. */
  const worker = async () => {
    for (;;) {
      const idx = cursor++
      if (idx >= toFetch.length) return
      const { key, gemini } = toFetch[idx]
      try {
        const items = await fetchModelListForKey(site, key, {
          signal: effSignal, timeoutMs: 6_000, preferGemini: gemini,
        })
        itemsByKey.set(key.id, items.filter((item) => typeof item?.id === "string" && item.id.trim()))
      } catch {
        // A missing result marks the group incomplete for migration and image-route removal.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, toFetch.length) }, worker))
  for (const { groupKey, members, images, gemini, keepPriorGemini } of entries) {
    // The generic catalog may use a different protocol until the relay reports the platform again.
    if (keepPriorGemini) {
      geminiImageGroups.add(groupKey)
      continue
    }
    const complete = members.every((key) => itemsByKey.has(key.id))
    const catalogs = members.flatMap((key) => itemsByKey.get(key.id) ?? [])
    const chat = new Set(catalogs.filter(isChatModelItem).map((item) => item.id.trim()))
    const hasOtherImages = gemini && catalogs.some((item) => isImageOnlyModel(item) && !isGeminiImageModel(item))
    if (gemini && !chat.size && !hasOtherImages && (complete ? catalogs.some(isGeminiImageModel) : priorGemini.has(groupKey))) {
      geminiImageGroups.add(groupKey)
      for (const key of members) {
        const items = itemsByKey.get(key.id)
        if (items) geminiImageItemsByKey.set(key.id, items.filter(isGeminiImageModel))
      }
    }
    if (includeChat && chat.size) modelsByTarget.set(groupKey, [...chat])
    if (images && complete) {
      const ids = catalogs.filter(isImageOnlyModel).map((item) => item.id.trim())
      imageModelsByTarget.set(groupKey, [...new Set(ids)])
    }
  }
  if (mode === "site") {
    const remainingGroups = entries.filter(({ groupKey }) => !geminiImageGroups.has(groupKey))
    const remainingKeys = remainingGroups.flatMap(({ members }) => members)
    const openAISite = remainingKeys.length > 0 && openAIImageGroupStatus(remainingKeys) === true
    const chat = [...new Set([...modelsByTarget.values()].flat())]
    const images = [...new Set(remainingGroups.flatMap(({ groupKey }) => imageModelsByTarget.get(groupKey) ?? []))]
    const completeImages = openAISite && remainingGroups.every(({ groupKey }) => imageModelsByTarget.has(groupKey))
    modelsByTarget.clear()
    imageModelsByTarget.clear()
    if (chat.length) modelsByTarget.set("site", chat)
    // A site-wide setting applies to every Key, so only merge complete all-OpenAI catalogs.
    if (completeImages) {
      imageModelsByTarget.set("site", images)
    }
  }
  return { modelsByTarget, imageModelsByTarget, geminiImageGroups, geminiImageItemsByKey }
}

/** Run background sync only in the plugin host started by the listening Magpie gateway. */
function ownsNativeSync(configDir) {
  try {
    const gateway = JSON.parse(fs.readFileSync(path.join(configDir, "gateway.json"), "utf8"))
    return gateway.pid === process.ppid && (!gateway.host || gateway.host === hostname())
  } catch {
    // CLI and page hosts may start before a gateway writes its record, or without one.
    return false
  }
}

/** Schedule one job per config directory and wait for each pass before arming the next. */
function scheduleNativeSync(configDir, refresh, log, intervalMinutes) {
  clearTimeout(nativeSyncJobs.get(configDir)?.timer)
  nativeSyncJobs.delete(configDir)
  if (!refresh) return
  const minutes = Number.isInteger(intervalMinutes) && intervalMinutes > 0 && intervalMinutes <= NATIVE_SYNC_MAX_MINUTES
    ? intervalMinutes
    : NATIVE_SYNC_DEFAULT_MINUTES
  const job = { timer: null }
  nativeSyncJobs.set(configDir, job)

  /** Check ownership on each pass, since a different Magpie process can take over the gateway. */
  async function run() {
    if (nativeSyncJobs.get(configDir) !== job) return
    try {
      if (ownsNativeSync(configDir)) await refresh(log)
    } catch {
      log("原生卡 Key 自动同步无法读取插件账号，下一轮将重试", "warn")
    }
    if (nativeSyncJobs.get(configDir) === job) {
      job.timer = setTimeout(run, minutes * 60_000).unref()
    }
  }

  job.timer = setTimeout(run, NATIVE_SYNC_FIRST).unref()
}

/** Build a plugin-mode companion auth entry scoped solely to Gemini image groups (no panel tokens). */
function makeGeminiImageCompanionAuth(auth, keys, email, { mode, slotId, groups, displayName, itemsByKey, priorAuth } = {}) {
  const usable = keys.filter((key) => key.usable && nonEmpty(key.key))
  const selected = usable[0]
  if (!selected) return null
  const site = meta(auth, "site")
  const siteName = cleanSiteName(meta(auth, "siteName"))
  const persistedIcon = compactPersistedIcon(meta(auth, "siteIcon"))
  const companionName = typeof displayName === "string"
    ? displayName.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120)
    : ""
  const sources = []
  const priorKeys = savedApiKeys(priorAuth)
  const priorRoutes = Object.values(meta(priorAuth, "modelRoutes") ?? {})
  for (const key of usable) {
    let items = itemsByKey?.get(key.id)
    // During a partial outage, reuse only models previously served by this same key and group.
    if (!items && priorKeys.some((old) => old.key === key.key && sameId(old.id, key.id) && sameId(old.groupId, key.groupId))) {
      items = priorRoutes.filter((route) => route?.keys?.includes(String(key.id)))
        .map((route) => ({ id: route.id, type: "image" }))
    }
    if (!items?.length) continue
    sources.push({
      items, npm: "@ai-sdk/google", keyId: key.id, groupId: key.groupId,
      groupName: key.groupName, rateMultiplier: key.rateMultiplier,
    })
  }
  const routes = sources.length
    ? catalogFromSources(sources, {
        apiUrl: apiBase(site),
        apiUrlForNpm: (npm) => apiUrlForProtocol(site, npm),
      }).routes
    : null
  const groupList = [...new Set(Array.isArray(groups) ? groups : [...(groups ?? [])])].sort()
  const siteType = meta(auth, "siteType") === "newapi" ? "newapi" : undefined
  return {
    type: "api",
    key: selected.key,
    metadata: {
      site,
      ...(siteType ? { siteType } : {}),
      email: formatAccountLabel(email, site, siteName),
      loginEmail: email,
      protocol: "gemini",
      apiKeyId: selected.id,
      apiPlatform: selected.platform || "gemini",
      apiKeys: savedKeyRecords(usable, selected.id),
      ...(routes ? { modelRoutes: routes } : {}),
      sub2apiCompanion: "gemini-image",
      sub2apiCompanionGroups: groupList,
      ...(companionName ? { sub2apiCompanionName: companionName } : {}),
      sub2apiMode: mode,
      ...(slotId ? { sub2apiSlot: slotId } : {}),
      ...(siteName ? { siteName } : {}),
      ...(persistedIcon ? { siteIcon: persistedIcon } : {}),
    },
  }
}

/** Run native auto-sync independently of the settings page's temporary capability. */
async function nativeSettings(input, options, slots) {
  if (!input?.magpie || !input.directory) return
  const lease = options?.nativeSyncSession
  const now = Date.now()
  const page = /^[a-f0-9]{64}$/.test(lease?.key ?? "") &&
    Number.isFinite(lease.expires) && lease.expires > now && lease.expires <= now + 20 * 60_000
  const globalNativeDefaults = sanitizeNativeConfig(options?.nativeDefaults)
  const globalAutoSyncKeys = configuredAutoSync(options) === true
  const automatic = globalAutoSyncKeys || slots.some((slot) => !slot.disabled && slot.autoSyncKeys === true)
  if (!page && !automatic) {
    scheduleNativeSync(input.directory)
    return
  }
  const flights = new Map()

  /** Log completed changes without exposing their credentials. */
  async function log(message, level = "info") {
    try { await input.client?.app?.log?.({ body: { service: ID, level, message } }) } catch {}
  }

  const accountSettings = createAccountSettings({
    input, slots, extractRawEmail, formatAccountLabel, nativeProtocol, nativeProtocols, credentialsChanged, credentialUpdate,
    globalNativeDefaults, globalAutoSyncKeys,
    fetchNativeModels,
    readUsage: (auth, opts) => usageOnce(auth, opts),
    readRechargeRate: (target, opts) => readSiteRechargeRate(target, opts),
    siteMeta: (site, opts) => ensureSiteMeta(site, { ...opts, dir: input.directory }),
    readCachedSiteMeta: (site) => readCachedSiteMeta(input.directory, site),
    /** Read a complete snapshot, so a masked or incomplete list cannot cause removals. */
    async readKeys(auth, opts) {
      const result = await syncPanelKeys(auth, { ...opts, flights, enrichGroups: true })
      if (!result.authoritative) throw new Error("无法读取完整的 Sub2API Key 列表，请检查站点会话后重试")
      return { ...result, keys: result.liveKeys }
    },
    /** Use the same account format as Magpie's existing password and token sign-in hooks. */
    makePluginAuth(auth, keys, selected, email) {
      const rawAuth = { ...auth, metadata: { ...auth.metadata, email } }
      const result = successResult(rawAuth, keys, selected, {
        protocol: protocolChoice(meta(auth, "protocol")),
        siteIcon: meta(auth, "siteIcon"),
        siteName: meta(auth, "siteName"),
      })
      return { type: "api", key: result.key, metadata: result.metadata }
    },
    makeGeminiImageCompanionAuth,
  })
  scheduleNativeSync(input.directory, automatic ? accountSettings.refreshNativeCards : null, log, options?.autoSyncIntervalMinutes)
  if (!page) return
  const configured = Number(options?.nativeSyncPort)
  const port = Number.isInteger(configured) && configured >= 1024 && configured <= 65535 ? configured : NATIVE_SYNC_PORT
  await startNativeSettings({
    key: lease.key,
    expires: lease.expires,
    ...accountSettings,
    /** Record the completed operation and its counts in the plugin log. */
    applied({ created, updated, deleted }, plan) {
      if (plan?.removeAccount) {
        log(`已删除站点账号，删除 ${deleted.length} 个供应商，更新 ${updated.length} 个供应商`)
      } else if (plan?.disableSite) {
        log(`已禁用站点，删除 ${deleted.length} 个供应商，更新 ${updated.length} 个供应商`)
      } else {
        log(`供应商设置已保存，新增 ${created.length} 个，更新 ${updated.length} 个，删除 ${deleted.length} 个`)
      }
    },
  }, port, log)
}

/** Load the original provider, its native auto-sync and the settings page service. */
export default async function Sub2APIPlugin(input, options) {
  const slots = resolveProviderSlots(options)
  await nativeSettings(input, options, slots)
  // Pre-warm uncached sites in parallel (non-blocking) so both slot names and icons load quickly.
  if (autoSiteMetaEnabled(input, options)) {
    const bootSignal = typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(SITE_META_BOOT_TIMEOUT) : undefined
    for (const slot of slots) {
      if (!slot.site || slot.disabled || slot.autoIcon === false) continue
      const cached = readCachedSiteMeta(input?.directory, slot.site)
      if (!cached.siteName) {
        void ensureSiteMeta(slot.site, { signal: bootSignal, enabled: true, dir: input?.directory }).catch(() => {})
      } else if (!cached.icon && nonEmpty(input?.directory)) {
        void ensureSiteMeta(slot.site, { enabled: true, dir: input.directory }).catch(() => {})
      }
    }
  }
  if (slots[0]?.disabled) return {}
  return createSub2APIProvider(input, options, slots[0])
}

function makeSiteSlot(index) {
  return async function Sub2APISiteSlot(input, options) {
    const slot = resolveProviderSlots(options)[index + 1]
    if (!slot || slot.disabled) return {}
    return createSub2APIProvider(input, options, slot)
  }
}

export const Sub2APISite1 = makeSiteSlot(0)
export const Sub2APISite2 = makeSiteSlot(1)
export const Sub2APISite3 = makeSiteSlot(2)
export const Sub2APISite4 = makeSiteSlot(3)
export const Sub2APISite5 = makeSiteSlot(4)
export const Sub2APISite6 = makeSiteSlot(5)
export const Sub2APISite7 = makeSiteSlot(6)
export const Sub2APISite8 = makeSiteSlot(7)
export const Sub2APISite9 = makeSiteSlot(8)
export const Sub2APISite10 = makeSiteSlot(9)
export const Sub2APISite11 = makeSiteSlot(10)
export const Sub2APISite12 = makeSiteSlot(11)
export const Sub2APISite13 = makeSiteSlot(12)
export const Sub2APISite14 = makeSiteSlot(13)
export const Sub2APISite15 = makeSiteSlot(14)
export const Sub2APISite16 = makeSiteSlot(15)

export const _internal = {
  protocolChoice, operationChoice, protocolNpm, protocolForAuth, protocolFromUrl, isImagesUrl,
  isHybridPlatform, nativeProtocol, nativeProtocols, parseGeminiUrl, encodeGeminiModelPath, apiUrlForProtocol,
  modelRequest, runModelRequest, selectRouteForRequest, parseNamespacedApiId,
  requestModelId, rewriteModelBody, rewriteGeminiRequest, extractMultipartBoundary, findMultipartModelSpan,
  keyOptionLabel, groupOptionLabel, savedApiKeys, catalogFromSources, isImageOnlyModel, isGeminiImageModel, formatRateMultiplier,
  fetchNativeModels, makeGeminiImageCompanionAuth,
  formatAccountLabel, discoverSiteIcon, validateIconValue, cleanSiteName,
  describeModelListErrors, cleanProviderName, normalizeProviderId, normalizeSiteSlots, resolveProviderSlots,
  clearSiteMetaCache: () => { siteMetaCache.clear(); siteMetaFlights.clear() },
  safeMessage, MODEL_DEFAULTS,
}
