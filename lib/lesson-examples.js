import { instructionModels } from '../data/instruction-models.js';
import { createGenerationSnapshot, emptyToolEvidence, normalizeLessonMetadata } from './lesson-input.js';
import { catalogSubjectsFor } from './subject-options.js';

// 편집기와 생성 API가 같은 수업 정보를 사용한다. 예시는 네트워크 요청 없이 열린다.
function example({
    id, label, schoolLevel, grade, subject, sessionMinutes, modelId, modelReason, standard,
    intent, studentNeeds, title, stages, nextSessionConnection, detailedPlan, ...content
}) {
    const instructionModel = instructionModels.find(item => item.id === modelId);
    const basics = {
        schoolLevel, grade, subject, displaySubject: subject, subjectMode: 'official',
        mappedSubjects: catalogSubjectsFor(schoolLevel, grade, subject),
        lessonType: 'single', integrationSubject: '', mode: 'single', sessions: 1, sessionMinutes,
        intent, studentNeeds, teachingTools: '', toolEvidence: { ...emptyToolEvidence },
        metadata: normalizeLessonMetadata(), error: '',
    };
    const standards = [{ ...standard, subject }];
    const plan = {
        ...content, title, schoolLevel, grade, subject, metadata: { ...basics.metadata },
        standards: structuredClone(standards),
        instructionModel: { id: modelId, name: instructionModel.name, reason: modelReason },
        sessions: [{
            id, order: 1, title, sessionMinutes, nextSessionConnection,
            stages: stages.map(stage => ({ remarks: [], ...stage })),
        }],
        detailedPlan: {
            ...detailedPlan,
            references: [`2022 개정 교육과정 ${basics.mappedSubjects[0]}과 [${standard.code}]`],
        },
    };
    const draft = {
        step: 4, maxReached: 4, basics, standards, instructionModel: structuredClone(instructionModel),
        plan, originalPlan: structuredClone(plan),
    };
    return { id, label, draft: { ...draft, generatedFrom: createGenerationSnapshot(draft) } };
}

const library = example({
    id: 'library', label: '점심시간 도서관',
    schoolLevel: 'middle', grade: '2', subject: '국어', sessionMinutes: 45,
    standard: { code: '9국01-07', text: '토의에서 다양한 의견을 교환하여 대안을 마련하고 문제를 해결한다.' },
    modelId: 'discussion',
    modelReason: '도서관을 쓰는 두 모임의 사정을 듣고, 상대의 의견을 반영해 처음 제안을 고쳐 보는 데 알맞다.',
    intent: '점심시간 도서관에서 조용히 책을 읽고 싶은 학생과 낭독 모임이 함께 지킬 수 있는 이용안을 토의로 만든다.',
    studentNeeds: '먼저 말한 학생의 의견을 그대로 따르기 쉬워 각자 생각을 적을 시간을 둔다.',
    title: '점심시간 도서관에서 소리 내어 읽어도 될까?',
    unitTitle: '다른 의견을 들으며 함께 문제 풀기',
    essentialQuestion: '친구의 말을 듣고 나서 내 제안의 어느 부분을 바꾸었나요?',
    learningGoals: ['다른 의견을 낸 친구가 중요하게 여기는 점을 자기 말로 설명한다.', '서로의 요구를 반영한 도서관 이용안을 제안하고 수정한 이유를 밝힌다.'],
    materials: ['두 모임의 의견 카드', '월요일부터 금요일까지의 빈 시간표', '개인 메모지와 모둠 제안서'],
    stages: [
        {
            phase: '도입', learningElement: '쟁점 확인', minutes: 7,
            teacherActivities: ['쟁점 확인을 위해 점심시간에 30분만 여는 방 하나짜리 도서관을 소개한다.', '“날마다 조용히 읽고 싶어요.”와 “주 2회는 친구들과 소리 내어 읽고 싶어요.”를 차례로 읽는다.'],
            studentActivities: ['혼자 읽고 싶은 학생과 낭독 모임의 바람을 나란히 적는다.', '짝과 쟁점 확인 메모를 바꾸어 읽고 첫 해결안을 적는다.'],
            teacherQuestions: ['‘금지’나 ‘허용’ 중 하나만 고른다면 누가 어떤 기회를 잃을까요?'],
            expectedStudentResponses: ['낭독을 금지하면 같이 읽을 기회가 없고, 늘 허용하면 조용히 읽을 시간이 없어요.'],
            materialsAndNotes: ['가상의 도서관 상황을 제시한다. 실제 학교의 규칙을 정답으로 삼지 않는다.'],
            supportNotes: ['두 의견 카드에서 각 모임이 원하는 행동에 밑줄을 긋게 한다.'],
        },
        {
            phase: '전개', learningElement: '근거 탐색 · 토의·토론', minutes: 30,
            teacherActivities: ['근거 탐색 자료로 하루 15분 이상 조용히 읽고 싶다는 의견과 낭독에는 한 번에 10분이 필요하다는 의견을 보탠다.', '토의·토론 중에는 앞사람의 의견을 요약해 확인하고 나서 자기 대안을 말하도록 한다.', '두 모둠이 시간표를 교환해 한 가지씩 불편한 점을 짚게 한다.'],
            studentActivities: ['두 모임에 꼭 필요한 시간을 표시하고 한 주의 이용표를 만든다.', '근거 탐색 자료를 들고 네 명씩 토의·토론을 하며 두 가지 시간표를 비교한다.', '다른 모둠의 질문을 듣고 고친 칸에 별표를 한다.'],
            teacherQuestions: ['화요일 점심시간이 시작되고 5분 뒤에 온다면 어떻게 사용하나요?', '읽는 방식을 바꾸는 데 걸리는 시간은 어디에 넣을까요?'],
            expectedStudentResponses: ['화·목 첫 10분은 낭독하고, 5분 동안 자리를 정돈한 다음 15분은 조용히 읽어요.', '다른 날은 30분 내내 조용히 읽을 수 있어요.'],
            materialsAndNotes: ['조건 확인 5분, 모둠 토의 15분, 시간표 교환과 수정 10분으로 진행한다.'],
            supportNotes: ['“네가 꼭 필요한 시간은 ___이구나. 그러면 ___은 어떨까?”라는 문장 틀을 제공한다.'],
        },
        {
            phase: '정리', learningElement: '정리', minutes: 8,
            teacherActivities: ['칠판에 서로 다른 두 시간표를 붙이고 공통으로 지킨 조건을 찾게 한다.', '개별 정리 메모에 처음 생각과 바뀐 이유를 쓰게 한다.'],
            studentActivities: ['친구의 의견을 듣고 바꾼 시간표 한 칸을 소개한다.', '자신의 제안을 바꾼 친구의 말과 바뀐 내용을 두 문장으로 정리한다.'],
            teacherQuestions: ['누구의 어떤 말이 시간표의 한 칸을 바꾸었나요?'],
            expectedStudentResponses: ['친구가 바로 조용해지기는 어렵다고 해서 낭독 뒤에 정돈 시간을 넣었어요.'],
            materialsAndNotes: ['개인의 발언 횟수보다 상대 의견을 반영한 과정을 살핀다.'],
            supportNotes: ['문장을 쓰기 어려우면 시간표 두 곳을 연결한 뒤 말로 설명하게 한다.'],
        },
    ],
    nextSessionConnection: '다음 시간에 이용안을 처음 읽는 학생도 따라 할 수 있도록 도서관 안내문을 쓴다.',
    assessment: [{
        element: '서로 다른 요구를 반영한 대안 조정',
        method: '모둠 토의를 관찰하고 시간표의 수정 표시와 개인 메모를 함께 읽는다.',
        evidence: '친구의 요구, 바꾼 시간대, 바꾼 이유가 서로 이어진다.',
        feedback: '바꾸기 전과 후의 시간표를 나란히 놓고 누구에게 어떤 시간이 생겼는지 설명해 보세요.',
        levelFeedback: {
            needsSupport: '두 모임 중 한 곳만 고른 것 같아요. 다른 모임의 카드에서 꼭 필요한 시간을 찾아볼까요?',
            meets: '두 모임의 시간을 모두 확보했네요. 그 시간을 정한 이유도 안내문에 남겨 보세요.',
            exceeds: '정돈 시간까지 고려했군요. 금요일만 20분 동안 문을 열면 어떤 대안이 가능할까요?',
        },
    }],
    supportStrategies: ['말하기 전에 모두가 첫 제안을 쓴다. 말하기가 부담스러우면 짝이 메모를 대신 읽는다.', '먼저 마친 모둠은 운영 시간이 줄어드는 날의 예외 규칙을 만든다.'],
    reflectionPrompt: '처음에 조용히 듣던 학생의 의견이 최종 시간표에 들어간 순간은 언제였는가?',
    detailedPlan: {
        teacherIntent: '토의에서 상대의 말을 정확히 듣는 일이 실제 결정에 어떤 차이를 만드는지 시간표 한 칸의 변화로 드러낸다.',
        unitOverview: '생활 속 갈등에서 서로 다른 요구를 찾고 토의로 대안을 마련한다. 그 결과를 이용자가 읽을 수 있는 안내문으로 옮긴다.',
        unitGoals: ['말한 사람의 의도를 확인하며 듣는다.', '토의로 결정한 대안을 실제 이용자에게 분명하게 전달한다.'],
        learnerAnalysis: '찬반 중 한쪽을 고르는 데 익숙한 학생이 많다. 양쪽의 최소 조건을 먼저 표시하면 새로운 대안을 만드는 데 도움이 된다.',
        teachingStrategy: '혼자 쓴 메모를 모둠 시간표로 옮긴 뒤 다른 모둠이 이용자 입장에서 질문한다. 마지막에는 수정한 까닭을 각자 돌아본다.',
        unitSequence: [
            { session: '1차시', topic: '말 속의 요구', learningGoal: '의견과 그 까닭을 구분한다.', focus: '상대의 의도 확인' },
            { session: '2차시', topic: '도서관 이용안', learningGoal: '다른 의견을 반영해 대안을 조정한다.', focus: '시간표 수정과 이유 설명' },
            { session: '3차시', topic: '이용 안내문', learningGoal: '합의한 내용을 이용자가 이해하기 쉽게 쓴다.', focus: '독자 관점에서 고쳐쓰기' },
        ],
        boardPlan: ['왼쪽에 조용한 독서와 낭독에 필요한 시간을 나누어 쓴다.', '가운데 주간 시간표에 두 활동과 정돈 시간을 구분해 칠한다.', '오른쪽에 친구의 말과 달라진 규칙을 화살표로 잇는다.'],
    },
});

const sound = example({
    id: 'sound', label: '소리가 멎는 순간',
    schoolLevel: 'elementary', grade: '3', subject: '과학', sessionMinutes: 40,
    standard: { code: '4과07-01', text: '여러 가지 물체를 이용하여 소리를 내보고, 소리가 나는 물체는 떨림이 있음을 설명할 수 있다.' },
    modelId: 'experiment',
    modelReason: '자의 끝과 북의 가죽을 직접 관찰해 소리가 날 때와 멎었을 때의 차이를 찾을 수 있다.',
    intent: '책상 끝에 놓은 자와 작은북에서 소리를 내고, 소리가 날 때와 멎었을 때의 떨림을 비교한다.',
    studentNeeds: '작은 떨림을 눈으로 확인하기 어려운 학생에게 손끝으로 느끼거나 종이 조각의 움직임을 보는 방법을 안내한다.',
    title: '소리가 멎는 순간, 무엇이 달라질까?',
    unitTitle: '소리의 성질',
    essentialQuestion: '소리가 나는 자와 북에서 똑같이 발견할 수 있는 것은 무엇일까요?',
    learningGoals: ['자와 작은북에서 소리를 내고 소리가 날 때와 멎었을 때의 모습을 비교한다.', '두 물체를 관찰한 결과로 소리와 떨림의 관계를 설명한다.'],
    materials: ['유연한 플라스틱 자', '작은북', '가벼운 종이 조각', '두 칸 관찰표'],
    stages: [
        {
            phase: '도입', learningElement: '안전·문제 확인', minutes: 6,
            teacherActivities: ['자 한쪽을 책상에 누르고 튀어나온 끝을 살짝 튕긴 뒤 손으로 멈춘다.', '안전·문제 확인 시간에 자를 조금만 휘고 얼굴을 가까이 대지 않는 모습을 보여 준다.'],
            studentActivities: ['자 끝을 잡아 소리를 멈출 때 무엇이 달라지는지 짝에게 말한다.', '안전·문제 확인을 마친 뒤 어느 부분을 살필지 손가락으로 가리킨다.'],
            teacherQuestions: ['선생님이 자 끝을 잡았을 때 소리와 함께 사라진 것이 있나요?'],
            expectedStudentResponses: ['위아래로 빠르게 움직이던 자 끝이 멈췄어요.'],
            materialsAndNotes: ['금이 가거나 뻣뻣한 자는 쓰지 않는다. 자 끝이 친구를 향하지 않게 한다.'],
            supportNotes: ['자 뒤에 흰 종이를 세워 움직임이 잘 보이게 한다.'],
        },
        {
            phase: '전개', learningElement: '실험 설계 · 실행·관찰', minutes: 26,
            teacherActivities: ['실험 설계 단계에서 소리가 날 때와 멎은 뒤를 나누어 기록할 표를 그린다.', '실행·관찰 중에는 작은북 위에 종이 조각을 놓고 가장자리를 손끝으로 가볍게 두드리게 한다.', '종이가 왜 움직였는지 궁금해하면 북을 누른 채 같은 위치를 가볍게 두드려 비교하게 한다.'],
            studentActivities: ['자 끝과 북 위의 종이가 어떻게 움직이는지 짝과 살펴본다.', '실험 설계에 따라 소리 내기와 기록하기를 번갈아 맡고 실행·관찰 결과를 비교한다.', '자 끝의 움직임과 북 위 종이 조각의 모습을 그림이나 말로 남긴다.'],
            teacherQuestions: ['종이를 건드리지 않았는데 왜 종이가 뛰었을까요?', '북에 손끝을 살짝 대면 무엇이 느껴지나요?'],
            expectedStudentResponses: ['북의 가죽이 떨려서 종이가 톡톡 튀었어요.', '손끝이 간질간질하다가 소리가 작아지면서 거의 느껴지지 않았어요.'],
            materialsAndNotes: ['표 만들기 4분, 자 관찰 8분, 북 관찰 10분, 짝과 기록 비교 4분을 배정한다.'],
            supportNotes: ['소리에 민감한 학생은 조용한 자리에서 자의 움직임을 먼저 살피고 작은북은 한 모둠씩 사용한다.'],
        },
        {
            phase: '정리', learningElement: '결과 해석', minutes: 8,
            teacherActivities: ['칠판에 자와 북의 관찰 결과를 모아 공통점을 표시한다.', '결과 해석에 두 물체에서 각각 관찰한 사실이 들어갔는지 묻는다.'],
            studentActivities: ['자와 북 그림에서 소리가 날 때 떨린 곳을 동그라미로 표시한다.', '결과 해석 문장에 자와 북에서 찾은 공통점을 적고 짝에게 읽어 준다.'],
            teacherQuestions: ['소리를 듣지 않고도 자와 북이 떨리는 모습을 어떻게 확인할까요?'],
            expectedStudentResponses: ['자 끝이 떨리는 모습과 북 위의 종이가 튀는 모습을 보여 줄래요. 둘 다 소리가 날 때 떨렸어요.'],
            materialsAndNotes: ['떨림이 작아 눈에 잘 보이지 않는 경우도 이야기한다.'],
            supportNotes: ['“자에서는 ___을 보았고 북에서는 ___을 보았어요. 두 물체 모두 ___.”를 제시한다.'],
        },
    ],
    nextSessionConnection: '다음 시간에는 같은 북을 약하게 두드릴 때와 조금 더 세게 두드릴 때의 소리와 떨림을 비교한다.',
    assessment: [{
        element: '관찰한 사실로 소리와 떨림의 관계 설명하기',
        method: '관찰표와 짝에게 들려준 설명을 함께 확인한다.',
        evidence: '자 끝과 북 가죽의 떨림을 각각 짚고 소리가 날 때의 공통점을 말한다.',
        feedback: '소리가 나는 동안에 무엇이 움직였는지 두 그림에서 찾아보세요.',
        levelFeedback: {
            needsSupport: '종이 아래에 무엇이 있나요? 북에 손끝을 살짝 대고 다시 느껴 봅시다.',
            meets: '자와 북에서 떨림을 모두 찾았네요. 소리가 멎을 때 본 모습도 덧붙여 보세요.',
            exceeds: '작은 떨림을 종이로 보여 주었군요. 목소리를 낼 때의 떨림은 어떻게 찾을까요?',
        },
    }],
    supportStrategies: ['듣기, 보기, 손끝으로 느끼기 중 편한 방법으로 관찰하고 그림으로도 기록할 수 있게 한다.', '먼저 마친 짝은 목에 손을 가볍게 대고 ‘음’ 소리를 낼 때와 멈출 때를 비교한다.'],
    reflectionPrompt: '종이가 움직였다는 관찰에서 북 가죽이 떨린다는 설명으로 이어질 때 어떤 도움이 필요했는가?',
    detailedPlan: {
        teacherIntent: '눈에 잘 보이는 자 끝의 움직임에서 출발해 작은북의 미세한 떨림을 손끝과 종이 조각으로 찾아내게 한다.',
        unitOverview: '주변에서 소리가 나는 물체를 찾아 소리의 발생을 탐구한다. 이후 소리의 세기와 높낮이, 전달 과정까지 관찰 범위를 넓힌다.',
        unitGoals: ['소리가 나는 물체의 떨림을 관찰해 설명한다.', '소리의 세기와 높낮이를 구분해 여러 소리를 낸다.'],
        learnerAnalysis: '학생들은 북을 치는 손에 주목하기 쉽다. 타격이 끝난 뒤에도 북 가죽 위에서 움직이는 종이를 보며 관찰할 곳을 바꾼다.',
        teachingStrategy: '한 사람은 소리를 내고 다른 사람은 움직임을 본 뒤 역할을 바꾼다. 같은 물체를 두 번 관찰해 서로 놓친 점을 보탠다.',
        unitSequence: [
            { session: '1차시', topic: '우리 반 소리 지도', learningGoal: '주변에서 소리가 나는 곳을 찾는다.', focus: '소리가 나는 물체 구분' },
            { session: '2차시', topic: '소리와 떨림', learningGoal: '두 물체의 떨림을 근거로 소리가 나는 까닭을 설명한다.', focus: '소리 전후의 움직임 비교' },
            { session: '3차시', topic: '큰 소리와 작은 소리', learningGoal: '같은 물체로 세기가 다른 소리를 낸다.', focus: '떨리는 폭과 소리의 세기 비교' },
        ],
        boardPlan: ['세로에는 자와 작은북, 가로에는 소리가 날 때와 멎은 뒤를 쓴다.', '자 끝과 북 가죽이 떨린 자리에 화살표를 그린다.', '두 관찰에서 찾은 공통점을 학생의 말로 적는다.'],
    },
});

const garden = example({
    id: 'garden', label: '가장 넓은 텃밭',
    schoolLevel: 'high', grade: '1', subject: '공통수학1', sessionMinutes: 50,
    standard: { code: '10공수1-02-06', text: '이차함수의 최대, 최소를 탐구하고, 이를 실생활과 연결하여 유용성을 인식할 수 있다.' },
    modelId: 'problem-solving',
    modelReason: '울타리 길이를 식으로 나타내고 계산한 최댓값이 실제 설치 조건에서도 가능한지 다시 점검하는 과정을 경험한다.',
    intent: '학교 담장을 한 변으로 쓰고 울타리 20m로 직사각형 텃밭을 만들 때 넓이가 최대인 설계를 찾아 근거를 제시한다.',
    studentNeeds: '네 변의 길이를 모두 더하거나 꼭짓점의 두 좌표를 혼동하는 학생에게 색으로 표시한 도면과 단위 칸을 제공한다.',
    title: '울타리 20m로 가장 넓은 텃밭 만들기',
    unitTitle: '이차함수의 최대와 최소',
    essentialQuestion: '담장을 쓸 수 있는 길이가 줄어들면 가장 넓은 텃밭의 모양도 달라질까요?',
    learningGoals: ['울타리 길이의 조건을 이용해 텃밭 넓이를 이차함수로 나타낸다.', '허용되는 길이의 범위에서 최대 넓이를 구하고 도면으로 설명한다.'],
    materials: ['모눈종이', '20cm 끈과 자', '담장 길이가 서로 다른 두 도면', '색연필'],
    stages: [
        {
            phase: '도입', learningElement: '문제 이해', minutes: 8,
            teacherActivities: ['문제 이해를 돕기 위해 담장이 충분히 긴 운동장 그림에 20cm 끈으로 세 변을 만든다.', '모형의 1cm가 실제 1m임을 알리고 정사각형이 가장 넓을지 예상하게 한다.'],
            studentActivities: ['끈으로 담장 앞에 직사각형 텃밭 두 개를 차례로 만든다.', '문제 이해를 돕는 그림을 그리고 각 모양의 가로, 세로와 넓이를 기록한다.'],
            teacherQuestions: ['담장을 따라 놓인 한 변에도 울타리를 세워야 할까요?'],
            expectedStudentResponses: ['담장이 한쪽을 막아 주니 같은 길이인 두 변과 맞은편 한 변만 더하면 돼요.'],
            materialsAndNotes: ['울타리의 두께와 출입문은 고려하지 않고 길이는 연속적으로 바꿀 수 있다고 가정한다.'],
            supportNotes: ['담장과 수직인 두 변에 같은 표시를 하도록 안내한다.'],
        },
        {
            phase: '전개', learningElement: '계획 · 실행', minutes: 32,
            teacherActivities: ['풀이 계획을 세울 때 담장에 수직인 변을 x m로 놓고 다른 변의 길이와 가능한 x의 범위를 묻는다.', '계산을 실행한 뒤 꼭짓점의 각 좌표가 도면에서 무엇을 뜻하는지 쓰게 한다.', '사용 가능한 담장이 8m뿐인 두 번째 도면을 나누어 준다.'],
            studentActivities: ['텃밭 넓이를 식으로 나타내고 담장이 짧아지면 어떻게 될지 살핀다.', '짝과 세운 풀이 계획을 실행한다. 한 변의 길이를 (20−2x)m로 놓고 넓이 식을 완전제곱식으로 바꾼다.', '두 번째 도면에서 가능한 구간을 칠한 뒤 최대 넓이를 다시 구한다.'],
            teacherQuestions: ['넓이가 50㎡보다 클 수 없는 이유를 식에서 찾을 수 있나요?', '담장이 8m일 때 x가 5인 설계는 왜 쓸 수 없을까요?'],
            expectedStudentResponses: ['넓이는 x(20−2x) = −2(x−5)^2+50이므로 x가 5일 때 최대 50㎡예요.', '맞은편 길이가 10m라서 담장보다 길어요. 20−2x ≤ 8이므로 6 ≤ x < 10에서 다시 찾아야 해요.'],
            materialsAndNotes: ['식과 범위 설정 8분, 최대 넓이 구하기 12분, 새 조건 비교 12분을 배정한다.'],
            supportNotes: ['x에 4, 5, 6을 대입한 표를 먼저 만들고 그래프와 연결한다.'],
        },
        {
            phase: '정리', learningElement: '반성', minutes: 10,
            teacherActivities: ['풀이를 반성하며 첫 도면과 두 번째 도면의 최적 설계를 비교하게 한다.', '두 번째 도면에서 48㎡가 최대라는 근거를 한 문장으로 쓰게 한다.'],
            studentActivities: ['울타리 합계가 20m인지, 담장 길이를 넘지 않는지 서로 검산한다.', '풀이 과정에서 놓치기 쉬운 조건을 반성 메모에 남긴다.'],
            teacherQuestions: ['두 번째 도면에서는 왜 꼭짓점 대신 구간의 왼쪽 끝을 골랐나요?'],
            expectedStudentResponses: ['x가 6 이상이면 넓이가 계속 줄어요. x가 6일 때 가로 8m, 세로 6m로 최대 48㎡예요.'],
            materialsAndNotes: ['설계안에 길이와 넓이의 단위를 구분해 쓰게 한다.'],
            supportNotes: ['그래프의 허용 구간에만 색을 칠하고 가장 높은 점을 표시하게 한다.'],
        },
    ],
    nextSessionConnection: '다음 시간에 담장 길이가 8m에서 12m로 늘어날 때 최대 넓이가 어떻게 달라지는지 그래프와 연결한다.',
    assessment: [{
        element: '조건에 맞는 함숫값의 최댓값 구하기',
        method: '짝이 검산한 도면과 개인의 설계 근거를 대조한다.',
        evidence: '0 < x < 10과 6 ≤ x < 10을 구분하고 각각 50㎡, 48㎡를 선택한 이유를 식이나 그래프로 설명한다.',
        feedback: '설계한 두 변의 길이를 원래 문제의 울타리와 담장 조건에 대입해 보세요.',
        levelFeedback: {
            needsSupport: '끈이 닿는 세 변에만 색을 칠하고 같은 길이가 몇 번 더해지는지 세어 보세요.',
            meets: '두 범위에서 가능한 최대 넓이를 찾았네요. 그래프에도 그 점을 표시해 보세요.',
            exceeds: '담장 길이 때문에 최대가 되는 위치가 달라졌군요. 처음 설계를 그대로 쓸 수 있는 최소 담장 길이는 얼마일까요?',
        },
    }],
    supportStrategies: ['그림, 길이 표, 넓이 식을 나란히 두고 같은 양에 같은 색을 쓴다.', '먼저 마친 학생은 담장 길이를 바꾸어도 최대 넓이가 같아지는 경우를 찾는다.'],
    reflectionPrompt: '학생이 꼭짓점을 기계적으로 고르던 생각을 바꾼 계기는 도면, 부등식, 그래프 중 무엇이었는가?',
    detailedPlan: {
        teacherIntent: '같은 이차함수라도 실제로 허용되는 값의 범위가 달라지면 최적의 설계가 달라진다는 점을 도면 두 장으로 경험하게 한다.',
        unitOverview: '이차함수의 그래프와 꼭짓점에서 출발해 주어진 범위에서 최대와 최소를 구하고, 생활 속 설계 문제의 조건을 식으로 표현한다.',
        unitGoals: ['주어진 범위에서 이차함수의 최댓값과 최솟값을 구한다.', '생활 문제의 조건을 수학적으로 표현하고 해의 타당성을 검토한다.'],
        learnerAnalysis: '완전제곱식으로 고쳐 꼭짓점을 구할 수 있어도 그 점이 허용 범위에 들어오는지 확인하는 데는 익숙하지 않을 수 있다.',
        teachingStrategy: '먼저 끈으로 가능한 모양을 탐색한다. 식으로 최적 설계를 구한 뒤 조건을 하나 바꾸어 이전 풀이를 어디까지 쓸 수 있는지 검토한다.',
        unitSequence: [
            { session: '1차시', topic: '그래프의 가장 높은 점과 낮은 점', learningGoal: '꼭짓점과 구간의 끝을 비교한다.', focus: '범위에 따른 최댓값과 최솟값' },
            { session: '2차시', topic: '텃밭 설계', learningGoal: '길이 조건을 반영해 최대 넓이를 구한다.', focus: '실제 설계 가능성 검산' },
            { session: '3차시', topic: '달라지는 담장 길이', learningGoal: '조건의 변화에 따라 풀이를 일반화한다.', focus: '설계를 바꿔야 하는 경계 찾기' },
        ],
        boardPlan: ['왼쪽 도면의 세 변에 x, x, 20−2x를 표시한다.', '가운데에 A(x) = −2(x−5)^2+50의 그래프와 두 허용 구간을 표시한다.', '오른쪽에 5m × 10m와 6m × 8m 설계의 면적을 비교한다.'],
    },
});

export const lessonExamples = [library, sound, garden];
