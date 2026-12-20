type Tiles = Record<string, string>
type Part = { data: string; img: HTMLImageElement }

/** Só a sessão atual pode publicar um conjunto completo de recortes. */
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
                const img = new Image()
                img.src = "data:image/webp;base64," + data
                next.set(key, { data, img })
                pending.push(img.decode())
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
    image(key: string, data: string | undefined) {
        const part = this.parts.get(key)
        return part && part.data === data ? part.img : undefined
    }
}
