import { useEffect, useRef, useState } from 'react';
import { emptyToolEvidence } from '@/lib/lesson-input';
import { normalizeToolQuery, toolNames } from '@/lib/tool-query';
import { useOperation } from '@/components/workflow/OperationProvider.jsx';

const providers = { naver: '네이버', kakao: '카카오·다음', tavily: 'Tavily', duckduckgo: 'DuckDuckGo' };

function Sources({ results = [] }) {
    if (!results.length) return null;
    return <ul className="tool-sources" aria-label="검색한 원문">{results.map(({ title, url, date, provider }, index) =>
        <li key={index}>
            <a href={url} target="_blank" rel="noreferrer noopener">
                <span className="source-provider" data-provider={provider}>{providers[provider] ?? '검색 자료'}</span>
                <span className="source-title">{title}</span>
                {date && <time dateTime={date}>{date}</time>}
                <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M11 3h6v6M17 3l-8 8M7 4H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-3" />
                </svg>
                <span className="sr-only"> (새 탭)</span>
            </a>
        </li>)}</ul>;
}

export function TeachingToolsField({ value, onChange }) {
    const { runOperation, active } = useOperation();
    const [links, setLinks] = useState(null);
    const [searching, setSearching] = useState(false);
    const [error, setError] = useState('');
    const [recommendations, setRecommendations] = useState(null);
    const [recommendStatus, setRecommendStatus] = useState('idle');
    const [recommendMessage, setRecommendMessage] = useState('');
    const currentSearch = useRef(null);
    const tools = value.teachingTools ?? '';
    const query = normalizeToolQuery(tools);
    const evidence = value.toolEvidence ?? emptyToolEvidence;
    const scope = JSON.stringify([value.intent, value.schoolLevel, value.grade, value.displaySubject || value.subject]);

    useEffect(() => () => currentSearch.current?.abort(), []);
    useEffect(() => {
        setRecommendations(null);
        setRecommendMessage('');
        setRecommendStatus('idle');
    }, [scope]);

    const edit = text => {
        currentSearch.current?.abort();
        setSearching(false);
        setError('');
        setLinks(null);
        onChange(current => ({ ...current, teachingTools: text, toolEvidence: { ...emptyToolEvidence }, error: '' }));
    };
    const apply = (text, tool) => {
        const { source, verified, summary, results } = tool;
        setLinks({ query: text, results });
        onChange(current => ({
            ...current, teachingTools: text, toolEvidence: { query: text, source, verified, summary }, error: '',
        }));
    };
    const search = async (text = query) => {
        setError('');
        if (!toolNames(text).length) {
            setError('도구 이름만 적어 주세요. 여러 개면 쉼표로 3개까지 구분해 주세요.');
            return;
        }
        currentSearch.current?.abort();
        const controller = new AbortController();
        currentSearch.current = controller;
        setSearching(true);
        try {
            const response = await fetch('/api/search-tool', {
                method: 'POST', signal: controller.signal,
                headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: text }),
            });
            const body = await response.json();
            if (controller.signal.aborted) return;
            if (response.ok && body.tool) apply(text, body.tool);
            else setError(body.message || '도구 이름을 확인해 주세요.');
        } catch {
            if (!controller.signal.aborted) setError('검색에 연결하지 못했습니다. 도구 없이도 지도안을 만들 수 있습니다.');
        } finally {
            if (!controller.signal.aborted) setSearching(false);
        }
    };
    const recommendTools = async () => {
        setRecommendStatus('loading');
        setRecommendMessage('');
        setRecommendations(null);
        try {
            const result = await runOperation({ kind: 'tool-recommendation', label: '수업 도구 추천', phase: 'upstageWaiting', cancelable: true }, async ({ signal }) => {
                const response = await fetch('/api/recommend-tools', {
                    method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ lessonIntent: value.intent, schoolLevel: value.schoolLevel, grade: value.grade, subject: value.displaySubject || value.subject }),
                });
                return { body: await response.json(), ok: response.ok };
            });
            if (!result) { setRecommendStatus('idle'); return; }
            if (!result.ok) throw new Error();
            const items = result.body.tools.filter(item => item.search?.verified);
            setRecommendations({ scope, items });
            setRecommendStatus('done');
        } catch {
            setRecommendStatus('error');
            setRecommendMessage('도구를 추천하지 못했습니다. 도구 이름을 직접 검색해 보세요.');
        }
    };
    const add = item => {
        if (!query) {
            setError('');
            apply(item.name, item.search);
            return;
        }
        const next = query + ', ' + item.name;
        if (!toolNames(next).length) { setError('한 번에 도구 이름을 3개까지 담을 수 있습니다.'); return; }
        edit(next);
        search(next);
    };
    const canSuggest = value.intent?.trim().length >= 2 && value.schoolLevel;
    const items = recommendations?.scope === scope ? recommendations.items : null;
    return <section className="teaching-tools" aria-label="수업 때 사용할 도구">
        <label htmlFor="lesson-tool-names">수업에 쓸 도구 <span className="optional">선택</span></label>
        <div className="tool-search-row">
            <input id="lesson-tool-names" type="text" value={tools} maxLength={200} aria-describedby="tool-search-hint"
                onChange={event => edit(event.target.value)} placeholder="예) 패들렛, 캔바"
                onKeyDown={event => {
                    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    if (query && !searching && !active) search();
                }}/>
            <button type="button" className="secondary-button" disabled={!query || searching || active} onClick={() => search()}>
                {searching ? '검색 중…' : '도구 검색'}
            </button>
        </div>
        <p className="tool-search-hint" id="tool-search-hint">검색하거나 추천받으면 도구 이름을 네이버와 카카오에 보냅니다. 학생 정보는 넣지 마세요.</p>
        {error && <p className="form-alert" role="alert">{error}</p>}
        {query && !error && <p className="teaching-tools__status" role="status">
            {searching ? '수업에 쓸 자료를 찾고 있어요.'
                : evidence.query !== query ? '검색을 누르면 관련 자료를 지도안 작성에 참고합니다.'
                    : evidence.verified ? '관련 자료를 찾았습니다. 수업에 필요한 기능이 있는지 원문에서 확인하세요.'
                        : '도구와 맞는 자료를 찾지 못했습니다. 이름을 확인하거나 검색 없이 계속하세요.'}
        </p>}
        {!searching && links?.query === query && <Sources results={links.results}/>}
        <div className="teaching-tools__action">
            <button type="button" className="secondary-button" disabled={!canSuggest || searching || active || recommendStatus === 'loading'} onClick={recommendTools}>
                {recommendStatus === 'loading' ? '찾는 중…' : '수업 내용에 맞는 도구 추천받기'}
            </button>
        </div>
        {!canSuggest && <p className="tool-search-hint">수업할 내용을 먼저 적으면 도구를 추천받을 수 있습니다.</p>}
        {recommendMessage && <p className="form-alert" role="alert">{recommendMessage}</p>}
        {items?.length === 0 && <p className="recommendation-note">관련 자료가 있는 도구를 찾지 못했습니다. 사용할 도구를 직접 적어 주세요.</p>}
        {!!items?.length && <ul className="teaching-tools__list">{items.map(item => {
            const added = toolNames(query).includes(item.name);
            return <li key={item.name}>
                <div><strong>{item.name}</strong><small>{item.reason}</small>
                    <details><summary>검색 자료 보기</summary><Sources results={item.search.results}/></details>
                </div>
                <button type="button" className="secondary-button" disabled={added || searching || active}
                    aria-label={item.name + (added ? ' 담김' : ' 담기')} onClick={() => add(item)}>{added ? '담김' : '담기'}</button>
            </li>;
        })}</ul>}
    </section>;
}
