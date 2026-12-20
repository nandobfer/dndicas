import { buildManifest } from '@/features/pwa/manifest'
import { BASE_PATH } from '@/lib/base-path'

export const dynamic = 'force-dynamic'

export default function manifest() {
    return buildManifest(BASE_PATH)
}
