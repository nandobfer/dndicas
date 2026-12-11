import mongoose from "mongoose"

/** Helpers do MCP das campanhas (DND-28): chamada JSON-RPC na rota e usuários de teste. */

export type RpcResult = {
    result?: {
        tools?: { name: string; inputSchema: { properties?: Record<string, unknown>; required?: string[] } }[]
        isError?: boolean
        structuredContent?: Record<string, unknown>
        content?: { type: string; text: string }[]
        messages?: { content: { text: string } }[]
        contents?: { text: string }[]
    }
    error?: { code: number; message: string; data?: { code?: string } }
}

export async function rpcCall(handler: (request: Request) => Promise<Response>, token: string | null, method: string, params: Record<string, unknown> = {}): Promise<{ status: number; body: RpcResult }> {
    const res = await handler(
        new Request("http://localhost/api/mcp/maddox", {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        }),
    )
    const text = await res.text()
    const data = text.includes("data:") ? text.split("\n").find((line) => line.startsWith("data:"))!.slice(5) : text
    return { status: res.status, body: JSON.parse(data) as RpcResult }
}

/** Resultado estruturado de uma ferramenta (`{ error }` quando `isError`). */
export function toolOutput(body: RpcResult): Record<string, unknown> & { error?: { code: string; message: string } } {
    return (body.result?.structuredContent ?? {}) as Record<string, unknown> & { error?: { code: string; message: string } }
}

export async function seedUser(username: string): Promise<string> {
    const _id = new mongoose.Types.ObjectId()
    await mongoose.connection.collection("users").insertOne({ _id, username, name: username.toUpperCase(), email: `${username}@example.com`, status: "active", deleted: false, roles: [], createdAt: new Date(), updatedAt: new Date() })
    return String(_id)
}
