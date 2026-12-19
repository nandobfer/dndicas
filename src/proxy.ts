import { NextResponse } from "next/server"

export default function proxy() {
    return NextResponse.next()
}

export const config = {
    matcher: [
        // O handler de mapas limita o stream diretamente (32 MiB), sem duplicar o corpo no proxy.
        "/((?!api/|_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
        "/api/((?!campaigns/[^/]+/maps(?:/|$)).*)",
        "/trpc(.*)",
    ],
}
