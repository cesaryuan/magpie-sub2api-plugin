import test from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Readable } from "node:stream"
import { parsePaymentRechargeRate, readSiteRechargeRate } from "../internal.mjs"
import { applyNativeProviders, magpieKeyId, planNativeProviders } from "../native-providers.mjs"
import { createNativeSettings, externalOpenCommand, resolveKeysPageUrl } from "../native-settings.mjs"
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
  // Group display names follow the default template ({site} · {group})
  assert.deepEqual(saved.map((p) => p.name), ["WYZ · Claude", "WYZ · Codex"])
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
  // Group mode also writes fallback priceRate = round3(groupRate * topUpRate) and keeps keyPriceRates unset
  assert.equal(saved[0].priceRate, 0.035)
  assert.equal(saved[1].priceRate, 0.105)
  assert.equal(saved[0].keyPriceRates, undefined)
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
  assert.equal(merged[0].priceRate, undefined)
  assert.deepEqual(merged[0].keyPriceRates, {
    [magpieKeyId("sk-claude-12")]: 0.5,
    [magpieKeyId("sk-codex-45")]: 1.5,
  })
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

  // User manually renames card 0 in Magpie while leaving card 1 with its generated name
  const edited = JSON.parse(fs.readFileSync(file, "utf8"))
  edited.providers[0].name = "My Custom Claude"
  fs.writeFileSync(file, JSON.stringify(edited))

  // Key-only sync (default) auto-updates unmodified card 1 (including upstream group rename & new template)
  // while preserving user-customized card 0
  const renamedGroupKeys = [
    keys[0],
    { ...keys[1], groupName: "Codex Pro" },
  ]
  const keyOnlyPlan = planNativeProviders({
    configDir, site, identity, name: "My-Relay",
    keys: renamedGroupKeys, mode: "group", slotId: "sub2api-tpl", slotPinned: true,
    knownCards: plan.nativeCards,
    nativeConfig: {
      global: { nameTemplate: "{group} · {rate} ({platform}) · {site}" },
      site: {},
    },
  })
  applyNativeProviders(configDir, keyOnlyPlan)
  const afterKeySync = JSON.parse(fs.readFileSync(file, "utf8")).providers
  assert.equal(afterKeySync[0].name, "My Custom Claude")
  assert.equal(afterKeySync[1].name, "Codex Pro (openai) · My-Relay")

  // Explicit config apply resets even the manually renamed card to the configured template
  const renamedPlan = planNativeProviders({
    configDir, site, identity, name: "My-Relay",
    keys: renamedGroupKeys, mode: "group", slotId: "sub2api-tpl", slotPinned: true,
    applyConfig: true,
    knownCards: keyOnlyPlan.nativeCards,
    nativeConfig: {
      global: { nameTemplate: "{group} · {rate} ({platform}) · {site}" },
      site: {},
    },
  })
  applyNativeProviders(configDir, renamedPlan)
  const renamed = JSON.parse(fs.readFileSync(file, "utf8")).providers
  assert.equal(renamed[0].name, "Claude · 0.5x (anthropic) · My-Relay")
  assert.equal(renamed[1].name, "Codex Pro (openai) · My-Relay")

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

test("deleting a native account removes its session and cards offline, preserves other/repurposed cards, and rolls back on failure", async (t) => {
  const { createHash } = await import("node:crypto")
  const acctHash = (site, email) => createHash("sha256").update(JSON.stringify([site, email.toLowerCase()])).digest("hex").slice(0, 24)
  const { configDir, file } = fixture(t)
  const site = "https://relay-del.example.test"
  const alice = "alice@example.test"
  const bob = "bob@example.test"
  const aliceId = acctHash(site, alice)
  const bobId = acctHash(site, bob)

  const authFile = path.join(configDir, "plugin-auth.json")
  const aliceAuth = {
    type: "api",
    key: "",
    metadata: {
      site,
      loginEmail: alice,
      siteName: "RelayDel",
      accessToken: "jwt-alice-secret",
      refreshToken: "rt-alice-secret",
      sub2apiMode: "group",
      sub2apiSlot: "sub2api-del",
      nativeCards: { groups: { "group:1": "sub2api-del-1", "group:9": "repurposed-card" } },
    },
  }
  const bobAuth = {
    type: "api",
    key: "",
    metadata: {
      site,
      loginEmail: bob,
      siteName: "RelayDel",
      accessToken: "jwt-bob-secret",
      sub2apiMode: "group",
      sub2apiSlot: "sub2api-del",
      nativeCards: { groups: { "group:2": "sub2api-del-2" } },
    },
  }
  const initialAuths = {
    [`native-sub2api-session#${aliceId}`]: aliceAuth,
    [`native-sub2api-session#${bobId}`]: bobAuth,
  }
  fs.writeFileSync(authFile, JSON.stringify(initialAuths))

  const aliceCard = {
    id: "sub2api-del-1",
    name: "RelayDel · G1",
    website: site,
    baseAPI: "anthropic",
    anthropic: site,
    balanceURL: `${site}/v1/usage`,
    key: "sk-alice-secret",
  }
  const bobCard = {
    id: "sub2api-del-2",
    name: "RelayDel · G2",
    website: site,
    baseAPI: "anthropic",
    anthropic: site,
    balanceURL: `${site}/v1/usage`,
    key: "sk-bob-secret",
  }
  const repurposedCard = {
    id: "repurposed-card",
    name: "Repurposed Foreign Card",
    website: "https://foreign.example.test",
    baseAPI: "responses",
    responses: "https://foreign.example.test/v1",
    key: "sk-foreign-secret",
  }
  const unrelatedCard = { id: "unrelated", key: "sk-unrelated", chat: "https://other.example/v1" }
  const initialProviders = {
    providers: [aliceCard, bobCard, repurposedCard, unrelatedCard],
    order: ["sub2api-del-1", "sub2api-del-2", "repurposed-card", "unrelated"],
    groups: [{ id: "g-route", name: "Main Route", members: ["sub2api-del-1/claude-sonnet"] }],
  }
  fs.writeFileSync(file, JSON.stringify(initialProviders))
  fs.writeFileSync(path.join(configDir, "applied.json"), JSON.stringify({
    coder: { fields: { model: "magpie/sub2api-del-1/claude-sonnet" } },
  }))

  let failRemove = false
  let appliedPlan = null
  const settings = createAccountSettings({
    input: {
      directory: configDir,
      client: {
        auth: {
          async set({ path: { id }, body }) {
            const data = JSON.parse(fs.readFileSync(authFile, "utf8"))
            fs.writeFileSync(authFile, JSON.stringify({ ...data, [id]: body }))
          },
          async remove({ path: { id } }) {
            if (failRemove) throw new Error("auth store locked")
            const data = JSON.parse(fs.readFileSync(authFile, "utf8"))
            delete data[id]
            fs.writeFileSync(authFile, JSON.stringify(data))
          },
        },
      },
    },
    slots: [{ id: "sub2api-del", name: "RelayDel", explicitName: true, site }],
    async readKeys() { throw new Error("network should not be called on account delete") },
    nativeProtocol(_auth, key) { return key.protocol },
    extractRawEmail(auth) { return auth.metadata.loginEmail },
    formatAccountLabel(email, s, name) { return `${email} · ${name} · ${s}` },
  })

  const server = createNativeSettings({
    key: ACCESS,
    expires: Date.now() + 60_000,
    ...settings,
    applied(_changes, plan) { appliedPlan = plan },
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(() => server.close())
  const base = `http://127.0.0.1:${server.address().port}/api/`

  async function post(route, body) {
    const res = await fetch(base + route, {
      method: "POST",
      headers: { Origin: "null", Authorization: "Bearer " + ACCESS },
      body: JSON.stringify(body),
    })
    return { status: res.status, ...(await res.json()) }
  }

  // Empty account is rejected with 400
  const bad = await post("preview", { account: "", mode: "delete" })
  assert.equal(bad.status, 400)

  // Preview works offline, matches only aliceCard (skips bobCard & repurposedCard), reports references, and leaks no secrets
  const preview = await post("preview", { account: aliceId, mode: "delete" })
  assert.equal(preview.status, 200)
  assert.equal(preview.removeAccount, true)
  assert.equal(preview.saveSession, false)
  assert.equal(preview.account, aliceId)
  assert.deepEqual(preview.changes.created, [])
  assert.deepEqual(preview.changes.updated, [])
  assert.deepEqual(preview.changes.deleted.map((c) => c.id), ["sub2api-del-1"])
  assert.equal(preview.references.length, 2)
  assert.ok(preview.references.some((r) => r.type === "agent" && r.name === "coder"))
  assert.ok(preview.references.some((r) => r.type === "group" && r.name === "Main Route"))
  const previewDump = JSON.stringify(preview)
  assert.equal(previewDump.includes("sk-alice-secret"), false)
  assert.equal(previewDump.includes("jwt-alice-secret"), false)
  assert.equal(previewDump.includes("rt-alice-secret"), false)

  // Concurrent edit invalidates preview on apply
  fs.writeFileSync(file, JSON.stringify({ ...initialProviders, tag: "concurrent" }))
  const staleApply = await post("apply", { id: preview.id })
  assert.equal(staleApply.status, 400)
  fs.writeFileSync(file, JSON.stringify(initialProviders))

  // Rollback restores providers.json when client.auth.remove fails
  failRemove = true
  const rollbackPreview = await post("preview", { account: aliceId, mode: "delete" })
  const failedApply = await post("apply", { id: rollbackPreview.id })
  assert.equal(failedApply.status, 400)
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), initialProviders)
  assert.deepEqual(JSON.parse(fs.readFileSync(authFile, "utf8")), initialAuths)

  // Successful delete removes Alice's session and native card, preserves Bob's, repurposed, and unrelated cards
  failRemove = false
  const okPreview = await post("preview", { account: aliceId, mode: "delete" })
  const okApply = await post("apply", { id: okPreview.id })
  assert.equal(okApply.status, 200)
  assert.equal(appliedPlan?.removeAccount, true)
  assert.equal((await post("apply", { id: okPreview.id })).status, 409)

  const savedAuths = JSON.parse(fs.readFileSync(authFile, "utf8"))
  assert.equal(savedAuths[`native-sub2api-session#${aliceId}`], undefined)
  assert.deepEqual(savedAuths[`native-sub2api-session#${bobId}`], bobAuth)

  const savedProviders = JSON.parse(fs.readFileSync(file, "utf8"))
  assert.deepEqual(savedProviders.providers.map((p) => p.id), ["sub2api-del-2", "repurposed-card", "unrelated"])
  assert.deepEqual(savedProviders.order, ["sub2api-del-2", "repurposed-card", "unrelated"])
  assert.equal(savedProviders.deleted.length, 1)
  assert.equal(savedProviders.deleted[0].id, "sub2api-del-1")
  assert.equal(settings.list().accounts.some((a) => a.id === aliceId), false)
  assert.equal(settings.list().accounts.some((a) => a.id === bobId), true)
})

test("deleting a plugin-mode account updates shared slots and deletes exclusive slots", async (t) => {
  const { configDir, file } = fixture(t)
  const siteA = "https://site-a.example.test"
  const siteB = "https://site-b.example.test"
  const authFile = path.join(configDir, "plugin-auth.json")
  const entryA = { type: "api", key: "sk-a", metadata: { site: siteA, loginEmail: "a@example.test", siteName: "SiteA" } }
  const entryB = { type: "api", key: "sk-b", metadata: { site: siteB, loginEmail: "b@example.test", siteName: "SiteB" } }
  const independent = { id: "sub2api-site-b.example.test-21", name: "Manual", chat: siteB + "/v1", key: "fixture-manual-key" }
  fs.writeFileSync(authFile, JSON.stringify({ sub2api: entryA, "sub2api#other": entryB }))
  fs.writeFileSync(file, JSON.stringify({
    providers: [{ id: "sub2api", name: "Sub2API", models: ["gpt-5"] }, independent],
    order: ["sub2api", independent.id],
  }))
  fs.writeFileSync(path.join(configDir, "applied.json"), JSON.stringify({
    helper: { fields: { model: "sub2api/gpt-5" } },
  }))

  const settings = createAccountSettings({
    input: {
      directory: configDir,
      client: {
        auth: {
          async set({ path: { id }, body }) {
            const data = JSON.parse(fs.readFileSync(authFile, "utf8"))
            fs.writeFileSync(authFile, JSON.stringify({ ...data, [id]: body }))
          },
          async remove({ path: { id } }) {
            const data = JSON.parse(fs.readFileSync(authFile, "utf8"))
            delete data[id]
            fs.writeFileSync(authFile, JSON.stringify(data))
          },
        },
      },
    },
    slots: [{ id: "sub2api", name: "Sub2API", site: "" }],
    async readKeys() { throw new Error("offline") },
    nativeProtocol(_a, k) { return k.protocol },
    extractRawEmail(auth) { return auth.metadata.loginEmail },
    formatAccountLabel(email, s) { return `${email} · ${s}` },
  })

  // 1. Delete first account on shared plugin slot -> accountOnly update, preserves card and other account
  const accA = settings.list().accounts.find((a) => a.site === siteA)
  const sharedPlan = await settings.prepare({ account: accA.id, mode: "delete" })
  assert.equal(sharedPlan.removeAccount, true)
  assert.deepEqual(sharedPlan.changes.updated.map(({ id, accountOnly }) => ({ id, accountOnly })), [{ id: "sub2api", accountOnly: true }])
  assert.deepEqual(sharedPlan.changes.deleted, [])
  await settings.apply(sharedPlan)

  let savedAuths = JSON.parse(fs.readFileSync(authFile, "utf8"))
  assert.equal(savedAuths.sub2api, undefined)
  assert.deepEqual(savedAuths["sub2api#other"], entryB)
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).providers.length, 2)

  // 2. Delete last remaining account on plugin slot -> deletes plugin card and records references & deleted history
  const accB = settings.list().accounts.find((a) => a.site === siteB)
  const lastPlan = await settings.prepare({ account: accB.id, mode: "delete" })
  assert.deepEqual(lastPlan.changes.updated, [])
  assert.deepEqual(lastPlan.changes.deleted.map(({ id, accountOnly }) => ({ id, accountOnly })), [{ id: "sub2api", accountOnly: false }])
  assert.deepEqual(lastPlan.references, [{ type: "agent", name: "helper", models: ["sub2api/gpt-5"] }])
  await settings.apply(lastPlan)

  savedAuths = JSON.parse(fs.readFileSync(authFile, "utf8"))
  assert.deepEqual(savedAuths, {})
  const finalProviders = JSON.parse(fs.readFileSync(file, "utf8"))
  assert.deepEqual(finalProviders.providers, [independent])
  assert.deepEqual(finalProviders.order, [independent.id])
  assert.equal(finalProviders.deleted[0].id, "sub2api")
})

test("deleting an orphaned archived native account with no remaining cards skips providers.json writes", async (t) => {
  const { createHash } = await import("node:crypto")
  const { configDir, file } = fixture(t)
  const site = "https://orphan.example.test"
  const email = "orphan@example.test"
  const id = createHash("sha256").update(JSON.stringify([site, email])).digest("hex").slice(0, 24)
  const authFile = path.join(configDir, "plugin-auth.json")
  const authKey = `native-sub2api-session#${id}`
  fs.writeFileSync(authFile, JSON.stringify({
    [authKey]: {
      type: "api",
      key: "",
      metadata: { site, loginEmail: email, sub2apiMode: "site", sub2apiSlot: "sub2api-orphan" },
    },
  }))

  const settings = createAccountSettings({
    input: {
      directory: configDir,
      client: {
        auth: {
          async set() {},
          async remove({ path: { id: removeId } }) {
            const data = JSON.parse(fs.readFileSync(authFile, "utf8"))
            delete data[removeId]
            fs.writeFileSync(authFile, JSON.stringify(data))
          },
        },
      },
    },
    slots: [{ id: "sub2api", name: "Sub2API", site: "" }],
    async readKeys() { throw new Error("offline") },
    nativeProtocol(_a, k) { return k.protocol },
    extractRawEmail(auth) { return auth.metadata.loginEmail },
    formatAccountLabel(e, s) { return `${e} · ${s}` },
  })

  const plan = await settings.prepare({ account: id, mode: "delete" })
  assert.equal(plan.removeAccount, true)
  assert.deepEqual(plan.changes, { created: [], updated: [], deleted: [] })
  assert.deepEqual(plan.references, [])
  await settings.apply(plan)

  assert.equal(fs.existsSync(file), false)
  assert.deepEqual(JSON.parse(fs.readFileSync(authFile, "utf8")), {})
})

test("accounts list() and /api/balances cache balances, rotate refreshed tokens, and clear cache on account removal", async (t) => {
  const { createHash } = await import("node:crypto")
  const acctHash = (site, email) => createHash("sha256").update(JSON.stringify([site, email.toLowerCase()])).digest("hex").slice(0, 24)
  const { configDir } = fixture(t)
  const site = "https://bal.example.test"
  const site2 = "https://bal2.example.test"
  const alice = "alice@example.test"
  const bob = "bob@example.test"
  const aliceId = acctHash(site, alice)
  const bobId = acctHash(site2, bob)

  const authFile = path.join(configDir, "plugin-auth.json")
  const initialAuths = {
    [`native-sub2api-session#${aliceId}`]: {
      type: "api",
      key: "",
      metadata: { site, loginEmail: alice, accessToken: "jwt-old", refreshToken: "rt-old", sub2apiSlot: "sub2api-bal", sub2apiMode: "group" },
    },
    [`native-sub2api-session#${bobId}`]: {
      type: "api",
      key: "",
      metadata: { site: site2, loginEmail: bob, accessToken: "jwt-bob-expired", sub2apiMode: "site" },
    },
  }
  fs.writeFileSync(authFile, JSON.stringify(initialAuths))

  let aliceBalance = "$12.34"
  const calls = []
  const settings = createAccountSettings({
    input: {
      directory: configDir,
      client: {
        auth: {
          async set({ path: { id }, body }) {
            const data = JSON.parse(fs.readFileSync(authFile, "utf8"))
            fs.writeFileSync(authFile, JSON.stringify({ ...data, [id]: body }))
          },
          async remove({ path: { id } }) {
            const data = JSON.parse(fs.readFileSync(authFile, "utf8"))
            delete data[id]
            fs.writeFileSync(authFile, JSON.stringify(data))
          },
        },
      },
    },
    slots: [{ id: "sub2api-bal", name: "BalSite", site }],
    async readKeys(auth) { return { auth, keys: [] } },
    async readUsage(auth, { save }) {
      const email = auth.metadata.loginEmail
      calls.push(email)
      if (email === alice) {
        if (auth.metadata.accessToken === "jwt-old") {
          await save?.({ ...auth, metadata: { ...auth.metadata, accessToken: "jwt-new", refreshToken: "rt-new" } })
        }
        return { user: alice, balance: aliceBalance, windows: [] }
      }
      return { error: "Sign-in is required.", signIn: "expired", windows: [] }
    },
    credentialsChanged: (a, b) => a.metadata?.accessToken !== b.metadata?.accessToken,
    credentialUpdate: (a, b) => ({ ...a, metadata: { ...a.metadata, accessToken: b.metadata.accessToken, refreshToken: b.metadata.refreshToken } }),
    nativeProtocol(_a, k) { return k.protocol },
    extractRawEmail(auth) { return auth.metadata.loginEmail },
    formatAccountLabel(email, s) { return `${email} · ${s}` },
  })

  // 1. list() is non-blocking and reports balancePending: true before fetch
  const before = settings.list()
  assert.equal(before.balancePending, true)
  assert.equal(calls.length, 0)
  assert.equal(before.accounts.every((a) => a.balance === undefined), true)

  const server = createNativeSettings({ key: ACCESS, expires: Date.now() + 60_000, ...settings })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(() => server.close())
  const base = `http://127.0.0.1:${server.address().port}/api/`

  // 2. GET /api/balances fetches balances, rotates tokens, and leaks no credentials
  const res1 = await fetch(base + "balances", { headers: { Origin: "null", Authorization: "Bearer " + ACCESS } })
  assert.equal(res1.status, 200)
  const body1 = await res1.json()
  assert.equal(body1.balances[aliceId].balance, "$12.34")
  assert.equal(body1.balances[aliceId].amount, 12.34)
  assert.equal(body1.balances[bobId].signIn, "expired")
  assert.equal(JSON.stringify(body1).includes("jwt-"), false)
  assert.equal(JSON.stringify(body1).includes("rt-"), false)
  assert.equal(calls.length, 2)
  assert.equal(JSON.parse(fs.readFileSync(authFile, "utf8"))[`native-sub2api-session#${aliceId}`].metadata.accessToken, "jwt-new")

  // 3. Subsequent list() includes cached balances and balancePending: false; repeated GET hits cache
  const after = settings.list()
  assert.equal(after.balancePending, false)
  assert.equal(after.accounts.find((a) => a.id === aliceId).balance.balance, "$12.34")
  assert.equal(after.accounts.find((a) => a.id === bobId).balance.signIn, "expired")

  const res2 = await fetch(base + "balances", { headers: { Origin: "null", Authorization: "Bearer " + ACCESS } })
  assert.equal(res2.status, 200)
  assert.equal(calls.length, 2)

  // 4. POST /api/balances with { account, force: true } refreshes only that account
  aliceBalance = "$45.67"
  const res3 = await fetch(base + "balances", {
    method: "POST",
    headers: { Origin: "null", Authorization: "Bearer " + ACCESS, "Content-Type": "application/json" },
    body: JSON.stringify({ account: aliceId, force: true }),
  })
  assert.equal(res3.status, 200)
  const body3 = await res3.json()
  assert.equal(body3.balances[aliceId].balance, "$45.67")
  assert.equal(body3.balances[bobId], undefined)
  assert.equal(calls.length, 3)

  // 5. Deleting an account clears its balance cache and removes it cleanly
  const delPlan = await settings.prepare({ account: aliceId, mode: "delete" })
  await settings.apply(delPlan)
  const afterDel = settings.list()
  assert.equal(afterDel.accounts.some((a) => a.id === aliceId), false)
  assert.equal(afterDel.accounts.some((a) => a.id === bobId), true)
})

test("each pinned site slot holds at most 1 account, supports duplicate site URLs with isolated cards, and surfaces legacy overflow", async (t) => {
  const { configDir, file } = fixture(t)
  const site = "https://same-relay.example.test"
  const authFile = path.join(configDir, "plugin-auth.json")
  fs.writeFileSync(authFile, "{}")

  let currentLogin = ""
  const mockLoginKeys = {
    "alice@example.test": [{ id: 1, name: "k-alice", key: "sk-alice-1", groupId: 1, groupName: "G1", protocol: "anthropic", usable: true }],
    "bob@example.test": [{ id: 2, name: "k-bob", key: "sk-bob-2", groupId: 2, groupName: "G2", protocol: "responses", usable: true }],
    "charlie@example.test": [{ id: 3, name: "k-charlie", key: "sk-charlie-3", groupId: 3, groupName: "G3", protocol: "responses", usable: true }],
  }

  // Test helper: bypass remote login() by seeding an already-signed-in session or testing prepare() with existing accounts,
  // and verify duplicate-slot assignment, enforcement, sibling prefix isolation, and legacy overflow.
  const { createHash } = await import("node:crypto")
  const acctHash = (s, email) => createHash("sha256").update(JSON.stringify([s, email.toLowerCase()])).digest("hex").slice(0, 24)

  const makeSettings = (slots) => createAccountSettings({
    input: {
      directory: configDir,
      client: {
        auth: {
          async set({ path: { id }, body }) {
            const data = JSON.parse(fs.readFileSync(authFile, "utf8"))
            fs.writeFileSync(authFile, JSON.stringify({ ...data, [id]: body }))
          },
          async remove({ path: { id } }) {
            const data = JSON.parse(fs.readFileSync(authFile, "utf8"))
            delete data[id]
            fs.writeFileSync(authFile, JSON.stringify(data))
          },
        },
      },
    },
    slots,
    async readKeys(auth) {
      const email = auth.metadata.loginEmail
      currentLogin = email
      return { auth, keys: mockLoginKeys[email] || [] }
    },
    nativeProtocol(_a, k) { return k.protocol },
    extractRawEmail(auth) { return auth.metadata.loginEmail },
    formatAccountLabel(email, s) { return `${email} · ${s}` },
  })

  const twoSlots = [
    { id: "sub2api-wyz", name: "WYZ 主号", explicitName: true, site },
    { id: "sub2api-wyz-2", name: "WYZ 备用", explicitName: true, site },
  ]

  // Seed Alice (assigned to sub2api-wyz) and Bob (assigned to sub2api-wyz-2) and build native cards
  const aliceId = acctHash(site, "alice@example.test")
  const bobId = acctHash(site, "bob@example.test")
  const charlieId = acctHash(site, "charlie@example.test")
  fs.writeFileSync(authFile, JSON.stringify({
    [`native-sub2api-session#${aliceId}`]: { type: "api", key: "", metadata: { site, loginEmail: "alice@example.test", sub2apiSlot: "sub2api-wyz", sub2apiMode: "group" } },
    [`native-sub2api-session#${bobId}`]: { type: "api", key: "", metadata: { site, loginEmail: "bob@example.test", sub2apiSlot: "sub2api-wyz-2", sub2apiMode: "group" } },
  }))

  let settings = makeSettings(twoSlots)
  await settings.apply(await settings.prepare({ account: aliceId, mode: "group" }))
  await settings.apply(await settings.prepare({ account: bobId, mode: "group" }))
  assert.equal(currentLogin, "bob@example.test")

  const cards = JSON.parse(fs.readFileSync(file, "utf8")).providers
  assert.deepEqual(cards.map((p) => p.id), ["sub2api-wyz-1", "sub2api-wyz-2-2"])

  const listed = settings.list()
  assert.equal(listed.accounts.find((a) => a.id === aliceId).slotId, "sub2api-wyz")
  assert.equal(listed.accounts.find((a) => a.id === bobId).slotId, "sub2api-wyz-2")
  assert.deepEqual(listed.accounts.find((a) => a.id === aliceId).nativeIds, ["sub2api-wyz-1"])
  assert.deepEqual(listed.accounts.find((a) => a.id === bobId).nativeIds, ["sub2api-wyz-2-2"])

  // Strip nativeCards metadata so deterministic prefix matching runs — sibling prefix guard keeps sub2api-wyz-2-2 isolated from sub2api-wyz
  const stripped = JSON.parse(fs.readFileSync(authFile, "utf8"))
  delete stripped[`native-sub2api-session#${aliceId}`].metadata.nativeCards
  delete stripped[`native-sub2api-session#${bobId}`].metadata.nativeCards
  fs.writeFileSync(authFile, JSON.stringify(stripped))

  const listedNoTracking = settings.list()
  assert.deepEqual(listedNoTracking.accounts.find((a) => a.id === aliceId).nativeIds, ["sub2api-wyz-1"])
  assert.deepEqual(listedNoTracking.accounts.find((a) => a.id === bobId).nativeIds, ["sub2api-wyz-2-2"])

  // Re-adding plugin mode fails if a pinned slot is already claimed by another account or if trying to bind a 3rd account
  const overflowAuths = JSON.parse(fs.readFileSync(authFile, "utf8"))
  overflowAuths[`native-sub2api-session#${charlieId}`] = {
    type: "api", key: "", metadata: { site, loginEmail: "charlie@example.test", sub2apiSlot: "sub2api-wyz", sub2apiMode: "group" },
  }
  fs.writeFileSync(authFile, JSON.stringify(overflowAuths))

  const withOverflow = settings.list()
  assert.equal(withOverflow.accounts.find((a) => a.id === aliceId).slotId, "sub2api-wyz")
  assert.equal(withOverflow.accounts.find((a) => a.id === bobId).slotId, "sub2api-wyz-2")
  assert.equal(withOverflow.accounts.find((a) => a.id === charlieId).slotId, "")
  await assert.rejects(settings.prepare({ account: charlieId, mode: "plugin" }), /每个站点最多支持 1 个账号/)

  // Legacy 1-slot view with 2+ existing accounts binds 1 account and leaves extras unassigned
  const singleSlotSettings = makeSettings([{ id: "sub2api-wyz", name: "WYZ 主号", explicitName: true, site }])
  const legacyList = singleSlotSettings.list()
  assert.equal(legacyList.accounts.filter((a) => a.slotId === "sub2api-wyz").length, 1)
  assert.equal(legacyList.accounts.filter((a) => a.slotId === "").length, 2)

  // Deleting Alice removes only Alice's session and sub2api-wyz-1, preserving Bob's sub2api-wyz-2-2
  const cleanAuths = JSON.parse(fs.readFileSync(authFile, "utf8"))
  delete cleanAuths[`native-sub2api-session#${charlieId}`]
  fs.writeFileSync(authFile, JSON.stringify(cleanAuths))
  await settings.apply(await settings.prepare({ account: aliceId, mode: "delete" }))
  const remainingCards = JSON.parse(fs.readFileSync(file, "utf8")).providers
  assert.deepEqual(remainingCards.map((p) => p.id), ["sub2api-wyz-2-2"])
  assert.equal(settings.list().accounts.some((a) => a.id === aliceId), false)
  assert.equal(settings.list().accounts.find((a) => a.id === bobId).slotId, "sub2api-wyz-2")
})

test("prepare rejects signing a second account into an already-occupied pinned site slot over /api/preview", async (t) => {
  const { createHash } = await import("node:crypto")
  const acctHash = (s, email) => createHash("sha256").update(JSON.stringify([s, email.toLowerCase()])).digest("hex").slice(0, 24)
  const { configDir } = fixture(t)
  const site = "https://mock-login.example.test"
  const authFile = path.join(configDir, "plugin-auth.json")
  const aliceId = acctHash(site, "alice@example.test")
  fs.writeFileSync(authFile, JSON.stringify({
    [`native-sub2api-session#${aliceId}`]: {
      type: "api", key: "", metadata: { site, loginEmail: "alice@example.test", sub2apiSlot: "sub2api-wyz", sub2apiMode: "group" },
    },
  }))

  const originalFetch = globalThis.fetch
  const serverFetch = async (input, init = {}) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url === `${site}/api/v1/auth/login`) {
      const body = JSON.parse(init.body)
      return new Response(JSON.stringify({
        code: 0,
        data: { access_token: `at-${body.email}`, refresh_token: `rt-${body.email}`, expires_in: 3600, user: { email: body.email } },
      }), { status: 200, headers: { "content-type": "application/json" } })
    }
    return originalFetch(input, init)
  }
  globalThis.fetch = serverFetch
  t.after(() => { globalThis.fetch = originalFetch })

  const settings = createAccountSettings({
    input: { directory: configDir, client: { auth: { async set() {}, async remove() {} } } },
    slots: [
      { id: "sub2api-wyz", name: "WYZ 1", site },
      { id: "sub2api-wyz-2", name: "WYZ 2", site },
    ],
    async readKeys(auth) {
      return { auth, keys: [{ id: 10, name: "k", key: "sk-10", groupId: 1, groupName: "G1", protocol: "anthropic", usable: true }] }
    },
    nativeProtocol(_a, k) { return k.protocol },
    extractRawEmail(auth) { return auth.metadata.email || auth.metadata.loginEmail },
    formatAccountLabel(email, s) { return `${email} · ${s}` },
  })

  // Signing a 2nd account (Bob) into occupied sub2api-wyz is rejected
  await assert.rejects(
    settings.prepare({ account: "", slot: "sub2api-wyz", site, method: "password", email: "bob@example.test", password: "pw", mode: "group" }),
    /每个站点最多支持 1 个账号/,
  )

  // Signing Alice into sub2api-wyz-2 while Alice already occupies sub2api-wyz is rejected
  await assert.rejects(
    settings.prepare({ account: "", slot: "sub2api-wyz-2", site, method: "password", email: "alice@example.test", password: "pw", mode: "group" }),
    /已在其他站点条目中登录/,
  )

  // Re-signing Alice into her own slot sub2api-wyz succeeds
  const reloginPlan = await settings.prepare({ account: "", slot: "sub2api-wyz", site, method: "password", email: "alice@example.test", password: "pw", mode: "group" })
  assert.equal(reloginPlan.account, aliceId)
  assert.equal(reloginPlan.slotId, "sub2api-wyz")

  // Signing Bob into the 2nd identical site slot sub2api-wyz-2 succeeds
  const bobPlan = await settings.prepare({ account: "", slot: "sub2api-wyz-2", site, method: "password", email: "bob@example.test", password: "pw", mode: "group" })
  assert.equal(bobPlan.slotId, "sub2api-wyz-2")
})

test("disabling a site removes its providers offline, archives session for re-enable, skips balance checks, and restores cleanly", async (t) => {
  const { createHash } = await import("node:crypto")
  const acctHash = (s, email) => createHash("sha256").update(JSON.stringify([s, email.toLowerCase()])).digest("hex").slice(0, 24)
  const { configDir, file } = fixture(t)
  const siteA = "https://dis-native.example.test"
  const siteB = "https://dis-plugin.example.test"
  const alice = "alice@example.test"
  const bob = "bob@example.test"
  const aliceId = acctHash(siteA, alice)
  const bobId = acctHash(siteB, bob)
  const authFile = path.join(configDir, "plugin-auth.json")

  fs.writeFileSync(authFile, JSON.stringify({
    [`native-sub2api-session#${aliceId}`]: {
      type: "api",
      key: "",
      metadata: {
        site: siteA,
        loginEmail: alice,
        siteName: "NativeSite",
        accessToken: "jwt-alice",
        refreshToken: "rt-alice",
        sub2apiMode: "group",
        sub2apiSlot: "sub2api-nat",
        nativeCards: { groups: { "group:1": "sub2api-nat-1" } },
      },
    },
    [`sub2api-plg#${bobId}`]: {
      type: "api",
      key: "sk-bob-plugin",
      metadata: {
        site: siteB,
        loginEmail: bob,
        siteName: "PluginSite",
        accessToken: "jwt-bob",
        refreshToken: "rt-bob",
        sub2apiMode: "plugin",
        sub2apiSlot: "sub2api-plg",
      },
    },
  }))

  fs.writeFileSync(file, JSON.stringify({
    providers: [
      { id: "sub2api-nat-1", name: "NativeSite · G1", website: siteA, baseAPI: "anthropic", anthropic: siteA, key: "sk-alice-1" },
      { id: "sub2api-plg", name: "PluginSite", models: ["gpt-5"] },
    ],
    order: ["sub2api-nat-1", "sub2api-plg"],
  }))
  fs.writeFileSync(path.join(configDir, "applied.json"), JSON.stringify({
    agent1: { fields: { model: "sub2api-nat-1/claude-sonnet" } },
    agent2: { fields: { model: "sub2api-plg/gpt-5" } },
  }))

  let readKeysCalls = 0
  let usageCalls = 0
  let lastLoggedPlan = null
  const createWithDisabled = (natDisabled, plgDisabled) => createAccountSettings({
    input: {
      directory: configDir,
      client: {
        auth: {
          async set({ path: { id }, body }) {
            const data = JSON.parse(fs.readFileSync(authFile, "utf8"))
            fs.writeFileSync(authFile, JSON.stringify({ ...data, [id]: body }))
          },
          async remove({ path: { id } }) {
            const data = JSON.parse(fs.readFileSync(authFile, "utf8"))
            delete data[id]
            fs.writeFileSync(authFile, JSON.stringify(data))
          },
        },
      },
    },
    slots: [
      { id: "sub2api-nat", name: "NativeSite", explicitName: true, site: siteA, ...(natDisabled ? { disabled: true } : {}) },
      { id: "sub2api-plg", name: "PluginSite", explicitName: true, site: siteB, ...(plgDisabled ? { disabled: true } : {}) },
    ],
    async readKeys(auth) {
      readKeysCalls++
      const email = auth.metadata.loginEmail
      if (email === alice) {
        return { auth, keys: [{ id: 1, name: "k1", key: "sk-alice-1", groupId: 1, groupName: "G1", protocol: "anthropic", usable: true }] }
      }
      return {
        auth,
        keys: [{ id: 2, name: "k2", key: "sk-bob-plugin", groupId: 2, groupName: "G2", protocol: "responses", usable: true }],
        selected: { id: 2, key: "sk-bob-plugin", platform: "openai" },
      }
    },
    async readUsage(auth) {
      usageCalls++
      return { user: auth.metadata.loginEmail, balance: "$9.99", windows: [] }
    },
    makePluginAuth(auth, keys, selected, email) {
      return {
        type: "api",
        key: selected.key,
        metadata: { ...auth.metadata, email, loginEmail: email, apiKeyId: selected.id },
      }
    },
    nativeProtocol(_a, k) { return k.protocol },
    extractRawEmail(auth) { return auth.metadata.loginEmail },
    formatAccountLabel(email, s, n) { return `${email} · ${n} · ${s}` },
  })

  const enabledSettings = createWithDisabled(false, false)
  const server = createNativeSettings({
    key: ACCESS,
    expires: Date.now() + 60_000,
    ...enabledSettings,
    applied(_changes, plan) { lastLoggedPlan = plan },
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(() => server.close())
  const base = `http://127.0.0.1:${server.address().port}/api/`

  async function post(route, body) {
    const res = await fetch(base + route, {
      method: "POST",
      headers: { Origin: "null", Authorization: "Bearer " + ACCESS },
      body: JSON.stringify(body),
    })
    return { status: res.status, ...(await res.json()) }
  }

  // 1. Disabling native-mode site works offline, deletes native card, keeps archived session
  const disNatPreview = await post("preview", { account: aliceId, mode: "disable" })
  assert.equal(disNatPreview.status, 200)
  assert.equal(disNatPreview.disableSite, true)
  assert.equal(readKeysCalls, 0)
  assert.deepEqual(disNatPreview.changes.deleted.map((c) => c.id), ["sub2api-nat-1"])
  assert.deepEqual(disNatPreview.references, [{ type: "agent", name: "agent1", models: ["sub2api-nat-1/claude-sonnet"] }])

  const disNatApply = await post("apply", { id: disNatPreview.id })
  assert.equal(disNatApply.status, 200)
  assert.equal(lastLoggedPlan?.disableSite, true)

  let auths = JSON.parse(fs.readFileSync(authFile, "utf8"))
  assert.equal(auths[`native-sub2api-session#${aliceId}`].metadata.accessToken, "jwt-alice")
  assert.equal(auths[`native-sub2api-session#${aliceId}`].metadata.sub2apiMode, "group")
  assert.equal(auths[`native-sub2api-session#${aliceId}`].metadata.sub2apiSlot, "sub2api-nat")
  assert.equal(auths[`native-sub2api-session#${aliceId}`].metadata.nativeCards, undefined)

  // 2. Disabling plugin-mode site works offline, deletes plugin card, archives panel session with sub2apiMode: "plugin"
  const disPlgPreview = await post("preview", { account: bobId, mode: "disable" })
  assert.equal(disPlgPreview.status, 200)
  assert.equal(disPlgPreview.disableSite, true)
  assert.equal(readKeysCalls, 0)
  assert.deepEqual(disPlgPreview.changes.deleted.map((c) => c.id), ["sub2api-plg"])
  assert.deepEqual(disPlgPreview.references, [{ type: "agent", name: "agent2", models: ["sub2api-plg/gpt-5"] }])

  await post("apply", { id: disPlgPreview.id })
  auths = JSON.parse(fs.readFileSync(authFile, "utf8"))
  assert.equal(auths[`sub2api-plg#${bobId}`], undefined)
  assert.equal(auths[`native-sub2api-session#${bobId}`].metadata.accessToken, "jwt-bob")
  assert.equal(auths[`native-sub2api-session#${bobId}`].metadata.sub2apiMode, "plugin")
  assert.equal(auths[`native-sub2api-session#${bobId}`].metadata.sub2apiSlot, "sub2api-plg")

  const providersAfterDisable = JSON.parse(fs.readFileSync(file, "utf8"))
  assert.deepEqual(providersAfterDisable.providers, [])
  assert.equal(providersAfterDisable.deleted.length, 2)

  // 3. When slots are disabled: list() keeps slot binding + reports disabled, balances() skips disabled slots, prepare() blocks mode ops
  const disabledSettings = createWithDisabled(true, true)
  const disList = disabledSettings.list()
  assert.equal(disList.sites.every((s) => s.disabled === true), true)
  assert.equal(disList.balancePending, false)
  assert.equal(disList.accounts.find((a) => a.id === aliceId).slotId, "sub2api-nat")
  assert.deepEqual(disList.accounts.find((a) => a.id === aliceId).modes, [])
  assert.equal(disList.accounts.find((a) => a.id === bobId).slotId, "sub2api-plg")
  assert.deepEqual(disList.accounts.find((a) => a.id === bobId).modes, [])

  const balResult = await disabledSettings.balances({})
  assert.deepEqual(balResult, { balances: {} })
  assert.equal(usageCalls, 0)

  await assert.rejects(disabledSettings.prepare({ account: aliceId, mode: "group" }), /该站点已禁用/)
  await assert.rejects(disabledSettings.prepare({ account: bobId, mode: "plugin" }), /该站点已禁用/)

  // 4. Re-enabling slots restores both native and plugin providers cleanly without re-login
  const reenabledSettings = createWithDisabled(false, false)
  const restoreNat = await reenabledSettings.prepare({ account: aliceId, mode: "group" })
  assert.deepEqual(restoreNat.changes.created.map((c) => c.id), ["sub2api-nat-1"])
  await reenabledSettings.apply(restoreNat)

  const restorePlg = await reenabledSettings.prepare({ account: bobId, mode: "plugin" })
  assert.deepEqual(restorePlg.changes.created.map((c) => c.id), ["sub2api-plg"])
  await reenabledSettings.apply(restorePlg)

  const finalProviders = JSON.parse(fs.readFileSync(file, "utf8")).providers
  assert.deepEqual(finalProviders.map((p) => p.id), ["sub2api-nat-1"])
  const finalAuths = JSON.parse(fs.readFileSync(authFile, "utf8"))
  assert.equal(finalAuths[`sub2api-plg#${bobId}`].key, "sk-bob-plugin")
})

test("resolveKeysPageUrl, externalOpenCommand, and /api/open-url validate target URLs and handle opener errors", async (t) => {
  assert.equal(resolveKeysPageUrl("https://sub2api.example.com/"), "https://sub2api.example.com/keys")
  assert.equal(resolveKeysPageUrl("https://relay.example.test/prefix/"), "https://relay.example.test/prefix/keys")
  assert.equal(resolveKeysPageUrl("http://localhost:8080/"), "http://localhost:8080/keys")
  for (const bad of ["", "http://remote.example", "https://example.com/v1", "https://example.com/?a=1", "javascript:alert(1)"]) {
    assert.throws(() => resolveKeysPageUrl(bad), /site URL is invalid/i)
  }

  assert.deepEqual(externalOpenCommand("https://sub2api.example.com/keys", "win32"), {
    command: "rundll32.exe",
    args: ["url.dll,FileProtocolHandler", "https://sub2api.example.com/keys"],
  })
  assert.deepEqual(externalOpenCommand("https://sub2api.example.com/keys", "darwin"), {
    command: "open",
    args: ["https://sub2api.example.com/keys"],
  })
  assert.deepEqual(externalOpenCommand("https://sub2api.example.com/keys", "linux"), {
    command: "xdg-open",
    args: ["https://sub2api.example.com/keys"],
  })

  const opened = []
  let failWith = null
  const server = createNativeSettings({
    key: ACCESS,
    expires: Date.now() + 60_000,
    list: () => ({ sites: [], accounts: [] }),
    prepare: () => { throw new Error("unused") },
    apply: () => {},
    async openUrl(url) {
      if (failWith) throw failWith
      opened.push(url)
    },
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(() => server.close())
  const base = `http://127.0.0.1:${server.address().port}/api/`

  const unauth = await fetch(base + "open-url", {
    method: "POST",
    headers: { Origin: "null" },
    body: JSON.stringify({ site: SITE }),
  })
  assert.equal(unauth.status, 403)

  const wrongMethod = await fetch(base + "open-url", {
    headers: { Origin: "null", Authorization: "Bearer " + ACCESS },
  })
  assert.equal(wrongMethod.status, 405)

  for (const badBody of [{}, { site: "http://remote.example" }, { site: "https://example.com/v1" }, { site: "javascript:alert(1)" }]) {
    const res = await fetch(base + "open-url", {
      method: "POST",
      headers: { Origin: "null", Authorization: "Bearer " + ACCESS },
      body: JSON.stringify(badBody),
    })
    assert.equal(res.status, 400)
  }
  assert.equal(opened.length, 0)

  const okRes = await fetch(base + "open-url", {
    method: "POST",
    headers: { Origin: "null", Authorization: "Bearer " + ACCESS },
    body: JSON.stringify({ site: `${SITE}/` }),
  })
  assert.equal(okRes.status, 200)
  assert.deepEqual(await okRes.json(), { ok: true, url: `${SITE}/keys` })
  assert.deepEqual(opened, [`${SITE}/keys`])

  const enoent = new Error("spawn xdg-open ENOENT")
  enoent.code = "ENOENT"
  failWith = enoent
  const failRes = await fetch(base + "open-url", {
    method: "POST",
    headers: { Origin: "null", Authorization: "Bearer " + ACCESS },
    body: JSON.stringify({ site: SITE }),
  })
  assert.equal(failRes.status, 400)
  const failData = await failRes.json()
  assert.match(failData.error, /无法自动打开浏览器/)
  assert.equal(failData.error.includes("供应商配置"), false)
})

test("native group and merged cards derive Magpie priceRate and keyPriceRates safely across sync and topUpRate toggles", (t) => {
  // 1. Group mode without topUpRate writes priceRate for positive finite multipliers and omits 0/undefined
  const gFix = fixture(t)
  const gKeys = [
    { id: 1, name: "g-half", key: "sk-g1", groupId: 1, groupName: "Half", rateMultiplier: 0.5, protocol: "anthropic" },
    { id: 2, name: "g-high", key: "sk-g2", groupId: 2, groupName: "High", rateMultiplier: 1.5, protocol: "responses" },
    { id: 3, name: "g-one", key: "sk-g3", groupId: 3, groupName: "Std", rateMultiplier: 1, protocol: "chat" },
    { id: 4, name: "g-free", key: "sk-g4", groupId: 4, groupName: "Free", rateMultiplier: 0, protocol: "chat" },
    { id: 5, name: "g-unset", key: "sk-g5", groupId: 5, groupName: "Unknown", protocol: "chat" },
  ]
  applyNativeProviders(gFix.configDir, planNativeProviders({
    configDir: gFix.configDir, site: "https://rates.example.test", identity: ACCOUNT, name: "Rates",
    keys: gKeys, mode: "group", slotId: "sub2api-rates", slotPinned: true,
  }))
  const gSaved = JSON.parse(fs.readFileSync(gFix.file, "utf8")).providers
  assert.deepEqual(gSaved.map((p) => p.priceRate), [0.5, 1.5, 1, undefined, undefined])

  // 2. Merged mode with uniform positive rates writes provider.priceRate without redundant keyPriceRates
  const uFix = fixture(t)
  applyNativeProviders(uFix.configDir, planNativeProviders({
    configDir: uFix.configDir, site: "https://uniform.example.test", identity: ACCOUNT, name: "Uniform",
    keys: [
      { id: 1, name: "u1", key: "sk-u1", groupId: 1, groupName: "G", rateMultiplier: 0.8, protocol: "anthropic" },
      { id: 2, name: "u2", key: "sk-u2", groupId: 2, groupName: "H", rateMultiplier: 0.8, protocol: "responses" },
    ],
    mode: "site", slotId: "sub2api-uni", slotPinned: true,
  }))
  const uSaved = JSON.parse(fs.readFileSync(uFix.file, "utf8")).providers
  assert.equal(uSaved[0].priceRate, 0.8)
  assert.equal(uSaved[0].keyPriceRates, undefined)

  // 3. Merged mode with topUpRate > 0 never writes keyPriceRates; uniform writes fallback priceRate
  const tFix = fixture(t)
  const mixedPlan = planNativeProviders({
    configDir: tFix.configDir, site: "https://topup.example.test", identity: ACCOUNT, name: "TopUp",
    keys: [
      { id: 1, name: "m1", key: "sk-m1", groupId: 1, groupName: "A", rateMultiplier: 0.5, protocol: "anthropic" },
      { id: 2, name: "m2", key: "sk-m2", groupId: 2, groupName: "B", rateMultiplier: 1.5, protocol: "responses" },
    ],
    mode: "site", slotId: "sub2api-top", slotPinned: true,
    nativeConfig: { global: {}, site: { topUpRate: 0.07 } },
  })
  applyNativeProviders(tFix.configDir, mixedPlan)
  let tSaved = JSON.parse(fs.readFileSync(tFix.file, "utf8")).providers
  assert.equal(tSaved[0].topUpRate, 0.07)
  assert.equal(tSaved[0].keyPriceRates, undefined)
  assert.equal(tSaved[0].priceRate, undefined)

  const uTopFix = fixture(t)
  applyNativeProviders(uTopFix.configDir, planNativeProviders({
    configDir: uTopFix.configDir, site: "https://topup2.example.test", identity: ACCOUNT, name: "TopUpUni",
    keys: [
      { id: 1, name: "u1", key: "sk-uu1", groupId: 1, groupName: "A", rateMultiplier: 0.8, protocol: "anthropic" },
    ],
    mode: "site", slotId: "sub2api-topu", slotPinned: true,
    nativeConfig: { global: {}, site: { topUpRate: 0.07 } },
  }))
  const uTopSaved = JSON.parse(fs.readFileSync(uTopFix.file, "utf8")).providers
  assert.equal(uTopSaved[0].priceRate, 0.056)
  assert.equal(uTopSaved[0].keyPriceRates, undefined)

  // 4. Manual priceRate override wins over automatic group/key rates
  const mFix = fixture(t)
  applyNativeProviders(mFix.configDir, planNativeProviders({
    configDir: mFix.configDir, site: "https://manual.example.test", identity: ACCOUNT, name: "Manual",
    keys: [
      { id: 1, name: "a", key: "sk-ma", groupId: 1, groupName: "A", rateMultiplier: 0.5, protocol: "anthropic" },
      { id: 2, name: "b", key: "sk-mb", groupId: 2, groupName: "B", rateMultiplier: 1.5, protocol: "responses" },
    ],
    mode: "site", slotId: "sub2api-man", slotPinned: true,
    nativeConfig: { global: {}, site: { priceRate: 0.42 } },
  }))
  const mSaved = JSON.parse(fs.readFileSync(mFix.file, "utf8")).providers
  assert.equal(mSaved[0].priceRate, 0.42)
  assert.equal(mSaved[0].keyPriceRates, undefined)

  // 5. Syncing an existing merged card preserves custom keyPriceRates, prunes removed keys, and cleans auto rates when enabling topUpRate
  const sFix = fixture(t)
  const kA = { id: 1, name: "a", key: "sk-sync-a", groupId: 1, groupName: "A", rateMultiplier: 0.5, protocol: "anthropic" }
  const kB = { id: 2, name: "b", key: "sk-sync-b", groupId: 2, groupName: "B", rateMultiplier: 1.5, protocol: "responses" }
  const kC = { id: 3, name: "c", key: "sk-sync-c", groupId: 3, groupName: "C", rateMultiplier: 0.9, protocol: "chat" }
  const kD = { id: 4, name: "d", key: "sk-sync-d", groupId: 4, groupName: "D", rateMultiplier: 0.6, protocol: "chat" }
  const idA = magpieKeyId(kA.key), idB = magpieKeyId(kB.key), idC = magpieKeyId(kC.key), idD = magpieKeyId(kD.key)

  const initialPlan = planNativeProviders({
    configDir: sFix.configDir, site: "https://sync.example.test", identity: ACCOUNT, name: "Sync",
    keys: [kA, kB], mode: "site", slotId: "sub2api-sync", slotPinned: true,
  })
  applyNativeProviders(sFix.configDir, initialPlan)

  // User manually overrides kB's rate in Magpie UI
  const disk = JSON.parse(fs.readFileSync(sFix.file, "utf8"))
  disk.providers[0].keyPriceRates[idB] = 1.8
  fs.writeFileSync(sFix.file, JSON.stringify(disk))

  // Remove kA, keep kB (customized 1.8), add kC (0.9)
  const sync1 = planNativeProviders({
    configDir: sFix.configDir, site: "https://sync.example.test", identity: ACCOUNT, name: "Sync",
    keys: [kB, kC], mode: "site", slotId: "sub2api-sync", slotPinned: true,
    knownCards: initialPlan.nativeCards,
  })
  applyNativeProviders(sFix.configDir, sync1)
  let after1 = JSON.parse(fs.readFileSync(sFix.file, "utf8")).providers[0]
  assert.deepEqual(after1.keyPriceRates, { [idB]: 1.8, [idC]: 0.9 })
  assert.equal(after1.keyPriceRates[idA], undefined)

  // Turn ON topUpRate with applyConfig: removes matching auto rate on kC, keeps user's manual 1.8 on kB
  const sync2 = planNativeProviders({
    configDir: sFix.configDir, site: "https://sync.example.test", identity: ACCOUNT, name: "Sync",
    keys: [kB, kC], mode: "site", slotId: "sub2api-sync", slotPinned: true,
    applyConfig: true,
    knownCards: sync1.nativeCards,
    nativeConfig: { global: {}, site: { topUpRate: 0.07 } },
  })
  applyNativeProviders(sFix.configDir, sync2)
  let after2 = JSON.parse(fs.readFileSync(sFix.file, "utf8")).providers[0]
  assert.equal(after2.topUpRate, 0.07)
  assert.deepEqual(after2.keyPriceRates, { [idB]: 1.8 })

  // Turn OFF topUpRate (site sets topUpRate: null) with applyConfig and add kD: preserves kB=1.8, backfills kC=0.9 & kD=0.6
  const sync3 = planNativeProviders({
    configDir: sFix.configDir, site: "https://sync.example.test", identity: ACCOUNT, name: "Sync",
    keys: [kB, kC, kD], mode: "site", slotId: "sub2api-sync", slotPinned: true,
    applyConfig: true,
    knownCards: sync2.nativeCards,
    nativeConfig: { global: {}, site: { topUpRate: null } },
  })
  applyNativeProviders(sFix.configDir, sync3)
  let after3 = JSON.parse(fs.readFileSync(sFix.file, "utf8")).providers[0]
  assert.equal(after3.topUpRate, undefined)
  assert.deepEqual(after3.keyPriceRates, { [idB]: 1.8, [idC]: 0.9, [idD]: 0.6 })
})

test("group repricing updates generated rates on old and new cards and preserves a manual override", (t) => {
  const { configDir, file, spec } = fixture(t)
  let knownCards
  /** Sync a new upstream price and read the card as Magpie would. */
  function sync(rateMultiplier) {
    const plan = planNativeProviders({ ...spec, keys: [{ ...GROUP_ONE, rateMultiplier }], knownCards })
    applyNativeProviders(configDir, plan)
    knownCards = plan.nativeCards
    return JSON.parse(fs.readFileSync(file, "utf8")).providers[0]
  }
  assert.equal(sync(0.5).priceRate, 0.5)
  // Pre-upgrade cards have a legacy generated name ({site} · {group} · {rate}) and group ID but no saved pricing history.
  const legacy = JSON.parse(fs.readFileSync(file, "utf8"))
  legacy.providers[0].name = "Example relay · Group One · 0.5x"
  fs.writeFileSync(file, JSON.stringify(legacy))
  knownCards = { groups: knownCards.groups }
  const repriced = sync(1.5)
  assert.equal(repriced.priceRate, 1.5)
  assert.equal(repriced.name, "Example relay · Group One")
  assert.equal(sync(0.75).priceRate, 0.75)
  const disk = JSON.parse(fs.readFileSync(file, "utf8"))
  disk.providers[0].priceRate = 0.42
  fs.writeFileSync(file, JSON.stringify(disk))
  assert.equal(sync(2).priceRate, 0.42)
  assert.equal(sync(3).priceRate, 0.42)
})

test("merged cards follow uniform and per-key price changes across syncs", (t) => {
  const { configDir, file, spec } = fixture(t)
  let knownCards
  /** Apply the two upstream group rates and read the merged native card. */
  function sync(first, second) {
    const keys = [{ ...GROUP_ONE, rateMultiplier: first }, { ...GROUP_TWO, rateMultiplier: second }]
    const plan = planNativeProviders({ ...spec, mode: "site", keys, knownCards })
    applyNativeProviders(configDir, plan)
    knownCards = plan.nativeCards
    return JSON.parse(fs.readFileSync(file, "utf8")).providers[0]
  }
  assert.equal(sync(1, 1).priceRate, 1)
  const mixed = sync(0.5, 1.5)
  assert.equal(mixed.priceRate, undefined)
  assert.deepEqual(mixed.keyPriceRates, { [magpieKeyId(GROUP_ONE.key)]: 0.5, [magpieKeyId(GROUP_TWO.key)]: 1.5 })
  assert.equal(sync(0.8, 1.5).keyPriceRates[magpieKeyId(GROUP_ONE.key)], 0.8)
  const uniform = sync(2, 2)
  assert.equal(uniform.keyPriceRates, undefined)
  assert.equal(uniform.priceRate, 2)
})

test("sync updates a positive recharge rate and removes it when the setting returns to the default", (t) => {
  const { configDir, file, spec } = fixture(t)
  const key = { ...GROUP_ONE, rateMultiplier: 0.5 }
  let knownCards

  /** Apply a provider sync and read the actual stored card. */
  function sync(site, { legacyReset = false, applyConfig = true } = {}) {
    const tracked = legacyReset ? { groups: knownCards.groups } : knownCards
    const plan = planNativeProviders({ ...spec, keys: [key], applyConfig, knownCards: tracked, nativeConfig: { site } })
    applyNativeProviders(configDir, plan)
    knownCards = plan.nativeCards
    return JSON.parse(fs.readFileSync(file, "utf8")).providers[0]
  }

  assert.equal(sync({ topUpRate: 0.1 }, { applyConfig: false }).priceRate, 0.05)
  // Key-only sync keeps the existing topUpRate and carries forward managed tracking until config is explicitly applied.
  const untouched = sync({ topUpRate: 0.2 }, { applyConfig: false })
  assert.equal(untouched.topUpRate, 0.1)
  assert.equal(untouched.priceRate, 0.05)
  const updated = sync({ topUpRate: 0.2 })
  assert.equal(updated.topUpRate, 0.2)
  assert.equal(updated.priceRate, 0.1)
  const stillKept = sync({}, { applyConfig: false })
  assert.equal(stillKept.topUpRate, 0.2)
  const cleared = sync({})
  assert.equal(cleared.topUpRate, undefined)
  assert.equal(cleared.priceRate, 0.5)

  sync({ topUpRate: 0.3 })
  const legacy = sync({ resetTopUpRate: 0.3 }, { legacyReset: true })
  assert.equal(legacy.topUpRate, undefined)
  assert.equal(legacy.priceRate, 0.5)

  sync({ topUpRate: 0.1 })
  fs.writeFileSync(file, JSON.stringify({ providers: [{ ...updated, topUpRate: 0.4, priceRate: 0.42 }] }))
  // Key-only sync does not adopt a user-edited topUpRate as plugin-managed.
  const keySyncManual = sync({ topUpRate: 0.1 }, { applyConfig: false })
  assert.equal(keySyncManual.topUpRate, 0.4)
  assert.equal(keySyncManual.priceRate, 0.42)
  const manual = sync({})
  assert.equal(manual.topUpRate, 0.4)
  assert.equal(manual.priceRate, 0.42)
})

test("sync enables a previously disabled model catalog when applyConfig is set and preserves user picks in list mode", (t) => {
  const { configDir, file, spec } = fixture(t)
  const options = { ...spec, keys: [GROUP_ONE] }
  const initial = planNativeProviders({ ...options, nativeConfig: { site: { modelSelection: "none" } } })
  applyNativeProviders(configDir, initial)
  const catalog = ["chosen-model", "another-model"]
  const enabled = planNativeProviders({
    ...options, applyConfig: true, knownCards: initial.nativeCards, nativeConfig: { site: { modelSelection: "all" } },
    modelsByTarget: new Map([["group:1", catalog]]),
  })
  applyNativeProviders(configDir, enabled)
  const data = JSON.parse(fs.readFileSync(file, "utf8"))
  assert.equal(data.providers[0].noModels, undefined)
  assert.deepEqual(data.providers[0].models, catalog)
  data.providers[0].models = ["chosen-model"]
  fs.writeFileSync(file, JSON.stringify(data))

  for (let sync = 0; sync < 2; sync++) {
    const list = planNativeProviders({
      ...options, applyConfig: true, knownCards: enabled.nativeCards, nativeConfig: { site: { modelSelection: "list" } },
    })
    applyNativeProviders(configDir, list)
    const [saved] = JSON.parse(fs.readFileSync(file, "utf8")).providers
    assert.deepEqual(saved.models, ["chosen-model"])
    assert.deepEqual(saved.pickedFrom, catalog)
  }
})

test("key-only sync preserves manual edits on existing native cards while still applying defaults to new cards", (t) => {
  const { configDir, file, spec } = fixture(t)
  const defaults = {
    global: {
      nameTemplate: "[{site}] {group}",
      modelSelection: "best",
      contexts: "*=128k",
      routing: "rotate",
      unlisted: false,
      headers: { "X-Env": "global" },
      priceRate: 1.2,
    },
    site: {},
  }
  const initial = planNativeProviders({
    ...spec,
    keys: [{ ...GROUP_ONE, rateMultiplier: 0.5 }],
    nativeConfig: defaults,
  })
  applyNativeProviders(configDir, initial)

  // User manually customizes the existing card inside Magpie
  const edited = JSON.parse(fs.readFileSync(file, "utf8"))
  edited.providers[0].name = "My Custom Claude"
  delete edited.providers[0].bestInFamily
  edited.providers[0].models = ["claude-opus-4-6"]
  edited.providers[0].pickedFrom = ["claude-opus-4-6", "claude-sonnet-4-6"]
  edited.providers[0].contexts = { "claude-opus-4-6": 1_000_000 }
  edited.providers[0].routing = "fast"
  edited.providers[0].unlisted = true
  edited.providers[0].headers = { "X-Custom": "mine" }
  edited.providers[0].priceRate = 0.42
  fs.writeFileSync(file, JSON.stringify(edited))

  // Key-only sync adds a second key to group 1 and creates a new card for group 2
  const extraGroup1Key = { id: 10, name: "g1-b", key: "sk-group-1-b", groupId: 1, groupName: "Group One", rateMultiplier: 0.5, protocol: "anthropic" }
  const keySync = planNativeProviders({
    ...spec,
    keys: [{ ...GROUP_ONE, rateMultiplier: 0.5 }, extraGroup1Key, { ...GROUP_TWO, rateMultiplier: 1.5 }],
    knownCards: initial.nativeCards,
    nativeConfig: defaults,
  })
  applyNativeProviders(configDir, keySync)
  const afterKeySync = JSON.parse(fs.readFileSync(file, "utf8")).providers
  assert.equal(afterKeySync.length, 2)

  // Existing card synced the new key while keeping every manual edit untouched
  const card1 = afterKeySync[0]
  assert.equal(card1.keys.length, 1)
  assert.equal(card1.keys[0].key, "sk-group-1-b")
  assert.equal(card1.name, "My Custom Claude")
  assert.equal(card1.bestInFamily, undefined)
  assert.deepEqual(card1.models, ["claude-opus-4-6"])
  assert.deepEqual(card1.contexts, { "claude-opus-4-6": 1_000_000 })
  assert.equal(card1.routing, "fast")
  assert.equal(card1.unlisted, true)
  assert.deepEqual(card1.headers, { "X-Custom": "mine" })
  assert.equal(card1.priceRate, 0.42)

  // Newly created group 2 card still receives full plugin defaults
  const card2 = afterKeySync[1]
  assert.equal(card2.name, "[Example relay] Group Two")
  assert.equal(card2.bestInFamily, true)
  assert.deepEqual(card2.contexts, { "*": 128_000 })
  assert.equal(card2.routing, "rotate")
  assert.equal(card2.unlisted, undefined)
  assert.deepEqual(card2.headers, { "X-Env": "global" })
  assert.equal(card2.priceRate, 1.2)

  // Explicit applyConfig pushes configured defaults onto existing cards
  const configSync = planNativeProviders({
    ...spec,
    applyConfig: true,
    keys: [{ ...GROUP_ONE, rateMultiplier: 0.5 }, extraGroup1Key, { ...GROUP_TWO, rateMultiplier: 1.5 }],
    knownCards: keySync.nativeCards,
    nativeConfig: defaults,
  })
  applyNativeProviders(configDir, configSync)
  const afterConfigSync = JSON.parse(fs.readFileSync(file, "utf8")).providers[0]
  assert.equal(afterConfigSync.name, "[Example relay] Group One")
  assert.equal(afterConfigSync.bestInFamily, true)
  assert.equal(afterConfigSync.models, undefined)
  assert.deepEqual(afterConfigSync.contexts, { "*": 128_000 })
  assert.equal(afterConfigSync.routing, "rotate")
  assert.equal(afterConfigSync.unlisted, undefined)
  assert.deepEqual(afterConfigSync.headers, { "X-Env": "global" })
  assert.equal(afterConfigSync.priceRate, 1.2)
})

test("sync auto-updates unmodified provider names for group/site renames and protects user-customized names including pre-upgrade cards", (t) => {
  const { configDir, file, spec } = fixture(t)
  const initial = planNativeProviders({
    ...spec,
    keys: [GROUP_ONE, GROUP_TWO],
  })
  applyNativeProviders(configDir, initial)
  let saved = JSON.parse(fs.readFileSync(file, "utf8")).providers
  assert.deepEqual(saved.map((p) => p.name), ["Example relay · Group One", "Example relay · Group Two"])

  // Customize card 2's name in Magpie; leave card 1 untouched
  const edited = JSON.parse(fs.readFileSync(file, "utf8"))
  edited.providers[1].name = "My Preferred Card"
  fs.writeFileSync(file, JSON.stringify(edited))

  // Upstream renames both groups and the site title changes
  const renamedKeys = [
    { ...GROUP_ONE, groupName: "Claude Pro" },
    { ...GROUP_TWO, groupName: "OpenAI Pro" },
  ]
  const sync1 = planNativeProviders({
    ...spec,
    name: "Renamed Relay",
    keys: renamedKeys,
    knownCards: initial.nativeCards,
  })
  applyNativeProviders(configDir, sync1)
  saved = JSON.parse(fs.readFileSync(file, "utf8")).providers
  assert.equal(saved[0].name, "Renamed Relay · Claude Pro")
  assert.equal(saved[1].name, "My Preferred Card")
  // Repeated sync with no upstream changes stays a no-op (does not churn managedNames)
  const noop = planNativeProviders({
    ...spec,
    name: "Renamed Relay",
    keys: renamedKeys,
    knownCards: sync1.nativeCards,
  })
  assert.equal(noop.configChanged, false)
  assert.deepEqual(noop.nativeCards.managedNames, sync1.nativeCards.managedNames)

  // Pre-upgrade cards without managedNames: adopt matching generated name, never overwrite custom name
  const preUpgradeKnown = { groups: sync1.nativeCards.groups }
  const syncLegacy = planNativeProviders({
    ...spec,
    name: "Renamed Relay",
    keys: renamedKeys,
    knownCards: preUpgradeKnown,
    nativeConfig: { global: { nameTemplate: "[{site}] {group}" }, site: {} },
  })
  applyNativeProviders(configDir, syncLegacy)
  saved = JSON.parse(fs.readFileSync(file, "utf8")).providers
  assert.equal(saved[0].name, "[Renamed Relay] Claude Pro")
  assert.equal(saved[1].name, "My Preferred Card")
})

test("parsePaymentRechargeRate, readSiteRechargeRate, and POST /api/site-recharge-rate read balance_recharge_multiplier safely", async (t) => {
  assert.deepEqual(parsePaymentRechargeRate({ balance_recharge_multiplier: 14.2857 }), {
    ok: true, multiplier: 14.2857, topUpRate: 0.07,
  })
  assert.deepEqual(parsePaymentRechargeRate({ payment: { balance_recharge_multiplier: "14", default_currency: "cny" } }), {
    ok: true, multiplier: 14, topUpRate: 0.0714, currency: "CNY",
  })
  assert.deepEqual(parsePaymentRechargeRate({ config: { enabled: false } }), {
    ok: false, reason: "payment_disabled",
  })
  assert.deepEqual(parsePaymentRechargeRate({ balance_recharge_multiplier: 0.0001 }), {
    ok: false, reason: "out_of_range", multiplier: 0.0001,
  })

  const relaySite = "https://pay-relay.example.test"
  const fakeFetch = (routes) => async (url) => {
    const pathname = new URL(url).pathname
    const hit = routes[pathname]
    if (!hit) {
      return new Response(JSON.stringify({ code: 404, message: "not found" }), {
        status: 404, headers: { "content-type": "application/json" },
      })
    }
    return new Response(JSON.stringify(hit.body), {
      status: hit.status ?? 200, headers: { "content-type": "application/json" },
    })
  }

  // Fallback chain: checkout-info 404 -> payment/config 200 -> returns topUpRate
  const resFromConfig = await readSiteRechargeRate(relaySite, {
    fetchImpl: fakeFetch({
      "/api/v1/payment/config": { body: { code: 0, data: { enabled: true, balance_recharge_multiplier: 10, currency: "CNY" } } },
    }),
  })
  assert.deepEqual(resFromConfig, { ok: true, multiplier: 10, topUpRate: 0.1, currency: "CNY", source: "payment-config" })

  // Payment disabled without multiplier
  const resDisabled = await readSiteRechargeRate(relaySite, {
    fetchImpl: fakeFetch({
      "/api/v1/payment/config": { body: { code: 0, data: { payment_enabled: false } } },
    }),
  })
  assert.equal(resDisabled.ok, false)
  assert.equal(resDisabled.reason, "payment_disabled")

  // HTTP /api/site-recharge-rate integration using signed-in slot account and rotated token persistence
  const { configDir } = fixture(t)
  const authFile = path.join(configDir, "plugin-auth.json")
  const acctHash = createHash("sha256").update(JSON.stringify([relaySite, ACCOUNT])).digest("hex").slice(0, 24)
  fs.writeFileSync(authFile, JSON.stringify({
    [`native-sub2api-session#${acctHash}`]: {
      type: "api",
      key: "",
      metadata: {
        site: relaySite,
        loginEmail: ACCOUNT,
        accessToken: "stale-jwt",
        refreshToken: "old-rt",
        expiresAt: Date.now() - 60_000,
        sub2apiSlot: "sub2api-pay",
      },
    },
  }))

  const originalFetch = globalThis.fetch
  const accountSettings = createAccountSettings({
    input: {
      directory: configDir,
      client: {
        auth: {
          async set({ path: { id }, body }) {
            const data = JSON.parse(fs.readFileSync(authFile, "utf8"))
            fs.writeFileSync(authFile, JSON.stringify({ ...data, [id]: body }))
          },
          async remove({ path: { id } }) {
            const data = JSON.parse(fs.readFileSync(authFile, "utf8"))
            delete data[id]
            fs.writeFileSync(authFile, JSON.stringify(data))
          },
        },
      },
    },
    slots: [{ id: "sub2api-pay", name: "PayRelay", site: relaySite }],
    async readKeys(auth) { return { auth, keys: [] } },
    readRechargeRate: (target, opts) => readSiteRechargeRate(target, {
      ...opts,
      fetchImpl: async (url, init) => {
        const pathname = new URL(url).pathname
        if (pathname === "/api/v1/auth/refresh") {
          return new Response(JSON.stringify({
            code: 0,
            data: { access_token: "fresh-jwt", refresh_token: "new-rt", expires_in: 3600 },
          }), { status: 200, headers: { "content-type": "application/json" } })
        }
        if (pathname === "/api/v1/payment/checkout-info") {
          assert.equal(init.headers.authorization, "Bearer fresh-jwt")
          return new Response(JSON.stringify({
            code: 0,
            data: { balance_recharge_multiplier: 14.2857, currency: "CNY" },
          }), { status: 200, headers: { "content-type": "application/json" } })
        }
        return new Response("{}", { status: 404 })
      },
    }),
    nativeProtocol: () => "anthropic",
    extractRawEmail: (auth) => auth.metadata.loginEmail,
    formatAccountLabel: (email, site) => `${email} · ${site}`,
    credentialsChanged: (a, b) => a?.metadata?.accessToken !== b?.metadata?.accessToken,
    credentialUpdate: (base, updated) => ({ ...base, metadata: { ...base.metadata, ...updated.metadata } }),
  })

  const server = createNativeSettings({
    key: ACCESS,
    expires: Date.now() + 60_000,
    ...accountSettings,
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(() => server.close())
  const base = `http://127.0.0.1:${server.address().port}/api/`

  const unauth = await originalFetch(base + "site-recharge-rate", {
    method: "POST",
    headers: { Origin: "null" },
    body: JSON.stringify({ site: relaySite, slot: "sub2api-pay" }),
  })
  assert.equal(unauth.status, 403)

  const getRes = await originalFetch(base + "site-recharge-rate", {
    headers: { Origin: "null", Authorization: "Bearer " + ACCESS },
  })
  assert.equal(getRes.status, 405)

  const badRes = await originalFetch(base + "site-recharge-rate", {
    method: "POST",
    headers: { Origin: "null", Authorization: "Bearer " + ACCESS },
    body: JSON.stringify({ site: "http://remote.invalid" }),
  })
  assert.equal(badRes.status, 400)

  const okRes = await originalFetch(base + "site-recharge-rate", {
    method: "POST",
    headers: { Origin: "null", Authorization: "Bearer " + ACCESS },
    body: JSON.stringify({ site: `${relaySite}/`, slot: "sub2api-pay" }),
  })
  assert.equal(okRes.status, 200)
  assert.deepEqual(await okRes.json(), {
    ok: true,
    multiplier: 14.2857,
    topUpRate: 0.07,
    currency: "CNY",
    source: "checkout-info",
  })

  const updatedAuths = JSON.parse(fs.readFileSync(authFile, "utf8"))
  assert.equal(updatedAuths[`native-sub2api-session#${acctHash}`].metadata.accessToken, "fresh-jwt")
  assert.equal(updatedAuths[`native-sub2api-session#${acctHash}`].metadata.refreshToken, "new-rt")
})

test("autoReadTopUpRate probes recharge rate on first login and ignores failures or explicit overrides", async (t) => {
  const { configDir, file } = fixture(t)
  const readProviders = () => JSON.parse(fs.readFileSync(file, "utf8")).providers || []
  const siteAuto = "https://auto-rate.example.test"
  const siteFail = "https://no-rate.example.test"
  const sitePreset = "https://preset-rate.example.test"
  const siteCleared = "https://cleared-rate.example.test"
  const authFile = path.join(configDir, "plugin-auth.json")
  fs.writeFileSync(authFile, JSON.stringify({}))

  const originalFetch = globalThis.fetch
  globalThis.fetch = async (input, init = {}) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url === siteAuto + "/api/v1/auth/me") {
      return Response.json({ code: 0, data: { email: "user@example.test" } })
    }
    if (url.endsWith("/api/v1/auth/login")) {
      const body = JSON.parse(init.body)
      return new Response(JSON.stringify({
        code: 0,
        data: { access_token: `at-${body.email}`, refresh_token: `rt-${body.email}`, expires_in: 3600, user: { email: body.email } },
      }), { status: 200, headers: { "content-type": "application/json" } })
    }
    return originalFetch(input, init)
  }
  t.after(() => { globalThis.fetch = originalFetch })

  const rateCalls = []
  let failMode = "ok"
  const accountSettings = createAccountSettings({
    input: {
      directory: configDir,
      client: {
        auth: {
          async set({ path: { id }, body }) {
            const data = JSON.parse(fs.readFileSync(authFile, "utf8"))
            fs.writeFileSync(authFile, JSON.stringify({ ...data, [id]: body }))
          },
          async remove({ path: { id } }) {
            const data = JSON.parse(fs.readFileSync(authFile, "utf8"))
            delete data[id]
            fs.writeFileSync(authFile, JSON.stringify(data))
          },
        },
      },
    },
    slots: [
      { id: "sub2api-auto", name: "AutoSite", site: siteAuto },
      { id: "sub2api-fail", name: "NoRateSite", site: siteFail },
      { id: "sub2api-preset", name: "PresetSite", site: sitePreset, nativeDefaults: { topUpRate: 0.5 } },
      { id: "sub2api-cleared", name: "ClearedSite", site: siteCleared, nativeDefaults: { topUpRate: null } },
    ],
    async readKeys(auth) {
      return {
        auth,
        keys: [{ id: 21, name: "main", key: "sk-auto-rate-1", groupId: 1, groupName: "Claude", protocol: "anthropic", usable: true }],
      }
    },
    async readRechargeRate(target, opts) {
      rateCalls.push({ site: typeof target === "string" ? target : target?.metadata?.site, hasSignal: opts?.signal instanceof AbortSignal })
      if (failMode === "throw") throw new Error("boom")
      if (failMode === "unsupported") return { ok: false, reason: "unsupported" }
      if (target?.metadata?.site === siteAuto) {
        return readSiteRechargeRate(target, {
          ...opts,
          /** Exercise a rotation during checkout before falling back to the payment config. */
          async fetchImpl(url, init) {
            const route = new URL(url).pathname
            const bearer = new Headers(init.headers).get("authorization")
            if (route === "/api/v1/auth/refresh") {
              assert.equal(JSON.parse(init.body).refresh_token, "fixture-before-refresh")
              return Response.json({ code: 0, data: {
                access_token: "fixture-current-access", refresh_token: "fixture-current-refresh", expires_in: 3600,
              } })
            }
            if (bearer !== "Bearer fixture-current-access") return Response.json({ code: 401 }, { status: 401 })
            if (route === "/api/v1/payment/config") {
              return Response.json({ code: 0, data: { balance_recharge_multiplier: 12.5 } })
            }
            return Response.json({ code: 404 }, { status: 404 })
          },
        })
      }
      return { ok: true, multiplier: 12.5, topUpRate: 0.08, currency: "CNY", source: "checkout-info" }
    },
    nativeProtocol(_a, k) { return k.protocol },
    extractRawEmail: (auth) => auth.metadata.email || auth.metadata.loginEmail,
    formatAccountLabel: (email, s) => `${email} · ${s}`,
  })

  const server = createNativeSettings({
    key: ACCESS,
    expires: Date.now() + 60_000,
    ...accountSettings,
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(() => server.close())
  const base = `http://127.0.0.1:${server.address().port}/api/`

  // Bounded timeoutMs on /api/site-recharge-rate forwards AbortSignal cleanly
  const rateProbeRes = await originalFetch(base + "site-recharge-rate", {
    method: "POST",
    headers: { Origin: "null", Authorization: "Bearer " + ACCESS },
    body: JSON.stringify({ site: siteAuto, slot: "", timeoutMs: 2000 }),
  })
  assert.equal(rateProbeRes.status, 200)
  assert.equal((await rateProbeRes.json()).topUpRate, 0.08)
  assert.equal(rateCalls.at(-1).hasSignal, true)

  // Stage 2 happy path: first login with autoReadTopUpRate returns autoTopUpRate and sets provider topUpRate
  rateCalls.length = 0
  const previewRes = await originalFetch(base + "preview", {
    method: "POST",
    headers: { Origin: "null", Authorization: "Bearer " + ACCESS },
    body: JSON.stringify({
      account: "",
      slot: "sub2api-auto",
      site: siteAuto,
      method: "token",
      token: JSON.stringify({ auth_token: "fixture-before-access", refresh_token: "fixture-before-refresh" }),
      mode: "group",
      prune: false,
      autoReadTopUpRate: true,
    }),
  })
  assert.equal(previewRes.status, 200)
  const previewJson = await previewRes.json()
  assert.equal(previewJson.autoTopUpRate, 0.08)
  assert.equal(rateCalls.length, 1)

  const applyRes = await originalFetch(base + "apply", {
    method: "POST",
    headers: { Origin: "null", Authorization: "Bearer " + ACCESS },
    body: JSON.stringify({ id: previewJson.id }),
  })
  assert.equal(applyRes.status, 200)
  const autoProviders = readProviders().filter((p) => String(p.anthropic || p.chat || p.modelsURL || "").startsWith(siteAuto))
  assert.equal(autoProviders.length, 1)
  assert.equal(autoProviders[0].topUpRate, 0.08)
  const savedSessions = Object.values(JSON.parse(fs.readFileSync(authFile, "utf8")))
  const savedLogin = savedSessions.find((session) => session.metadata.site === siteAuto)
  assert.equal(savedLogin.metadata.accessToken, "fixture-current-access")
  assert.equal(savedLogin.metadata.refreshToken, "fixture-current-refresh")

  // Non-fatal failure/unsupported path: preview & apply still succeed cleanly without topUpRate
  failMode = "throw"
  const failPreviewRes = await originalFetch(base + "preview", {
    method: "POST",
    headers: { Origin: "null", Authorization: "Bearer " + ACCESS },
    body: JSON.stringify({
      account: "",
      slot: "sub2api-fail",
      site: siteFail,
      method: "password",
      email: "user2@example.test",
      password: "pw",
      mode: "group",
      prune: false,
      autoReadTopUpRate: true,
    }),
  })
  assert.equal(failPreviewRes.status, 200)
  const failPreviewJson = await failPreviewRes.json()
  assert.equal("autoTopUpRate" in failPreviewJson, false)

  const failApplyRes = await originalFetch(base + "apply", {
    method: "POST",
    headers: { Origin: "null", Authorization: "Bearer " + ACCESS },
    body: JSON.stringify({ id: failPreviewJson.id }),
  })
  assert.equal(failApplyRes.status, 200)
  const failProviders = readProviders().filter((p) => String(p.anthropic || p.chat || p.modelsURL || "").startsWith(siteFail))
  assert.equal(failProviders.length, 1)
  assert.equal("topUpRate" in failProviders[0], false)

  // Explicit preset or explicit null topUpRate skips readRechargeRate and keeps slot setting
  failMode = "ok"
  rateCalls.length = 0
  const presetPlan = await accountSettings.prepare({
    account: "",
    slot: "sub2api-preset",
    site: sitePreset,
    method: "password",
    email: "preset@example.test",
    password: "pw",
    mode: "group",
    autoReadTopUpRate: true,
  })
  const clearedPlan = await accountSettings.prepare({
    account: "",
    slot: "sub2api-cleared",
    site: siteCleared,
    method: "password",
    email: "cleared@example.test",
    password: "pw",
    mode: "group",
    autoReadTopUpRate: true,
  })
  assert.equal(rateCalls.length, 0)
  assert.equal("autoTopUpRate" in presetPlan, false)
  assert.equal("autoTopUpRate" in clearedPlan, false)
})

test("createAccountSettings prefers non-archived entries, normalizes flat sessionAuth, and strips stale fields on disable", async (t) => {
  const { configDir } = fixture(t)
  const authFile = path.join(configDir, "plugin-auth.json")
  const flatSite = "https://flat.example.test"
  const email = "flat@example.test"
  const accountHash = createHash("sha256").update(JSON.stringify([flatSite, email.toLowerCase()])).digest("hex").slice(0, 24)
  const archivedId = `native-sub2api-session#${accountHash}`
  fs.writeFileSync(authFile, JSON.stringify({
    [archivedId]: {
      type: "api",
      key: "",
      site: flatSite,
      email,
      accessToken: "archived-stale-token",
      refreshToken: "archived-stale-refresh",
    },
    "sub2api-legacy": {
      type: "api",
      key: "",
      metadata: [],
      site: flatSite,
      email,
      username: "flat-user",
      accessToken: "live-flat-token",
      refreshToken: "live-flat-refresh",
      expiresAt: Date.now() + 60_000,
      apiKeys: [{ id: 5, key: "sk-flat-5" }],
      apiKeyId: 5,
      apiPlatform: "anthropic",
      modelRoutes: { "m": { keys: ["5"] } },
      nativeCards: ["card-1"],
    },
  }))

  let seenReadToken = ""
  const settings = createAccountSettings({
    input: {
      directory: configDir,
      client: {
        auth: {
          async set({ path: { id }, body }) {
            const data = JSON.parse(fs.readFileSync(authFile, "utf8"))
            fs.writeFileSync(authFile, JSON.stringify({ ...data, [id]: body }))
          },
          async remove({ path: { id } }) {
            const data = JSON.parse(fs.readFileSync(authFile, "utf8"))
            delete data[id]
            fs.writeFileSync(authFile, JSON.stringify(data))
          },
        },
      },
    },
    slots: [{ id: "sub2api-slot", name: "Flat Relay", site: flatSite }],
    async readKeys(auth) {
      seenReadToken = auth.accessToken || auth.metadata?.accessToken || ""
      return { auth, keys: [{ id: 5, name: "k", key: "sk-flat-5", groupId: 1, groupName: "G1", protocol: "anthropic", usable: true }] }
    },
    nativeProtocol(_a, k) { return k.protocol },
    extractRawEmail(auth) { return auth.metadata?.email || auth.metadata?.loginEmail || auth.email || "" },
    formatAccountLabel(e, s) { return `${e} · ${s}` },
  })

  const listed = settings.list()
  const account = listed.accounts.find((entry) => entry.site === flatSite)
  assert.ok(account)

  const panelPlan = await settings.prepare({ account: account.id, slot: "sub2api-slot", mode: "panel" })
  assert.equal(seenReadToken, "live-flat-token")
  await settings.apply(panelPlan)
  let stored = JSON.parse(fs.readFileSync(authFile, "utf8"))
  const liveEntry = Object.values(stored).find((entry) => entry?.metadata?.sub2apiMode === "panel")
  assert.ok(liveEntry)
  assert.equal(liveEntry.metadata.accessToken, "live-flat-token")
  assert.equal(liveEntry.metadata.refreshToken, "live-flat-refresh")
  for (const stale of ["email", "username", "accessToken", "refreshToken", "site", "apiKeys", "apiKeyId", "apiPlatform", "modelRoutes"]) {
    assert.equal(stale in liveEntry, false, `panel entry should drop top-level ${stale}`)
  }
  for (const apiField of ["apiKeys", "apiKeyId", "apiPlatform", "modelRoutes"]) {
    assert.equal(apiField in liveEntry.metadata, false, `panel metadata should drop ${apiField}`)
  }

  // Re-seed flat auth with array metadata to verify prepareDisable migration & cleanup too
  fs.writeFileSync(authFile, JSON.stringify({
    "sub2api-flat": {
      type: "api",
      key: "sk-flat-5",
      metadata: [],
      site: flatSite,
      email,
      loginEmail: email,
      accessToken: "disable-flat-token",
      refreshToken: "disable-flat-refresh",
      sub2apiSlot: "sub2api-flat",
      sub2apiMode: "plugin",
      apiKeys: [{ id: 5 }],
      apiPlatform: "anthropic",
      nativeCards: ["card-1"],
    },
  }))
  const disableAcc = settings.list().accounts.find((entry) => entry.site === flatSite)
  const disablePlan = await settings.prepare({ account: disableAcc.id, mode: "disable" })
  await settings.apply(disablePlan)
  stored = JSON.parse(fs.readFileSync(authFile, "utf8"))
  const disabledEntry = stored[`native-sub2api-session#${disableAcc.id}`]
  assert.ok(disabledEntry)
  assert.equal(Array.isArray(disabledEntry.metadata), false)
  assert.equal(disabledEntry.metadata.accessToken, "disable-flat-token")
  for (const stale of ["email", "accessToken", "refreshToken", "site", "loginEmail", "sub2apiSlot", "sub2apiMode", "apiKeys", "apiPlatform", "nativeCards"]) {
    assert.equal(stale in disabledEntry, false, `disabled entry should drop top-level ${stale}`)
  }
})

test("createNativeSettings classifies TimeoutError, AbortError, and filesystem errno codes accurately", async () => {
  const key = "b".repeat(64)
  let nextError = new DOMException("timed out", "TimeoutError")
  const server = createNativeSettings({
    key,
    expires: Date.now() + 60_000,
    list: () => ({ sites: [], accounts: [] }),
    prepare: () => { throw nextError },
    apply: () => {},
  })

  async function postPreview() {
    const req = Readable.from([Buffer.from(JSON.stringify({ account: "a", mode: "group" }))])
    req.method = "POST"
    req.url = "/api/preview"
    req.headers = {
      host: "127.0.0.1:4321",
      origin: "null",
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    }
    req.socket = { remoteAddress: "127.0.0.1", localPort: 4321 }
    return await new Promise((resolve) => {
      const res = {
        statusCode: 200,
        headers: {},
        chunks: [],
        writeHead(code, hdrs = {}) {
          this.statusCode = code
          Object.assign(this.headers, hdrs)
          return this
        },
        setHeader(name, value) {
          this.headers[String(name).toLowerCase()] = value
        },
        end(chunk) {
          if (chunk) this.chunks.push(Buffer.from(chunk))
          resolve({
            status: this.statusCode,
            body: JSON.parse(Buffer.concat(this.chunks).toString("utf8")),
          })
        },
      }
      server.emit("request", req, res)
    })
  }

  const timedOut = await postPreview()
  assert.equal(timedOut.status, 400)
  assert.equal(timedOut.body.error, "请求超时，请稍后重试")

  nextError = new DOMException("aborted", "AbortError")
  const aborted = await postPreview()
  assert.equal(aborted.status, 400)
  assert.equal(aborted.body.error, "请求已取消")

  nextError = Object.assign(new Error("permission denied"), { code: "EACCES" })
  const eacces = await postPreview()
  assert.equal(eacces.status, 400)
  assert.equal(eacces.body.error, "无法读取或写入供应商配置，请检查 Magpie 配置目录的权限")
})

test("concurrent balances and key sync on an expired browser-token account share one single-use refresh and persist cleanly", async (t) => {
  const { createHash } = await import("node:crypto")
  const { readKeyList, usageOnce } = await import("../internal.mjs")
  const { configDir } = fixture(t)
  const site = "https://single-use-rt.example.test"
  const email = "alice@example.test"
  const acctId = createHash("sha256").update(JSON.stringify([site, email])).digest("hex").slice(0, 24)
  const authKey = `native-sub2api-session#${acctId}`
  const authFile = path.join(configDir, "plugin-auth.json")
  const writeAuth = (obj) => fs.writeFileSync(authFile, JSON.stringify(obj))
  const readAuth = () => JSON.parse(fs.readFileSync(authFile, "utf8"))
  writeAuth({
    [authKey]: {
      type: "api",
      key: "",
      metadata: {
        site,
        loginEmail: email,
        sub2apiMode: "group",
        sub2apiSlot: "sub2api-single",
        accessToken: "at-expired",
        refreshToken: "rt-once-1",
        expiresAt: Date.now() - 60_000,
      },
    },
  })

  let validRefresh = "rt-once-1"
  let refreshCalls = 0
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (input, init = {}) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url === `${site}/api/v1/auth/refresh`) {
      refreshCalls += 1
      const body = JSON.parse(init.body)
      await new Promise((r) => setTimeout(r, 20))
      if (body.refresh_token !== validRefresh) {
        return new Response(JSON.stringify({ code: 401, reason: "REFRESH_TOKEN_INVALID", message: "invalid refresh token" }), {
          status: 401, headers: { "content-type": "application/json" },
        })
      }
      validRefresh = "rt-once-2"
      return new Response(JSON.stringify({
        code: 0,
        data: { access_token: "at-fresh-2", refresh_token: "rt-once-2", expires_in: 3600, token_type: "Bearer" },
      }), { status: 200, headers: { "content-type": "application/json" } })
    }
    if (url === `${site}/api/v1/auth/me`) {
      if (init.headers?.authorization !== "Bearer at-fresh-2") {
        return new Response(JSON.stringify({ code: "TOKEN_EXPIRED" }), { status: 401, headers: { "content-type": "application/json" } })
      }
      return new Response(JSON.stringify({ code: 0, data: { id: 1, email, balance: 42.5 } }), {
        status: 200, headers: { "content-type": "application/json" },
      })
    }
    if (url.startsWith(`${site}/api/v1/keys`)) {
      if (init.headers?.authorization !== "Bearer at-fresh-2") {
        return new Response(JSON.stringify({ code: "TOKEN_EXPIRED" }), { status: 401, headers: { "content-type": "application/json" } })
      }
      return new Response(JSON.stringify({
        code: 0,
        data: {
          items: [{ id: 10, key: "sk-10", name: "k", status: "active", quota: 0, quota_used: 0, group_id: 1, group: { id: 1, name: "G1", platform: "openai" } }],
          total: 1, page: 1, page_size: 100, pages: 1,
        },
      }), { status: 200, headers: { "content-type": "application/json" } })
    }
    return originalFetch(input, init)
  }
  t.after(() => { globalThis.fetch = originalFetch })

  const settings = createAccountSettings({
    input: {
      directory: configDir,
      client: {
        auth: {
          async set({ path: { id }, body }) {
            const all = readAuth()
            all[id] = body
            writeAuth(all)
          },
          async remove({ path: { id } }) {
            const all = readAuth()
            delete all[id]
            writeAuth(all)
          },
        },
      },
    },
    slots: [{ id: "sub2api-single", name: "Single", site }],
    readUsage: (auth, opts) => usageOnce(auth, opts),
    async readKeys(auth, opts) {
      const list = await readKeyList(auth, opts)
      return { auth: list.auth, keys: list.keys.filter((k) => k.usable) }
    },
    credentialsChanged(a, b) {
      return ["accessToken", "refreshToken", "expiresAt"].some((f) => a?.metadata?.[f] !== b?.metadata?.[f])
    },
    credentialUpdate(a, b) {
      return { ...a, metadata: { ...a.metadata, accessToken: b.metadata.accessToken, refreshToken: b.metadata.refreshToken, expiresAt: b.metadata.expiresAt } }
    },
    nativeProtocol() { return "responses" },
    extractRawEmail(auth) { return auth.metadata.loginEmail },
    formatAccountLabel(em, s) { return `${em} · ${s}` },
  })

  const [balRes, plan] = await Promise.all([
    settings.balances({ account: acctId, force: true }),
    settings.prepare({ account: acctId, mode: "group" }),
  ])

  assert.equal(refreshCalls, 1)
  assert.equal(balRes.balances[acctId]?.balance, "$42.50")
  assert.equal(plan.account, acctId)
  const stored = readAuth()[authKey]
  assert.equal(stored.metadata.accessToken, "at-fresh-2")
  assert.equal(stored.metadata.refreshToken, "rt-once-2")
})

test("reauth updates expired credentials via /api/reauth without altering native cards and rejects mismatched accounts", async (t) => {
  const { createHash } = await import("node:crypto")
  const { Readable } = await import("node:stream")
  const { configDir, file } = fixture(t)
  const site = "https://reauth-site.example.test"
  const email = "alice@example.test"
  const acctId = createHash("sha256").update(JSON.stringify([site, email])).digest("hex").slice(0, 24)
  const authKey = `native-sub2api-session#${acctId}`
  const authFile = path.join(configDir, "plugin-auth.json")
  const writeAuth = (obj) => fs.writeFileSync(authFile, JSON.stringify(obj))
  const readAuth = () => JSON.parse(fs.readFileSync(authFile, "utf8"))
  writeAuth({
    [authKey]: {
      type: "api",
      key: "",
      metadata: {
        site,
        loginEmail: email,
        sub2apiMode: "group",
        sub2apiSlot: "sub2api-reauth",
        nativeCards: { groups: { "group:1": "sub2api-reauth-1" } },
        accessToken: "at-dead",
        refreshToken: "rt-dead",
        expiresAt: Date.now() - 60_000,
      },
    },
  })
  const initialProviders = JSON.stringify({ providers: [{ id: "sub2api-reauth-1", name: "Reauth · G1", api: `${site}/v1`, keys: ["sk-existing"] }] })
  fs.writeFileSync(file, initialProviders)

  const originalFetch = globalThis.fetch
  globalThis.fetch = async (input, init = {}) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url === `${site}/api/v1/auth/me`) {
      if (init.headers?.authorization === "Bearer at-alice-new") {
        return new Response(JSON.stringify({ code: 0, data: { id: 1, email, username: "alice" } }), {
          status: 200, headers: { "content-type": "application/json" },
        })
      }
      if (init.headers?.authorization === "Bearer at-bob-wrong") {
        return new Response(JSON.stringify({ code: 0, data: { id: 2, email: "bob@example.test", username: "bob" } }), {
          status: 200, headers: { "content-type": "application/json" },
        })
      }
      return new Response(JSON.stringify({ code: 401 }), { status: 401, headers: { "content-type": "application/json" } })
    }
    if (url === `${site}/api/v1/auth/login`) {
      const body = JSON.parse(init.body)
      return new Response(JSON.stringify({
        code: 0,
        data: { access_token: "at-pw-new", refresh_token: "rt-pw-new", expires_in: 3600, token_type: "Bearer", user: { email: body.email, username: "alice" } },
      }), { status: 200, headers: { "content-type": "application/json" } })
    }
    return originalFetch(input, init)
  }
  t.after(() => { globalThis.fetch = originalFetch })

  const settings = createAccountSettings({
    input: {
      directory: configDir,
      client: {
        auth: {
          async set({ path: { id }, body }) {
            const all = readAuth()
            all[id] = body
            writeAuth(all)
          },
          async remove({ path: { id } }) {
            const all = readAuth()
            delete all[id]
            writeAuth(all)
          },
        },
      },
    },
    slots: [{ id: "sub2api-reauth", name: "Reauth", site }],
    nativeProtocol() { return "responses" },
    extractRawEmail(auth) { return auth.metadata.loginEmail || auth.metadata.email },
    formatAccountLabel(em, s) { return `${em} · ${s}` },
  })

  // list() exposes authMethod without leaking password
  assert.equal(settings.list().accounts[0].authMethod, "token")

  const key = "b".repeat(64)
  const server = createNativeSettings({ key, expires: Date.now() + 60_000, ...settings })
  const postReauth = async (payload) => {
    const req = Readable.from([Buffer.from(JSON.stringify(payload))])
    req.method = "POST"
    req.url = "/api/reauth"
    req.headers = {
      host: "127.0.0.1:4321",
      origin: "null",
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    }
    req.socket = { remoteAddress: "127.0.0.1", localPort: 4321 }
    return await new Promise((resolve) => {
      const res = {
        statusCode: 200,
        headers: {},
        chunks: [],
        writeHead(code, hdrs = {}) { this.statusCode = code; Object.assign(this.headers, hdrs); return this },
        setHeader(name, value) { this.headers[String(name).toLowerCase()] = value },
        end(chunk) {
          if (chunk) this.chunks.push(Buffer.from(chunk))
          resolve({ status: this.statusCode, body: JSON.parse(Buffer.concat(this.chunks).toString("utf8")) })
        },
      }
      server.emit("request", req, res)
    })
  }

  // Mismatched account token is rejected without touching stored session
  const wrong = await postReauth({
    account: acctId,
    method: "token",
    token: JSON.stringify({ auth_token: "at-bob-wrong", refresh_token: "rt-bob-wrong" }),
  })
  assert.equal(wrong.status, 400)
  assert.match(wrong.body.error, /bob@example\.test/)
  assert.equal(readAuth()[authKey].metadata.refreshToken, "rt-dead")

  // Valid browser token updates credentials and preserves nativeCards & providers.json
  const okTok = await postReauth({
    account: acctId,
    method: "token",
    token: JSON.stringify({ auth_token: "at-alice-new", refresh_token: "rt-alice-new" }),
  })
  assert.equal(okTok.status, 200)
  assert.deepEqual(okTok.body, { ok: true, account: acctId, authMethod: "token" })
  const afterTok = readAuth()[authKey].metadata
  assert.equal(afterTok.accessToken, "at-alice-new")
  assert.equal(afterTok.refreshToken, "rt-alice-new")
  assert.equal(afterTok.password, undefined)
  assert.deepEqual(afterTok.nativeCards, { groups: { "group:1": "sub2api-reauth-1" } })
  assert.equal(fs.readFileSync(file, "utf8"), initialProviders)

  // Switching to password reauth updates password and flips authMethod to "password"
  const okPw = await postReauth({
    account: acctId,
    method: "password",
    email,
    password: "new-secret-password",
  })
  assert.equal(okPw.status, 200)
  assert.equal(okPw.body.authMethod, "password")
  assert.equal(settings.list().accounts[0].authMethod, "password")
  assert.equal(readAuth()[authKey].metadata.refreshToken, "rt-pw-new")
})
