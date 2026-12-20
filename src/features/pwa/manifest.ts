import type { MetadataRoute } from 'next'
import { withBasePath } from '@/lib/base-path'
import { BACKGROUND, NAME } from './constants'
import { iconUrl } from './version'

export async function buildManifest(basePath: string): Promise<MetadataRoute.Manifest> {
    const root = withBasePath('/', basePath)
    const [small, large, mask] = await Promise.all(['icon-192', 'icon-512', 'icon-maskable-512'].map(file => iconUrl(file, basePath)))
    return {
        name: NAME, short_name: 'DnDicas', lang: 'pt-BR', dir: 'ltr',
        description: 'Dungeons & Dicas: Um catálogo em português, para mestres e jogadores encontrarem rapidamente as informações que precisam',
        id: root, scope: root, start_url: root, display: 'standalone',
        theme_color: BACKGROUND, background_color: BACKGROUND,
        icons: [
            { src: small, sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: large, sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: mask, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
    }
}
