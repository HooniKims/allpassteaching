import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { lessonPlanSchema } from '../lib/lesson-plan-schema.js';
import { chatJson, DEFAULT_UPSTAGE_MODEL, MINI_UPSTAGE_MODEL, resolveUpstageModel } from '../lib/upstage/client.js';
import { labelInstructionModelActivities, validateInstructionModelAlignment } from '../lib/instruction-model-alignment.js';
import { lessonPlanMessages } from '../lib/upstage/prompts.js';
import { instructionModels } from '../data/instruction-models.js';

const envText = await readFile('.env', 'utf8').catch(() => '');
for (const line of envText.split(/\r?\n/)) {
    const match = line.match(/^([^#=]+)=(.*)$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
}
const configured = process.env.UPSTAGE_BENCHMARK_MODELS?.trim() || [DEFAULT_UPSTAGE_MODEL, MINI_UPSTAGE_MODEL].join(',');
const models = [...new Set(configured.split(',').filter(value => value.trim()).map(resolveUpstageModel))];
const draft = {
    basics: { schoolLevel: 'elementary', grade: '6', subject: '과학', mode: 'single', sessions: 1, sessionMinutes: 40, intent: '식물의 구조와 기능을 관찰하고 증거를 바탕으로 설명한다.', studentNeeds: '관찰 기록 문장 틀이 필요한 학생을 지원한다.' },
    standards: [{ code: '6과11-02', text: '식물의 각 기관의 구조를 관찰하고, 기능을 알아보는 실험을 수행하여 식물 각 기관의 구조와 기능을 설명할 수 있다.', subject: '과학' }],
    instructionModel: instructionModels.find(item => item.id === 'inquiry'),
};

const results = [];
for (const model of models) {
    const started = performance.now();
    try {
        const value = await chatJson({ messages: lessonPlanMessages(draft), schema: z.unknown(), timeoutMs: 90000, model });
        const parsed = lessonPlanSchema.safeParse(value);
        const issues = parsed.success ? [] : parsed.error.issues.map(issue => issue.path.join('.'));
        if (parsed.success) {
            const plan = labelInstructionModelActivities(parsed.data, draft.instructionModel);
            if (plan.sessions.length !== 1 || plan.sessions[0].sessionMinutes !== 40 || plan.sessions[0].stages.reduce((sum, stage) => sum + stage.minutes, 0) !== 40) issues.push('수업 시간');
            if (plan.standards.length !== 1 || !Object.entries(draft.standards[0]).every(([key, expected]) => plan.standards[0][key] === expected)) issues.push('성취기준 원문');
            if (plan.instructionModel.id !== draft.instructionModel.id || !validateInstructionModelAlignment(plan, draft.instructionModel).success) issues.push('수업 모형');
            if (plan.supportStrategies.length < 2) issues.push('학습 지원');
        }
        results.push({ model, success: !issues.length, elapsedSeconds: Number(((performance.now() - started) / 1000).toFixed(2)), issues });
    } catch (error) {
        results.push({ model, success: false, elapsedSeconds: Number(((performance.now() - started) / 1000).toFixed(2)), issues: [error.code || 'generation_failed'] });
    }
}
console.table(results.map(({ model, success, elapsedSeconds }) => ({ model, success, elapsedSeconds })));
console.log(JSON.stringify(results, null, 2));
if (!results.length || results.some(result => !result.success)) process.exitCode = 1;
