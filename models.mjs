export const MODEL_DEFAULTS = {
  limit: { context: 0, output: 0 },
  tool_call: true,
  reasoning: true,
}

const BLOCKED_IDS = new Set(["__proto__", "constructor", "prototype"])
const positive = (value) => typeof value === "number" && Number.isFinite(value) && value > 0
const LEGACY_MARKER = "@sub2api:"
const IMAGES_API_MARKERS = [
  "image",
  "imagen",
  "imagine",
  "dall-e",
  "flux",
  "seedream",
  "cogview",
  "stable-diffusion",
  "sdxl",
  "wanx",
  "wan2",
  "kolors",
  "hidream",
  "banana",
  "sensenova-u1",
]
// Matches Magpie catalog.ImagesAPI: models drawn on an OpenAI-shaped images API or :predict,
// not Gemini generateContent image models (e.g. gemini-3.1-flash-image, gemini-nano-banana-2.1).
const DEDICATED_IMAGES_API_MARKERS = [
  "gpt-image",
  "chatgpt-image",
  "dall-e",
  "imagen",
  "imagine",
  "qwen-image",
  "wanx",
  "wan2",
  "seedream",
  "cogview",
  "flux",
  "stable-diffusion",
  "sdxl",
  "kolors",
  "hidream",
  "sensenova-u1",
  "hy-image",
  "h3-image",
]

function bareModelId(id) {
  const lower = String(id ?? "").toLowerCase()
  const slash = lower.lastIndexOf("/")
  return slash >= 0 ? lower.slice(slash + 1) : lower
}

function isVideoModelId(id) {
  const lower = String(id ?? "").toLowerCase()
  if (lower.includes("sora")) return true
  const words = lower.split(/[^a-z0-9]+/)
  return words.some((word) => word === "video" || word === "t2v" || word === "i2v")
}

function isNonImageUtilityId(id) {
  const lower = String(id ?? "").toLowerCase()
  return lower.includes("embed") || lower.includes("rerank") || lower.includes("whisper") ||
    lower.includes("transcribe") || lower.includes("deep-research") ||
    lower.startsWith("tts-") || lower.includes("-tts")
}

function isImagesApiModelId(id) {
  const lower = String(id ?? "").toLowerCase()
  if (!lower || isVideoModelId(lower) || isNonImageUtilityId(lower)) return false
  const bare = bareModelId(lower)
  if (bare === "z-image" || bare.startsWith("z-image-")) return true
  return IMAGES_API_MARKERS.some((marker) => lower.includes(marker))
}

function outputModalitiesOf(item) {
  const candidates = [
    item?.modalities?.output,
    item?.output_modalities,
    item?.architecture?.output_modalities,
  ]
  for (const list of candidates) {
    if (!Array.isArray(list) || !list.length) continue
    const normalized = list
      .filter((entry) => typeof entry === "string")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean)
    if (normalized.length) return normalized
  }
  const capsOut = item?.capabilities?.output
  if (capsOut && typeof capsOut === "object" && !Array.isArray(capsOut)) {
    const keys = Object.keys(capsOut)
      .filter((key) => capsOut[key] === true)
      .map((key) => key.trim().toLowerCase())
    if (keys.length) return keys
  }
  return null
}

function isDeclaredImageOnly(item) {
  const outputs = outputModalitiesOf(item)
  if (outputs) {
    return outputs.includes("image") && !outputs.includes("text") && !outputs.includes("video")
  }
  const type = typeof item?.type === "string" ? item.type.trim().toLowerCase() : ""
  if (type === "image" || type === "image_generation" || type === "image-generation") return true
  const kind = typeof item?.model_type === "string" ? item.model_type.trim().toLowerCase() : ""
  if (kind === "image" || kind === "image_generation" || kind === "image-generation") return true
  return false
}

function isDedicatedImagesApiModelId(id) {
  const lower = String(id ?? "").toLowerCase()
  if (!lower || isVideoModelId(lower) || isNonImageUtilityId(lower)) return false
  const bare = bareModelId(lower)
  if (bare === "z-image" || bare.startsWith("z-image-")) return true
  return DEDICATED_IMAGES_API_MARKERS.some((marker) => lower.includes(marker))
}

export function isImageOnlyModel(item) {
  const id = typeof item === "string" ? item : item?.id
  if (typeof id !== "string" || !id.trim()) return false
  if (isVideoModelId(id)) return false
  if (isImagesApiModelId(id)) return true
  if (item && typeof item === "object") return isDeclaredImageOnly(item)
  return false
}

/** Return true for Gemini generateContent image models (recognized by Magpie pluginDrawsGemini). */
export function isGeminiImageModel(item) {
  const id = typeof item === "string" ? item : item?.id
  if (!isImageOnlyModel(item)) return false
  return !isDedicatedImagesApiModelId(id)
}

/** Return true for chat-capable models (excluding image-only, video, embedding, rerank, and audio utility models). */
export function isChatModelItem(item) {
  const id = typeof item === "string" ? item.trim() : typeof item?.id === "string" ? item.id.trim() : ""
  if (!id || BLOCKED_IDS.has(id)) return false
  if (isVideoModelId(id) || isNonImageUtilityId(id)) return false
  if (isImageOnlyModel(item)) return false
  return true
}

function encodeId(value) {
  return encodeURIComponent(String(value))
}

function groupToken(source) {
  if (source.groupId !== undefined && source.groupId !== null) return `g${encodeId(source.groupId)}`
  return `k${encodeId(source.keyId ?? "active")}`
}

function labelText(value) {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80)
    : ""
}

function parseRateMultiplier(...candidates) {
  for (const value of candidates) {
    let n
    if (typeof value === "number") n = value
    else if (typeof value === "string" && value.trim()) n = Number(value.trim())
    else continue
    if (Number.isFinite(n) && n >= 0 && n <= 10_000) return Number(n.toFixed(6))
  }
  return undefined
}

export function formatRateMultiplier(rate) {
  const n = parseRateMultiplier(rate)
  if (n === undefined) return ""
  return `${Number(n.toFixed(4))}x`
}

function groupLabel(entry) {
  if (entry.groupName) return `分组 ${entry.groupName}`
  if (entry.groupId !== undefined && entry.groupId !== null) return `分组 ${entry.groupId}`
  if (entry.keyIds.length) return `Key ${entry.keyIds[0]}`
  return "分组"
}

function itemValue(item) {
  if (!item || typeof item !== "object" || typeof item.id !== "string") return null
  const id = item.id.trim()
  if (!id || BLOCKED_IDS.has(id)) return null
  const context = [item.context_length, item.context_window].find(positive)
  const output = [item.max_output_tokens, item.max_tokens].find(positive)
  const name = typeof item.name === "string" && item.name.trim() ? item.name.trim() : id
  const imageOnly = isImageOnlyModel(item)
  const rateMultiplier = parseRateMultiplier(
    item.effective_rate_multiplier,
    item.resolved_rate_multiplier,
    item.user_rate_multiplier,
    item.rate_multiplier,
    item.multiplier,
    item.model_ratio,
  )
  return { id, name, context, output, imageOnly, ...(rateMultiplier !== undefined ? { rateMultiplier } : {}) }
}

function mergeItem(current, next) {
  if (!current) return next
  const realNames = [current.name, next.name]
    .filter((name) => typeof name === "string" && name && name !== current.id && name !== next.id)
    .sort()
  const rateMultiplier = current.rateMultiplier !== undefined ? current.rateMultiplier : next.rateMultiplier
  return {
    id: current.id,
    name: realNames[0] ?? current.id,
    context: positive(current.context) && positive(next.context)
      ? Math.max(current.context, next.context)
      : positive(current.context) ? current.context : next.context,
    output: positive(current.output) && positive(next.output)
      ? Math.max(current.output, next.output)
      : positive(current.output) ? current.output : next.output,
    imageOnly: Boolean(current.imageOnly || next.imageOnly),
    ...(rateMultiplier !== undefined ? { rateMultiplier } : {}),
  }
}

function buildCatalog(sources, options = {}) {
  const namespaced = options.namespace !== false
  const groups = new Map()
  for (const source of Array.isArray(sources) ? sources : []) {
    if (!source || !Array.isArray(source.items)) continue
    const hasResolver = typeof source.resolveNpm === "function"
    if (!hasResolver && typeof source.npm !== "string") continue
    const token = groupToken(source)
    for (const raw of source.items) {
      const item = itemValue(raw)
      if (!item) continue
      const resolvedNpm = hasResolver ? source.resolveNpm(item, raw) : source.npm
      if (typeof resolvedNpm !== "string" || !resolvedNpm) continue
      if (!groups.has(item.id)) groups.set(item.id, new Map())
      const byGroup = groups.get(item.id)
      const sourceRate = parseRateMultiplier(source.rateMultiplier, source.rate_multiplier)
      if (!byGroup.has(token)) {
        byGroup.set(token, {
          groupId: source.groupId,
          groupName: labelText(source.groupName),
          ...(sourceRate !== undefined ? { rateMultiplier: sourceRate } : {}),
          npm: resolvedNpm,
          item: null,
          keyIds: new Set(),
        })
      }
      const entry = byGroup.get(token)
      if (!entry.groupName) entry.groupName = labelText(source.groupName)
      if (entry.rateMultiplier === undefined && sourceRate !== undefined) entry.rateMultiplier = sourceRate
      entry.item = mergeItem(entry.item, item)
      if (typeof source.keyId === "number" || typeof source.keyId === "string") entry.keyIds.add(String(source.keyId))
    }
  }

  const upstreamIds = [...groups.keys()].sort()
  const used = new Set()
  const models = Object.create(null)
  const routes = Object.create(null)

  for (const upstreamId of upstreamIds) {
    const entries = [...groups.get(upstreamId).entries()]
      .map(([token, entry]) => ({ token, ...entry, keyIds: [...entry.keyIds].sort() }))
      .sort((a, b) => a.token.localeCompare(b.token))
    for (const entry of entries) {
      const group = entry.token
      const chosenKey = entry.keyIds[0]
      const apiToken = group.startsWith("g") && chosenKey ? `${group}:k${encodeId(chosenKey)}` : group
      const apiId = namespaced ? `${apiToken}/${upstreamId}` : upstreamId
      const exposedId = entries.length === 1 ? upstreamId : apiId
      if (used.has(exposedId) || BLOCKED_IDS.has(exposedId)) continue
      used.add(exposedId)
      const item = entry.item
      const imageOnly = Boolean(item.imageOnly)
      const geminiImage = imageOnly && entry.npm === "@ai-sdk/google" && !isDedicatedImagesApiModelId(item.id)
      const modelNpm = imageOnly ? (geminiImage ? "@ai-sdk/google" : "@ai-sdk/openai-compatible") : entry.npm
      const baseName = entries.length > 1 ? `${item.name} \u00b7 ${groupLabel(entry)}` : item.name
      const rateText = formatRateMultiplier(item.rateMultiplier !== undefined ? item.rateMultiplier : entry.rateMultiplier)
      const displayName = rateText ? `${baseName} \u00b7 ${rateText}` : baseName
      const model = {
        id: exposedId,
        name: displayName,
        limit: {
          context: positive(item.context) ? item.context : MODEL_DEFAULTS.limit.context,
          output: positive(item.output) ? item.output : MODEL_DEFAULTS.limit.output,
        },
        capabilities: imageOnly
          ? {
              temperature: false,
              toolcall: false,
              reasoning: false,
              input: { text: true, image: true },
              output: { text: false, image: true },
            }
          : {
              temperature: true,
              toolcall: true,
              reasoning: true,
              input: { text: true },
              output: { text: true },
            },
        tool_call: !imageOnly,
        reasoning: !imageOnly,
      }
      if (entries.length > 1 && namespaced) {
        model.former = [`${upstreamId}${LEGACY_MARKER}${apiToken}`]
      }
      const modelApiUrl = typeof options.apiUrlForNpm === "function"
        ? options.apiUrlForNpm(modelNpm)
        : options.apiUrl
      if (typeof modelApiUrl === "string" && modelApiUrl) {
        model.api = { id: apiId, url: modelApiUrl, npm: modelNpm }
      }
      Object.defineProperty(models, exposedId, { value: model, enumerable: true, configurable: true, writable: true })
      const route = {
        id: upstreamId,
        npm: modelNpm,
        keys: entry.keyIds,
        ...(imageOnly ? { imageOnly: true } : {}),
      }
      Object.defineProperty(routes, apiId, { value: route, enumerable: true, configurable: true, writable: true })
    }
  }

  return {
    models: Object.keys(models).length ? models : null,
    routes,
  }
}

export function catalogFromSources(sources, options = {}) {
  return buildCatalog(sources, options)
}

export function modelsFromSources(sources, options = {}) {
  return buildCatalog(sources, options).models
}

export function modelsFromList(payload, options = {}) {
  const data = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : null
  if (!data) return null
  return modelsFromSources([{
    items: data,
    npm: options.npm || "@ai-sdk/openai-compatible",
    keyId: options.keyId,
  }], { ...options, namespace: false })
}
