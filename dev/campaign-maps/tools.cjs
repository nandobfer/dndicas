const assert = require("node:assert/strict")
const fs = require("node:fs")
exports.run = async ({ pages, route, base, out, command, scene, map }) => {
    const [gm, a, b] = pages,
        results = []
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const button = (p, name) => p.getByRole("button", { name, exact: true })
    const shot = async (name) => Promise.all(pages.map((p, i) => p.screenshot({ path: `${out}/${name}-${i}.jpg`, quality: 75 })))
    const centers = await Promise.all(
        pages.map(async (p, i) => {
            p.setDefaultTimeout(20000)
            await p.addInitScript(() => {
                window.labels = {}
                window.mapFrames = []
                window.pageFrames = 0
                requestAnimationFrame(function count() {
                    window.pageFrames++
                    requestAnimationFrame(count)
                })
                const proto = CanvasRenderingContext2D.prototype
                for (const fn of ["fillText", "drawImage"]) {
                    const orig = proto[fn]
                    proto[fn] = function (...args) {
                        if (fn === "fillText") window.labels[args[0]] = Date.now()
                        else if (this.canvas.isConnected) {
                            window.mapFrames.push(performance.now())
                            window.matrix = this.getTransform()
                        }
                        return orig.apply(this, args)
                    }
                }
            })
            await p.goto(route)
            await p.waitForFunction(() => window.matrix && document.querySelector('button[aria-label="Apontar"]:enabled'))
            const rect = await p.locator("canvas").first().boundingBox(),
                x = rect.x + rect.width / 2,
                y = rect.y + rect.height / 2
            const z = await p.evaluate(() => window.matrix.a)
            await p.mouse.move(x, y)
            await p.mouse.wheel(0, Math.log(z / [1, 0.75, 1.5][i]) / 0.0015)
            return { x, y }
        }),
    )
    const start = async (p, name, dx = 0, dy = 0) => {
        await button(p, name).click()
        const { x, y } = centers[pages.indexOf(p)]
        await p.mouse.move(x + dx, y + dy)
        await p.mouse.down()
    }
    await start(a, "Apontar", -45)
    await start(b, "Apontar", 90)
    await wait(2200)
    await gm.waitForFunction(() => ["Ada", "Rui"].every((k) => Date.now() - window.labels[k] < 1000))
    await shot("apontadores")
    const sample = () =>
        pages.map((p) =>
            p.evaluate(() => ({
                start: performance.now(),
                page: pageFrames,
                canvas: mapFrames.length,
                dpr: devicePixelRatio,
                visible: document.visibilityState,
            })),
        )
    const before = await Promise.all(sample())
    await Promise.all(
        [a, b].map(async (p, i) => {
            const { x, y } = centers[i + 1]
            await p.mouse.move(x + 110, y - 70, { steps: 60 })
        }),
    )
    const after = await Promise.all(sample())
    await a.mouse.up()
    await b.mouse.up()
    const { x, y } = centers[0]
    await start(gm, "Medir")
    await gm.mouse.move(x + 140, y, { steps: 10 })
    await Promise.all(pages.map((p) => p.waitForFunction(() => window.labels["3 m"])))
    await shot("regua")
    await gm.mouse.up()
    for (const mode of ["Cone", "Raio e círculo", "Linha", "Quadrado"]) {
        await button(gm, mode).click()
        await gm.mouse.move(x, y)
        await gm.mouse.down()
        await gm.mouse.move(x + 165, y + 80, { steps: 6 })
        await wait(350)
        await b.screenshot({ path: `${out}/area-${mode.split(" ")[0]}.jpg` })
        await gm.mouse.up()
    }
    const board = async () => (await (await gm.request.get(base + "/table/drawings")).json()).data
    const tokenBoard = async () => (await (await gm.request.get(base + "/table/tokens")).json()).data.items
    await command("/table/tokens/commands", {
        action: "create",
        origin: { kind: "pseudo", name: "Sentinela" },
        position: { x: 800, y: 510 },
        free: true,
    })
    const tokens = await tokenBoard()
    assert.equal(tokens.length, 1)
    await wait(600)
    await start(gm, "Desenhar")
    await gm.mouse.move(x + 70, y + 60, { steps: 8 })
    await gm.keyboard.press("Escape")
    await gm.mouse.up()
    assert.equal((await board()).items.length, 0)
    assert.deepEqual(await tokenBoard(), tokens)
    await gm.screenshot({ path: out + "/cancelado.jpg" })
    await start(gm, "Texto")
    await gm.mouse.up()
    await gm.getByRole("textbox", { name: "Texto" }).fill("P R D T N E C")
    await button(gm, "Salvar texto").click()
    await b.waitForFunction(() => window.labels["P R D T N E C"])
    const item = (await board()).items[0]
    const r = await a.request.post(base + "/table/drawings/commands", {
        headers: { "If-Match": "1", "X-Operation": crypto.randomUUID() },
        data: { action: "delete", id: item.id, revision: item.revision },
    })
    assert.equal(r.status(), 403)
    await button(a, "Selecionar desenhos").click()
    await a.getByRole("button", { name: /Texto · P R D/ }).click()
    await a.getByText(/Somente o autor/).waitFor()
    await a.screenshot({ path: out + "/negada.jpg" })
    await button(a, "Selecionar").click()
    await gm.evaluate(() =>
        document.querySelector("canvas").addEventListener(
            "pointerdown",
            (e) => {
                const c = e.currentTarget,
                    r = c.getBoundingClientRect()
                const point = new DOMPoint(
                    ((e.clientX - r.left) * c.width) / r.width,
                    ((e.clientY - r.top) * c.height) / r.height,
                ).matrixTransform(matrix.inverse())
                window.targetWorld = [point.x, point.y]
            },
            { once: true },
        ),
    )
    await start(gm, "Chamar atenção", 50, 40)
    await gm.mouse.up()
    await Promise.all([a, b].map((p) => p.waitForFunction(() => window.labels["Atenção · Lia"])))
    await shot("foco")
    const target = await gm.evaluate(() => window.targetWorld)
    for (const [i, p] of pages.entries()) {
        const detail = await p.evaluate(() => {
            const c = document.querySelector("canvas")
            return {
                viewport: [innerWidth, innerHeight],
                zoom: matrix.a,
                center: [(c.width / 2 - matrix.e) / matrix.a, (c.height / 2 - matrix.f) / matrix.a],
                rotulos: Object.keys(labels),
                quadros: mapFrames.length,
            }
        })
        assert.ok(Math.abs(detail.zoom - [1, 0.75, 1.5][i]) < 0.01)
        if (i > 0)
            assert.ok(
                detail.center.every((x, j) => Math.abs(x - target[j]) < 2),
                JSON.stringify({ target, center: detail.center }),
            )
        const duration = (after[i].start - before[i].start) / 1000
        results.push({
            ...detail,
            duration,
            visible: after[i].visible,
            dpr: after[i].dpr,
            canvasHz: (after[i].canvas - before[i].canvas) / duration,
            pageHz: (after[i].page - before[i].page) / duration,
        })
    }
    await gm.mouse.move(x, y)
    await gm.mouse.down({ button: "middle" })
    await gm.mouse.move(x - 50, y - 30)
    await gm.mouse.up({ button: "middle" })
    await wait(300)
    assert.ok(await b.evaluate((x) => Math.abs((document.querySelector("canvas").width / 2 - matrix.e) / matrix.a - x) < 2, target[0]))
    await b.evaluate(() => window.dispatchEvent(new Event("offline")))
    await b.evaluate(() => window.dispatchEvent(new Event("online")))
    await b.waitForFunction(() => document.querySelector('button[aria-label="Medir"]:enabled'))
    for (const scale of [0.8, 1, 1.25, 1.5]) {
        const hit = await a.evaluate((scale) => {
            const canvas = document.querySelector("canvas")
            canvas.style.transform = `scale(${scale})`
            const r = canvas.getBoundingClientRect()
            const x = r.left + r.width / 2,
                y = r.top + r.height / 2
            return { x, y, hit: document.elementFromPoint(x, y) === canvas }
        }, scale)
        assert.ok(hit.hit)
        await a.mouse.click(hit.x, hit.y)
    }
    await b.screenshot({ path: out + "/reconexao.jpg" })
    await b.setViewportSize({ width: 390, height: 844 })
    await button(b, "Medir").click()
    await b.screenshot({ path: `${out}/estreita.jpg` })
    const copy = await command("/scenes/" + scene + "/duplicate", {}, 1, 1)
    await command("/scenes/" + copy.id + "/activate", {}, 1, 1)
    assert.notEqual((await board()).items[0].id, item.id)
    await command("/scenes/" + scene + "/activate", {}, 1, 2)
    assert.equal((await board()).items[0].id, item.id)
    const feet = await command(
        "/maps/" + map.id,
        { grid: { ...map.grid, diagonal: "alternating", unit: "ft", distance: 5 } },
        2,
        0,
        "PATCH",
    )
    const room = await command("/scenes", { name: "Pés", mapId: map.id, mapVersionId: feet.versionId })
    await command("/scenes/" + room.id + "/activate", {}, 1, 3)
    await gm.getByText("Na mesa: Pés").waitFor()
    await gm.waitForFunction(() => document.querySelector('button[aria-label="Medir"]:enabled'))
    await button(gm, "Medir").click()
    await button(gm, "Trajetória").click()
    const step = await gm.evaluate(() => matrix.a * 70)
    await gm.mouse.move(x, y)
    await gm.mouse.down()
    await gm.mouse.move(x + step, y + step)
    await gm.keyboard.press("f")
    await gm.mouse.move(x + 2 * step, y + 2 * step)
    await Promise.all(pages.map((p) => p.waitForFunction(() => window.labels["15 ft"])))
    await gm.screenshot({ path: out + "/trajetoria.jpg" })
    await gm.mouse.up()
    await gm.request.post(base + "/remove")
    assert.equal((await b.request.get(base + "/table/drawings")).status(), 404)
    fs.writeFileSync(out + "/resultados.json", JSON.stringify({ results, target, exclusao: r.status() }, null, 2))
    const video = b.video()
    await b.context().close()
    fs.renameSync(await video.path(), out + "/mesa.webm")
}
