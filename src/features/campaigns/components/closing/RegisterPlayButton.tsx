"use client"

import { useContext, useState } from "react"
import { NotebookPen } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { CampaignQuery } from "../call/CampaignCallProvider"
import { RegisterPlayDialog, type RegisterStart } from "./RegisterPlayDialog"

export function RegisterPlayButton({ campaignId, from, label = "Registrar sessão" }: { campaignId: string; from?: RegisterStart; label?: string }) {
    const [open, setOpen] = useState(false)
    // Uma aventura não tem partidas.
    if (useContext(CampaignQuery)?.data?.kind === "adventure") return null
    return (
        <>
            <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
                <NotebookPen aria-hidden /> {label}
            </Button>
            {open && <RegisterPlayDialog campaignId={campaignId} from={from} onClose={() => setOpen(false)} />}
        </>
    )
}
