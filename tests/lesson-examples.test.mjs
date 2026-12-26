import { afterEach, expect, test, vi } from 'vitest';
import JSZip from 'jszip';
import catalog from '@/data/curriculum.json';
import { lessonExamples } from '@/lib/lesson-examples';
import { buildLessonPlanGenerationRequest, hasGenerationInputChanged } from '@/lib/lesson-input';
import { lessonPlanSchema } from '@/lib/lesson-plan-schema';
import { sanitizeLessonSnapshot } from '@/lib/workflow-storage-allowlist';
import { buildHwpx } from '@/lib/export/hwpx';
import { POST } from '@/app/api/generate-plan/route';
import { chatContent } from '@/lib/upstage/client';

vi.mock('@/lib/upstage/client', async importOriginal => ({ ...await importOriginal(), chatContent: vi.fn() }));
afterEach(() => vi.resetAllMocks());

test('중학교 국어를 첫 화면에 두고 세 학교급을 한 번씩 보여 준다', () => {
    expect(lessonExamples.map(item => item.draft.basics.schoolLevel)).toEqual(['middle', 'elementary', 'high']);
    expect(lessonExamples[0].draft.basics.subject).toBe('국어');
    expect(new Set(lessonExamples.map(item => item.id)).size).toBe(3);
});

test.each(lessonExamples)('$label 예시는 교과별 원문, 수정본과 복원용 원본, 생성 조건을 갖춘다', ({ draft }) => {
    const { plan, basics, originalPlan } = draft;
    expect(draft).toMatchObject({ step: 4, maxReached: 4 });
    expect(lessonPlanSchema.parse(plan)).toEqual(plan);
    expect(plan).toEqual(originalPlan);
    expect(plan.sessions[0].stages).not.toBe(originalPlan.sessions[0].stages);
    const saved = sanitizeLessonSnapshot(draft);
    expect(saved.plan).toEqual(plan);
    expect(hasGenerationInputChanged(saved, saved.generatedFrom)).toBe(false);
    for (const { code, text } of plan.standards) {
        expect(catalog).toContainEqual(expect.objectContaining({
            code, text, subject: basics.mappedSubjects[0], schoolLevel: basics.schoolLevel,
        }));
    }
});

test.each(lessonExamples)('$label 예시를 생성 API에서 보정 없이 다시 열 수 있다', async ({ draft }) => {
    chatContent.mockResolvedValue(JSON.stringify(draft.plan));
    const response = await POST(new Request('http://localhost/api/generate-plan', {
        method: 'POST', body: JSON.stringify(buildLessonPlanGenerationRequest(draft)),
    }));
    expect(response.status).toBe(200);
    expect(chatContent).toHaveBeenCalledTimes(1);
    expect((await response.json()).plan).toEqual(draft.plan);
});

test.each(lessonExamples)('$label 예시의 약안과 세안을 실제 HWPX로 내보낸다', async ({ draft: { plan } }) => {
    for (const variant of ['brief', 'detailed']) {
        const zip = await JSZip.loadAsync(await buildHwpx(plan, { variant }));
        const xml = await zip.file('Contents/section0.xml').async('string');
        const doc = new DOMParser().parseFromString(xml, 'application/xml');
        expect(doc.querySelector('parsererror')).toBeNull();
        const content = doc.documentElement.textContent;
        expect(content).toContain(plan.title);
        expect(content).toContain(plan.standards[0].code);
        expect(content.includes(plan.detailedPlan.teacherIntent)).toBe(variant === 'detailed');
    }
});
