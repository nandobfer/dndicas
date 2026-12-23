const assert = require("node:assert/strict"),
    fs = require("node:fs")
// DND-104: três contas na mesma sala. Nada restrito pode aparecer no HTTP nem nos pacotes de quem não participa.
/** Ada também tem ficha, para responder junto com Rui. */
exports.seed = async (app, campaignId) => {
    // O bônus vem da ficha: sem nível e Sabedoria o servidor recusaria a resposta.
    await app.Characters.collection.updateOne({ campaignId }, { $set: { "sheet.level": 1, "sheet.wisdom": 12 } })
    const member = await app.MemberModel.findOne({ campaignId, userId: "q" })
    await app.Characters.collection.insertOne({
        campaignId,
        memberId: String(member._id),
        operation: crypto.randomUUID(),
        createdBy: "u",
        revision: 1,
        active: true,
        sheet: { name: "Bruma", level: 1, dexterity: 10, wisdom: 14 },
        items: [],
    })
}
exports.run = async ({ pages, route, base, out }) => {
    const [gm, p, q] = pages
    const press = (page, name) => page.getByRole("button", { name, exact: true }).first().click({ timeout: 12000 })
    const json = async (page, path) => (await (await page.request.get(base + path)).json()).data
    const rolls = async (page) => (await json(page, "/table/rolls")).items
    const shot = (page, name) => page.screenshot({ path: `${out}/${name}.jpg`, quality: 85 })
    const frames = pages.map(() => [])
    const listen = (page, i) => page.on("websocket", (ws) => ws.on("framereceived", ({ payload }) => frames[i].push(payload.toString())))
    pages.forEach(listen)
    const status = async (page, path) => (await page.request.get(base + path)).status()
    const destination = (page, name) => page.getByRole("group", { name: "Quem vê a rolagem" }).getByRole("button", { name, exact: true }).click()
    const roll = (page) => page.getByRole("button", { name: "Rolar Percepção", exact: true })
    /** O checkbox nativo fica escondido sob o desenho: marca pelo teclado, sem depender da posição da janela. */
    async function pick(name) {
        await gm.getByRole("tab", { name: "Novo teste" }).press("Enter")
        const box = gm.getByRole("checkbox", { name: new RegExp(`${name}$`) })
        await box.press("Space")
        assert(await box.isChecked(), "personagem marcado: " + name)
    }
    const received = (i, text) => frames[i].filter((f) => f.includes(text)).length
    const until = async (check, label) => {
        for (let i = 0; i < 100; i++) {
            if (await check()) return
            await new Promise((resolve) => setTimeout(resolve, 100))
        }
        throw Error("Tempo esgotado: " + label)
    }
    await Promise.all(pages.map((page) => page.goto(route)))
    await Promise.all(pages.map((page) => page.getByRole("button", { name: "Adicionar d20", exact: true }).waitFor({ timeout: 20000 })))

    // 1. Secreta do mestre, privada de Rui e pública de Ada.
    await press(gm, "Adicionar d20")
    await press(gm, "Secreta")
    await shot(gm, "destino-secreta")
    await press(gm, "Jogar em segredo")
    await until(async () => (await rolls(gm)).length === 1, "secreta gravada")
    const secret = (await rolls(gm))[0].result.rollId
    await press(p, "Adicionar d8")
    await press(p, "Só o mestre")
    await shot(p, "destino-privada")
    await press(p, "Jogar só para o mestre")
    await until(async () => (await rolls(p)).length === 1, "privada gravada")
    const hidden = (await rolls(p))[0].result.rollId
    await press(q, "Adicionar d6")
    await press(q, "Jogar")
    await until(async () => (await rolls(q)).length === 1, "pública gravada")
    const open = (await rolls(q))[0].result.rollId
    // A posição é a de cada leitor: a primeira que Ada lê é a 1, embora a mesa já tenha três.
    const positions = await Promise.all(pages.map(async (page) => (await rolls(page)).find((r) => r.result.rollId === open).sequence))
    assert.deepEqual(positions, [3, 2, 1])
    await until(() => received(0, open) && received(1, open) && received(2, open), "pública entregue às três contas")
    const ids = async (page) => (await rolls(page)).map((r) => r.result.rollId).sort()
    const readers = { gm: [secret, hidden, open].sort(), p: [hidden, open].sort(), q: [open] }
    const history = async () => {
        assert.deepEqual(await ids(gm), readers.gm)
        assert.deepEqual(await ids(p), readers.p)
        assert.deepEqual(await ids(q), readers.q)
    }
    await history()
    assert.deepEqual([received(0, secret) > 0, received(1, secret), received(2, secret)], [true, 0, 0])
    assert.deepEqual([received(0, hidden) > 0, received(1, hidden) > 0, received(2, hidden)], [true, true, 0])
    await gm.getByText("Privada com Rui").first().waitFor()
    await shot(gm, "selos")

    // 2. Percepção para Rui, com dificuldade secreta e um valor fácil de procurar nos pacotes.
    await press(gm, "Testes")
    await pick("Rui")
    await gm.getByLabel("CD (opcional)").fill("73")
    await gm.getByLabel("Motivo (opcional)").fill("Algo se move no escuro")
    await shot(gm, "pedido-mestre")
    await press(gm, "Pedir teste")
    await p.getByRole("button", { name: "Rolar Percepção", exact: true }).waitFor({ timeout: 12000 })
    await shot(p, "pedido-jogador")
    assert.equal(received(2, "check-state"), 0)
    // 3. A reconexão mantém o pedido e ele não bloqueia a barra de dados.
    await p.reload()
    await p.getByRole("button", { name: "Rolar Percepção", exact: true }).waitFor({ timeout: 20000 })
    await press(p, "Adicionar d4")
    await press(p, "Limpar")
    // 4. Clique duplo e segunda aba: um só resultado.
    const tab = await p.context().newPage()
    await tab.goto(route)
    await tab.getByRole("button", { name: "Rolar Percepção", exact: true }).waitFor({ timeout: 20000 })
    const before = (await rolls(gm)).length
    await Promise.all([p, tab].map((page) => page.getByRole("button", { name: "Rolar Percepção", exact: true }).evaluate((b) => (b.click(), b.click()))))
    await until(async () => (await json(gm, "/table/checks")).items[0].targets[0].status === "done", "teste respondido")
    await gm.getByText("Falha", { exact: true }).waitFor()
    await new Promise((resolve) => setTimeout(resolve, 1500))
    const single = (await rolls(gm)).length - before
    assert.equal(single, 1)
    await shot(p, "resultado-jogador")
    await shot(gm, "resultado-mestre")
    await tab.close()
    const player = JSON.stringify([await json(p, "/table/checks"), await rolls(p)])
    assert(!/"(dc|dcShown|success)"/.test(player))
    assert(![...frames[1], ...frames[2]].some((f) => /"(dc|dcShown|success)":/.test(f)))
    assert.deepEqual((await json(q, "/table/checks")).items, [])

    // 5. Rui (duas abas) e Ada respondem ao mesmo tempo: um resultado para cada um, sem um saber do outro.
    const second = await p.context().newPage()
    listen(second, 1)
    await second.goto(route)
    await pick("Rui")
    await pick("Ada")
    await press(gm, "Pedir teste")
    await Promise.all([p, second, q].map((page) => roll(page).waitFor({ timeout: 20000 })))
    const count = (await rolls(gm)).length
    await Promise.all([p, second, q].map((page) => roll(page).evaluate((b) => (b.click(), b.click()))))
    const both = async () => (await json(gm, "/table/checks")).items[0].targets
    await until(async () => (await both()).every((t) => t.status === "done"), "os dois responderam")
    await new Promise((resolve) => setTimeout(resolve, 1500))
    const double = (await rolls(gm)).length - count
    assert.equal(double, 2)
    for (const page of [p, q]) assert.equal((await json(page, "/table/checks")).items[0].targets.length, 1)
    await shot(gm, "dois-respondentes")

    // 6. Rui perde a permissão com duas abas abertas e tenta reconectar enquanto o mestre rola em privado para ele.
    const revision = async () => (await json(q, "/table/tokens")).sequence
    const from = [frames[1].length, frames[2].length, await revision(), (await json(q, "/table/rolls")).items[0].sequence]
    global.labRevoked = new Set(["p"])
    const attempt = second.reload()
    await press(gm, "Adicionar d20")
    await destination(gm, "Privada")
    await gm.getByRole("combobox", { name: "Jogador que recebe a rolagem" }).click()
    await gm.getByRole("option", { name: "Rui" }).click()
    const total = (await rolls(gm)).length
    await press(gm, "Jogar só para Rui")
    await until(async () => (await rolls(gm)).length === total + 1, "privada gravada durante a revogação")
    const sent = (await rolls(gm))[0].result.rollId
    await attempt
    // Passa do intervalo de revalidação da sala (5 s) e das tentativas de reconexão das duas abas.
    await new Promise((resolve) => setTimeout(resolve, 9000))
    const leaked = [received(1, sent), received(2, sent)]
    assert.deepEqual(leaked, [0, 0])
    const denied = await Promise.all(["/table/rolls", "/table/checks"].map((path) => status(p, path)))
    assert.deepEqual(denied, [403, 403])
    // Nada que Ada recebe muda por causa da rolagem restrita: revisão da mesa, corte da entrada e última sequência.
    const moved = [(await revision()) - from[2], (await json(q, "/table/rolls")).items[0].sequence - from[3]]
    assert.deepEqual(moved, [0, 0])
    await shot(p, "acesso-revogado")
    global.labRevoked.clear()
    await Promise.all([p.reload(), second.reload()])
    await p.getByRole("button", { name: "Adicionar d20", exact: true }).waitFor({ timeout: 20000 })
    assert((await rolls(p)).some((r) => r.result.rollId === sent), "a privada volta ao histórico de quem recuperou o acesso")
    assert(!(await rolls(q)).some((r) => r.result.rollId === sent))
    await q.reload()
    await q.getByRole("button", { name: "Adicionar d20", exact: true }).waitFor({ timeout: 20000 })
    // A conexão antiga entrou antes da primeira rolagem (corte 0); a nova usa a última que Ada pode ler. Nenhum outro valor chega a ela.
    const cuts = () => frames[2].slice(from[1]).flatMap((f) => [...f.matchAll(/"diceSince":(\d+)/g)].map((m) => Number(m[1])))
    await until(() => cuts().at(-1) === from[3], "reentrada de Ada")
    assert(cuts().every((cut) => cut === 0 || cut === from[3]))
    await second.close()

    // 7. Teste às cegas antigo: 21 pedidos mais novos o tiram dos recentes, e a confirmação ainda volta numa página nova.
    const latest = async () => (await json(gm, "/table/checks")).items.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
    async function ask(blind) {
        const last = (await latest()).id
        await pick("Rui")
        if (blind) {
            await gm.getByLabel("CD (opcional)").fill("73")
            await gm.getByRole("form", { name: "Pedir teste" }).getByRole("button", { name: "Secreta", exact: true }).click()
        }
        await press(gm, "Pedir teste")
        await until(async () => (await latest()).id !== last, "pedido criado")
        return (await latest()).id
    }
    const old = await ask(true)
    for (let i = 0; i < 21; i++) {
        const id = await ask(false)
        // O pedido antigo também tem o botão: clicar antes de o novo aparecer na tela cancelaria o errado.
        const cancel = gm.getByRole("button", { name: /^Cancelar o teste de/ })
        await until(async () => (await cancel.count()) === 2, "pedido mais novo na tela")
        await cancel.first().click()
        await until(async () => (await latest()).targets[0].status === "cancelled", "pedido mais novo cancelado")
        await until(async () => (await cancel.count()) === 1, "cancelamento na tela")
        assert.equal((await latest()).id, id)
    }
    await p.reload()
    const confirmed = (page) => page.getByText("Resultado enviado ao mestre.")
    await roll(p).waitFor({ timeout: 20000 })
    await roll(p).click()
    await confirmed(p).waitFor({ timeout: 12000 })
    await p.reload()
    await confirmed(p).waitFor({ timeout: 20000 })
    const kept = (await json(p, "/table/checks")).items
    const newer = kept.filter((c) => c.createdAt > kept.find((k) => k.id === old).createdAt).length
    assert(newer >= 20, "o pedido às cegas saiu dos recentes")
    await shot(p, "cegas-recarregado")
    await until(async () => (await rolls(gm))[0].visibility === "secret", "às cegas gravada")
    const blinded = [(await rolls(gm))[0].result.rollId]
    // Uma aba cai, a outra fecha a confirmação antiga, e a que caiu volta sem recarregar a página.
    const offline = await p.context().newPage(),
        links = []
    let down = false,
        rejoined = 0
    await offline.routeWebSocket(/\/ws/, (socket) => {
        if (down) return void socket.close()
        rejoined++
        links.push(socket)
        socket.connectToServer()
    })
    await offline.goto(route)
    await confirmed(offline).waitFor({ timeout: 20000 })
    down = true
    for (const socket of links.splice(0)) await socket.close()
    await press(p, "Fechar Percepção")
    await until(async () => !(await json(p, "/table/checks")).items.some((c) => c.id === old), "confirmação antiga encerrada")
    await new Promise((resolve) => setTimeout(resolve, 1500))
    const stale = await confirmed(offline).count()
    assert.equal(stale, 1, "a aba sem conexão ainda mostra a confirmação")
    const entries = rejoined
    down = false
    await until(async () => (await confirmed(offline).count()) === 0, "confirmação retirada na reconexão")
    await offline.getByRole("button", { name: "Adicionar d20", exact: true }).waitFor({ timeout: 20000 })
    await new Promise((resolve) => setTimeout(resolve, 1500))
    const settledAfter = await confirmed(offline).count()
    assert.equal(settledAfter, 0)
    assert(rejoined > entries)
    await offline.close()
    // Duas abas fecham confirmações diferentes ao mesmo tempo: nenhuma volta.
    await ask(true)
    await roll(p).click()
    await confirmed(p).waitFor()
    await until(async () => (await rolls(gm))[0].result.rollId !== blinded[0], "segunda às cegas gravada")
    blinded.push((await rolls(gm))[0].result.rollId)
    await ask(true)
    await roll(p).click()
    await until(async () => (await confirmed(p).count()) === 2, "duas confirmações")
    blinded.push((await rolls(gm))[0].result.rollId)
    const twin = await p.context().newPage()
    listen(twin, 1)
    await twin.goto(route)
    await until(async () => (await confirmed(twin).count()) === 2, "duas confirmações na outra aba")
    const dismiss = (page) => page.getByRole("button", { name: "Fechar Percepção", exact: true })
    await Promise.all([dismiss(p).first().evaluate((x) => x.click()), dismiss(twin).last().evaluate((x) => x.click())])
    await until(async () => (await confirmed(p).count()) + (await confirmed(twin).count()) === 0, "fechadas nas duas abas")
    await Promise.all([p.reload(), twin.reload()])
    await Promise.all([p, twin].map((page) => page.getByRole("button", { name: "Adicionar d20", exact: true }).waitFor({ timeout: 20000 })))
    await new Promise((resolve) => setTimeout(resolve, 2000))
    const back = (await confirmed(p).count()) + (await confirmed(twin).count())
    assert.equal(back, 0)
    await twin.close()
    assert.deepEqual(blinded.map((id) => received(1, id)), [0, 0, 0])

    // 8. "Ver como" em outra aba do mestre: duas públicas com uma secreta no meio, sem salto na numeração.
    const watcher = await gm.context().newPage(),
        seenBy = []
    watcher.on("websocket", (ws) => ws.on("framereceived", ({ payload }) => seenBy.push(payload.toString())))
    await watcher.goto(route)
    await press(watcher, "Iluminação e visão")
    await press(watcher, "Ver como Rui")
    await watcher.getByRole("button", { name: /Voltar à visão do mestre/ }).waitFor({ timeout: 20000 })
    const mark = seenBy.length
    const throwDie = async (page, button, to) => {
        const last = (await rolls(gm))[0].result.rollId
        await press(page, "Adicionar d6")
        if (to) await destination(page, to)
        await press(page, button)
        await until(async () => (await rolls(gm))[0].result.rollId !== last, "rolagem durante Ver como")
        return (await rolls(gm))[0]
    }
    const first = await throwDie(q, "Jogar")
    const middle = await throwDie(gm, "Jogar em segredo", "Secreta")
    const third = await throwDie(q, "Jogar")
    const observed = (id) => seenBy.slice(mark).filter((f) => f.includes('"dice-result"') && f.includes(id))
    await until(() => observed(third.result.rollId).length, "pública entregue à perspectiva")
    const numbers = [first, third].map(({ result }) => Number(/"sequence":(\d+)/.exec(observed(result.rollId)[0])[1]))
    assert.equal(numbers[1] - numbers[0], 1)
    assert.equal(third.sequence - first.sequence, 2)
    const hiddenFromView = seenBy.slice(mark).filter((f) => f.includes(middle.result.rollId)).length
    assert.equal(hiddenFromView, 0)
    await shot(watcher, "ver-como")
    // Ao voltar, o mestre recupera a secreta com a própria contagem.
    await watcher.getByRole("button", { name: /Voltar à visão do mestre/ }).click()
    // A mesa remonta com a barra de dados recolhida.
    await press(watcher, "Abrir dados da mesa")
    await press(watcher, "Histórico de dados")
    await watcher.getByText("Secreta", { exact: true }).first().waitFor({ timeout: 12000 })
    await watcher.close()

    // 9. Cancelamento: o jogador vê o encerramento e nada é rolado.
    const settled = (await rolls(gm)).length
    await pick("Rui")
    await press(gm, "Pedir teste")
    await p.getByRole("button", { name: "Rolar Percepção", exact: true }).waitFor()
    await gm.getByRole("button", { name: /^Cancelar o teste de/ }).click()
    await p.getByText("Teste cancelado.").waitFor()
    assert.equal((await rolls(gm)).length, settled)

    // 10. Depois de atualizar as páginas, a regra é a mesma.
    const seen = await Promise.all(pages.map(ids))
    await Promise.all(pages.map((page) => page.reload()))
    await gm.getByRole("button", { name: "Adicionar d20", exact: true }).waitFor({ timeout: 20000 })
    assert.deepEqual(await Promise.all(pages.map(ids)), seen)
    const [all, rui, ada] = seen
    assert(all.includes(secret) && !rui.includes(secret) && !ada.includes(secret))
    assert(rui.includes(hidden) && !ada.includes(hidden))
    // 11. Telas estreitas: o card não cobre a barra de dados.
    await press(gm, "Testes")
    await pick("Rui")
    await press(gm, "Pedir teste")
    const card = p.getByRole("region", { name: "Testes pedidos pelo mestre" })
    for (const [width, height] of [[390, 844], [980, 720], [1920, 1080]]) {
        await p.setViewportSize({ width, height })
        await card.waitFor()
        await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
        await p.waitForTimeout(500)
        // Em tela estreita quem abre os dados é a barra de navegação.
        if (!(await p.getByRole("button", { name: "Adicionar d20", exact: true }).isVisible())) {
            await press(p, "Dados")
            await p.waitForTimeout(500)
        }
        const [a, b] = await Promise.all([card, p.getByRole("button", { name: "Adicionar d20", exact: true })].map((item) => item.boundingBox()))
        assert(a && b && (a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y), "card livre da barra em " + width)
        await shot(p, `jogador-${width}`)
    }
    // A varredura cobre tudo o que os jogadores receberam no ensaio, inclusive o teste às cegas com CD.
    const bodies = await Promise.all([p, q].flatMap((page) => ["/table/checks", "/table/rolls"].map(async (path) => JSON.stringify(await json(page, path)))))
    const hintsIn = (texts) => texts.filter((text) => /"(dc|dcShown|success)":/.test(text)).length
    const hints = hintsIn([...frames[1], ...frames[2], ...bodies])
    assert.equal(hints, 0)
    // Controle: a mesma busca encontra a CD no que o mestre recebeu.
    const control = hintsIn(frames[0])
    assert(control > 0)
    const report = {
        historico: { mestre: all.length, rui: rui.length, ada: ada.length },
        pacotesRecebidos: { rui: frames[1].length, ada: frames[2].length },
        posicaoDaPublica: { mestre: positions[0], rui: positions[1], ada: positions[2] },
        secretaDoMestre: { rui: received(1, secret), ada: received(2, secret) },
        privadaDeRui: { ada: received(2, hidden) },
        rolagensComCliqueDuploEDuasAbas: single,
        rolagensComDoisRespondentes: double,
        revogacao: { http: denied, pacotesDaPrivada: { rui: leaked[0], ada: leaked[1] }, avancoVistoPorAda: { revisao: moved[0], sequencia: moved[1] } },
        testeAsCegas: { pedidosMaisNovos: newer, confirmacoesDeVoltaAposFecharEmDuasAbas: back, naAbaSemConexao: { antesDeReconectar: stale, depois: settledAfter } },
        verComo: { avancoEntreAsPublicas: { perspectiva: numbers[1] - numbers[0], mestre: third.sequence - first.sequence }, pacotesDaSecreta: hiddenFromView },
        mensagensComDificuldadeOuSucesso: { jogadores: hints, mestre: control },
    }
    fs.writeFileSync(`${out}/resultados.json`, JSON.stringify(report, null, 2) + "\n")
}
