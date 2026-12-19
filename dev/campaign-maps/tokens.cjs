// Executar com node dev/campaign-maps/table.cjs --tokens
const assert = require("node:assert/strict"),
    sharp = require("sharp"),
    fs = require("node:fs")
const events = [],
    links = []
exports.event = (channels, event, data) => {
    if (channels.some((c) => c.endsWith("-p") || c.endsWith("-q"))) events.push({ event, data })
}
exports.seed = async (app, campaignId) => {
    const player = String((await app.MemberModel.findOne({ userId: "p" }))._id)
    await Promise.all([app.Tokens.init(), app.TokenOps.init(), app.TokenAssets.init()])
    for (const [i, name] of ["Lia de Ferro", "Lobo", "Goblin 1", "Goblin 2"].entries()) {
        const portraitKey = `campaigns/${campaignId}/lab${i}`
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect width="160" height="160" fill="#172333"/><path d="M48 64L8 18L20 90L80 144L140 90L152 18L112 64Z" fill="${["#e8bc89", "#c3d9ef", "#82b055", "#a1af69"][i]}"/><path d="M32 60L70 76L56 86ZM128 60L90 76L104 86ZM68 108H92L80 122Z" fill="#172333"/><path d="M38 48L80 10L122 48L80 66Z" fill="${i ? "#28525a" : "#ed9751"}"/></svg>`
        await app.uploadFile(portraitKey, await sharp(Buffer.from(svg)).png().toBuffer(), "image/png")
        const fields = { campaignId, portraitKey, operation: crypto.randomUUID(), createdBy: "u", revision: 1, active: true }
        const _id = new (require("mongoose").Types.ObjectId)(),
            image = `/api/campaigns/${campaignId}/${i ? "npcs" : "characters"}/${_id}/portrait?v=1`
        const npc = {
            ...fields,
            _id,
            statBlock: { name, image },
            sourceKind: "monster",
            instanceNumber: i,
            hpCurrent: 5,
            hpMax: 5,
            masterNotes: "segredo-privado",
            ...(i === 1 ? { controllerMemberId: player, permissions: { move: true, edit: false, read: false } } : {}),
        }
        const row = i
            ? await app.Npcs.collection.insertOne(npc)
            : await app.Characters.collection.insertOne({
                  ...fields,
                  _id,
                  memberId: player,
                  sheet: { name, _id, photo: image, dexterity: 12 },
                  items: [],
              })
        links.push({ kind: i ? "npc" : "character", name, [i ? "npcId" : "characterId"]: String(row.insertedId) })
    }
}
exports.run = async ({ pages, route, base, out, command, scene }) => {
    const [m, p, q] = pages
    const board = async (page) => (await (await page.request.get(base + "/table/tokens")).json()).data
    const cmd = async (data) => command("/table/tokens/commands", data, 2)
    const gif = await sharp(Buffer.concat([Buffer.alloc(40 * 40 * 3, 50), Buffer.alloc(40 * 40 * 3, 240)]), {
        raw: { width: 40, height: 80, channels: 3, pageHeight: 40 },
    })
        .gif({ delay: [300, 300] })
        .toBuffer()
    const upload = await m.request.post(base + "/token-assets", {
        data: gif,
        headers: { "Content-Type": "image/gif", "X-Operation": crypto.randomUUID() },
    })
    assert.equal(upload.status(), 201, await upload.text())
    links.push({ kind: "image", assetId: (await upload.json()).data.id, name: "Farol" }, { kind: "pseudo", name: "Segredo" })
    for (const [i, origin] of links.entries())
        await command(
            `/scenes/${scene}/tokens/commands`,
            {
                action: "create",
                origin,
                position: { x: [385, 525, 1085, 1225, 805, 805][i], y: [455, 525, 455, 525, 455, 595][i] },
                free: false,
            },
            i + 1,
        )
    assert.deepEqual((await board(p)).items, [])
    await command(`/scenes/${scene}/activate`, {}, 7, 1)
    const state = await board(m),
        refs = state.items.map(({ id, revision }) => ({ id, revision }))
    assert.equal(state.items.length, 6)
    assert.equal((await board(p)).items.length, 5)
    await cmd({ action: "edit", targets: [refs[0]], patch: { ring: 5, size: { width: 2, height: 2 } } })
    await Promise.all(
        pages.map(async (page) => {
            await page.goto(route)
            await page.getByLabel("Selecionar", { exact: true }).waitFor()
            await page.waitForLoadState("networkidle", { timeout: 1500 }).catch(() => {})
        }),
    )
    await p.getByLabel("Aproximar").click()
    const shot = (page, name) => page.screenshot({ path: `${out}/${name}.jpg`, quality: 85 })
    await shot(m, "mestre")
    await shot(p, "jogador")
    await shot(q, "observador")
    async function drag(x, y, shift) {
        const box = await p.locator("canvas").boundingBox(),
            z = 0.91 * Math.min(box.width / 1600, box.height / 1000) * 1.25
        const start = [box.x + box.width / 2 + (x - 800) * z, box.y + box.height / 2 + (y - 500) * z]
        await p.mouse.move(...start)
        await p.mouse.down()
        if (shift) await p.keyboard.down("Shift")
        await p.mouse.move(start[0] + 119, start[1] + 103, { steps: 16 })
    }
    await drag(385, 455, true)
    await shot(q, "arrasto")
    const synced = p.waitForResponse((r) => r.url().endsWith("/table/tokens") && r.ok())
    await p.mouse.up()
    await p.keyboard.up("Shift")
    await synced
    const moved = await board(p)
    assert.notEqual(moved.items[0].position.x, 385)
    await drag(525, 525, false)
    const revoked = await m.request.put(base + "/npcs/" + links[1].npcId + "/control", {
        headers: { "If-Match": "1" },
        data: { memberId: null, permissions: { move: false, edit: false, read: false } },
    })
    assert.equal(revoked.status(), 200, await revoked.text())
    await p.mouse.up()
    const denied = await p.request.post(base + "/table/tokens/commands", {
        headers: { "If-Match": "2", "X-Operation": crypto.randomUUID() },
        data: { action: "move", targets: [refs[1]], position: { x: 100, y: 100 }, free: true },
    })
    assert.equal(denied.status(), 403)
    await cmd({ action: "edit", targets: [refs[2]], patch: { hidden: true } })
    assert.equal((await p.request.get(new URL(state.items[2].image, route).href)).status(), 404)
    const after = await board(q)
    assert.equal(after.items.length, 4)
    assert.deepEqual(after.items[1].position, state.items[1].position)
    assert.doesNotMatch(JSON.stringify([after, events]), new RegExp("segredo-privado|Segredo|" + refs[5].id))
    assert(events.some((e) => e.event === "campaigns.tokens.preview"))
    await p.reload()
    await p.getByLabel("Selecionar", { exact: true }).waitFor()
    assert.deepEqual((await board(p)).items[0].position, moved.items[0].position)
    for (const z of [80, 100, 125, 150]) {
        await p.evaluate((z) => (document.body.style.zoom = z + "%"), z)
        await shot(p, "zoom-" + z)
    }
    await p.evaluate(() => (document.body.style.zoom = "100%"))
    await p.setViewportSize({ width: 390, height: 844 })
    await p.getByLabel("Ajustar à tela").click()
    await shot(p, "mobile")
    const video = q.video()
    await q.context().close()
    await video.saveAs(out + "/movimento.webm")
    await video.delete()
    await m.getByLabel("Adicionar token", { exact: true }).click()
    await m.getByText("NPCs e monstros", { exact: true }).click()
    await m.getByRole("button", { name: /Lobo #1/ }).waitFor()
    const windowShot = async (name) => {
        const dialog = m.locator("[data-glass-window]").last()
        await dialog.waitFor()
        await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
        await dialog.hover()
        const box = await dialog.boundingBox()
        assert(box.y >= 0 && box.y + box.height <= m.viewportSize().height + 1)
        await shot(m, name)
    }
    await windowShot("biblioteca")
    await m.getByRole("button", { name: /Lobo #1/ }).click()
    const add = m.waitForResponse((r) => r.url().endsWith("/tokens/commands"))
    await m.locator("canvas").click({ position: { x: 510, y: 270 } })
    assert((await add).ok())
    assert.equal((await board(m)).items.length, 7)
    await m.getByLabel("Camadas", { exact: true }).click()
    await windowShot("camadas")
    await m.getByRole("button", { name: "Lobo #1", exact: true }).click()
    await m.getByText("Propriedades", { exact: true }).click()
    await windowShot("editor")
    fs.writeFileSync(
        out + "/resultado.json",
        JSON.stringify(
            {
                antes: state.items[0].position,
                depois: moved.items[0].position,
                negado: denied.status(),
                previas: events.filter((e) => e.event === "campaigns.tokens.preview").length,
                visiveis: after.items.length,
            },
            null,
            2,
        ),
    )
}
