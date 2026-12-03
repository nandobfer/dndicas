import { notFound, redirect } from "next/navigation"
import { integrationsRegistry } from "@/lib/integrations/catalog"
import { IntegrationsCentralPage } from "@/features/integrations/registry/client"

export const dynamic = "force-dynamic"

/** Central de integrações pela biblioteca `@nandobfer/integracoes` (DND-79): lista, detalhe e páginas das integrações. */
export default async function Page({ params, searchParams }: { params: Promise<{ slug?: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const { slug = [] } = await params
    const match = integrationsRegistry.match(slug)
    if (match?.kind === "redirect") {
        const query = new URLSearchParams()
        for (const [key, value] of Object.entries(await searchParams)) for (const item of [value].flat()) if (item !== undefined) query.append(key, item)
        redirect(query.size ? `${match.to}?${query.toString()}` : match.to)
    }
    if (!match) notFound()
    return <IntegrationsCentralPage slug={slug} />
}
