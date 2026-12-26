import catalog from '../data/curriculum.json' with { type: 'json' };
import { searchStandards } from './curriculum/search.js';
import { subjectAreasForSelection } from './curriculum/scope.js';
import { catalogSubjectsFor } from './subject-options.js';

// 교과서 한 권에 여러 과목이 실린 경우 교과명만으로는 과목을 구분할 수 없다.
// 예를 들어 10공수1-01-01은 '10공수1', 12미01-01은 '12미'까지가 과목 코드다.
const courseCodes = {
    elementary: { '바른 생활': '2바', '슬기로운 생활': '2슬', '즐거운 생활': '2즐', 실과: '6실' },
    middle: { '기술·가정': '9기가', 정보: '9정', 환경: '9환', 보건: '9보', '진로와 직업': '9진로' },
    high: {
        공통국어1: '10공국1', 공통국어2: '10공국2', '화법과 언어': '12화언', '독서와 작문': '12독작', 문학: '12문학',
        공통수학1: '10공수1', 공통수학2: '10공수2', 기본수학1: '10기수1', 기본수학2: '10기수2',
        대수: '12대수', '미적분Ⅰ': '12미적Ⅰ', '미적분Ⅱ': '12미적Ⅱ', '확률과 통계': '12확통', 기하: '12기하',
        공통영어1: '10공영1', 공통영어2: '10공영2', 기본영어1: '10기영1', 기본영어2: '10기영2',
        '영어Ⅰ': '12영Ⅰ', '영어Ⅱ': '12영Ⅱ', '영어 독해와 작문': '12영독',
        한국사1: '10한사1', 한국사2: '10한사2', 통합사회1: '10통사1', 통합사회2: '10통사2',
        '세계시민과 지리': '12세지', 세계사: '12세사', '사회와 문화': '12사문', 정치: '12정치', '법과 사회': '12법사', 경제: '12경제',
        통합과학1: '10통과1', 통합과학2: '10통과2', 과학탐구실험1: '10과탐1', 과학탐구실험2: '10과탐2',
        물리학: '12물리', 화학: '12화학', 생명과학: '12생과', 지구과학: '12지구',
        체육1: '12체육1', 체육2: '12체육2', '운동과 건강': '12운건', 음악: '12음', '음악 연주와 창작': '12연창',
        미술: '12미', '미술 창작': '12미창', '기술·가정': '12기가', 정보: '12정', '인공지능 기초': '12인기',
        '데이터 과학': '12데과', 한문: '12한문', '한문 고전 읽기': '12한고',
        '진로와 직업': '12진로', '생태와 환경': '12생환', '인간과 철학': '12인철', '논리와 사고': '12논리',
        '인간과 심리': '12심리', '교육의 이해': '12교이', '삶과 종교': '12삶종', 보건: '12보건',
        '인간과 경제활동': '12인경', 논술: '12논술',
    },
};

export function directStandardsFor({ schoolLevel, grade, subject }, query = '') {
    const subjects = catalogSubjectsFor(schoolLevel, grade, subject);
    if (!subjects.length || !(schoolLevel === 'elementary' ? /^[1-6]$/ : /^[1-3]$/).test(grade)) return [];
    const gradeBand = schoolLevel === 'elementary' ? grade <= 2 ? '1-2' : grade <= 4 ? '3-4' : '5-6'
        : schoolLevel === 'middle' ? '7-9' : '10-12';
    const code = courseCodes[schoolLevel]?.[subject];
    const subjectAreas = subjectAreasForSelection({ schoolLevel, subject });
    const scoped = searchStandards(catalog, { schoolLevel, gradeBand, subjects, subjectAreas, query }, catalog.length);
    return code ? scoped.filter(item => item.code.replace(/-?\d{2}-\d{2}$/, '') === code) : scoped;
}
