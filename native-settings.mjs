import { spawn } from "node:child_process"
import { createServer } from "node:http"
import { randomUUID, timingSafeEqual } from "node:crypto"
import { readFileSync } from "node:fs"
import { ApiError, normalizeSite } from "./internal.mjs"

const PLAN_TTL = 120_000
const ASSETS = new Map([
  ["/", ["ui/settings.html", "text/html; charset=utf-8"]],
  ["/index.html", ["ui/settings.html", "text/html; charset=utf-8"]],
  ["/settings.html", ["ui/settings.html", "text/html; charset=utf-8"]],
  ["/_magpie/bridge.js", ["ui/bridge-shim.js", "text/javascript; charset=utf-8"]],
  ["/app.js", ["ui/app.js", "text/javascript; charset=utf-8"]],
  ["/style.css", ["ui/style.css", "text/css; charset=utf-8"]],
  ["/icon.svg", ["ui/icon.svg", "image/svg+xml; charset=utf-8"]],
])

/** Compare the per-installation capability without leaking it or accepting partial matches. */
function authorized(request, key) {
  const actual = Buffer.from(request.headers.authorization ?? "")
  const expected = Buffer.from(`Bearer ${key}`)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/** Read a bounded JSON payload, including browser-token JSON pasted into the form. */
async function readInput(request) {
  let bytes = 0
  const chunks = []
  for await (const chunk of request) {
    bytes += chunk.length
    if (bytes > 64 * 1024) throw new Error("请求内容过长")
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"))
  } catch {
    throw new Error("请求格式无效")
  }
}

/** Resolve the validated API keys management URL for a configured Sub2API or New API site. */
export function resolveKeysPageUrl(site, siteType = "sub2api") {
  const base = normalizeSite(site)
  return siteType === "newapi" ? `${base}/console/token` : `${base}/keys`
}

/** Choose the OS-native detached command to open an external URL without a shell. */
export function externalOpenCommand(url, platform = process.platform) {
  if (platform === "win32") {
    return { command: "rundll32.exe", args: ["url.dll,FileProtocolHandler", url] }
  }
  if (platform === "darwin") {
    return { command: "open", args: [url] }
  }
  return { command: "xdg-open", args: [url] }
}

/** Launch an external URL in the user's default browser without invoking a shell. */
async function openExternalUrl(url) {
  const { command, args } = externalOpenCommand(url)
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true })
    child.once("error", () => {
      reject(new ApiError("open_failed", "无法自动打开浏览器，请手动访问该站点"))
    })
    child.once("spawn", () => {
      child.unref()
      resolve()
    })
  })
}

/** Serve the sync settings and the authenticated preview/apply endpoints. */
export function createNativeSettings({ key, expires, list, siteMetaList, balances, siteRechargeRate, prepare, apply, reauth, applied, openUrl = openExternalUrl }) {
  const plans = new Map()
  return createServer(async (request, response) => {
    const origin = request.headers.origin
    const host = request.headers.host
    // Magpie's web proxy rewrites Host to this exact loopback address.
    if (host !== `127.0.0.1:${request.socket.localPort}` || (origin && origin !== "null")) {
      response.writeHead(403).end()
      return
    }
    const route = request.url.split("?")[0]
    response.setHeader("Cache-Control", "no-store")
    response.setHeader("Referrer-Policy", "no-referrer")
    response.setHeader("X-Content-Type-Options", "nosniff")
    const loopback = `http://127.0.0.1:${request.socket.localPort}`
    response.setHeader("Content-Security-Policy", `sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; default-src 'none'; script-src 'self' ${loopback}; style-src 'self' ${loopback} 'unsafe-inline'; img-src 'self' ${loopback} data:; connect-src 'self' ${loopback}; base-uri 'none'; form-action 'none'`)
    const asset = ASSETS.get(route)
    if (request.method === "GET" && asset) {
      try {
        const body = readFileSync(new URL(asset[0], import.meta.url))
        response.setHeader("Content-Type", asset[1])
        // A sandboxed frame has an opaque origin, even for its own service assets.
        response.setHeader("Access-Control-Allow-Origin", "null")
        response.end(body)
      } catch {
        response.writeHead(404).end()
      }
      return
    }

    /** Send a JSON response without serializing the internal plan or its credentials. */
    function json(status, value) {
      response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" })
      response.end(JSON.stringify(value))
    }

    if (!["/api/accounts", "/api/site-meta", "/api/balances", "/api/site-recharge-rate", "/api/open-url", "/api/preview", "/api/apply", "/api/reauth"].includes(route)) return json(404, { error: "页面不存在" })
    response.setHeader("Access-Control-Allow-Origin", "null")
    if (request.method === "OPTIONS") {
      response.writeHead(204, {
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "authorization, content-type",
      }).end()
      return
    }
    if (Date.now() >= expires || !authorized(request, key)) {
      return json(403, { error: "同步页面授权已过期或变更，请返回设置页重新打开" })
    }

    try {
      if (route === "/api/accounts" && request.method === "GET") return json(200, list())
      if (route === "/api/site-meta" && request.method === "GET") {
        return json(200, typeof siteMetaList === "function" ? await siteMetaList() : { sites: [] })
      }
      if (route === "/api/balances" && request.method === "GET") {
        return json(200, typeof balances === "function" ? await balances({}) : { balances: {} })
      }
      if (request.method !== "POST") return json(405, { error: "请求方式不受支持" })
      const input = await readInput(request)
      if (route === "/api/balances") {
        const account = typeof input?.account === "string" ? input.account : ""
        const force = input?.force === true
        return json(200, typeof balances === "function" ? await balances({ account, force }) : { balances: {} })
      }
      if (route === "/api/site-recharge-rate") {
        const site = normalizeSite(input?.site)
        const slot = typeof input?.slot === "string" ? input.slot : ""
        const rawTimeout = input?.timeoutMs
        const timeoutMs = typeof rawTimeout === "number" && Number.isFinite(rawTimeout) && rawTimeout > 0
          ? Math.max(500, Math.min(10_000, Math.round(rawTimeout)))
          : undefined
        if (typeof siteRechargeRate !== "function") {
          return json(200, { ok: false, reason: "unsupported", message: "当前服务不支持读取站点充值配置，请手动填写。" })
        }
        return json(200, await siteRechargeRate({ site, slot, ...(timeoutMs ? { timeoutMs } : {}) }))
      }
      if (route === "/api/open-url") {
        const url = resolveKeysPageUrl(input?.site, input?.siteType)
        try {
          await openUrl(url)
        } catch (err) {
          if (err instanceof ApiError) throw err
          throw new ApiError("open_failed", "无法自动打开浏览器，请手动访问该站点")
        }
        return json(200, { ok: true, url })
      }
      const now = Date.now()
      for (const [id, entry] of plans) if (entry.expires <= now) plans.delete(id)
      if (route === "/api/preview") {
        if (typeof input?.account !== "string" || !["plugin", "site", "group", "delete", "disable"].includes(input.mode)) {
          throw new Error("请选择账号和供应商模式")
        }
        if ((input.mode === "delete" || input.mode === "disable") && !input.account) {
          throw new Error(input.mode === "disable" ? "请选择要禁用的站点账号" : "请选择要删除的账号")
        }
        const plan = await prepare(input)
        const id = randomUUID()
        // Limit retained snapshots containing native API keys if previews are abandoned.
        if (plans.size >= 16) plans.delete(plans.keys().next().value)
        const expiry = setTimeout(() => plans.delete(id), PLAN_TTL)
        expiry.unref()
        plans.set(id, { plan, expires: Date.now() + PLAN_TTL })
        return json(200, {
          id, changes: plan.changes, references: plan.references, account: plan.account,
          label: plan.label, saveSession: plan.saveSession,
          ...(plan.applyConfig ? { applyConfig: true } : {}),
          ...(typeof plan.autoTopUpRate === "number" && plan.autoTopUpRate > 0 ? { autoTopUpRate: plan.autoTopUpRate } : {}),
          ...(plan.removeAccount ? { removeAccount: true } : {}),
          ...(plan.disableSite ? { disableSite: true } : {}),
        })
      }
      if (route === "/api/reauth") {
        if (typeof reauth !== "function") {
          return json(400, { error: "当前服务不支持更新登录凭据，请重新登录" })
        }
        return json(200, await reauth(input))
      }
      if (route === "/api/apply") {
        const entry = plans.get(input?.id)
        if (!entry) return json(409, { error: "预览已过期，请重新预览" })
        plans.delete(input.id)
        await apply(entry.plan)
        applied?.(entry.plan.changes, entry.plan)
        return json(200, { changes: entry.plan.changes })
      }
      return json(405, { error: "请求方式不受支持" })
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : error?.name === "TimeoutError"
          ? "请求超时，请稍后重试"
          : error?.name === "AbortError"
            ? "请求已取消"
            : typeof error?.code === "string" && /^E[A-Z0-9]+$/.test(error.code)
              ? "无法读取或写入供应商配置，请检查 Magpie 配置目录的权限"
              : (error?.message || "操作失败")
      return json(400, { error: message })
    }
  })
}

const activeServers = new Map()

/** Listen only on loopback, retrying briefly while a previous Magpie host exits. */
export async function startNativeSettings(context, port, log) {
  const prev = activeServers.get(port)
  if (prev) {
    activeServers.delete(port)
    prev.closeAllConnections?.()
    await new Promise((resolve) => prev.close(() => resolve()))
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    const server = createNativeSettings(context)
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject)
        server.listen(port, "127.0.0.1", resolve)
      })
      activeServers.set(port, server)
      server.once("close", () => {
        if (activeServers.get(port) === server) activeServers.delete(port)
      })
      server.unref()
      return
    } catch (error) {
      if (error.code !== "EADDRINUSE" || attempt === 7) {
        log(`原生供应商设置页服务无法监听端口 ${port} (${error.code ?? "listen"})`, "error")
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  }
}
