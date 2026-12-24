import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, expect, it } from "vitest"
import { withLongResponse } from "@/lib/ai/long-response"

/** Servidor local: segura o cabeçalho e, depois, o corpo até o teste soltar. */
let server: Server, url: string, free: () => void
beforeAll(async () => {
    server = createServer((_, response) => {
        free = () => {
            response.write("a")
            free = () => response.end("b")
        }
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => {
    server.closeAllConnections()
    server.close()
})

it("a espera vale para o cabeçalho e para o corpo, só dentro da chamada", async () => {
    // Um limite curto prova que a opção chega ao fetch: o padrão do Node (300 s) esperaria.
    await expect(withLongResponse(1, () => fetch(url))).rejects.toMatchObject({ cause: { code: "UND_ERR_HEADERS_TIMEOUT" } })
    const body = withLongResponse(1500, async () => {
        const sent = fetch(url)
        await expect.poll(() => typeof free).toBe("function")
        setTimeout(() => free(), 50)
        return (await sent).text()
    })
    await expect(body).rejects.toMatchObject({ cause: { code: "UND_ERR_BODY_TIMEOUT" } })
})
it("chamadas de fora seguem com o limite do Node, mesmo durante uma longa", async () => {
    const outside = fetch(url)
    await expect(withLongResponse(1, () => fetch(url))).rejects.toMatchObject({ cause: { code: "UND_ERR_HEADERS_TIMEOUT" } })
    const race = await Promise.race([outside.then(() => "respondeu", () => "caiu"), new Promise((resolve) => setTimeout(resolve, 1500, "esperando"))])
    expect(race).toBe("esperando")
    server.closeAllConnections()
    await outside.catch(() => {})
})
