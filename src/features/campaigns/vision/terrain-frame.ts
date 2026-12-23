import { decodeMask, type LightMask } from "./light-mask"

type Tiles = Record<string, string>
type Part = { data: string; mask?: LightMask }

/** Só a sessão atual pode publicar um conjunto completo de máscaras de luz. */
export class TerrainFrame {
    private epoch = 0
    private parts = new Map<string, Part>()
    reset() {
        this.epoch++
        this.parts.clear()
    }
    prepare(tiles: Tiles, publish: () => void, failed: () => void) {
        const epoch = ++this.epoch
        const next = new Map<string, Part>()
        const pending: Promise<void>[] = []
        for (const [key, data] of Object.entries(tiles)) {
            const cached = this.parts.get(key)
            if (cached?.data === data) next.set(key, cached)
            else {
                const part: Part = { data }
                next.set(key, part)
                pending.push(decodeMask(data).then((mask) => void (part.mask = mask)))
            }
        }
        const apply = () => {
            if (epoch !== this.epoch) return
            this.parts = next
            publish()
        }
        if (!pending.length) return apply()
        void Promise.all(pending).then(apply, () => {
            if (epoch !== this.epoch) return
            this.reset()
            failed()
        })
    }
    mask(key: string, data: string | undefined) {
        const part = this.parts.get(key)
        return part && part.data === data ? part.mask : undefined
    }
}
