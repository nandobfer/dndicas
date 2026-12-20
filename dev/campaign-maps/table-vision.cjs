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
    const { Doc, applyUpdate } = (await import("node:module")).createRequire(__filename)("yjs")
    const { default: sharp } = await import("sharp")
    const audit = process.argv.includes("--audit")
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
    if (process.env.DND96_OUT) {
        out = process.env.DND96_OUT
        fs.mkdirSync(out, { recursive: true })
    }
    const wire = pages.map(() => ({
        generation: 0,
        parts: [],
        tokens: new Map(),
        tiles: {},
        notes: [],
        cursors: [],
        previews: 0,
        history: [],
    }))
    let failure
    const deliveries = []
    const refusals = []
    const sent = new Map()
    function packet(payload) {
        const text = payload.toString(),
            i = text.indexOf('{"type":"')
        if (i < 0) return
        return JSON.parse(text.slice(i, text.lastIndexOf("}") + 1))
    }
    function consume(i, payload) {
        const m = packet(payload),
            w = wire[i]
        if (m?.type === "cursor") w.cursors.push(m.point)
        if (m?.type === "refused" && sent.has(m.operation)) refusals.push(sent.get(m.operation).kind)
        if (m?.type === "terrain-preview" && m.last && m.chunk !== "{}") w.previews++
        if (m?.type === "ack" && sent.has(m.operation)) {
            const { at, kind, player } = sent.get(m.operation)
            assert.equal(player, i)
            deliveries.push({ kind, player, ms: performance.now() - at })
        }
        if (m?.type !== "perspective") return
        assert.equal(m.index, w.parts.length)
        assert.equal(m.generation, w.generation + 1)
        w.parts.push(m.chunk)
        if (w.parts.length < m.total) return
        const batch = JSON.parse(w.parts.join(""))
        w.parts = []
        w.generation = m.generation
        for (const id of batch.revoked) w.tokens.delete(id)
        for (const t of batch.board.items) w.tokens.set(t.id, t)
        assert.deepEqual([...w.tokens.keys()].sort(), [...batch.order].sort())
        for (const k of batch.removed) delete w.tiles[k]
        Object.assign(w.tiles, batch.board.vision.tiles)
        if (batch.document !== undefined) {
            const doc = new Doc()
            applyUpdate(doc, Buffer.from(batch.document, "base64"))
            w.notes = [...doc.getMap("drawings").values()].map((d) => d.shape.text).sort()
            doc.destroy()
        }
        w.sequence = batch.board.sequence
        w.history.push({ names: [...w.tokens.values()].map((t) => t.name), notes: w.notes })
        if (i) assert(!JSON.stringify(batch).includes("SEGREDO-LUZ"))
    }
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
    if (dense)
        for (let i = 0; i < 199; i++) {
            const x = 20 + Math.floor(i / 11) * 86,
                y = 20 + (i % 11) * 88
            // Preserve os 199 segmentos sem sobrepor os dois personagens no início do arraste.
            wall(x, y === 460 && [364, 450, 1138, 1224].includes(x) ? 505 : y, 32)
        }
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
        if (dense && i > 4 && position.y === 435 && [425, 1115].includes(position.x)) position.y = 390
        const source =
            i >= 4 && i < 23 ? { light: { ...light, bright: 2, dim: 3, color: "#78bdff", angle: i === 4 ? 70 : 360, direction: 100 } } : {}
        if (audit && (i === 2 || i === 3)) {
            Object.assign(position, { x: i === 2 ? 860 : 740, y: 500 })
            source.light = { ...light, bright: 1, dim: 1 }
        }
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
    if (audit)
        for (const x of [740, 860])
            await command(
                "/table/drawings/commands",
                {
                    action: "create",
                    shape: {
                        kind: "note",
                        text: `nota-${x}`,
                        points: [{ x, y: 500 }],
                        stroke: 2,
                        color: "#123456",
                        opacity: 1,
                        font: 14,
                        rotation: 0,
                        fill: false,
                    },
                },
                2,
            )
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
            page.on("websocket", (ws) => {
                ws.on("framesent", ({ payload }) => {
                    try {
                        const m = packet(payload)
                        if (m?.type === "command")
                            sent.set(m.operation, { at: performance.now(), player: i, kind: m.kind + ":" + m.cmd.action })
                    } catch (e) {
                        failure = e
                    }
                })
                ws.on("framereceived", ({ payload }) => {
                    stats[i].received += payload.length
                    stats[i].frames++
                    stats[i].max = Math.max(stats[i].max, payload.length)
                    try {
                        consume(i, payload)
                    } catch (e) {
                        failure = e
                    }
                })
            })
            await page.goto(route)
            await page.getByLabel("Selecionar", { exact: true }).waitFor()
            await page.getByText("Reconectando à mesa…", { exact: true }).waitFor({ state: "hidden" })
        }),
    )
    const shot = async (name) => {
        await gm.waitForTimeout(650)
        await Promise.all(pages.map((page, i) => page.screenshot({ path: `${out}/${name}-${i}.jpg`, quality: 82 })))
    }
    const checks = []
    async function checkWire(phase, union) {
        const sequence = (await read(gm)).sequence
        for (let n = 0; n < 80 && !failure && wire.some((w) => w.sequence !== sequence); n++) await gm.waitForTimeout(50)
        if (failure) throw failure
        for (const i of [1, 2]) {
            const w = wire[i],
                state = w.history.at(-1)
            assert.equal(w.sequence, sequence, phase)
            const expected = union ? [740, 860] : [i === 1 ? 740 : 860]
            assert.deepEqual(
                state.notes,
                expected.map((x) => `nota-${x}`),
                phase,
            )
            for (const x of [740, 860]) {
                const allowed = expected.includes(x)
                assert.equal(state.names.includes(`Sentinela ${x === 740 ? 3 : 2}`), allowed, phase)
                const tile = w.tiles[`${x - (x % 256)}:256`]
                const alpha = tile
                    ? (await sharp(Buffer.from(tile, "base64")).ensureAlpha().raw().toBuffer())[(244 * 256 + (x % 256)) * 4 + 3]
                    : 0
                assert.equal(alpha, allowed ? 255 : 0, phase)
            }
            const sender = pages[3 - i],
                box = await sender.locator('canvas[aria-label="Mapa"]').boundingBox()
            const scale = 0.91 * Math.min(box.width / 1600, box.height / 1000)
            w.cursors = []
            await sender.mouse.move(box.x + box.width / 2 + (i === 1 ? 60 : -60) * scale, box.y + box.height / 2)
            for (let n = 0; n < 30 && !w.cursors.length; n++) await sender.waitForTimeout(40)
            assert(w.cursors.length, `cursor ${phase} ${i}`)
            assert.equal(w.cursors.some(Boolean), union, phase)
            checks.push({ phase, player: i, generation: w.generation, visible: expected, cursor: union })
        }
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
    const fog = process.argv.includes("--fog"),
        large = process.argv.includes("--large"),
        baseline = process.argv.includes("--fog-off")
    if (fog) {
        await gm.getByText("Exploração persistente", { exact: true }).click()
        await gm.getByText("Névoa manual", { exact: true }).click()
    }
    await gm.getByText("Escuridão", { exact: true }).click()
    await gm.getByRole("button", { name: "Aplicar", exact: true }).click()
    await verify((b) => b.vision.ambient.level === "dark")
    if (audit) await checkWire("individual", false)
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
        z = 0.91 * Math.min(b.width / (large ? 8000 : 1600), b.height / (large ? 4000 : 1000))
    const at = (x) => [b.x + b.width / 2 + (x - (large ? 4000 : 800)) * z, b.y + b.height / 2 - (large ? 1545 : 45) * z]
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
    if (dense) await p.keyboard.down("Shift")
    await p.mouse.move(...at(385))
    await p.mouse.down()
    await p.mouse.move(...at(dense ? 405 : 620), { steps: 48 })
    await p.mouse.up()
    if (dense) await p.keyboard.up("Shift")
    record = false
    const times = await sample()
    async function moves(count) {
        for (let i = 0; i < 200 && deliveries.filter((d) => d.kind === "tokens:move").length < count; i++) await gm.waitForTimeout(100)
        if (failure) throw failure
        assert.equal(
            deliveries.filter((d) => d.kind === "tokens:move").length,
            count,
            JSON.stringify({ deliveries, sent: [...sent.values()] }),
        )
    }
    await moves(1)
    if (baseline) {
        await shot("movimento")
        fs.writeFileSync(
            `${out}/medidas.json`,
            JSON.stringify({ dense, large, baseline, stats, deliveries, server, idle: fps(idle), drag: fps(times) }, null, 2),
        )
        return
    }
    if (fog && !process.argv.includes("--drops")) {
        await shot("movimento")
        const manifest = async (page) => {
            const r = await page.request.get(`${base}/table/exploration?version=2`)
            assert.equal(r.status(), 200)
            return (await r.json()).data
        }
        const a = await manifest(p),
            other = await manifest(q)
        assert.notEqual(a.scope, other.scope)
        assert(Object.keys(a.parts).length)
        if (process.argv.includes("--transition")) {
            return require("./fog-transition.cjs")({ gm, p, base, out, a, other, manifest, packet, wire })
        }
        assert.equal(
            (await q.request.get(`${base}/table/exploration?version=2&scope=${a.scope}&keys=${Object.keys(a.parts)[0]}`)).status(),
            404,
        )
        if (!dense && !large && process.argv.includes("--manual")) {
            const confirmed = async (action) => {
                for (let n = 0; n < 100 && !deliveries.some((d) => d.kind === "exploration:" + action) && !refusals.length; n++)
                    await gm.waitForTimeout(100)
                assert(
                    deliveries.some((d) => d.kind === "exploration:" + action),
                    JSON.stringify({ deliveries, refusals }),
                )
            }
            await gm.getByRole("button", { name: "Névoa de guerra", exact: true }).click()
            await gm.getByLabel("Editar lembranças de").click()
            await gm.getByRole("option", { name: "Rui" }).click()
            const box = await gm.locator('canvas[aria-label="Mapa"]').boundingBox()
            await gm.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.22)
            await gm.mouse.down()
            await gm.mouse.move(box.x + box.width * 0.68, box.y + box.height * 0.22, { steps: 12 })
            await gm.mouse.up()
            await confirmed("reveal")
            await shot("revelacao")
            assert.deepEqual(await manifest(q), other)
            assert((await manifest(p)).revision > a.revision)
            await gm.getByText("Ocultar área", { exact: true }).click()
            await gm.mouse.click(box.x + box.width * 0.62, box.y + box.height * 0.22)
            await confirmed("hide")
            await shot("ocultacao")
            await gm.getByLabel("Reiniciar para").click()
            await gm.getByRole("option", { name: "Rui" }).click()
            await gm.getByText("Reiniciar exploração", { exact: true }).click()
            await gm.getByRole("alertdialog").getByText("Reiniciar exploração", { exact: true }).click()
            await confirmed("reset")
            await shot("reinicio")
            assert.deepEqual((await manifest(p)).parts, {})
            assert.deepEqual(await manifest(q), other)
            await gm.getByRole("region", { name: "Editar névoa" }).getByText("Fechar").click()
            await panel()
            await gm.getByText("Visão individual", { exact: true }).click()
            await gm.getByRole("button", { name: "Aplicar", exact: true }).click()
            await verify((b) => b.vision.shared)
            await shot("grupo")
            assert((await read(q)).items.some((t) => t.name === "Lia"))
            await panel()
            await gm.getByText("Visão compartilhada", { exact: true }).click()
            await gm.getByRole("button", { name: "Aplicar", exact: true }).click()
            await verify((b) => !b.vision.shared)
            await shot("retorno")
            assert.deepEqual(await manifest(q), other)
            assert(!(await read(q)).items.some((t) => t.name === "Lia"))
            const prior = await manifest(p)
            wire[1].generation = 0
            wire[1].tokens.clear()
            wire[1].tiles = {}
            await p.reload()
            await p.getByLabel("Selecionar", { exact: true }).waitFor()
            await p.getByText("Reconectando à mesa…", { exact: true }).waitFor({ state: "hidden" })
            await shot("reentrada")
            assert.deepEqual(await manifest(p), prior)
        }
        if (failure) throw failure
        fs.writeFileSync(
            `${out}/medidas.json`,
            JSON.stringify(
                {
                    dense,
                    large,
                    baseline,
                    stats,
                    deliveries,
                    server,
                    idle: fps(idle),
                    drag: fps(times),
                    tiles: Object.keys(a.parts).length,
                },
                null,
                2,
            ),
        )
        for (const [i, page] of pages.entries())
            if (page.video()) {
                const video = page.video()
                await page.close()
                await video.saveAs(`${out}/mesa-${i}.webm`)
                await video.delete()
            }
        return
    }
    if (process.argv.includes("--drops")) {
        const exploration = async () => (fog ? (await (await p.request.get(`${base}/table/exploration?version=2`)).json()).data : null)
        const firstMemory = await exploration()
        await p.waitForTimeout(350)
        const points = await p.evaluate(() => {
            const canvas = document.querySelector('canvas[aria-label="Mapa"]')
            const ctx = canvas.getContext("2d")
            const z = 0.91 * Math.min(canvas.width / 1600, canvas.height / 1000)
            const point = (x) => [Math.round(canvas.width / 2 + (x - 800) * z), Math.round(canvas.height / 2 - 110 * z)]
            const visible = point(665),
                hidden = point(870)
            const pixel = (pos) => Math.max(...ctx.getImageData(...pos, 1, 1).data.slice(0, 3))
            window.samples = []
            window.drops = []
            const text = ctx.fillText
            ctx.fillText = function (label, ...args) {
                if (label === "Lia" && window.drop) {
                    const x = Math.round((ctx.getTransform().e - canvas.width / 2) / z + 800)
                    window.drop.positions.push([performance.now() - window.drop.at, x])
                }
                return text.call(this, label, ...args)
            }
            canvas.addEventListener(
                "pointerup",
                () => {
                    window.drop = { at: performance.now(), positions: [] }
                    window.drops.push(window.drop)
                },
                true,
            )
            function frame() {
                window.samples.push([pixel(visible), pixel(hidden), !!document.querySelector(".absolute.inset-0.z-20.bg-black")])
                window.raf = requestAnimationFrame(frame)
            }
            frame()
            return { visible, hidden, box: canvas.getBoundingClientRect().toJSON(), viewport: [innerWidth, innerHeight] }
        })
        let x = wire[1].tokens.get(hero.id)?.position.x ?? [...wire[1].tokens.values()].find((t) => t.name === "Lia").position.x
        const drag = async (to, steps = 4) => {
            await p.mouse.move(...at(x))
            await p.mouse.down()
            await p.mouse.move(...at(to), { steps })
            await p.mouse.up()
        }
        const before = sent.size
        const door = () => p.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
        await door()
        await p.mouse.move(...at(x))
        await p.mouse.down()
        await p.mouse.move(...at(x + 90))
        await p.mouse.move(...at(x))
        await p.mouse.up()
        await drag(x + 12)
        await p.waitForTimeout(300)
        assert.equal(sent.size, before)
        assert.deepEqual(await exploration(), firstMemory)
        assert.equal(await p.getByText(/Porta indisponível|Movimento bloqueado/).count(), 0)
        await p.evaluate(() => {
            window.drops = []
            window.samples = []
            const marker = document.createElement("div")
            marker.id = "recording-drops"
            marker.style.cssText = "position:fixed;top:510px;left:0;width:20px;height:60px;background:lime;z-index:9999"
            document.body.appendChild(marker)
        })
        for (let i = 0; i < 20; i++) {
            const target = [665, 735, 665, 595][i % 4]
            await drag(target + 9)
            await moves(i + 2)
            await p.waitForTimeout(120)
            for (const w of wire.slice(0, 2)) assert.equal([...w.tokens.values()].find((t) => t.name === "Lia").position.x, target)
            x = target
        }
        const report = await p.evaluate(() => {
            cancelAnimationFrame(window.raf)
            document.getElementById("recording-drops").remove()
            return { samples: window.samples, drops: window.drops }
        })
        fs.writeFileSync(`${out}/drops.json`, JSON.stringify({ ...report, points, deliveries }))
        const confirmedMemory = await exploration()
        await drag(900, 1)
        for (let i = 0; i < 100 && !refusals.length; i++) await p.waitForTimeout(100)
        assert.deepEqual(refusals, ["tokens:move"])
        assert.deepEqual(await exploration(), confirmedMemory)
        assert.equal((await read(p)).items.find((t) => t.name === "Lia").position.x, x)
        await drag(735)
        await moves(22)
        await p.waitForTimeout(450)
        await door()
        await verify((b) => b.barriers.graph.doors[0].open)
        if (p.video()) {
            await p.close()
            await p.video().saveAs(`${out}/drops.webm`)
        }
        assert(
            report.samples.every(([lit, dark, covered]) => lit > 20 && dark < 25 && !covered),
            JSON.stringify(report.samples.filter(([l, d, c]) => l <= 20 || d >= 25 || c).slice(0, 5)),
        )
        assert.equal(report.drops.length, 20)
        report.drops.forEach((d, i) => assert.equal(d.positions[0]?.[1], [665, 735, 665, 595][i % 4]))
        console.log("Solturas:", report.drops.length, "quadros:", report.samples.length)
        return
    }
    if (audit) {
        await gm.getByLabel("Paredes e portas", { exact: true }).click()
        const box = await gm.locator('canvas[aria-label="Mapa"]').boundingBox()
        for (const open of [true, false]) {
            await gm.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
            await verify((b) => b.barriers.graph.doors[0].open === open)
            await checkWire(open ? "aberta" : "fechada", open)
        }
        await gm.getByRole("button", { name: "Sair", exact: true }).click()
    }
    await panel()
    await gm.getByText("Visão individual", { exact: true }).click()
    await gm.getByRole("button", { name: "Aplicar", exact: true }).click()
    await verify((b) => b.vision.shared)
    if (audit) await checkWire("grupo", true)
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
    }
    await sample()
    await Promise.all([drag(p, "Lia", -20), drag(q, "Ada", 20)])
    await Promise.all([p, q].map((page) => page.mouse.up()))
    await Promise.all([p, q].map((page) => page.keyboard.up("Shift")))
    const simultaneous = await sample()
    await moves(3)
    await toggle(true)
    await shot(dense ? "aberta-densa" : "aberta")
    await toggle(false)
    await gm.getByRole("button", { name: "Sair", exact: true }).click()
    if (!dense) {
        if (!audit) await q.getByLabel("Aproximar", { exact: true }).click()
        await q.screenshot({ path: `${out}/zoom.jpg` })
        await panel()
        await gm.getByText("Visão compartilhada", { exact: true }).click()
        await gm.getByRole("button", { name: "Aplicar", exact: true }).click()
        await verify((b) => !b.vision.shared)
        if (audit) {
            await checkWire("retorno", false)
            await panel()
            await gm.getByText("Penumbra", { exact: true }).click()
            await gm.getByRole("button", { name: "Aplicar", exact: true }).click()
            await verify((b) => b.vision.ambient.level === "dim")
            await checkWire("atualização após revogação", false)
        }
        assert(!(await read(q)).items.some((t) => t.name === "Lia"))
    }
    await sample()
    for (let i = 0; i < 4; i++) {
        await p.getByLabel("Aproximar", { exact: true }).click()
        await p.getByLabel("Afastar", { exact: true }).click()
    }
    const zoom = await sample()
    observer.disconnect()
    if (failure) throw failure
    assert(wire.every((w) => w.generation > 1 && !w.parts.length))
    assert(deliveries.some((d) => d.kind.startsWith("barriers:")))
    assert(deliveries.filter((d) => d.kind === "tokens:move").length >= 3, JSON.stringify(deliveries))
    if (audit) assert(wire[1].previews > 0, "faltou a prévia de luz")
    function metric(key) {
        const values = server
            .map((s) => s[key])
            .filter(Number.isFinite)
            .sort((a, b) => a - b)
        return { n: values.length, p50: values[Math.ceil(values.length * 0.5) - 1], p95: values[Math.ceil(values.length * 0.95) - 1] }
    }
    const result = {
        stats,
        checks,
        deliveries,
        previews: wire.map((w) => w.previews),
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
