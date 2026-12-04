import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    generateText: vi.fn(),
    stderrWrite: vi.fn(() => true),
}));

vi.mock('../../../../src/features/ai/server/entity-import', () => ({
    generateEntityImportText: (...args: unknown[]) => mocks.generateText(...args),
}));

import { AiTranslator } from '../../../../scripts/seed-data/translation/ai-translator';

describe('AiTranslator invalid JSON recovery', () => {
    beforeEach(() => {
        mocks.generateText.mockReset();
        mocks.stderrWrite.mockClear();
        vi.spyOn(process.stderr, 'write').mockImplementation(mocks.stderrWrite as never);
    });

    it('retries invalid JSON and returns the next valid translation', async () => {
        mocks.generateText
            .mockResolvedValueOnce('```json\n{ "name": "Dragão", "description": "<p>texto truncado"')
            .mockResolvedValueOnce('{ "name": "Dragão Prateado Adulto", "description": "<p>Descrição válida.</p>" }');

        const translator = new AiTranslator();
        const result = await translator.translateItem('Adult Silver Dragon', '<p>Adult silver dragon.</p>');

        expect(result).toEqual({
            name: 'Dragão Prateado Adulto',
            description: '<p>Descrição válida.</p>',
        });
        expect(mocks.generateText).toHaveBeenCalledTimes(2);
        expect(mocks.generateText.mock.calls[1][0]).toContain('previous response was invalid JSON');
    });

    it('DND-80: o usuário da geração vai em toda tentativa (inclusive na repetição); o seed fica sem usuário', async () => {
        mocks.generateText
            .mockResolvedValueOnce('inválido')
            .mockResolvedValueOnce('{ "name": "Lobo", "description": "<p>Um lobo.</p>" }')
            .mockResolvedValueOnce('{ "name": "Lobo", "description": "<p>Um lobo.</p>" }');

        await new AiTranslator({ endUser: 'user-1' }).translateItem('Wolf', '<p>A wolf.</p>');
        expect(mocks.generateText.mock.calls.map((call) => (call[1] as { endUser?: string | null }).endUser)).toEqual(['user-1', 'user-1']);

        await new AiTranslator().translateItem('Wolf', '<p>A wolf.</p>');
        expect((mocks.generateText.mock.calls[2][1] as { endUser?: string | null }).endUser).toBeNull();
    });

    it('parses JSON inside markdown fences', async () => {
        mocks.generateText.mockResolvedValueOnce('```json\n{ "name": "Lobo", "description": "<p>Um lobo.</p>" }\n```');

        const translator = new AiTranslator();
        const result = await translator.translateItem('Wolf', '<p>A wolf.</p>');

        expect(result.name).toBe('Lobo');
        expect(result.description).toBe('<p>Um lobo.</p>');
    });

    it('extracts a JSON object surrounded by extra text', async () => {
        mocks.generateText.mockResolvedValueOnce('Here is the JSON:\n{ "name": "Urso", "description": "<p>Um urso.</p>" }\nDone.');

        const translator = new AiTranslator();
        const result = await translator.translateItem('Bear', '<p>A bear.</p>');

        expect(result.name).toBe('Urso');
        expect(result.description).toBe('<p>Um urso.</p>');
    });

    it('keeps retrying invalid JSON until a valid response arrives', async () => {
        mocks.generateText
            .mockResolvedValueOnce('{ "name": "A"')
            .mockResolvedValueOnce('{ "name": "B"')
            .mockResolvedValueOnce('{ "name": "C"')
            .mockResolvedValueOnce('{ "name": "Ancião", "description": "<p>Texto válido.</p>" }');

        const translator = new AiTranslator();
        const result = await translator.translateItem('Broken', '<p>Broken.</p>');

        expect(result).toEqual({
            name: 'Ancião',
            description: '<p>Texto válido.</p>',
        });
        expect(mocks.generateText).toHaveBeenCalledTimes(4);
        expect(mocks.generateText.mock.calls[1][0]).toContain('previous response was invalid JSON');
        expect(mocks.generateText.mock.calls[2][0]).toContain('previous response was invalid JSON');
        expect(mocks.generateText.mock.calls[3][0]).toContain('previous response was invalid JSON');
        expect(mocks.stderrWrite).toHaveBeenCalledWith(expect.stringContaining('attempt 3'));
    });
});
