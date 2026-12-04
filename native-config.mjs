const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value)
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key)

export const MODEL_SELECTIONS = new Set(["all", "list", "best", "free", "none"])
export const ROUTING_MODES = new Set(["", "order", "drain", "pace-drain", "rotate", "usage", "pace", "weight", "free", "fast"])
export const AFFINITY_MODES = new Set(["", "session", "turn", "off", "strict"])
export const BILLING_MODES = new Set(["", "plan", "payg"])
export const AUTH_HEADER_MODES = new Set(["", "x-api-key", "bearer"])
export const SOCKET_MODES = new Set(["", "auto", "on", "off"])
export const BALANCE_METHODS = new Set(["", "POST"])
export const REFRESH_INTERVALS = new Set(["", "6h", "1d"])

/** Default display name template for generated native providers. */
export const DEFAULT_NAME_TEMPLATE = "{site} · {group} · {rate} · {key}"

/** Built-in defaults for newly created native Sub2API providers. */
export const BUILTIN_NATIVE_DEFAULTS = Object.freeze({
  nameTemplate: DEFAULT_NAME_TEMPLATE,
  modelSelection: "all",
  unlisted: true,
})

const INT_BOUNDS = {
  maxConcurrency: [0, 1000],
  maxAccounts: [0, 1000],
  maxRPM: [0, 10000],
  maxSessions: [0, 1000],
  queueLimit: [0, 10000],
  queueWait: [0, 3600],
  firstToken: [0, 600],
  rateReadHours: [1, 168],
}

const DEC_BOUNDS = {
  priceRate: [0, 1000, 3],
  topUpRate: [0, 1000, 4],
}

const BOOL_FIELDS = [
  "unlisted",
  "sink",
  "limitRestOff",
  "passErrors",
  "streamOff",
  "nativeCompaction",
  "searches",
  "codexAsSent",
  "countFree",
  "noBalanceProbe",
  "magpieUserAgent",
  "unredacted",
  "insecureTLS",
  "http1",
]

const ENUM_FIELDS = {
  modelSelection: MODEL_SELECTIONS,
  routing: ROUTING_MODES,
  affinity: AFFINITY_MODES,
  billing: BILLING_MODES,
  authHeader: AUTH_HEADER_MODES,
  socket: SOCKET_MODES,
  balanceMethod: BALANCE_METHODS,
  refreshEvery: REFRESH_INTERVALS,
}

const STRING_FIELDS = ["nameTemplate", "contexts", "proxy", "balancePath", "catalog"]

const TEMPLATE_VARS = new Set(["site", "group", "rate", "key", "keyid", "groupid", "platform", "account"])
const EMPTY_SENTINEL = "\u0000"

/** Render a provider display-name template with smart cleanup of empty placeholders and separators. */
export function renderNameTemplate(template, vars = {}) {
  const raw = typeof template === "string" && template.trim() ? template.trim() : DEFAULT_NAME_TEMPLATE
  const lookup = {
    site: String(vars.site ?? "").trim(),
    group: String(vars.group ?? "").trim(),
    rate: String(vars.rate ?? "").trim(),
    key: String(vars.key ?? "").trim(),
    keyid: vars.keyId != null && vars.keyId !== "" ? String(vars.keyId).trim() : "",
    groupid: vars.groupId != null && vars.groupId !== "" ? String(vars.groupId).trim() : "",
    platform: String(vars.platform ?? "").trim(),
    account: String(vars.account ?? "").trim(),
  }

  let out = raw.replace(/\{([a-zA-Z]+)\}/g, (match, name) => {
    const key = name.toLowerCase()
    if (!TEMPLATE_VARS.has(key)) return match
    return lookup[key] || EMPTY_SENTINEL
  })

  for (let pass = 0; pass < 8; pass++) {
    const prev = out
    // Drop bracketed wrappers that contain only empty placeholders / separators
    out = out.replace(/([(\[（【{])\s*[\u0000\s·|/\-—_,，:：]*\u0000[\u0000\s·|/\-—_,，:：]*([)\]）】}])/g, EMPTY_SENTINEL)
    // Collapse adjacent empty placeholders separated by spaces or separators
    out = out.replace(/\u0000(?:\s*[·|/\-—_,，:：]+\s*|\s+)\u0000/g, EMPTY_SENTINEL)
    // Remove separator directly before an empty placeholder
    out = out.replace(/\s*[·|/\-—_,，:：]+\s*\u0000/g, EMPTY_SENTINEL)
    // Remove leading empty placeholder plus any separator immediately following it
    out = out.replace(/^\s*\u0000\s*[·|/\-—_,，:：]+\s*/g, "")
    if (out === prev) break
  }

  out = out
    .replace(/\u0000+/g, " ")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)

  return out || lookup.site || "Sub2API"
}

function sanitizeInt(value, min, max) {
  if (value === null || value === "") return null
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : NaN
  if (!Number.isInteger(n) || n < min || n > max) return undefined
  return n
}

function sanitizeDecimal(value, min, max, decimals) {
  if (value === null || value === "") return null
  const raw = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value.trim()) : NaN
  if (!Number.isFinite(raw) || raw < min || raw > max) return undefined
  const scale = 10 ** decimals
  if (Math.abs(raw * scale - Math.round(raw * scale)) > 1e-6) return undefined
  return Number(raw.toFixed(decimals))
}

function sanitizeStringList(value) {
  const items = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[,，\n]/)
      : null
  if (!items) return undefined
  const out = []
  const seen = new Set()
  for (const item of items) {
    if (typeof item !== "string") continue
    const clean = item.replace(/[\u0000-\u001f\u007f]+/g, "").trim().slice(0, 120)
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(clean)
    if (out.length >= 32) break
  }
  return out
}

function sanitizeHeaders(value) {
  if (value === null) return {}
  if (!isObject(value)) return undefined
  const out = {}
  const seen = new Map()
  for (const [k, v] of Object.entries(value)) {
    if (typeof k !== "string" || typeof v !== "string") continue
    const name = k.replace(/[\u0000-\u001f\u007f]+/g, "").trim().slice(0, 120)
    const val = v.replace(/[\u0000-\u001f\u007f]+/g, "").trim().slice(0, 1024)
    if (!name || !val) continue
    const lower = name.toLowerCase()
    if (seen.has(lower)) delete out[seen.get(lower)]
    seen.set(lower, name)
    out[name] = val
    if (Object.keys(out).length >= 32) break
  }
  return out
}

function sanitizeExtraBody(value) {
  if (value === null || value === "") return null
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (!trimmed) return null
    try {
      const parsed = JSON.parse(trimmed)
      return isObject(parsed) ? parsed : undefined
    } catch {
      return undefined
    }
  }
  if (isObject(value)) {
    try {
      const cloned = JSON.parse(JSON.stringify(value))
      return isObject(cloned) && Object.keys(cloned).length ? cloned : null
    } catch {
      return undefined
    }
  }
  return undefined
}

/** Parse Magpie context-window text (e.g. "128k" or "gpt-5=1m, claude-opus-4=200k") into a map. */
export function parseContextsText(text) {
  if (typeof text !== "string" || !text.trim()) return { map: {} }
  const map = {}
  for (const part of text.split(/[,，\n]/).map((x) => x.trim()).filter(Boolean)) {
    const idx = part.lastIndexOf("=")
    const id = idx < 0 ? "*" : part.slice(0, idx).trim()
    const raw = (idx < 0 ? part : part.slice(idx + 1)).trim().toLowerCase().replace(/_/g, "")
    const match = /^(\d+(?:\.\d+)?)([km]?)$/.exec(raw)
    if (!match || !id) return { error: part }
    const n = Math.round(parseFloat(match[1]) * (match[2] === "m" ? 1e6 : match[2] === "k" ? 1e3 : 1))
    if (n > 0) map[id] = n
  }
  return { map }
}

/** Sanitize a sparse global or per-site nativeDefaults object, preserving only valid explicit keys. */
export function sanitizeNativeConfig(raw) {
  if (!isObject(raw)) return {}
  const out = {}
  for (const field of BOOL_FIELDS) {
    if (own(raw, field) && typeof raw[field] === "boolean") out[field] = raw[field]
  }
  for (const [field, allowed] of Object.entries(ENUM_FIELDS)) {
    if (own(raw, field) && typeof raw[field] === "string" && allowed.has(raw[field])) {
      out[field] = raw[field]
    }
  }
  for (const [field, [min, max]] of Object.entries(INT_BOUNDS)) {
    if (!own(raw, field)) continue
    const val = sanitizeInt(raw[field], min, max)
    if (val !== undefined) out[field] = val
  }
  for (const [field, [min, max, decimals]] of Object.entries(DEC_BOUNDS)) {
    if (!own(raw, field)) continue
    const val = sanitizeDecimal(raw[field], min, max, decimals)
    if (val !== undefined) out[field] = val
  }
  for (const field of STRING_FIELDS) {
    if (!own(raw, field)) continue
    if (typeof raw[field] === "string") {
      const clean = raw[field].replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 512)
      if (field === "contexts" && clean && parseContextsText(clean).error) continue
      out[field] = clean
    }
  }
  if (own(raw, "headers")) {
    const h = sanitizeHeaders(raw.headers)
    if (h !== undefined) out.headers = h
  }
  if (own(raw, "extraBody")) {
    const eb = sanitizeExtraBody(raw.extraBody)
    if (eb !== undefined) out.extraBody = eb
  }
  if (own(raw, "replyHeaders")) {
    const list = sanitizeStringList(raw.replyHeaders)
    if (list !== undefined) out.replyHeaders = list
  }
  if (own(raw, "passHeaders")) {
    const list = sanitizeStringList(raw.passHeaders)
    if (list !== undefined) out.passHeaders = list
  }
  return out
}

/**
 * Merge built-in defaults, global defaults, and per-site overrides (site wins over global).
 * Returns:
 *   - effective: full resolved config for new cards
 *   - explicit: keys explicitly configured by the user in global or site config
 */
export function resolveNativeConfig(globalConfig, siteConfig) {
  const g = sanitizeNativeConfig(globalConfig)
  const s = sanitizeNativeConfig(siteConfig)
  const explicitKeys = new Set([...Object.keys(g), ...Object.keys(s)])
  const effective = { ...BUILTIN_NATIVE_DEFAULTS, ...g, ...s }
  return { effective, explicitKeys }
}

function setOrDeleteBool(provider, field, value) {
  if (value === true) provider[field] = true
  else delete provider[field]
}

function setOrDeleteString(provider, field, value) {
  if (typeof value === "string" && value.trim()) provider[field] = value.trim()
  else delete provider[field]
}

function setOrDeletePositiveNumber(provider, field, value, allowZero = false) {
  if (typeof value === "number" && Number.isFinite(value) && (allowZero ? value >= 0 : value > 0)) {
    provider[field] = value
  } else {
    delete provider[field]
  }
}

/**
 * Apply resolved native provider settings onto a Magpie provider record.
 * - For newly created cards (`isNew = true`), every resolved setting (including built-in defaults) is applied.
 * - For existing cards (`isNew = false`), only fields explicitly configured in global/site config are updated,
 *   preserving manual edits the user made in Magpie for untouched fields.
 */
export function applyNativeConfigToProvider(provider, { effective, explicitKeys }, { isNew = false, fetchedModels = null, site = "" } = {}) {
  const shouldApply = (field) => isNew || explicitKeys.has(field)

  // Model selection mode & default select-all models
  const mode = effective.modelSelection || "all"
  if (isNew) {
    delete provider.models
    delete provider.pickedFrom
    delete provider.noModels
    delete provider.bestInFamily
    delete provider.freeOnly
    if (mode === "none") {
      provider.noModels = true
    } else if (mode === "best") {
      provider.bestInFamily = true
    } else if (mode === "free") {
      provider.freeOnly = true
    } else if (mode === "all" && Array.isArray(fetchedModels) && fetchedModels.length) {
      provider.models = [...fetchedModels]
      provider.pickedFrom = [...fetchedModels]
    }
  } else if (explicitKeys.has("modelSelection")) {
    if (mode === "none") {
      delete provider.models
      delete provider.pickedFrom
      delete provider.bestInFamily
      delete provider.freeOnly
      provider.noModels = true
    } else if (mode === "best") {
      delete provider.models
      delete provider.pickedFrom
      delete provider.noModels
      delete provider.freeOnly
      provider.bestInFamily = true
    } else if (mode === "free") {
      delete provider.models
      delete provider.pickedFrom
      delete provider.noModels
      delete provider.bestInFamily
      provider.freeOnly = true
    } else if (mode === "list") {
      delete provider.models
      delete provider.pickedFrom
      delete provider.noModels
      delete provider.bestInFamily
      delete provider.freeOnly
    } else if (mode === "all" && Array.isArray(fetchedModels) && fetchedModels.length && !provider.models?.length && !provider.noModels) {
      delete provider.bestInFamily
      delete provider.freeOnly
      provider.models = [...fetchedModels]
      provider.pickedFrom = [...fetchedModels]
    }
  }

  for (const field of BOOL_FIELDS) {
    if (!shouldApply(field)) continue
    setOrDeleteBool(provider, field, effective[field] === true)
  }

  for (const field of ["routing", "affinity", "billing", "authHeader", "socket", "balanceMethod", "refreshEvery", "proxy", "catalog"]) {
    if (!shouldApply(field)) continue
    setOrDeleteString(provider, field, effective[field])
  }

  if (shouldApply("balancePath")) {
    const customPath = typeof effective.balancePath === "string" ? effective.balancePath.trim() : ""
    if (customPath) {
      provider.balancePath = customPath
    } else if (site) {
      try {
        if (new URL(site).pathname !== "/") provider.balancePath = "$remaining"
        else delete provider.balancePath
      } catch {
        delete provider.balancePath
      }
    } else {
      delete provider.balancePath
    }
  }

  if (shouldApply("contexts")) {
    const parsed = parseContextsText(effective.contexts || "")
    if (!parsed.error && Object.keys(parsed.map).length) provider.contexts = parsed.map
    else delete provider.contexts
  }

  for (const field of ["maxConcurrency", "maxAccounts", "maxRPM", "maxSessions", "queueLimit", "queueWait", "firstToken"]) {
    if (!shouldApply(field)) continue
    setOrDeletePositiveNumber(provider, field, effective[field], false)
  }

  if (shouldApply("priceRate")) {
    setOrDeletePositiveNumber(provider, "priceRate", effective.priceRate, false)
  }

  if (shouldApply("topUpRate")) {
    setOrDeletePositiveNumber(provider, "topUpRate", effective.topUpRate, false)
    if (!provider.topUpRate) delete provider.rateReadHours
  }

  if (shouldApply("rateReadHours")) {
    if (provider.topUpRate) setOrDeletePositiveNumber(provider, "rateReadHours", effective.rateReadHours, false)
    else delete provider.rateReadHours
  }

  if (shouldApply("headers")) {
    if (isObject(effective.headers) && Object.keys(effective.headers).length) {
      provider.headers = { ...effective.headers }
    } else {
      delete provider.headers
    }
  }

  if (shouldApply("extraBody")) {
    if (isObject(effective.extraBody) && Object.keys(effective.extraBody).length) {
      provider.extraBody = structuredClone(effective.extraBody)
    } else {
      delete provider.extraBody
    }
  }

  for (const field of ["replyHeaders", "passHeaders"]) {
    if (!shouldApply(field)) continue
    if (Array.isArray(effective[field]) && effective[field].length) {
      provider[field] = [...effective[field]]
    } else {
      delete provider[field]
    }
  }
}
