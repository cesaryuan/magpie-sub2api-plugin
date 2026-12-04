import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { applyNativeProviders, planNativeProviders } from "../native-providers.mjs"
import { createNativeSettings } from "../native-settings.mjs"
import { createAccountSettings } from "../settings-accounts.mjs"

const SITE = "https://relay.example.test/prefix"
const ACCOUNT = "fixture@example.test"
const ACCESS = "synthetic-capability"
const GROUP_ONE = { id: 1, key: "sk-old-one", groupId: 1, groupName: "Group One", protocol: "anthropic" }
const GROUP_TWO = { id: 2, key: "sk-old-two", groupId: 2, groupName: "Group Two", protocol: "responses" }
const GROUP_THREE = { id: 3, key: "sk-new-three", groupId: 3, groupName: "Group Three", protocol: "responses" }

/** Create a disposable catalog for a signed-in relay. */
function fixture(t) {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), "sub2api-settings-"))
  t.after(() => fs.rmSync(configDir, { recursive: true, force: true }))
  return {
    configDir,
    file: path.join(configDir, "providers.json"),
    spec: { configDir, site: SITE, identity: ACCOUNT, name: "Example relay", mode: "group" },
  }
}

test("preview and confirm list exact additions, updates and removals while preserving edited cards", async (t) => {
  const { configDir, file, spec } = fixture(t)
  const initial = planNativeProviders({ ...spec, keys: [GROUP_ONE, GROUP_TWO] })
  assert.equal(fs.existsSync(file), false)
  applyNativeProviders(configDir, initial)
  const data = JSON.parse(fs.readFileSync(file, "utf8"))
  const [first, second] = data.providers
  const unrelated = { id: "other", key: "sk-other", chat: "https://other.example/v1" }
  first.was = [first.id]
  first.id = "renamed-relay"
  first.name = "Renamed relay"
  first.routing = "rotate"
  first.models = ["claude-example"]
  data.providers.push(unrelated)
  const original = JSON.stringify(data)
  fs.writeFileSync(file, original)

  const rotated = { ...GROUP_ONE, key: "sk-rotated-one" }
  const server = createNativeSettings({
    key: ACCESS, expires: Date.now() + 60_000, list: () => ({ accounts: [{ id: "account", label: ACCOUNT }] }),
    prepare: ({ mode, prune }) => planNativeProviders({ ...spec, mode, prune, keys: [rotated, GROUP_THREE] }),
    apply: (plan) => applyNativeProviders(configDir, plan),
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(() => server.close())
  const base = `http://127.0.0.1:${server.address().port}/api/`

  /** Call the page service with the same signed request as the settings frame. */
  async function request(route, body) {
    const result = await fetch(base + route, {
      method: "POST", headers: { Origin: "null", Authorization: "Bearer " + ACCESS },
      body: JSON.stringify(body),
    })
    return { status: result.status, ...(await result.json()) }
  }

  const denied = await fetch(base + "accounts")
  assert.equal(denied.status, 403)
  const kept = await request("preview", { account: "account", mode: "group", prune: false })
  assert.equal(kept.changes.deleted.length, 0)
  assert.ok(kept.changes.updated.some((item) => item.id === second.id && item.cleared))

  const params = { account: "account", mode: "group", prune: true }
  const preview = await request("preview", params)
  assert.deepEqual(preview.changes.created.map((item) => item.name), ["Example relay · Group Three"])
  assert.deepEqual(preview.changes.updated.map((item) => item.name), ["Renamed relay"])
  assert.deepEqual(preview.changes.deleted.map((item) => item.id), [second.id])
  assert.ok(!JSON.stringify(preview).includes(rotated.key))
  assert.equal(fs.readFileSync(file, "utf8"), original)

  const concurrent = JSON.stringify({ ...data, tag: "edit from another window" })
  fs.writeFileSync(file, concurrent)
  assert.equal((await request("apply", { id: preview.id })).status, 400)
  assert.equal(fs.readFileSync(file, "utf8"), concurrent)

  const refreshed = await request("preview", params)
  assert.equal((await request("apply", { id: refreshed.id })).status, 200)
  assert.equal((await request("apply", { id: refreshed.id })).status, 409)
  const saved = JSON.parse(fs.readFileSync(file, "utf8"))
  assert.equal(saved.providers.length, 3)
  assert.equal(saved.providers[0].routing, "rotate")
  assert.deepEqual(saved.providers[0].models, ["claude-example"])
  assert.equal(saved.providers[0].key, rotated.key)
  assert.equal(saved.providers[0].balancePath, "$remaining")
  assert.deepEqual(saved.providers.find((provider) => provider.id === unrelated.id), unrelated)
  assert.equal(saved.providers.find((provider) => provider.id === second.id), undefined)
  assert.equal(saved.deleted[0].name, second.name)
  assert.equal(saved.tag, "edit from another window")
})

test("site preview isolates same-email accounts on different relays and keeps protocol-specific keys", (t) => {
  const { configDir, file, spec } = fixture(t)
  const site = { ...spec, mode: "site", keys: [GROUP_ONE, GROUP_TWO] }
  applyNativeProviders(configDir, planNativeProviders(site))
  const otherSite = "https://second-relay.example.test"
  applyNativeProviders(configDir, planNativeProviders({ ...site, site: otherSite, keys: [GROUP_TWO] }))
  const { providers } = JSON.parse(fs.readFileSync(file, "utf8"))
  assert.equal(providers.length, 2)
  assert.equal(providers[0].keyProtocol, "anthropic")
  assert.equal(providers[0].keys[0].protocol, "responses")
  assert.equal(providers[1].website, otherSite)
  assert.equal(providers[1].responses, otherSite + "/v1")
  assert.equal(providers[1].anthropic, undefined)
})

test("switching a shared plugin login rolls back when removing the old login fails", async (t) => {
  const { configDir, file } = fixture(t)
  const authFile = path.join(configDir, "plugin-auth.json")
  const own = { type: "api", key: GROUP_ONE.key, metadata: { site: SITE, loginEmail: ACCOUNT } }
  const other = { type: "api", key: "sk-unrelated", metadata: { site: "https://other.example.test", loginEmail: ACCOUNT } }
  const initial = { sub2api: own, "sub2api#other": other }
  fs.writeFileSync(authFile, JSON.stringify(initial))
  const nativeConfig = JSON.stringify({ providers: [{ id: "sub2api", models: ["configured"] }] })
  fs.writeFileSync(file, nativeConfig)
  let failRemove = true
  const settings = createAccountSettings({
    input: {
      directory: configDir,
      client: { auth: {
        /** Emulate a Magpie auth save. */
        async set({ path: { id }, body }) {
          const data = JSON.parse(fs.readFileSync(authFile))
          fs.writeFileSync(authFile, JSON.stringify({ ...data, [id]: body }))
        },
        /** Inject failure when retiring the source while letting rollback clean up the new session. */
        async remove({ path: { id } }) {
          if (id === "sub2api" && failRemove) throw new Error("auth store busy")
          const data = JSON.parse(fs.readFileSync(authFile))
          delete data[id]
          fs.writeFileSync(authFile, JSON.stringify(data))
        },
      } },
    },
    slots: [{ id: "sub2api", name: "Sub2API", site: "" }],
    /** Use the signed-in account's usable key snapshot. */
    async readKeys(auth) { return { auth, keys: [GROUP_ONE] } },
    /** Keep fixtures on the configured protocol. */
    nativeProtocol(_auth, key) { return key.protocol },
    /** Read the account identity stored by Magpie. */
    extractRawEmail(auth) { return auth.metadata.loginEmail },
    /** Combine only public account labels. */
    formatAccountLabel(email, site) { return email + " " + site },
  })
  const account = settings.list().accounts.find((entry) => entry.site === SITE)
  const plan = await settings.prepare({ account: account.id, mode: "group" })
  assert.deepEqual(plan.changes.updated.map(({ id, accountOnly }) => ({ id, accountOnly })), [{ id: "sub2api", accountOnly: true }])
  assert.equal(plan.changes.deleted.length, 0)
  await assert.rejects(settings.apply(plan), /auth store busy/)
  assert.equal(fs.readFileSync(file, "utf8"), nativeConfig)
  assert.deepEqual(JSON.parse(fs.readFileSync(authFile)), initial)

  failRemove = false
  await settings.apply(await settings.prepare({ account: account.id, mode: "group" }))
  const saved = JSON.parse(fs.readFileSync(authFile))
  assert.equal(saved.sub2api, undefined)
  assert.deepEqual(saved["sub2api#other"], other)
  const listed = settings.list().accounts.find((entry) => entry.id === account.id)
  assert.equal(listed.mode, "group")
  assert.equal(listed.nativeIds.length, 1)
  const providers = JSON.parse(fs.readFileSync(file)).providers
  assert.deepEqual(providers.find((provider) => provider.id === "sub2api").models, ["configured"])
  assert.equal(providers.find((provider) => provider.anthropic === SITE).key, GROUP_ONE.key)
  assert.equal(listed.nativeIds[0], providers.find((provider) => provider.anthropic === SITE).id)
})

test("native providers use concise IDs, trailing #id key labels, group rate+key names, default unlisted & all models, and site>global config", async (t) => {
  const { configDir, file } = fixture(t)
  const keys = [
    { id: 12, name: "cc-main", key: "sk-claude-12", groupId: 7, groupName: "Claude", rateMultiplier: 0.5, protocol: "anthropic" },
    { id: 45, name: "codex-work", key: "sk-codex-45", groupId: 9, groupName: "Codex", rateMultiplier: 1.5, protocol: "responses" },
  ]
  const modelsByTarget = new Map([
    ["group:7", ["claude-sonnet-4-5", "claude-opus-4-5"]],
    ["group:9", ["gpt-5.2", "gpt-5.3-codex"]],
  ])

  // Global config sets topUpRate + proxy + routing; Site config overrides topUpRate + unlisted + maxConcurrency
  const plan = planNativeProviders({
    configDir,
    site: "https://wyz.example.test",
    identity: "user@example.test",
    name: "WYZ",
    keys,
    mode: "group",
    slotId: "sub2api-wyz",
    slotPinned: true,
    nativeConfig: {
      global: { topUpRate: 0.14, rateReadHours: 6, proxy: "direct", routing: "rotate", headers: { "X-Global": "1" }, contexts: "128k" },
      site: { topUpRate: 0.07, maxConcurrency: 4, extraBody: { service_tier: "default" }, replyHeaders: ["X-Trace-Id"] },
    },
    modelsByTarget,
  })
  applyNativeProviders(configDir, plan)
  const saved = JSON.parse(fs.readFileSync(file, "utf8")).providers
  assert.equal(saved.length, 2)

  // Short IDs: <slotId>-<keyId>
  assert.deepEqual(saved.map((p) => p.id), ["sub2api-wyz-12", "sub2api-wyz-45"])
  // Group display names include rate multiplier and key name
  assert.deepEqual(saved.map((p) => p.name), ["WYZ · Claude · 0.5x · cc-main", "WYZ · Codex · 1.5x · codex-work"])
  // Key labels place #id at the end
  assert.equal(saved[0].keyName, "Claude · cc-main · #12")
  assert.equal(saved[1].keyName, "Codex · codex-work · #45")
  // Built-in defaults: unlisted = true ("只通过路由分组使用"), models = all fetched chat models
  assert.equal(saved[0].unlisted, true)
  assert.deepEqual(saved[0].models, ["claude-sonnet-4-5", "claude-opus-4-5"])
  assert.deepEqual(saved[0].pickedFrom, ["claude-sonnet-4-5", "claude-opus-4-5"])
  assert.deepEqual(saved[1].models, ["gpt-5.2", "gpt-5.3-codex"])
  // Site overrides Global (topUpRate = 0.07 wins over 0.14), while inheriting untouched Global fields
  assert.equal(saved[0].topUpRate, 0.07)
  assert.equal(saved[0].rateReadHours, 6)
  assert.equal(saved[0].maxConcurrency, 4)
  assert.equal(saved[0].proxy, "direct")
  assert.equal(saved[0].routing, "rotate")
  assert.deepEqual(saved[0].headers, { "X-Global": "1" })
  assert.deepEqual(saved[0].contexts, { "*": 128000 })
  assert.deepEqual(saved[0].extraBody, { service_tier: "default" })
  assert.deepEqual(saved[0].replyHeaders, ["X-Trace-Id"])

  // Site (merged) mode uses the site's provider ID directly
  const sitePlan = planNativeProviders({
    configDir,
    site: "https://wyz.example.test",
    identity: "user@example.test",
    name: "WYZ",
    keys,
    mode: "site",
    exclusive: true,
    slotId: "sub2api-wyz",
    slotPinned: true,
    knownCards: plan.nativeCards,
    nativeConfig: { global: { unlisted: false }, site: {} },
    modelsByTarget: new Map([["site", ["claude-sonnet-4-5", "gpt-5.2"]]]),
  })
  applyNativeProviders(configDir, sitePlan)
  const merged = JSON.parse(fs.readFileSync(file, "utf8")).providers
  assert.equal(merged.length, 1)
  assert.equal(merged[0].id, "sub2api-wyz")
  assert.equal(merged[0].unlisted, undefined) // global explicitly set unlisted: false
  assert.deepEqual(merged[0].models, ["claude-sonnet-4-5", "gpt-5.2"])
  assert.equal(merged[0].keyName, "Claude · cc-main · #12")
  assert.equal(merged[0].keys[0].name, "Codex · codex-work · #45")
})

test("legacy GUID native cards and legacy #id key labels seamlessly migrate on sync while keeping old ID in was", async (t) => {
  const { createHash } = await import("node:crypto")
  const digest = (v) => createHash("sha256").update(v).digest("hex").slice(0, 20)
  const { configDir, file } = fixture(t)
  const site = "https://legacy.example.test"
  const identity = "legacy@example.test"
  const legacySiteId = `native-sub2api-${digest(JSON.stringify([site, identity]))}`
  const legacyGroupId = `${legacySiteId}-g-${digest("group:5")}`

  fs.writeFileSync(file, JSON.stringify({
    providers: [{
      id: legacyGroupId,
      name: "Legacy · Main",
      website: site,
      baseAPI: "anthropic",
      anthropic: site,
      balanceURL: `${site}/v1/usage`,
      key: "sk-88",
      keyName: "#88 · Main · k1",
      models: ["claude-sonnet-4-5"],
    }],
    order: [legacyGroupId],
  }))

  const nextPlan = planNativeProviders({
    configDir, site, identity, name: "Legacy",
    keys: [{ id: 88, name: "k1", key: "sk-88", groupId: 5, groupName: "Main", protocol: "anthropic" }],
    mode: "group", slotId: "sub2api-legacy", slotPinned: true,
  })
  applyNativeProviders(configDir, nextPlan)
  const saved = JSON.parse(fs.readFileSync(file, "utf8"))
  assert.equal(saved.providers.length, 1)
  assert.equal(saved.providers[0].id, "sub2api-legacy-88")
  assert.deepEqual(saved.providers[0].was, [legacyGroupId])
  assert.deepEqual(saved.order, ["sub2api-legacy-88"])
  assert.equal(saved.providers[0].keyName, "Main · k1 · #88")
  assert.deepEqual(saved.providers[0].models, ["claude-sonnet-4-5"])
})

test("site (merged) mode writes icon files for base64 and URL-encoded SVG icons and backfills missing icons on sync", (t) => {
  const { configDir, file } = fixture(t)
  const site = "https://icon-site.example.test"
  const identity = "icon@example.test"
  const svgIcon = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>')

  // Create site (merged) card with URL-encoded SVG icon
  const plan = planNativeProviders({
    configDir, site, identity, name: "IconRelay",
    icon: svgIcon,
    keys: [GROUP_ONE, GROUP_TWO],
    mode: "site", slotId: "sub2api-iconrelay", slotPinned: true,
  })
  applyNativeProviders(configDir, plan)
  const saved = JSON.parse(fs.readFileSync(file, "utf8")).providers
  assert.equal(saved.length, 1)
  assert.match(saved[0].icon, /^file:[0-9a-f]{16}\.svg$/)
  const iconFile = path.join(configDir, "icons", saved[0].icon.slice(5))
  assert.equal(fs.existsSync(iconFile), true)

  // If an existing card had no icon, syncing with an icon backfills it
  saved[0].icon = ""
  fs.writeFileSync(file, JSON.stringify({ providers: saved }))
  const backfillPlan = planNativeProviders({
    configDir, site, identity, name: "IconRelay",
    icon: svgIcon,
    keys: [GROUP_ONE, GROUP_TWO],
    mode: "site", slotId: "sub2api-iconrelay", slotPinned: true,
    knownCards: plan.nativeCards,
  })
  applyNativeProviders(configDir, backfillPlan)
  const backfilled = JSON.parse(fs.readFileSync(file, "utf8")).providers
  assert.match(backfilled[0].icon, /^file:[0-9a-f]{16}\.svg$/)
})

test("settings service exposes /api/site-meta and list() includes cached siteName and data-URI icon", async (t) => {
  const { configDir } = fixture(t)
  const svgData = "data:image/svg+xml;base64," + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="8" height="8"/></svg>').toString("base64")
  let fetched = false
  const settings = createAccountSettings({
    input: { directory: configDir },
    slots: [{ id: "sub2api-demo", name: "demo.example.test", explicitName: false, site: "https://demo.example.test" }],
    readCachedSiteMeta: () => (fetched ? { siteName: "Demo Relay", icon: svgData, stale: false } : { siteName: "", icon: "", stale: true }),
    siteMeta: async () => {
      fetched = true
      return { siteName: "Demo Relay", icon: svgData }
    },
    async readKeys(auth) { return { auth, keys: [] } },
    nativeProtocol(_a, k) { return k.protocol },
    extractRawEmail(a) { return a.metadata?.loginEmail || "" },
    formatAccountLabel(e, s) { return `${e} · ${s}` },
  })

  const initial = settings.list()
  assert.equal(initial.metaPending, true)
  assert.equal(initial.sites[0].siteName, undefined)

  const server = createNativeSettings({
    key: ACCESS,
    expires: Date.now() + 60_000,
    ...settings,
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(() => server.close())
  const base = `http://127.0.0.1:${server.address().port}/api/`

  const res = await fetch(base + "site-meta", {
    headers: { Origin: "null", Authorization: "Bearer " + ACCESS },
  })
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.sites[0].siteName, "Demo Relay")
  assert.equal(body.sites[0].icon, svgData)

  const after = settings.list()
  assert.equal(after.metaPending, false)
  assert.equal(after.sites[0].siteName, "Demo Relay")
  assert.equal(after.sites[0].icon, svgData)
})

test("custom nameTemplate formats group and site cards, cleans empty vars, respects site>global precedence, and renames on sync", (t) => {
  const { configDir, file } = fixture(t)
  const site = "https://tpl.example.test"
  const identity = "alice@example.test"
  const keys = [
    { id: 12, name: "cc-main", key: "sk-12", groupId: 7, groupName: "Claude", rateMultiplier: 0.5, platform: "anthropic", protocol: "anthropic" },
    { id: 45, name: "codex-k", key: "sk-45", groupId: 9, groupName: "Codex", platform: "openai", protocol: "responses" },
  ]

  // Site template overrides global template
  const plan = planNativeProviders({
    configDir, site, identity, name: "My-Relay",
    keys, mode: "group", slotId: "sub2api-tpl", slotPinned: true,
    nativeConfig: {
      global: { nameTemplate: "{site} / {group}" },
      site: { nameTemplate: "[{site}] {group} ({rate}) - {key} #{keyId}" },
    },
  })
  applyNativeProviders(configDir, plan)
  const saved = JSON.parse(fs.readFileSync(file, "utf8")).providers
  assert.equal(saved[0].name, "[My-Relay] Claude (0.5x) - cc-main #12")
  // Second key has no rate -> empty "()" is cleanly dropped while literal hyphen in "My-Relay" & "codex-k" stays intact
  assert.equal(saved[1].name, "[My-Relay] Codex - codex-k #45")

  // Changing template and syncing updates existing cards' display names
  const renamedPlan = planNativeProviders({
    configDir, site, identity, name: "My-Relay",
    keys, mode: "group", slotId: "sub2api-tpl", slotPinned: true,
    knownCards: plan.nativeCards,
    nativeConfig: {
      global: { nameTemplate: "{group} · {rate} ({platform}) · {site}" },
      site: {},
    },
  })
  applyNativeProviders(configDir, renamedPlan)
  const renamed = JSON.parse(fs.readFileSync(file, "utf8")).providers
  assert.equal(renamed[0].name, "Claude · 0.5x (anthropic) · My-Relay")
  assert.equal(renamed[1].name, "Codex (openai) · My-Relay")

  // Site (merged) mode with template including {account}
  const mergedPlan = planNativeProviders({
    configDir, site, identity, name: "My-Relay",
    keys, mode: "site", exclusive: true, slotId: "sub2api-tpl", slotPinned: true,
    knownCards: renamedPlan.nativeCards,
    nativeConfig: {
      global: { nameTemplate: "[{site}] {group} - {account}" },
      site: {},
    },
  })
  applyNativeProviders(configDir, mergedPlan)
  const merged = JSON.parse(fs.readFileSync(file, "utf8")).providers
  assert.equal(merged.length, 1)
  assert.equal(merged[0].name, "[My-Relay] - alice@example.test")
})
