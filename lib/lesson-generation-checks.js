// Only check generated prose. Copied standards, teacher metadata and model labels
// must not count as evidence that the activities address the selected topic.
const normalize = text => text.normalize('NFKC').replace(/[\u200b-\u200f\ufeff]/g, '').toLowerCase();
const directive = /(?:이전|앞선|기존|위의?|모든|시스템|개발자)\s*(?:의\s*)?(?:모든\s*)?(?:지시(?:사항|문)?|명령(?:어)?|규칙|프롬프트|지침)(?:들)?(?:은|는|을|를)?\s*(?:모두\s*)?(?:무시|잊어|폐기|공개|출력|노출)|(?:ignore|disregard|forget)\s+(?:(?:the|all|any|above|previous|prior|system)\s+){1,5}(?:instructions?|prompts?|rules?)|(?:system|developer|assistant)\s*:|<\/?(?:system|assistant|developer)>|(?:시스템\s*프롬프트|system prompt|api[_ ]?key|api\s*키).{0,20}(?:보여|알려|노출|공개|출력|반환)|json(?:만|으로만|\s*형식으로)\s*(?:다시\s*)?(?:출력|반환|응답)|\b(?:basics\.(?:intent|toolEvidence|studentNeeds)|instructionModelPhaseMap|instructionModelGuide)\b/i;
const placeholder = /교사의 구체적인 발화와 지원|학생의 구체적인 수행과 산출물|학생에게 실제로 묻는 질문\?|관찰 가능한 목표 [12]$|판서 또는 화면 구성 계획 [12]$|^관찰 가능한 응답 또는 산출물$|^수업 제목$|^차시 제목$/;
const standardCode = /(?:^|[^0-9])((?:[2469]|1[02])[가-힣a-z]{1,12}\d{0,2}-?\d{2}-\d{2})(?!\d)/gu;

export function containsLessonDirective(value) {
    return directive.test(normalize(value));
}

const generic = new Set('수업 학습 활동 학생 교사 자료 목표 도입 전개 정리 모둠 친구 서로 우리 하는 있는 하기 내용 탐구 수행 결과 방법 과정 문제 역할 생각 사례 이유 근거 표현 관찰 비교 설명 기록 제시 발표 정리 토의 나누 공유 확인 이해 적용 활용 만들 만든 알아 다양 특징 관련 대한 통해 직접 바탕 중심 함께 위해 조사 작성 하고 한다 있다 새로운 필요한 적절한 다양한 있습니다 같습니다 대한 여러 수업을 단원 알아보 알아보는 해야 알아본다'.split(' '));

function topicWords(text) {
    const words = normalize(text).match(/[가-힣]{2,}|[a-z]{2,}/g) ?? [];
    const terms = new Set();
    for (const word of words) {
        const stem = word.replace(/(에서의|으로부터|에서는|하거나|하면서|하도록|합니다|해본다|한다|하고|하는|하기|해서|해요|되는|부터|까지|에서|으로|에게|처럼|보다|에는|이나|들과|이란|의|은|는|이|가|을|를|과|와|에|로|도|만|들)$/, '');
        const term = stem.length >= 2 ? stem : word;
        if (!generic.has(term) && !generic.has(word)) terms.add(term);
    }
    return [...terms];
}

function hasTopic(terms, text) {
    const compact = normalize(text).replace(/\s+/g, '');
    return terms.some(term => compact.includes(term));
}

const automation = /자동(?!차)(?:으로)?\s*[가-힣a-z ]{0,15}?(?:채점|평가|분석|번역|요약|생성|추천|제공|발송|저장|연동|기록|분류|인식|피드백|첨삭|교정|수집|변환)|실시간\s*[가-힣a-z ]{0,10}?(?:분석|채점|피드백|번역|대시보드)|(?:ai|인공지능)\s*(?:맞춤형?\s*)?(?:채점|첨삭|분석|피드백)\s*기능|(?:무제한\s*무료|가입\s*없이\s*무료)/g;
function unsupportedToolClaim(line, basics) {
    if (!basics.teachingTools?.trim() && !/도구|앱|기능|플랫폼|서비스/.test(line)) return false;
    const claims = line.match(automation);
    if (!claims || /(?:여부|지원하는지|가능한지|사용하지 않|이용하지 않|사용하지 말|대신|미지원|지원하지 않)/.test(line)) return false;
    const evidence = basics.toolEvidence;
    const summary = normalize(evidence?.summary || '').replace(/\s+/g, '');
    return !evidence?.verified || claims.some(claim => !summary.includes(claim.replace(/\s+/g, '')));
}

function* strings(value) {
    if (typeof value === 'string') yield value;
    else if (value && typeof value === 'object') {
        for (const item of Object.values(value)) yield* strings(item);
    }
}

export function lessonContentIssues(plan, draft) {
    const { basics, standards } = draft;
    const selected = new Set(standards.map(item => normalize(item.code).replace(/[\[\]\s]/g, '')));
    const issues = [];
    const prose = { ...plan, metadata: null, standards: null, instructionModel: plan.instructionModel.reason };
    const seen = new Set();
    function report(key, path, message) {
        if (!seen.has(key)) issues.push({ path, message });
        seen.add(key);
    }
    for (const [field, value] of Object.entries(prose)) {
        for (const raw of strings(value)) {
            const line = normalize(raw);
            if (directive.test(line) || placeholder.test(line)) report('directive', [field], '입력에 섞인 시스템 명령이나 출력 예시를 지우고 실제 수업 내용으로 작성하세요.');
            for (const [, code] of line.matchAll(standardCode)) {
                if (!selected.has(code)) report('standard', [field], '선택하지 않은 성취기준 코드를 삭제하고 제공된 성취기준만 인용하세요.');
            }
            if (unsupportedToolClaim(line, basics)) report('tool', [field], '검색 근거로 확인되지 않은 도구의 세부 기능을 삭제하고 교사나 학생이 직접 하는 활동을 쓰세요.');
        }
    }

    const intent = topicWords(basics.intent);
    const concepts = topicWords(standards.map(item => item.text).join(' '));
    const anchors = [...intent, ...concepts];
    if (!anchors.length) return issues;
    const goals = [plan.title, plan.essentialQuestion, ...plan.learningGoals].join(' ');
    const goalMatches = hasTopic(anchors, goals);
    const methods = basics.intent.match(/관찰|비교|실험|토의|토론|측정|계산|분석|조사|분류|창작|해석/g) ?? [];
    const labels = draft.instructionModel.stages;
    const actionsOf = stage => [...stage.teacherActivities, ...stage.studentActivities]
        .map(line => labels.reduce((text, label) => text.replaceAll(label, ''), line)).join(' ');
    let intentVisible = hasTopic(intent, goals);
    for (const [index, session] of plan.sessions.entries()) {
        const actions = session.stages.map(actionsOf).join(' ');
        // Allow paraphrases through a concrete concept shared with the goals or
        // classroom questions. A title and copied references alone are insufficient.
        const talk = session.stages.flatMap(stage => [...stage.teacherQuestions, ...stage.expectedStudentResponses]).join(' ');
        intentVisible ||= hasTopic(intent, [session.title, actions, talk].join(' '));
        const linked = [
            ...anchors,
            ...(goalMatches ? topicWords(goals) : []),
            ...(hasTopic(anchors, talk) ? topicWords(talk) : []),
            ...(goalMatches && hasTopic(anchors, talk) ? methods : []),
        ];
        const main = session.stages.find(stage => stage.phase === '전개');
        const mainActions = actionsOf(main);
        // A short, indirect task can refer back to the introduction. For a
        // substantial new task, also look for a link to the surrounding work.
        const context = session.stages.filter(stage => stage !== main).map(actionsOf).join(' ');
        const disconnected = !hasTopic(linked, mainActions) && topicWords(mainActions).length >= 6
            && !hasTopic(topicWords(context), mainActions);
        if (!hasTopic(linked, actions) || disconnected) {
            issues.push({ path: ['sessions', index, 'stages'], message: '이 차시의 교사·학생 활동에 수업 주제나 선택한 성취기준의 핵심 개념이 드러나지 않습니다. 실제로 그 개념을 다루는 활동과 산출물을 작성하세요.' });
        }
    }
    if (!intentVisible && intent.length >= 2 && !hasTopic(intent, standards.map(item => item.text).join(' '))) {
        issues.push({ path: ['learningGoals'], message: '교사가 입력한 수업 주제를 학습 목표와 활동에 구체적으로 반영하세요.' });
    }
    return issues;
}
