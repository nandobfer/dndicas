import { beforeEach, describe, expect, it, vi } from "vitest"
import { blockSize, RegionCache, type Block } from "@/features/campaigns/maps/region-cache"
import { Rank, TableResources } from "@/features/campaigns/engine/resources"
import type { MapRegion } from "@/features/vtt-engine/contracts"

const region = (col: number, row = 0): MapRegion => ({ col, row, x: col * 1024, y: row * 1024, width: 1024, height: 1024 })
const row = (count: number, from = 0) => Array.from({ length: count }, (_, i) => region(i + from))
/** Uma região inteira do nível 1. */
const one = 512 * 512 * 4

type Job = { level: number; region: MapRegion; image: Block & { close: ReturnType<typeof vi.fn> }; resolve: () => Promise<void>; reject: () => Promise<void> }
let jobs: Job[]
const done = vi.fn(),
    failed = vi.fn(),
    held = vi.fn()
const make = (blocks: number, concurrency = 2, wrong = false) =>
    new RegionCache<Block>({
        scope: new TableResources(() => ({ bytes: blocks * one, concurrency })).scope(Rank.seen),
        done,
        failed,
        held,
        load: (level, region) =>
            new Promise((resolve, reject) => {
                const { width, height } = blockSize(level, region),
                    image = { width: wrong ? width * 2 : width, height, close: vi.fn() }
                const flush = () => new Promise<void>((next) => setTimeout(next))
                jobs.push({ level, region, image, resolve: () => (resolve(image), flush()), reject: () => (reject(new Error("decode")), flush()) })
            }),
    })
beforeEach(() => {
    jobs = []
    vi.clearAllMocks()
})

describe("regiões guardadas", () => {
    it("guarda a borda parcial no tamanho exato, arredondado para cima", () => {
        expect(blockSize(2, { ...region(0), width: 1025, height: 3 })).toEqual({ width: 257, height: 1 })
    })
    it("reserva antes de decodificar, limita o que corre junto e não repete pedido", async () => {
        const cache = make(8)
        for (let i = 0; i < 5; i++) cache.want(1, row(4), 4)
        expect(jobs).toHaveLength(2)
        expect(cache.used).toBe(2 * one)
        await jobs[0].resolve()
        expect(done).toHaveBeenCalledOnce()
        expect(cache.get(1, region(0))).toBe(jobs[0].image)
        cache.want(1, row(4), 4)
        expect(jobs.map((j) => j.region.col)).toEqual([0, 1, 2])
    })
    it("nunca passa do orçamento, e a falta de espaço não é falha", async () => {
        const cache = make(3, 8)
        cache.want(1, row(5), 5)
        expect(jobs).toHaveLength(3)
        expect([3, 4].map((col) => cache.full(1, region(col)))).toEqual([true, true])
        for (const job of [...jobs]) await job.resolve()
        // Redesenhar não troca uma região visível por outra: a tela não fica alternando.
        for (let i = 0; i < 5; i++) cache.want(1, row(5), 5)
        expect(jobs).toHaveLength(3)
        expect(jobs.some((j) => j.image.close.mock.calls.length)).toBe(false)
        expect(Math.max(...held.mock.calls.map(([bytes]) => bytes))).toBe(3 * one)
        expect(failed).not.toHaveBeenCalled()
    })
    it("tira primeiro o que ninguém pede, do uso mais antigo", async () => {
        const cache = make(3, 3)
        cache.want(1, row(3), 3)
        for (const job of [...jobs]) await job.resolve()
        cache.want(1, row(1, 1), 1)
        cache.want(1, [region(1), region(7)], 2)
        expect([0, 1, 2].map((col) => !!cache.get(1, region(col)))).toEqual([false, true, true])
        expect(jobs[0].image.close).toHaveBeenCalledOnce()
        expect(cache.used).toBe(3 * one)
    })
    it("a volta cede lugar ao que entrou na tela, e nunca o contrário", async () => {
        const cache = make(2, 2)
        cache.want(1, [region(0), region(1)], 1)
        for (const job of [...jobs]) await job.resolve()
        cache.want(1, [region(0), region(1), region(2)], 1)
        expect(jobs).toHaveLength(2)
        cache.want(1, [region(0), region(2), region(1)], 2)
        expect(jobs.at(-1)!.region.col).toBe(2)
        expect(cache.get(1, region(1))).toBeUndefined()
    })
    it("fecha o que chega depois de deixar de ser pedido", async () => {
        const cache = make(8)
        cache.want(1, row(1), 1)
        cache.want(2, row(1), 1)
        await jobs[0].resolve()
        expect(jobs[0].image.close).toHaveBeenCalledOnce()
        expect(cache.get(1, region(0))).toBeUndefined()
        expect(cache.used).toBe(jobs[1] ? blockSize(2, region(0)).width ** 2 * 4 : 0)
    })
    it.each(["erro", "tamanho errado"])("%s de região que ninguém pede mais não encerra a fila", async (kind) => {
        const cache = make(8, 2, kind !== "erro")
        cache.want(1, row(1), 1)
        cache.want(0, [], 0)
        await (kind === "erro" ? jobs[0].reject() : jobs[0].resolve())
        expect(failed).not.toHaveBeenCalled()
        expect(done).toHaveBeenCalledOnce()
        expect(cache.used).toBe(0)
        cache.want(1, row(1), 1)
        expect(jobs).toHaveLength(2)
    })
    it.each(["erro ao decodificar", "tamanho ignorado pelo navegador"])("%s encerra a fila e avisa uma vez", async (kind) => {
        const cache = make(8, 2, kind.startsWith("tamanho"))
        cache.want(1, row(4), 4)
        await (kind.startsWith("tamanho") ? jobs[0].resolve() : jobs[0].reject())
        // Quem decide é o próximo pedido, que já traz a câmera atual.
        expect(failed).not.toHaveBeenCalled()
        cache.want(1, row(4), 4)
        await jobs[1].resolve()
        cache.want(1, row(4), 4)
        expect(failed).toHaveBeenCalledExactlyOnceWith(kind.startsWith("tamanho"))
        expect(jobs).toHaveLength(2)
        expect(jobs[1].image.close).toHaveBeenCalledOnce()
        expect(cache.used).toBe(0)
    })
    it("fechar solta tudo, inclusive o que ainda estava sendo decodificado", async () => {
        const cache = make(8)
        cache.want(1, row(2), 2)
        await jobs[0].resolve()
        cache.close()
        await jobs[1].resolve()
        expect(jobs.every((j) => j.image.close.mock.calls.length === 1)).toBe(true)
        expect(cache.used).toBe(0)
        expect(failed).not.toHaveBeenCalled()
    })
})
