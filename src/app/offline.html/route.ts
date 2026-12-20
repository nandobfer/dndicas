import { offlinePage } from '@/features/pwa/offline-page'

export const dynamic = 'force-dynamic'

export async function GET() {
    return new Response(await offlinePage(), { headers: {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    } })
}
