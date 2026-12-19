const assert = require("node:assert/strict"),
    fs = require("node:fs")
exports.run = async ({ pages, route, base, out, command, mapId, mapVersionId }) => {
    const [m, p, q] = pages
    const press = (page, name) => page.getByRole("button", { name, exact: true }).click({ timeout: 12000 })
    const shot = (page, name) => page.screenshot({ path: `${out}/${name}.jpg`, quality: 82 })
    const history = async (page) => (await (await page.request.get(base + "/table/rolls")).json()).data.items
    const stats = pages.map(() => ({ events: 0, assets: 0 }))
    pages.forEach((page, i) => {
        page.on("websocket", (ws) =>
            ws.on("framereceived", ({ payload }) => {
                if (payload.includes("dice-result")) stats[i].events++
            }),
        )
        page.on("request", (r) => {
            if (/\/(textures|sounds)\//.test(r.url())) stats[i].assets++
        })
    })
    await p.addInitScript(() => {
        let socket = 0
        window.WebSocket = class extends WebSocket {
            constructor(...args) {
                super(...args)
                this.number = ++socket
                this.addEventListener("message", (e) => {
                    if (new TextDecoder().decode(e.data).includes('"type":"roster"')) this.admitted = true
                    if (window.cut && new TextDecoder().decode(e.data).includes("dice-result")) {
                        window.cut = false
                        e.stopImmediatePropagation()
                        this.close()
                    } else if (window.cut === false && new TextDecoder().decode(e.data).includes("dice-ack")) e.stopImmediatePropagation()
                })
            }
            send(data) {
                if (window.attempts) {
                    const text = typeof data === 'string' ? data : new TextDecoder().decode(data)
                    if (text.includes('"type":"dice-roll"')) {
                        const operation = text.match(/"operation":"([a-f0-9-]+)"/)?.[1]
                        window.attempts.push({ operation, socket: this.number, admitted: !!this.admitted })
                        if (window.attempts.length === 1) return this.close()
                    }
                }
                return super.send(data)
            }
        }
    })
    await Promise.all([m, p].map((page) => page.goto(route)))
    await press(p, "Aproximar")
    await p.mouse.move(900, 500)
    await p.mouse.wheel(0, -150)
    await press(m, "Adicionar d20")
    await press(m, "Vantagem")
    await press(m, "Adicionar d6")
    await press(m, "Remover d6")
    await press(m, "Vantagem")
    await m.getByText(/± Mod/).click()
    for (const [i, label] of ["Força", "Proficiência"].entries()) {
        await press(m, "Adicionar modificador")
        await m.getByLabel(`Nome ${i + 1}`, { exact: true }).fill(label)
        await m.getByLabel(`Valor ${i + 1}`, { exact: true }).fill(String(i + 2))
    }
    await shot(m, "preparo")
    await press(p, "Adicionar d100")
    await press(p, "Adicionar d10")
    await Promise.all([press(m, "Jogar"), press(p, "Jogar dados · d100")])
    await Promise.all([m, p].map((page) => page.waitForFunction(() => document.querySelectorAll("[data-launch]").length === 2)))
    // Observar o resultado desde o lançamento: os rótulos saem 5 s após o repouso,
    // mesmo se o computador demorar mais que isso para processar os arrastes.
    const resting = m.waitForFunction(() => document.querySelectorAll("[data-launch] b").length === 2).then(() => shot(m, "repouso"))
    await Promise.all([shot(m, "mestre"), shot(p, "jogador")])
    const drag = async (x, y) => {
        await m.mouse.move(x, y)
        await m.mouse.down()
        await m.mouse.move(x + 92, y + 34, { steps: 5 })
        await m.mouse.up()
    }
    const rect = await m.locator('canvas[aria-label="Mapa"]').boundingBox()
    const x = rect.x + rect.width / 2,
        y = rect.y + rect.height / 2
    const zoom = parseFloat(await m.getByLabel("Restaurar zoom").textContent()) / 100
    await drag(x - 415 * zoom, y - 45 * zoom)
    await press(m, "Medir")
    await drag(x, y)
    await press(m, "Desenhar")
    await drag(x, y - 50)
    await resting
    await shot(m, "desenho")
    const items = await history(m)
    assert.equal(items.length, 2)
    assert.deepEqual(items, await history(p))
    assert.equal(items.find((x) => x.result.mode === "advantage").result.modifier, 5)
    const gpu = await m.evaluate(() => {
        const gl = document.createElement("canvas").getContext("webgl2")
        return gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL)
    })
    for (const [i, page] of [m, p].entries()) {
        await page.waitForFunction(() => Object.keys(window.labFaces ?? {}).length >= 2)
        stats[i].faces = await page.evaluate(() => window.labFaces)
        for (const { result: r } of items) {
            const n = r.terms[0].results[0]
            assert.deepEqual(
                stats[i].faces[r.rollId],
                r.selectedD20 ? [n, r.selectedD20.discarded] : [Math.floor(n / 10) * 10 || 100, n % 10 || 10, r.terms[1].results[0]],
            )
        }
    }
    const id = await p.locator('[id^="dndicas-shared-dice-box-"]').first().getAttribute("id")
    await Promise.all(
        [m, p].map(async (page) => {
            await press(page, "Adicionar d8")
            await press(page, "Jogar")
        }),
    )
    await p.waitForFunction(() => Object.keys(window.labFaces).length === 4)
    assert.equal(await p.locator('[id^="dndicas-shared-dice-box-"]').first().getAttribute("id"), id)
    await p.getByLabel("Adicionar d6", { exact: true }).evaluate(async (button) => {
        for (let i = 0; i < 20; i++) {
            button.click()
            await Promise.resolve()
        }
    })
    await p.waitForFunction(() => document.querySelectorAll('[aria-label="Remover d6"]').length === 20, {}, { timeout: 3000 })
    await press(p, "Jogar")
    await p.waitForFunction(() => Object.keys(window.labFaces).length === 5)
    const batch = (await history(p))[0].result
    stats[1].batch = await p.evaluate((id) => window.labFaces[id], batch.rollId)
    assert.deepEqual(stats[1].batch, batch.terms[0].results)
    // Derrubar a conexão antes de enviar o frame. Nenhuma ação manual após Jogar.
    global.labDraws = 0
    await p.evaluate(() => { window.attempts = [] })
    const missing = p.waitForResponse(r => r.url().includes('/table/rolls/') && r.status() === 200)
    await press(p, 'Adicionar d8')
    await press(p, 'Jogar')
    const lookup = await missing
    assert.equal((await lookup.json()).data.entry, null)
    await p.waitForFunction(() => window.attempts.length >= 2 && !document.body.innerText.includes('Aguardando confirmação'))
    const attempts = await p.evaluate(() => { const a = window.attempts; delete window.attempts; return a })
    assert.equal(attempts.length, 2)
    assert.notEqual(attempts[0].socket, attempts[1].socket)
    assert.ok(attempts.every(a => a.admitted && a.operation === lookup.url().split('/').at(-1)))
    const resent = (await (await p.request.get(lookup.url())).json()).data.entry.result.rollId
    const animations = await Promise.all([m, p].map(async page => {
        await page.waitForFunction(id => !!window.labFaces[id], resent)
        assert.equal((await history(page)).filter(e => e.result.rollId === resent).length, 1)
        return page.evaluate(id => window.labStarts.filter(start => start === id).length, resent)
    }))
    assert.deepEqual(animations, [1, 1])
    assert.equal(global.labDraws, 1)
    const retry = { attempts, resent, animations, draws: global.labDraws }
    await p.evaluate(() => (window.cut = true))
    const recovered = p.waitForResponse((r) => r.url().includes("/table/rolls/") && r.status() === 200)
    await press(p, "Adicionar d12")
    await press(p, "Jogar")
    const row = (await (await recovered).json()).data.entry
    assert.equal((await history(p)).filter((e) => e.result.rollId === row.result.rollId).length, 1)
    await p.waitForFunction(
        () => !document.body.innerText.includes("Reconectando") && !document.body.innerText.includes("Aguardando confirmação"),
    )
    assert.equal(await p.locator(`[data-launch="${row.result.rollId}"]`).count(), 0)
    await q.setViewportSize({ width: 460, height: 550 })
    await q.addInitScript(() => {
        const original = HTMLCanvasElement.prototype.getContext
        HTMLCanvasElement.prototype.getContext = function (name, ...args) {
            return name.includes("webgl") ? null : original.call(this, name, ...args)
        }
    })
    await q.goto(route)
    await press(q, "Histórico de dados")
    await q.locator("[data-roll]").nth(1).waitFor()
    assert.equal(await q.locator("[data-launch]").count(), 0)
    await shot(q, "historico")
    await press(q, "Fechar")
    await press(q, "Adicionar d4")
    await press(q, "Jogar")
    await q.locator("[data-launch] b").waitFor()
    await shot(q, "sem-webgl")
    await m.reload()
    await press(m, "Histórico de dados")
    await m.locator("[data-roll]").nth(7).waitFor()
    assert.equal(await m.locator("[data-launch]").count(), 0)
    const next = await command("/scenes", { name: "Ponte", mapId, mapVersionId })
    await command(`/scenes/${next.id}/activate`, {}, 1, 2)
    await p.reload()
    await press(p, "Histórico de dados")
    await p.locator("[data-roll]").nth(7).waitFor()
    const results = (await history(p)).map((x) => x.result)
    await command(`/scenes/${next.id}`, {}, 1, 3, 'DELETE')
    await p.reload()
    await p.getByText('Aguardando uma cena.').waitFor()
    await press(p, 'Histórico de dados')
    await p.locator('[data-roll]').nth(7).waitFor()
    assert.equal(await p.getByLabel('Adicionar d6').count(), 0)
    await shot(p, 'sem-cena')
    await m.request.post(base + "/remove")
    assert.equal((await q.request.get(base + "/table/rolls")).status(), 404)
    assert.equal(results.length, 8)
    fs.writeFileSync(
        out + "/resultados.json",
        JSON.stringify({ browser: m.context().browser().version(), gpu, stats, retry, recovered: row.result.rollId, results }, null, 2),
    )
    for (const [i, page] of [m, p].entries())
        if (page.video()) {
            const video = page.video()
            await page.context().close()
            await video.saveAs(`${out}/mesa-${i}.webm`)
        }
}
