export async function readLimited(stream: ReadableStream<Uint8Array>, max: number) {
    const reader = stream.getReader(),
        chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if ((size += value.byteLength) > max) {
            await reader.cancel().catch(() => undefined)
            return null
        }
        chunks.push(value)
    }
    return new Uint8Array(Buffer.concat(chunks))
}
