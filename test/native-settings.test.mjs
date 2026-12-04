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
