import { normalizeToolQuery, toolNames } from './tool-query.js';
export { normalizeToolQuery };

const TAVILY_URL = 'https://api.tavily.com/search';
const DUCKDUCKGO_URL = 'https://html.duckduckgo.com/html/';
const DUCKDUCKGO_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const DEFAULT_TIMEOUT_MS = 8000;

export const TOOL_SEARCH_LIMITS = Object.freeze({
    query: 200,
    results: 3,
    snippet: 400,
    summary: 900,
});

// 검색 근거의 출처. unverified는 검색이 불가능해 교사에게 미검증으로 알려야 하는 상태입니다.
export const TOOL_SEARCH_SOURCES = Object.freeze({
    naver: 'naver',
    kakao: 'kakao',
    combined: 'naver+kakao',
    tavily: 'tavily',
    duckduckgo: 'duckduckgo',
    unverified: 'unverified',
});

const HTML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'", nbsp: ' ' };

export function decodeHtmlText(value) {
    return String(value ?? '')
        .replace(/<[^>]*>/g, '')
        .replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity) => {
            if (HTML_ENTITIES[entity]) return HTML_ENTITIES[entity];
            const numeric = /^#x/i.test(entity) ? Number.parseInt(entity.slice(2), 16) : /^#/.test(entity) ? Number.parseInt(entity.slice(1), 10) : NaN;
            return Number.isFinite(numeric) && numeric >= 0 && numeric <= 0x10ffff ? String.fromCodePoint(numeric) : match;
        })
        .replace(/\s+/g, ' ')
        .trim();
}

// DuckDuckGo HTML 결과의 링크는 /l/?uddg=<인코딩된 실제 주소> 형태로 감싸여 있습니다.
export function decodeDuckDuckGoUrl(href) {
    const raw = decodeHtmlText(href);
    if (!raw) return '';
    const wrapped = /[?&]uddg=([^&]+)/.exec(raw);
    const target = wrapped ? decodeURIComponent(wrapped[1]) : raw;
    const absolute = target.startsWith('//') ? `https:${target}` : target;
    return /^https?:\/\//.test(absolute) ? absolute : '';
}

export function parseDuckDuckGoResults(html) {
    const text = String(html ?? '');
    const titles = [...text.matchAll(/<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)];
    const snippets = [...text.matchAll(/<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/g)];
    return titles
        .map((match, index) => ({
            title: decodeHtmlText(match[2]),
            url: decodeDuckDuckGoUrl(match[1]),
            content: decodeHtmlText(snippets[index]?.[1] ?? '').slice(0, TOOL_SEARCH_LIMITS.snippet),
        }))
        .filter(item => item.title && item.url)
        .slice(0, TOOL_SEARCH_LIMITS.results);
}

export function summarizeResults(results) {
    return results
        .map(item => `${item.title}${item.content ? ` — ${item.content}` : ''}`)
        .join('\n')
        .slice(0, TOOL_SEARCH_LIMITS.summary);
}

function unverifiedResult(query) {
    return { query, source: TOOL_SEARCH_SOURCES.unverified, verified: false, summary: '', results: [] };
}

async function searchWithTavily(query, { fetchImpl, timeoutMs, apiKey }) {
    const response = await fetchImpl(TAVILY_URL, {
        method: 'POST',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, max_results: TOOL_SEARCH_LIMITS.results, search_depth: 'basic' }),
    });
    if (!response.ok) return null;
    const payload = await response.json();
    const results = (payload?.results ?? [])
        .map(item => ({
            title: decodeHtmlText(item?.title),
            url: String(item?.url ?? ''),
            content: decodeHtmlText(item?.content).slice(0, TOOL_SEARCH_LIMITS.snippet),
        }))
        .filter(item => item.title && item.url)
        .slice(0, TOOL_SEARCH_LIMITS.results);
    if (!results.length) return null;
    return { query, source: TOOL_SEARCH_SOURCES.tavily, verified: true, summary: summarizeResults(results), results };
}

async function searchWithDuckDuckGo(query, { fetchImpl, timeoutMs }) {
    const response = await fetchImpl(`${DUCKDUCKGO_URL}?q=${encodeURIComponent(query)}`, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'User-Agent': DUCKDUCKGO_USER_AGENT, Accept: 'text/html' },
    });
    if (!response.ok) return null;
    const results = parseDuckDuckGoResults(await response.text());
    if (!results.length) return null;
    return { query, source: TOOL_SEARCH_SOURCES.duckduckgo, verified: true, summary: summarizeResults(results), results };
}

const providers = ['naver', 'kakao'];
const cache = new Map();
const pending = new Map();
const ttlMs = 10 * 60 * 1000;

function mcpSettings(provider) {
    const prefix = provider.toUpperCase() + '_SEARCH_MCP_';
    const endpoint = process.env[prefix + 'URL']?.trim();
    const token = process.env[prefix + 'TOKEN']?.trim();
    if (!endpoint || !token) return null;
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
    return { endpoint, token };
}

// 두 NAS 도구는 세션을 유지하지 않고 호출마다 JSON-RPC 응답 한 건을 돌려준다.
async function callRemoteSearchTool(provider, params, { fetchImpl, timeoutMs }) {
    const config = mcpSettings(provider);
    if (!config) return null;
    const id = crypto.randomUUID();
    const response = await fetchImpl(config.endpoint, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
        headers: {
            'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
            Authorization: 'Bearer ' + config.token,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params }),
    });
    if (!response.ok) return null;
    const reply = await response.json();
    return reply.id === id && !reply.error ? reply.result : null;
}

async function callSearchTool(provider, query, options) {
    const params = {
        name: provider + '_search', arguments: { query: query + ' 수업 활용', type: 'web', count: 4, sort: 'relevance' },
    };
    const result = options.mode === 'embedded'
        ? await (await import('./teaching-search-mcp.server.js')).callEmbeddedTool(provider, params, options)
        : await callRemoteSearchTool(provider, params, options);
    if (!result || result.isError) return [];
    const payload = JSON.parse(result.content?.find(item => item.type === 'text')?.text ?? '{}');
    if (payload.provider !== provider || payload.type !== 'web' || !Array.isArray(payload.results)) return [];
    return payload.results.slice(0, 4).map(row => ({
        title: row.title, content: row.snippet, url: row.url, date: row.datetime ?? row.pubDate, provider,
    }));
}

const aliases = [['스노클', 'snorkl'], ['패들렛', 'padlet'], ['캔바', 'canva'], ['카훗', 'kahoot'], ['멘티미터', 'mentimeter'], ['클래스카드', 'classcard'], ['구글클래스룸', 'googleclassroom']];
const compact = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\d]/gu, '');
function relatedHit(item, query) {
    let url;
    try { url = new URL(item.url); } catch { return null; }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > 2048) return null;
    const title = decodeHtmlText(item.title).slice(0, 150);
    const content = decodeHtmlText(item.content).slice(0, TOOL_SEARCH_LIMITS.snippet);
    if (!title || !content || /(?:ignore.{0,30}instructions?|system\s*prompt|지시.{0,15}무시|프롬프트|이전.{0,20}명령|<\/?(?:script|system|assistant)\b)/i.test(title + ' ' + content)) return null;
    const terms = query.split(/[()]/).map(compact).filter(term => term.length >= 2);
    const variants = aliases.find(list => list.some(term => terms.includes(term))) ?? [];
    const text = compact(title + ' ' + content);
    if (![...terms, ...variants].some(term => text.includes(term))) return null;
    const date = /^\d{4}-\d{2}-\d{2}/.exec(item.date ?? '')?.[0];
    return { title, url: url.href, content, provider: item.provider, ...(date && { date }) };
}

async function searchOne(query, options) {
    if (options.mode === 'legacy') {
        const result = (options.apiKey && await searchWithTavily(query, options).catch(() => null))
            || await searchWithDuckDuckGo(query, options).catch(() => null);
        return result?.results.map(item => relatedHit({ ...item, provider: result.source }, query)).filter(Boolean) ?? [];
    }
    const lists = await Promise.all(providers.map(async provider => {
        try {
            const hits = await callSearchTool(provider, query, options);
            return hits.map(hit => relatedHit(hit, query)).filter(Boolean);
        } catch { return []; }
    }));
    // 같은 글이 여러 번 검색되어도 한 번만 표시하고 양쪽 검색 결과를 고르게 보여 준다.
    const seen = new Set();
    const hits = [];
    for (let i = 0; i < 4; i++) for (const list of lists) {
        const hit = list[i];
        if (!hit) continue;
        const key = hit.url.split('#')[0].replace(/\/$/, '');
        if (!seen.has(key)) { hits.push(hit); seen.add(key); }
    }
    return hits.slice(0, TOOL_SEARCH_LIMITS.results);
}

function cachedSearch(name, options) {
    if (!options.cache) return searchOne(name, options);
    const key = options.mode + ':' + name.toLowerCase();
    const entry = cache.get(key);
    if (entry && entry.until > Date.now()) return Promise.resolve(entry.hits);
    if (pending.has(key)) return pending.get(key);
    if (pending.size >= 24) return Promise.resolve([]);
    const request = searchOne(name, options).then(hits => {
        if (hits.length) {
            if (cache.size >= 128) cache.delete(cache.keys().next().value);
            cache.set(key, { hits, until: Date.now() + ttlMs });
        }
        return hits;
    }).finally(() => pending.delete(key));
    pending.set(key, request);
    return request;
}

export async function searchTeachingTool(rawQuery, options = {}) {
    const query = normalizeToolQuery(rawQuery);
    const names = toolNames(rawQuery);
    if (!names.length) return unverifiedResult(query);
    const settings = {
        fetchImpl: options.fetchImpl ?? fetch, timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        mode: Object.hasOwn(options, 'apiKey') ? 'legacy' : process.env.TEACHING_SEARCH_MODE || 'mcp',
        apiKey: options.apiKey ?? process.env.TAVILY_API_KEY,
        cache: !options.fetchImpl && process.env.NODE_ENV !== 'test',
    };
    const groups = await Promise.all(names.map(name => cachedSearch(name, settings)));
    if (!groups.every(group => group.length)) return unverifiedResult(query);
    const results = groups.flatMap(group => group.slice(0, Math.ceil(3 / groups.length)));
    const sources = [...new Set(results.map(hit => hit.provider))];
    const source = sources.length > 1 ? TOOL_SEARCH_SOURCES.combined : sources[0];
    const summary = groups.map((group, i) => names[i] + ' — ' + group.slice(0, 2)
        .map(hit => hit.content.slice(0, Math.floor(350 / groups.length))).join(' / ')).join('\n').slice(0, TOOL_SEARCH_LIMITS.summary);
    return { query, verified: true, source, results, summary };
}

// 브라우저가 보낸 검색 요약은 사용하지 않는다. 직접 검색한 이름으로 서버가 찾은 결과만 전달한다.
export async function resolveLessonToolEvidence(teachingTools, evidence) {
    const query = normalizeToolQuery(teachingTools);
    if (!query || !evidence?.verified || evidence.query !== query) return { query, source: 'unverified', verified: false, summary: '' };
    const { source, verified, summary } = await searchTeachingTool(teachingTools);
    return { query, source, verified, summary };
}
