export async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, ms: number) {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            controller.abort()
            reject(new Error(`a geração da imagem passou de ${Math.round(ms / 1000)} s`))
        }, ms)
    })
    try {
        return await Promise.race([run(controller.signal), timeout])
    } finally {
        clearTimeout(timer)
    }
}
