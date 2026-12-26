import { z } from 'zod';
import { teachingSourceSchema } from '@/lib/direct-source';
import { withoutQuestionNumbering, worksheetGenerationRequestSchema, worksheetOutputSchema } from '@/lib/worksheet-schema';
import { worksheetFormats, worksheetFormatById } from '@/lib/worksheet-formats';
import { generateMaterial } from '@/lib/generate-material';
import { repairWorksheetMessages, worksheetMessages } from '@/lib/workflow-prompts';
import { createWorksheetFallback } from '@/lib/worksheet-fallback';
import { integrationEvidenceIssues } from '@/lib/integration-evidence';

const requestSchema = z.object({ lessonPlan: teachingSourceSchema, selectedFormatId: z.enum(worksheetFormats.map(item => item.id)), generationRequest: worksheetGenerationRequestSchema });

function parseWorksheet(content, lessonPlan, selectedFormatId, generationRequest) {
    try {
        const value = JSON.parse(content);
        const parsed = worksheetOutputSchema.safeParse(value);
        if (!parsed.success) return { success: false, value, issues: parsed.error.issues };
        const format = worksheetFormatById(selectedFormatId);
        if (parsed.data.formatId !== selectedFormatId || parsed.data.formatName !== format.name) return { success: false, value, issues: [{ path: ['formatId'], message: '교사가 선택한 학습지 형식과 다릅니다.' }] };
        if (JSON.stringify(parsed.data.standards) !== JSON.stringify(lessonPlan.standards)) return { success: false, value: {}, outOfScope: true, issues: [{ path: ['standards'], message: '지도안의 성취기준 원문과 다릅니다.' }] };
        if (JSON.stringify(parsed.data.generationRequest) !== JSON.stringify(generationRequest)) return { success: false, value, issues: [{ path: ['generationRequest'], message: '교사가 입력한 생성 요청과 다릅니다.' }] };
        const generatedTypes = new Set(parsed.data.document.sections.flatMap(section => section.questions).map(question => question.type));
        const missingType = generationRequest.questionTypes.find(type => !generatedTypes.has(type));
        if (missingType) return { success: false, value, issues: [{ path: ['document', 'sections'], message: `${missingType} 유형 문항이 생성 결과에 없습니다.` }] };
        const questions = parsed.data.document.sections.flatMap(section => section.questions);
        const integrationIssues = integrationEvidenceIssues(lessonPlan, questions);
        if (integrationIssues.length) return { success: false, value, issues: integrationIssues.map(issue => ({
            path: ['document', 'sections'],
            message: issue.kind === 'disciplinary' ? `${issue.subject} 교과의 고유한 관점과 방법을 확인하는 문항이 필요합니다.` : '두 교과의 근거를 함께 사용해 통합 설명이나 공동 산출물을 만드는 문항이 필요합니다.',
        })) };
        return { success: true, data: withoutQuestionNumbering(parsed.data) };
    } catch (error) {
        return { success: false, value: content, issues: [{ path: [], message: `JSON 파싱 오류: ${error instanceof Error ? error.message : '올바른 JSON이 아닙니다.'}` }] };
    }
}

export async function POST(request) {
    let body;
    try { body = await request.json(); } catch { return Response.json({ code: 'invalid_request', message: '요청 본문이 올바른 JSON이 아닙니다.' }, { status: 400 }); }
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) return Response.json({ code: 'invalid_request', issues: parsed.error.issues }, { status: 400 });
    const { lessonPlan, selectedFormatId, generationRequest } = parsed.data;
    return generateMaterial({
        lessonPlan, input: generationRequest, label: '학습지', field: 'worksheet',
        messages: () => worksheetMessages(lessonPlan, selectedFormatId, generationRequest),
        repair: (invalid, issues) => repairWorksheetMessages(lessonPlan, selectedFormatId, generationRequest, invalid, issues),
        parse: content => parseWorksheet(content, lessonPlan, selectedFormatId, generationRequest),
        fallback: () => createWorksheetFallback(lessonPlan, selectedFormatId, generationRequest),
    });
}
