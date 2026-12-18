import test from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import Sub2APIPlugin from "../index.mjs"
import { applyNativeProviders, planNativeProviders } from "../native-providers.mjs"

test("a native auto-sync updates opted-in cards without a page session and retains empty cards", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sub2api-auto-sync-"))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const authFile = path.join(directory, "plugin-auth.json")
  const gatewayFile = path.join(directory, "gateway.json")
  const providersFile = path.join(directory, "providers.json")
  const email = "fixture@example.test"
  const sites = [
    { id: "sub2api-auto", site: "https://auto.example.test", autoIcon: false },
    { id: "sub2api-manual", site: "https://manual.example.test", autoIcon: false, autoSyncKeys: false },
  ]

  /** Model a usable key returned by a Sub2API account's key list. */
  function key(id, group) {
    return {
      id, key: `fixture-key-${id}`, name: `Key ${id}`, status: "active", quota: 0, quota_used: 0,
      group: { id: group, name: `Group ${group}`, platform: "openai", rate_multiplier: 1 },
    }
  }

  const auths = {}
  for (const [i, { id, site }] of sites.entries()) {
    const account = createHash("sha256").update(JSON.stringify([site, email])).digest("hex").slice(0, 24)
    const selected = key(i + 1, 1)
    const plan = planNativeProviders({
      configDir: directory, site, identity: email, name: id, mode: "group", slotId: id, slotPinned: true,
      keys: [{ id: selected.id, key: selected.key, name: selected.name, groupId: 1, platform: "openai", protocol: "responses" }],
    })
    applyNativeProviders(directory, plan)
    auths[`native-sub2api-session#${account}`] = {
      type: "api", key: "", metadata: {
        site, loginEmail: email, sub2apiSlot: id, sub2apiMode: "group", nativeCards: plan.nativeCards,
        accessToken: "fixture-access-token", expiresAt: Date.now() + 60 * 60_000,
      },
    }
  }
  fs.writeFileSync(authFile, JSON.stringify(auths))
  fs.writeFileSync(gatewayFile, JSON.stringify({ pid: process.ppid + 1 }))

  const timers = []
  const realTimeout = globalThis.setTimeout
  t.mock.method(globalThis, "setTimeout", (callback, delay, ...args) => {
    if (![60_000, 180 * 60_000, 25 * 60_000].includes(delay)) return realTimeout(callback, delay, ...args)
    timers.push({ delay, run: () => callback(...args) })
    return { unref: () => {} }
  })

  let items = [key(1, 1), key(7, 1), key(9, 2)]
  let unavailable = false
  const requestedSites = []
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.pathname === "/api/v1/keys") {
      requestedSites.push(url.origin)
      if (unavailable) return Response.json({ message: "fixture outage" }, { status: 503 })
      return Response.json({ code: 0, data: { items, total: items.length, page: 1, page_size: 100, pages: 1 } })
    }
    assert.equal(url.pathname, "/v1/models")
    return Response.json({ object: "list", data: [{ id: "gpt-example" }] })
  })

  const input = {
    directory, magpie: {},
    client: { auth: {
      /** Persist the account updates that the real Magpie host would write. */
      async set({ path: { id }, body }) {
        const stored = JSON.parse(fs.readFileSync(authFile, "utf8"))
        fs.writeFileSync(authFile, JSON.stringify({ ...stored, [id]: body }))
      },
    } },
  }
  const providers = () => JSON.parse(fs.readFileSync(providersFile, "utf8")).providers
  const options = { sites }
  await Sub2APIPlugin(input, options)
  assert.equal(timers.length, 0)

  await Sub2APIPlugin(input, { ...options, autoSyncKeys: true })
  const first = timers.shift()
  assert.equal(first.delay, 60_000)
  await first.run()
  assert.deepEqual(requestedSites, [])
  const defaultRun = timers.shift()
  assert.equal(defaultRun.delay, 180 * 60_000)

  await Sub2APIPlugin(input, { ...options, autoSyncKeys: true, autoSyncIntervalMinutes: 25 })
  fs.writeFileSync(gatewayFile, JSON.stringify({ pid: process.ppid }))
  await defaultRun.run()
  assert.deepEqual(requestedSites, [])
  await timers.shift().run()
  assert.deepEqual(requestedSites, [sites[0].site])
  assert.deepEqual(providers().find((p) => p.id === "sub2api-auto-1").keys.map((entry) => entry.key), ["fixture-key-7"])
  assert.equal(providers().find((p) => p.id === "sub2api-auto-9").key, "fixture-key-9")
  assert.equal(providers().find((p) => p.id === "sub2api-manual-2").key, "fixture-key-2")

  unavailable = true
  const scheduled = timers.shift()
  assert.equal(scheduled.delay, 25 * 60_000)
  await scheduled.run()
  assert.equal(providers().find((p) => p.id === "sub2api-auto-9").key, "fixture-key-9")
  unavailable = false
  items = [key(1, 1), key(7, 1)]
  await timers.shift().run()
  assert.equal(providers().find((p) => p.id === "sub2api-auto-9").key, "")

  // The next scheduled pass must preserve manual card config edits (including custom names)
  // while automatically updating unmodified card names when upstream groups or templates change.
  const edited = JSON.parse(fs.readFileSync(providersFile, "utf8"))
  const card1 = edited.providers.find((p) => p.id === "sub2api-auto-1")
  card1.name = "My models"
  card1.models = ["custom-only"]
  card1.contexts = { "custom-only": 512_000 }
  card1.routing = "fast"
  fs.writeFileSync(providersFile, JSON.stringify(edited))
  await Sub2APIPlugin(input, {
    ...options,
    autoSyncKeys: true,
    autoSyncIntervalMinutes: 25,
    nativeDefaults: { nameTemplate: "[{site}] {group}", modelSelection: "best", contexts: "*=128k", routing: "rotate" },
  })
  const renamedGroup2Key = key(9, 2)
  renamedGroup2Key.group.name = "Group 2 Pro"
  items = [key(1, 1), key(7, 1), renamedGroup2Key]
  for (const item of items) item.group.rate_multiplier = 1.5
  await timers.pop().run()
  const repriced = providers().find((p) => p.id === "sub2api-auto-1")
  assert.equal(repriced.priceRate, 1.5)
  assert.equal(repriced.name, "My models")
  assert.deepEqual(repriced.models, ["custom-only"])
  assert.equal(repriced.bestInFamily, undefined)
  assert.deepEqual(repriced.contexts, { "custom-only": 512_000 })
  assert.equal(repriced.routing, "fast")
  const autoRenamed = providers().find((p) => p.id === "sub2api-auto-9")
  assert.equal(autoRenamed.name, "[auto.example.test] Group 2 Pro")
  assert.equal(autoRenamed.bestInFamily, undefined)

  const requestsBeforeDisable = requestedSites.length
  await Sub2APIPlugin(input, options)
  await timers.pop().run()
  assert.equal(requestedSites.length, requestsBeforeDisable)
})
