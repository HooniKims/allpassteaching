import { z } from 'zod';
import catalog from '@/data/curriculum.json';
import { directStandardsFor } from '@/lib/direct-standards';
import { searchStandards } from '@/lib/curriculum/search';
import { subjectAreasForSelection } from '@/lib/curriculum/scope';
import { chatJson, UpstageError } from '@/lib/upstage/client';
import { standardsRecommendationMessages } from '@/lib/upstage/prompts';

const requestSchema = z.object({
    schoolLevel: z.enum(['elementary', 'middle', 'high']),
    grade: z.string().optional(),
    official: z.boolean().optional(),
    gradeBand: z.string().min(1),
    subject: z.string().min(1).optional(),
    subjects: z.array(z.string().min(1)).min(1).max(3).optional(),
    query: z.string().min(2),
}).superRefine((value, context) => {
    if (!value.subject && !value.subjects?.length) context.addIssue({ code: 'custom', path: ['subjects'], message: '과목을 한 개 이상 선택해주세요.' });
});
const responseSchema = z.object({ recommendations: z.array(z.object({ code: z.string(), score: z.number().min(0).max(100), reason: z.string().min(1), keyPhrase: z.string().min(1) })).min(1).max(5) });

export async function POST(request) {
    const parsed = requestSchema.safeParse(await request.json());
    if (!parsed.success) return Response.json({ code: 'invalid_request', issues: parsed.error.issues }, { status: 400 });
    const subjectAreas = subjectAreasForSelection({ schoolLevel: parsed.data.schoolLevel, subject: parsed.data.subject });
    const directCandidates = parsed.data.official && parsed.data.grade && parsed.data.subject
        ? directStandardsFor(parsed.data, parsed.data.query).slice(0, 30)
        : searchStandards(catalog, { ...parsed.data, subjectAreas }, 30);
    if (!directCandidates.length) return Response.json({ recommendations: [], directCandidates });
    try {
        const ranked = await chatJson({ messages: standardsRecommendationMessages({ query: parsed.data.query, candidates: directCandidates }), schema: responseSchema });
        const byCode = new Map(directCandidates.map(item => [item.code, item]));
        const recommendations = ranked.recommendations.flatMap(item => byCode.has(item.code) ? [{ ...byCode.get(item.code), score: item.score, reason: item.reason, keyPhrase: item.keyPhrase }] : []);
        return Response.json({ recommendations, directCandidates });
    } catch (error) {
        if (error instanceof UpstageError) return Response.json({ code: error.code, message: error.message, directCandidates }, { status: error.status });
        throw error;
    }
}
