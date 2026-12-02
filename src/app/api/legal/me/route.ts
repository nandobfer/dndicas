import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { getActor } from "@/features/auth/server/actor"
import { acceptCurrentLegal, myLegal } from "@/features/legal/server/service"

export const dynamic = "force-dynamic"

const unauthorized = () => NextResponse.json({ success: false, error: "Faça login para continuar.", code: "UNAUTHORIZED" }, { status: 401 })
const acceptSchema = z.object({ versao: z.number().int().positive() }).strict()

/** Situação do aceite da pessoa logada (aviso não bloqueante para quem já tinha conta, DND-79). */
export async function GET() {
    const actor = await getActor()
    if (!actor) return unauthorized()
    return NextResponse.json({ success: true, data: await myLegal(actor.realUserId ?? actor.id) }, { headers: { "Cache-Control": "no-store" } })
}

/** Aceita a versão vigente (409 quando outra versão foi publicada depois que a pessoa abriu o texto). */
export async function POST(request: NextRequest) {
    const actor = await getActor()
    if (!actor) return unauthorized()
    const parsed = acceptSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ success: false, error: "Versão inválida", code: "VALIDATION_ERROR" }, { status: 400 })
    try {
        return NextResponse.json({ success: true, data: await acceptCurrentLegal(actor.realUserId ?? actor.id, parsed.data.versao) })
    } catch (error) {
        const status = (error as { status?: unknown }).status
        if (typeof status === "number" && status < 500) return NextResponse.json({ success: false, error: (error as Error).message, code: (error as { code?: string }).code }, { status })
        throw error
    }
}
