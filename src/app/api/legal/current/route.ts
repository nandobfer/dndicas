import { NextResponse } from "next/server"
import { currentLegal } from "@/features/legal/server/service"

export const dynamic = "force-dynamic"

/** Versão vigente dos termos de uso e da política de privacidade (pública; `null` sem versão publicada). */
export async function GET() {
    return NextResponse.json({ success: true, data: await currentLegal() }, { headers: { "Cache-Control": "no-store" } })
}
