import { normalizeSite } from "./internal.mjs"

const MAX_ICON_BYTES = 1024 * 1024
const MAX_INLINE_BYTES = 512 * 1024
const MAX_ICON_STRING = 3 << 19
const MAX_PERSIST_ICON_STRING = 384 * 1024
const MAX_META_BODY = 512 * 1024
const DEFAULT_ICON_TIMEOUT = 4_000
const MAX_REDIRECTS = 3

const LINK_TAG = /<link\b[^>]*>/gi
const TAG_ATTR = /\b(rel|href|sizes|type)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi
const TITLE_TAG = /<title\b[^>]*>([\s\S]*?)<\/title>/i
const HEAD_DONE = /<\/head>|<body\b/i
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const GENERIC_SITE_NAMES = new Set(["sub2api", "new api", "newapi", "one api", "oneapi", "home", "index", "untitled", "login", "sign in", "loading", "404", "error"])

function isLoopbackHost(hostname) {
  const host = String(hostname ?? "").toLowerCase().replace(/^\[|\]$/g, "")
  return host === "localhost" || host === "127.0.0.1" || host === "::1"
}

function isPrivateOrLocalHost(hostname) {
  const host = String(hostname ?? "").toLowerCase().replace(/^\[|\]$/g, "")
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true
  if (host.includes(":")) {
    if (host === "::1" || host === "::" || host.startsWith("fe80:") || /^f[cd][0-9a-f]{0,2}:/.test(host)) return true
    if (host.startsWith("::ffff:")) {
      const mapped = host.slice(7)
      const hexPair = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped)
      if (hexPair) {
        const hi = Number.parseInt(hexPair[1], 16)
        const lo = Number.parseInt(hexPair[2], 16)
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`
        return isPrivateOrLocalHost(ipv4)
      }
      return isPrivateOrLocalHost(mapped)
    }
    return false
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])]
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true
  }
  return false
}

export function validateIconValue(value) {
  if (typeof value !== "string") return ""
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > MAX_ICON_STRING) return ""
  if (/^data:image\//i.test(trimmed)) {
    return trimmed.includes(",") ? trimmed : ""
  }
  if (/^https:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash) return ""
      if (isPrivateOrLocalHost(parsed.hostname)) return ""
      return parsed.href
    } catch {
      return ""
    }
  }
  return ""
}

export function compactPersistedIcon(icon) {
  const valid = validateIconValue(icon)
  if (!valid) return ""
  if (/^https:\/\//i.test(valid)) return valid
  return valid.length <= MAX_PERSIST_ICON_STRING ? valid : ""
}

export function detectImageMime(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0 || bytes.byteLength > MAX_ICON_BYTES) return ""
  if (bytes.byteLength >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return "image/png"
  }
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg"
  }
  if (bytes.byteLength >= 6 &&
    bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) {
    return "image/gif"
  }
  if (bytes.byteLength >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return "image/webp"
  }
  if (bytes.byteLength >= 4 && bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) {
    return "image/x-icon"
  }
  try {
    const sample = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, Math.min(bytes.byteLength, 4096))).trimStart()
    if (sample.startsWith("<") && !/<(?:!doctype\s+html|html)\b/i.test(sample) && /<svg\b/i.test(sample)) {
      const full = bytes.byteLength <= 4096 ? sample : new TextDecoder("utf-8", { fatal: true }).decode(bytes)
      if (/<\/svg>/i.test(full)) return "image/svg+xml"
    }
  } catch {}
  return ""
}

function decodeDataImageUri(uri) {
  if (typeof uri !== "string" || !/^data:image\//i.test(uri) || uri.length > MAX_ICON_STRING) return null
  const comma = uri.indexOf(",")
  if (comma < 0) return null
  const header = uri.slice(5, comma)
  const payload = uri.slice(comma + 1)
  try {
    if (/;base64$/i.test(header)) {
      const bytes = new Uint8Array(Buffer.from(payload, "base64"))
      const mime = detectImageMime(bytes)
      return mime ? `data:${mime};base64,${Buffer.from(bytes).toString("base64")}` : null
    }
    const decoded = decodeURIComponent(payload)
    const bytes = new TextEncoder().encode(decoded)
    const mime = detectImageMime(bytes)
    return mime ? `data:${mime};base64,${Buffer.from(bytes).toString("base64")}` : null
  } catch {
    return null
  }
}

/** Convert any valid icon (data URI or https URL) into a canonical base64 data URI for native storage and CSP-safe UI display. */
export async function inlineIconValue(icon, site, opts = {}) {
  const valid = validateIconValue(icon)
  if (!valid) return ""
  if (/^data:image\//i.test(valid)) {
    return decodeDataImageUri(valid) ?? ""
  }
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch
  if (typeof fetchImpl !== "function") return ""
  let siteUrl
  try {
    siteUrl = site ? new URL(`${normalizeSite(site)}/`) : new URL(valid)
  } catch {
    try { siteUrl = new URL(valid) } catch { return "" }
  }
  const budget = makeBudgetSignal(opts.signal, opts.timeoutMs)
  try {
    const resolved = await resolveCandidate(valid, siteUrl, { fetchImpl, signal: budget.signal })
    return /^data:image\//i.test(resolved) ? resolved : ""
  } catch {
    return ""
  } finally {
    budget.cleanup()
  }
}

function decodeHtmlEntities(text) {
  return String(text ?? "")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (full, entity) => {
      const lower = entity.toLowerCase()
      if (lower === "amp") return "&"
      if (lower === "lt") return "<"
      if (lower === "gt") return ">"
      if (lower === "quot") return '"'
      if (lower === "apos" || lower === "#39" || lower === "#x27") return "'"
      if (lower === "nbsp") return " "
      if (lower.startsWith("#x")) {
        const code = Number.parseInt(lower.slice(2), 16)
        return Number.isFinite(code) && code >= 0x20 && code <= 0x10ffff ? String.fromCodePoint(code) : full
      }
      if (lower.startsWith("#")) {
        const code = Number.parseInt(lower.slice(1), 10)
        return Number.isFinite(code) && code >= 0x20 && code <= 0x10ffff ? String.fromCodePoint(code) : full
      }
      return full
    })
}

export function cleanSiteName(value) {
  if (typeof value !== "string") return ""
  const cleaned = decodeHtmlEntities(value)
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
  if (!cleaned || /^https?:\/\//i.test(cleaned)) return ""
  const compact = cleaned.toLowerCase().replace(/\s+/g, "")
  if (GENERIC_SITE_NAMES.has(cleaned.toLowerCase()) || GENERIC_SITE_NAMES.has(compact)) return ""
  return cleaned
}

export function parsePageTitle(html) {
  if (typeof html !== "string" || !html) return ""
  const headMatch = HEAD_DONE.exec(html)
  const head = headMatch ? html.slice(0, headMatch.index) : html
  const match = TITLE_TAG.exec(head)
  if (!match) return ""
  return cleanSiteName(match[1])
}

export function parsePageIcons(html, baseUrl) {
  if (typeof html !== "string" || !html) return []
  const headMatch = HEAD_DONE.exec(html)
  const head = headMatch ? html.slice(0, headMatch.index) : html
  const svg = []
  const touch = []
  const rest = []
  const seen = new Set()
  for (const tagMatch of head.matchAll(LINK_TAG)) {
    const tag = tagMatch[0]
    const attrs = Object.create(null)
    for (const attrMatch of tag.matchAll(TAG_ATTR)) {
      attrs[attrMatch[1].toLowerCase()] = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? ""
    }
    const rels = String(attrs.rel ?? "").toLowerCase().split(/\s+/).filter(Boolean)
    const href = String(attrs.href ?? "").trim()
    if (!href) continue
    const isIcon = rels.includes("icon")
    const isTouch = rels.includes("apple-touch-icon") || rels.includes("apple-touch-icon-precomposed")
    if (!isIcon && !isTouch) continue
    let resolved = href
    if (!/^data:/i.test(href)) {
      try { resolved = new URL(href, baseUrl).href } catch { continue }
    }
    if (seen.has(resolved)) continue
    seen.add(resolved)
    const isSvg = String(attrs.type ?? "").toLowerCase() === "image/svg+xml" ||
      /\.svg(?:$|\?)/i.test(resolved)
    if (isSvg) svg.push(resolved)
    else if (isTouch) touch.push(resolved)
    else rest.push(resolved)
  }
  return [...svg, ...touch, ...rest]
}

function safeCandidateUrl(raw, siteUrl, resolveBase = siteUrl) {
  if (typeof raw !== "string") return ""
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_ICON_STRING) return ""
  if (/^data:image\//i.test(trimmed)) return trimmed
  let parsed
  try { parsed = new URL(trimmed, resolveBase) } catch { return "" }
  if (parsed.username || parsed.password) return ""
  parsed.hash = ""
  if (parsed.origin === siteUrl.origin) {
    if (parsed.protocol === "https:" || (parsed.protocol === "http:" && isLoopbackHost(parsed.hostname))) {
      return parsed.href
    }
    return ""
  }
  if (parsed.protocol !== "https:" || isPrivateOrLocalHost(parsed.hostname)) return ""
  return parsed.href
}

async function readBoundedBytes(response, maxBytes) {
  const declared = Number(response.headers?.get?.("content-length"))
  if (Number.isFinite(declared) && declared > maxBytes) return null
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader()
    const chunks = []
    let total = 0
    try {
      for (;;) {
        const next = await reader.read()
        if (next.done) break
        const chunk = next.value instanceof Uint8Array ? next.value : new Uint8Array(next.value || [])
        total += chunk.byteLength
        if (total > maxBytes) {
          try { await reader.cancel() } catch {}
          return null
        }
        chunks.push(chunk)
      }
    } catch {
      return null
    } finally {
      try { reader.releaseLock?.() } catch {}
    }
    const out = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      out.set(chunk, offset)
      offset += chunk.byteLength
    }
    return out
  }
  if (typeof response.arrayBuffer === "function") {
    try {
      const buf = new Uint8Array(await response.arrayBuffer())
      return buf.byteLength <= maxBytes ? buf : null
    } catch {
      return null
    }
  }
  return null
}

async function fetchSafe(url, siteUrl, { fetchImpl, accept, signal }) {
  let current = url
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let response
    try {
      response = await fetchImpl(current, {
        method: "GET",
        headers: { accept, "user-agent": "magpie" },
        redirect: "manual",
        signal,
      })
    } catch {
      return null
    }
    if (!response || typeof response !== "object") return null
    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers?.get?.("location")
      try { await response.body?.cancel?.() } catch {}
      if (!location || hop === MAX_REDIRECTS) return null
      const next = safeCandidateUrl(location, siteUrl, current)
      if (!next || /^data:/i.test(next)) return null
      current = next
      continue
    }
    return { response, url: current }
  }
  return null
}

async function fetchPublicSettings(site, siteUrl, ctx) {
  const parsePayload = async (target, { requireNewApi = false } = {}) => {
    const fetched = await fetchSafe(target, siteUrl, { ...ctx, accept: "application/json" })
    if (!fetched || fetched.response.status !== 200) return null
    const bytes = await readBoundedBytes(fetched.response, MAX_META_BODY)
    if (!bytes) return null
    let parsed
    try { parsed = JSON.parse(new TextDecoder().decode(bytes)) } catch { return null }
    if (!parsed || typeof parsed !== "object") return null
    if (requireNewApi && parsed.success === false) return null
    const payload = parsed.data && typeof parsed.data === "object" ? parsed.data : parsed
    if (!payload || typeof payload !== "object") return null
    const logoRaw = typeof payload.site_logo === "string" && payload.site_logo.trim()
      ? payload.site_logo
      : typeof payload.logo === "string" && payload.logo.trim()
        ? payload.logo
        : typeof payload.favicon === "string" ? payload.favicon : ""
    const nameRaw = typeof payload.site_name === "string"
      ? payload.site_name
      : typeof payload.system_name === "string" ? payload.system_name : ""
    const siteName = cleanSiteName(nameRaw)
    return { logo: logoRaw.trim(), siteName }
  }
  const sub2api = await parsePayload(`${site}/api/v1/settings/public`)
  if (sub2api) return sub2api
  const newApi = await parsePayload(`${site}/api/status`, { requireNewApi: true })
  return newApi ?? { logo: "", siteName: "" }
}

async function fetchPageMeta(site, siteUrl, ctx) {
  const target = `${site}/`
  const fetched = await fetchSafe(target, siteUrl, { ...ctx, accept: "text/html" })
  if (!fetched || fetched.response.status !== 200) return { icons: [], title: "" }
  const bytes = await readBoundedBytes(fetched.response, MAX_META_BODY)
  if (!bytes) return { icons: [], title: "" }
  const html = new TextDecoder().decode(bytes)
  return {
    icons: parsePageIcons(html, fetched.url || target),
    title: parsePageTitle(html),
  }
}

async function resolveCandidate(candidate, siteUrl, ctx) {
  if (/^data:image\//i.test(candidate)) {
    return decodeDataImageUri(candidate) ?? ""
  }
  const safeUrl = safeCandidateUrl(candidate, siteUrl)
  if (!safeUrl) return ""
  const fetched = await fetchSafe(safeUrl, siteUrl, { ...ctx, accept: "image/*" })
  if (!fetched || fetched.response.status !== 200) return ""
  const bytes = await readBoundedBytes(fetched.response, MAX_ICON_BYTES)
  if (!bytes) return ""
  const mime = detectImageMime(bytes)
  if (!mime) return ""
  if (bytes.byteLength <= MAX_INLINE_BYTES) {
    const dataUri = `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`
    if (dataUri.length <= MAX_ICON_STRING) return dataUri
  }
  return validateIconValue(fetched.url || safeUrl)
}

function makeBudgetSignal(signal, timeoutMs) {
  const ms = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_ICON_TIMEOUT
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  if (signal?.aborted) controller.abort()
  else signal?.addEventListener?.("abort", onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(), ms)
  timer.unref?.()
  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timer)
      signal?.removeEventListener?.("abort", onAbort)
    },
  }
}

export async function discoverSiteIcon(site, opts = {}) {
  let canonical
  try { canonical = normalizeSite(site) } catch { return { icon: "", siteName: "" } }
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch
  if (typeof fetchImpl !== "function") return { icon: "", siteName: "" }
  const siteUrl = new URL(`${canonical}/`)
  const budget = makeBudgetSignal(opts.signal, opts.timeoutMs)
  const ctx = { fetchImpl, signal: budget.signal }
  try {
    const settings = await fetchPublicSettings(canonical, siteUrl, ctx)
    let siteName = settings.siteName
    let icon = ""
    const tried = new Set()
    const tryCandidate = async (raw) => {
      if (!raw || budget.signal.aborted) return ""
      const safe = safeCandidateUrl(raw, siteUrl)
      if (!safe || tried.has(safe)) return ""
      tried.add(safe)
      return await resolveCandidate(safe, siteUrl, ctx)
    }
    if (settings.logo) {
      icon = await tryCandidate(settings.logo)
    }
    if ((!icon || !siteName) && !budget.signal.aborted) {
      const pageMeta = await fetchPageMeta(canonical, siteUrl, ctx)
      if (!siteName && pageMeta.title) siteName = pageMeta.title
      if (!icon) {
        for (const candidate of pageMeta.icons) {
          icon = await tryCandidate(candidate)
          if (icon) break
        }
      }
    }
    if (!icon && !budget.signal.aborted) {
      for (const fallback of [`${canonical}/favicon.ico`, `${siteUrl.origin}/favicon.ico`]) {
        icon = await tryCandidate(fallback)
        if (icon) break
      }
    }
    return { icon, siteName }
  } catch {
    return { icon: "", siteName: "" }
  } finally {
    budget.cleanup()
  }
}
