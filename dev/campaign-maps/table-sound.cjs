// Som da mesa em três navegadores. LAB_SOUND_DIR aponta para a pasta com os MP3 do acervo.
const fs = require("node:fs"),
    path = require("node:path"),
    assert = require("node:assert/strict")
const library = require("../../src/features/campaigns/sound/library.json")
const out = "docs/campaigns/dnd-105"

exports.seed = async (app) => {
    for (const track of library)
        await app.uploadFile(`sound-library/v1/${track.sha256}.mp3`, fs.readFileSync(path.join(process.env.LAB_SOUND_DIR, path.basename(track.arquivo))), "audio/mpeg")
}
/** WAV mono de um tom: serve de efeito e de música enviada pelo mestre. */
function tone(seconds, hertz) {
    const rate = 22050,
        size = Math.round(rate * seconds) * 2,
        wav = Buffer.alloc(44 + size)
    wav.write("RIFF")
    wav.writeUInt32LE(36 + size, 4)
    wav.write("WAVEfmt ", 8)
    wav.writeUInt32LE(16, 16)
    wav.writeUInt16LE(1, 20)
    wav.writeUInt16LE(1, 22)
    wav.writeUInt32LE(rate, 24)
    wav.writeUInt32LE(rate * 2, 28)
    wav.writeUInt16LE(2, 32)
    wav.writeUInt16LE(16, 34)
    wav.write("data", 36)
    wav.writeUInt32LE(size, 40)
    for (let i = 0; i < size / 2; i++) wav.writeInt16LE(Math.round(9000 * Math.sin((2 * Math.PI * hertz * i) / rate)), 44 + i * 2)
    return wav
}
/** Elementos criados pela página e o nível real que chega à saída de áudio. */
function probe() {
    window.labAudio = []
    window.labMeters = []
    window.labEffects = 0
    window.labSources = new Map()
    window.labSockets = []
    window.WebSocket = class extends WebSocket {
        constructor(...args) {
            super(...args)
            window.labSockets.push(this)
        }
    }
    // O corte de rede não derruba o SSE já aberto, que faz o papel do Pusher: na queda, os avisos se perdem como nele.
    window.labLost = 0
    window.EventSource = class extends EventSource {
        constructor(...args) {
            super(...args)
            this.addEventListener("message", (event) => {
                if (!window.labCut) return
                window.labLost++
                event.stopImmediatePropagation()
            })
        }
    }
    // Só os elementos ligados ao grafo do som: a página cria outros, como os dos dados.
    const source = AudioContext.prototype.createMediaElementSource
    AudioContext.prototype.createMediaElementSource = function (el) {
        window.labAudio.push(el)
        const node = source.call(this, el)
        window.labSources.set(el, node)
        return node
    }
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (to, ...rest) {
        if (to instanceof AudioDestinationNode) {
            const meter = this.context.createAnalyser()
            connect.call(this, meter)
            window.labMeters.push(meter)
        }
        this.labTo = to
        return connect.call(this, to, ...rest)
    }
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
        window.labEffects++
        return start.apply(this, args)
    }
}
/** O Playwright simula um gesto em todo `locator` e `evaluate`, o que libera o áudio: aqui é a própria página que avisa. */
function watchBlocked() {
    const timer = setInterval(() => {
        const button = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "Ativar som")
        if (!button || !window.labMeters.length) return
        clearInterval(timer)
        const box = button.getBoundingClientRect()
        const state = { x: box.x + box.width / 2, y: box.y + box.height / 2, context: window.labMeters[0].context.state, gesture: navigator.userActivation.hasBeenActive }
        console.log("lab:bloqueado " + JSON.stringify(state))
    }, 100)
}
const heard = (page) =>
    page.evaluate(async () => {
        let peak = 0
        for (let i = 0; i < 12; i++) {
            for (const meter of window.labMeters) {
                const data = new Float32Array(meter.fftSize)
                meter.getFloatTimeDomainData(data)
                for (const value of data) peak = Math.max(peak, Math.abs(value))
            }
            await new Promise((resolve) => setTimeout(resolve, 60))
        }
        const at = (start) => {
            const el = window.labAudio.slice(-4).slice(start, start + 2).find((a) => !a.paused && a.src.startsWith("blob:"))
            return el ? { time: el.currentTime, src: el.src, now: Date.now() } : null
        }
        return { peak, musica: at(0), ambiente: at(2), effects: window.labEffects }
    })

/** Posição, repetição e volume que chegam ao canal, mesmo pausado: elemento → ganho do elemento → ganho do canal. */
const decks = (page) =>
    page.evaluate(() => {
        const read = (start) => {
            const loaded = window.labAudio.slice(-4).slice(start, start + 2).filter((a) => a.src.startsWith("blob:")),
                el = loaded.find((a) => !a.paused) ?? loaded[0]
            return el && { src: el.src, time: el.currentTime, duration: el.duration, paused: el.paused, loop: el.loop, volume: Math.round(window.labSources.get(el).labTo.labTo.gain.value * 100), now: Date.now() }
        }
        return { musica: read(0), ambiente: read(2), effects: window.labEffects, sockets: window.labSockets.length }
    })

exports.run = async ({ pages, route, base, command, mapId, mapVersionId }) => {
    fs.mkdirSync(out, { recursive: true })
    const [m, a, b] = pages,
        report = {},
        frames = [],
        errors = []
    let admissions = 0
    b.on("response", (response) => {
        if (response.url().endsWith("/realtime/access") && response.ok()) admissions++
    })
    const shot = (page, name) => page.screenshot({ path: `${out}/${name}.jpg`, quality: 80, animations: "disabled" })
    const ready = async (page) => {
        await page.locator('canvas[aria-label="Mapa"][aria-busy="false"]').last().waitFor()
        await page.getByText("Reconectando à mesa…", { exact: true }).waitFor({ state: "hidden" })
    }
    const panel = (page) => page.locator("[data-glass-window]").filter({ hasText: "Som da mesa" })
    const button = (page, name) => page.getByRole("button", { name, exact: true })
    /** Em tela estreita, Som fica dentro de Mais. */
    const more = (page) => page.getByRole("button", { name: "Mais opções da mesa", exact: true }).click()
    const open = async (page) => {
        await page.getByRole("button", { name: /^Som/ }).click()
        await panel(page).waitFor()
    }
    /** O ponto central do controle recebe o clique, sem outra janela por cima. */
    const reachable = (locator) =>
        locator.evaluate((el) => {
            const r = el.getBoundingClientRect(),
                top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
            return !!top && (el.contains(top) || top.contains(el))
        })
    const visible = async (locator) => assert.ok(await reachable(locator))
    const until = async (page, test, label) => {
        let last
        for (let i = 0; i < 25; i++) {
            last = await heard(page)
            if (test(last)) return last
        }
        throw Error(`${label}: ${JSON.stringify(last)}`)
    }
    const both = (h) => h.musica && h.ambiente && h.peak > 0.001
    const sync = async (label, names = ["musica"]) => {
        const all = await Promise.all(pages.map(heard))
        for (const name of names) {
            const starts = all.map((h) => h[name].now - h[name].time * 1000),
                gap = Math.round(Math.max(...starts) - Math.min(...starts))
            report[`${label}: diferença ${name} (ms)`] = gap
            assert.ok(gap < 1500, `${label} ${name}: ${gap} ms`)
        }
        return all
    }
    for (const page of pages) {
        page.setDefaultTimeout(12000)
        await page.addInitScript(probe)
        // Como no app: o tema fica no <html>, de onde saem as cores.
        await page.addInitScript(() => new MutationObserver(() => document.documentElement?.classList.contains("dark") || document.documentElement?.classList.add("dark")).observe(document, { childList: true, subtree: true }))
        page.on("pageerror", (error) => errors.push(error.message))
        page.on("websocket", (socket) => {
            for (const event of ["framereceived", "framesent"])
                socket.on(event, ({ payload }) => frames.push({ event, size: payload.length, sound: payload.includes('sound') }))
        })
    }
    await b.addInitScript(watchBlocked)
    const blocked = b.waitForEvent("console", { predicate: (m) => m.text().startsWith("lab:bloqueado "), timeout: 60000 })
    blocked.catch(() => undefined)
    await Promise.all(
        pages.map(async (page) => {
            await page.goto(route)
            if (page !== b) await ready(page)
        }),
    )
    // 1. Acervo, busca sem acento e dois canais. B não tocou na página: o navegador dela bloqueia.
    await a.getByLabel("Selecionar", { exact: true }).click()
    await open(m)
    await panel(m).getByLabel("Buscar no acervo").fill("ruinas")
    await panel(m).getByText(`${library.length} faixas`).waitFor({ state: "hidden" })
    await shot(m, "acervo-busca")
    // Os dois canais do mestre continuam à vista com o acervo inteiro rolado até o fim.
    await panel(m).getByLabel("Buscar no acervo").fill("")
    await panel(m).getByText(`${library.length} faixas`).waitFor()
    await panel(m).getByRole("button", { name: /^Tocar .+ em (Música|Ambiente)$/ }).last().scrollIntoViewIfNeeded()
    for (const label of ["Música", "Ambiente"]) await visible(panel(m).getByRole("slider", { name: `Volume da mesa: ${label}` }))
    await shot(m, "acervo-rolado")
    await panel(m).getByLabel("Buscar no acervo").fill("ruinas")
    await panel(m).getByText(`${library.length} faixas`).waitFor({ state: "hidden" })
    await panel(m).getByRole("button", { name: /^Tocar .+ em Música$/ }).first().click()
    await panel(m).getByRole("button", { name: /^Tocar .+ em Ambiente$/ }).first().click()
    await until(m, both, "mestre ouve os dois canais")
    await until(a, both, "A ouve os dois canais")
    const notice = JSON.parse((await blocked).text().slice("lab:bloqueado ".length))
    assert.equal(notice.gesture, false)
    assert.equal(notice.context, "suspended")
    const cdp = await b.context().newCDPSession(b)
    fs.writeFileSync(`${out}/bloqueado.jpg`, Buffer.from((await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 80 })).data, "base64"))
    await b.mouse.click(notice.x, notice.y)
    await until(b, both, "B ouve depois de ativar")
    await sync("entrada", ["musica", "ambiente"])
    // 2. Canais independentes: pausar, retomar e trocar o volume da música não toca no ambiente.
    const ambience = (await heard(a)).ambiente
    await button(m, "Pausar Música").click()
    await until(a, (h) => !h.musica && h.ambiente, "música pausada em A")
    await button(m, "Retomar Música").click()
    const slider = panel(m).getByRole("slider", { name: "Volume da mesa: Música" })
    await slider.press("End")
    await slider.press("Home")
    await a.waitForFunction(() => true)
    await until(a, (h) => h.musica && h.ambiente, "música retomada em A")
    const kept = (await heard(a)).ambiente
    assert.equal(kept.src, ambience.src)
    assert.ok(Math.abs(kept.time - ambience.time - (kept.now - ambience.now) / 1000) < 0.4, "ambiente sem interrupção")
    for (let i = 0; i < 5; i++) await slider.press("ArrowRight")
    await sync("retomada")
    // 3. Filtrar, minimizar e fechar a janela não interrompe.
    const before = (await heard(m)).musica
    await panel(m).getByRole("radio", { name: "Ambiente" }).or(panel(m).getByRole("tab", { name: "Ambiente" })).first().click()
    await shot(m, "mestre")
    await panel(m).locator("button:has(svg.lucide-x)").first().click()
    await panel(m).waitFor({ state: "hidden" })
    const after = (await heard(m)).musica
    assert.equal(after.src, before.src)
    assert.ok(Math.abs(after.time - before.time - (after.now - before.now) / 1000) < 0.4, "janela fechada sem interrupção")
    // 4. O ajuste pessoal de A não muda a mesa e volta depois de recarregar.
    await open(a)
    await button(a, "Silenciar Música só para você").click()
    await button(a, "Silenciar Ambiente só para você").click()
    await until(a, (h) => h.musica && h.peak < 0.001, "A silenciou para si")
    assert.ok((await heard(b)).peak > 0.001)
    await shot(a, "jogador")
    await a.reload()
    await ready(a)
    await a.getByLabel("Selecionar", { exact: true }).click()
    await until(a, (h) => h.musica && h.ambiente && h.peak < 0.001, "A continua mudo após recarregar")
    await sync("recarga")
    await open(a)
    await button(a, "Silenciar Música só para você").click()
    await button(a, "Silenciar Ambiente só para você").click()
    await until(a, both, "A volta a ouvir")
    // 5. Biblioteca da campanha e efeito pontual. O jogador não recebe o nome da faixa enviada.
    await open(m)
    const pick = (name) => panel(m).getByText(name, { exact: true }).last().click()
    await pick("Da campanha")
    await panel(m).locator("input[type=file]").setInputFiles({ name: "Traição do barão.wav", mimeType: "audio/wav", buffer: tone(20, 220) })
    await button(m, "Tocar Traição do barão em Música").click()
    await panel(a).getByText("Faixa escolhida pelo mestre").waitFor()
    assert.equal(await a.getByText("Traição do barão").count(), 0)
    await until(a, both, "A ouve a faixa da campanha")
    await shot(m, "campanha")
    await pick("Efeitos")
    await panel(m).locator("input[type=file]").setInputFiles({ name: "Trovão.wav", mimeType: "audio/wav", buffer: tone(1, 90) })
    const counts = await Promise.all(pages.map(async (page) => (await heard(page)).effects))
    await button(m, "Disparar Trovão").click()
    await Promise.all(pages.map((page, i) => until(page, (h) => h.effects === counts[i] + 1, `efeito em ${i}`)))
    await shot(m, "efeitos")
    // 6. Som e Preparação se sobrepõem. A troca usa só cliques reais, nos dois sentidos: nada de teclado em botão coberto.
    await button(m, "Preparação").click()
    const preparation = m.locator("[data-glass-window]").filter({ hasText: /^Preparação ·/ })
    await preparation.waitFor()
    const pause = button(m, "Pausar Música"),
        area = preparation.getByText("Visão geral", { exact: true }).first(),
        toPreparation = panel(m).getByRole("button", { name: /^Mostrar · Preparação ·/ }),
        size = m.viewportSize()
    const swap = async (control, front, covered) => {
        await visible(control)
        await control.click()
        await m.waitForTimeout(400)
        await visible(front)
        assert.ok(!covered || !(await reachable(covered)))
        assert.ok(await preparation.isVisible(), "a Preparação continua aberta")
    }
    // No celular o botão Preparação do cabeçalho fica dentro de Mais.
    for (const [name, viewport] of [["computador", size], ["celular", { width: 390, height: 844 }]]) {
        await m.setViewportSize(viewport)
        await m.waitForTimeout(600)
        report[`Preparação cobre o som (${name})`] = !(await reachable(pause))
        await shot(m, `som-atras-${name}`)
        await swap(button(m, "Mostrar · Som da mesa"), pause)
        report[`Som cobre a Preparação e o botão dela (${name})`] = !(await reachable(area)) && !((await button(m, "Preparação").count()) && (await reachable(button(m, "Preparação"))))
        await shot(m, `som-a-frente-${name}`)
        await swap(toPreparation, area, pause)
    }
    assert.ok(report["Preparação cobre o som (computador)"] && report["Preparação cobre o som (celular)"])
    assert.ok(report["Som cobre a Preparação e o botão dela (celular)"])
    // Minimizada no celular, a Preparação também volta com um clique.
    await preparation.locator("button:has(svg.lucide-minus)").first().click()
    await preparation.waitFor({ state: "hidden" })
    await swap(toPreparation, area, pause)
    await swap(button(m, "Mostrar · Som da mesa"), pause)
    // Pelo teclado, o foco segue para a janela que o atalho trouxe, e o Tab continua nela.
    const focused = (win) => win.evaluate((el) => el.contains(document.activeElement))
    const byKeyboard = async (from, control, win) => {
        await from.focus()
        const reached = () => control.evaluate((el) => el === document.activeElement)
        for (let i = 0; i < 40 && !(await reached()); i++) await m.keyboard.press("Tab")
        assert.ok(await reached(), "o Tab chega ao atalho")
        await m.keyboard.press("Enter")
        await m.waitForTimeout(400)
        assert.ok(await win.locator("[data-window-title]").evaluate((el) => el === document.activeElement), "o foco vai para o título")
        await shot(m, "foco-na-preparacao")
        await m.keyboard.press("Tab")
        assert.ok(await focused(win), "o Tab continua na janela")
    }
    await byKeyboard(pause, toPreparation, preparation)
    // Três janelas: o atalho anuncia o editor de mapa, que fica por cima da Preparação, e é ele que aparece.
    await preparation.getByText("Mapas", { exact: true }).first().click()
    await preparation.getByRole("button", { name: "Editar", exact: true }).first().click()
    const editor = m.locator("[data-glass-window]").filter({ hasText: /^Mapa ·/ }),
        toEditor = panel(m).getByRole("button", { name: /^Mostrar · Mapa ·/ })
    await editor.locator('canvas[aria-label="Mapa"]').waitFor()
    await m.waitForTimeout(600)
    await swap(button(m, "Mostrar · Som da mesa"), pause)
    assert.equal(await toPreparation.count(), 0)
    await shot(m, "som-a-frente-mapa")
    await swap(toEditor, button(editor, "Ajustar à tela"), pause)
    await swap(button(m, "Mostrar · Som da mesa"), pause)
    await swap(toEditor, button(editor, "Ajustar à tela"), pause)
    await editor.locator("button:has(svg.lucide-x)").first().click()
    await editor.waitFor({ state: "hidden" })
    await preparation.getByText("Visão geral", { exact: true }).first().click()
    await swap(button(m, "Mostrar · Som da mesa"), pause)
    // Com a lista inteira rolada, a volta continua à mão.
    await pick("Acervo")
    await panel(m).getByRole("button", { name: /^Tocar .+ em (Música|Ambiente)$/ }).last().scrollIntoViewIfNeeded()
    await visible(toPreparation)
    await shot(m, "som-a-frente-acervo")
    await pick("Efeitos")
    await m.setViewportSize(size)
    await m.waitForTimeout(600)
    // O clique chega ao controle, e não à janela de baixo.
    await pause.click()
    await until(a, (h) => !h.musica && h.ambiente, "pausa com as duas janelas abertas")
    await button(m, "Retomar Música").click()
    await until(a, both, "retomada com as duas janelas abertas")
    await swap(toPreparation, area)
    await preparation.locator("button:has(svg.lucide-x)").first().click()
    await preparation.waitFor({ state: "hidden" })
    // 7. Queda real da sala em B, com o ambiente pausado e a música em repetição.
    await button(m, "Pausar Ambiente").click()
    await until(b, (h) => h.musica && !h.ambiente, "ambiente pausado em B")
    await b.waitForTimeout(2500)
    const fallen = await decks(b)
    assert.ok(admissions > 0, "a entrada na sala é contada")
    assert.ok(fallen.ambiente.paused && fallen.ambiente.time > 1 && !fallen.musica.paused && fallen.musica.loop)
    // O corte de rede do Playwright prende o WebSocket em CLOSING: feche a conexão de fato e só então corte a rede.
    await b.evaluate(() => {
        window.labCut = true
        return Promise.all(
            window.labSockets
                .filter((socket) => socket.readyState === WebSocket.OPEN)
                .map((socket) => new Promise((resolve) => (socket.addEventListener("close", resolve), socket.close()))),
        )
    })
    await b.context().setOffline(true)
    await b.getByText(/Reconectando à mesa…/).first().waitFor()
    assert.ok(await b.evaluate((n) => window.labSockets.slice(0, n).every((socket) => socket.readyState === WebSocket.CLOSED), fallen.sockets))
    assert.ok(await b.evaluate(() => window.labSockets.every((socket) => socket.readyState !== WebSocket.OPEN)))
    // O app já pode ter pedido a volta antes do corte; daqui em diante, nenhuma admissão passa.
    const joined = admissions
    // A faixa de 20 s dá a volta sem rede; só então o mestre muda o volume e dispara um efeito que B perde.
    await b.waitForFunction((time) => window.labAudio.slice(-4).slice(0, 2).some((el) => !el.paused && el.currentTime < time), fallen.musica.time, { timeout: 25000 })
    for (let i = 0; i < 5; i++) await slider.press("ArrowRight")
    const fired = (await decks(a)).effects
    await button(m, "Disparar Trovão").click()
    await until(a, (h) => h.effects === fired + 1, "efeito em A durante a queda de B")
    const volume = Number(await slider.getAttribute("aria-valuenow"))
    const offline = await decks(b)
    assert.notEqual(offline.musica.volume, volume)
    assert.equal(offline.effects, fallen.effects)
    assert.equal(admissions, joined)
    assert.ok(await b.evaluate(() => window.labLost > 0), "B perdeu os avisos da queda")
    await b.evaluate(() => (window.labCut = false))
    await b.context().setOffline(false)
    await b.waitForFunction(() => window.labSockets.some((socket) => socket.readyState === WebSocket.OPEN))
    await ready(b)
    await b.waitForFunction((v) => Math.round(window.labSources.get(window.labAudio.slice(-4).slice(0, 2).find((el) => !el.paused)).labTo.labTo.gain.value * 100) === v, volume)
    await b.waitForTimeout(2500)
    const recovered = await decks(b),
        master = await decks(m)
    assert.ok(recovered.sockets > fallen.sockets && admissions > joined, "a sala readmitiu B")
    assert.ok(recovered.ambiente.paused, "o canal pausado não retomou")
    assert.equal(recovered.ambiente.src, fallen.ambiente.src)
    assert.equal(recovered.ambiente.volume, fallen.ambiente.volume)
    for (const other of [fallen, master]) assert.ok(Math.abs(recovered.ambiente.time - other.ambiente.time) < 0.3, "posição da pausa preservada")
    assert.equal(recovered.musica.src, fallen.musica.src)
    assert.ok(!recovered.musica.paused && recovered.musica.loop)
    const length = recovered.musica.duration,
        apart = (x, y) => {
            const gap = Math.abs(x.time - y.time - (x.now - y.now) / 1000) % length
            return Math.min(gap, length - gap)
        }
    assert.ok(apart(recovered.musica, fallen.musica) < 0.4 && apart(recovered.musica, master.musica) < 1.5, "a repetição avançou sem saltos")
    assert.equal(recovered.effects, fallen.effects)
    Object.assign(report, {
        "Queda da sala: tempo até a nova leitura (s)": +((recovered.musica.now - fallen.musica.now) / 1000).toFixed(1),
        "Queda da sala: variação da posição pausada (ms)": Math.round(Math.abs(recovered.ambiente.time - fallen.ambiente.time) * 1000),
        "Queda da sala: desvio da música em repetição (ms)": Math.round(apart(recovered.musica, fallen.musica) * 1000),
        "Queda da sala: volume da música antes e depois (%)": `${fallen.musica.volume} → ${recovered.musica.volume}`,
        "Queda da sala: volume do ambiente antes e depois (%)": `${fallen.ambiente.volume} → ${recovered.ambiente.volume}`,
        "Queda da sala: efeitos repetidos": recovered.effects - fallen.effects,
    })
    await button(m, "Retomar Ambiente").click()
    await until(b, both, "ambiente retomado em B")
    await b.reload()
    await ready(b)
    await b.getByLabel("Selecionar", { exact: true }).click()
    const back = await until(b, both, "B volta após recarregar")
    assert.equal(back.effects, 0)
    await sync("reconexão", ["musica", "ambiente"])
    // 8. Tocando sem mudanças, o som não troca mensagens na sala.
    frames.length = 0
    await m.waitForTimeout(5000)
    report["mensagens de som em 5 s tocando"] = frames.filter((f) => f.sound).length
    assert.equal(report["mensagens de som em 5 s tocando"], 0)
    // 9. Troca de cena: a sala é outra e o som continua do ponto em que estava.
    const scene = await command("/scenes", { name: "Cripta", mapId, mapVersionId })
    const previous = (await heard(a)).ambiente
    const { data: table } = await (await m.request.get(base + "/table")).json()
    await command(`/scenes/${scene.id}/activate`, {}, 1, table.version)
    await a.getByText("Na mesa: Cripta").waitFor()
    await ready(a)
    const moved = (await heard(a)).ambiente
    assert.equal(moved.src, previous.src)
    assert.ok(Math.abs(moved.time - previous.time - (moved.now - previous.now) / 1000) < 0.4, "troca de cena sem interrupção")
    await button(m, "Pausar Ambiente").click()
    await until(a, (h) => h.musica && !h.ambiente, "comando na sala nova")
    // 10. Segunda aba do mesmo jogador: só uma toca, e ela pode assumir.
    const second = await a.context().newPage()
    await second.addInitScript(probe)
    await second.goto(route)
    await ready(second)
    await second.getByRole("button", { name: /^Som/ }).click()
    await second.getByText("O som desta mesa está tocando em outra aba.").waitFor()
    assert.equal((await heard(second)).musica, null)
    await shot(second, "outra-aba")
    await button(second, "Ouvir nesta aba").click()
    await until(second, (h) => h.musica && h.peak > 0.001, "segunda aba assume")
    await until(a, (h) => !h.musica, "primeira aba se cala")
    await second.close()
    await until(a, (h) => h.musica, "primeira aba volta")
    // 11. A mesma conta em dois aparelhos: A na sala e o celular dela só com o aviso Pusher (SSE no laboratório).
    const device = await a.context().browser().newContext({ storageState: await a.context().storageState(), viewport: { width: 390, height: 844 } })
    await device.routeWebSocket(/.*/, (socket) => socket.close())
    const phone = await device.newPage()
    await phone.addInitScript(probe)
    await phone.goto(route)
    await more(phone)
    await phone.getByRole("button", { name: /^Som/ }).click()
    await until(phone, (h) => h.musica && h.peak > 0.001, "celular sem sala ouve")
    assert.equal((await phone.evaluate(() => window.labSockets.filter((socket) => socket.readyState === WebSocket.OPEN).length)), 0)
    const heardBefore = [await decks(a), await decks(phone)].map((d) => d.effects)
    await button(m, "Disparar Trovão").click()
    await Promise.all([a, phone].map((page, i) => until(page, (h) => h.effects === heardBefore[i] + 1, `efeito no aparelho ${i}`)))
    await button(m, "Pausar Música").click()
    await Promise.all([a, phone].map((page, i) => until(page, (h) => !h.musica, `pausa no aparelho ${i}`)))
    // A recebe pela sala e pelo aviso: o ID impede repetir.
    assert.deepEqual([await decks(a), await decks(phone)].map((d) => d.effects), heardBefore.map((n) => n + 1))
    await button(m, "Retomar Música").click()
    await until(phone, (h) => h.musica, "retomada no celular")
    await device.close()
    // 12. Lobby cala; voltar à mesa retoma. Tela estreita.
    await b.getByText("Voltar ao lobby").click()
    await b.getByText("Entrar na mesa").waitFor()
    const lobby = await b.evaluate(() => window.labAudio.filter((el) => !el.paused).length)
    assert.equal(lobby, 0)
    await b.setViewportSize({ width: 390, height: 844 })
    await b.getByText("Entrar na mesa").click()
    await ready(b)
    await more(b)
    await open(b)
    await b.waitForTimeout(600)
    await shot(b, "celular")
    report["maior mensagem da sala (caracteres)"] = Math.max(0, ...frames.map((f) => (f.sound ? f.size : 0)))
    assert.deepEqual(errors, [])
    fs.writeFileSync(`${out}/medidas.json`, JSON.stringify(report, null, 2) + "\n")
    console.log(report)
}
