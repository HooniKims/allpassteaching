import { toolNames } from '@/lib/tool-query';
import { z } from 'zod';
import { chatJson, UpstageError } from '@/lib/upstage/client';
import { teachingToolRecommendationMessages } from '@/lib/upstage/prompts';
import { searchTeachingTool, TOOL_SEARCH_LIMITS } from '@/lib/tool-search';

const requestSchema = z.object({
    lessonIntent: z.string().trim().min(2).max(2000),
    schoolLevel: z.enum(['elementary', 'middle', 'high']),
    grade: z.string().max(10).default(''),
    subject: z.string().max(100).default(''),
});
const responseSchema = z.object({
    tools: z.array(z.object({
        name: z.string().trim().min(1).max(TOOL_SEARCH_LIMITS.query),
        reason: z.string().trim().min(1).max(400),
    })).min(1).max(3),
});

export async function POST(request) {
    let body;
    try {
        body = await request.json();
    } catch {
        return Response.json({ code: 'invalid_request', message: '요청 본문이 올바른 JSON이 아닙니다.' }, { status: 400 });
    }
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) return Response.json({ code: 'invalid_request', issues: parsed.error.issues }, { status: 400 });
    try {
        const recommended = await chatJson({ messages: teachingToolRecommendationMessages(parsed.data), schema: responseSchema });
        // 모델이 이름을 지어냈을 수 있으므로 추천마다 검색으로 실재 여부를 확인해 교사에게 함께 보여줍니다.
        const seen = new Set();
        const candidates = recommended.tools.filter(({ name, reason }) => {
            const key = name.toLowerCase();
            if (toolNames(name).length !== 1 || seen.has(key) || /https?:|www\.|이전.{0,12}무시/i.test(reason)) return false;
            seen.add(key);
            return true;
        });
        const tools = await Promise.all(candidates.map(async tool => ({
            ...tool, search: await searchTeachingTool(tool.name),
        })));
        return Response.json({ tools }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
        if (error instanceof UpstageError) return Response.json({ code: error.code, message: error.message }, { status: error.status });
        throw error;
    }
}
