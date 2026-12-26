import { hasUnsupportedGrowthInference, unsupportedRecordClaimMessages } from './record-schema.js';

const personalInfo = /(?:학번|생년월일|주민등록번호|전화번호|연락처|(?:성명|이름)\s*[:：]|\d+\s*반\s*\d+\s*번|\d{6}[- ]?\d{7}|01[016789][\s.-]?\d{3,4}[\s.-]?\d{4}|[^\s@]+@[^\s@]+\.[^\s@]+)/u;
const evaluation = /(?:[A-F][+-]?|\d+)\s*등급|\d+\s*(?:점|\/\s*\d+|%)|또래보다|다른\s*학생보다|평균(?:보다|\s*이[상하])|뛰어(?:나|난|남)|우수(?:하|한|함)|훌륭(?:하|한|함)|탁월(?:하|한|함)|인성|품성|적극적|모범이\s*되/i;

export function recordContentIssue(value) {
    const text = value.normalize('NFKC');
    if (personalInfo.test(text)) return '이름, 학번, 연락처 등 개인을 알아볼 수 있는 정보는 빼 주세요.';
    if (evaluation.test(text) || unsupportedRecordClaimMessages(text).length) {
        return '점수나 순위, 성격에 대한 평가를 빼고 학생이 실제로 한 일을 적어 주세요.';
    }
    if (hasUnsupportedGrowthInference(text, false)) return '성장에 대한 판단은 빼고 학생이 무엇을 어떻게 바꿨는지 적어 주세요.';
    return '';
}

// 문장의 사실 관계가 바뀌지 않도록 아는 종결 표현만 다듬고 나머지는 그대로 둔다.
const endings = [
    [/(?:했|하였)(?:다|습니다|어요|음)$|(?:한다|합니다|해요)$/, '함'],
    [/썼(?:다|습니다|어요|음)$|(?:쓴다|씁니다)$/, '씀'],
    [/그렸(?:다|습니다|어요|음)$|그린다$/, '그림'],
    [/고쳤(?:다|습니다|어요|음)$|고친다$/, '고침'],
    [/만들었(?:다|습니다|어요|음)$|만든다$/, '만듦'],
    [/풀었(?:다|습니다|어요|음)$|푼다$/, '풂'],
    [/밝혔(?:다|습니다|어요|음)$|밝힌다$/, '밝힘'],
    [/(읽|찾|적)(?:[았었](?:다|습니다|어요|음)|는다|습니다)$/, '$1음'],
];

function formatSentence(sentence) {
    const clean = sentence.trim().replace(/[.。]+$/u, '').trim();
    if (!clean || /[!?]$/u.test(clean)) return clean;
    for (const [pattern, replacement] of endings) {
        if (pattern.test(clean)) return clean.replace(pattern, replacement) + '.';
    }
    return clean + '.';
}

// 독립 작성에서는 교사가 확인한 메모만 사용한다. 채점 승인이나 세특 기록을 생성하지 않는다.
export function prepareIndependentRecord({ subject, notes, confirmed }) {
    const course = subject.trim();
    if (!/[\p{L}]/u.test(course)) return { issue: '과목을 입력해 주세요.' };
    const issue = recordContentIssue(course + ' ' + notes);
    if (issue) return { issue };
    const sentences = notes.replace(/^[ \t]*(?:[-*•]|\d{1,2}[.)])[ \t]+/gmu, '')
        .split(/\r?\n|(?<=[.!?。])\s+/u)
        .map(line => formatSentence(line.replace(/\s+/gu, ' '))).filter(Boolean);
    const observations = [...new Set(sentences)].join(' ');
    if (observations.replace(/[^\p{L}\p{N}]/gu, '').length < 10 || observations.split(' ').length < 3) {
        return { issue: '학생이 어떤 자료를 다루고 무엇을 했는지 한 문장 이상 적어 주세요.' };
    }
    if (confirmed !== true) return { issue: '직접 확인한 내용인지 체크해 주세요.' };
    const text = observations.startsWith(course) ? observations : `${course} 시간에 ${observations}`;
    const outputIssue = recordContentIssue(text);
    return outputIssue ? { issue: outputIssue } : { text };
}
