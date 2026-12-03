import { RolesPage } from "@/features/perfix/components/RolesPage"
import { pageAccess } from "@/features/perfix/server/page-access"

export const dynamic = "force-dynamic"

/** Perfis globais do Perfix (lista e hierarquia): a aba "Perfis" do módulo da biblioteca leva para cá. */
export default async function Page() {
    await pageAccess("roles.view")
    return <RolesPage />
}
