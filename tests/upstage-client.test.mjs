import { afterEach, test, expect, vi } from 'vitest';
import { z } from 'zod';
import { chatContent, chatJson, UpstageError } from '@/lib/upstage/client';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); delete process.env.UPSTAGE_API_KEY; delete process.env.UPSTAGE_MAX_TOKENS; delete process.env.UPSTAGE_TEMPERATURE; delete process.env.UPSTAGE_TIMEOUT_MS; });

test('reports a typed missing-key error', async () => {
    await expect(chatJson({ messages: [], schema: z.object({ ok: z.boolean() }) })).rejects.toEqual(expect.objectContaining({ code: 'missing_key', status: 503 }));
});

test('parses a successful JSON completion through the supplied schema', async () => {
    process.env.UPSTAGE_API_KEY = 'test-key';
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), { status: 200 }))));
    await expect(chatJson({ messages: [], schema: z.object({ ok: z.boolean() }) })).resolves.toEqual({ ok: true });
    expect(UpstageError).toBeTypeOf('function');
});

test('uses bounded Upstage temperature and token settings from the server environment', async () => {
    process.env.UPSTAGE_API_KEY = 'test-key';
    process.env.UPSTAGE_TEMPERATURE = '0.15';
    process.env.UPSTAGE_MAX_TOKENS = '900';
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), { status: 200 }))));

    await chatJson({ messages: [], schema: z.object({ ok: z.boolean() }) });

    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe('https://api.upstage.ai/v1/chat/completions');
    expect(JSON.parse(options.body)).toMatchObject({ model: 'solar-pro-4', response_format: { type: 'json_object' }, temperature: 0.15, max_tokens: 900 });
});

test.each([
    ['', 'solar-pro-4'],
    ['solar-pro3', 'solar-pro-4'],
    ['solar-pro3-260323', 'solar-pro-4'],
    ['solar-pro2', 'solar-pro-4'],
    ['solar-pro4', 'solar-pro-4'],
    ['solar-mini', 'solar-mini-4-5'],
    [' solar-mini-4-5 ', 'solar-mini-4-5'],
    ['solar-pro-4-260806', 'solar-pro-4-260806'],
])('uses a current model for %s while honoring supported overrides', async (configured, expected) => {
    process.env.UPSTAGE_API_KEY = 'test-key';
    vi.stubEnv('UPSTAGE_MODEL', configured);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ choices: [{ message: { content: '{"ok":true}' } }] })));
    await chatJson({ messages: [], schema: z.object({ ok: z.boolean() }) });
    expect(JSON.parse(fetch.mock.calls[0][1].body).model).toBe(expected);
});

test.each([
    [{ choices: [] }, 'invalid_response'],
    [{ choices: [{ message: { content: '  ' } }] }, 'invalid_response'],
    [{ choices: [{ finish_reason: 'length', message: { content: '{"ok":' } }] }, 'output_truncated'],
])('handles empty or truncated responses', async (payload, code) => {
    process.env.UPSTAGE_API_KEY = 'test-key';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(payload)));
    await expect(chatJson({ messages: [], schema: z.unknown() })).rejects.toMatchObject({ code, status: 502 });
});

test('does not expose raw provider error text to the browser', async () => {
    process.env.UPSTAGE_API_KEY = 'test-key';
    const error = { code: 'rate_limit', message: 'private input' };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error }, { status: 429 })));
    await expect(chatJson({ messages: [], schema: z.unknown() })).rejects.toMatchObject({
        code: 'rate_limit', status: 429, message: expect.not.stringContaining('private input'),
    });
});

test('returns a typed error when the provider cannot be reached', async () => {
    process.env.UPSTAGE_API_KEY = 'test-key';
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    await expect(chatJson({ messages: [], schema: z.unknown() })).rejects.toMatchObject({ code: 'network_error', status: 502 });
    expect(fetch).toHaveBeenCalledTimes(1);
});

test('uses a configured timeout globally without shortening an explicit 90-second caller timeout', async () => {
    process.env.UPSTAGE_API_KEY = 'test-key';
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), { status: 200 }))));

    process.env.UPSTAGE_TIMEOUT_MS = '15000';
    await chatJson({ messages: [], schema: z.object({ ok: z.boolean() }), timeoutMs: 60000 });
    expect(timeout).toHaveBeenLastCalledWith(15000);

    delete process.env.UPSTAGE_TIMEOUT_MS;
    await chatJson({ messages: [], schema: z.object({ ok: z.boolean() }), timeoutMs: 90000 });
    expect(timeout).toHaveBeenLastCalledWith(90000);
});

test('retries one transient timeout before returning a completion', async () => {
    process.env.UPSTAGE_API_KEY = 'test-key';
    vi.stubGlobal('fetch', vi.fn()
        .mockRejectedValueOnce(new DOMException('The operation timed out', 'TimeoutError'))
        .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), { status: 200 })));

    await expect(chatJson({ messages: [], schema: z.object({ ok: z.boolean() }) })).resolves.toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(2);
});

test('남은 시간이 지나면 추가 요청 없이 제한 시간 오류를 반환한다', async () => {
    process.env.UPSTAGE_API_KEY = 'test-key';
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    vi.stubGlobal('fetch', vi.fn(async () => {
        clock.mockReturnValue(3500);
        throw new DOMException('timeout', 'TimeoutError');
    }));
    await expect(chatContent({ messages: [], timeoutMs: 60000, deadline: 3500 }))
        .rejects.toMatchObject({ status: 504, code: 'timeout' });
    expect(timeout).toHaveBeenCalledWith(2500);
    expect(fetch).toHaveBeenCalledTimes(1);
});
