// ==UserScript==
// @name         크랙 커스텀 추천답변
// @namespace    crack-custom-suggest
// @version      1.0.0.0
// @description  입력창 버튼으로 최근 대화·대화프로필·유저노트를 반영한 추천 답변을 ChatGPT 구독으로 만듭니다. 고르면 입력창에 넣기만 하고 전송하지 않습니다. (version 관리방식: 데이터스키마변경.크랙UI변경.기능추가및수정.버그수정)
// @match        https://crack.wrtn.ai/*
// @run-at       document-idle
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      auth.openai.com
// @connect      api.openai.com
// @updateURL    https://github.com/hamster4762/crack-extensions/raw/refs/heads/main/crack-custom-suggest.user.js
// @downloadURL  https://github.com/hamster4762/crack-extensions/raw/refs/heads/main/crack-custom-suggest.user.js
// ==/UserScript==

/*
 * Tampermonkey 저장소
 * ├─ meta
 * │  └─ version → 'v1'
 * ├─ settings                                      // 없으면 기본값
 * │  ├─ guide
 * │  │  ├─ mode: 'basic' | 'custom'                // 사용할 지침 (기본 지침 / 내 지침)
 * │  │  ├─ count: 1~10                             // 답변 개수
 * │  │  ├─ para: [min, max]                        // 지문 문단 수 (1~10)
 * │  │  ├─ sentences: 1~10                         // 지문 문단당 문장 수(내외)
 * │  │  ├─ line: [min, max]                        // 대사 수 (0~10)
 * │  │  ├─ dirs: (presetId | { text } | null)[]    // 답변별 전개. 앞에서 count칸 사용, 없는 칸은 첫 프리셋
 * │  │  └─ custom: string                          // 내 지침 전문
 * │  ├─ context
 * │  │  ├─ turns: 1~50                             // 최근 대화 턴 수
 * │  │  ├─ profile: boolean                        // 대화프로필 포함
 * │  │  ├─ note: boolean                           // 유저노트 포함
 * │  │  └─ rp                                      // 응답 속 <!-- --> RP 기록
 * │  │     ├─ depth: 2~4                           // 나누는 헤더 단계 (2 = ##까지)
 * │  │     ├─ full: boolean                        // 전문 포함. 켜면 sections는 쓰지 않음
 * │  │     └─ sections: string[]                   // 포함할 항목(헤더 경로 '상위 › 하위')
 * │  └─ historyLimit: 5~50                         // 기록 최대 보관 수
 * └─ chatgpt                                       // ChatGPT 구독 연결(SIWC). 토큰 갱신이 설정 저장과 겹치지 않게 따로 저장
 *    ├─ hostId: string                             // 이 설치본의 고정 ID (비밀값 아님)
 *    ├─ clientId: string                           // 첫 로그인 때 발급. 토큰 갱신·재로그인에 사용
 *    ├─ refreshToken: string                       // 로그인 유지용. 로그아웃하면 빈 값
 *    ├─ accessToken: string, expiresAt: ms         // 짧게 쓰는 토큰. 여러 탭이 같이 쓰려고 저장
 *    ├─ model: string                              // 고른 모델 ID
 *    └─ effort: string                             // 고른 추론 수준
 *    // 저장하지 않는 것: 로그인 진행 값(메모리), 모델 목록(필요할 때 조회), 이메일 등 계정 정보
 *
 * localStorage (지워져도 기능에 영향 없음)
 * └─ crack-custom-suggest:history
 *    ├─ version: 1
 *    └─ items[]                                     // 최신순, 최대 historyLimit개
 *       ├─ id, at(ms), roomId, roomName
 *       ├─ request: string                          // 원하는 전개
 *       ├─ model, effort, count(직접 작성 지침이면 null)
 *       ├─ input: string                            // 보낸 원문
 *       ├─ output: string                           // 받은 원문(실패하면 받은 데까지)
 *       ├─ usage?: { input, output }                // OpenAI가 알려준 토큰 수
 *       └─ error?: string
 */

(() => {
    'use strict';

    const NAME = '크랙 커스텀 추천답변';
    const SCHEMA = 'v1';
    const HISTORY_KEY = 'crack-custom-suggest:history';
    const API = 'https://crack-api.wrtn.ai';
    const MAX_TURNS = 50;
    const CHARS_PER_TOKEN = 1.5; // 한국어 대략치
    const LEVEL = { ok: 8000, warn: 16000, max: 24000 };
    // 입력창 왼쪽 아래 버튼 그룹. 줄 맨 앞에 버튼 없는 요소가 끼어들 수 있어 버튼을 직접 가진 첫 자식을 찾는다.
    const GROUP = 'div.rounded-lg.border:has(.ProseMirror) > div > div.justify-between > div:nth-child(1 of :has(> button))';

    // 전개 프리셋. id는 저장값이라 바꾸지 않는다.
    const PRESETS = [
        ['active', '적극적으로', '먼저 움직여 상황을 앞으로 밀고 나간다'],
        ['careful', '신중하게', '한발 물러서 살피고, 묻고, 망설인다'],
        ['twist', '의외의 선택', '흐름을 비트는 뜻밖의 행동을 한다'],
        ['emotion', '감정 표현', '지금 느끼는 감정을 솔직하게 드러낸다'],
        ['talk', '대화로 파고들기', '말을 걸어 관계나 정보를 캐묻는다'],
        ['light', '가볍게', '농담이나 장난으로 분위기를 바꾼다'],
        ['clash', '맞서기', '반발하거나 부딪쳐 긴장을 높인다'],
        ['shift', '장면 넘기기', '장소를 옮기거나 시간을 건너 새 장면을 연다'],
        ['mood', '묘사에 머물기', '사건보다 분위기와 내면을 그린다'],
    ];
    const preset = id => PRESETS.find(p => p[0] === id);
    // 기본 지침 선택지. 값은 숫자 또는 [최소, 최대]. '직접'은 limit 안에서 고른다.
    const CHOICES = {
        count: { opts: [1, 3, 5], limit: [1, 10], unit: '답변' },
        para: { opts: [[2, 4], [3, 5], [4, 5]], limit: [1, 10] },
        sentences: { opts: [2, 3, 4], limit: [1, 10], unit: '문장' },
        line: { opts: [[0, 1], [0, 3], [0, 5]], limit: [0, 10] },
    };
    const DEFAULTS = {
        guide: { mode: 'basic', count: 3, para: [3, 5], sentences: 3, line: [0, 3], dirs: ['active', 'careful', 'twist', 'emotion', 'light'], custom: '' },
        context: { turns: 4, profile: true, note: true, rp: { depth: 2, full: false, sections: [] } },
        historyLimit: 20,
    };
    // 기본값보다 칸이 많아지면 남는 칸은 첫 프리셋으로 시작한다.
    const defaultDir = i => DEFAULTS.guide.dirs[i] ?? PRESETS[0][0];
    const dirAt = i => S.guide.dirs[i] ?? defaultDir(i);
    const EFFORT_LABELS = { default: '기본', none: '없음', minimal: '최소', low: '낮음', medium: '보통', high: '높음', xhigh: '매우 높음', max: '최대' };

    class SuggestError extends Error {
        constructor(message, details = {}) {
            super(message);
            Object.assign(this, details);
        }
    }

    // ───────────────────────── 저장소 ─────────────────────────
    // 스키마가 바뀌면 여기서 이전 버전을 최신 구조로 옮긴다. 다른 로직은 최신 구조만 다룬다.
    function migrate() {
        const version = GM_getValue('meta')?.version ?? SCHEMA;
        if (version !== SCHEMA) throw new Error(`[${NAME}] 지원하지 않는 저장 데이터 버전입니다: ${version}`);
    }
    const stamp = () => GM_setValue('meta', { version: SCHEMA });

    function loadSettings() {
        const saved = GM_getValue('settings', {});
        const base = structuredClone(DEFAULTS);
        return {
            guide: { ...base.guide, ...saved.guide },
            context: { ...base.context, ...saved.context },
            historyLimit: saved.historyLimit ?? base.historyLimit,
        };
    }
    let S = loadSettings();
    let saveTimer = 0;
    function saveSettings(delay = 0) {
        clearTimeout(saveTimer);
        const write = () => { stamp(); GM_setValue('settings', S); };
        if (delay) saveTimer = setTimeout(write, delay); else write();
    }

    const history = {
        read() {
            try {
                const data = JSON.parse(localStorage.getItem(HISTORY_KEY));
                return data?.version === 1 && Array.isArray(data.items) ? data.items : [];
            } catch { return []; }
        },
        // 브라우저 저장 공간이 모자라면 오래된 기록부터 덜어 낸다.
        write(items) {
            let list = items.slice(0, S.historyLimit);
            for (;;) {
                try {
                    if (list.length) localStorage.setItem(HISTORY_KEY, JSON.stringify({ version: 1, items: list }));
                    else localStorage.removeItem(HISTORY_KEY);
                    return;
                } catch {
                    if (list.length <= 1) return;
                    list = list.slice(0, -1);
                }
            }
        },
        // 생성 한 번의 결과를 기록 항목으로 만들어 맨 앞에 넣는다. 실패하면 그때까지 받은 글을 남긴다.
        record({ at, roomId, roomName, request, model, effort, count, input, result, error }) {
            const item = { id: crypto.randomUUID(), at, roomId, roomName, request, model, effort, count, input,
                output: result?.text ?? error?.partial ?? '' };
            if (result?.usage) item.usage = result.usage;
            if (error) item.error = error.message;
            this.write([item, ...this.read()]);
        },
    };

    // ───────────────────────── 크랙 API ─────────────────────────
    function currentRoomId() {
        return location.pathname.match(/^\/stories\/[^/]+\/episodes\/([\w-]+)\/?$/)?.[1] ?? '';
    }

    async function getData(path, label) {
        const token = document.cookie.match(/(?:^|;\s*)access_token=([^;]+)/)?.[1];
        if (!token) throw new SuggestError('크랙에 로그인한 뒤 다시 시도해 주세요.');
        let response;
        try {
            response = await fetch(API + path, {
                credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(15000),
                headers: { Authorization: `Bearer ${decodeURIComponent(token)}`, Platform: 'web', 'wrtn-locale': 'ko-KR' },
            });
        } catch (error) {
            throw new SuggestError(`크랙 ${label} 조회에 실패했어요. (${error.name === 'TimeoutError' ? '응답 시간 초과' : '연결 실패'})`);
        }
        if (response.status === 401 || response.status === 403) throw new SuggestError(`크랙 ${label}에 접근할 수 없어요. 크랙 로그인 상태를 확인해 주세요.`);
        if (!response.ok) throw new SuggestError(`크랙 ${label} 조회에 실패했어요. (HTTP ${response.status})`);
        const result = await response.json().catch(() => null);
        if (result?.data == null) throw new SuggestError(`크랙 ${label} 응답 형식을 확인할 수 없어요.`);
        return result.data;
    }

    function selectedReplyId(roomId) {
        // 아직 이어서 진행하지 않은 리롤 선택은 서버에 저장되기 전까지 앱 상태에만 있다.
        const root = unsafeWindow.document.getElementById('__next');
        const rootKey = root && Object.keys(root).find(key => key.startsWith('__reactContainer$'));
        const fiberRoot = rootKey && root[rootKey]?.stateNode?.current;
        if (!fiberRoot) return undefined;
        const pending = [fiberRoot];
        while (pending.length) {
            const fiber = pending.pop();
            const value = fiber.memoizedProps?.value;
            if (value?.chatId === roomId && Object.hasOwn(value, 'rerollingMessageId') && Object.hasOwn(value, 'selectedMessageId')) {
                return value.selectedMessageId ?? null;
            }
            if (fiber.sibling) pending.push(fiber.sibling);
            if (fiber.child) pending.push(fiber.child);
        }
        return undefined;
    }

    async function readRecentTurns(roomId, roomPath, count) {
        const turns = [];
        const seen = new Set();
        let selectedId;
        let reply = null;
        let cursor = '';
        do {
            // API는 메시지 수를 받으므로 턴당 최대 두 건을 요청한다.
            const remaining = (count - turns.length) * 2 - Number(reply !== null);
            const query = new URLSearchParams({ limit: Math.min(200, remaining) });
            if (cursor) {
                await new Promise(resolve => setTimeout(resolve, 500));
                query.set('cursor', cursor);
            }
            const page = await getData(`${roomPath}/messages?${query}`, '채팅');
            if (!Array.isArray(page.messages)) throw new SuggestError('크랙 채팅 메시지 형식을 확인할 수 없어요.');
            for (const message of page.messages) {
                if (seen.has(message._id)) continue;
                seen.add(message._id);
                const { role, status, turnId, parentTurnId } = message;
                if (role === 'assistant') {
                    if (['start', 'progress', 'error'].includes(status)) continue;
                    const isReroll = reply && ((turnId && turnId === reply.turnId) || (parentTurnId && parentTurnId === reply.parentTurnId));
                    if (isReroll) {
                        if (selectedId === undefined) selectedId = selectedReplyId(roomId);
                        if (selectedId === undefined) throw new SuggestError('선택한 리롤 응답을 확인할 수 없어요. 채팅방을 새로고침한 뒤 다시 시도해 주세요.');
                        // 기본 응답은 크랙이 처음 표시하는 API 목록의 첫 응답이다.
                        if (message._id === selectedId) reply = message;
                        continue;
                    }
                    if (reply) turns.push([reply]);
                    reply = message;
                } else if (role === 'user') {
                    const isPair = reply && turnId && (reply.parentTurnId === turnId || reply.turnId === turnId);
                    if (reply) turns.push(isPair ? [message, reply] : [reply]);
                    if (!isPair && turns.length < count) turns.push([message]);
                    reply = null;
                }
                if (turns.length >= count) return turns.reverse();
            }
            const next = page.hasNext ? page.nextCursor : '';
            if (next && next === cursor) throw new SuggestError('크랙이 같은 채팅 페이지를 반환했어요.');
            cursor = next;
        } while (cursor);
        if (reply) turns.push([reply]);
        return turns.reverse();
    }

    function removeImages(text) {
        return text
            .replace(/!\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)/g, '')
            .replace(/<img\b[^>]*>/gi, '')
            .replace(/https?:\/\/[^\s<>"'`()\[\]]+/gi, url => {
                const address = url.replace(/[.,!?;:]+$/, '');
                return /^[^?#]*\.(?:avif|bmp|gif|ico|jpe?g|png|svg|tiff?|webp)(?:[?#]|$)/i.test(address) ? url.slice(address.length) : url;
            })
            .trim();
    }
    // 응답 속 <!-- --> 기록은 추천 답변에 쓰지 않는다.
    const clean = text => removeImages(String(text ?? '').replace(/<!--[\s\S]*?-->/g, ''))
        .replace(/(\r?\n)(?:[^\S\r\n]*\r?\n){2,}/g, '$1$1');

    async function readProfile(appliedId) {
        const account = await getData('/crack-api/profiles', '계정 프로필');
        if (!account._id) throw new SuggestError('크랙 계정 프로필 ID를 찾을 수 없어요.');
        const { chatProfiles } = await getData(`/crack-api/profiles/${encodeURIComponent(account._id)}/chat-profiles`, '대화프로필');
        if (!Array.isArray(chatProfiles)) throw new SuggestError('크랙 대화프로필 목록을 확인할 수 없어요.');
        const profile = appliedId ? chatProfiles.find(item => item._id === appliedId) : chatProfiles.find(item => item.isRepresentative);
        if (appliedId && !profile) throw new SuggestError('현재 방에 적용된 대화프로필을 찾을 수 없어요.');
        return {
            name: profile?.name ?? '', applied: !!appliedId,
            text: clean([profile?.name, profile?.information].filter(Boolean).join('\n')),
        };
    }

    // 대화 본문의 한 줄짜리 마크다운 주석 `[//]: # (…)`은 뺀다.
    const dropMdComments = text => String(text ?? '').replace(/^[^\S\r\n]*\[\/\/\]:[^\S\r\n]*#[^\S\r\n]*\(.*\)[^\S\r\n]*$/gm, '');

    // 응답 속 <!-- --> 안의 RP 기록
    const rpNotes = text => [...String(text ?? '').matchAll(/<!--([\s\S]*?)-->/g)].map(m => removeImages(m[1])).filter(Boolean);

    async function loadContext(roomId, turns) {
        const path = `/crack-gen/v3/chats/${encodeURIComponent(roomId)}`;
        const [room, list] = await Promise.all([getData(path, '채팅방'), readRecentTurns(roomId, path, turns)]);
        return {
            roomId,
            name: room.story?.name || room.title || '',
            profile: await readProfile(room.chatProfile?._id),
            note: clean(room.story?.userNote?.content ?? ''),
            turns: list.map(turn => turn.map(m => ({ role: m.role, text: clean(dropMdComments(m.content)) || '(텍스트 없음)', notes: rpNotes(m.content) }))),
        };
    }

    // 마지막 메시지에 표시를 달아 어디서 이어 써야 하는지 분명히 한다.
    function chatText(turns) {
        const messages = turns.flatMap((turn, i) => turn.map(m => [`${i + 1}턴 · ${m.role === 'user' ? 'USER' : 'AI'}`, m.text]));
        return messages.map(([head, text], i) => `[${head}${i === messages.length - 1 ? ' · 마지막' : ''}]\n${text}`).join('\n\n');
    }
    const rpNotesOf = turns => turns.flat().flatMap(m => m.notes);

    // RP 기록 하나를 depth 단계 이하의 마크다운 헤더로 나눈다. key는 상위 헤더까지 이은 경로다.
    // 헤더 줄만 있고 내용이 없는 항목(하위 헤더만 가진 상위 헤더)은 뺀다.
    function rpSections(note, depth) {
        const sections = [], path = [];
        let current = { key: '(헤더 없음)', lines: [] };
        for (const line of note.split('\n')) {
            const match = /^\s{0,3}(#{1,6})\s*(.*?)\s*#*\s*$/.exec(line);
            if (match && match[1].length <= depth && match[2]) {
                sections.push(current);
                path.length = match[1].length - 1;
                path[match[1].length - 1] = match[2];
                current = { key: path.filter(Boolean).join(' › '), lines: [line], header: true };
            } else current.lines.push(line);
        }
        sections.push(current);
        return sections
            .filter(s => s.lines.slice(s.header ? 1 : 0).join('\n').trim())
            .map(s => ({ key: s.key, text: s.lines.join('\n').trim() }));
    }
    // 최근 턴의 RP 기록에서 항목별로 모은다. 처음 나온 순서를 지킨다.
    function rpGroups(turns) {
        const groups = new Map();
        for (const note of rpNotesOf(turns)) {
            for (const section of rpSections(note, S.context.rp.depth)) {
                if (!groups.has(section.key)) groups.set(section.key, []);
                groups.get(section.key).push(section.text);
            }
        }
        return groups;
    }
    const rpActive = c => c.rp.full || c.rp.sections.length > 0;
    // 요청에 넣을 RP 기록: 전문이면 전부, 아니면 고른 항목만 기록 순서대로.
    function rpSelected(turns) {
        const rp = S.context.rp, notes = rpNotesOf(turns);
        if (rp.full) return notes.join('\n\n');
        const on = new Set(rp.sections);
        return notes.map(note => rpSections(note, rp.depth).filter(s => on.has(s.key)).map(s => s.text).join('\n\n'))
            .filter(Boolean).join('\n\n');
    }

    // 프롬프트에 넣는 자료. 이 순서대로 들어가고, 입력량 계산과 요약 표시도 이 목록을 따른다.
    // 태그는 지침이 자료를 가리키는 이름이다.
    const TAG = { profile: 'USER캐릭터', note: '유저노트', rp: 'RP기록', chat: '최근대화' };
    const SOURCES = [
        { key: 'profile', tag: TAG.profile, label: '대화프로필', on: c => c.profile, read: ctx => ctx.profile.text || '없음' },
        { key: 'note', tag: TAG.note, label: '유저노트', on: c => c.note, read: ctx => ctx.note || '없음' },
        { key: 'rp', tag: TAG.rp, label: 'RP 기록', on: rpActive, read: (ctx, turns) => rpSelected(turns) },
        { key: 'chat', tag: TAG.chat, label: '최근 대화', brief: c => `최근 ${c.turns}턴`, on: () => true, read: (ctx, turns) => chatText(turns) || '없음' },
    ];
    // 켜 둔 자료 중 내용이 있는 것만 { key, tag, label, text }로 돌려준다.
    function contextBlocks(ctx) {
        const c = S.context, turns = ctx.turns.slice(-c.turns);
        return SOURCES.filter(s => s.on(c))
            .map(s => ({ key: s.key, tag: s.tag, label: s.label, text: s.read(ctx, turns) }))
            .filter(block => block.text);
    }
    // 자료는 태그로 감싸 지침과 섞이지 않게 한다.
    const contextText = blocks => `# 자료\n\n${blocks.map(b => `<${b.tag}>\n${b.text}\n</${b.tag}>`).join('\n\n')}`;
    const requestText = request => request
        ? `# 요청\nUSER가 원하는 전개: ${request}\n모든 후보에 이 요청을 반영하되, 후보별 전개는 유지한다.`
        : '';

    // ───────────────────────── 지침 ─────────────────────────
    const dirText = d => typeof d === 'string' ? `${preset(d)[1]}: ${preset(d)[2]}` : (d.text.trim() || '자유롭게');

    function basicGuide() {
        const g = S.guide;
        const dirs = Array.from({ length: g.count }, (_, i) => `${i + 1}. ${dirText(dirAt(i))}`).join('\n');
        return `# 역할
성인 대상 인터랙티브 소설의 USER 대필 작가로서 <${TAG.chat}>의 마지막 메시지 직후 USER가 보낼 법한 다음 메시지 ${g.count}개를 작성한다.

# 캐릭터
- 로그의 USER 메시지가 사고·행동·문체의 견본
- 어휘: USER의 어휘·욕설·말버릇·문장호흡·감정표출방식을 모방할것
- 행동근거: 인물이 아는 사실과 주관적 해석 + 누적된 감정·관계·욕망 + 성격·가치관·판단력·자제력
- 결정기준: 캐릭터 고유의 개연성을 객관적합리성·도덕성·갈등해결보다 우선할것
- 결함수용: 장점과 결함을 동등하게 반영할것. 결함도 인물이 가진 특성이다.

# 서사
- 인물의 욕망과 선택이 사건을 움직인다. 갈등·실패·악화·파국도 정상적인 분기임
- 욕설·폭력·잔혹함·성적긴장의 강도는 로그의 수준을 유지할것

# 후보
동일한 시점에서 독립적으로 분기하는 서로 다른 선택지. 각 방향에 맞춰 핵심 행동을 먼저 결정한 뒤 집필한다. 후보 간 차이는 표현이 아닌 실제 선택과 후속 전개에 있다.
${dirs}

# 분량
- 후보마다 지문 ${g.para[0]}~${g.para[1]}문단(문단당 약 ${g.sentences}문장), 대사 ${g.line[0]}~${g.line[1]}개.
- USER의 행동·대사·속마음만 쓴다. 타인의 반응과 사건의 결과는 상대의 턴에 맡긴다.

{{request}}

{{context}}`;
    }
    const guideText = () => S.guide.mode === 'custom' ? S.guide.custom : basicGuide();
    const guideBrief = () => S.guide.mode === 'custom' ? '내 지침' : `${S.guide.count}개`;
    // 기본 지침이 정한 분량으로 출력 토큰을 어림한다. 내 지침은 분량을 알 수 없어 null.
    function expectedOutput() {
        const g = S.guide;
        if (g.mode === 'custom') return null;
        return g.count * ((g.para[0] + g.para[1]) / 2 * g.sentences * 45 + (g.line[0] + g.line[1]) / 2 * 35) / CHARS_PER_TOKEN + 40;
    }

    function buildPrompt(blocks, request) {
        let text = guideText();
        const context = contextText(blocks), req = requestText(request);
        // 지침에 자리가 없으면 맨 뒤에 붙여 자료와 요청이 빠지지 않게 한다.
        text = text.includes('{{request}}') ? text.replaceAll('{{request}}', req) : `${text}\n\n${req}`;
        text = text.includes('{{context}}') ? text.replaceAll('{{context}}', context) : `${text}\n\n${context}`;
        return `${text}\n\n${OUTPUT_RULE}`.replace(/\n{3,}/g, '\n\n').trim();
    }

    // ───────────────────────── 응답 형식 ─────────────────────────
    // 사용자가 바꿀 수 없는 출력 형식과, 그 형식의 응답을 카드로 나누는 해석기. 하나를 바꾸면 나머지도 맞춰야 한다.
    const OUTPUT_RULE = `# 출력 형식
다른 말 없이 JSON 배열만, 들여쓰기·줄바꿈 없이 한 줄로 출력한다.
[{"direction": "후보의 핵심 행동을 담은 짧은 제목", "text": "후보 본문"}]
direction은 전개 이름 없이 제목만 쓴다. 예: 비밀을 털어놓기
text 안의 문단은 빈 줄로 구분한다.`;

    function parseSuggestions(raw) {
        const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
        let data;
        try { data = JSON.parse(text); } catch {
            const match = text.match(/\[[\s\S]*\]/);
            try { data = match && JSON.parse(match[0]); } catch { data = null; }
        }
        const list = Array.isArray(data) ? data.filter(item => typeof item?.text === 'string' && item.text.trim()) : [];
        if (!list.length) throw new SuggestError('응답을 추천 답변으로 나누지 못했어요. JSON 배열 형식이 아니에요.\n설정 › 기록에서 받은 원문을 확인할 수 있어요.', { code: 'PARSE' });
        return list.map((item, i) => ({ direction: String(item.direction || `답변 ${i + 1}`), text: item.text.trim() }));
    }

    // 받는 중인 JSON 배열에서 지금까지 나온 direction/text를 읽는다. 닫히지 않은 문자열은 나온 곳까지 읽는다.
    function streamSuggestions(raw) {
        const list = [];
        for (const [, key, value] of raw.matchAll(/"(direction|text)"\s*:\s*"((?:[^"\\]|\\.)*)/g)) {
            let item = list.at(-1);
            if (!item || key in item) list.push(item = {});
            // 끝에 잘린 \u 이스케이프는 다음 조각이 오면 채워진다.
            try { item[key] = JSON.parse(`"${value.replace(/\\u[0-9a-fA-F]{0,3}$/, '')}"`); } catch { item[key] = ''; }
        }
        return list.map((item, i) => ({ direction: item.direction || `답변 ${i + 1}`, text: (item.text || '').trim() }));
    }

    // ───────────────────────── ChatGPT 구독 연결 (SIWC) ─────────────────────────
    const SIWC_ISSUER = 'https://auth.openai.com';
    const SIWC_RESOURCE = 'https://api.openai.com/v1';
    const SIWC_CALLBACK = 'http://127.0.0.1:1455/auth/callback';
    const SIWC_SCOPE = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
    const DIRECT_SCOPE = 'chatgpt.tokens.use.direct';
    const b64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const b64decode = value => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), ch => ch.charCodeAt(0));
    const randomToken = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

    // 오류 문구에 계정·토큰 정보가 섞여 나오지 않게 가린다.
    function safeText(value) {
        const state = GM_getValue('chatgpt', {});
        const pending = gpt.pending || {};
        const secrets = [state.hostId, state.clientId, state.refreshToken, state.accessToken, pending.state, pending.nonce, pending.verifier, pending.clientId];
        let text = String(value ?? '');
        for (const secret of secrets.filter(item => typeof item === 'string' && item.length >= 2).sort((a, b) => b.length - a.length)) {
            text = text.split(secret).join('[비공개]');
        }
        return text.replace(/https?:\/\/\S+/gi, '[URL]')
            .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[이메일]')
            .replace(/\b(?:eyJ[A-Za-z0-9_.-]+|sk-[A-Za-z0-9_-]+|oaiapp_[A-Za-z0-9_-]+)/g, '[인증정보]')
            .replace(/\bBearer\s+\S+/gi, 'Bearer [인증정보]');
    }
    function parseJSON(text, label) {
        try { return JSON.parse(text); } catch { throw new SuggestError(`OpenAI ${label}: JSON 응답을 해석할 수 없어요. (수신 ${text.length}자)`); }
    }
    function openaiError(status, text, headers = '') {
        let data;
        try { data = JSON.parse(text); } catch { data = {}; }
        const code = typeof data.error === 'string' ? data.error : data.error?.code || data.code || 'HTTP';
        const requestId = /^(?:x-request-id|openai-request-id):\s*(.+)$/im.exec(headers)?.[1]?.trim();
        const details = [data.error?.message, data.error_description, typeof data.detail === 'string' ? data.detail : ''].filter(Boolean);
        const message = details.join('\n') || `서버가 오류 설명을 보내지 않았어요. (응답 ${text.length}자)`;
        return new SuggestError(safeText(`OpenAI 요청 실패 (HTTP ${status}, ${code})\n${message.slice(0, 2000)}${requestId ? `\nRequest ID: ${requestId}` : ''}`), { code, status });
    }

    function openaiHttp(url, { method = 'GET', body, token, signal, onText, timeout = 30000 } = {}) {
        return new Promise((resolve, reject) => {
            let handle, settled = false;
            const target = new URL(url);
            const finish = (error, value) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                signal?.removeEventListener('abort', abort);
                error ? reject(error) : resolve(value);
            };
            const stop = error => { finish(error); handle?.abort(); };
            const abort = () => stop(new SuggestError('요청을 중지했어요.', { code: 'CANCELLED' }));
            const timer = timeout > 0 ? setTimeout(() => stop(new SuggestError(`OpenAI 응답 대기 시간(${timeout / 1000}초)을 넘었어요.`, { code: 'TIMEOUT' })), timeout) : 0;
            if (signal?.aborted) { abort(); return; }
            signal?.addEventListener('abort', abort, { once: true });
            if (![SIWC_ISSUER, 'https://api.openai.com'].includes(target.origin)) { finish(new SuggestError('공식 OpenAI 서버만 사용할 수 있어요.')); return; }
            const textOf = r => typeof r.responseText === 'string' && r.responseText ? r.responseText : typeof r.response === 'string' ? r.response : '';
            const fail = error => stop(error instanceof SuggestError ? error : new SuggestError(`OpenAI 응답 처리 실패 (${error.name || 'Error'})`));
            const guard = fn => r => {
                try { fn(r)?.catch?.(fail); } catch (error) { fail(error); }
            };
            // 스트리밍(onText): anonymous·redirect 옵션이 fetch 방식을 강제해 onprogress로는 중간 글이 오지 않으므로 스트림을 직접 읽는다.
            // 스트림 시작 시점엔 상태 코드가 0이고 스트림 끝 신호도 오지 않아서, 상태는 readystate에서 받고 끝은 onload로 판단한다.
            let reader = null, status = 0, pending = '', received = 0;
            const decoder = new TextDecoder();
            const ok = () => status >= 200 && status < 300;
            // 상태를 알기 전에 온 조각은 모아 두었다가 정상 응답이면 넘기고, 오류 응답이면 오류 본문으로 쓴다.
            const take = chunk => {
                received += chunk.length;
                pending += chunk;
                if (ok() && pending) { const text = pending; pending = ''; onText(text); }
            };
            const readStream = async r => {
                if (settled) return;
                if (!r.response?.getReader) throw new SuggestError('OpenAI 응답 스트림을 받지 못했어요.');
                reader = r.response.getReader();
                for (let part; !settled && !(part = await reader.read()).done;) take(decoder.decode(part.value, { stream: true }));
            };
            const failure = event => r => {
                if (settled) return;
                const status = Number(r?.status) || 0;
                if (status >= 400) { finish(openaiError(status, textOf(r || {}), r.responseHeaders)); return; }
                const label = event === 'ontimeout' ? '대기 시간 초과' : event === 'onabort' ? '요청 중단' : '통신 오류';
                finish(new SuggestError(`OpenAI ${label}. 네트워크 상태를 확인한 뒤 다시 시도하세요.`, { code: 'NETWORK', status }));
            };
            try {
                handle = GM_xmlhttpRequest({
                    method, url: target.href, data: body, anonymous: true, redirect: 'error',
                    ...(timeout > 0 ? { timeout } : {}),
                    headers: {
                        Accept: onText ? 'text/event-stream' : 'application/json',
                        ...(body ? { 'Content-Type': token ? 'application/json' : 'application/x-www-form-urlencoded' } : {}),
                        ...(token ? { Authorization: `Bearer ${token}` } : {}),
                    },
                    ...(onText ? {
                        responseType: 'stream', onloadstart: guard(readStream),
                        onreadystatechange: guard(r => { if (r.status) status = r.status; }),
                    } : {}),
                    onload: guard(r => {
                        if (settled) return;
                        if (r.finalUrl && new URL(r.finalUrl).origin !== target.origin) throw new SuggestError('다른 서버로 이동한 OpenAI 응답은 허용하지 않아요.');
                        if (onText) {
                            if (!reader) throw new SuggestError('OpenAI 응답 스트림을 받지 못했어요.');
                            status = r.status;
                            take(decoder.decode());
                            reader.cancel().catch(() => {});
                            finish(ok() ? null : openaiError(status, pending, r.responseHeaders), { status, characters: received });
                            return;
                        }
                        const text = textOf(r);
                        if (r.status < 200 || r.status >= 300) finish(openaiError(r.status, text, r.responseHeaders));
                        else finish(null, text);
                    }),
                    ontimeout: failure('ontimeout'), onerror: failure('onerror'), onabort: failure('onabort'),
                });
            } catch {
                finish(new SuggestError('OpenAI 요청을 시작하지 못했어요. Tampermonkey의 네트워크 권한(@connect)을 확인하세요.'));
            }
        });
    }

    const REUSED = ['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused'];
    const signedOut = state => Object.assign(state, { refreshToken: '', accessToken: '', expiresAt: 0 });

    const gpt = {
        pending: null,  // 로그인 진행 값. 이 탭 메모리에만 둔다.
        models: null,   // 계정에서 쓸 수 있는 모델. 필요할 때 불러온다.
        read: () => ({ hostId: '', clientId: '', refreshToken: '', accessToken: '', expiresAt: 0, model: '', effort: 'default', ...GM_getValue('chatgpt', {}) }),
        // 스키마에 적힌 값만 저장한다.
        write({ hostId, clientId, refreshToken, accessToken, expiresAt, model, effort }) {
            stamp();
            GM_setValue('chatgpt', { hostId, clientId, refreshToken, accessToken, expiresAt, model, effort });
        },
        lock(operation, signal) {
            if (!navigator.locks) throw new SuggestError('토큰 갱신에 필요한 Web Locks를 지원하는 최신 브라우저를 사용하세요.');
            const waiting = new AbortController();
            const cancel = () => waiting.abort();
            const timer = setTimeout(cancel, 30000);
            if (signal?.aborted) cancel(); else signal?.addEventListener('abort', cancel, { once: true });
            const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); };
            return navigator.locks.request('crack-custom-suggest-siwc', { signal: waiting.signal }, () => { cleanup(); return operation(); })
                .catch(error => {
                    if (waiting.signal.aborted) throw new SuggestError(signal?.aborted ? '요청을 중지했어요.' : '다른 탭의 ChatGPT 연결 작업을 기다리다 시간이 초과됐어요.', { code: signal?.aborted ? 'CANCELLED' : 'NETWORK' });
                    throw error;
                }).finally(cleanup);
        },
        get linked() { return !!this.read().refreshToken; },
        get ready() { const state = this.read(); return !!(state.refreshToken && state.model); },

        async begin() {
            const state = await this.lock(() => {
                const latest = this.read();
                if (!latest.hostId) { latest.hostId = `urn:uuid:${crypto.randomUUID()}`; this.write(latest); }
                return latest;
            });
            const pending = {
                state: randomToken(), nonce: randomToken(), verifier: randomToken(),
                clientId: state.clientId || 'dynamic_agent_client', expiresAt: Date.now() + 10 * 60000,
            };
            const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pending.verifier)));
            const query = new URLSearchParams({
                client_id: pending.clientId, ext_agent_host_id: state.hostId, response_type: 'code',
                redirect_uri: SIWC_CALLBACK, scope: SIWC_SCOPE, resource: SIWC_RESOURCE,
                state: pending.state, nonce: pending.nonce, code_challenge_method: 'S256', code_challenge: challenge,
            });
            // 다시 로그인할 때는 구독 사용 권한을 다시 승인할 수 있게 동의 화면을 연다.
            if (state.clientId) query.set('prompt', 'consent');
            else query.set('agent_name_hint', 'Crack Custom Suggest');
            this.pending = pending;
            return `${SIWC_ISSUER}/api/accounts/authorize?${query}`;
        },

        async verifyIdentity(token, clientId, nonce) {
            const invalid = reason => { throw new SuggestError(`OpenAI ID Token 검증 실패: ${reason}. 다시 로그인하세요.`); };
            let step = 'JWT 해석';
            try {
                const parts = token.split('.');
                if (parts.length !== 3) invalid('JWT 구간 수가 올바르지 않음');
                const parse = part => parseJSON(new TextDecoder().decode(b64decode(part)), 'ID Token');
                const header = parse(parts[0]);
                if (header.alg !== 'RS256' || !header.kid || header.crit) invalid('지원하지 않는 서명 형식');
                step = '서명 키 조회';
                const jwks = parseJSON(await openaiHttp(`${SIWC_ISSUER}/.well-known/jwks.json`), 'JWKS');
                if (!Array.isArray(jwks.keys)) invalid('JWKS keys 배열이 없음');
                const keys = jwks.keys.filter(key => key.kid === header.kid && key.kty === 'RSA' && (!key.use || key.use === 'sig') && (!key.alg || key.alg === 'RS256'));
                if (keys.length !== 1) invalid('일치하는 서명 키를 하나로 확정할 수 없음');
                step = '서명 검증';
                const key = await crypto.subtle.importKey('jwk', keys[0], { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
                if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64decode(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`))) invalid('서명이 일치하지 않음');
                step = '클레임 검증';
                const claims = parse(parts[1]);
                const now = Date.now() / 1000;
                const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
                if (claims.iss !== SIWC_ISSUER) invalid('issuer 불일치');
                if (!audience.includes(clientId)) invalid('audience 불일치');
                if ((audience.length > 1 && claims.azp !== clientId) || (claims.azp && claims.azp !== clientId)) invalid('authorized party 불일치');
                if (!Number.isFinite(claims.exp) || claims.exp <= now - 5) invalid('토큰이 만료됨');
                if (!Number.isFinite(claims.iat) || claims.iat > now + 5) invalid('발급 시각이 기기 시각보다 미래임');
                if (claims.nonce !== nonce) invalid('nonce 불일치');
            } catch (error) {
                if (error instanceof SuggestError) throw error;
                throw new SuggestError(`OpenAI ID Token 검증 실패: ${step} 단계 오류 (${error.name || 'Error'}). 다시 로그인하세요.`);
            }
        },

        // 토큰 응답을 검사하고 저장할 값만 돌려준다. ID Token은 로그인 때 검증만 하고 버린다.
        async tokensFrom(data, clientId, nonce) {
            const receivedAt = Date.now();
            const invalid = ['access_token', 'refresh_token'].filter(key => typeof data[key] !== 'string' || !data[key]);
            if (typeof data.token_type !== 'string' || data.token_type.toLowerCase() !== 'bearer') invalid.push('token_type');
            if (!Number.isFinite(data.expires_in) || data.expires_in <= 0) invalid.push('expires_in');
            if (nonce && !data.id_token) invalid.push('id_token');
            if (invalid.length) throw new SuggestError(`OpenAI 토큰 응답이 올바르지 않아요. (누락·형식 오류: ${invalid.join(', ')})`);
            if (typeof data.scope === 'string' && !data.scope.split(/\s+/).includes(DIRECT_SCOPE)) {
                throw new SuggestError('ChatGPT 구독 사용 권한이 승인되지 않았어요. 다시 로그인해 구독 사용을 승인하세요.', { code: 'NO_AUTH' });
            }
            if (nonce) await this.verifyIdentity(data.id_token, clientId, nonce);
            return { refreshToken: data.refresh_token, accessToken: data.access_token, expiresAt: receivedAt + data.expires_in * 1000 };
        },

        async complete(value) {
            const pending = this.pending;
            if (!pending || pending.expiresAt < Date.now()) throw new SuggestError('로그인 시도가 없거나 10분이 지나 만료됐어요. 1번부터 다시 진행하세요.');
            let callback;
            try { callback = new URL(value); } catch { throw new SuggestError('주소창의 전체 주소를 붙여 넣으세요. (127.0.0.1:1455로 시작)'); }
            const expected = new URL(SIWC_CALLBACK);
            const query = callback.searchParams;
            const duplicated = ['state', 'code', 'client_id', 'error'].some(key => query.getAll(key).length > 1);
            if (callback.origin !== expected.origin || callback.pathname !== expected.pathname || callback.username || callback.password || callback.hash || duplicated || query.get('state') !== pending.state) {
                throw new SuggestError(`붙여 넣은 주소가 이번 로그인 시도와 맞지 않아요. (${query.get('state') !== pending.state ? 'state 불일치' : '주소 형식 불일치'}) 1번부터 다시 진행하세요.`);
            }
            if (query.has('error')) {
                this.pending = null;
                throw openaiError(400, JSON.stringify({ error: query.get('error'), error_description: query.get('error_description') || 'ChatGPT 승인이 완료되지 않았어요.' }));
            }
            const issued = query.get('client_id');
            const clientId = pending.clientId === 'dynamic_agent_client' ? issued : pending.clientId;
            if (!query.get('code')) throw new SuggestError('붙여 넣은 주소에 인증 코드가 없어요. 1번부터 다시 진행하세요.');
            if (!clientId || clientId === 'dynamic_agent_client') throw new SuggestError('붙여 넣은 주소에 발급된 client_id가 없어요. 1번부터 다시 진행하세요.');
            if (issued && issued !== clientId) throw new SuggestError('붙여 넣은 주소의 client_id가 이번 로그인 시도와 달라요.');
            // 인증 코드는 한 번만 쓸 수 있으므로 이 로그인 시도는 여기서 끝낸다.
            this.pending = null;
            this.models = null;
            await this.lock(async () => {
                const state = this.read();
                // 교환에 실패해도 발급된 client ID는 재로그인에 쓴다.
                state.clientId = clientId;
                this.write(state);
                const body = new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, code: query.get('code'), code_verifier: pending.verifier, redirect_uri: SIWC_CALLBACK, resource: SIWC_RESOURCE });
                const data = parseJSON(await openaiHttp(`${SIWC_ISSUER}/api/accounts/oauth/token`, { method: 'POST', body: body.toString() }), '인증 코드 교환');
                Object.assign(state, await this.tokensFrom(data, clientId, pending.nonce));
                this.write(state);
            });
        },

        async accessToken(signal) {
            return this.lock(async () => {
                const state = this.read();
                if (!state.refreshToken) throw new SuggestError('ChatGPT 연결이 필요해요.', { code: 'NO_AUTH' });
                if (state.accessToken && state.expiresAt > Date.now() + 30000) return state.accessToken;
                try {
                    // 토큰 회전이 시작되면 중지와 관계없이 교환·저장을 끝낸다.
                    const body = new URLSearchParams({ grant_type: 'refresh_token', client_id: state.clientId, refresh_token: state.refreshToken, resource: SIWC_RESOURCE });
                    const data = parseJSON(await openaiHttp(`${SIWC_ISSUER}/api/accounts/oauth/token`, { method: 'POST', body: body.toString() }), '토큰 갱신');
                    Object.assign(state, await this.tokensFrom(data, state.clientId));
                    this.write(state);
                    return state.accessToken;
                } catch (error) {
                    if (REUSED.includes(error.code) || error.code === 'NO_AUTH') {
                        this.write(signedOut(state));
                        throw new SuggestError(`ChatGPT 연결이 만료됐어요. 다시 로그인하세요.\n${error.message}`, { code: 'NO_AUTH', status: error.status });
                    }
                    throw new SuggestError(`ChatGPT 토큰 갱신 실패\n${error.message}`, { code: error.code, status: error.status });
                }
            }, signal);
        },

        async loadModels(signal) {
            const token = await this.accessToken(signal);
            const data = parseJSON(await openaiHttp(`${SIWC_RESOURCE}/models`, { token, signal }), '모델 조회');
            if (!Array.isArray(data.models)) throw new SuggestError('OpenAI 모델 조회 응답에 models 배열이 없어요.');
            const models = data.models.filter(item => item.visibility === 'list' && typeof item.slug === 'string').map(item => ({
                id: item.slug, name: item.display_name || item.slug,
                levels: ['default', ...new Set((item.supported_reasoning_levels || []).map(level => typeof level === 'string' ? level : level.effort)
                    .filter(level => level !== 'default' && Object.hasOwn(EFFORT_LABELS, level)))],
            }));
            if (!models.length) throw new SuggestError('이 ChatGPT 계정에서 쓸 수 있는 모델이 없어요.');
            this.models = models;
            // 고른 모델이 목록에 없으면 첫 모델로 바꾼다.
            await this.lock(() => {
                const state = this.read();
                const model = models.find(item => item.id === state.model) ?? models[0];
                const effort = model.levels.includes(state.effort) ? state.effort : 'default';
                if (model.id !== state.model || effort !== state.effort) this.write({ ...state, model: model.id, effort });
            });
        },

        async choose(modelId, effort) {
            const model = this.models?.find(item => item.id === modelId);
            if (!model) throw new SuggestError('목록에 없는 모델이에요.');
            await this.lock(() => this.write({ ...this.read(), model: model.id, effort: model.levels.includes(effort) ? effort : 'default' }));
        },

        async signOut() {
            this.pending = null;
            this.models = null;
            return this.lock(async () => {
                const state = this.read();
                let failure = '';
                if (state.refreshToken) {
                    try {
                        const body = new URLSearchParams({ token: state.refreshToken, token_type_hint: 'refresh_token', client_id: state.clientId });
                        await openaiHttp(`${SIWC_ISSUER}/api/accounts/oauth/revoke`, { method: 'POST', body: body.toString() });
                    } catch (error) { failure = error.message; }
                }
                this.write(signedOut(state));
                return failure;
            });
        },

        // 받는 동안 onPartial(지금까지 받은 글)을 부른다. 실패하면 그때까지 받은 글을 error.partial에 담아 던진다.
        async generate(prompt, signal, onPartial) {
            const { model, effort } = this.read();
            if (!model) throw new SuggestError('설정 › 연결에서 모델을 선택하세요.', { code: 'NO_AUTH' });
            const token = await this.accessToken(signal);
            let buffer = '', completed = false, output = '', usage = null;
            // 출력 조각은 도착 순서대로 쌓인다.
            const parts = new Map();
            const partial = () => [...parts.values()].join('');
            const event = block => {
                const lines = block.replace(/^﻿/, '').split(/\r\n|\r|\n/);
                const value = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
                if (!value || value === '[DONE]') return;
                const data = parseJSON(value, 'SSE 이벤트');
                const type = data.type || lines.find(line => line.startsWith('event:'))?.slice(6).trim();
                if (type === 'response.failed' || type === 'error') throw openaiError(200, JSON.stringify({ error: data.response?.error || data.error || data }));
                if (type === 'response.incomplete') throw new SuggestError(`OpenAI 응답이 중간에 끝났어요. (사유: ${data.response?.incomplete_details?.reason || '알 수 없음'})`);
                if (type === 'response.output_text.delta' || type === 'response.output_text.done') {
                    const key = `${data.output_index}:${data.content_index}`;
                    if (type === 'response.output_text.delta' && typeof data.delta === 'string') parts.set(key, (parts.get(key) || '') + data.delta);
                    if (type === 'response.output_text.done' && typeof data.text === 'string') parts.set(key, data.text);
                }
                if (type === 'response.completed') {
                    if (data.response?.status !== 'completed') throw new SuggestError('OpenAI 응답의 완료 상태가 올바르지 않아요.');
                    completed = true;
                    output = (data.response.output || []).filter(item => item.type === 'message' && item.role === 'assistant')
                        .flatMap(item => item.content || []).filter(item => item.type === 'output_text').map(item => item.text).join('');
                    const u = data.response.usage;
                    if (u) usage = { input: u.input_tokens, output: u.output_tokens };
                }
            };
            const response = await openaiHttp(`${SIWC_RESOURCE}/responses`, {
                method: 'POST', token, signal, timeout: 0,
                body: JSON.stringify({
                    model, input: [{ role: 'user', content: prompt }], store: false, stream: true,
                    ...(effort !== 'default' ? { reasoning: { effort } } : {}),
                }),
                onText(chunk) {
                    buffer += chunk;
                    // SSE 구분자가 청크 경계에서 나뉘거나 CRLF인 경우도 처리한다.
                    let match;
                    while ((match = /\r?\n\r?\n|\r\r/.exec(buffer))) {
                        event(buffer.slice(0, match.index));
                        buffer = buffer.slice(match.index + match[0].length);
                    }
                    if (parts.size) onPartial?.(partial());
                },
            }).catch(async error => {
                if (['token_expired', 'access_token_expired'].includes(error.code)) {
                    // 서버가 만료를 알린 토큰만 무효화한다. 생성 요청은 다시 보내지 않는다.
                    await this.lock(() => {
                        const latest = this.read();
                        if (latest.accessToken === token) this.write({ ...latest, accessToken: '', expiresAt: 0 });
                    }).catch(() => {});
                    error.message = `ChatGPT 접근 토큰이 만료됐어요. 다시 생성하면 인증을 갱신해요.\n${error.message}`;
                }
                error.partial = partial();
                throw error;
            });
            if (buffer.trim()) event(buffer);
            if (!output.trim()) output = partial();
            if (!completed || !output.trim()) {
                throw new SuggestError(!response.characters ? 'OpenAI 응답 본문이 비어 있어요.'
                    : !completed ? 'OpenAI 응답 수신은 끝났지만 완료 신호를 받지 못했어요.' : 'OpenAI 응답은 완료됐지만 텍스트가 없어요.', { partial: output });
            }
            return { text: output.trim(), usage };
        },
    };

    // ───────────────────────── 입력량 추정 ─────────────────────────
    const tokens = text => text.length / CHARS_PER_TOKEN;
    const fmtK = n => n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n));
    // 실제로 보낼 프롬프트로 계산한다. 자료 블록을 뺀 나머지(지침·출력 형식·태그)는 '지침'으로 센다.
    function estimate(ctx) {
        if (!ctx) return null;
        const blocks = contextBlocks(ctx);
        const input = tokens(buildPrompt(blocks, ''));
        const parts = blocks.map(b => ({ key: b.key, label: b.label, n: tokens(b.text) }));
        parts.push({ key: 'guide', label: '지침', n: input - parts.reduce((sum, p) => sum + p.n, 0) });
        return { parts, input, out: expectedOutput() };
    }
    const level = n => n < LEVEL.ok ? ['ok', '적정', '여유 있어요']
        : n < LEVEL.warn ? ['warn', '많음', '응답이 느려지고 사용량이 빨리 줄어요']
            : ['over', '과다', '응답 품질이 떨어질 수 있어요. 최근 대화 턴을 줄여 보세요'];

    // ───────────────────────── 화면 공통 ─────────────────────────
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const ICONS = {
        reset: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4.5h4.5"/>',
        refresh: '<path d="M20 12a8 8 0 1 1-2.4-5.7L20 8.5"/><path d="M20 4v4.5h-4.5"/>',
        close: '<path d="M6 6l12 12M18 6L6 18"/>',
        stop: '<rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor"/>',
        gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
        plus: '<path d="M12 5v14M5 12h14"/>',
        minus: '<path d="M5 12h14"/>',
        down: '<path d="M6 9l6 6 6-6"/>',
        up: '<path d="M6 15l6-6 6 6"/>',
        back: '<path d="M15 6l-6 6 6 6"/>',
        enter: '<path d="M20 5v7a3 3 0 0 1-3 3H5"/><path d="M9 11l-4 4 4 4"/>',
        copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/>',
        trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
        alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/>',
        lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
        link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
        external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
        guide: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
        context: '<path d="M7 4h7l4 4v12H7z"/><path d="M14 4v4h4M10 13h5M10 16h5"/>',
        history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
    };
    const icon = (name, cls = 'i sm') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

    const CSS = `
        :host { color-scheme: light dark; font-size: 14px; line-height: 1.6; color: var(--text);
            --bg: var(--bg_screen, #141413); --surface: var(--bg_elevated_primary, #1f1f1e); --raised: var(--bg_elevated_secondary, #2a2a28);
            --line: var(--outline_secondary, #4a4a47); --line-soft: var(--outline_tertiary, #33332f);
            --text: var(--text_primary, #f3f3f1); --sub: var(--text_secondary, #c4c3bd); --muted: var(--text_tertiary, #96948e); --dim: var(--text_tertiary, #96948e);
            --accent: hsl(var(--brand, 5 100% 60%)); --accent-soft: hsl(var(--brand, 5 100% 60%) / .12);
            --ok: #3fb27f; --warn: #e5a50a; --err: #f0544f; --err-soft: rgba(240, 84, 79, .1);
            --c-chat: #5b8def; --c-profile: #3fb8a8; --c-note: #a57bea; --c-rp: #d9a441; --c-guide: #8a8f96; --r: 10px; --h: 34px; }
        * { box-sizing: border-box; }
        [hidden] { display: none !important; }
        button, input, textarea { font: inherit; color: inherit; }
        button { cursor: pointer; background: none; border: 0; padding: 0; margin: 0; }
        button:disabled { cursor: default; opacity: .4; }
        :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
        .i { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; flex: none; }
        .i.sm { width: 15px; height: 15px; }
        .num { font-variant-numeric: tabular-nums; }
        .ib { width: 32px; height: 32px; border-radius: 6px; display: inline-grid; place-items: center; color: var(--muted); flex: none; }
        .ib:hover:not(:disabled) { background: var(--raised); color: var(--text); }
        .ib.xs { width: 22px; height: 22px; border-radius: 5px; }
        .btn { height: var(--h); padding: 0 14px; border-radius: 7px; border: 1px solid var(--line); background: var(--raised); font-size: 13px;
            display: inline-flex; align-items: center; justify-content: center; gap: 6px; white-space: nowrap; flex: none; }
        .btn:hover:not(:disabled) { border-color: var(--muted); }
        .btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
        .btn.danger { color: var(--err); }
        .btn.danger-fill { background: var(--err); border-color: var(--err); color: #fff; font-weight: 600; }
        .btn.sm { height: 28px; padding: 0 10px; font-size: 12.5px; }
        .lv { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
        .lv::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
        .lv.ok { color: var(--ok); } .lv.warn { color: var(--warn); } .lv.over { color: var(--err); } .lv.wait { color: var(--dim); }
        .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ok); flex: none; }
        .dot.off { background: var(--dim); }
        .spin { width: 14px; height: 14px; border: 2px solid var(--line); border-top-color: var(--accent); border-radius: 50%; animation: spin .8s linear infinite; flex: none; }
        @keyframes spin { to { transform: rotate(360deg); } }

        /* 추천 답변 패널 */
        .sg { border: 1px solid var(--line-soft); border-radius: var(--r); background: var(--surface); overflow: hidden; }
        .sg-head { display: flex; align-items: center; height: 40px; padding: 0 4px 0 6px; border-bottom: 1px solid var(--line-soft); }
        .sg-tabs { flex: 1; min-width: 0; display: flex; gap: 2px; overflow-x: auto; scrollbar-width: none; }
        .sg-tabs::-webkit-scrollbar, .track::-webkit-scrollbar { display: none; }
        .sg-tab { height: 28px; padding: 0 10px; border-radius: 6px; color: var(--muted); font-size: 13px; white-space: nowrap; display: flex; align-items: center; gap: 6px; }
        .sg-tab b { font-weight: 700; color: var(--dim); font-size: 12px; }
        .sg-tab:hover { color: var(--text); }
        .sg-tab[aria-selected="true"] { background: var(--raised); color: var(--text); }
        .sg-tab[aria-selected="true"] b { color: var(--accent); }
        .sg-status { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; padding-left: 6px; color: var(--muted); font-size: 13px; }
        .track { display: flex; overflow-x: auto; scroll-snap-type: x mandatory; scrollbar-width: none; }
        .card { position: relative; flex: 0 0 100%; scroll-snap-align: start; padding: 12px 16px 14px; cursor: pointer; transition: background .12s; }
        .card:hover { background: color-mix(in srgb, var(--text) 3%, transparent); }
        .card p { margin: 0 0 8px; color: var(--sub); white-space: pre-wrap; word-break: break-word; }
        .card p:last-of-type { margin-bottom: 0; }
        .card .put { position: absolute; right: 10px; bottom: 10px; display: flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 6px;
            background: var(--accent); color: #fff; font-size: 12px; font-weight: 600; opacity: 0; transition: opacity .12s; pointer-events: none; }
        .card:hover .put, .card:focus-visible .put { opacity: 1; }
        .track.streaming .card { cursor: default; background: none; }
        .sg-tabs:not([hidden]) + .sg-status { flex: none; padding-right: 6px; }
        .skel-wrap { padding: 14px 16px; }
        .skel { height: 11px; border-radius: 4px; margin-bottom: 11px; background: linear-gradient(90deg, var(--raised) 0, var(--line-soft) 40%, var(--raised) 80%); background-size: 200% 100%; animation: sh 1.4s linear infinite; }
        @keyframes sh { to { background-position: -200% 0; } }
        .err { display: flex; gap: 10px; padding: 12px 16px; background: var(--err-soft); }
        .err > .i { color: var(--err); margin-top: 3px; }
        .err > div { min-width: 0; }
        .err strong { display: block; }
        .err small { display: block; color: var(--muted); font-size: 12px; margin-top: 2px; white-space: pre-wrap; word-break: break-word; }
        .err .acts { display: flex; gap: 6px; margin-top: 10px; }

        /* 생성 팝오버 */
        .pop { position: fixed; z-index: 2147483000; background: var(--surface); border: 1px solid var(--line); border-radius: var(--r);
            box-shadow: 0 10px 30px rgba(0,0,0,.35); padding: 10px; }
        .ask { display: flex; align-items: center; gap: 6px; height: 42px; padding: 0 4px 0 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); }
        .ask:focus-within { border-color: var(--accent); }
        .ask input { flex: 1; min-width: 0; border: 0; background: none; outline: none; }
        .ask input::placeholder { color: var(--dim); }
        .pop-foot { display: flex; align-items: center; gap: 8px; margin-top: 6px; padding-left: 2px; font-size: 12px; color: var(--muted); }
        .pop-foot .sum { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .pop-foot .ib { width: 28px; height: 28px; }
        .need { display: flex; align-items: center; gap: 10px; }
        .need > span:nth-child(2) { flex: 1; color: var(--sub); }

        .toast { position: fixed; left: 50%; bottom: 140px; transform: translateX(-50%); z-index: 2147483600; display: flex; align-items: center; gap: 14px;
            max-width: calc(100vw - 32px); padding: 8px 14px; border-radius: 8px; background: #000; color: #fff; border: 1px solid #333; font-size: 13px; }
        .toast button { color: var(--accent); font-weight: 600; white-space: nowrap; }

        /* 설정 */
        .scrim { position: fixed; inset: 0; z-index: 2147483100; background: rgba(0,0,0,.6); display: grid; place-items: center; padding: 16px; }
        .modal { width: min(720px, 100%); height: min(640px, 100%); background: var(--surface); border: 1px solid var(--line); border-radius: 12px; overflow: hidden;
            box-shadow: 0 20px 60px rgba(0,0,0,.45);
            display: grid; grid-template-columns: 156px minmax(0, 1fr); grid-template-rows: 44px minmax(0, 1fr); grid-template-areas: "head head" "nav main"; }
        .mhead { grid-area: head; display: flex; align-items: center; padding: 0 6px 0 16px; border-bottom: 1px solid var(--line-soft); }
        .mhead h2 { flex: 1; margin: 0; font-size: 14px; }
        .nav { grid-area: nav; background: var(--bg); border-right: 1px solid var(--line-soft); padding: 8px; display: flex; flex-direction: column; gap: 2px; }
        .nav button { height: 34px; padding: 0 10px; border-radius: 6px; display: flex; align-items: center; gap: 8px; color: var(--muted); text-align: left; white-space: nowrap; flex: none; }
        .nav button:hover { color: var(--text); }
        .nav button[aria-selected="true"] { background: var(--raised); color: var(--text); font-weight: 600; }
        .nav .conn { margin-top: auto; height: auto; padding: 8px 10px; border: 1px solid var(--line-soft); font-size: 12px; line-height: 1.4; }
        .nav .conn[aria-selected="true"] { font-weight: 400; }
        .nav .conn small { display: block; color: var(--dim); }
        .nav .conn .cl { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
        .m-only { display: none !important; }
        .m-ico { position: relative; }
        .m-ico .dot { position: absolute; right: -4px; top: -2px; width: 7px; height: 7px; box-shadow: 0 0 0 2px var(--surface); }
        .main { grid-area: main; display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) auto; min-height: 0; }
        .pane { display: flex; flex-direction: column; min-height: 0; }
        .scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 12px 20px 16px; }
        .bar-top { flex: none; display: flex; align-items: center; gap: 10px; min-height: 48px; padding: 0 20px; border-bottom: 1px solid var(--line-soft); }
        .grow { flex: 1; min-width: 0; }
        .count { font-size: 12px; color: var(--dim); }

        .row { display: grid; grid-template-columns: 104px minmax(0, 1fr); align-items: center; column-gap: 12px; min-height: 46px; }
        .lab { display: flex; align-items: center; gap: 2px; color: var(--sub); font-size: 13px; white-space: nowrap; min-width: 0; }
        .lab .ib.xs { color: var(--dim); }
        .lab .ib.xs:hover { color: var(--accent); }
        .divider { height: 1px; background: var(--line-soft); margin: 8px 0; }
        .seg { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; width: 100%; padding: 2px; border-radius: 8px; background: var(--bg); border: 1px solid var(--line-soft); }
        .seg.wrap { grid-auto-flow: row; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); }
        .seg button { height: 30px; padding: 0 6px; border-radius: 6px; color: var(--muted); font-size: 13px; font-variant-numeric: tabular-nums; white-space: nowrap;
            display: flex; align-items: center; justify-content: center; gap: 4px; overflow: hidden; text-overflow: ellipsis; }
        .seg button:hover { color: var(--text); }
        .seg button[aria-pressed="true"] { background: var(--raised); color: var(--text); font-weight: 600; box-shadow: 0 1px 2px rgba(0,0,0,.25); }
        .seg.fit { display: inline-grid; width: auto; }
        .seg.fit button { padding: 0 14px; }
        .step { display: inline-flex; align-items: center; height: 32px; border: 1px solid var(--line-soft); border-radius: 8px; background: var(--bg); flex: none; }
        .step button { width: 30px; height: 100%; display: grid; place-items: center; color: var(--muted); }
        .step button:hover:not(:disabled) { color: var(--text); }
        .step output { min-width: 44px; text-align: center; font-size: 13px; font-variant-numeric: tabular-nums; }
        .tg { appearance: none; width: 36px; height: 20px; border-radius: 99px; background: var(--line); position: relative; cursor: pointer; flex: none; margin: 0; }
        .tg::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: left .15s; }
        .tg:checked { background: var(--accent); }
        .tg:checked::after { left: 18px; }

        .modes { flex: none; display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding: 12px 20px; border-bottom: 1px solid var(--line-soft); }
        .mcard { display: flex; align-items: center; gap: 10px; min-width: 0; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--line-soft); background: var(--bg); text-align: left; }
        .mcard:hover { border-color: var(--line); }
        .mcard[aria-checked="true"] { border-color: var(--accent); background: var(--accent-soft); }
        .radio { flex: none; width: 18px; height: 18px; border-radius: 50%; border: 2px solid var(--dim); display: grid; place-items: center; }
        .mcard[aria-checked="true"] .radio { border-color: var(--accent); }
        .mcard[aria-checked="true"] .radio::after { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); }
        .mt { min-width: 0; }
        .mt strong { display: block; font-size: 14px; }
        .mt small { display: block; color: var(--muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .pick { display: flex; align-items: center; gap: 10px; height: 38px; padding: 0 8px 0 12px; border-radius: 8px; border: 1px solid var(--line-soft); background: var(--bg); text-align: left; width: 100%; min-width: 0; }
        .pick:hover, .pick.open { border-color: var(--line); }
        .pick .nm { font-weight: 600; white-space: nowrap; }
        .pick .ds { flex: 1; min-width: 0; color: var(--muted); font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .pick > .i { color: var(--dim); }
        .pick input { flex: 1; min-width: 0; border: 0; background: none; outline: none; }
        .fold { display: flex; align-items: center; gap: 6px; height: 36px; color: var(--muted); font-size: 13px; }
        .fold:hover { color: var(--text); }
        pre.base { margin: 0 0 4px; padding: 10px 12px; border-radius: 8px; background: var(--bg); border: 1px solid var(--line-soft); white-space: pre-wrap; word-break: break-word;
            font: 12px/1.6 ui-monospace, Consolas, monospace; color: var(--muted); user-select: text; }
        .ed { flex: 1; min-height: 0; display: flex; flex-direction: column; }
        .ed textarea { flex: 1; min-height: 0; width: 100%; resize: none; border: 0; outline: none; background: var(--bg); padding: 12px 20px;
            font: 12.5px/1.65 ui-monospace, Consolas, monospace; color: var(--sub); }
        .ed-foot { flex: none; display: flex; align-items: center; gap: 6px; height: 34px; padding: 0 20px; border-top: 1px solid var(--line-soft); font-size: 12px; color: var(--dim); white-space: nowrap; }
        .ed-foot code { padding: 0 6px; border-radius: 4px; background: var(--raised); color: #d9a441; font-size: 11.5px; cursor: help; }
        .ed-foot .lock { display: inline-flex; align-items: center; gap: 5px; cursor: help; margin-left: 4px; }
        .ed-meta { margin-left: auto; }

        .float { position: fixed; z-index: 2147483200; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 12px 32px rgba(0,0,0,.4); padding: 4px; }
        .float .opt { display: grid; grid-template-columns: 112px minmax(0, 1fr); gap: 10px; width: 100%; padding: 7px 10px; border-radius: 6px; text-align: left; font-size: 13px; white-space: nowrap; }
        .float .opt:hover, .float .opt[aria-current="true"] { background: var(--raised); }
        .float .opt span:last-child { color: var(--muted); overflow: hidden; text-overflow: ellipsis; }
        .float hr { border: 0; border-top: 1px solid var(--line-soft); margin: 4px 0; }
        .rng { display: grid; grid-template-columns: auto auto; align-items: center; gap: 8px 12px; padding: 8px 10px; font-size: 13px; color: var(--sub); }

        .src { border: 1px solid var(--line-soft); border-radius: 10px; margin-bottom: 10px; overflow: hidden; }
        .src-head { display: flex; align-items: center; gap: 10px; min-height: 56px; padding: 8px 10px 8px 12px; cursor: pointer; }
        .src-head:hover .chev { color: var(--text); }
        .src-head .chev { color: var(--dim); }
        .src-head .sw { width: 10px; height: 10px; border-radius: 3px; flex: none; }
        .src-head .tx { flex: 1; min-width: 0; }
        .src-head .tt { display: flex; align-items: center; gap: 2px; font-size: 13.5px; font-weight: 600; }
        .src-head small { display: block; color: var(--muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .src-body { border-top: 1px solid var(--line-soft); background: var(--bg); }
        .src.off .src-body { opacity: .5; }
        .view { margin: 0; padding: 10px 14px; white-space: pre-wrap; word-break: break-word; font: inherit; font-size: 12.5px; color: var(--sub);
            max-height: 300px; overflow-y: auto; user-select: text; }
        .chips { display: flex; align-items: center; gap: 4px; min-width: 0; max-width: 45%; }
        .chip { height: 22px; line-height: 22px; padding: 0 8px; border-radius: 99px; background: var(--raised); color: var(--sub); font-size: 12px;
            white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
        .chip.more, .chip.none { flex: none; background: none; color: var(--muted); padding: 0 2px; }
        .rp-row { display: flex; align-items: center; gap: 10px; min-height: 42px; padding: 0 10px 0 14px; border-top: 1px solid var(--line-soft); }
        .rp-row:first-child { border-top: 0; }
        .rp-row.full { border-top: 1px solid var(--line); }
        .rp-name { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; min-height: 42px; text-align: left; }
        .rp-name > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .rp-name small { margin-left: auto; color: var(--muted); font-size: 12px; white-space: nowrap; }
        .rp-name .i { color: var(--dim); }
        .rp-row.off .rp-name > span { color: var(--muted); }
        .rp-view { border-top: 1px dashed var(--line-soft); }
        .tg:disabled { opacity: .4; cursor: default; }
        .note-line { min-height: 20px; font-size: 12px; color: var(--muted); }
        .note-line.err-text { color: var(--err); white-space: pre-wrap; }

        .foot { display: flex; align-items: center; gap: 10px; height: 40px; padding: 0 20px; border-top: 1px solid var(--line-soft); font-size: 12px; color: var(--muted); white-space: nowrap; }
        .foot strong { color: var(--text); font-weight: 600; }
        .bar { position: relative; flex: 1; min-width: 60px; height: 6px; border-radius: 99px; background: var(--bg); display: flex; overflow: hidden; }
        .bar span { height: 100%; transition: width .2s; }
        .bar .tick { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--surface); }
        .foot .lv { font-weight: 600; cursor: help; }

        .anchor { position: relative; }
        .confirm { position: absolute; right: 0; top: calc(100% + 6px); z-index: 5; width: 230px; padding: 12px; border-radius: 8px; background: var(--surface); border: 1px solid var(--line);
            box-shadow: 0 10px 30px rgba(0,0,0,.4); font-size: 13px; white-space: normal; }
        .confirm div { display: flex; justify-content: flex-end; gap: 6px; margin-top: 10px; }
        .list { flex: 1; min-height: 0; overflow-y: auto; padding: 0 20px; }
        .hist { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 12px; width: 100%; padding: 10px 0; text-align: left; border-bottom: 1px solid var(--line-soft); }
        .hist:hover .t { color: var(--accent); }
        .hist .t { font-size: 13px; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .hist .m { font-size: 12px; color: var(--sub); white-space: nowrap; font-variant-numeric: tabular-nums; overflow: hidden; text-overflow: ellipsis; }
        .hist .fail { color: var(--err); }
        .empty { padding: 40px 0; text-align: center; color: var(--dim); font-size: 13px; }
        pre.raw { flex: 1; min-height: 0; overflow: auto; margin: 0; padding: 12px 20px; background: var(--bg); white-space: pre-wrap; word-break: break-word;
            font: 12px/1.6 ui-monospace, Consolas, monospace; color: var(--sub); user-select: text; }

        .acct { display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 8px 8px 8px 14px; border: 1px solid var(--line-soft); border-radius: 10px; background: var(--bg); margin-bottom: 8px; }
        .acct > div { flex: 1; min-width: 0; }
        .acct small { display: block; color: var(--muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; }
        .steps { list-style: none; margin: 0; padding: 4px 0 0 10px; }
        .steps li { display: grid; grid-template-columns: 22px minmax(0, 1fr); column-gap: 12px; align-items: center; min-height: 46px; }
        .steps b { width: 22px; height: 22px; border-radius: 50%; background: var(--raised); display: grid; place-items: center; font-size: 12px; color: var(--muted); font-weight: 600; }
        .field { display: flex; gap: 6px; min-width: 0; }
        .txt { flex: 1; min-width: 0; height: var(--h); padding: 0 10px; border-radius: 7px; border: 1px solid var(--line-soft); background: var(--bg); outline: none; }
        .txt:focus { border-color: var(--accent); }

        @media (max-width: 640px) {
            .d-only { display: none !important; }
            .m-only { display: revert !important; }
            .scrim { padding: 28px 0 0; align-items: end; }
            .modal { width: 100%; height: 100%; border-radius: 14px 14px 0 0; border-bottom: 0;
                grid-template-columns: minmax(0, 1fr); grid-template-rows: 46px minmax(0, 1fr) auto; grid-template-areas: "head" "main" "nav"; }
            .nav { flex-direction: row; gap: 0; padding: 0 0 env(safe-area-inset-bottom); border-right: 0; border-top: 1px solid var(--line-soft); }
            .nav button, .nav .conn { flex: 1; flex-direction: column; justify-content: center; gap: 3px; height: 58px; margin: 0; padding: 0; border: 0; border-radius: 0;
                font-size: 11px; line-height: 1.2; color: var(--muted); background: none; font-weight: 400; }
            .nav button .i { width: 20px; height: 20px; }
            .nav button[aria-selected="true"] { background: none; color: var(--accent); font-weight: 600; }
            .nav button[data-close] { display: flex !important; flex: 0 0 64px; border-left: 1px solid var(--line-soft); }
            .modes { padding: 10px 14px; }
            .scroll { padding: 10px 14px 14px; }
            .bar-top, .foot, .ed-foot { padding-left: 14px; padding-right: 14px; }
            .ed textarea, pre.raw { padding: 10px 14px; }
            .list { padding: 0 14px; }
            .row { grid-template-columns: 92px minmax(0, 1fr); column-gap: 8px; }
            .foot .out { display: none; }
        }`;

    // ───────────────────────── 상태 ─────────────────────────
    const R = {
        room: '',
        // 추천 답변 패널
        panel: 'none', results: [], abort: null, lastRequest: '', anchor: null,
        // 설정창: '직접'을 고른 항목, 열린 떠 있는 레이어, 기록 원문 보기, 연결 작업 중
        forceCustom: { count: false, para: false, sentences: false, line: false },
        float: '', rawItem: null, rawView: 'in', connBusy: false,
    };
    // 설정창·팝오버의 입력량 계산과 맥락 미리보기에 쓰는 최근 50턴 자료. 방마다 1분 동안 다시 쓴다.
    const stats = { room: '', at: 0, ctx: null, error: '', loading: false };

    // ───────────────────────── 화면 뼈대 ─────────────────────────
    const host = document.createElement('div');
    host.id = 'crack-custom-suggest';
    const ui = host.attachShadow({ mode: 'open' });
    ui.innerHTML = `<style>${CSS}</style>
        <div class="pop" id="pop" hidden>
            <div id="popReady">
                <div class="ask">
                    <input id="req" placeholder="(선택) 원하는 전개가 있으면 입력 · 예: 비밀이 들통나는 전개" maxlength="200" autocomplete="off">
                    <button class="ib" id="clearReq" type="button" title="지우기" aria-label="원하는 전개 지우기" style="visibility:hidden">${icon('close')}</button>
                    <button class="btn primary" id="gen" type="button">생성</button>
                </div>
                <div class="pop-foot">
                    <span class="sum" id="sum"></span>
                    <span class="lv wait" id="popLv"></span>
                    <button class="ib" id="openSet" type="button" title="추천 답변 설정" aria-label="추천 답변 설정">${icon('gear')}</button>
                </div>
            </div>
            <div class="need" id="popNeed" hidden>
                <span class="dot off"></span><span>ChatGPT 계정을 연결하면 추천 답변을 만들 수 있어요</span>
                <button class="btn primary" type="button" data-goto="conn">연결</button>
            </div>
        </div>
        <div class="toast" id="toast" role="status" hidden><span id="toastMsg"></span><button id="undo" type="button">되돌리기</button></div>
        <div class="scrim" id="settings" hidden>
            <div class="modal" role="dialog" aria-modal="true" aria-label="추천 답변 설정">
                <header class="mhead"><h2>추천 답변 설정</h2><button class="ib" type="button" data-close title="닫기" aria-label="닫기">${icon('close')}</button></header>
                <nav class="nav" role="tablist">
                    <button type="button" role="tab" data-tab="guide">${icon('guide')}지침</button>
                    <button type="button" role="tab" data-tab="ctx">${icon('context')}맥락</button>
                    <button type="button" role="tab" data-tab="hist">${icon('history')}기록</button>
                    <button type="button" role="tab" class="conn" data-tab="conn">
                        <span class="dot navDot d-only"></span><span class="cl d-only" id="navConn"></span>
                        <span class="m-ico m-only">${icon('link')}<span class="dot navDot"></span></span><span class="m-only">연결</span>
                    </button>
                    <button type="button" class="m-only" data-close>${icon('close')}닫기</button>
                </nav>
                <div class="main">
                    <section class="pane" data-pane="guide">
                        <div class="modes" role="radiogroup" aria-label="사용할 지침">
                            <button type="button" class="mcard" role="radio" data-mode="basic"><span class="radio"></span><span class="mt"><strong>기본 지침</strong><small class="num" id="sumBasic"></small></span></button>
                            <button type="button" class="mcard" role="radio" data-mode="custom"><span class="radio"></span><span class="mt"><strong>내 지침</strong><small class="num" id="sumCustom"></small></span></button>
                        </div>
                        <div class="scroll" id="basic">
                            <div class="row"><span class="lab">답변 개수<button class="ib xs" type="button" data-reset="count" title="기본값으로" aria-label="답변 개수 기본값으로">${icon('reset')}</button></span><div class="seg" data-seg="count"></div></div>
                            <div class="row"><span class="lab">지문 문단<button class="ib xs" type="button" data-reset="para" title="기본값으로" aria-label="지문 문단 기본값으로">${icon('reset')}</button></span><div class="seg" data-seg="para"></div></div>
                            <div class="row"><span class="lab">문단당 문장<button class="ib xs" type="button" data-reset="sentences" title="기본값으로" aria-label="문단당 문장 기본값으로">${icon('reset')}</button></span><div class="seg" data-seg="sentences"></div></div>
                            <div class="row"><span class="lab">대사<button class="ib xs" type="button" data-reset="line" title="기본값으로" aria-label="대사 기본값으로">${icon('reset')}</button></span><div class="seg" data-seg="line"></div></div>
                            <div class="divider"></div>
                            <div id="dirs"></div>
                            <div class="divider"></div>
                            <button class="fold" id="previewBtn" type="button" aria-expanded="false"></button>
                            <pre class="base" id="basePre" hidden></pre>
                        </div>
                        <div class="ed" id="custom" hidden>
                            <textarea id="edText" spellcheck="false" placeholder="지침을 작성하세요"></textarea>
                            <div class="ed-foot">
                                <code title="자료(${SOURCES.map(s => s.tag).join('·')})가 들어가는 자리">{{context}}</code><code title="원하는 전개를 입력했을 때만 '# 요청' 단락이 들어가는 자리">{{request}}</code>
                                <span class="lock" title="${esc(`출력 형식은 고정돼요:\n${OUTPUT_RULE}`)}">${icon('lock')}출력 형식</span>
                                <span class="ed-meta num" id="edMeta"></span>
                            </div>
                        </div>
                    </section>
                    <section class="pane" data-pane="ctx" hidden>
                        <div class="scroll">
                            <div id="ctxCards"></div>
                            <div class="note-line" id="ctxStatus"></div>
                        </div>
                    </section>
                    <section class="pane" data-pane="hist" hidden>
                        <div class="pane" id="histList" style="flex:1">
                            <div class="bar-top">
                                <span class="lab">최대 보관</span>
                                <div class="step"><button type="button" data-keep="-5" aria-label="줄이기">${icon('minus')}</button><output id="keep"></output><button type="button" data-keep="5" aria-label="늘리기">${icon('plus')}</button></div>
                                <span class="grow count num" id="listCount"></span>
                                <div class="anchor">
                                    <button class="btn sm danger" type="button" id="clear">${icon('trash')}전체 삭제</button>
                                    <div class="confirm" id="confirm" hidden>기록 <b id="cnt"></b>건을 모두 지울까요? 되돌릴 수 없어요.<div><button class="btn sm" type="button" id="cNo">취소</button><button class="btn sm danger-fill" type="button" id="cYes">삭제</button></div></div>
                                </div>
                            </div>
                            <div class="list" id="histRows"></div>
                        </div>
                        <div class="pane" id="rawView" style="flex:1" hidden>
                            <div class="bar-top" style="padding-left:12px">
                                <button class="ib" type="button" id="rawBack" title="목록" aria-label="목록">${icon('back')}</button>
                                <div class="seg fit" id="rawSeg"><button type="button" data-v="in">입력</button><button type="button" data-v="out">출력</button></div>
                                <span class="grow count num" id="rawMeta"></span>
                                <button class="btn sm" type="button" id="rawCopy">${icon('copy')}복사</button>
                            </div>
                            <pre class="raw" id="rawBody"></pre>
                        </div>
                    </section>
                    <section class="pane" data-pane="conn" hidden>
                        <div class="scroll">
                            <div id="acctOn">
                                <div class="acct"><span class="dot"></span><div>ChatGPT 연결됨</div><button class="btn sm" type="button" id="logout">로그아웃</button></div>
                                <div class="row"><span class="lab">모델</span><div class="seg wrap" id="modelSeg"></div></div>
                                <div class="row"><span class="lab">추론</span><div class="seg" id="effortSeg"></div></div>
                            </div>
                            <div id="acctOff" hidden>
                                <div class="acct"><span class="dot off"></span><div>연결 안 됨<small>ChatGPT 구독으로 생성해요</small></div></div>
                                <ol class="steps">
                                    <li><b>1</b><div><button class="btn primary" type="button" id="login">${icon('external')}ChatGPT 로그인 창 열기</button></div></li>
                                    <li><b>2</b><div class="field"><input class="txt" id="callback" placeholder="승인 후 주소창의 전체 주소" autocomplete="off" spellcheck="false"><button class="btn" type="button" id="link">연결</button></div></li>
                                </ol>
                            </div>
                            <div class="note-line" id="connStatus"></div>
                        </div>
                    </section>
                    <div class="foot" id="foot">
                        <span>입력</span><strong class="num" id="gIn"></strong>
                        <div class="bar" id="bar" title="눈금: 8k · 16k 토큰"></div>
                        <span class="lv" id="gLv"></span>
                        <span class="out num" id="gOut"></span>
                    </div>
                </div>
            </div>
        </div>
        <div class="float" id="float" hidden></div>`;
    const $ = selector => ui.querySelector(selector);
    const $$ = selector => [...ui.querySelectorAll(selector)];

    // 로그 하단 패널: 크랙 로그 안에 놓이므로 따로 그린다.
    const panelHost = document.createElement('div');
    panelHost.id = 'crack-custom-suggest-panel';
    const panelRoot = panelHost.attachShadow({ mode: 'open' });
    panelRoot.innerHTML = `<style>${CSS}</style>
        <section class="sg" aria-label="추천 답변">
            <header class="sg-head">
                <div class="sg-tabs" id="tabs" role="tablist"></div>
                <div class="sg-status" id="status" hidden></div>
                <button class="ib" type="button" id="regen"></button>
                <button class="ib" type="button" id="close" title="닫기" aria-label="닫기">${icon('close')}</button>
            </header>
            <div class="track" id="track"></div>
            <div class="skel-wrap" id="skel" hidden>
                <div class="skel" style="width:92%"></div><div class="skel" style="width:85%"></div><div class="skel" style="width:40%"></div>
                <div class="skel" style="width:60%;margin-top:18px"></div><div class="skel" style="width:88%"></div><div class="skel" style="width:70%"></div>
            </div>
            <div class="err" id="err" hidden role="alert"></div>
        </section>`;
    const P = selector => panelRoot.querySelector(selector);

    // 크랙 화면에 직접 들어가는 요소의 스타일
    const pageStyle = document.createElement('style');
    pageStyle.textContent = `
        [data-crack-custom-suggest] svg { width: 16px; height: 16px; flex: none; fill: currentColor; pointer-events: none; }
        [data-crack-custom-suggest][aria-expanded="true"] { color: hsl(var(--brand, 5 100% 60%)) !important; }
        #crack-custom-suggest-panel { display: block; width: calc(100% - 40px); max-width: 768px; flex: none; }
        @media (min-width: 640px) { #crack-custom-suggest-panel { width: calc(100% - 80px); } }`;

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.dataset.crackCustomSuggest = '';
    trigger.title = '추천 답변 만들기';
    trigger.setAttribute('aria-label', '추천 답변 만들기');
    trigger.setAttribute('aria-expanded', 'false');
    // 크랙 입력창 아이콘과 같은 20×20 채움 방식: 말풍선 테두리(구멍 뚫린 면) + 반짝임
    trigger.innerHTML = `<svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
        <path fill-rule="evenodd" d="M4.5 3h11A2.5 2.5 0 0 1 18 5.5V12a2.5 2.5 0 0 1-2.5 2.5H8.4L5 17v-2.5h-.5A2.5 2.5 0 0 1 2 12V5.5A2.5 2.5 0 0 1 4.5 3m0 1.33c-.65 0-1.17.52-1.17 1.17V12c0 .65.52 1.17 1.17 1.17h1.83v1.17l1.66-1.17h7.51c.65 0 1.17-.52 1.17-1.17V5.5c0-.65-.52-1.17-1.17-1.17z"/>
        <path d="M10 5.6l.8 2.35 2.35.8-2.35.8L10 11.9l-.8-2.35-2.35-.8 2.35-.8z"/></svg>`;

    // ───────────────────────── 토스트 ─────────────────────────
    let toastTimer, undoFn;
    function toast(message, undo) {
        $('#toastMsg').textContent = message;
        undoFn = undo;
        $('#undo').hidden = !undo;
        $('#toast').hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { $('#toast').hidden = true; }, undo ? 5000 : 3000);
    }
    $('#undo').addEventListener('click', () => { undoFn?.(); $('#toast').hidden = true; });

    // ───────────────────────── 입력창 ─────────────────────────
    const inputBox = () => [...document.querySelectorAll('div.rounded-lg.border:has(.ProseMirror)')].at(-1) ?? null;
    function editor() {
        const nodes = unsafeWindow.document.querySelectorAll('.ProseMirror');
        return nodes[nodes.length - 1]?.editor ?? null;
    }
    // 줄마다 문단 하나, 빈 줄은 빈 문단: 직접 입력한 것과 같은 모양이 된다.
    const toHtml = text => text.split('\n').map(line => line.trim() ? `<p>${esc(line)}</p>` : '<p></p>').join('');
    function putIntoInput(text) {
        const ed = editor();
        if (!ed) { toast('입력창을 찾지 못했어요. 페이지를 새로고침한 뒤 다시 시도하세요.'); return; }
        const before = ed.getHTML();
        ed.commands.setContent(toHtml(text), true);
        ed.commands.focus('end');
        toast('입력창에 넣었어요', () => editor()?.commands.setContent(before, true));
    }

    // ───────────────────────── 입력량 (설정·팝오버) ─────────────────────────
    function renderStats() { renderGauge(); renderContext(); renderPopover(); }
    function refreshContext() {
        const room = R.room;
        if (!room || (stats.room === room && (stats.loading || Date.now() - stats.at < 60000))) return;
        Object.assign(stats, { room, loading: true, error: '' });
        renderStats();
        loadContext(room, MAX_TURNS).then(
            ctx => { if (stats.room === room) stats.ctx = ctx; },
            error => { if (stats.room === room) stats.error = error.message; },
        ).finally(() => {
            // 기다리는 사이 방을 옮겼으면 버린다.
            if (stats.room !== room) return;
            Object.assign(stats, { loading: false, at: Date.now() });
            renderStats();
        });
    }

    function renderGauge() {
        const e = estimate(stats.ctx);
        if (!e) {
            $('#gIn').textContent = stats.loading ? '계산 중' : '—';
            $('#bar').innerHTML = '';
            $('#gLv').className = 'lv wait'; $('#gLv').textContent = ''; $('#gLv').title = '';
            $('#gOut').textContent = '';
            return;
        }
        const [cls, label, hint] = level(e.input), pct = v => Math.min(100, v / LEVEL.max * 100);
        $('#gIn').textContent = `약 ${fmtK(e.input)}`;
        $('#bar').innerHTML = e.parts.map(p => `<span title="${p.label} 약 ${fmtK(p.n)} 토큰" style="width:${pct(p.n)}%;background:var(--c-${p.key})"></span>`).join('')
            + `<i class="tick" style="left:${pct(LEVEL.ok)}%"></i><i class="tick" style="left:${pct(LEVEL.warn)}%"></i>`;
        $('#gLv').className = `lv ${cls}`; $('#gLv').textContent = label; $('#gLv').title = hint;
        $('#gOut').textContent = e.out === null ? '' : `출력 약 ${fmtK(e.out)}`;
    }

    // ───────────────────────── 팝오버 ─────────────────────────
    function placePopover() {
        const box = inputBox();
        if (!box) { closePopover(); return; }
        const rect = box.getBoundingClientRect();
        const pop = $('#pop');
        pop.style.left = `${rect.left}px`;
        pop.style.width = `${rect.width}px`;
        pop.style.bottom = `${innerHeight - rect.top + 8}px`;
    }
    function renderPopover() {
        if ($('#pop').hidden) return;
        const linked = gpt.ready;
        $('#popReady').hidden = !linked;
        $('#popNeed').hidden = linked;
        const c = S.context;
        $('#sum').textContent = [...SOURCES.filter(s => s.on(c)).map(s => s.brief?.(c) ?? s.label), guideBrief()].join(' · ');
        const e = estimate(stats.ctx);
        const lv = $('#popLv');
        if (e) {
            const [cls, , hint] = level(e.input);
            lv.className = `lv ${cls}`; lv.textContent = `입력 ${fmtK(e.input)}`; lv.title = hint;
        } else {
            lv.className = 'lv wait'; lv.textContent = stats.loading ? '입력 계산 중' : ''; lv.title = stats.error;
        }
    }
    function openPopover() {
        if (!R.room) return;
        $('#pop').hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
        syncClear();
        placePopover();
        renderPopover();
        refreshContext();
    }
    function closePopover() {
        $('#pop').hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
    }
    trigger.addEventListener('click', () => ($('#pop').hidden ? openPopover() : closePopover()));
    document.addEventListener('pointerdown', event => {
        if ($('#pop').hidden) return;
        const path = event.composedPath();
        if (!path.includes($('#pop')) && !path.includes(trigger)) closePopover();
    }, true);
    const submit = () => { const request = $('#req').value.trim(); closePopover(); void run(request); };
    $('#gen').addEventListener('click', submit);
    // 입력한 전개는 지우기 버튼으로만 지운다.
    const syncClear = () => { $('#clearReq').style.visibility = $('#req').value ? 'visible' : 'hidden'; };
    $('#req').addEventListener('input', syncClear);
    $('#clearReq').addEventListener('click', () => { $('#req').value = ''; syncClear(); $('#req').focus(); });
    $('#req').addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); submit(); }
        if (event.key === 'Escape') closePopover();
    });
    $('#openSet').addEventListener('click', () => { closePopover(); openSettings('guide'); });

    // ───────────────────────── 생성 ─────────────────────────
    // 자료 읽기 → 프롬프트 조립 → 생성 → 패널 표시·기록 순서로 잇는다.
    async function run(request) {
        if (R.abort || !R.room) return;
        const room = R.room, at = Date.now();
        const controller = new AbortController();
        const { model, effort } = gpt.read();
        const count = S.guide.mode === 'basic' ? S.guide.count : null;
        R.abort = controller;
        R.lastRequest = request;
        setPanel('loading');
        let roomName = '', input = '', result = null, error = null;
        try {
            if (!gpt.ready) throw new SuggestError('ChatGPT 연결이 필요해요.', { code: 'NO_AUTH' });
            if (S.guide.mode === 'custom' && !S.guide.custom.trim()) throw new SuggestError('내 지침이 비어 있어요. 지침을 작성하거나 기본 지침을 선택하세요.', { code: 'NO_GUIDE' });
            const ctx = await loadContext(room, S.context.turns);
            if (controller.signal.aborted) throw new SuggestError('요청을 중지했어요.', { code: 'CANCELLED' });
            roomName = ctx.name;
            input = buildPrompt(contextBlocks(ctx), request);
            result = await gpt.generate(input, controller.signal, streamText);
            const list = parseSuggestions(result.text);
            if (R.room === room) setPanel('done', list);
        } catch (failure) {
            error = failure;
            if (R.room === room) setPanel(error.code === 'CANCELLED' ? 'none' : 'error', error);
        } finally {
            R.abort = null;
            if (input) history.record({ at, roomId: room, roomName, request, model, effort, count, input, result, error });
            if (!$('[data-pane="hist"]').hidden) renderHistory();
        }
    }
    // 생성 중이면 멈추고 패널을 닫는다.
    function dismiss() {
        R.abort?.abort();
        setPanel('none');
    }

    // 받는 중인 글은 화면 갱신 주기마다 한 번만 그린다. 남은 갱신은 패널 상태가 바뀔 때 취소된다.
    let streamFrame = 0;
    function streamText(text) {
        cancelAnimationFrame(streamFrame);
        streamFrame = requestAnimationFrame(() => {
            R.results = streamSuggestions(text);
            P('#tabs').hidden = P('#track').hidden = !R.results.length;
            P('#skel').hidden = !!R.results.length;
            renderResults();
        });
    }

    // data: 'done'이면 후보 목록, 'error'면 오류
    let elapsedTimer;
    function setPanel(state, data) {
        R.panel = state;
        cancelAnimationFrame(streamFrame);
        // 생성을 시작한 시점의 끝 메시지를 기억한다.
        if (state === 'loading') R.anchor = lastMessage();
        if (state === 'none') R.anchor = null;
        if (state === 'done') R.results = data;
        clearInterval(elapsedTimer);
        P('#tabs').hidden = P('#track').hidden = state !== 'done';
        P('#status').hidden = state !== 'loading' && state !== 'error';
        P('#skel').hidden = state !== 'loading';
        P('#err').hidden = state !== 'error';
        P('#regen').innerHTML = icon(state === 'loading' ? 'stop' : 'refresh');
        P('#regen').title = state === 'loading' ? '중지' : R.lastRequest ? `다시 생성 · ${R.lastRequest}` : '다시 생성';
        P('#regen').setAttribute('aria-label', state === 'loading' ? '중지' : '다시 생성');
        if (state === 'loading') {
            R.results = [];
            P('#tabs').innerHTML = P('#track').innerHTML = '';
            P('#track').scrollLeft = 0;
            const startedAt = Date.now();
            const tick = () => { P('#status').innerHTML = `<span class="spin"></span><span>생성 중 · ${Math.floor((Date.now() - startedAt) / 1000)}초</span>`; };
            tick();
            elapsedTimer = setInterval(tick, 1000);
        }
        if (state === 'error') renderError(data);
        if (state === 'done') renderResults();
        mountPanel();
        if (state !== 'none') scrollLogToBottom();
    }

    function renderError(error) {
        const [title, ...rest] = String(error?.message || '알 수 없는 오류').split('\n');
        const auth = error?.code === 'NO_AUTH' || [401, 403, 429].includes(error?.status);
        P('#status').innerHTML = '<span style="color:var(--err)">생성 실패</span>';
        P('#err').innerHTML = `${icon('alert', 'i')}<div><strong>${esc(title)}</strong>${rest.length ? `<small>${esc(rest.join('\n'))}</small>` : ''}
            <div class="acts">${error?.code === 'NO_AUTH' || error?.code === 'NO_GUIDE' ? '' : '<button class="btn sm primary" type="button" data-act="retry">다시 시도</button>'}
            ${auth ? '<button class="btn sm" type="button" data-act="conn">연결 설정</button>' : ''}
            ${error?.code === 'NO_GUIDE' ? '<button class="btn sm" type="button" data-act="guide">지침 설정</button>' : ''}
            ${error?.code === 'PARSE' ? '<button class="btn sm" type="button" data-act="hist">기록 보기</button>' : ''}</div></div>`;
    }
    P('#err').addEventListener('click', event => {
        const act = event.target.closest('[data-act]')?.dataset.act;
        if (act === 'retry') void run(R.lastRequest);
        else if (act) openSettings(act);
    });

    // 있는 탭·카드는 내용만 바꾸고 새 항목은 뒤에 붙인다. 보고 있던 카드는 그대로 둔다.
    function renderResults() {
        const tabs = P('#tabs'), done = R.panel === 'done', selected = currentCard();
        track.classList.toggle('streaming', !done);
        R.results.forEach((item, i) => {
            if (!tabs.children[i]) {
                tabs.insertAdjacentHTML('beforeend', `<button class="sg-tab" type="button" role="tab" data-go="${i}" aria-selected="${i === selected}"></button>`);
                track.insertAdjacentHTML('beforeend', `<div class="card" tabindex="0" data-i="${i}"></div>`);
            }
            tabs.children[i].innerHTML = `<b>${i + 1}</b>${esc(item.direction)}`;
            track.children[i].title = done ? '입력창에 넣기' : '';
            track.children[i].innerHTML = item.text.split(/\n\s*\n/).map(p => `<p>${esc(p.trim())}</p>`).join('') + (done ? `<span class="put">${icon('enter')}넣기</span>` : '');
        });
        while (tabs.children.length > R.results.length) { tabs.lastElementChild.remove(); track.lastElementChild.remove(); }
    }
    const track = P('#track');
    const currentCard = () => Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    track.addEventListener('scroll', () => P('#tabs').querySelectorAll('.sg-tab').forEach((tab, i) => tab.setAttribute('aria-selected', i === currentCard())));
    // 몇 장을 건너뛰든 같은 시간 안에 넘어간다. 브라우저 기본 부드러운 스크롤은 거리에 따라 느려진다.
    const SLIDE_MS = 180;
    let slideFrame = 0;
    function slideTo(index) {
        const to = track.clientWidth * Math.max(0, Math.min(R.results.length - 1, index)), from = track.scrollLeft;
        cancelAnimationFrame(slideFrame);
        if (from === to) return;
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) { track.scrollLeft = to; return; }
        // 애니메이션 중에는 스냅이 위치를 끌어당기지 않게 잠시 끈다.
        track.style.scrollSnapType = 'none';
        const start = performance.now();
        const step = now => {
            const progress = Math.min(1, (now - start) / SLIDE_MS);
            track.scrollLeft = from + (to - from) * (1 - (1 - progress) ** 3);
            if (progress < 1) slideFrame = requestAnimationFrame(step);
            else track.style.scrollSnapType = '';
        };
        slideFrame = requestAnimationFrame(step);
    }
    // 넘치는 탭 줄은 마우스로 끌어서도 넘긴다. 끌었으면 탭 클릭으로 처리하지 않는다.
    const tabsBar = P('#tabs');
    let tabDrag = null, tabDragged = false;
    tabsBar.addEventListener('pointerdown', event => {
        tabDragged = false;
        if (event.pointerType === 'mouse' && event.button === 0) tabDrag = { x: event.clientX, left: tabsBar.scrollLeft };
    });
    tabsBar.addEventListener('pointermove', event => {
        if (!tabDrag) return;
        const dx = event.clientX - tabDrag.x;
        if (!tabDragged && Math.abs(dx) > 4) { tabDragged = true; tabsBar.setPointerCapture(event.pointerId); }
        if (tabDragged) tabsBar.scrollLeft = tabDrag.left - dx;
    });
    const endTabDrag = () => { tabDrag = null; };
    tabsBar.addEventListener('pointerup', endTabDrag);
    tabsBar.addEventListener('pointercancel', endTabDrag);
    tabsBar.addEventListener('click', event => {
        const tab = event.target.closest('[data-go]');
        if (tab && !tabDragged) slideTo(Number(tab.dataset.go));
    });
    track.addEventListener('click', event => {
        const card = event.target.closest('.card');
        if (card && R.panel === 'done' && !getSelection().toString()) putIntoInput(R.results[card.dataset.i].text);
    });
    track.addEventListener('keydown', event => {
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') slideTo(currentCard() + (event.key === 'ArrowRight' ? 1 : -1));
        if (event.key === 'Enter') event.target.closest('.card')?.click();
    });
    P('#regen').addEventListener('click', () => { if (R.abort) R.abort.abort(); else void run(R.lastRequest); });
    P('#close').addEventListener('click', dismiss);

    // 패널은 메시지 목록 바로 다음, 입력창 자리 확보용 여백 앞에 둔다.
    function mountPanel() {
        if (R.panel === 'none' || !R.room) { panelHost.remove(); return; }
        const overlay = inputBox()?.closest('.absolute.bottom-0');
        const column = overlay?.parentElement?.firstElementChild;
        if (!column || column === panelHost) { panelHost.remove(); return; }
        if (column.nextElementSibling !== panelHost) column.after(panelHost);
    }
    function scrollLogToBottom() {
        requestAnimationFrame(() => {
            for (let el = panelHost.parentElement; el; el = el.parentElement) {
                const style = getComputedStyle(el);
                if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight) { el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }); return; }
            }
        });
    }

    // ───────────────────────── 설정창 ─────────────────────────
    function openSettings(tab = 'guide') {
        $('#settings').hidden = false;
        selectTab(tab);
        renderAll();
        refreshContext();
        if (gpt.linked && !gpt.models) void refreshModels();
    }
    function closeSettings() { closeFloat(); closeConfirm(); $('#settings').hidden = true; saveSettings(); }
    function selectTab(tab) {
        closeFloat(); closeConfirm();
        $$('.nav [data-tab]').forEach(button => button.setAttribute('aria-selected', String(button.dataset.tab === tab)));
        $$('[data-pane]').forEach(pane => { pane.hidden = pane.dataset.pane !== tab; });
        $('#foot').hidden = !(tab === 'guide' || tab === 'ctx');
        if (tab === 'hist') { R.rawItem = null; renderHistory(); }
        if (tab === 'conn') renderConn();
    }
    $$('.nav [data-tab]').forEach(button => button.addEventListener('click', () => selectTab(button.dataset.tab)));
    $$('[data-close]').forEach(button => button.addEventListener('click', closeSettings));
    $('#settings').addEventListener('click', event => { if (event.target === $('#settings')) closeSettings(); });
    $$('[data-goto]').forEach(button => button.addEventListener('click', () => { closePopover(); openSettings(button.dataset.goto); }));
    ui.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || $('#settings').hidden) return;
        if (R.float) closeFloat(); else closeSettings();
    });

    function renderAll() { renderGuide(); renderContext(); renderGauge(); renderConnLabel(); }
    function changed() { saveSettings(300); renderGuide(); renderContext(); renderGauge(); renderPopover(); }

    // 지침
    const same = (a, b) => (Array.isArray(a) ? a[0] === b[0] && a[1] === b[1] : a === b);
    const shown = value => (Array.isArray(value) ? value.join('–') : String(value));
    const isCustom = key => R.forceCustom[key] || !CHOICES[key].opts.some(opt => same(opt, S.guide[key]));
    const isDefault = key => key === 'turns' ? S.context.turns === DEFAULTS.context.turns
        : !isCustom(key) && same(S.guide[key], DEFAULTS.guide[key]);

    function renderGuide() {
        const g = S.guide;
        $$('[data-mode]').forEach(button => button.setAttribute('aria-checked', String(button.dataset.mode === g.mode)));
        $('#basic').hidden = g.mode !== 'basic';
        $('#custom').hidden = g.mode !== 'custom';
        $('#sumBasic').textContent = `${g.count}개 · 지문 ${g.para.join('–')} · 문장 ${g.sentences} · 대사 ${g.line.join('–')}`;
        $('#sumCustom').textContent = g.custom.trim() ? `${g.custom.length.toLocaleString()}자` : '비어 있음';
        $('#edMeta').textContent = `${g.custom.length.toLocaleString()}자 · 약 ${fmtK(tokens(g.custom))} 토큰`;
        if (ui.activeElement !== $('#edText') && $('#edText').value !== g.custom) $('#edText').value = g.custom;

        for (const key of Object.keys(CHOICES)) {
            const custom = isCustom(key);
            $(`[data-seg="${key}"]`).innerHTML = CHOICES[key].opts
                .map((opt, i) => `<button type="button" aria-pressed="${!custom && same(opt, g[key])}" data-v="${i}">${shown(opt)}</button>`).join('')
                + `<button type="button" aria-pressed="${custom}" data-v="custom">${custom ? `직접 ${shown(g[key])}${icon('down')}` : '직접'}</button>`;
        }
        $$('[data-reset]').forEach(button => { button.hidden = isDefault(button.dataset.reset); });
        renderDirs();
        const open = !$('#basePre').hidden;
        $('#previewBtn').innerHTML = `${icon(open ? 'up' : 'down')}${open ? '전문 접기' : '전문 보기'}`;
        if (open) $('#basePre').textContent = basicGuide();
    }

    function renderDirs() {
        const g = S.guide;
        $('#dirs').innerHTML = Array.from({ length: g.count }, (_, i) => {
            const d = dirAt(i), open = R.float === `dir:${i}`;
            const reset = `<button class="ib xs" type="button" data-dreset="${i}" title="기본값으로" aria-label="전개 ${i + 1} 기본값으로" ${d === defaultDir(i) ? 'hidden' : ''}>${icon('reset')}</button>`;
            const body = typeof d === 'string'
                ? `<button class="pick ${open ? 'open' : ''}" type="button" data-open="${i}"><span class="nm">${esc(preset(d)[1])}</span><span class="ds">${esc(preset(d)[2])}</span>${icon('down')}</button>`
                : `<div class="pick ${open ? 'open' : ''}"><input data-custom="${i}" value="${esc(d.text)}" placeholder="원하는 전개를 짧게" maxlength="80"><button class="ib xs" type="button" data-open="${i}" title="목록에서 고르기" aria-label="목록에서 고르기">${icon('down')}</button></div>`;
            return `<div class="row"><span class="lab">전개 ${i + 1}${reset}</span>${body}</div>`;
        }).join('');
    }

    $$('[data-mode]').forEach(button => button.addEventListener('click', () => { S.guide.mode = button.dataset.mode; closeFloat(); changed(); }));
    $('#edText').addEventListener('input', event => { S.guide.custom = event.target.value; changed(); });
    $('#previewBtn').addEventListener('click', () => {
        $('#basePre').hidden = !$('#basePre').hidden;
        $('#previewBtn').setAttribute('aria-expanded', String(!$('#basePre').hidden));
        renderGuide();
    });
    $('#basic').addEventListener('click', event => {
        const segButton = event.target.closest('[data-seg] button');
        if (segButton) {
            const key = segButton.parentElement.dataset.seg, value = segButton.dataset.v;
            if (value === 'custom') {
                event.stopPropagation();
                R.forceCustom[key] = true;
                changed();
                openRange(key);
                return;
            }
            R.forceCustom[key] = false;
            S.guide[key] = structuredClone(CHOICES[key].opts[value]);
            closeFloat(); changed();
            return;
        }
        const reset = event.target.closest('[data-reset]');
        if (reset) {
            const key = reset.dataset.reset;
            S.guide[key] = structuredClone(DEFAULTS.guide[key]);
            R.forceCustom[key] = false;
            closeFloat(); changed();
            return;
        }
        const open = event.target.closest('[data-open]');
        if (open) {
            event.stopPropagation();
            const i = Number(open.dataset.open);
            if (R.float === `dir:${i}`) closeFloat(); else openDir(i);
            return;
        }
        const dreset = event.target.closest('[data-dreset]');
        if (dreset) { S.guide.dirs[dreset.dataset.dreset] = defaultDir(Number(dreset.dataset.dreset)); closeFloat(); changed(); }
    });
    $('#basic').addEventListener('input', event => {
        const input = event.target.closest('[data-custom]');
        if (!input) return;
        S.guide.dirs[input.dataset.custom] = { text: input.value };
        saveSettings(300);
        renderGauge(); renderPopover();
        if (!$('#basePre').hidden) $('#basePre').textContent = basicGuide();
    });
    $('#basic').addEventListener('scroll', closeFloat);

    // 떠 있는 레이어 (전개 목록 · 직접 범위)
    function placeFloat(anchor, width) {
        const box = $('#float');
        box.hidden = false;
        const rect = anchor.getBoundingClientRect(), w = width || rect.width, h = box.offsetHeight;
        box.style.width = `${w}px`;
        box.style.left = `${width ? Math.min(Math.max(8, rect.right - w), innerWidth - w - 8) : rect.left}px`;
        box.style.top = `${innerHeight - rect.bottom > h + 8 ? rect.bottom + 4 : Math.max(8, rect.top - h - 4)}px`;
    }
    function closeFloat() {
        if (!R.float) return;
        R.float = '';
        $('#float').hidden = true;
        renderDirs();
    }
    $('#float').addEventListener('click', event => event.stopPropagation());
    ui.addEventListener('click', event => { if (R.float && !event.composedPath().includes($('#float'))) closeFloat(); });
    addEventListener('resize', () => { closeFloat(); if (!$('#pop').hidden) placePopover(); });

    // 직접 입력: 범위 값은 최소·최대, 하나짜리 값은 한 칸.
    function openRange(key) {
        R.float = `range:${key}`;
        const value = S.guide[key], [lo, hi] = CHOICES[key].limit;
        const stepper = (i, v, min, max) => `<div class="step"><button type="button" data-r="${i}:-1" ${v <= min ? 'disabled' : ''} aria-label="줄이기">${icon('minus')}</button><output>${v}개</output><button type="button" data-r="${i}:1" ${v >= max ? 'disabled' : ''} aria-label="늘리기">${icon('plus')}</button></div>`;
        $('#float').innerHTML = Array.isArray(value)
            ? `<div class="rng"><span>최소</span>${stepper(0, value[0], lo, value[1])}<span>최대</span>${stepper(1, value[1], value[0], hi)}</div>`
            : `<div class="rng"><span>${CHOICES[key].unit}</span>${stepper(-1, value, lo, hi)}</div>`;
        $$('#float [data-r]').forEach(button => button.addEventListener('click', () => {
            const [i, d] = button.dataset.r.split(':').map(Number);
            if (i < 0) S.guide[key] += d;
            else { const next = [...S.guide[key]]; next[i] += d; S.guide[key] = next; }
            changed();
            openRange(key);
        }));
        placeFloat($(`[data-seg="${key}"] [data-v="custom"]`), 200);
    }

    function openDir(i) {
        R.float = `dir:${i}`;
        renderDirs();
        const current = dirAt(i);
        $('#float').innerHTML = PRESETS.map(([id, name, desc]) => `<button class="opt" type="button" data-choose="${id}" aria-current="${current === id}"><span>${esc(name)}</span><span>${esc(desc)}</span></button>`).join('')
            + `<hr><button class="opt" type="button" data-choose="" aria-current="${typeof current !== 'string'}"><span>직접 쓰기</span><span></span></button>`;
        $$('#float [data-choose]').forEach(button => button.addEventListener('click', () => {
            const id = button.dataset.choose;
            S.guide.dirs[i] = id || (typeof current === 'string' ? { text: '' } : current);
            closeFloat();
            changed();
            if (!id) $(`[data-custom="${i}"]`)?.focus();
        }));
        placeFloat($(`[data-open="${i}"]`).closest('.pick'));
    }

    // 맥락: 항목은 눌러서 펼쳐 본다. 펼침 상태는 저장하지 않는다.
    const openCards = new Set();
    function ctxCard(id, color, title, meta, control, body, off = false) {
        const open = openCards.has(id);
        return `<div class="src${off ? ' off' : ''}">
            <div class="src-head" data-card="${id}" role="button" tabindex="0" aria-expanded="${open}">
                ${icon(open ? 'up' : 'down', 'i sm chev')}<span class="sw" style="background:var(--c-${color})"></span>
                <div class="tx"><span class="tt">${title}</span><small class="num">${esc(meta)}</small></div>
                ${control}
            </div>
            ${open ? `<div class="src-body">${body}</div>` : ''}
        </div>`;
    }
    const viewOf = text => `<pre class="view">${esc(text)}</pre>`;

    function rpChips(groups) {
        const rp = S.context.rp;
        if (rp.full) return '<span class="chip">전문</span>';
        const on = rp.sections;
        if (!on.length) return '<span class="chip none">사용 안 함</span>';
        const name = key => key.split(' › ').at(-1);
        return on.slice(0, 2).map(key => `<span class="chip" title="${esc(key)}">${esc(name(key))}</span>`).join('')
            + (on.length > 2 ? `<span class="chip more">+${on.length - 2}</span>` : '');
    }

    // 최근 턴에서 찾은 항목, 켜 두었지만 이번에는 없는 항목, 전문 순서로 보여 준다.
    function rpBody(turns, groups) {
        const rp = S.context.rp, on = new Set(rp.sections);
        const row = (id, label, meta, checked, text, attr) => {
            const open = openCards.has(`rp:${id}`);
            return `<div class="rp-row${checked ? '' : ' off'}${id === '' ? ' full' : ''}">
                <input type="checkbox" class="tg" ${attr} aria-label="${esc(label)} 포함" ${checked ? 'checked' : ''} ${id !== '' && rp.full ? 'disabled' : ''}>
                <button class="rp-name" type="button" data-rpview="${esc(id)}" aria-expanded="${open}"><span>${esc(label)}</span><small class="num">${esc(meta)}</small>${icon(open ? 'up' : 'down')}</button>
            </div>${open ? `<div class="rp-view">${viewOf(text)}</div>` : ''}`;
        };
        const found = [...groups].map(([key, texts]) => {
            const text = texts.join('\n\n');
            return row(key, key, `${texts.length}개 · 약 ${fmtK(tokens(text))} 토큰`, on.has(key), text, `data-rpkey="${esc(key)}"`);
        }).join('');
        const missing = rp.sections.filter(key => !groups.has(key))
            .map(key => row(key, key, '약 0 토큰', true, `최근 ${turns.length}턴의 RP 기록에 이 항목이 없어요.`, `data-rpkey="${esc(key)}"`)).join('');
        const full = rpNotesOf(turns).join('\n\n');
        return found + missing + row('', 'RP 기록 전문', `약 ${fmtK(tokens(full))} 토큰`, rp.full, full || `최근 ${turns.length}턴에 RP 기록이 없어요.`, 'data-rpfull');
    }

    function renderContext() {
        const c = S.context, ctx = stats.ctx;
        const wait = stats.loading ? '불러오는 중' : '';
        const turns = ctx ? ctx.turns.slice(-c.turns) : [];
        const groups = ctx ? rpGroups(turns) : new Map();
        const stepper = `<div class="step"><button type="button" data-turns="-1" aria-label="줄이기">${icon('minus')}</button><output>${c.turns}턴</output><button type="button" data-turns="1" aria-label="늘리기">${icon('plus')}</button></div>`;
        const toggle = (key, label) => `<input type="checkbox" class="tg" data-ctl="${key}" aria-label="${label} 포함" ${c[key] ? 'checked' : ''}>`;
        const reset = `<button class="ib xs" type="button" data-reset="turns" title="기본값으로" aria-label="최근 대화 기본값으로" ${isDefault('turns') ? 'hidden' : ''}>${icon('reset')}</button>`;
        const chat = ctxCard('chat', 'chat', `최근 대화${reset}`,
            ctx ? `약 ${fmtK(tokens(chatText(turns)))} 토큰${turns.length < c.turns ? ` · 대화가 ${turns.length}턴뿐이에요` : ''}` : wait,
            stepper, viewOf(ctx ? chatText(turns) || '대화 없음' : ''));
        const profile = ctxCard('profile', 'profile', '대화프로필',
            ctx ? (ctx.profile.name ? `${ctx.profile.name} · ${ctx.profile.applied ? '적용된 프로필' : '대표 프로필'} · 약 ${fmtK(tokens(ctx.profile.text))} 토큰` : '프로필 없음') : wait,
            toggle('profile', '대화프로필'), viewOf(ctx?.profile.text || '없음'), !c.profile);
        const note = ctxCard('note', 'note', '유저노트',
            ctx ? (ctx.note ? `${ctx.note.length.toLocaleString()}자 · 약 ${fmtK(tokens(ctx.note))} 토큰` : '유저노트 없음') : wait,
            toggle('note', '유저노트'), viewOf(ctx?.note || '없음'), !c.note);
        const rpSel = ctx ? rpSelected(turns) : '';
        const rp = ctxCard('rp', 'rp', 'RP 기록',
            ctx ? (groups.size ? `${groups.size}개 항목 · 포함 약 ${fmtK(tokens(rpSel))} 토큰` : `최근 ${turns.length}턴에 RP 기록 없음`) : wait,
            `<div class="chips">${ctx ? rpChips(groups) : ''}</div><button class="ib" type="button" data-rpgear title="나누는 기준" aria-label="RP 기록 나누는 기준">${icon('gear')}</button>`,
            ctx ? rpBody(turns, groups) : '', !rpActive(c));
        $('#ctxCards').innerHTML = chat + profile + note + rp;
        $('#ctxStatus').className = `note-line${stats.error ? ' err-text' : ''}`;
        $('#ctxStatus').textContent = stats.error || (R.room ? '' : '채팅방에서 열면 내용을 볼 수 있어요.');
    }

    function openDepth(anchor) {
        R.float = 'depth';
        const depth = S.context.rp.depth;
        $('#float').innerHTML = `<div class="rng"><span>나누는 기준</span><div class="seg fit">${[2, 3, 4].map(n => `<button type="button" data-depth="${n}" aria-pressed="${depth === n}">${'#'.repeat(n)}까지</button>`).join('')}</div></div>`;
        $$('#float [data-depth]').forEach(button => button.addEventListener('click', () => {
            S.context.rp.depth = Number(button.dataset.depth);
            changed();
            openDepth($('[data-rpgear]'));
        }));
        placeFloat(anchor, 300);
    }

    const ctxCards = $('#ctxCards');
    ctxCards.addEventListener('click', event => {
        const target = event.target;
        const turns = target.closest('[data-turns]');
        if (turns) { S.context.turns = Math.min(MAX_TURNS, Math.max(1, S.context.turns + Number(turns.dataset.turns))); changed(); return; }
        if (target.closest('[data-reset="turns"]')) { S.context.turns = DEFAULTS.context.turns; changed(); return; }
        const gear = target.closest('[data-rpgear]');
        if (gear) { event.stopPropagation(); if (R.float === 'depth') closeFloat(); else openDepth(gear); return; }
        const view = target.closest('[data-rpview]');
        if (view) {
            const id = `rp:${view.dataset.rpview}`;
            if (!openCards.delete(id)) openCards.add(id);
            renderContext();
            return;
        }
        // 머리 안의 조작 요소를 누른 경우에는 펼치지 않는다.
        if (target.closest('input, button, .step')) return;
        const head = target.closest('[data-card]');
        if (head) { const id = head.dataset.card; if (!openCards.delete(id)) openCards.add(id); renderContext(); }
    });
    ctxCards.addEventListener('keydown', event => {
        const head = event.target.closest?.('[data-card]');
        if (head && event.target === head && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); head.click(); }
    });
    ctxCards.addEventListener('change', event => {
        const input = event.target;
        if (input.dataset.ctl) S.context[input.dataset.ctl] = input.checked;
        else if (input.hasAttribute('data-rpfull')) S.context.rp.full = input.checked;
        else if (input.dataset.rpkey !== undefined) {
            const key = input.dataset.rpkey, list = S.context.rp.sections.filter(item => item !== key);
            S.context.rp.sections = input.checked ? [...list, key] : list;
        } else return;
        changed();
    });

    // 기록
    function renderHistory() {
        const items = history.read();
        $('#keep').textContent = `${S.historyLimit}개`;
        $('#listCount').textContent = `${items.length}건`;
        $('#clear').disabled = !items.length;
        $('#histList').hidden = !!R.rawItem;
        $('#rawView').hidden = !R.rawItem;
        if (R.rawItem) { renderRaw(); return; }
        const when = at => {
            const d = new Date(at), now = new Date();
            if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
            return `${d.getMonth() + 1}.${d.getDate()}`;
        };
        $('#histRows').innerHTML = items.length ? items.map(item => {
            const meta = [item.roomName || '이름 없는 방', modelName(item.model), `추론 ${EFFORT_LABELS[item.effort] || item.effort}`, item.count ? `${item.count}개` : '내 지침'].filter(Boolean).join(' · ');
            const tail = item.error ? `<span class="m fail">${esc(item.error.split('\n')[0].slice(0, 40))}</span>`
                : `<span class="m">${item.usage ? `입력 ${fmtK(item.usage.input)} · 출력 ${fmtK(item.usage.output)}` : `${item.output.length.toLocaleString()}자`}</span>`;
            return `<button class="hist" type="button" data-id="${esc(item.id)}"><span class="t">${esc(item.request || '전개 지정 안 함')}</span><span class="m">${when(item.at)}</span><span class="m">${esc(meta)}</span>${tail}</button>`;
        }).join('') : '<div class="empty">기록 없음</div>';
    }
    function renderRaw() {
        const item = R.rawItem;
        $$('#rawSeg button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.v === R.rawView)));
        const text = R.rawView === 'in' ? item.input : (item.output || (item.error ? `(받은 내용 없음)\n\n오류: ${item.error}` : ''));
        $('#rawBody').textContent = text;
        const usage = item.usage?.[R.rawView === 'in' ? 'input' : 'output'];
        $('#rawMeta').textContent = `${text.length.toLocaleString()}자${usage ? ` · ${usage.toLocaleString()} 토큰` : ''}`;
        $('#rawBody').scrollTop = 0;
    }
    $('#histRows').addEventListener('click', event => {
        const row = event.target.closest('[data-id]');
        if (!row) return;
        R.rawItem = history.read().find(item => item.id === row.dataset.id) ?? null;
        R.rawView = 'in';
        renderHistory();
    });
    $$('#rawSeg button').forEach(button => button.addEventListener('click', () => { R.rawView = button.dataset.v; renderRaw(); }));
    $('#rawBack').addEventListener('click', () => { R.rawItem = null; renderHistory(); });
    $('#rawCopy').addEventListener('click', () => {
        navigator.clipboard.writeText($('#rawBody').textContent)
            .then(() => toast('복사했어요'), () => toast('복사하지 못했어요. 내용을 직접 선택해 복사하세요.'));
    });
    $$('[data-keep]').forEach(button => button.addEventListener('click', () => {
        S.historyLimit = Math.min(50, Math.max(5, S.historyLimit + Number(button.dataset.keep)));
        saveSettings();
        history.write(history.read());
        renderHistory();
    }));
    function closeConfirm() { $('#confirm').hidden = true; }
    $('#clear').addEventListener('click', event => {
        event.stopPropagation();
        $('#cnt').textContent = history.read().length;
        $('#confirm').hidden = !$('#confirm').hidden;
    });
    $('#confirm').addEventListener('click', event => event.stopPropagation());
    $('#cNo').addEventListener('click', closeConfirm);
    $('#cYes').addEventListener('click', () => { history.write([]); closeConfirm(); renderHistory(); });
    ui.addEventListener('click', event => { if (!$('#confirm').hidden && !event.composedPath().includes($('#confirm'))) closeConfirm(); });

    // 연결
    const modelName = id => gpt.models?.find(model => model.id === id)?.name || id;
    function renderConnLabel() {
        const { model, effort } = gpt.read(), ready = gpt.ready;
        $$('.navDot').forEach(dot => dot.classList.toggle('off', !ready));
        $('#navConn').innerHTML = ready ? `${esc(modelName(model))} · ${esc(EFFORT_LABELS[effort] || effort)}<small>ChatGPT 연결됨</small>` : '연결 필요<small>ChatGPT</small>';
    }
    function setConnStatus(message = '', error = false) {
        $('#connStatus').className = `note-line${error ? ' err-text' : ''}`;
        $('#connStatus').textContent = message;
    }
    function renderConn() {
        const linked = gpt.linked, state = gpt.read(), models = gpt.models || [];
        $('#acctOn').hidden = !linked;
        $('#acctOff').hidden = linked;
        const model = models.find(item => item.id === state.model);
        $('#modelSeg').innerHTML = models.map(item => `<button type="button" aria-pressed="${item.id === state.model}" data-model="${esc(item.id)}" title="${esc(item.name)}">${esc(item.name)}</button>`).join('');
        $('#effortSeg').innerHTML = (model?.levels || []).map(lv => `<button type="button" aria-pressed="${lv === state.effort}" data-effort="${esc(lv)}">${esc(EFFORT_LABELS[lv] || lv)}</button>`).join('');
        for (const button of $$('#acctOn button, #acctOff button, #callback')) button.disabled = R.connBusy;
        renderConnLabel();
    }
    // 연결 작업: 진행 중에는 연결 화면의 버튼을 막고, 결과를 상태 줄에 보여 준다.
    async function connTask(task, message, done = '') {
        R.connBusy = true;
        setConnStatus(message);
        renderConn();
        try { await task(); setConnStatus(done); } catch (error) { setConnStatus(error.message, true); } finally { R.connBusy = false; renderConn(); renderPopover(); }
    }
    const refreshModels = () => connTask(() => gpt.loadModels(), '모델 목록을 불러오는 중');
    $('#login').addEventListener('click', () => {
        const popup = window.open('about:blank', '_blank');
        if (!popup) { setConnStatus('브라우저가 새 창을 막았어요. 이 사이트의 팝업을 허용한 뒤 다시 누르세요.', true); return; }
        popup.opener = null;
        void connTask(async () => {
            try { popup.location.replace(await gpt.begin()); } catch (error) { popup.close(); throw error; }
        }, '로그인 창을 여는 중', '새 창에서 로그인·승인한 뒤, 연결 실패 화면의 주소창 전체 주소를 2번에 붙여 넣으세요.');
    });
    $('#link').addEventListener('click', () => {
        const value = $('#callback').value.trim();
        if (!value) { setConnStatus('승인 후 주소창의 전체 주소를 붙여 넣으세요.', true); return; }
        void connTask(async () => {
            await gpt.complete(value);
            $('#callback').value = '';
            await gpt.loadModels();
        }, '연결하는 중');
    });
    $('#logout').addEventListener('click', () => void connTask(async () => {
        const failure = await gpt.signOut();
        if (failure) throw new SuggestError(`이 기기에서는 로그아웃했지만 서버의 연결 해제는 확인하지 못했어요.\n${failure}`);
    }, '로그아웃하는 중'));
    $('#modelSeg').addEventListener('click', event => {
        const button = event.target.closest('[data-model]');
        if (button) void connTask(() => gpt.choose(button.dataset.model, gpt.read().effort), '');
    });
    $('#effortSeg').addEventListener('click', event => {
        const button = event.target.closest('[data-effort]');
        if (button) void connTask(() => gpt.choose(gpt.read().model, button.dataset.effort), '');
    });

    // ───────────────────────── 크랙 화면 연결 ─────────────────────────
    function placeTrigger() {
        const group = R.room ? [...document.querySelectorAll(GROUP)].at(-1) : null;
        if (!group) { trigger.remove(); closePopover(); return; }
        if (trigger.parentNode !== group) {
            // 크랙 버튼과 같은 클래스를 써서 크랙의 모양을 그대로 따른다.
            trigger.className = group.querySelector(':scope > button.rounded-full')?.className ?? '';
            group.append(trigger);
        }
    }
    // 로그 끝 메시지. 패널을 연 뒤 이 메시지가 바뀌면 턴이 넘어간 것으로 보고 패널을 닫는다.
    // 메시지 목록은 flex-col-reverse라 화면 맨 아래(최신) 메시지가 DOM의 첫 요소다.
    // 전송하면 이 자리에 새 요소가 들어오고, 응답이 써지는 동안에는 그 요소 안쪽만 바뀐다.
    // 위쪽 이전 기록은 목록 뒤쪽에 붙으므로 끝 메시지가 그대로라 닫히지 않는다.
    function lastMessage() {
        const column = inputBox()?.closest('.absolute.bottom-0')?.parentElement?.firstElementChild;
        return column?.querySelector('.flex-col-reverse')?.firstElementChild ?? null;
    }
    let queued = false;
    new MutationObserver(() => {
        if (queued || !R.room) return;
        if (trigger.isConnected && R.panel === 'none') return;
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            placeTrigger();
            if (R.panel !== 'none' && R.anchor && lastMessage() !== R.anchor) { dismiss(); return; }
            mountPanel();
        });
    }).observe(document.body, { childList: true, subtree: true });

    function syncRoom() {
        const next = currentRoomId();
        if (next === R.room) return;
        dismiss();
        R.room = next;
        R.lastRequest = '';
        Object.assign(stats, { room: '', at: 0, ctx: null, error: '', loading: false });
        closePopover();
        placeTrigger();
        renderStats();
    }

    // ───────────────────────── 시작 ─────────────────────────
    migrate();
    document.head.append(pageStyle);
    document.body.append(host);
    setPanel('none');
    if (window.navigation) window.navigation.addEventListener('currententrychange', syncRoom);
    else unsafeWindow.next?.router?.events?.on('routeChangeComplete', syncRoom);
    window.addEventListener('popstate', syncRoom);
    syncRoom();
})();
