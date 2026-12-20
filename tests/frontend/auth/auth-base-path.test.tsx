/** @vitest-environment happy-dom */
import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AuthSessionProvider } from '@/features/auth/auth-session-provider'
import { SignIn, SignUp, UserButton } from '@/features/auth/auth-components'

const router = vi.hoisted(() => {
    vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '/app/')
    return {push:vi.fn(), replace:vi.fn(), refresh:vi.fn()}
})
vi.mock('next/navigation', () => ({useRouter:()=>router, useSearchParams:()=>new URLSearchParams()}))
vi.mock('@/features/perfix/components/PerfixProvider', () => ({
    PerfixProvider: ({children}: {children:React.ReactNode}) => children,
    useAppSession: () => ({session:null, isLoaded:true}),
}))
vi.mock('@/components/ui/glass-image-uploader', () => ({GlassImageUploader:()=>null}))
afterEach(()=>{ vi.unstubAllGlobals(); vi.clearAllMocks() })

it.each(['login','cadastro'])('usa o cliente Auth.js sob /app para sessão, %s e saída', async flow => {
    const destination = flow === 'login' ? '/app/profile?tab=1#dados' : '/app/'
    const fetcher = vi.fn(async (path:string, init?:RequestInit) => {
        if (path.endsWith('/providers')) return Response.json({credentials:{type:'credentials'}})
        if (path.endsWith('/csrf')) return Response.json({csrfToken:'teste'})
        if (path.endsWith('/callback/credentials') || path.endsWith('/signout')) {
            return Response.json({url:location.origin + new URLSearchParams(String(init?.body)).get('callbackUrl')})
        }
        return Response.json({})
    })
    vi.stubGlobal('fetch', fetcher)
    const view = render(<AuthSessionProvider>
        {flow === 'login' ? <SignIn forceRedirectUrl={destination}/> : <SignUp/>}
        <UserButton afterSignOutUrl="/sign-in"/>
    </AuthSessionProvider>)
    fireEvent.submit(view.container.querySelector('form')!)
    await waitFor(()=>expect(router.push).toHaveBeenCalledWith(destination.slice(4)))
    fireEvent.click(screen.getByTitle('Sair'))
    await waitFor(()=>expect(router.replace).toHaveBeenCalledWith('/sign-in'))
    const paths = fetcher.mock.calls.map(([path])=>path)
    expect(paths).toContain('/app/api/auth/session')
    if (flow === 'cadastro') expect(paths).toContain('/app/api/auth/register')
    expect(paths).toContain('/app/api/auth/callback/credentials')
    expect(paths).toContain('/app/api/auth/signout')
    expect(paths.every(path=>path.startsWith('/app/api/auth/'))).toBe(true)
    const callback = (endpoint:string) => new URLSearchParams(String(fetcher.mock.calls.find(([path])=>path.endsWith(endpoint))?.[1]?.body)).get('callbackUrl')
    expect(callback('/callback/credentials')).toBe(destination)
    expect(callback('/signout')).toBe('/app/sign-in')
})
