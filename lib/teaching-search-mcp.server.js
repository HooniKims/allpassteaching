import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { toolNames } from './tool-query.js';

// 운영 함수 안에서 웹 검색 도구만 실행한다. 외부에서 접속할 MCP 포트를 열지 않는다.
const suffix = ' 수업 활용';
const inputSchema = {
    query: z.string().endsWith(suffix).refine(value => toolNames(value.slice(0, -suffix.length)).length === 1),
    type: z.literal('web'), count: z.literal(4), sort: z.literal('relevance'),
};

function webRequest(provider, { query, count }) {
    if (provider === 'naver') {
        const id = process.env.NAVER_SEARCH_API_KEY_ID?.trim();
        const key = process.env.NAVER_SEARCH_API_KEY?.trim();
        if (!id || !key) return null;
        const url = new URL('https://naverapihub.apigw.ntruss.com/search/v1/webkr');
        url.search = new URLSearchParams({ query, display: count, start: 1 });
        return { url, headers: { 'X-NCP-APIGW-API-KEY-ID': id, 'X-NCP-APIGW-API-KEY': key }, secrets: [id, key] };
    }
    if (provider === 'kakao') {
        const key = process.env.KAKAO_SEARCH_REST_API_KEY?.trim();
        if (!key) return null;
        const url = new URL('https://dapi.kakao.com/v2/search/web');
        url.search = new URLSearchParams({ query, size: count, page: 1, sort: 'accuracy' });
        return { url, headers: { Authorization: 'KakaoAK ' + key }, secrets: [key] };
    }
    return null;
}

async function searchWeb(provider, input, { fetchImpl, timeoutMs }) {
    const request = webRequest(provider, input);
    if (!request) return [];
    const response = await fetchImpl(request.url.href, {
        headers: request.headers, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return [];
    const body = await response.text();
    if (body.length > 5_000_000 || request.secrets.some(secret => body.includes(secret))) return [];
    const data = JSON.parse(body);
    const rows = provider === 'naver' ? data.items : data.documents;
    if (!Array.isArray(rows)) return [];
    return rows.slice(0, input.count).map(row => ({
        title: row.title, url: row.link ?? row.url, snippet: row.description ?? row.contents, datetime: row.datetime,
    }));
}

export async function callEmbeddedTool(provider, params, options) {
    const server = new McpServer({ name: provider, version: '1.0.0' });
    const client = new Client({ name: 'allpass-teaching', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    server.registerTool(provider + '_search', { inputSchema }, async input => {
        const results = await searchWeb(provider, input, options);
        return { content: [{ type: 'text', text: JSON.stringify({ provider, type: 'web', results }) }] };
    });
    try {
        await server.connect(serverTransport);
        await client.connect(clientTransport);
        return await client.callTool(params, undefined, { timeout: options.timeoutMs });
    } finally {
        await client.close();
        await server.close();
    }
}
