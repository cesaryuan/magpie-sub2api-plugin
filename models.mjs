export const MODEL_DEFAULTS = {
  limit: { context: 200000, output: 8192 },
  tool_call: true,
  reasoning: true,
}

const BLOCKED_IDS = new Set(["__proto__", "constructor", "prototype"])
const positive = (value) => typeof value === "number" && Number.isFinite(value) && value > 0

export function modelsFromList(payload, options = {}) {
  const data = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : null
  if (!data) return null
  const models = Object.create(null)
  for (const item of data) {
    if (!item || typeof item !== "object" || typeof item.id !== "string") continue
    const id = item.id.trim()
    if (!id || BLOCKED_IDS.has(id)) continue
    const context = [item.context_length, item.context_window].find(positive) ?? MODEL_DEFAULTS.limit.context
    const output = [item.max_output_tokens, item.max_tokens].find(positive) ?? MODEL_DEFAULTS.limit.output
    const model = {
      id,
      name: typeof item.name === "string" && item.name.trim() ? item.name.trim() : id,
      limit: { context, output },
      capabilities: {
        temperature: true,
        toolcall: true,
        reasoning: true,
        input: { text: true },
        output: { text: true },
      },
      tool_call: true,
      reasoning: true,
    }
    if (typeof options.apiUrl === "string" && options.apiUrl) {
      model.api = { id, url: options.apiUrl, npm: options.npm || "@ai-sdk/openai-compatible" }
    }
    models[id] = model
  }
  return Object.keys(models).length ? models : null
}