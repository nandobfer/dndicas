let second, db, npcs
exports.seed = async (app, campaignId) => {
    db = app
    const member = await app.MemberModel.findOne({ campaignId, userId: "q" })
    const hero = await app.Characters.findOne({ campaignId }).select("-_id").lean()
    second = String(
        (await app.Characters.collection.insertOne({ ...hero, memberId: String(member._id), operation: crypto.randomUUID() })).insertedId,
    )
    npcs = await app.Npcs.find({ campaignId }).lean()
}
exports.run = async ({ pages, route, base, out, command, scene }) => {
    const { default: assert } = await import("node:assert/strict")
    const fs = await import("node:fs"),
        os = await import("node:os"),
        { PerformanceObserver } = await import("node:perf_hooks")
    const server = [],
        observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntriesByName("campaign.vision")) server.push(entry.detail)
        })
    observer.observe({ entryTypes: ["mark"] })
    const [gm, p, q] = pages,
        dense = process.argv.includes("--dense"),
        uuid = () => crypto.randomUUID()
    const light = { enabled: true, bright: 6, dim: 6, intensity: 1, angle: 360, direction: 0, color: "#ffad63" }
    const vertices = [],
        walls = []
    function wall(x, y, h) {
        const a = uuid(),
            b = uuid()
        vertices.push({ x, y, id: a, revision: 0 }, { x, y: y + h, id: b, revision: 0 })
        walls.push({ a, b, id: uuid(), revision: 0 })
    }
    wall(800, 10, 980)
    if (dense) for (let i = 0; i < 199; i++) wall(20 + Math.floor(i / 11) * 86, 20 + (i % 11) * 88, 32)
    const doors = [{ id: uuid(), wall: walls[0].id, start: 0.44, end: 0.56, open: false, locked: false, secret: false, revision: 0 }]
    const graph = { enabled: true, walls, vertices, doors }
    const draft = await command(`/scenes/${scene}/barriers/commands`, { action: "replace", graph, stamp: "" }, 2)
    const row = await db.Tokens.findOne({ sceneId: scene }),
        hero = row.draft
    await db.Tokens.updateOne({ _id: row._id }, { $set: { "draft.light": light } })
    const entries = []
    for (let i = 1; i < (dense ? 100 : 5); i++) {
        const id = String(new row._id.constructor()),
            token = { ...hero }
        delete token.characterId
        const position = [null, { x: 1160, y: 470 }, { x: 1100, y: 330 }, { x: 540, y: 550 }, { x: 610, y: 260 }][i] ?? {
            x: 80 + (i % 13) * 115,
            y: 120 + Math.floor(i / 13) * 105,
        }
        const origin =
            i === 1
                ? {
                      kind: "character",
                      characterId: second,
                      name: "Ada",
                      sight: { enabled: true, suspended: false, range: 30, dark: 12, shared: true, direction: 0, angle: 360 },
                  }
                : i === 4
                  ? { kind: "pseudo", name: "SEGREDO-LUZ", layer: "master", hidden: true }
                  : { kind: "npc", npcId: String(npcs[i % 3]._id), name: `Sentinela ${i}` }
        const source =
            i >= 4 && i < 23 ? { light: { ...light, bright: 2, dim: 3, color: "#78bdff", angle: i === 4 ? 70 : 360, direction: 100 } } : {}
        entries.push({
            campaignId: row.campaignId,
            sceneId: scene,
            id,
            live: null,
            draft: { ...token, id, ...origin, position, ...source },
        })
    }
    await db.Tokens.insertMany(entries)
    await command(`/scenes/${scene}/activate`, {}, draft.sceneRevision, 1)
    const stats = pages.map(() => ({ received: 0, max: 0, frames: 0, http: 0, requests: [] }))
    let record = false
    await Promise.all(
        pages.map(async (page, i) => {
            page.setDefaultTimeout(18000)
            page.on("request", (r) => {
                if (record) {
                    stats[i].http++
                    stats[i].requests.push(new URL(r.url()).pathname.split("/").at(-1))
                }
            })
            page.on("websocket", (ws) =>
                ws.on("framereceived", ({ payload }) => {
                    stats[i].received += payload.length
                    stats[i].frames++
                    stats[i].max = Math.max(stats[i].max, payload.length)
                    if (i) assert(!payload.toString().includes("SEGREDO-LUZ"))
                }),
            )
            await page.goto(route)
            await page.getByLabel("Selecionar", { exact: true }).waitFor()
            await page.getByText("Reconectando à mesa…", { exact: true }).waitFor({ state: "hidden" })
        }),
    )
    const shot = async (name) => {
        await gm.waitForTimeout(650)
        await Promise.all(pages.map((page, i) => page.screenshot({ path: `${out}/${name}-${i}.jpg`, quality: 82 })))
    }
    const panel = async () => gm.getByLabel("Iluminação e visão", { exact: true }).first().click()
    const read = async (page) => (await (await page.request.get(`${base}/table/tokens`)).json()).data
    const verify = async (check) => {
        for (let i = 0; i < 30; i++) {
            if (check(await read(gm))) return
            await gm.waitForTimeout(100)
        }
        throw Error("Alteração não confirmada")
    }
    await gm.waitForTimeout(350)
    await panel()
    await gm.getByText("Escuridão", { exact: true }).click()
    await gm.getByRole("button", { name: "Aplicar", exact: true }).click()
    await verify((b) => b.vision.ambient.level === "dark")
    assert(!(await read(p)).items.some((t) => t.name === "Ada"))
    assert(!(await read(q)).items.some((t) => t.name === "Lia"))
    await shot(dense ? "densa" : "individual")
    await panel()
    await gm.getByText("Ver como Rui", { exact: true }).click()
    await gm.waitForTimeout(650)
    await gm.screenshot({ path: `${out}/ver-como${dense ? "-denso" : ""}.jpg` })
    await gm.getByText(/Voltar à visão do mestre/).click()
    await gm.waitForTimeout(650)
    const b = await p.locator('canvas[aria-label="Mapa"]').boundingBox(),
        z = 0.91 * Math.min(b.width / 1600, b.height / 1000)
    const at = (x) => [b.x + b.width / 2 + (x - 800) * z, b.y + b.height / 2 - 45 * z]
    await p.evaluate(() => {
        window.times = []
        function tick(t) {
            window.times.push(t)
            requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
    })
    const fps = (series) => (1000 * (series.length - 1)) / (series.at(-1) - series[0])
    const sample = async () => p.evaluate(() => window.times.splice(0))
    await p.waitForTimeout(900)
    const idle = await sample()
    record = true
    await p.mouse.move(...at(385))
    await p.mouse.down()
    await p.mouse.move(...at(dense ? 405 : 620), { steps: 48 })
    await p.mouse.up()
    record = false
    const times = await sample()
    await gm.waitForTimeout(550)
    await panel()
    await gm.getByText("Visão individual", { exact: true }).click()
    await gm.getByRole("button", { name: "Aplicar", exact: true }).click()
    await verify((b) => b.vision.shared)
    assert((await read(q)).items.some((t) => t.name === "Lia"))
    await shot(dense ? "grupo-denso" : "grupo")
    await gm.getByLabel("Paredes e portas", { exact: true }).click()
    const box = await gm.locator('canvas[aria-label="Mapa"]').boundingBox()
    const toggle = async (open) => {
        await gm.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
        await verify((b) => b.barriers.graph.doors[0].open === open)
        await gm.waitForTimeout(800)
    }
    const drag = async (page, name, dx) => {
        const { position } = (await read(page)).items.find((t) => t.name === name)
        const rect = await page.locator('canvas[aria-label="Mapa"]').boundingBox()
        const scale = 0.91 * Math.min(rect.width / 1600, rect.height / 1000)
        const x = rect.x + rect.width / 2 + (position.x - 800) * scale,
            y = rect.y + rect.height / 2 + (position.y - 500) * scale
        await page.keyboard.down("Shift")
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x + dx * scale, y, { steps: 32 })
        await page.mouse.up()
        await page.keyboard.up("Shift")
    }
    await sample()
    await Promise.all([drag(p, "Lia", -20), drag(q, "Ada", 20)])
    const simultaneous = await sample()
    await gm.waitForTimeout(900)
    await toggle(true)
    await shot(dense ? "aberta-densa" : "aberta")
    await toggle(false)
    await gm.getByRole("button", { name: "Sair", exact: true }).click()
    if (!dense) {
        await q.getByLabel("Aproximar", { exact: true }).click()
        await q.screenshot({ path: `${out}/zoom.jpg` })
        await panel()
        await gm.getByText("Visão compartilhada", { exact: true }).click()
        await gm.getByRole("button", { name: "Aplicar", exact: true }).click()
        await verify((b) => !b.vision.shared)
        assert(!(await read(q)).items.some((t) => t.name === "Lia"))
    }
    await sample()
    for (let i = 0; i < 4; i++) {
        await p.getByLabel("Aproximar", { exact: true }).click()
        await p.getByLabel("Afastar", { exact: true }).click()
    }
    const zoom = await sample()
    observer.disconnect()
    function metric(key) {
        const values = server
            .map((s) => s[key])
            .filter(Number.isFinite)
            .sort((a, b) => a - b)
        return { n: values.length, p50: values[Math.ceil(values.length * 0.5) - 1], p95: values[Math.ceil(values.length * 0.95) - 1] }
    }
    const result = {
        stats,
        fps: fps(times),
        phases: { idle: fps(idle), simultaneous: fps(simultaneous), zoom: fps(zoom) },
        times,
        geometry: metric("calculationMs"),
        projection: metric("ms"),
        server,
        cpu: os.cpus()[0].model,
    }
    fs.writeFileSync(`${out}/${dense ? "dense" : "individual"}.json`, JSON.stringify(result, null, 2))
    console.log(stats, result.fps, result.geometry, result.projection)
    for (const [i, page] of pages.entries())
        if (page.video()) {
            await page.close()
            await page.video().saveAs(`${out}/perspectiva-${i}.webm`)
        }
}
