import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { withBasePath } from '@/lib/base-path'

export function digest(data: string | Buffer) {
    return createHash('sha256').update(data).digest('hex')
}

export async function iconUrl(file: string, basePath?: string) {
    const path = `/pwa/${file}.png`
    const hash = digest(await readFile(`public${path}`)).slice(0, 16)
    return `${withBasePath(path, basePath)}?v=${hash}`
}

export async function buildId() {
    return readFile('.next/BUILD_ID', 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return 'local'
        throw error
    })
}
