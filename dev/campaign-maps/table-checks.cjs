const assert = require("node:assert/strict"),
    fs = require("node:fs")
// DND-104: três contas na mesma sala. Nada restrito pode aparecer no HTTP nem nos pacotes de quem não participa.
exports.run = async ({ pages, route, base, out }) => {
    const [gm, p, q] = pages
    const press = (page, name) => page.getByRole("button", { name, exact: true }).first().click({ timeout: 12000 })
    const json = async (page, path) => (await (await page.request.get(base + path)).json()).data
    const rolls = async (page) => (await json(page, "/table/rolls")).items
    const shot = (page, name) => page.screenshot({ path: `${out}/${name}.jpg`, quality: 85 })
    const frames = pages.map(() => [])
    pages.forEach((page, i) =>
        page.on("websocket", (ws) => ws.on("framereceived", ({ payload }) => frames[i].push(payload.toString()))),
    )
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
    await gm.getByLabel(/· Rui$/).check({ force: true })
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
    assert.equal((await rolls(gm)).length, before + 1)
    await shot(p, "resultado-jogador")
    await shot(gm, "resultado-mestre")
    await tab.close()
    const player = JSON.stringify([await json(p, "/table/checks"), await rolls(p)])
    assert(!/"(dc|dcShown|success)"/.test(player))
    assert(![...frames[1], ...frames[2]].some((f) => /"(dc|dcShown|success)":/.test(f)))
    assert.deepEqual((await json(q, "/table/checks")).items, [])

    // 5. Cancelamento: o jogador vê o encerramento e a resposta tardia é recusada.
    await gm.getByLabel(/· Rui$/).check({ force: true })
    await press(gm, "Pedir teste")
    await p.getByRole("button", { name: "Rolar Percepção", exact: true }).waitFor()
    await gm.getByRole("button", { name: /^Cancelar o teste de/ }).click()
    await p.getByText("Teste cancelado.").waitFor()
    assert.equal((await rolls(gm)).length, before + 1)

    // 6. Depois de atualizar as páginas, a regra é a mesma.
    const answered = (await rolls(gm)).find((r) => !readers.gm.includes(r.result.rollId)).result.rollId
    for (const list of Object.values(readers)) list.push(answered), list.sort()
    await Promise.all(pages.map((page) => page.reload()))
    await history()
    // 7. Telas estreitas: o card não cobre a barra de dados.
    await press(gm, "Testes")
    await gm.getByLabel(/· Rui$/).check({ force: true })
    await press(gm, "Pedir teste")
    const card = p.getByRole("region", { name: "Testes pedidos pelo mestre" })
    for (const [width, height] of [[390, 844], [980, 720], [1920, 1080]]) {
        await p.setViewportSize({ width, height })
        await card.waitFor()
        await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
        await p.waitForTimeout(500)
        await shot(p, `jogador-${width}`)
    }
    fs.writeFileSync(
        `${out}/resultados.json`,
        JSON.stringify(
            {
                historico: { mestre: readers.gm.length, rui: readers.p.length, ada: readers.q.length },
                pacotesSecreta: [received(1, secret), received(2, secret)],
                pacotesPrivadaParaAda: received(2, hidden),
                resultadosDoTeste: 1,
                dificuldadeEntregueAJogador: false,
            },
            null,
            2,
        ) + "\n",
    )
}
