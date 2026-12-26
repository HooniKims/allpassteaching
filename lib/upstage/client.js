export class UpstageError extends Error {
    constructor(code, status, message = code) {
        super(message);
        this.name = 'UpstageError'; this.code = code; this.status = status;
    }
}

const UPSTAGE_CHAT_URL = 'https://api.upstage.ai/v1/chat/completions';
export const DEFAULT_UPSTAGE_MODEL = 'solar-pro-4';
export const MINI_UPSTAGE_MODEL = 'solar-mini-4-5';

// 기존 배포 환경에 남은 지원 종료 모델명을 현재 별칭으로 바꾼다.
export function resolveUpstageModel(value = process.env.UPSTAGE_MODEL) {
    const model = value?.trim();
    if (!model || /^solar-pro(?:-?[23])?(?:-\d{6})?$/.test(model) || model === 'solar-pro4') return DEFAULT_UPSTAGE_MODEL;
    if (/^solar-mini(?:-\d{6})?$/.test(model)) return MINI_UPSTAGE_MODEL;
    return model;
}

const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_TEMPERATURE = 0;
const MIN_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 120000;
const MIN_MAX_TOKENS = 128;
const MAX_MAX_TOKENS = 16384;
const MAX_TIMEOUT_ATTEMPTS = 2;

function boundedNumber(value, { min, max, fallback, integer = false }) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < min || parsed > max || (integer && !Number.isInteger(parsed))) return fallback;
    return parsed;
}

function configuredTemperature() {
    return boundedNumber(process.env.UPSTAGE_TEMPERATURE, { min: 0, max: 2, fallback: DEFAULT_TEMPERATURE });
}

function configuredMaxTokens() {
    return boundedNumber(process.env.UPSTAGE_MAX_TOKENS, { min: MIN_MAX_TOKENS, max: MAX_MAX_TOKENS, fallback: undefined, integer: true });
}

function configuredTimeoutMs() {
    return boundedNumber(process.env.UPSTAGE_TIMEOUT_MS, { min: MIN_TIMEOUT_MS, max: MAX_TIMEOUT_MS, fallback: undefined, integer: true });
}

function effectiveTimeoutMs(timeoutMs) {
    const configured = configuredTimeoutMs();
    if (configured !== undefined) return configured;
    return boundedNumber(timeoutMs, { min: MIN_TIMEOUT_MS, max: MAX_TIMEOUT_MS, fallback: DEFAULT_TIMEOUT_MS, integer: true });
}

export async function chatContent({ messages, timeoutMs, model, deadline = Infinity }) {
    const apiKey = process.env.UPSTAGE_API_KEY?.trim();
    if (!apiKey) throw new UpstageError('missing_key', 503, 'Upstage API 키가 설정되지 않았습니다.');
    const maxTokens = configuredMaxTokens();
    const requestBody = {
        model: resolveUpstageModel(model),
        messages,
        response_format: { type: 'json_object' },
        temperature: configuredTemperature(),
        ...(maxTokens ? { max_tokens: maxTokens } : {}),
    };
    let response;
    for (let attempt = 1; attempt <= MAX_TIMEOUT_ATTEMPTS; attempt += 1) {
        // 교정과 통신 재시도도 같은 요청의 남은 실행 시간 안에서 끝낸다.
        const remaining = Math.min(effectiveTimeoutMs(timeoutMs), deadline - Date.now());
        if (remaining <= 0) throw new UpstageError('timeout', 504, '응답 시간이 초과되었습니다. 요청 분량을 줄여 다시 시도해 주세요.');
        try {
            response = await fetch(UPSTAGE_CHAT_URL, {
                method: 'POST', signal: AbortSignal.timeout(remaining),
                headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
                body: JSON.stringify(requestBody),
            });
            break;
        } catch (error) {
            if (error?.name !== 'TimeoutError') throw new UpstageError('network_error', 502, 'Upstage에 연결하지 못했습니다. 잠시 후 다시 시도해주세요.');
            if (attempt === MAX_TIMEOUT_ATTEMPTS) throw new UpstageError('timeout', 504, 'Upstage 응답 시간이 초과되었습니다.');
        }
    }
    if (!response.ok) {
        const details = await response.json().catch(() => ({}));
        const value = details?.error?.code;
        const code = typeof value === 'string' && /^[a-z0-9_-]{1,64}$/i.test(value) ? value : 'upstream_error';
        const message = response.status === 429
            ? 'AI 요청이 많습니다. 잠시 후 다시 시도해주세요.'
            : 'Upstage 요청에 실패했습니다. 잠시 후 다시 시도해주세요.';
        throw new UpstageError(code, response.status, message);
    }
    const payload = await response.json().catch(() => null);
    const choice = payload?.choices?.[0];
    if (choice?.finish_reason === 'length') throw new UpstageError('output_truncated', 502, 'AI 응답이 길어 중간에 끊겼습니다. 요청 분량을 줄여 다시 시도해주세요.');
    const content = choice?.message?.content;
    if (typeof content !== 'string' || !content.trim()) throw new UpstageError('invalid_response', 502, 'AI 응답이 비어 있습니다. 다시 시도해주세요.');
    return content;
}

export function parseChatJson(content, schema) {
    try {
        return schema.parse(JSON.parse(content));
    } catch {
        throw new UpstageError('invalid_response', 502, 'Upstage 응답 형식이 올바르지 않습니다. 다시 시도해주세요.');
    }
}

export async function chatJson({ messages, schema, timeoutMs, model }) {
    return parseChatJson(await chatContent({ messages, timeoutMs, model }), schema);
}
