import { z } from 'zod';
import { instructionModels } from '../data/instruction-models.js';
import { lessonPlanSchema } from './lesson-plan-schema.js';
import { directStandardsFor } from './direct-standards.js';

const shortText = z.string().trim().min(1).max(300);
const prose = z.string().trim().min(1).max(2000);

const directSourceSchema = z.strictObject({
    sourceKind: z.literal('direct'),
    schoolLevel: z.enum(['elementary', 'middle', 'high']),
    grade: z.string().regex(/^[1-6]$/),
    subject: shortText,
    title: z.string().trim().min(2).max(200),
    essentialQuestion: prose,
    learningGoals: z.array(prose).min(1).max(10),
    standards: z.array(z.strictObject({ code: shortText, text: prose, subject: shortText })).min(1).max(10),
    instructionModel: z.strictObject({ id: shortText, name: shortText, reason: prose }),
}).superRefine((source, ctx) => {
    const model = source.instructionModel;
    if (model.id === 'integrated' || !instructionModels.some(item => item.id === model.id && item.name === model.name)) {
        ctx.addIssue({ code: 'custom', path: ['instructionModel'], message: '한 과목의 수업 모형을 선택해 주세요.' });
    }
    const available = new Map(directStandardsFor(source).map(item => [item.code, item.text]));
    for (const [index, standard] of source.standards.entries()) {
        if (source.subject !== standard.subject || available.get(standard.code) !== standard.text) {
            ctx.addIssue({ code: 'custom', path: ['standards', index], message: '해당 과목의 서로 다른 성취기준 원문을 선택해 주세요.' });
        }
        available.delete(standard.code);
    }
});

export const teachingSourceSchema = z.union([lessonPlanSchema, directSourceSchema]);
