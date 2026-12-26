import { instructionModels } from '../data/instruction-models.js';
import { recommendForTeacher } from './teacher-model-guides.js';
import { requestDocument } from './linked-materials.js';
import { buildLessonPlanGenerationRequest, createGenerationSnapshot } from './lesson-input.js';

export async function quickLesson(basics, { signal, update }) {
    const { schoolLevel, grade, subject, intent } = basics;
    const gradeBand = schoolLevel === 'elementary' ? Number(grade) <= 2 ? '1-2' : Number(grade) <= 4 ? '3-4' : '5-6'
        : schoolLevel === 'middle' ? '7-9' : '10-12';
    update({ currentItem: { label: '교육과정에서 성취기준 찾기' } });
    const recommendations = await requestDocument('recommend-standards', {
        schoolLevel, gradeBand, grade, subject, subjects: basics.mappedSubjects, query: intent.trim(),
        official: basics.subjectMode !== 'custom',
    }, 'recommendations', signal);
    const best = recommendations.toSorted((a, b) => b.score - a.score)[0];
    if (!best?.code || !best.text) throw new Error('알맞은 성취기준을 찾지 못했어요. 성취기준 찾기에서 직접 골라 주세요.');
    const models = instructionModels.filter(model => model.id !== 'integrated');
    const [suggested] = recommendForTeacher(models, intent);
    const instructionModel = models.find(model => model.id === (suggested?.id ?? 'subject-specific'));
    const selected = { basics: { ...basics, error: '' }, standards: [best], instructionModel, step: 4, maxReached: 4 };
    update({ currentItem: { label: best.code + ' · ' + instructionModel.name + ' 지도안 작성' } });
    const plan = await requestDocument('generate-plan', buildLessonPlanGenerationRequest(selected), 'plan', signal);
    return { ...selected, plan, originalPlan: structuredClone(plan), generatedFrom: createGenerationSnapshot(selected) };
}
