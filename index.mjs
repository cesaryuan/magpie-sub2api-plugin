import {
  ApiError, ID, apiBase, checkinOnce, login, meta, normalizeSite, readModelKey, request, usageOnce,
} from "./internal.mjs"
import { MODEL_DEFAULTS, modelsFromList } from "./models.mjs"

const LABEL = "Sub2API"
const PROTOCOL_OPTIONS = [
  { label: "自动（按站点分组）", value: "auto" },
  { label: "OpenAI Responses", value: "responses" },
  { label: "Anthropic Messages", value: "messages" },
  { label: "OpenAI Chat Completions", value: "chat" },
]
const PROTOCOLS = new Set(["auto", "responses", "messages", "chat"])

function protocolChoice(value) {
  return PROTOCOLS.has(value) ? value : "auto"
}

function autoNpm(platform) {
  const name = String(platform ?? "").toLowerCase()
  if (name.includes("anthropic") || name.includes("claude")) return "@ai-sdk/anthropic"
  if (name.includes("openai") || name.includes("grok")) return "@ai-sdk/openai"
  return "@ai-sdk/openai-compatible"
}

function protocolNpm(choice, platform) {
  if (choice === "messages") return "@ai-sdk/anthropic"
  if (choice === "responses") return "@ai-sdk/openai"
  if (choice === "chat") return "@ai-sdk/openai-compatible"
  return autoNpm(platform)
}

function protocolForAuth(auth) {
  return protocolNpm(protocolChoice(meta(auth, "protocol")), meta(auth, "apiPlatform"))
}

function safeMessage(error) {
  return error instanceof ApiError ? error.message : "Sub2API 操作失败"
}

function errorBody(status, code, message) {
  return Response.json({ error: { type: "invalid_request_error", code, message } }, { status })
}

function badTarget(code = "sub2api_model_host_rejected", message = "模型请求目标不属于已配置的 Sub2API 站点") {
  return errorBody(403, code, message)
}

function modelRequest(input, init = {}, site, key) {
  const raw = input instanceof Request ? input.url : String(input)
  if (raw.includes("#") || raw.includes("\\") || /%2e/i.test(raw) || /(?:^|[\\/])\.\.?(?:[\\/]|$)/.test(raw)) {
    return { error: errorBody(400, "sub2api_model_url_invalid", "模型请求地址无效") }
  }
  let url, base
  try {
    url = new URL(raw)
    base = new URL(apiBase(site))
  } catch {
    return { error: errorBody(400, "sub2api_model_url_invalid", "模型请求地址无效") }
  }
  if (url.username || url.password || url.hash) return { error: errorBody(400, "sub2api_model_url_invalid", "模型请求地址无效") }
  if (url.origin !== base.origin || !(url.pathname === base.pathname || url.pathname.startsWith(base.pathname + "/"))) {
    return { error: badTarget() }
  }
  let request
  try {
    request = input instanceof Request
      ? (Object.keys(init).length ? new Request(input, init) : new Request(input))
      : new Request(url, init)
    const headers = new Headers(request.headers)
    for (const name of ["cookie", "x-api-key", "proxy-authorization"]) headers.delete(name)
    headers.set("authorization", `Bearer ${key}`)
    request = new Request(request, { headers, redirect: "error" })
  } catch {
    return { error: errorBody(400, "sub2api_model_request_invalid", "模型请求构造失败") }
  }
  return { request }
}

async function runModelRequest({ input, init, site, key }) {
  const built = modelRequest(input, init, site, key)
  if (built.error) return built.error
  try {
    return await fetch(built.request)
  } catch (error) {
    if (built.request.signal?.aborted || error?.name === "AbortError") throw error
    return errorBody(502, "sub2api_model_upstream_error", "请求 Sub2API 模型接口失败")
  }
}

export default async function Sub2APIPlugin(input) {
  const save = async (auth) => {
    try {
      await input?.client?.auth?.set?.({ path: { id: ID }, body: auth })
    } catch {
      // Tokens remain usable for this operation when Magpie cannot persist them.
    }
  }

  return {
    config(config) {
      config.provider ??= {}
      config.provider[ID] ??= {
        name: LABEL,
        npm: "@ai-sdk/openai-compatible",
        api: "https://sub2api.invalid/v1",
        models: {},
      }
    },

    auth: {
      provider: ID,
      methods: [
        {
          type: "api",
          keyless: true,
          label: "Sub2API 站点账号",
          prompts: [
            {
              type: "text", key: "site", message: "Sub2API 站点地址（根地址，不含 /api/v1 或 /v1）",
              placeholder: "https://sub2api.example.com",
              validate(value) {
                try { normalizeSite(value); return undefined } catch { return "请输入有效的 HTTPS 站点根地址（本机回环测试可使用 HTTP）" }
              },
            },
            {
              type: "text", key: "email", message: "Sub2API 登录邮箱",
              validate: (value) => String(value ?? "").includes("@") ? undefined : "请输入登录邮箱",
            },
            {
              type: "password", key: "password", message: "Sub2API 登录密码（仅用于站点登录，不会发送给模型接口）",
              validate: (value) => String(value ?? "") ? undefined : "请输入登录密码",
            },
            {
              type: "select", key: "protocol",
              message: "模型接口协议（auto：Anthropic→Messages，OpenAI/Grok→Responses，其他→Chat）",
              options: PROTOCOL_OPTIONS,
            },
          ],
          async authorize(inputs, { signal } = {}) {
            try {
              const site = normalizeSite(inputs?.site)
              const auth = await login(site, inputs?.email, inputs?.password, { signal })
              const selected = await readModelKey(auth, { signal })
              const protocol = protocolChoice(inputs?.protocol)
              const rawEmail = auth.metadata.email, identitySite = auth.metadata.site
              auth.key = selected.key
              auth.metadata = {
                ...auth.metadata,
                email: `${rawEmail} · ${identitySite}`,
                loginEmail: rawEmail,
                apiKeyId: selected.id,
                ...(selected.platform ? { apiPlatform: selected.platform } : {}),
                protocol,
              }
              return { type: "success", key: selected.key, metadata: auth.metadata }
            } catch (error) {
              return { type: "failed", error: safeMessage(error) }
            }
          },
        },
      ],

      async loader(getAuth) {
        const initial = await getAuth()
        const baseURL = apiBase(meta(initial, "site"))
        const apiKey = typeof initial?.key === "string" ? initial.key.trim() : ""
        return {
          baseURL,
          apiKey,
          async fetch(input, init = {}) {
            const auth = await getAuth()
            const site = meta(auth, "site")
            const key = typeof auth?.key === "string" ? auth.key.trim() : ""
            if (!site) return badTarget("sub2api_site_missing", "Sub2API 站点缺失，请重新登录")
            if (!key) return errorBody(401, "sub2api_model_key_missing", "Sub2API 模型 Key 缺失，请重新登录")
            return runModelRequest({ input, init, site, key })
          },
        }
      },

      async usage(getAuth, _provider, { signal } = {}) {
        return usageOnce(await getAuth(), { signal, save })
      },

      async checkin(getAuth, _provider, { signal } = {}) {
        return checkinOnce(await getAuth(), { signal, save })
      },
    },

    provider: {
      id: ID,
      async models(provider, { auth, signal } = {}) {
        if (!auth) return {}
        const site = meta(auth, "site"), key = typeof auth.key === "string" ? auth.key.trim() : ""
        if (!site || !key) throw new Error("Sub2API 模型 Key 缺失，请重新登录")
        try {
          const list = await request(site, "/v1/models", { token: key, format: "openai", signal })
          const models = modelsFromList(list, { apiUrl: apiBase(site), npm: protocolForAuth(auth) })
          return models ?? {}
        } catch {
          throw new Error("Sub2API 模型列表读取失败")
        }
      },
    },
  }
}

export const _internal = { protocolChoice, protocolNpm, protocolForAuth, modelRequest, safeMessage, MODEL_DEFAULTS }