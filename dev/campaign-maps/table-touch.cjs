// Mestre no desktop com mouse, Rui no celular e Ada no tablet. Os toques entram pelo CDP, como os de uma tela real.
const assert = require("node:assert/strict"),
    fs = require("node:fs")
const phone = { width: 390, height: 844 },
    tablet = { width: 820, height: 1180 }
/** Só com LAB_LIVEKIT: sem ele, o roteiro segue sem a parte da chamada com mídia. */
const media = (exports.media = process.env.LAB_LIVEKIT && require("./table-touch-media.cjs"))
exports.contexts = [
    {},
    { viewport: phone, hasTouch: true, isMobile: true, deviceScaleFactor: 3 },
    { viewport: tablet, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
]
let second
/** Personagem de Ada: sem criatura na cena ela não teria visão nem o que selecionar. */
exports.seed = async (app, campaignId) => {
    const ada = await app.MemberModel.findOne({ campaignId, userId: "q" }),
        hero = await app.Characters.findOne({ campaignId }).select("-_id").lean()
    // A ficha de Rui precisa de dono e nível para o servidor aceitar a rolagem feita por ela.
    await app.Characters.collection.updateOne({ campaignId }, { $set: { "sheet.slug": "lia", "sheet.userId": "p", "sheet.level": 1, "sheet.wisdom": 16, "sheet.hpMax": 25, "sheet.hpCurrent": 15 } })
    const row = { ...hero, memberId: String(ada._id), operation: crypto.randomUUID() }
    second = String((await app.Characters.collection.insertOne(row)).insertedId)
}
const rest = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(check, what) {
    for (let i = 0; i < 100; i++) {
        if (await check()) return
        await rest(100)
    }
    throw Error("Tempo esgotado: " + what)
}
/** Dedos na tela. Cada chamada leva a posição de todos os que continuam encostados. */
async function hand(page) {
    const cdp = await page.context().newCDPSession(page)
    const send = (type, ...points) =>
        cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(({ x, y }, id) => ({ x, y, id })) })
    const between = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
    const self = {
        down: (...p) => send("touchStart", ...p),
        move: (...p) => send("touchMove", ...p),
        up: () => send("touchEnd"),
        cancel: () => send("touchCancel"),
        async tap(p) {
            await self.down(p)
            await self.up()
        },
        async slide(from, to, steps = 12) {
            for (let i = 1; i <= steps; i++) {
                await self.move(...from.map((p, n) => between(p, to[n], i / steps)))
                await rest(16)
            }
        },
        async drag(from, to) {
            await self.down(from)
            await self.slide([from], [to])
            await self.up()
        },
        async pinch(from, to) {
            await self.down(from[0])
            await self.down(...from)
            await self.slide(from, to)
            await self.up()
        },
    }
    return self
}
exports.run = async ({ pages, route, base, out, command, scene }) => {
    await command(
        `/scenes/${scene}/tokens/commands`,
        { action: "create", origin: { kind: "character", name: "Nia", characterId: second }, position: { x: 1190, y: 385 }, free: false },
        2,
    )
    await command(`/scenes/${scene}/activate`, {}, 3, 1)
    await media?.start()
    const [gm, rui, ada] = pages,
        results = {}
    fs.mkdirSync(out, { recursive: true })
    const http = pages.map(() => []),
        sockets = pages.map(() => 0)
    await Promise.all(
        pages.map(async (page, i) => {
            page.setDefaultTimeout(9000)
            if (media) await page.addInitScript(media.init)
            await page.addInitScript(() => {
                window.labCursors = []
                window.labMarks = []
                const proto = CanvasRenderingContext2D.prototype,
                    { drawImage, fillText } = proto
                // A câmera sai do próprio desenho do mapa: é o que a pessoa vê, e não uma cópia do estado.
                proto.drawImage = function (...args) {
                    const { canvas } = this
                    if (canvas.isConnected && canvas.ariaLabel === "Mapa" && args.length === 5 && args[3] === 1600) {
                        const { a, e, f } = this.getTransform(),
                            density = canvas.width / canvas.clientWidth
                        window.labCamera = { zoom: a / density, x: e / density, y: f / density, density }
                    }
                    return drawImage.apply(this, args)
                }
                proto.fillText = function (...args) {
                    // Cursor vivo e nome da marcação têm letra própria; o nome da peça usa outra.
                    if (this.font.startsWith("bold 13px")) window.labCursors.push(args[0])
                    if (this.font.startsWith("600 ") && this.textBaseline === "middle") window.labMarks.push(args[0])
                    return fillText.apply(this, args)
                }
            })
            page.on("request", (r) => {
                const path = new URL(r.url()).pathname
                // Fora as consultas periódicas, que correm com ou sem gesto: presença, publicação e aviso de gravação.
                if (path.startsWith("/api/") && !/\/(presence|table|recordings\/current)$/.test(path)) http[i].push(`${r.method()} ${path.split("/").slice(4).join("/")}`)
            })
            page.on("websocket", () => sockets[i]++)
            await page.goto(route)
            await page.locator('canvas[aria-label="Mapa"][aria-busy="false"]').waitFor()
            await page.getByText(/^Reconectando/).first().waitFor({ state: "hidden", timeout: 20000 })
        }),
    )
    const shot = (page, name) => page.screenshot({ path: `${out}/${name}.jpg`, quality: 82, animations: "disabled" })
    const button = (page, name) => page.getByRole("button", { name, exact: typeof name === "string" })
    const attribute = (page, name) => page.evaluate((n) => document.documentElement.getAttribute(n), name)
    const token = async (name = "Lia") => (await (await gm.request.get(base + "/table/tokens")).json()).data.items.find((t) => t.name === name)
    const drawings = async () => (await (await gm.request.get(base + "/table/drawings")).json()).data.items
    const camera = async (page) => {
        await rest(250)
        return page.evaluate(() => window.labCamera)
    }
    /** Do mundo para a tela, com a câmera que está desenhada agora. */
    const screen = async (page, p) => {
        const c = await camera(page),
            box = await page.locator('canvas[aria-label="Mapa"]').boundingBox()
        return { x: box.x + c.x + p.x * c.zoom, y: box.y + c.y + p.y * c.zoom }
    }
    const status = (page) => page.getByRole("toolbar", { name: "Modo da mesa" }).getByRole("status")
    const selected = (page) => button(page, /^Ações/).textContent()
    const cursors = (page) => page.evaluate(() => window.labCursors)
    const marks = (page) => page.evaluate(() => window.labMarks)
    const pick = async (page, name) => {
        if (await attribute(page, "data-table-compact")) await button(page, "Ferramentas").tap()
        await button(page, name).tap()
        await rest(100)
    }
    /** Alvos visíveis menores que 44 px e controles fora da tela. */
    const audit = (page) =>
        page.evaluate(() => {
            const small = [],
                outside = []
            for (const b of document.querySelectorAll("[data-campaign-table] button, [data-campaign-table] a, [data-glass-window] button")) {
                const r = b.getBoundingClientRect(),
                    name = b.ariaLabel || b.textContent.trim() || b.className.slice(0, 40)
                if (!r.width || !b.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue
                const center = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
                if (r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.x < -1 || r.y < -1) {
                    if (!b.closest("[class*=overflow]")) outside.push(name)
                } else if (center && b.contains(center) && (r.width < 43.5 || r.height < 43.5) && !b.matches("[role=checkbox],[role=switch],[role=slider],[data-small-target]"))
                    small.push(`${name} ${Math.round(r.width)}×${Math.round(r.height)}`)
            }
            return { small, outside, scroll: document.documentElement.scrollWidth - innerWidth }
        })
    const fits = async (page, what) => {
        const found = await audit(page)
        results.alvos = { ...results.alvos, [what]: found }
        assert.deepEqual(found, { small: [], outside: [], scroll: 0 }, what)
    }
    const finger = await hand(rui),
        pad = await hand(ada)

    // 1. Celular em pé: layout, mapa com um dedo e pinça.
    assert.equal(await attribute(rui, "data-table-compact"), "bottom")
    assert.equal(await attribute(ada, "data-table-compact"), null)
    assert.equal(await attribute(gm, "data-table-large"), null)
    await shot(rui, "celular-mesa")
    await fits(rui, "celular em pé")
    const origin = (await token()).position,
        free = { x: 195, y: 560 }
    let before = await camera(rui)
    await finger.drag(free, { x: 255, y: 500 })
    let after = await camera(rui)
    assert(Math.abs(after.x - before.x - 60) < 12 && Math.abs(after.y - before.y + 60) < 12, "um dedo no vazio move o mapa")
    before = after
    await finger.pinch([{ x: 150, y: 400 }, { x: 240, y: 400 }], [{ x: 90, y: 400 }, { x: 300, y: 400 }])
    after = await camera(rui)
    results.pinca = { antes: before.zoom, depois: after.zoom }
    assert(after.zoom > before.zoom * 1.8, "dois dedos aproximam")
    assert.deepEqual((await token()).position, origin)

    // 2. Pinça com ferramenta ativa: nada é desenhado nem medido.
    await pick(rui, "Desenhar")
    await shot(rui, "celular-desenhar")
    await finger.pinch([{ x: 100, y: 420 }, { x: 290, y: 420 }], [{ x: 150, y: 420 }, { x: 240, y: 420 }])
    assert((await camera(rui)).zoom < after.zoom)
    assert.equal((await drawings()).length, 0, "a pinça não desenha")
    // Um dedo desenha.
    await finger.drag({ x: 120, y: 520 }, { x: 260, y: 600 })
    await until(async () => (await drawings()).length === 1, "traço do dedo gravado")

    // 3. Tocar seleciona, arrastar o selecionado move, e o mestre acompanha sem HTTP por quadro.
    await pick(rui, "Selecionar")
    await finger.tap(await screen(rui, origin))
    await until(async () => (await selected(rui)).includes("1"), "token selecionado")
    await shot(rui, "celular-selecao")
    const start = await screen(rui, origin),
        there = { x: start.x + 70, y: start.y + 60 }
    http.forEach((list) => list.splice(0))
    await finger.down(start)
    // O dedo sai do lugar de uma vez: com a máquina ocupada, passos de 1,5 px levariam mais de 500 ms para virar arraste.
    const off = { x: start.x + 10, y: start.y + 9 }
    await finger.move(off)
    await finger.slide([off], [there], 60)
    await shot(gm, "mestre-durante-arraste")
    results.httpNoArraste = http.map((list) => [...list])
    await finger.up()
    await until(async () => (await token()).position.x !== origin.x, "token movido pelo dedo")
    assert.deepEqual(results.httpNoArraste, [[], [], []])
    let moved = (await token()).position

    // 4. O sistema interrompe o toque: nada é gravado.
    const hold = await screen(rui, moved),
        revision = (await token()).revision
    await finger.down(hold)
    await finger.slide([hold], [{ x: hold.x - 60, y: hold.y - 60 }])
    await finger.cancel()
    await rest(600)
    assert.equal((await token()).revision, revision, "toque cancelado não move")

    // 5. O toque não deixa cursor na tela dos outros; Apontar é intencional.
    assert.deepEqual(await cursors(gm), [], "sem cursor do dedo")
    assert.deepEqual(await marks(gm), [])
    await pick(rui, "Apontar")
    await finger.down({ x: 200, y: 450 })
    await finger.slide([{ x: 200, y: 450 }], [{ x: 240, y: 480 }], 30)
    // Quem aponta aparece com o nome do personagem, que o servidor resolve pela autoria.
    await until(async () => (await marks(gm)).includes("Lia"), "apontamento de Rui no mestre")
    await shot(gm, "mestre-apontamento")
    await finger.up()
    await pick(rui, "Selecionar")

    // 6. Segurar abre o menu, e soltar não aciona nada nele.
    const target = await screen(rui, moved)
    await finger.down(target)
    await rest(700)
    await finger.up()
    await rui.getByRole("menu").first().waitFor()
    await shot(rui, "celular-toque-longo")
    await rest(300)
    assert.equal(await rui.getByRole("menu").count(), 1)
    await rui.keyboard.press("Escape")
    await rui.getByRole("menu").waitFor({ state: "hidden" })

    // 7. Trajetória ponto a ponto, sem teclado.
    await pick(rui, "Medir")
    await button(rui, "Opções").tap()
    await rui.getByText("Trajetória", { exact: true }).or(rui.getByLabel("Trajetória")).first().tap()
    await rest(500)
    await shot(rui, "celular-opcoes")
    // Fechar pelo próprio botão: o painel some aos poucos e a ferramenta continua ativa.
    const fading = rui.evaluate(async () => {
        const panel = document.querySelector("[data-table-panel-of=options]"),
            seen = []
        const hidden = () => getComputedStyle(panel).display === "none"
        for (let i = 0; i < 300 && !hidden(); i++) {
            seen.push(Number(getComputedStyle(panel).opacity))
            await new Promise(requestAnimationFrame)
        }
        return { seen, hidden: hidden(), kept: panel.isConnected }
    })
    await button(rui, "Opções").tap()
    const faded = await fading
    results.fecharOpcoes = { quadros: faded.seen.filter((v) => v > 0 && v < 1).length, sumiu: faded.hidden, montado: faded.kept }
    assert(results.fecharOpcoes.quadros > 0 && faded.hidden && faded.kept, "Opções fecha com transição")
    await rui.getByRole("toolbar", { name: "Modo da mesa" }).getByText("Medir · Trajetória").waitFor()
    await button(rui, "Opções").tap()
    await rest(300)
    await finger.tap({ x: 200, y: 300 })
    const first = { x: 120, y: 400 },
        corner = { x: 200, y: 470 },
        tip = { x: 270, y: 420 }
    await finger.down(first)
    await finger.slide([first], [corner])
    // O outro dedo fixa a dobra sem soltar o primeiro.
    const more = await button(rui, "Adicionar ponto").boundingBox()
    await finger.down(corner, { x: more.x + 20, y: more.y + more.height / 2 })
    await finger.move(corner)
    await finger.slide([corner], [tip])
    await finger.up()
    await rest(200)
    results.trajetoria = await rui.evaluate(() => window.labMarks.slice(-3))
    assert.equal(results.trajetoria.length, 3)
    await shot(rui, "celular-trajetoria")
    await button(rui, "Concluir").tap()
    await button(rui, "Concluir").waitFor({ state: "hidden" })
    // Cone: o mestre acompanha ao vivo, sem HTTP por quadro, e soltar encerra a medida sem gravar.
    await button(rui, "Opções").tap()
    await button(rui, "Cone").tap()
    const apex = { x: 150, y: 330 },
        mouth = { x: 260, y: 400 },
        kept = (await drawings()).length
    http.forEach((list) => list.splice(0))
    await finger.down(apex)
    await finger.slide([apex], [mouth], 40)
    await shot(rui, "celular-cone")
    await shot(gm, "mestre-cone")
    results.httpNoCone = http.map((list) => [...list])
    results.cone = (await marks(gm)).findLast((text) => text.includes("60°"))
    await finger.up()
    assert.deepEqual(results.httpNoCone, [[], [], []])
    assert(results.cone, "cone de Rui no mestre")
    assert.equal((await drawings()).length, kept)
    await pick(rui, "Selecionar")

    // 8. Painéis do dock, um por vez e dentro da tela.
    for (const [name, file] of [
        ["Ferramentas", "ferramentas"],
        ["Dados", "dados"],
        ["Combate", "combate"],
        ["Chamada", "chamada"],
        ["Mais opções da mesa", "mais"],
        [/^Participantes/, "participantes"],
        ["Fichas", "fichas"],
    ]) {
        await button(rui, name).tap()
        await rest(350)
        await shot(rui, "celular-" + file)
        await fits(rui, "celular · " + file)
    }
    await button(rui, "Fichas").tap()
    const total = async () => (await (await rui.request.get(base + "/table/rolls")).json()).data.items.length
    const rolls = await total()
    await button(rui, "Dados").tap()
    await button(rui, "Adicionar d20").tap()
    await shot(rui, "celular-rolagem")
    await button(rui, "Jogar").tap()
    await until(async () => (await total()) === rolls + 1, "rolagem no celular")
    await rest(3500)
    await shot(rui, "celular-resultado")
    await button(rui, "Dados").tap()

    // Chamada com mídia, rolagem pela ficha e teclado: mestre no desktop e jogador no celular.
    if (media) {
        const rows = async () => (await (await rui.request.get(base + "/table/rolls")).json()).data.items
        await media.run({ gm, rui, finger, button, screen, token, until, rest, shot, fits, results, http, base, rolls: rows })
        moved = (await token()).position
    }

    // 9. Celular deitado e celular pequeno, sem recarregar.
    const links = sockets[1]
    await finger.tap(await screen(rui, moved))
    await until(async () => (await selected(rui)).includes("1"), "seleção antes do giro")
    await rui.setViewportSize({ width: 844, height: 390 })
    await until(async () => (await attribute(rui, "data-table-compact")) === "side", "dock lateral")
    await rest(400)
    assert((await selected(rui)).includes("1"), "o giro preserva a seleção")
    await shot(rui, "celular-deitado")
    await fits(rui, "celular deitado")
    await button(rui, "Ferramentas").tap()
    await rest(200)
    await shot(rui, "celular-deitado-ferramentas")
    await fits(rui, "celular deitado · ferramentas")
    await rui.setViewportSize({ width: 360, height: 640 })
    await rest(400)
    await shot(rui, "celular-pequeno-ferramentas")
    await fits(rui, "celular pequeno · ferramentas")
    await button(rui, "Ferramentas").tap()
    await fits(rui, "celular pequeno")
    await rui.setViewportSize(phone)
    await rest(400)

    // Recorte e barra do sistema, com as medidas de um iPhone: nada essencial fica embaixo deles.
    const device = await rui.context().newCDPSession(rui)
    const insets = async (value) => {
        await device.send("Emulation.setSafeAreaInsetsOverride", { insets: value })
        await rest(400)
    }
    const edges = () =>
        rui.evaluate(() => {
            const seen = [...document.querySelectorAll("[data-campaign-table] button, [data-campaign-table] a")]
                .filter((b) => b.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && b.getBoundingClientRect().width)
                .map((b) => b.getBoundingClientRect())
            return {
                topo: Math.round(Math.min(...seen.map((r) => r.top))),
                esquerda: Math.round(Math.min(...seen.map((r) => r.left))),
                direita: Math.round(innerWidth - Math.max(...seen.map((r) => r.right))),
                base: Math.round(innerHeight - Math.max(...seen.map((r) => r.bottom))),
            }
        })
    await insets({ top: 47, bottom: 34 })
    await shot(rui, "celular-areas-seguras")
    const upright = await edges()
    await rui.setViewportSize({ width: 844, height: 390 })
    await insets({ left: 47, right: 47, bottom: 21 })
    await shot(rui, "celular-deitado-areas-seguras")
    const lying = await edges()
    // Janela aberta: entre o recorte e o dock, sem faixa perdida.
    const framed = () =>
        rui.evaluate(() => {
            const w = document.querySelector("[data-glass-window]").getBoundingClientRect(),
                layer = document.querySelector(".safe-window-layer").getBoundingClientRect()
            return { topo: Math.round(w.top), base: Math.round(innerHeight - w.bottom), sobraNoTopo: Math.round(w.top - layer.top), sobraNaBase: Math.round(layer.bottom - w.bottom) }
        })
    await button(rui, "Fichas").tap()
    await rest(700)
    const lyingWindow = await framed()
    await shot(rui, "celular-deitado-janela-areas-seguras")
    await rui.setViewportSize(phone)
    await insets({ top: 47, bottom: 34 })
    await rest(500)
    const uprightWindow = await framed()
    await shot(rui, "celular-janela-areas-seguras")
    await button(rui, "Fichas").tap()
    results.areasSeguras = { emPe: upright, deitado: lying, janelaEmPe: uprightWindow, janelaDeitado: lyingWindow }
    console.log(JSON.stringify(results.areasSeguras))
    assert(upright.topo >= 47 && upright.base >= 34, "áreas seguras em pé")
    assert(lying.esquerda >= 47 && lying.direita >= 47 && lying.base >= 21, "áreas seguras deitado")
    await insets({})
    await rui.setViewportSize(phone)
    await rest(400)

    // 10. Qualidade baixa: menos pixels, mesma câmera e mesmo acerto.
    const sharp = await camera(rui)
    await button(rui, "Mais opções da mesa").tap()
    await button(rui, /^Qualidade gráfica/).tap()
    await rest(300)
    assert.equal(await rui.getByRole("menu").count(), 1, "o toque não atravessa o menu")
    await shot(rui, "celular-qualidade")
    await rui.getByRole("menuitemradio", { name: /^Baixa/ }).tap()
    await rui.getByRole("menu").waitFor({ state: "hidden" })
    await rui.keyboard.press("Escape")
    const coarse = await camera(rui)
    results.qualidade = { antes: sharp, depois: coarse }
    assert.equal(coarse.density, 1)
    assert(sharp.density > 1.4)
    for (const key of ["x", "y", "zoom"]) assert(Math.abs(coarse[key] - sharp[key]) < 0.01, "a câmera não muda com a qualidade")
    await finger.tap({ x: 195, y: 200 })
    await until(async () => (await selected(rui)) === "Ações", "toque no vazio limpa a seleção")
    await finger.tap(await screen(rui, moved))
    await until(async () => (await selected(rui)).includes("1"), "acerto igual na qualidade baixa")

    // 11. Tablet: girar durante a seleção e no meio da pinça.
    await shot(ada, "tablet-em-pe")
    await fits(ada, "tablet em pé")
    const den = (await token("Nia")).position
    await pad.tap(await screen(ada, den))
    await until(async () => (await selected(ada)).includes("1"), "token selecionado no tablet")
    const picked = await selected(ada)
    await pad.down({ x: 300, y: 600 }, { x: 500, y: 600 })
    await pad.slide([{ x: 300, y: 600 }, { x: 500, y: 600 }], [{ x: 260, y: 600 }, { x: 540, y: 600 }])
    const pinched = await camera(ada)
    await ada.setViewportSize({ width: 1180, height: 820 })
    await rest(400)
    const turned = await camera(ada)
    await pad.move({ x: 200, y: 500 }, { x: 700, y: 500 })
    await rest(100)
    const still = await camera(ada)
    await pad.up()
    results.giro = { selecao: picked, antes: pinched, girou: turned, depois: still }
    assert(Math.abs(turned.zoom - pinched.zoom) < 0.01, "o giro mantém o zoom")
    assert.deepEqual(still, turned, "a pinça antiga não continua depois do giro")
    assert.equal(await selected(ada), picked)
    // Girar no meio de um arraste descarta o movimento; o arraste seguinte já usa a tela nova.
    const claw = await screen(ada, den)
    await pad.down(claw)
    await pad.slide([claw], [{ x: claw.x - 80, y: claw.y + 40 }])
    await ada.setViewportSize(tablet)
    await rest(300)
    await pad.up()
    await rest(500)
    assert.deepEqual((await token("Nia")).position, den, "o giro descarta o arraste")
    assert.equal(await selected(ada), picked)
    await ada.setViewportSize({ width: 1180, height: 820 })
    await rest(400)
    const again = await screen(ada, den),
        zoom = (await camera(ada)).zoom
    await pad.drag(again, { x: again.x - 70 * zoom, y: again.y + 70 * zoom })
    await until(async () => (await token("Nia")).position.x !== den.x, "arraste depois do giro")
    results.giro.arraste = { de: den, para: (await token("Nia")).position }
    assert.deepEqual((await token()).position, moved)
    await shot(ada, "tablet-deitado")
    await fits(ada, "tablet deitado")

    // 12. Aba suspensa no meio de um arraste e retomada: nada é gravado, e a pessoa volta uma vez só.
    const visible = (page, on) =>
        page.evaluate((v) => {
            Object.defineProperty(document, "hidden", { configurable: true, get: () => !v })
            Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (v ? "visible" : "hidden") })
            document.dispatchEvent(new Event("visibilitychange"))
        }, on)
    // Saída curta: a sala de verdade confirma o acesso, e por isso não há reconexão depois do prazo de 5 s.
    const links2 = sockets[2],
        chosen = await selected(ada)
    await visible(ada, false)
    await rest(1000)
    await visible(ada, true)
    await rest(6500)
    results.voltaRapida = { reconexoes: sockets[2] - links2, selecaoMantida: (await selected(ada)) === chosen && chosen.includes("1") }
    assert.deepEqual(results.voltaRapida, { reconexoes: 0, selecaoMantida: true })
    const last = (await token()).revision,
        grip = await screen(rui, moved)
    await finger.down(grip)
    await finger.slide([grip], [{ x: grip.x + 40, y: grip.y + 40 }])
    await visible(rui, false)
    await finger.move({ x: grip.x + 90, y: grip.y + 90 })
    await finger.up()
    await rest(16000)
    assert.equal((await token()).revision, last, "a suspensão descarta o arraste")
    await visible(rui, true)
    await until(() => sockets[1] > links, "conexão renovada depois da suspensão longa")
    await rui.getByText(/^Reconectando/).first().waitFor({ state: "hidden", timeout: 20000 })
    await rest(1500)
    const present = await gm.locator('[aria-label="Participantes"]').innerText()
    results.presenca = present.split("\n")
    assert.equal(present.match(/Na mesa/g)?.length, 3)
    assert.equal(present.match(/Rui/g)?.length, 1)
    assert.equal((await token()).revision, last, "a volta não reproduz o gesto antigo")
    results.conexoes = sockets

    // 13. Desktop: nada do toque aparece, e mouse, teclado e botão direito seguem iguais.
    for (const [width, height] of [
        [1366, 768],
        [1920, 1080],
    ]) {
        await gm.setViewportSize({ width, height })
        await rest(400)
        await shot(gm, `desktop-${width}`)
    }
    await gm.setViewportSize({ width: 1366, height: 768 })
    assert.equal(await gm.evaluate(() => [...document.documentElement.attributes].filter((a) => a.name.startsWith("data-table")).length), 0)
    assert.equal(await gm.getByRole("toolbar", { name: "Modo da mesa" }).count(), 0)
    const from = await screen(gm, moved)
    await gm.mouse.move(from.x, from.y)
    await gm.mouse.down()
    await gm.mouse.move(from.x + 90, from.y + 40, { steps: 15 })
    await gm.mouse.up()
    await until(async () => (await token()).revision > last, "arraste com o mouse")
    const end = await screen(gm, (await token()).position)
    await gm.mouse.click(end.x, end.y, { button: "right" })
    await gm.getByRole("menuitem", { name: "Abrir ficha" }).waitFor()
    await gm.keyboard.press("Escape")
    // O menu devolve o foco ao mapa depois de fechar, e os atalhos dependem dele.
    await until(() => gm.evaluate(() => document.activeElement?.ariaLabel === "Mapa"), "foco de volta ao mapa")
    await shot(gm, "desktop-selecao")
    await gm.keyboard.press("r")
    await until(async () => (await button(gm, "Medir").getAttribute("aria-pressed")) === "true", "atalho R")
    fs.writeFileSync(`${out}/resultados.json`, JSON.stringify(results, null, 2) + "\n")
    console.log("Toque: todos os cenários passaram")
}
