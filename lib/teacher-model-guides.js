// 교사용 선택 안내만 관리한다. 지도안 생성에는 원래 모형과 단계명을 그대로 넘긴다.
export const activityGroups = {
    learn: '개념·기능 익히기',
    explore: '관찰하고 해결하기',
    share: '함께 생각 나누기',
    create: '결과물 만들기',
    digital: '디지털 도구 쓰기',
};

export const modelGuides = {
    direct: {
        group: 'learn', signals: ['시범', '따라 하기', '연습'],
        when: '처음 배우는 방법을 보고 따라 한 뒤 혼자 해 볼 때',
        example: '선생님이 각도기 눈금을 읽는 모습을 보고, 혼자 다른 각의 크기를 재요.',
        tip: '마지막에는 도움 없이 해 볼 문제를 하나 남겨 두세요.',
    },
    concept: {
        group: 'learn', signals: ['비교', '구분', '조건', '공통점'],
        when: '여러 예를 비교해 같은 무리로 묶을 기준을 찾을 때',
        example: '삼각형과 삼각형이 아닌 도형을 나누고, 처음 보는 도형도 같은 기준으로 판단해요.',
        tip: '모양이 비슷해도 기준에 맞지 않는 예를 하나 섞어 보세요.',
    },
    inquiry: {
        group: 'explore', signals: ['예상', '궁금', '왜', '까닭'],
        when: '학생이 궁금한 점을 정하고 증거를 찾아 답할 때',
        example: '“그늘의 얼음이 더 오래갈까?”라고 예상하고, 관찰 기록을 근거로 답해요.',
        tip: '어떤 관찰 결과를 보고 처음 생각을 바꿨는지 물어보세요.',
    },
    'problem-solving': {
        group: 'explore', signals: ['대안', '개선', '해법'],
        when: '불편한 점을 해결할 방법을 고르고 효과를 확인할 때',
        example: '급식 줄을 줄이는 두 방법을 시험하고, 기다린 시간을 비교해요.',
        tip: '방법을 정하기 전에 무엇이 달라지면 성공인지 정해 보세요.',
    },
    project: {
        group: 'create', signals: ['제작', '만들기', '만든다', '만들어', '발표회'],
        when: '여러 시간에 걸쳐 하나의 작품을 완성하고 나눌 때',
        example: '동네 가게를 취재하고, 기사를 고쳐 모아 마을 신문을 발행해요.',
        tip: '중간에 초안을 보여 주고 고칠 시간을 잡아 두세요.',
    },
    cooperative: {
        group: 'share', signals: ['짝 활동', '분담', '협업'],
        when: '모둠원 각자가 맡은 일을 합쳐야 과제를 풀 수 있을 때',
        example: '서로 다른 시대의 지도를 한 장씩 맡아 설명하고, 마을의 변화를 함께 정리해요.',
        tip: '각자 맡은 부분을 친구에게 설명할 시간을 주세요.',
    },
    discussion: {
        group: 'share', signals: ['찬반', '의견', '논쟁'],
        when: '서로 다른 의견을 듣고 근거를 따져 볼 때',
        example: '학교 운동장을 주민에게 개방할지 의견을 나누고, 친구의 말을 듣고 자기 주장을 고쳐요.',
        tip: '상대의 근거를 먼저 요약한 뒤 자기 의견을 말하게 해 보세요.',
    },
    simulation: {
        group: 'share', signals: ['역할극', '모의', '시뮬레이션'],
        when: '다른 사람의 입장이 되어 선택하고 결과를 돌아볼 때',
        example: '버스 기사와 승객 역할을 맡아 새 정류장을 어디에 둘지 정해요.',
        tip: '역할에서 벗어난 뒤 실제 내 생각과 무엇이 달랐는지 물어보세요.',
    },
    experiment: {
        group: 'explore', signals: ['기록하고', '재어', '측정값'],
        when: '도구를 직접 다루며 조건에 따라 결과가 어떻게 달라지는지 볼 때',
        example: '길이가 다른 종이 다리에 동전을 올리고, 각각 몇 개까지 버티는지 기록해요.',
        tip: '바꿀 조건과 똑같이 유지할 조건을 먼저 구분해 보세요.',
    },
    'design-thinking': {
        group: 'create', signals: ['불편', '사용자', '고쳐 만들'],
        when: '쓸 사람의 이야기를 듣고 만들어 본 뒤 다시 고칠 때',
        example: '신입생에게 길을 잃은 곳을 물어 안내판을 만들고, 다시 길을 찾아보게 한 뒤 표시를 고쳐요.',
        tip: '만든 사람이 설명하지 않아도 쓸 수 있는지 지켜보세요.',
    },
    blended: {
        group: 'digital', signals: ['사전 학습', '미리', '영상'],
        when: '미리 익힌 내용을 교실에서 바로 써 볼 때',
        example: '집에서 분수 덧셈 영상을 보고, 교실에서는 짝과 서로 다른 풀이를 비교해요.',
        tip: '미리 자료를 못 본 학생도 따라올 수 있게 짧은 확인 활동을 준비하세요.',
    },
    'subject-specific': {
        group: 'learn', signals: ['감상', '작품', '해석'],
        when: '작품 감상이나 수학적 모델링처럼 교과 특유의 방법을 익힐 때',
        example: '시를 읽고 마음에 남은 구절을 골라, 친구와 같은 구절을 다르게 느낀 까닭을 나눠요.',
        tip: '그 교과에서 쓰는 말이나 기호로 생각을 표현하게 해 보세요.',
    },
    integrated: {
        group: 'create', signals: ['교과 연계'],
        when: '두 교과에서 배운 방법을 함께 써서 한 질문에 답할 때',
        example: '과학 시간에 교정 곳곳의 기온을 재고 수학 시간에 그래프로 비교해, 쉼터를 둘 곳을 정해요.',
        tip: '두 교과의 성취기준이 각각 어떤 활동에 쓰이는지 확인하세요.',
    },
    tpack: {
        group: 'digital', signals: ['도구', '앱', '태블릿'],
        when: '가르칠 내용과 수업 방법에 맞는 도구를 고를 때',
        example: '삼각형의 세 각을 더하면 얼마일까요? 꼭짓점을 옮겨 가며 각의 크기를 잴 수 있는 앱을 골라요.',
        tip: '이 도구를 쓰면 학생이 무엇을 더 잘 이해할 수 있는지부터 따져 보세요.',
    },
    samr: {
        group: 'digital', signals: ['공동 편집', '다시 설계', '온라인 협업'],
        when: '디지털 도구를 쓰면 학생이 하는 일이 어떻게 달라지는지 살필 때',
        example: '종이 독후감을 문서로 옮기는 활동과 친구들이 실시간으로 서로의 글을 고치는 활동을 비교해요.',
        tip: '네 수준을 차례로 거칠 필요는 없어요. 학습 목표에 맞는 수준을 고르세요.',
    },
};

export function recommendForTeacher(models, intent = '') {
    const text = (intent ?? '').trim().toLowerCase();
    if (!text) return [];
    // 표준 키워드를 우선하고, 교실에서 자주 쓰는 표현이 일치하면 보완한다.
    const words = text.match(/[a-z]+/g) ?? [];
    return models.map(model => {
        const keywords = model.keywords.filter(word => /^[A-Z]+$/.test(word)
            ? words.includes(word.toLowerCase()) : text.includes(word.toLowerCase()));
        const signals = modelGuides[model.id].signals.filter(word => text.includes(word));
        return { id: model.id, matches: keywords.length ? keywords : signals, score: keywords.length * 2 + Number(signals.length > 0) };
    }).filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 3);
}
