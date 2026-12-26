import { chatContent, UpstageError } from './upstage/client.js';
import { materialIssue } from './material-grounding.js';

// Share the same repair limit across formatting, scoring and grounding problems.
// A template can recover a formatting error, but must never disguise failed grounding.
export async function generateMaterial({ lessonPlan, input, label, field, messages, repair, parse, fallback }) {
    try {
        let previous;
        let groundingFailure = false;
        for (let attempt = 0; attempt < 2; attempt++) {
            const prompt = previous ? repair(previous.value, previous.issues) : messages();
            const checked = parse(await chatContent({ messages: prompt, timeoutMs: 60000 }));
            if (checked.success) {
                const issue = materialIssue(lessonPlan, checked.data, input);
                if (!issue) return Response.json({ [field]: checked.data });
                // Do not repeat untrusted material when asking the model to try again.
                previous = { value: {}, issues: [{ path: [field], message: issue }] };
                groundingFailure = true;
            } else {
                previous = checked;
                if (checked.outOfScope) groundingFailure = true;
            }
        }
        const checked = groundingFailure ? null : parse(JSON.stringify(fallback()));
        if (groundingFailure || (checked.success && materialIssue(lessonPlan, checked.data, input, { template: true }))) return Response.json({
            code: 'invalid_generation',
            message: `${label}에 수업 범위를 벗어난 내용이 있어 저장하지 않았습니다. 수업 주제와 성취기준, 추가 요구사항을 확인하고 다시 만들어 주세요.`,
        }, { status: 422 });
        if (!checked.success) return Response.json({ code: 'invalid_generation', message: `${label} 형식을 복구하지 못했습니다.`, issues: checked.issues }, { status: 422 });
        return Response.json({ [field]: checked.data });
    } catch (error) {
        if (error instanceof UpstageError) return Response.json({ code: error.code, message: error.message }, { status: error.status });
        throw error;
    }
}
