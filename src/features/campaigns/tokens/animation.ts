import type { Handle, Track } from "../engine/resources"
import type { View } from "./schema"
type Asset = { held?: Handle; /** Troca a cada imagem nova, inclusive entre os quadros de um GIF. */ version: number; source?: HTMLImageElement | HTMLCanvasElement; destroy: () => void }
async function animate(url: string, invalidate: () => void, signal: AbortSignal) {
    const { parseGIF, decompressFrame } = await import("gifuct-js")
    const file = await fetch(url, { signal, cache: "no-store" })
    if (!file.ok) throw Error()
    const gif = parseGIF(await file.arrayBuffer()),
        frames = gif.frames.filter((f) => "image" in f)
    const canvas = document.createElement("canvas"),
        patch = document.createElement("canvas")
    canvas.width = gif.lsd.width
    canvas.height = gif.lsd.height
    const ctx = canvas.getContext("2d")!,
        part = patch.getContext("2d")!
    let index = 0,
        timer: number,
        clear = () => {}
    function draw() {
        if (signal.aborted) return
        clear()
        const { dims, patch: pixels, delay, disposalType } = decompressFrame(frames[index], gif.gct, true)
        const { left: x, top: y, width: w, height: h } = dims
        const saved = disposalType === 3 ? ctx.getImageData(x, y, w, h) : null
        clear = () => {
            if (saved) ctx.putImageData(saved, x, y)
            else if (disposalType === 2) ctx.clearRect(x, y, w, h)
        }
        patch.width = w
        patch.height = h
        part.putImageData(new ImageData(new Uint8ClampedArray(pixels), w, h), 0, 0)
        ctx.drawImage(patch, x, y)
        invalidate()
        index = (index + 1) % frames.length
        if (frames.length > 1) timer = window.setTimeout(draw, Math.max(20, delay || 100))
    }
    signal.addEventListener(
        "abort",
        () => {
            clearTimeout(timer)
            canvas.width = patch.width = 1
        },
        { once: true },
    )
    draw()
    return canvas
}
export function imagePool(invalidate: () => void, failed: () => void, track?: Track) {
    const pool = new Map<string, Asset>()
    function retain(urls: Set<string>) {
        for (const [url, asset] of pool)
            if (!urls.has(url)) {
                asset.destroy()
                asset.held?.release()
                pool.delete(url)
            }
    }
    return {
        retain,
        destroy: () => retain(new Set()),
        /** Identifica o que `get` devolve agora. */
        version: (t: View) => (t.image && pool.get(t.image)?.version) || 0,
        get(t: View) {
            const url = t.image
            if (!url) return
            const cached = pool.get(url)
            if (cached) return cached.source
            const abort = new AbortController(),
                img = new Image(),
                asset: Asset = {
                    version: 0,
                    destroy() {
                        abort.abort()
                        img.removeAttribute("src")
                    },
                }
            pool.set(url, asset)
            if (!t.gif) img.src = url
            const next = () => {
                asset.version++
                invalidate()
            }
            void (t.gif ? animate(url, next, abort.signal) : img.decode().then(() => img))
                .then((source) => {
                    if (!abort.signal.aborted) {
                        asset.source = source
                        const [width, height] = "naturalWidth" in source ? [source.naturalWidth, source.naturalHeight] : [source.width, source.height]
                        asset.held = track?.("token", width * height * 4)
                        next()
                    }
                })
                .catch(() => {
                    if (!abort.signal.aborted) failed()
                })
        },
    }
}
