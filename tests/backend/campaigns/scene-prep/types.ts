/** O que os testes leem de uma chamada simulada a `generateAiText`. */
export interface StreamCall {
    dispatch: () => Promise<void>
    signal: AbortSignal
    prompt: string
    instructions: string
}
