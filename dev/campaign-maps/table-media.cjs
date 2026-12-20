const assert = require("node:assert/strict")
const out = "docs/campaigns/dnd-98"
const click = (page, name) => page.getByText(name, { exact: true }).first().click()
const shot = (page, name) => page.screenshot({ path: `${out}/integrada-${name}.jpg`, animations: "disabled" })
exports.run = async ({ pages, route, base }) => {
    const [m, a, b] = pages
    const data = async (page, path) => {
        const r = await page.request.get(base + path)
        assert.equal(r.status(), 200, path)
        return (await r.json()).data
    }
    const enter = async (page) => {
        page.setDefaultTimeout(7000)
        await page.goto(route)
        await page
            .getByText(/Roda: zoom/)
            .last()
            .waitFor()
        await page.getByText("Reconectando à mesa…", { exact: true }).waitFor({ state: "hidden" })
    }
    try {
        await Promise.all(pages.map(enter))
        await m.getByLabel("Medir", { exact: true }).click()
        assert.equal(await m.getByLabel("Medir", { exact: true }).getAttribute("aria-pressed"), "true")
        await click(m, "Biblioteca")
        const [card] = await data(a, "/characters")
        const png = await (await a.request.get(new URL(card.photo, route).href)).body()
        const upload = (name, mimeType, buffer) =>
            m.locator('input[type=file][accept*="application/pdf"]').setInputFiles({ name, mimeType, buffer })
        await upload("Corvo.png", "image/png", png)
        await click(m, "Posicionar na mesa")
        const box = await m.locator("canvas").first().boundingBox()
        await m.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
        await m.waitForFunction(
            async (url) => (await (await fetch(url)).json()).data?.items.some((t) => t.name === "Corvo.png"),
            base + "/table/tokens",
            { polling: 350 },
        )
        await shot(m, "posicao")
        await click(a, "Biblioteca")
        await click(a, `Retrato · ${card.name}`)
        await a.getByRole("checkbox", { name: "Retrato atual" }).press("Space")
        await a.getByText(/Referências: 1\/6/).waitFor()
        await click(a, "Gerar imagem")
        await a.getByText("Usar esta imagem").waitFor()
        await shot(a, "comparacao")
        await click(a, "Usar esta imagem")
        await a.getByText("Usar esta imagem").waitFor({ state: "hidden" })
        const [updated] = await data(a, "/characters")
        assert.notEqual(updated.photo, card.photo)
        await a.goto(route.split("?")[0])
        const portrait = a.locator(`img[src="${updated.photo}"]`).first()
        await portrait.scrollIntoViewIfNeeded()
        await portrait.evaluate(img => img.decode())
        await portrait.evaluate(async img => {
            img.scrollIntoView({block:'center',behavior:'instant'})
            await Promise.allSettled(document.getAnimations().filter(animation => animation.effect.getTiming().iterations === 1).map(animation => animation.finished))
        })
        await portrait.click()
        await a.locator(`img[src="${updated.photo}"]`).last().evaluate(img => img.decode())
        await a.getByText('Imagem de Lia de Ferro',{exact:true}).last().waitFor()
        await shot(a, "lobby")
        await a.keyboard.press('Escape')
        await click(a, "Alterar retrato")
        await a.locator("article button").filter({ hasText: "Arte " }).first().click()
        await a.getByText('Usar esta imagem').scrollIntoViewIfNeeded()
        await shot(a,'reuso')
        await click(a, "Usar esta imagem")
        await a.getByText("Usar esta imagem").waitFor({ state: "hidden" })
        assert.equal((await data(a, "/characters"))[0].revision, updated.revision + 1)
        await enter(a)
        await shot(m,'canvas')
        await click(m, "Biblioteca")
        const letter = await m.context().newPage()
        await letter.setContent(
            '<style>body{padding:4rem;font:30px Georgia;color:#543019}</style><h1>A torre de sal</h1><p>Para Rui, em segredo.</p><h1 style="break-before:page">A passagem</h1><p>Ao cair da noite, siga o corvo até a torre de sal. A terceira pedra esconde a chave.</p>',
        )
        await upload("Carta.pdf", "application/pdf", await letter.pdf({ format: "A5" }))
        await letter.close()
        await click(m, "Apresentar")
        await click(m, "Selecionar jogadores")
        await m.locator("label").filter({ hasText: "Rui" }).click()
        await click(m, "Confirmar e apresentar")
        await click(a, "Próxima")
        const text = a.getByText(/2 \/ 2/)
        await text.waitFor()
        const [doc] = (await data(a, "/media/shares")).items
        assert.equal((await b.request.get(`${base}/media/${doc.id}/file`)).status(), 404)
        await click(b, "Biblioteca")
        await click(b, "Compartilhados")
        await b.getByText("Nenhum material encontrado.").waitFor()
        await Promise.all(pages.map((page, i) => shot(page, ["mestre", "exclusiva-a", "sem-acesso-b"][i])))
        await click(m, "Compartilhados")
        await m.locator("article button").filter({ hasText: "Carta.pdf" }).click()
        await click(m, "Gerenciar acesso")
        m.once("dialog", (dialog) => dialog.accept())
        assert.equal(await text.count(), 1)
        await click(m, "Revogar de todos")
        await text.waitFor({ state: "hidden" })
        await shot(a, "revogada")
        await enter(a)
        await click(a, "Biblioteca")
        await click(a, "Compartilhados")
        await a.getByText("Nenhum material encontrado.").waitFor()
        assert.equal((await a.request.get(`${base}/media/${doc.id}/file`)).status(), 404)
        await shot(a, "reentrada")
    } catch (error) {
        for (const p of pages) console.log((await p.locator("body").innerText()).slice(-600))
        throw error
    }
}
