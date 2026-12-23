// Loopback: três contextos Chromium, Mongo e storage descartáveis. O segredo fica só no processo Node.
const fs = require("node:fs"),
    assert = require("node:assert/strict")
let origin, stop, character
const baseline = (exports.baseline = process.argv.includes("--baseline"))
const delayed = process.argv.includes("--rtt150")
const hocus = Number(process.env.LAB_HOCUS_PORT ?? 3011)
let relay
exports.stop = () => {
    stop?.()
    relay?.close()
}

// Atraso apenas entre navegador e /ws. O controlador continua na rede local.
async function publicPort() {
    if (!delayed) return hocus
    const net = require("node:net")
    relay = net.createServer((browser) => {
        const service = net.connect(hocus, "127.0.0.1")
        const destroy = () => {
            browser.destroy()
            service.destroy()
        }
        for (const [from, to] of [
            [browser, service],
            [service, browser],
        ]) {
            from.on("error", destroy).on("close", destroy)
            from.on("data", (data) =>
                setTimeout(() => {
                    if (!to.destroyed) to.write(data)
                }, 75),
            )
        }
    })
    await new Promise((resolve) => relay.listen(0, "127.0.0.1", resolve))
    return relay.address().port
}
exports.seed = async (app, id) => {
    stop = () => app.invalidateRooms()
    await require("./tokens.cjs").seed(app, id)
    character = String((await app.Characters.findOne({ campaignId: id }))._id)
    if (process.argv.includes("--windows")) return require("./table-windows.cjs").seed(app, id)
    if(process.argv.includes('--checks'))await require('./table-checks.cjs').seed(app,id)
    if(process.argv.includes('--combat'))await require('./table-combat.cjs').seed(app,id)
    if (process.argv.includes("--touch")) await require("./table-touch.cjs").seed(app, id)
}
exports.access = async (req, res, app, id, user) => {
    if (req.headers.origin !== origin) {
        res.writeHead(403)
        res.end()
        return true
    }
    let data = ""
    for await (const chunk of req) data += chunk
    const { sceneId, version, accessVersion, clientId, cursor } = JSON.parse(data)
    const grant = await app.admit(
        { id, sceneId, version, accessVersion },
        { id: user, realUserId: user, viewAs: "none", expires: Date.now() + (["--vision", "--player-light", "--touch", "--floors", "--windows"].some((flag) => process.argv.includes(flag)) ? 300000 : 60000) },
        clientId,
        cursor,
    )
    res.setHeader("Content-Type", "application/json")
    res.end(JSON.stringify({ success: true, data: grant }))
    return true
}
exports.run = async ({ pages, route, base, out, command, scene,mapId,mapVersionId }) => {
    origin = new URL(route).origin
    process.env.NEXT_PUBLIC_APP_URL = origin
    if (baseline) out += "/base"
    if (delayed) out += "/rtt150"
    if (process.argv.includes("--rapid")) out += "/rapid"
    const port = await publicPort()
    fs.mkdirSync(out, { recursive: true })
    const serverKey =
        !baseline && require("node:util").parseEnv(fs.readFileSync(process.env.LAB_HOCUS_FILE, "utf8")).HOCUSPOCUS_DNDICASPREVIEW_KEY
    global.labHocusConfig = () => ({
        namespace: "dndicaspreview",
        internalUrl: `http://127.0.0.1:${hocus}`,
        publicUrl: `ws://127.0.0.1:${port}/ws`,
        serverKey,
    })
    if (process.argv.includes('--battlemaps')) return require('./table-battlemaps.cjs').run({pages,route,base,out,command,character,scene,map:{id:mapId,versionId:mapVersionId}})
    await command(`/scenes/${scene}/tokens/commands`, {
        action: "create",
        origin: { kind: "character", name: "Lia", characterId: character },
        position: { x: 385, y: 455 },
        free: false,
    })
    if (process.argv.includes("--windows")) return require("./table-windows.cjs").run({ pages, route, base, out, command, scene })
    if(process.argv.includes('--combat'))return require('./table-combat.cjs').run({pages,route,base,out,command,scene})
    if (process.argv.includes("--player-light")) return require("./table-player-light.cjs").run({ pages, route, base, out, command, scene })
    if (process.argv.includes("--vision")) return (await import("./table-vision.cjs")).run({ pages, route, base, out, command, scene })
    if (process.argv.includes('--barriers')) return require('./table-barriers.cjs').run({pages,route,base,out,command,scene,mapId,mapVersionId})
    if (process.argv.includes("--floors")) return require("./table-floors.cjs").run({ pages, route, base, out, command, scene, mapId, mapVersionId })
    if (process.argv.includes("--touch")) return require("./table-touch.cjs").run({ pages, route, base, out, command, scene })
    await command(`/scenes/${scene}/activate`, {}, 2, 1)
    if (process.argv.includes("--sound")) return require("./table-sound.cjs").run({ pages, route, base, command, mapId, mapVersionId })
    if(process.argv.includes('--media')) return require('./table-media.cjs').run({pages,route,base})
    if(process.argv.includes('--checks')) return require('./table-checks.cjs').run({pages,route,base,out})
    if(process.argv.includes('--dice')) return require('./table-dice.cjs').run({pages,route,base,out,command,mapId,mapVersionId})
    const [m, p, q] = pages,
        stats = pages.map(() => ({ http: 0, background: 0, received: 0, sent: 0, bytes: 0, frames: [], ack: 0 }))
    let recording = false,
        released = 0
    await Promise.all(
        pages.map(async (page, i) => {
            await page.addInitScript(() => {
                window.labLabels = {}
                window.labFrames = []
                window.labPage = 0
                requestAnimationFrame(function count() {
                    window.labPage++
                    requestAnimationFrame(count)
                })
                const proto = CanvasRenderingContext2D.prototype,
                    draw = proto.drawImage,
                    label = proto.fillText
                proto.fillText = function (...args) {
                    window.labLabels[args[0]] = Date.now()
                    return label.apply(this, args)
                }
                proto.drawImage = function (...args) {
                    if (this.canvas.isConnected && args[0].width === 1600) window.labFrames.push(performance.now())
                    return draw.apply(this, args)
                }
            })
            page.on("websocket", (socket) => {
                for (const [event, key] of [
                    ["framereceived", "received"],
                    ["framesent", "sent"],
                ])
                    socket.on(event, ({ payload }) => {
                        if (recording) {
                            stats[i][key]++
                            stats[i].bytes += payload.length
                            if (key === "received" && payload.includes('"type":"frame"')) stats[i].frames.push(Date.now())
                            if (key === "received" && payload.includes('"type":"ack"')) stats[i].ack = Date.now() - released
                        }
                    })
            })
            page.on("request", (r) => {
                if (recording) {
                    const path = new URL(r.url()).pathname.split("/").at(-1)
                    if (!["presence", "table"].includes(path)) console.log(i, r.method(), path)
                    stats[i][["presence", "table"].includes(path) ? "background" : "http"]++
                }
            })
            await page.goto(route)
            await page.getByLabel("Selecionar", { exact: true }).waitFor()
            await page.getByText("Reconectando à mesa…", { exact: true }).waitFor({ state: "hidden", timeout: 14000 })
        }),
    )
    if (process.argv.includes("--editor")) return require("./table-editor.cjs").run({ pages, base, out })
    await p.getByLabel("Selecionar", { exact: true }).click()
    const board = async () => (await (await p.request.get(base + "/table/tokens")).json()).data
    const before = await board(),
        first = before.items[0],
        box = await p.locator("canvas").boundingBox(),
        z = 0.91 * Math.min(box.width / 1600, box.height / 1000)
    const x = box.x + box.width / 2 + (first.position.x - 800) * z,
        y = box.y + box.height / 2 + (first.position.y - 500) * z
    await p.waitForTimeout(800)
    await p.mouse.move(x, y)
    const mongo = {}
    require("mongoose").set("debug", (collection, method) => {
        if (recording) {
            const key = collection + "." + method
            mongo[key] = (mongo[key] ?? 0) + 1
        }
    })
    recording = true
    await p.mouse.down()
    const sample = () =>
        Promise.all(
            pages.map((page) => page.evaluate(() => ({ page: window.labPage, canvas: window.labFrames.length, time: performance.now() }))),
        )
    const initial = await sample(),
        start = Date.now()
    for (let elapsed = 0; elapsed < 5000; elapsed = Date.now() - start) {
        await p.mouse.move(x + elapsed * 0.08, y + 65 * Math.sin(elapsed / 1000))
        await new Promise((resolve) => setTimeout(resolve, 20))
    }
    const final = await sample()
    for (const [i, v] of final.entries())
        for (const key of ["page", "canvas"])
            stats[i][key + "FPS"] = Math.round(((v[key] - initial[i][key]) * 1000) / (v.time - initial[i].time))
    released = Date.now()
    await p.mouse.up()
    await p.waitForTimeout(900)
    recording = false
    require("mongoose").set("debug", false)
    for (const row of stats) {
        const intervals = row.frames
            .slice(1)
            .map((t, i) => t - row.frames[i])
            .sort((a, b) => a - b)
        row.first = row.frames[0] - start
        row.p95 = intervals[Math.floor(intervals.length * 0.95)]
        row.p50 = intervals[Math.floor(intervals.length * 0.5)]
        row.frames = row.frames.length
    }
    const after = await board()
    console.log({ stats, before: first.position, after: after.items[0].position })
    assert.notDeepEqual(first.position, after.items[0].position)
    if (!baseline) {
        assert.ok(stats.every((s) => s.http === 0))
        assert.ok(stats[0].frames > 1 && stats[2].frames > 1 && stats[1].ack > 0)
    }
    const name = p.video() ? "loopback" : process.argv.includes("--extras") ? "extras" : "sem-video"
    fs.writeFileSync(
        `${out}/${name}.json`,
        JSON.stringify({ stats, mongo, duration: Date.now() - start, before: first.position, after: after.items[0].position }, null, 2),
    )
    await Promise.all(pages.map((page, i) => page.screenshot({ path: `${out}/mesa-${i}.jpg` })))
    if (!baseline && process.argv.includes("--rapid")) {
        const from = after.items[0].position
        const grab = (offset) => p.mouse.move(x + (from.x - first.position.x + offset) * z, y + (from.y - first.position.y) * z)
        const sent = []
        p.on("request", (request) => {
            if (/\/tokens(\/|$)/.test(new URL(request.url()).pathname)) sent.push(request.method())
        })
        await grab(0)
        await p.mouse.down()
        await grab(140)
        await p.waitForTimeout(1900)
        await p.keyboard.press("Escape")
        await p.mouse.up()
        await p.waitForTimeout(650)
        assert.equal((await board()).revision, after.revision)
        await p.keyboard.down("Shift")
        for (const offset of [0, 83, 166]) {
            await grab(offset)
            await p.mouse.down()
            await grab(offset + 83)
            await p.mouse.up()
        }
        await p.keyboard.up("Shift")
        await p.waitForTimeout(3000)
        const end = await board()
        const result = { from, to: end.items[0].position, revisions: end.revision - after.revision, requests: sent }
        console.log(result)
        assert.equal(result.revisions, 3)
        assert.ok(Math.abs(result.to.x - from.x - 249) < 5)
        assert.deepEqual(sent, [])
        fs.writeFileSync(`${out}/sequencia.json`, JSON.stringify(result, null, 2))
    }
    if (!baseline && process.argv.includes("--extras")) {
        const tab = await p.context().newPage()
        await tab.goto(route)
        await tab.getByLabel("Selecionar", { exact: true }).waitFor()
        await tab.getByText("Reconectando à mesa…", { exact: true }).waitFor({ state: "hidden" })
        await tab.close()
        await m.waitForTimeout(450)
        assert.equal(((await m.getByLabel("Participantes").innerText()).match(/Na mesa/g) || []).length, 3)
        const text = "Ponte de pedra"
        await m.getByRole("button", { name: "Texto", exact: true }).click()
        const b = await m.locator("canvas").boundingBox()
        await m.mouse.click(b.x + b.width / 2, b.y + b.height / 2 - 95)
        await m.getByRole("textbox", { name: "Texto" }).fill(text)
        await m.getByRole("button", { name: "Salvar texto" }).click()
        await q.waitForFunction((t) => window.labLabels[t], text, { timeout: 8000 })
        const drawings = async () => (await (await q.request.get(base + "/table/drawings")).json()).data.items
        assert.equal((await drawings()).length, 1)
        stop()
        await q.getByText("Reconectando à mesa…", { exact: true }).waitFor({ timeout: 4000 })
        await q.getByText("Reconectando à mesa…", { exact: true }).waitFor({ state: "hidden", timeout: 12000 })
        await q.reload()
        await q.waitForFunction((t) => window.labLabels[t], text, { timeout: 8000 })
        assert.equal((await drawings()).length, 1)
        assert.deepEqual((await board()).items[0].position, after.items[0].position)
        await q.screenshot({ path: `${out}/reabertura.jpg` })
    }
    for (const [i, page] of [m, p, q].entries()) {
        const video = page.video()
        await page.context().close()
        if (video) {
            await video.saveAs(`${out}/mesa-${i}.webm`)
            await video.delete()
        }
    }
}
