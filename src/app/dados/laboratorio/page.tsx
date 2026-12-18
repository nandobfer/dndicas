import type { Metadata } from "next"
import { DiceLab } from "@/features/dice-roller/components/lab/dice-lab"

export const metadata: Metadata = { title: "Laboratório de dados 3D · Dungeons & Dicas" }

export default async function DiceLabPage({ searchParams }: { searchParams: Promise<{ motor?: string | string[] }> }) {
    const { motor } = await searchParams
    const initialEngine = motor === "original" || motor === "lambersond" || motor === "iagows" ? motor : "all"
    return <DiceLab initialEngine={initialEngine} />
}
