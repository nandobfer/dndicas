import sharp from 'sharp'
import { mkdir } from 'node:fs/promises'

async function generate() {
    await mkdir('public/pwa', { recursive: true })
    for (const [file, size, ratio] of [
        ['icon-192', 192, .9], ['icon-512', 512, .9],
        ['icon-maskable-512', 512, .7], ['apple-touch-icon', 180, .86],
    ] as const) {
        // A diagonal da marca (863:428) a 70% cabe no círculo seguro de diâmetro 80%.
        const mark = await sharp('public/dndicas-logo.webp').resize(Math.floor(size * ratio)).png().toBuffer()
        await sharp({ create: { width: size, height: size, channels: 3, background: '#09090B' } })
            .composite([{ input: mark, gravity: 'center' }]).png().toFile(`public/pwa/${file}.png`)
    }
}
void generate()
