import test from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import Sub2APIPlugin, { _internal as pluginInternals } from "../index.mjs"
import { catalogFromSources, isGeminiImageModel } from "../models.mjs"
import { applyNativeProviders, geminiImageGroupStatus, planNativeProviders } from "../native-providers.mjs"
import { createAccountSettings } from "../settings-accounts.mjs"

const SITE = "https://relay.example.test"
const EMAIL = "artist@example.test"
const ACCOUNT_ID = createHash("sha256").update(JSON.stringify([SITE, EMAIL])).digest("hex").slice(0, 24)
const SLOT_ID = "sub2api-relay"

function makeKey(overrides) {
  return {
    id: 1,
    key: "sk-fixture",
    name: "Key",
    usable: true,
    unlimited: true,
    remaining: 0,
    ...overrides,
  }
}

function makeTempConfigDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sub2api-gemini-img-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function createAuthStore(dir) {
  const authFile = path.join(dir, "plugin-auth.json")
  const read = () => {
    try { return JSON.parse(fs.readFileSync(authFile, "utf8")) } catch { return {} }
  }
  const write = (data) => fs.writeFileSync(authFile, JSON.stringify(data, null, 2))
  return {
    authFile,
    read,
    write,
    client: {
      auth: {
        async set({ path: { id }, body }) {
          const cur = read()
          cur[id] = body
          write(cur)
        },
        async remove({ path: { id } }) {
          const cur = read()
          delete cur[id]
          write(cur)
        },
      },
    },
  }
}

test("isGeminiImageModel and catalogFromSources keep Gemini generateContent image models on @ai-sdk/google", () => {
  for (const id of [
    "gemini-3-pro-image",
    "gemini-3-pro-image-preview",
    "gemini-3.1-flash-image",
    "gemini-3.1-flash-image-preview",
    "gemini-nano-banana-2.1",
    "nano-banana-pro-2k",
  ]) {
    assert.equal(isGeminiImageModel({ id }), true, `expected ${id} to be a Gemini generateContent image model`)
  }
  for (const id of ["imagen-4.0", "gpt-image-2", "dall-e-3", "flux-pro", "gemini-2.5-pro", "sora-2"]) {
    assert.equal(isGeminiImageModel({ id }), false, `expected ${id} NOT to be a Gemini generateContent image model`)
  }

  assert.equal(geminiImageGroupStatus([{ groupId: 111, platform: "gemini", protocol: "gemini" }]), true)
  assert.equal(geminiImageGroupStatus([{ groupId: 111, platform: "openai", protocol: "responses" }]), false)
  assert.equal(geminiImageGroupStatus([{ groupId: 111, platform: "antigravity", protocols: ["anthropic", "gemini"] }]), false)
  assert.equal(geminiImageGroupStatus([{ groupId: 111, platform: "", protocol: "gemini" }]), undefined)

  const { models, routes } = catalogFromSources([
    {
      npm: "@ai-sdk/google",
      keyId: 3882,
      groupId: 111,
      groupName: "香蕉生图",
      rateMultiplier: 1.15,
      items: [
        { id: "gemini-3.1-flash-image" },
        { id: "gemini-nano-banana-2.1" },
        { id: "imagen-4.0" },
      ],
    },
  ], {
    apiUrl: `${SITE}/v1`,
    apiUrlForNpm: (npm) => (npm === "@ai-sdk/google" ? `${SITE}/v1beta` : `${SITE}/v1`),
  })

  for (const id of ["gemini-3.1-flash-image", "gemini-nano-banana-2.1"]) {
    assert.equal(models[id].api.npm, "@ai-sdk/google")
    assert.equal(models[id].api.url, `${SITE}/v1beta`)
    assert.deepEqual(models[id].capabilities.output, { text: false, image: true })
    assert.equal(routes[`g111:k3882/${id}`].npm, "@ai-sdk/google")
    assert.equal(routes[`g111:k3882/${id}`].imageOnly, true)
  }
  // Imagen stays on openai-compatible (Magpie pluginDrawsGemini excludes catalog.ImagesAPI)
  assert.equal(models["imagen-4.0"].api.npm, "@ai-sdk/openai-compatible")
  assert.equal(models["imagen-4.0"].api.url, `${SITE}/v1`)
})

test("native group mode migrates Gemini image groups to a companion plugin provider and routes Gemini draw requests", async (t) => {
  const dir = makeTempConfigDir(t)
  const store = createAuthStore(dir)
  const providersFile = path.join(dir, "providers.json")

  const keyChat = makeKey({
    id: 3774, key: "sk-gemini-chat", name: "1",
    groupId: 306, groupName: "Gemini-Ultra", platform: "gemini", rateMultiplier: 0.518,
  })
  const keyOpenAI = makeKey({
    id: 3762, key: "sk-openai-chat", name: "1",
    groupId: 103, groupName: "ChatGPT-Pro", platform: "openai", rateMultiplier: 0.092,
  })
  const keyBanana = makeKey({
    id: 3882, key: "sk-gemini-banana", name: "1",
    groupId: 111, groupName: "香蕉生图", platform: "gemini", rateMultiplier: 1.15,
  })

  // Seed an existing native group card for 香蕉生图 (like minipc before this fix)
  const initialPlan = planNativeProviders({
    configDir: dir, site: SITE, identity: EMAIL, name: "码愿", mode: "group",
    slotId: SLOT_ID, slotPinned: true,
    nativeConfig: { global: { modelSelection: "best", unlisted: true, topUpRate: 1 }, site: {} },
    keys: [
      { ...keyChat, protocol: "gemini" },
      { ...keyOpenAI, protocol: "responses" },
      { ...keyBanana, protocol: "gemini" },
    ],
  })
  applyNativeProviders(dir, initialPlan)

  const archiveKey = `native-sub2api-session#${ACCOUNT_ID}`
  store.write({
    [archiveKey]: {
      type: "api",
      key: "",
      metadata: {
        site: SITE,
        loginEmail: EMAIL,
        email: EMAIL,
        siteName: "码愿",
        accessToken: "jwt-access",
        refreshToken: "jwt-refresh",
        expiresAt: Date.now() + 3600_000,
        sub2apiMode: "group",
        sub2apiSlot: SLOT_ID,
        nativeCards: initialPlan.nativeCards,
      },
    },
  })

  let liveKeys = [keyChat, keyOpenAI, keyBanana]
  let bananaEndpointMode = "v1beta-only"
  const receivedDrawRequests = []

  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const req = input instanceof Request ? input : new Request(input, init)
    const url = new URL(req.url)
    const bearer = req.headers.get("authorization")
    const googKey = req.headers.get("x-goog-api-key")

    if (url.pathname === "/v1/models") {
      if (bearer === `Bearer ${keyOpenAI.key}`) {
        return Response.json({ object: "list", data: [{ id: "gpt-5.4" }] })
      }
      if (bearer === `Bearer ${keyChat.key}`) {
        return Response.json({ object: "list", data: [{ id: "gemini-2.5-pro" }] })
      }
      if (bearer === `Bearer ${keyBanana.key}`) {
        if (bananaEndpointMode === "v1beta-only") {
          return Response.json({ error: { message: "not supported" } }, { status: 404 })
        }
        if (bananaEndpointMode === "outage") {
          return Response.json({ error: { message: "down" } }, { status: 503 })
        }
        return Response.json({
          object: "list",
          data: [
            { id: "gemini-3-pro-image" },
            { id: "gemini-3.1-flash-image" },
            { id: "gemini-nano-banana-2.1" },
          ],
        })
      }
    }
    if (url.pathname === "/v1beta/models" && googKey === keyBanana.key) {
      if (bananaEndpointMode === "outage") {
        return Response.json({ error: { message: "down" } }, { status: 503 })
      }
      return Response.json({
        models: [
          { name: "models/gemini-3-pro-image", supportedGenerationMethods: ["generateContent", "streamGenerateContent"] },
          { name: "models/gemini-3.1-flash-image", supportedGenerationMethods: ["generateContent", "streamGenerateContent"] },
          { name: "models/gemini-nano-banana-2.1", supportedGenerationMethods: ["generateContent", "streamGenerateContent"] },
        ],
      })
    }
    if (url.pathname === "/v1/usage" && bearer === `Bearer ${keyBanana.key}`) {
      return Response.json({ remaining: 47.82 })
    }
    if (url.pathname.includes(":streamGenerateContent")) {
      receivedDrawRequests.push({
        url: req.url,
        googKey,
        bearer,
        body: await req.text(),
      })
      return new Response('data: {"candidates":[]}\n\n', {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      })
    }
    return Response.json({ error: { message: "unexpected" } }, { status: 404 })
  })

  // Wire through Sub2APIPlugin to verify real fetchNativeModels & makeGeminiImageCompanionAuth integration
  const pluginHooks = await Sub2APIPlugin(
    { directory: dir, client: store.client, magpie: true },
    { sites: [{ id: SLOT_ID, name: "码愿", site: SITE, autoIcon: false }] },
  )

  const slots = [{ id: SLOT_ID, name: "码愿", explicitName: true, site: SITE, autoIcon: false, autoSyncKeys: true }]
  const accountSettings = createAccountSettings({
    input: { directory: dir, client: store.client },
    slots,
    globalNativeDefaults: { modelSelection: "best", unlisted: true, topUpRate: 1 },
    globalAutoSyncKeys: true,
    extractRawEmail: (auth) => auth?.metadata?.loginEmail || auth?.metadata?.email || "",
    formatAccountLabel: pluginInternals.formatAccountLabel,
    nativeProtocol: pluginInternals.nativeProtocol,
    nativeProtocols: pluginInternals.nativeProtocols,
    credentialsChanged: () => false,
    credentialUpdate: (a) => a,
    fetchNativeModels: async (site, keys, mode, opts) => {
      // Reuse the exact plugin internal path by calling through nativeSettings? Use public plugin behavior:
      // Let's also test Sub2APIPlugin auto-sync directly below.
      const { fetchNativeModels } = await import("../index.mjs").then((m) => m._internal)
      return fetchNativeModels(site, keys, mode, opts)
    },
    readKeys: async (auth) => ({ auth, keys: liveKeys, selected: liveKeys[0], authoritative: true }),
    makePluginAuth: (auth, keys, selected, email) => ({
      type: "api",
      key: selected.key,
      metadata: { ...auth.metadata, email, loginEmail: email, apiKeyId: selected.id, apiKeys: keys },
    }),
    makeGeminiImageCompanionAuth: pluginInternals.makeGeminiImageCompanionAuth,
  })

  // 1. Sync in native group mode (even with modelSelection="best" and /v1/models 404 -> /v1beta/models fallback!)
  const preview = await accountSettings.prepare({ account: ACCOUNT_ID, mode: "group" })
  assert.ok(preview.companion, "expected companion plugin auth to be planned")
  assert.equal(preview.companion.key, `${SLOT_ID}#${ACCOUNT_ID}`)
  assert.equal(preview.companion.changed, true)
  // Old native card for 3882 is migrated/deleted instead of kept empty
  assert.ok(preview.changes.deleted.some((c) => c.id === `${SLOT_ID}-3882`))
  const createdCompanion = preview.changes.created.find((c) => c.id === SLOT_ID)
  assert.ok(createdCompanion)
  assert.equal(createdCompanion.name, "码愿 · 香蕉生图 · 1.15x（插件）")

  // Before applying companion auth, plugin config name is the bare site name
  const beforeConfig = {}
  pluginHooks.config(beforeConfig)
  assert.equal(beforeConfig.provider[SLOT_ID].name, "码愿")

  await accountSettings.apply(preview)

  const providers = JSON.parse(fs.readFileSync(providersFile, "utf8")).providers
  assert.equal(providers.some((p) => p.id === `${SLOT_ID}-3882`), false, "old native 3882 card must be removed")
  assert.equal(providers.some((p) => p.id === `${SLOT_ID}-3774`), true, "regular Gemini chat group stays native")
  assert.equal(providers.some((p) => p.id === `${SLOT_ID}-3762`), true, "OpenAI group stays native")

  // Companion settings-only record in providers.json AND dynamic plugin config name match the preview exactly
  const companionStored = providers.find((p) => p.id === SLOT_ID)
  assert.ok(companionStored, "companion settings-only record created in providers.json")
  assert.equal(companionStored.name, createdCompanion.name)
  assert.equal(companionStored.unlisted, true)
  assert.equal(companionStored.priceRate, 1.15)
  assert.equal(companionStored.gemini, undefined)
  assert.equal(companionStored.chat, undefined)
  assert.equal(beforeConfig.provider[SLOT_ID].name, createdCompanion.name)

  // Companion auth in plugin-auth.json is strictly scoped (no panel tokens, only banana key)
  const savedAuths = store.read()
  const companionAuth = savedAuths[`${SLOT_ID}#${ACCOUNT_ID}`]
  assert.ok(companionAuth)
  assert.equal(companionAuth.metadata.sub2apiCompanion, "gemini-image")
  assert.equal(companionAuth.metadata.sub2apiCompanionName, createdCompanion.name)
  assert.deepEqual(companionAuth.metadata.sub2apiCompanionGroups, ["group:111"])
  assert.equal(companionAuth.metadata.protocol, "gemini")
  assert.equal(companionAuth.metadata.accessToken, undefined)
  assert.equal(companionAuth.metadata.refreshToken, undefined)
  assert.equal(companionAuth.metadata.apiKeys.length, 1)
  assert.equal(companionAuth.metadata.apiKeys[0].id, 3882)
  assert.equal(companionAuth.metadata.modelRoutes["g111:k3882/gemini-3.1-flash-image"].npm, "@ai-sdk/google")

  // Archive entry tracks geminiImageGroups and keeps native mode
  assert.deepEqual(savedAuths[archiveKey].metadata.nativeCards.geminiImageGroups, ["group:111"])
  assert.equal(savedAuths[archiveKey].metadata.nativeCards.geminiImagePlugin, SLOT_ID)

  // list() still reports native group mode (not plugin mode!)
  const listed = accountSettings.list()
  assert.equal(listed.accounts[0].mode, "group")
  assert.deepEqual(listed.accounts[0].modes, ["group"])

  // 2. Plugin hooks serve ONLY the Gemini image models on @ai-sdk/google + /v1beta
  const models = await pluginHooks.provider.models({}, { auth: companionAuth })
  assert.deepEqual(Object.keys(models).sort(), [
    "gemini-3-pro-image",
    "gemini-3.1-flash-image",
    "gemini-nano-banana-2.1",
  ])
  for (const m of Object.values(models)) {
    assert.equal(m.api.npm, "@ai-sdk/google")
    assert.equal(m.api.url, `${SITE}/v1beta`)
    assert.deepEqual(m.capabilities.output, { text: false, image: true })
  }

  // Loader routes Magpie drawCodeAssist (:streamGenerateContent?alt=sse) to /v1beta with x-goog-api-key
  const loader = await pluginHooks.auth.loader(async () => companionAuth)
  const drawBody = JSON.stringify({
    contents: [{ role: "user", parts: [{ text: "draw a banana" }] }],
    generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
  })
  const drawRes = await loader.fetch(`${SITE}/v1/models/g111%3Ak3882/gemini-3.1-flash-image:streamGenerateContent?alt=sse`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: drawBody,
  })
  assert.equal(drawRes.status, 200)
  assert.equal(receivedDrawRequests.length, 1)
  assert.equal(receivedDrawRequests[0].url, `${SITE}/v1beta/models/gemini-3.1-flash-image:streamGenerateContent?alt=sse`)
  assert.equal(receivedDrawRequests[0].googKey, keyBanana.key)
  assert.equal(receivedDrawRequests[0].bearer, null)
  assert.equal(receivedDrawRequests[0].body, drawBody)

  // Companion usage reads /v1/usage with API key (no signIn expired) and checkin reports ineligible
  const usage = await pluginHooks.auth.usage(async () => companionAuth, {})
  assert.equal(usage.balance, "$47.82")
  assert.equal(usage.signIn, undefined)
  const checkin = await pluginHooks.auth.checkin(async () => companionAuth, {})
  assert.equal(checkin.outcome, "ineligible")

  // 3. Repeat sync is idempotent and auto-sync does nothing when unchanged
  const repeat = await accountSettings.prepare({ account: ACCOUNT_ID, mode: "group" }, { automatic: true })
  assert.ok(repeat)
  assert.equal(repeat.companion.changed, false)
  assert.equal(repeat.plan.configChanged, false)
  assert.deepEqual(repeat.changes, { created: [], updated: [], deleted: [] })

  // 4. Transient catalog outage preserves companion classification (does not flap back to native)
  bananaEndpointMode = "outage"
  const outageSync = await accountSettings.prepare({ account: ACCOUNT_ID, mode: "group" }, { automatic: true })
  assert.ok(outageSync.companion)
  assert.equal(outageSync.companion.changed, false)
  assert.equal(outageSync.plan.configChanged, false)

  // Missing platform data falls back to chat in auto mode. Keep the working companion during the outage.
  liveKeys = [keyOpenAI, keyChat, { ...keyBanana, platform: "" }]
  const missingPlatform = await accountSettings.prepare({ account: ACCOUNT_ID, mode: "group" }, { automatic: true })
  assert.ok(missingPlatform.companion)
  assert.deepEqual(missingPlatform.changes.deleted, [])
  assert.deepEqual({ ...missingPlatform.companion.auth.metadata.modelRoutes }, companionAuth.metadata.modelRoutes)

  // A second key can serve chat models in the same nominally image-only Gemini group.
  bananaEndpointMode = "v1-ok"
  liveKeys = [keyBanana, { ...keyChat, groupId: keyBanana.groupId }, keyOpenAI]
  const mixedGroup = await accountSettings.prepare({ account: ACCOUNT_ID, mode: "group" })
  assert.equal(mixedGroup.companion, undefined)
  const mixedCard = mixedGroup.plan.data.providers.find((card) => card.id === mixedGroup.plan.nativeCards.groups["group:111"])
  assert.deepEqual(new Set([mixedCard.key, ...mixedCard.keys.map((entry) => entry.key)]), new Set([keyBanana.key, keyChat.key]))

  // 5. Removing the Gemini image group cleans up the companion plugin entry and its providers.json record
  bananaEndpointMode = "v1-ok"
  liveKeys = [keyChat, keyOpenAI]
  const removePreview = await accountSettings.prepare({ account: ACCOUNT_ID, mode: "group" }, { automatic: true })
  assert.equal(removePreview.companion, undefined)
  assert.ok(removePreview.old.some((e) => e.key === `${SLOT_ID}#${ACCOUNT_ID}`))
  const deletedCompanion = removePreview.changes.deleted.find((c) => c.id === SLOT_ID)
  assert.ok(deletedCompanion)
  assert.equal(deletedCompanion.name, createdCompanion.name)
  await accountSettings.apply(removePreview)
  assert.equal(store.read()[`${SLOT_ID}#${ACCOUNT_ID}`], undefined)
  assert.equal(beforeConfig.provider[SLOT_ID].name, "码愿")
  const afterRemoveProviders = JSON.parse(fs.readFileSync(providersFile, "utf8")).providers
  assert.equal(afterRemoveProviders.some((p) => p.id === SLOT_ID), false)
})

test("a Gemini group migrates after every key is read and routes disjoint image models to the serving key", async (t) => {
  const keys = [1, 2].map((id) => makeKey({ id, key: "fixture-" + id, groupId: 12, platform: "gemini", protocol: "gemini" }))
  let secondAvailable = false
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const req = input instanceof Request ? input : new Request(input, init)
    const url = new URL(req.url)
    if (url.pathname.endsWith(":generateContent")) {
      return Response.json({ key: req.headers.get("x-goog-api-key"), model: url.pathname })
    }
    const first = req.headers.get("authorization") === "Bearer fixture-1"
    if (!first && !secondAvailable) return Response.json({}, { status: 503 })
    const id = first ? "gemini-3-pro-image" : "gemini-3.1-flash-image"
    return Response.json({ object: "list", data: [{ id }] })
  })
  const partial = await pluginInternals.fetchNativeModels(SITE, keys, "group")
  assert.equal(partial.geminiImageGroups.size, 0)
  secondAvailable = true
  const complete = await pluginInternals.fetchNativeModels(SITE, keys, "group")
  assert.deepEqual([...complete.geminiImageGroups], ["group:12"])
  const auth = pluginInternals.makeGeminiImageCompanionAuth({ metadata: { site: SITE } }, keys, EMAIL, {
    mode: "group", groups: complete.geminiImageGroups, itemsByKey: complete.geminiImageItemsByKey,
  })
  const hooks = await Sub2APIPlugin({}, { autoIcon: false })
  const loader = await hooks.auth.loader(() => auth)
  const model = "gemini-3.1-flash-image"
  const routeId = Object.keys(auth.metadata.modelRoutes).find((id) => id.endsWith("/" + model))
  const reply = await loader.fetch(SITE + "/v1/models/" + routeId + ":generateContent", { method: "POST", body: "{}" })
  assert.equal(reply.status, 200)
  assert.deepEqual(await reply.json(), { key: keys[1].key, model: new URL(SITE).pathname.replace(/\/$/, "") + "/v1beta/models/" + model + ":generateContent" })
})

test("native site mode splits Gemini image group to companion plugin (-plugin on ID overlap) and cleans up on disable/delete", async (t) => {
  const dir = makeTempConfigDir(t)
  const store = createAuthStore(dir)
  const providersFile = path.join(dir, "providers.json")
  const settingsFile = path.join(dir, "settings.json")

  const keyOpenAI = makeKey({
    id: 10, key: "sk-openai", name: "oai",
    groupId: 1, groupName: "OpenAI", platform: "openai", rateMultiplier: 0.5,
  })
  const keyBanana = makeKey({
    id: 20, key: "sk-banana", name: "ban",
    groupId: 2, groupName: "香蕉生图", platform: "gemini", rateMultiplier: 1.2,
  })

  const archiveKey = `native-sub2api-session#${ACCOUNT_ID}`
  store.write({
    [archiveKey]: {
      type: "api",
      key: "",
      metadata: {
        site: SITE,
        loginEmail: EMAIL,
        email: EMAIL,
        siteName: "Relay",
        accessToken: "jwt-access",
        sub2apiMode: "site",
        sub2apiSlot: SLOT_ID,
      },
    },
  })

  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const req = input instanceof Request ? input : new Request(input, init)
    const url = new URL(req.url)
    const bearer = req.headers.get("authorization")
    if (url.pathname === "/v1/models" && bearer === `Bearer ${keyOpenAI.key}`) {
      return Response.json({ object: "list", data: [{ id: "gpt-5.4" }, { id: "gpt-image-2" }] })
    }
    if (url.pathname === "/v1/models" && bearer === `Bearer ${keyBanana.key}`) {
      return Response.json({ object: "list", data: [{ id: "gemini-3.1-flash-image" }] })
    }
    return Response.json({ error: { message: "not found" } }, { status: 404 })
  })

  const slots = [{ id: SLOT_ID, name: "Relay", explicitName: true, site: SITE, autoIcon: false }]
  const accountSettings = createAccountSettings({
    input: { directory: dir, client: store.client },
    slots,
    globalNativeDefaults: { modelSelection: "best", unlisted: true, topUpRate: 1 },
    extractRawEmail: (auth) => auth?.metadata?.loginEmail || auth?.metadata?.email || "",
    formatAccountLabel: pluginInternals.formatAccountLabel,
    nativeProtocol: pluginInternals.nativeProtocol,
    nativeProtocols: pluginInternals.nativeProtocols,
    credentialsChanged: () => false,
    credentialUpdate: (a) => a,
    fetchNativeModels: pluginInternals.fetchNativeModels,
    readKeys: async (auth) => ({ auth, keys: [keyOpenAI, keyBanana], selected: keyOpenAI, authoritative: true }),
    makePluginAuth: (auth, keys, selected, email) => ({
      type: "api",
      key: selected.key,
      metadata: { ...auth.metadata, email, loginEmail: email, apiKeyId: selected.id, apiKeys: keys },
    }),
    makeGeminiImageCompanionAuth: pluginInternals.makeGeminiImageCompanionAuth,
  })

  const preview = await accountSettings.prepare({ account: ACCOUNT_ID, mode: "site" })
  await accountSettings.apply(preview)

  const providers = JSON.parse(fs.readFileSync(providersFile, "utf8")).providers
  const siteCard = providers.find((p) => p.id === SLOT_ID && p.responses)
  assert.ok(siteCard, "native site card keeps the OpenAI key")
  assert.equal(siteCard.key, keyOpenAI.key)
  assert.equal(siteCard.keys, undefined)

  // Companion settings-only record uses `${SLOT_ID}-plugin` to match Magpie PluginID() overlap behavior
  const companionStored = providers.find((p) => p.id === `${SLOT_ID}-plugin`)
  assert.ok(companionStored, "companion settings-only record uses -plugin suffix on site ID overlap")
  assert.equal(companionStored.unlisted, true)
  assert.equal(companionStored.priceRate, 1.2)

  // Remaining OpenAI key in site card still registers its OpenAI image model in settings.json!
  const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8"))
  assert.equal(settings.modelKinds?.[`${SLOT_ID}/gpt-image-2`], "image")

  // Disabling the site cleans up both the native site card and the companion plugin entry + preserves mode="site"
  const disablePlan = await accountSettings.prepare({ account: ACCOUNT_ID, slot: SLOT_ID, mode: "disable" })
  await accountSettings.apply(disablePlan)
  assert.equal(store.read()[`${SLOT_ID}#${ACCOUNT_ID}`], undefined)
  assert.equal(store.read()[archiveKey].metadata.sub2apiMode, "site")
  const afterDisable = JSON.parse(fs.readFileSync(providersFile, "utf8")).providers
  assert.equal(afterDisable.length, 0)
})
