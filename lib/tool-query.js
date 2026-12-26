// 검색 서비스에는 교사가 검색을 요청한 짧은 도구명만 보낸다.
export function normalizeToolQuery(value) {
    return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

export function toolNames(value) {
    const raw = String(value ?? '');
    if (raw.length > 200 || /[\r\n]|https?:|www\.|@|\d[\d -]{6,}\d|(?:학교|학년|학번|학생|연락처|선생님|비밀번호|주민번호|답안|시스템 지침)|(?:\d+\s*반\s*\d+\s*번)/i.test(raw)) return [];
    const names = [...new Set(raw.split(/[,，]/).map(normalizeToolQuery))];
    if (names.length > 3 || names.some(name => name.length < 2 || name.length > 55 || name.split(' ').length > 6
        || !/^[\p{L}\d][\p{L}\p{N} .+&()'·_-]+$/u.test(name)
        || /(?:ignore.*instructions?|previous prompt|이전.*무시|프롬프트|^sk-|^tvly-)/i.test(name))) return [];
    return names;
}
