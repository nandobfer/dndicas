// Som da mesa em três navegadores. LAB_SOUND_DIR aponta para a pasta com os 27 MP3 do acervo.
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
    // Só os elementos ligados ao grafo do som: a página cria outros, como os dos dados.
    const source = AudioContext.prototype.createMediaElementSource
    AudioContext.prototype.createMediaElementSource = function (el) {
        window.labAudio.push(el)
        return source.call(this, el)
    }
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (to, ...rest) {
        if (to instanceof AudioDestinationNode) {
            const meter = this.context.createAnalyser()
            connect.call(this, meter)
            window.labMeters.push(meter)
        }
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

exports.run = async ({ pages, route, base, command, mapId, mapVersionId }) => {
    fs.mkdirSync(out, { recursive: true })
    const [m, a, b] = pages,
        report = {},
        frames = [],
        errors = []
    const shot = (page, name) => page.screenshot({ path: `${out}/${name}.jpg`, quality: 80, animations: "disabled" })
    const ready = async (page) => {
        await page.locator('canvas[aria-label="Mapa"][aria-busy="false"]').last().waitFor()
        await page.getByText("Reconectando à mesa…", { exact: true }).waitFor({ state: "hidden" })
    }
    const panel = (page) => page.locator("[data-glass-window]").filter({ hasText: "Som da mesa" })
    const button = (page, name) => page.getByRole("button", { name, exact: true })
    const open = async (page) => {
        await page.getByRole("button", { name: /^Som/ }).click()
        await panel(page).waitFor()
    }
    const visible = async (locator) =>
        assert.ok(
            await locator.evaluate((el) => {
                const r = el.getBoundingClientRect(),
                    top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
                return !!top && (el.contains(top) || top.contains(el))
            }),
        )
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
    await panel(m).getByText("27 faixas").waitFor({ state: "hidden" })
    await shot(m, "acervo-busca")
    // Os dois canais do mestre continuam à vista com o acervo inteiro rolado até o fim.
    await panel(m).getByLabel("Buscar no acervo").fill("")
    await panel(m).getByText("27 faixas").waitFor()
    await panel(m).getByRole("button", { name: /^Tocar .+ em (Música|Ambiente)$/ }).last().scrollIntoViewIfNeeded()
    for (const label of ["Música", "Ambiente"]) await visible(panel(m).getByRole("slider", { name: `Volume da mesa: ${label}` }))
    await shot(m, "acervo-rolado")
    await panel(m).getByLabel("Buscar no acervo").fill("ruinas")
    await panel(m).getByText("27 faixas").waitFor({ state: "hidden" })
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
    // 6. Reconexão: volta na posição atual e o efeito antigo não repete.
    await b.context().setOffline(true)
    await b.waitForTimeout(2500)
    await b.context().setOffline(false)
    await ready(b)
    assert.equal((await heard(b)).effects, counts[2] + 1)
    await b.reload()
    await ready(b)
    await b.getByLabel("Selecionar", { exact: true }).click()
    const back = await until(b, both, "B volta após recarregar")
    assert.equal(back.effects, 0)
    await sync("reconexão", ["musica", "ambiente"])
    // 7. Tocando sem mudanças, o som não troca mensagens na sala.
    frames.length = 0
    await m.waitForTimeout(5000)
    report["mensagens de som em 5 s tocando"] = frames.filter((f) => f.sound).length
    assert.equal(report["mensagens de som em 5 s tocando"], 0)
    // 8. Troca de cena: a sala é outra e o som continua do ponto em que estava.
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
    // 9. Segunda aba do mesmo jogador: só uma toca, e ela pode assumir.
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
    // 10. Lobby cala; voltar à mesa retoma. Tela estreita.
    await b.getByText("Voltar ao lobby").click()
    await b.getByText("Entrar na mesa").waitFor()
    const lobby = await b.evaluate(() => window.labAudio.filter((el) => !el.paused).length)
    assert.equal(lobby, 0)
    await b.setViewportSize({ width: 390, height: 844 })
    await b.getByText("Entrar na mesa").click()
    await ready(b)
    await open(b)
    await b.waitForTimeout(600)
    await shot(b, "celular")
    report["maior mensagem da sala (caracteres)"] = Math.max(0, ...frames.map((f) => (f.sound ? f.size : 0)))
    assert.deepEqual(errors, [])
    fs.writeFileSync(`${out}/medidas.json`, JSON.stringify(report, null, 2) + "\n")
    console.log(report)
}
