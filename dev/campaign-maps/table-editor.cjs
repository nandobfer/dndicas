const assert = require("node:assert/strict")
exports.run = async ({ pages, base, out }) => {
    const [gm, player, small] = pages
    const button = (name, p = gm) => p.getByRole("button", { name, exact: true })
    const shot = (name, p = gm) => p.screenshot({ path: `${out}/${name}.jpg`, quality: 85 })
    const get = async (path) => (await (await gm.request.get(`${base}/table/${path}`)).json()).data
    const wait = async (check) => {
        for (let i = 0; i < 80; i++) {
            // Uma leitura pode falhar no meio de uma gravação: a próxima tentativa decide.
            if (await Promise.resolve(check()).catch(() => false)) return
            await gm.waitForTimeout(100)
        }
        throw Error(String(check))
    }
    const count = (n) => wait(async () => (await get("drawings")).items.length === n)
    const drag = async (x, y, a, b) => {
        await gm.mouse.move(x, y)
        await gm.mouse.down()
        await gm.mouse.move(a, b, { steps: 15 })
        await gm.mouse.up()
    }
    try {
        for (const p of pages) p.setDefaultTimeout(7000)
        const box = await gm.locator('canvas[aria-label="Mapa"]').boundingBox(),
            z = 0.91 * Math.min(box.width / 1600, box.height / 1000),
            token = (await get("tokens")).items[0]
        const x = box.x + box.width / 2 + (token.position.x - 800) * z,
            y = box.y + box.height / 2 + (token.position.y - 500) * z
        console.log({ box, x, y })
        await button("Medir").click()
        await button("Raio e círculo").click()
        await button("6 m").click()
        await gm.getByText("Arestas", { exact: true }).click()
        await gm.getByText("Manter como desenho").click()
        await gm.mouse.move(x + 60, y)
        await gm.mouse.down()
        await gm.mouse.move(x + 160, y + 40, { steps: 12 })
        await shot("regua")
        await gm.mouse.up()
        await count(1)
        await gm.waitForSelector('button[aria-label="Selecionar"][aria-pressed="true"]')
        await shot("area")
        await shot("jogador", player)
        await gm.mouse.click(x, y, { button: "right" })
        await gm.getByText("Selecionar sob o ponteiro").hover()
        await gm.getByText(/Token · Lia/).hover()
        await shot("sobrepostos")
        await gm.keyboard.press("Escape")
        await gm.keyboard.press("Escape")
        await gm.mouse.click(x, y)
        await gm.keyboard.down("Control")
        await gm.mouse.click(x + 100, y)
        await gm.keyboard.up("Control")
        await shot("grupo")
        const http = []
        const record = (r) => {
            const path = new URL(r.url()).pathname
            if (!path.endsWith("/image") && /\/(tokens|drawings|commands|gestures|realtime)\b/.test(path)) http.push([r.method(), path])
        }
        gm.on("request", record)
        await drag(x, y, x + 120, y + 90)
        if (process.argv.includes("--rtt150")) await shot("grupo-ao-soltar")
        await wait(async () => (await get("drawings")).revision === 2)
        const after = (await get("tokens")).items[0]
        assert.notDeepEqual(after.position, token.position)
        // O GET local vê a gravação antes de a projeção atravessar o socket com latência.
        await wait(() => button("Desfazer").isEnabled())
        if (process.argv.includes("--rtt150")) await shot("grupo-confirmado")
        await gm.keyboard.press("Control+c")
        await gm.mouse.move(x + 400, y)
        await gm.keyboard.press("Control+v")
        await count(2)
        assert.equal((await get("tokens")).items.length, 2)
        await button("Desfazer").click()
        await count(1)
        await button("Refazer").click()
        await count(2)
        await button("Selecionar").click()
        gm.off("request", record)
        assert.deepEqual(http, [])
        await gm.reload()
        await button("Selecionar").click()
        await count(2)
        await small.setViewportSize({ width: 460, height: 550 })
        // Em tela estreita as ferramentas são um painel do dock (DND-106).
        await button("Ferramentas", small).click()
        await button("Refazer", small).scrollIntoViewIfNeeded()
        await button("Medir", small).waitFor()
        await shot("estreita", small)
        await button("Aproximar", player).click()
        for (const [i, mode] of ["Cone", "Trajetória", "Linha", "Quadrado", "Régua"].entries()) {
            await button("Medir").click()
            await button(mode).click()
            if (!i) await gm.getByText("Manter como desenho").click()
            const sx = [485, 710, 1020, 1020, 520][i],
                sy = [235, 220, 530, 255, 690][i]
            await gm.mouse.move(sx, sy)
            await gm.mouse.down()
            await gm.mouse.move(sx + 95, sy + 70, { steps: 8 })
            if (i === 1) await gm.keyboard.press("f")
            await gm.mouse.move(sx + 130, sy + (i === 4 ? 0 : 120), { steps: 8 })
            await gm.mouse.up()
            await count(3 + i)
            await gm.waitForSelector('button[aria-label="Selecionar"][aria-pressed="true"]')
        }
        await shot("medicoes")
        await shot("zoom", player)
        for (const [mx, my] of [
            [102, 180],
            [1230, 180],
            [1280, 732],
            [85, 732],
        ]) {
            await gm.mouse.click(mx, my, { button: "right" })
            const menu = gm.getByRole("menu").first()
            await menu.waitFor()
            const b = await menu.boundingBox()
            assert(b.x >= 0 && b.y >= 0 && b.y + b.height <= 769 && b.x + b.width <= 1367)
            await gm.keyboard.press("Escape")
            await menu.waitFor({ state: "hidden" })
        }
        await gm.mouse.click(970, 700, { button: "right" })
        await gm.getByText("Medir a partir daqui").click()
        await gm.mouse.move(1090, 640, { steps: 10 })
        await shot("origem")
        await gm.mouse.click(1090, 640)
        await count(8)
        if (!process.argv.includes("--no-video")) {
            const video = gm.video()
            await gm.context().close()
            await video.saveAs(`${out}/editor.webm`)
        }
        console.log("Editor validado")
    } catch (e) {
        await shot("erro")
        throw e
    }
}
