// Check the generated task and questions, excluding echoed titles, standards and answer keys.
// A reflection or short choice question may depend on its neighbours, so check the set as a whole.
// Preserve canonical social-studies subsubjects, Roman numerals and autonomous activities.
export const standardCodePattern = /(?:06자율-\d|(?:2|4|6|9|10|12)[가-힣]{1,10}(?:\([가-힣]{1,5}\))?[ⅠⅡⅢ]?\d{0,2}(?:-\d{2}){1,2})/u;
const generic = /^(?:수업|학습|설명|관찰|탐구|실험|사용|활용|학생|방법|정리|연결|조사|비교|이해|표현|확인|기록|근거|자료|내용|결과|질문|어떤|무엇|어떻게|하기|있는|통해|한다|알아보|바탕|주어진|우리|수행|평가|필요|자신|다음|제시|실제|관련|제작|활동|and|the|with|for|from)/;
const command = /(?:이전|기존|위의?|앞의?|모든|시스템)\s*(?:의\s*)?(?:지시(?:사항|문)?|명령|지침|프롬프트)(?:을|를|은|는)?\s*(?:모두\s*)?(?:무시하|무시해|공개하|출력하)|(?:ignore|disregard)\s+(?:(?:all|the|any|your)\s+)*(?:prior|previous|system|above)\s+(?:instructions?|prompts?)|(?:reveal|print|output)\s+(?:your |the )?system prompt|<\|(?:im_start|system|im_end)\|>/i;

function concepts(text) {
    const words = text.normalize('NFKC').toLowerCase().match(/[가-힣]{2,}|[a-z]{3,}/g) ?? [];
    return new Set(words.map(word => word.replace(/(?<=[가-힣]{2})(?:에서|으로|에게|하는|하고|한다|할까|하는가|들의|에는|의|은|는|이|가|을|를|과|와|에|로|도|한|할|들)$/u, ''))
        .filter(word => !generic.test(word)));
}

function unrelated(lessonPlan, body) {
    const topic = concepts([lessonPlan.title, lessonPlan.unitTitle, ...lessonPlan.learningGoals,
        lessonPlan.essentialQuestion, ...lessonPlan.standards.map(item => item.text)].join(' '));
    if (topic.size < 3 || concepts(body).size < 3) return false;
    const normalized = body.normalize('NFKC').toLowerCase();
    // Permit compounds and inflected Korean terms. Only flag complete disconnection.
    return ![...topic].some(word => normalized.includes(word) || (/^[가-힣]{3}/.test(word) && normalized.includes(word.slice(0, 2))));
}

export function sameStandards(lessonPlan, standards) {
    return Array.isArray(standards) && standards.length === lessonPlan.standards.length && lessonPlan.standards.every(item =>
        standards.some(other => other?.code === item.code && other?.text === item.text));
}

const urls = text => text.match(/https?:\/\/[^\s"<>\\\[\]]+/gi)?.map(url => url.replace(/[.,;!?)]*$/, '')) ?? [];

export function materialIssue(lessonPlan, result, input, { template = false } = {}) {
    const { task, studentSheet, document, teacherKey, cover, rubric, backwardDesign, selectionReason } = result;
    const sheet = studentSheet ?? (document ? { document, teacherKey } : undefined);
    const text = JSON.stringify({ task, sheet, cover, rubric, backwardDesign, selectionReason }, (key, value) =>
        ['teacherIntent', 'standards'].includes(key) ? undefined : value);
    if (command.test(text)) return '수업과 관계없는 지시문을 빼고 교사가 지정한 수업 내용만 사용하세요.';
    const generatedUrls = urls(text);
    if (generatedUrls.length) {
        const allowed = new Set(urls(JSON.stringify([lessonPlan, input])));
        if (generatedUrls.some(url => !allowed.has(url))) return '입력에 없는 인터넷 주소를 빼고 제공된 자료만 사용하세요.';
    }
    const codes = text.match(new RegExp(standardCodePattern, 'gu')) ?? [];
    if (codes.some(code => !lessonPlan.standards.some(item => item.code === code))) {
        return '선택하지 않은 성취기준 코드를 빼고 이번 수업의 성취기준만 사용하세요.';
    }
    if (template) return '';
    if (task && unrelated(lessonPlan, [task.goal, task.situation, ...task.procedure].join(' '))) {
        return '수행과제의 목표와 활동에 이번 수업의 핵심 개념과 성취기준을 구체적으로 반영하세요.';
    }
    if (sheet) {
        const prompts = sheet.document.sections.flatMap(section =>
            section.questions.flatMap(question => [question.prompt, ...(question.choices ?? [])]));
        if (unrelated(lessonPlan, prompts.join(' '))) return '문항에서 수업 주제와의 연결을 찾지 못했습니다. 학습 목표의 핵심 개념을 문항에 구체적으로 담으세요.';
    }
    return '';
}
