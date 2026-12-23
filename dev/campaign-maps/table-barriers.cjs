const assert = require("node:assert/strict")
const fs = require("node:fs")
exports.run = async ({ pages: [gm, p], route, base, out, command, scene, mapId, mapVersionId }) => {
    const id = () => crypto.randomUUID(),
        vertex = (x, y) => ({ id: id(), x, y, revision: 0 })
    const vertices = [vertex(490, 210), vertex(490, 770), vertex(980, 210), vertex(980, 770)]
    const walls = [0, 2].map((i) => ({ id: id(), a: vertices[i].id, b: vertices[i + 1].id, revision: 0 }))
    const door = (i, start, secret = false, locked = false) => ({
        id: id(),
        wall: walls[i].id,
        start: start / 8,
        end: (start + 1) / 8,
        open: false,
        revision: 0,
        secret,
        locked,
    })
    const doors = [door(0, 3), door(1, 3, true), door(1, 5, false, true)]
    const graph = { walls, vertices, doors, enabled: true }
    const board = async (page) => (await (await page.request.get(base + "/table/tokens")).json()).data
    const draft = await command(`/scenes/${scene}/barriers/commands`, { action: "replace", stamp: "", graph }, 2)
    assert.equal((await board(p)).barriers.doors.length, 0)
    await command(`/scenes/${scene}/activate`, {}, draft.sceneRevision, 1)
    const other = await command("/scenes", { mapId, mapVersionId, name: "Outra sala" })
    assert.equal((await (await gm.request.get(`${base}/scenes/${other.id}/barriers`)).json()).data.graph.walls.length, 0)
    const start = await board(p)
    assert.equal(start.items[0].canMove, true)
    // A outra porta comum fica atrás da primeira parede, fora da visão de Lia.
    assert.equal(start.barriers.doors.length, 1)
    assert.ok(!JSON.stringify(start).includes(doors[1].id))
    const shot = (page, name) => page.screenshot({ path: `${out}/${name}.jpg`, quality: 85 })
    // Retenha a atualização de geometria só para o jogador. O comando ainda
    // percorre a sala real, mas a recusa se perde com a queda do socket.
    let delayed = false,
        lost = false,
        connections = 0,
        sent
    await p.routeWebSocket(/\/ws/, (socket) => {
        connections++
        const server = socket.connectToServer()
        socket.onMessage((data) => {
            if (delayed) {
                const text = data.toString(),
                    index = text.indexOf('{"type":"command"')
                if (index >= 0) sent = JSON.parse(text.slice(index))
            }
            server.send(data)
        })
        server.onMessage((data) => {
            if (!delayed) return socket.send(data)
            if (data.toString().includes('"refused"')) {
                lost = true
                delayed = false
                socket.close()
                server.close()
            }
        })
    })
    const coords = new Map()
    await Promise.all(
        [gm, p].map(async (page) => {
            page.setDefaultTimeout(8000)
            await page.goto(route)
            await page.getByLabel("Selecionar", { exact: true }).waitFor()
            await page.getByText("Reconectando à mesa…", { exact: true }).waitFor({ state: "hidden" })
            const b = await page.locator('canvas[aria-label="Mapa"]').boundingBox(),
                z = 0.91 * Math.min(b.width / 1600, b.height / 1000)
            coords.set(page, (x, y) => [b.x + b.width / 2 + (x - 800) * z, b.y + b.height / 2 + (y - 500) * z])
        }),
    )
    const click = (page) => page.mouse.click(...coords.get(page)(490, 455))
    const wait = async (check) => {
        for (let i = 0; i < 40; i++) {
            const b = await board(p)
            if (check(b)) return b
            await p.waitForTimeout(100)
        }
        throw Error("Estado esperado não chegou à mesa")
    }
    const drag = async (from, to, release = true) => {
        await p.mouse.move(...coords.get(p)(from, 455))
        await p.mouse.down()
        await p.mouse.move(...coords.get(p)(to, 455), { steps: 18 })
        await p.waitForTimeout(350)
        if (release) await p.mouse.up()
    }
    await gm.getByLabel("Paredes e portas", { exact: true }).click()
    await p.waitForTimeout(650)
    await shot(gm, "mestre")
    await shot(p, "jogador")
    await p.keyboard.down("Shift")
    await drag(385, 595, false)
    await shot(p, "bloqueio")
    await p.keyboard.press("Escape")
    await p.mouse.up()
    await p.keyboard.up("Shift")
    assert.deepEqual((await board(p)).items[0].position, start.items[0].position)
    const since = Date.now()
    await click(p)
    await wait((b) => b.barriers.doors[0].open)
    const elapsed = Date.now() - since
    await p.waitForTimeout(350)
    await drag(385, 595, false)
    await shot(gm, "mestre-aberta")
    await shot(p, "jogador-aberta")
    delayed = true
    await click(gm)
    await wait((b) => !b.barriers.doors[0].open)
    const lookup = p.waitForRequest((r) => r.url().includes("/table/operations/"))
    const recovery = p.waitForResponse((r) => r.url().endsWith("/tokens/commands"))
    await p.mouse.up()
    const [found, retry] = await Promise.all([lookup, recovery])
    assert.ok(lost && sent?.cmd.path.length)
    assert.ok(found.url().endsWith("/" + sent.operation))
    assert.equal(retry.request().headers()["x-operation"], sent.operation)
    assert.deepEqual(retry.request().postDataJSON(), sent.cmd)
    assert.equal(retry.status(), 409)
    await p.waitForTimeout(1500)
    await p.getByText("Reconectando à mesa…", { exact: true }).waitFor({ state: "hidden" })
    assert.ok(connections >= 2)
    const after = await board(p)
    assert.deepEqual(after.items[0].position, start.items[0].position)
    await shot(p, "jogador-fechamento")
    await shot(gm, "mestre-fechamento")
    await click(p)
    await wait((b) => b.barriers.doors[0].open)
    await p.waitForTimeout(300)
    await drag(385, 595)
    const end = await wait((b) => b.items[0].position.x === 595)
    assert.deepEqual((await board(gm)).items[0].position, end.items[0].position)
    await p.waitForTimeout(400)
    await shot(p, "passagem")
    fs.writeFileSync(
        `${out}/medidas.json`,
        JSON.stringify(
            {
                aberturaAteLeituraMs: elapsed,
                conexoes: connections,
                recusaPerdida: lost,
                recuperacaoHTTP: retry.status(),
                pontosConferidos: sent.cmd.path.length,
                posicoes: [start, after, end].map((b) => ({ position: b.items[0].position, revision: b.items[0].revision })),
            },
            null,
            2,
        ),
    )
    for (const [page, name] of [
        [gm, "mestre"],
        [p, "jogador"],
    ]) {
        const video = page.video()
        await page.context().close()
        await video?.saveAs(`${out}/${name}.webm`)
    }
}
