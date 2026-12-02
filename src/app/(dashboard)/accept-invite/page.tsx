import { getInvitePublicSettings } from "@nandobfer/integracoes/auth/server"
import { integrations } from "@/lib/integrations/runtime"
import { AcceptInviteScreen } from "@/features/auth/components/PasswordResetScreens"

export const dynamic = "force-dynamic"

/** Convite por e-mail (DND-79): a pessoa convidada define a senha do primeiro acesso. */
export default async function AcceptInvitePage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
    void integrations
    const [{ token }, settings] = await Promise.all([searchParams, getInvitePublicSettings()])
    return (
        <div className="flex flex-1 items-center justify-center py-12">
            <AcceptInviteScreen settings={settings} token={token ?? null} />
        </div>
    )
}
