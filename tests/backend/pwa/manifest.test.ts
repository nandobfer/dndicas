import { expect, it, vi } from 'vitest'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server'
import { config } from '@/proxy'
import manifest from '@/app/manifest'
import { buildManifest } from '@/features/pwa/manifest'
import { generateMetadata, viewport } from '@/app/layout'

vi.mock('@/lib/integrations/analytics',()=>({getAnalyticsConfig:vi.fn()}))
vi.mock('@/lib/pusher/public-config',()=>({getPusherPublicConfig:vi.fn()}))
vi.mock('node:fs/promises', async original => {
    const fs = await original<typeof import('node:fs/promises')>()
    return {...fs, readFile:vi.fn(fs.readFile)}
})

it('mantém identidade, um manifesto automático e orientação livre', async () => {
    for(const base of ['', '/app']) {
        const result = await buildManifest(base)
        const root = `${base}/`
        expect(result).toMatchObject({name:'Dungeons & Dicas',short_name:'DnDicas', lang:'pt-BR',display:'standalone',id:root,scope:root,start_url:root,background_color:'#09090B',theme_color:'#09090B'})
        expect(result.orientation).toBeUndefined()
        expect(result.icons?.every(icon=>icon.src.startsWith(`${root}pwa/`))).toBe(true)
    }
    const metadata = await generateMetadata()
    expect(metadata.manifest).toBeUndefined()
    expect(metadata.appleWebApp).toMatchObject({capable:true})
    expect(viewport.viewportFit).toBe('cover')
})

it('publica PNGs válidos com máscara segura e recarimba manifesto e Apple ao mudar os bytes',async()=>{
    const icons = (await manifest()).icons!
    const apple = (await generateMetadata()).icons
    expect(apple).toMatchObject({apple:[{url:expect.stringMatching(/^\/pwa\/apple-touch-icon.png\?v=/),sizes:'180x180'}]})
    expect(icons.map(icon=>icon.purpose)).toEqual(['any','any','maskable'])
    for(const [i,icon] of [...icons,{src:'/pwa/apple-touch-icon.png',type:'image/png',sizes:'180x180'}].entries()) {
        const size = [192,512,512,180][i]
        const image = sharp(`public${icon.src.split('?')[0]}`)
        expect(icon.type).toBe('image/png')
        expect(icon.sizes).toBe(`${size}x${size}`)
        expect(await image.metadata()).toMatchObject({width:size,height:size,format:'png'})
        expect((await image.stats()).isOpaque).toBe(true)
        if (i===2) {
            const pixels = await image.removeAlpha().raw().toBuffer()
            let radius = 0
            for(let n=0;n<size*size;n++) if(pixels[n*3]!==9 || pixels[n*3+1]!==9 || pixels[n*3+2]!==11)
                radius = Math.max(radius,Math.hypot(n%size-256, Math.floor(n/size)-256))
            expect(radius).toBeGreaterThan(150)
            expect(radius).toBeLessThan(512*.4)
        }
    }
    vi.mocked(readFile).mockResolvedValueOnce(Buffer.from('outra marca'))
    expect((await manifest()).icons![0].src).not.toBe(icons[0].src)
    vi.mocked(readFile).mockResolvedValueOnce(Buffer.from('outra marca'))
    expect((await generateMetadata()).icons).not.toEqual(apple)
})

it('recursos públicos passam fora do proxy',()=>{
    for(const url of ['/manifest.webmanifest','/offline.html','/sw.js','/campanhas/mesa-offline.js','/pwa/icon-512.png?v=abc'])
        expect(unstable_doesMiddlewareMatch({config,url})).toBe(false)
    expect(unstable_doesMiddlewareMatch({config,url:'/api/auth/session'})).toBe(true)
})
