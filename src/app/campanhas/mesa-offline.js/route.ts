import { workerResponse } from '@/features/pwa/service-worker'

export const dynamic = 'force-dynamic'
export function GET() { return workerResponse(true) }
