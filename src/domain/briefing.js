// 아침 브리핑 — 보낼 '글'을 만드는 순수 함수 한 벌.
//
// ⚠️ 여기에는 계산식이 없다. 재등록 판정·회차·사이클 금액·단가는 전부 기존 함수를
//    그대로 부른다(domain/rotationStarts.js, domain/rotation.js, domain/cycleAmount.js).
//    새 규칙을 만들면 화면과 브리핑이 다른 말을 하게 된다.
//
// ⚠️ DB·네트워크·카카오를 모른다. 넘겨준 목록만 보고 문자열을 돌려준다.
//    그래서 `npm run verify-briefing` 으로 DB 없이 검증할 수 있다.

import { isMasterSched, splitByType, computeRequirement } from './rotation.js';
import { rotationStartsFor } from './rotationStarts.js';
import { cycleAmountsOf } from './cycleAmount.js';
import { isFreeExtra } from './freeExtra.js';
import { fixedScheduleOccursOn, fixedOriginalDateOn } from './fixedRecurrence.js';

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];

/** 설정값은 전부 여기 한 곳. 바꾸려면 이 줄만 고치면 된다. */
export const BRIEFING_CONFIG = {
    /** '곧 재등록' 으로 알릴 결제 경과일 범위. 결제일 다음날이 1일째다. */
    SOON_FROM: 25,
    SOON_TO: 30,
    /** 카카오 '나에게 보내기' 텍스트 템플릿의 글자 수 상한(공식 문서: 최대 200자). */
    KAKAO_TEXT_LIMIT: 200,
    /** 한 번에 보낼 메시지 수 상한. 넘으면 잘라내고 '…더 있음' 을 붙인다. */
    MAX_MESSAGES: 8,
    /** 점검 항목마다 적을 최대 줄 수(길어지면 메시지가 폭발한다). */
    MAX_WARN_ITEMS: 4,
    /**
     * 항상 보내는 메시지 묶음의 수. 1건째 '수업', 2건째 '재등록 · 할일'.
     * ⚠️ 한 건이 200자를 넘는 날에만 **그 건을** 줄 단위로 나눈다(순서 유지).
     */
    MESSAGE_GROUPS: 2,
};

// ── 날짜 도우미 (전부 순수) ──────────────────────────────────────

/** 어느 시간대의 서버에서 돌아도 '한국 날짜'를 얻는다. UTC+9 를 더해 UTC 기준으로 읽는다. */
export function kstDateString(now = new Date()) {
    const d = new Date(now.getTime() + 9 * 60 * 60 * 1000);
    return d.toISOString().slice(0, 10);
}

/** 'YYYY-MM-DD' -> Date (시간대 영향 없이 날짜만 다루려고 UTC 자정으로 만든다) */
function dayOf(dateStr) {
    return new Date(`${dateStr}T00:00:00Z`);
}

/** 두 날짜 사이의 일수 (b - a). */
export function daysBetween(a, b) {
    return Math.round((dayOf(b) - dayOf(a)) / 86400000);
}

/** dateStr + n일 */
function addDays(dateStr, n) {
    const d = dayOf(dateStr);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
}

/** 그 날짜가 속한 주의 월요일 (앱 전체가 월요일 시작이다). */
export function mondayOf(dateStr) {
    const dow = dayOf(dateStr).getUTCDay(); // 0=일
    return addDays(dateStr, dow === 0 ? -6 : 1 - dow);
}

/** 'YYYY-MM-DD' -> '12/19(금)' */
function mmddDow(dateStr) {
    return `${dateStr.slice(5, 7)}/${dateStr.slice(8, 10)}(${WEEKDAY[dayOf(dateStr).getUTCDay()]})`;
}

/** 'YYYY-MM-DD' -> '12/19' */
function mmdd(dateStr) {
    return `${dateStr.slice(5, 7)}/${dateStr.slice(8, 10)}`;
}

/**
 * 'YYYY-MM-DD' -> **그 지역 자정** Date.
 * fixedRecurrence.js 가 getDay()/getMonth()/getDate() 같은 '지역' 함수를 쓰므로,
 * UTC 자정으로 만들면 서버 시간대에 따라 하루가 밀린다. 그래서 여기만 지역 Date 를 쓴다.
 */
function localDayOf(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d);
}

/** Date -> 'YYYY-MM-DD' (지역 기준. 앱의 formatDateLocal 과 같다) */
function ymdLocal(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ── 수업 분류 (판정은 기존 규칙 그대로) ───────────────────────────

/** 실제 수업인가 (개인일정·상담 제외). */
function isLesson(s) {
    return s.category === '레슨' && !!s.studentId;
}

/** 개인일정 이름 — 스케쥴 화면과 같은 규칙('기타'는 메모를 쓴다). */
function personalLabel(s) {
    return s.category === '기타' && s.memo ? String(s.memo) : String(s.category || '개인일정');
}

/** 고정(반복) 일정 문서인가. 저장 모양이 둘 다 쓰여 왔다. */
function isFixedDoc(s) {
    return s.isFixed === true || s.date === 'FIXED';
}

/** 연기된 원본 — 그날 진행하지 않는다. */
function isPostponed(s) {
    return s.status === 'reschedule' || s.status === 'reschedule_assigned';
}

/**
 * 수업 한 건의 꼬리표 — 괄호 한 묶음으로 짧게. 예: ' (하프)', ' (30분,무료)'
 * 판정은 전부 기존 규칙 그대로다(isMasterSched / isFreeExtra / memo / status).
 */
function tagOf(s) {
    const t = [];
    if (isMasterSched(s)) {
        if (s.masterType === '30' || s.masterType === 'half') t.push('30분');
    } else if (s.vocalType === 'half') t.push('하프');
    else if (s.vocalType === '30') t.push('30분');
    if (isFreeExtra(s)) t.push('무료');
    else if (s.memo === '추가수업') t.push('추가');
    else if (s.memo === '당겨오기') t.push('당겨');
    else if (typeof s.memo === 'string' && s.memo.startsWith('보강')) t.push('보강');
    if (s.status === 'absent') t.push('결석');
    return t.length ? ` (${t.join(',')})` : '';
}

// ── 그 날짜에 화면에 보이는 일정 ────────────────────────────────

/**
 * 그 날짜의 스케쥴 화면에 **보이는** 일정을 전부 돌려준다 (수업 + 개인일정, 시간순).
 *
 * 판정은 스케쥴 화면(ScheduleTab 의 fixedPlacement)과 같다:
 *   · 그 날짜로 저장된 일정은 그대로
 *   · 고정(반복) 일정은 반복 규칙(fixedRecurrence) · 적용 기간 · 취소 여부를 보고,
 *     같은 칸·같은 시간에 실제 일정이 있으면 화면처럼 숨긴다
 *   · 같은 칸·같은 시간에 제자리 고정일정이 여러 개면 화면처럼 하나만 보여준다
 *     (같은 요일·시간에 중복 등록된 옛 고정일정이 있어, 펼치면 '야구'가 세 줄로 뜬다)
 *
 * ⚠️ 화면은 주말 밀기로 겹친 고정일정을 **아래 칸으로 내려놓지만**, 글에는 칸이 없으므로
 *    원래 시간 그대로 적는다. 보이는 항목의 '목록'은 같고 적히는 시간만 원래 값이다.
 *
 * @param date          'YYYY-MM-DD'
 * @param schedules     전체 스케쥴(고정 문서 포함 — 고정은 date 가 'FIXED')
 * @param cancellations schedule_cancellations 전체
 */
export function visibleSchedulesOn({ date, schedules = [], cancellations = [] }) {
    const normal = schedules.filter((s) => !isFixedDoc(s) && s.date === date);

    // 취소 키는 화면과 **글자 하나까지 같게** 만든다.
    // (옛 취소 기록에는 gridType 이 없어 안 걸리는데, 그 동작까지 같아야 한다)
    const cancelled = new Set(
        cancellations.map((c) => `${c.date}|${c.time}|${c.studentId}|${c.gridType || ''}`),
    );

    const dayObj = localDayOf(date);
    const out = [...normal];

    for (const grid of ['master', 'vocal']) {
        const normalTimes = new Set(
            normal.filter((s) => (s.gridType || 'master') === grid).map((s) => s.time),
        );
        const eligible = schedules
            .filter(
                (s) =>
                    isFixedDoc(s) &&
                    (s.gridType || 'master') === grid &&
                    fixedScheduleOccursOn(s, dayObj) &&
                    (!s.fixedStartDate || s.fixedStartDate <= date) &&
                    (!s.fixedEndDate || s.fixedEndDate >= date) &&
                    !cancelled.has(`${date}|${s.time}|${s.studentId}|${s.gridType || 'master'}`),
            )
            .map((s) => {
                const origin = fixedOriginalDateOn(s, dayObj);
                const originStr = origin ? ymdLocal(origin) : date;
                return { s, originStr, isShifted: originStr !== date };
            })
            // 화면과 같은 순서: 제자리가 먼저, 그 다음 밀려온 것을 원래 날짜 순으로.
            .sort(
                (a, b) =>
                    Number(a.isShifted) - Number(b.isShifted) ||
                    a.originStr.localeCompare(b.originStr) ||
                    String(a.s.time || '').localeCompare(String(b.s.time || '')) ||
                    String(a.s.id).localeCompare(String(b.s.id)),
            );

        const taken = new Set();
        for (const { s, isShifted } of eligible) {
            const own = s.time || '';
            if (normalTimes.has(own)) continue; // 실제 일정이 그 시간을 쓰면 화면에서도 숨는다
            if (taken.has(own) && !isShifted) continue; // 제자리끼리 겹치면 화면도 하나만
            taken.add(own);
            out.push(s);
        }
    }

    return out.sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
}

// ── 본체 ────────────────────────────────────────────────────────

/**
 * 아침 브리핑 본문을 만든다.
 *
 * @param today         'YYYY-MM-DD' (한국 날짜). kstDateString() 으로 만든다.
 * @param students      [{ id, name, isActive, isMonthly, isArtist, schedule, scheduleHistory, rates, ... }]
 * @param schedules     전체 스케쥴 [{ id, date, time, gridType, category, status, studentId, ... }]
 *                      — 고정(반복) 개인일정 문서(date 'FIXED')도 함께 넘긴다
 * @param payments      [{ studentId, paymentDate, targetDate }] — '곧 재등록' 경과일 계산용
 * @param todos         짱구 ToDo [{ text, targetDate, isCompleted }]
 * @param cancellations schedule_cancellations — 고정 개인일정의 그날 취소 여부
 * @param consultations consultations — 상담일지. 있는 상담에 📝 를 붙인다
 * @returns { text, counts, sections }
 */
export function buildBriefing({
    today,
    students = [],
    schedules = [],
    payments = [],
    todos = [],
    cancellations = [],
    consultations = [],
}) {
    const cfg = BRIEFING_CONFIG;
    const monday = mondayOf(today);
    const sunday = addDays(monday, 6);

    const studentById = new Map(students.map((s) => [s.id, s]));

    // 회차·재등록이 쓰는 목록 — App.jsx 의 attSchedulesByStudent 와 같은 기준(완료·결석, 무료 제외).
    const attByStudent = new Map();
    for (const s of schedules) {
        if (!s.studentId || !s.date || s.date === 'FIXED') continue;
        if (isFreeExtra(s)) continue;
        if (s.status !== 'completed' && s.status !== 'absent') continue;
        const a = attByStudent.get(s.studentId);
        if (a) a.push(s);
        else attByStudent.set(s.studentId, [s]);
    }

    // ── 1건째: 오늘 수업 ────────────────────────────────────────
    // 목록은 스케쥴 화면과 같다(고정 개인일정·취소 판정 포함).
    // 칸 안에서는 **개인일정 먼저(시간순), 그 다음 레슨(시간순)**.
    const todayItems = visibleSchedulesOn({ date: today, schedules, cancellations }).filter(
        (s) => !isPostponed(s),
    );
    const consultIds = new Set(consultations.map((c) => c.scheduleId).filter(Boolean));
    const nameOf = (s) => studentById.get(s.studentId)?.name || s.studentName || '?';
    const byTime = (a, b) => String(a.time || '').localeCompare(String(b.time || ''));
    // 고정(반복) 개인일정은 **시간을 안 적는다** — 날짜만 맞으면 되는 일(카드결제·정산 등)이라
    // 시간이 뜻이 없고, 화면에서도 겹치면 다른 칸으로 밀려 내려간다. 일반 개인일정(상담 등)은 그대로.
    const lineOf = (s) => {
        if (isLesson(s)) return `- ${s.time || '??:??'} ${nameOf(s)}${tagOf(s)}`;
        const when = isFixedDoc(s) ? '' : `${s.time || '??:??'} `;
        return `- [개인] ${when}${personalLabel(s)}${consultIds.has(s.id) ? '📝' : ''}`;
    };

    // 소제목은 '마스터 (3)' — 괄호 안은 **레슨 수만**(개인일정 제외).
    // 순서: 개인일정(고정 → 일반, 각각 시간순) 다음 레슨(시간순).
    const gridBlock = (label, items) => {
        const personal = items.filter((s) => !isLesson(s));
        const fixedPersonal = personal.filter(isFixedDoc).sort(byTime);
        const otherPersonal = personal.filter((s) => !isFixedDoc(s)).sort(byTime);
        const lessons = items.filter(isLesson).sort(byTime);
        const rows = [...fixedPersonal, ...otherPersonal, ...lessons].map(lineOf);
        return [`${label} (${lessons.length})`, ...(rows.length ? rows : ['- 없음'])];
    };

    const masterItems = todayItems.filter(isMasterSched);
    const vocalItems = todayItems.filter((s) => !isMasterSched(s));
    const masterLessons = masterItems.filter(isLesson).length;
    const vocalLessons = vocalItems.filter(isLesson).length;
    const lessonLines = [...gridBlock('마스터', masterItems), '', ...gridBlock('발성', vocalItems)];
    const lessonTitle = `🎤 ${mmddDow(today)} 오늘 수업`;
    const sections = [{ key: 'lessons', title: lessonTitle, lines: lessonLines }];

    // ── 2건째: 재등록 · 할일 ────────────────────────────────────
    // 재등록 판정은 화면 배지와 **같은 함수**(rotationStartsFor)이고, 월정산·아티스트는 제외한다.
    const latestPayDate = new Map();
    for (const p of payments) {
        const d = String(p.paymentDate || p.targetDate || '').replace(/\./g, '-').slice(0, 10);
        if (!d || !p.studentId) continue;
        const cur = latestPayDate.get(p.studentId);
        if (!cur || d > cur) latestPayDate.set(p.studentId, d);
    }

    let regTodayCount = 0;
    const regWeek = [];
    const regSoon = [];
    for (const st of students) {
        if (st.isMonthly || st.isArtist) continue;
        if (st.isActive === false) continue;
        const starts = rotationStartsFor(st, attByStudent);
        for (const d of starts) {
            if (d >= monday && d <= sunday) {
                regWeek.push({ d, line: `- 이번주: ${st.name} (${mmdd(d)})` });
                if (d === today) regTodayCount += 1;
            }
        }
        if (starts.has(today)) continue; // 이미 이번주로 떴으면 '결제 N일째' 로는 또 안 적는다
        const pay = latestPayDate.get(st.id);
        if (!pay) continue;
        const nth = daysBetween(pay, today); // 결제일 다음날 = 1일째
        if (nth >= cfg.SOON_FROM && nth <= cfg.SOON_TO) {
            regSoon.push({ nth, line: `- 결제 ${nth}일째: ${st.name} (최종결제 ${mmdd(pay)})` });
        }
    }
    regWeek.sort((a, b) => a.d.localeCompare(b.d));
    regSoon.sort((a, b) => b.nth - a.nth); // 오래된 결제부터
    const regLines = [...regWeek.map((r) => r.line), ...regSoon.map((r) => r.line)];
    sections.push({ key: 'reregister', title: '재등록', lines: regLines.length ? regLines : ['- 없음'] });

    // 할일 — 짱구 ToDo 의 **단기(short)·미완료**만. 날짜 없는 할일은 넣지 않는다.
    // 단기 판정은 ToDo 앱과 같다(scheduleType 이 'long' 이 아니면 단기 — 필드 없는 옛 할일 포함).
    const shortOpen = todos.filter((t) => !t.isCompleted && t.scheduleType !== 'long');
    const todayTodos = shortOpen.filter((t) => t.targetDate === today);
    const overdueTodos = shortOpen
        .filter((t) => t.targetDate && t.targetDate < today)
        .sort((a, b) => String(a.targetDate).localeCompare(String(b.targetDate)));
    const todoLines = [
        ...todayTodos.map((t) => `- 오늘: ${t.text}`),
        ...overdueTodos.map((t) => `- 지난 할일: ${mmdd(t.targetDate)} ${t.text}`),
    ];
    sections.push({ key: 'todos', title: '할일', lines: todoLines.length ? todoLines : ['- 없음'] });

    // 메시지는 **항상 2건**이다. 길면 보낼 때 그 건만 줄 단위로 나눈다(finalizeMessages).
    const messages = [
        [lessonTitle, '', ...lessonLines].join('\n'),
        ['■ 재등록', ...sections[1].lines, '', '■ 할일', ...sections[2].lines].join('\n'),
    ];

    return {
        text: messages.join('\n\n'),
        messages,
        sections,
        counts: {
            // 수업 수는 **레슨만** 센다(제목의 숫자와 같다). 개인일정은 personal 로 따로.
            lessons: masterLessons + vocalLessons,
            personal: todayItems.filter((s) => !isLesson(s)).length,
            master: masterLessons,
            vocal: vocalLessons,
            reregisterToday: regTodayCount,
            reregisterWeek: regWeek.length,
            soon: regSoon.length,
            todos: todayTodos.length,
            todosOverdue: overdueTodos.length,
        },
    };
}

/**
 * 이번주·다음주 점검.
 *
 * ⚠️ 2026-12-19 부터 **브리핑 본문에는 넣지 않는다**(사용자 요청). 함수는 남겨 둔다 —
 *    미리보기·검증에서 쓰고, 다시 넣고 싶으면 buildBriefing 에서 부르기만 하면 된다. 전부 '표시만' 하고 데이터는 건드리지 않는다.
 * 각 항목은 기존 판정 규칙을 그대로 쓴다.
 */
export function collectWarnings({
    from,
    to,
    students = [],
    studentById = new Map(),
    schedules = [],
    moneyByStudent = new Map(),
    maxItems = 4,
}) {
    const out = [];
    const inRange = schedules.filter((s) => s.date >= from && s.date <= to);
    const lessonsInRange = inRange.filter(isLesson);

    const cap = (list, label) => {
        if (!list.length) return;
        const shown = list.slice(0, maxItems).join(' · ');
        out.push(`${label} ${shown}${list.length > maxItems ? ` 외 ${list.length - maxItems}건` : ''}`);
    };

    // (a) 같은 칸(날짜·시간·마스터/발성)에 수업이 2건 이상 — 실수로 겹쳐 등록한 것
    const slots = new Map();
    for (const s of lessonsInRange) {
        if (isPostponed(s)) continue;
        const k = `${s.date}|${s.time}|${s.gridType}`;
        slots.set(k, (slots.get(k) || 0) + 1);
    }
    cap(
        [...slots.entries()]
            .filter(([, n]) => n >= 2)
            .map(([k, n]) => {
                const [d, t, g] = k.split('|');
                return `${mmdd(d)} ${t} ${g === 'master' ? '마스터' : '발성'} ${n}건`;
            }),
        '겹친 수업',
    );

    // (b) 짝 없는 하프 — 하프는 0.5회라 2개가 모여야 1회다(시점 무관, rotation.js 와 같은 가중치).
    //     이번주·다음주에 하프가 잡힌 학생 중, 전체 누적이 0.5 로 끝나 짝이 비는 사람.
    const halfStudents = new Set(
        lessonsInRange
            .filter((s) => !isPostponed(s) && (s.vocalType === 'half' || s.masterType === 'half'))
            .map((s) => s.studentId),
    );
    const sumW = (list) => list.reduce((a, s) => a + s._weight, 0);
    const isHalfLeft = (n) => Math.abs((n % 1) - 0.5) < 1e-9;
    const unpaired = [];
    for (const id of halfStudents) {
        const st = studentById.get(id);
        if (!st) continue;
        // 마·보는 사이클을 따로 세므로 반쪽도 **종류별로** 본다(섞어 더하면 0.5+0.5=1 이 되어 놓친다).
        const { mScheds, vScheds } = splitByType(moneyByStudent.get(id) || []);
        if (isHalfLeft(sumW(mScheds)) || isHalfLeft(sumW(vScheds))) unpaired.push(st.name);
    }
    cap(unpaired, '하프 짝없음');

    // (c) 진행 중인 사이클 도중에 로테이션(주간 설정)이 바뀐 학생
    //     판정은 cycleAmount.js 의 changedMidCycle 그대로다.
    const midChanged = [];
    for (const st of students) {
        if (st.isActive === false || st.isMonthly || st.isArtist) continue;
        if (!Array.isArray(st.scheduleHistory) || st.scheduleHistory.length < 2) continue;
        const { reqM, reqV } = computeRequirement(st);
        if (reqM === 0 && reqV === 0) continue;
        const cycles = cycleAmountsOf(moneyByStudent.get(st.id) || [], st);
        let openStart = null;
        for (const [start, info] of cycles) {
            if (info.remaining > 0 && (openStart === null || start > openStart)) openStart = start;
        }
        if (openStart && cycles.get(openStart)?.changedMidCycle) {
            midChanged.push(`${st.name}(${mmdd(openStart)}~)`);
        }
    }
    cap(midChanged, '사이클중 설정변경');

    // (d) 보강 예정인데 날짜가 안 잡힌 수업 (status 'reschedule' = 연기만 됨)
    cap(
        inRange
            .filter((s) => s.status === 'reschedule' && isLesson(s))
            .map((s) => `${mmdd(s.date)} ${studentById.get(s.studentId)?.name || s.studentName || '?'}`),
        '보강날짜 미정',
    );

    // (e) 저장된 이름이 학생 문서 이름과 다른 수업 (옛 표시용 라벨이 남은 것)
    cap(
        lessonsInRange
            .filter((s) => {
                const st = studentById.get(s.studentId);
                return st && s.studentName && st.name !== s.studentName;
            })
            .map((s) => `${mmdd(s.date)} ${s.studentName}→${studentById.get(s.studentId).name}`),
        '이름 불일치',
    );

    return out;
}

// ── 카카오 글자 수 맞추기 ────────────────────────────────────────

/**
 * 카카오 텍스트 템플릿은 **한 건에 최대 200자**(공식 문서)라 길면 나눠 보내야 한다.
 * 줄 단위로 채우고, 한 줄이 통째로 넘치면 그 줄만 잘라 넣는다.
 * 글자 수는 UTF-16 길이로 센다 — 코드포인트보다 크거나 같아서 안전한 쪽이다.
 *
 * @returns ['(1/3)\n...', ...]
 */
export function splitMessages(text, limit = BRIEFING_CONFIG.KAKAO_TEXT_LIMIT, maxMessages = BRIEFING_CONFIG.MAX_MESSAGES) {
    const RESERVE = 9; // '(10/10)\n' 보다 넉넉하게
    const room = Math.max(20, limit - RESERVE);
    const chunks = [];
    let cur = '';

    const push = () => {
        if (cur) chunks.push(cur);
        cur = '';
    };

    for (const raw of String(text).split('\n')) {
        let line = raw;
        // 한 줄이 통째로 안 들어가면 그 줄만 조각낸다.
        while (line.length > room) {
            push();
            chunks.push(line.slice(0, room));
            line = line.slice(room);
        }
        if (!cur) cur = line;
        else if (cur.length + 1 + line.length <= room) cur += `\n${line}`;
        else {
            push();
            cur = line;
        }
    }
    push();

    let list = chunks.filter((c) => c.trim() !== '');
    let truncated = false;
    if (list.length > maxMessages) {
        list = list.slice(0, maxMessages);
        truncated = true;
    }
    const total = list.length;
    return list.map((c, i) => {
        const prefix = total > 1 ? `(${i + 1}/${total})\n` : '';
        const tail = truncated && i === total - 1 ? '\n…이하 생략' : '';
        // 번호와 꼬리말 자리를 **먼저** 떼어 둔다. 안 그러면 마지막에 잘려 안내가 사라진다.
        return prefix + c.slice(0, Math.max(0, limit - prefix.length - tail.length)) + tail;
    });
}


/**
 * 보낼 메시지 목록을 만든다. **항상 2건**(수업 / 재등록·할일)이고,
 * 한 건이 200자를 넘는 날에만 **그 건만** 줄 단위로 나눠 순서대로 이어 보낸다.
 *
 * ⚠️ 카카오 기본 템플릿 중 더 긴 글을 담을 수 있는 것은 없다(공식 문서 확인 2026-12-19):
 *    텍스트 템플릿 `text` 가 최대 200자이고, 리스트 템플릿 `header_title` 도 같은 200자다.
 *    피드·커머스·위치·캘린더의 제목/설명에는 글자 수가 아예 안 적혀 있고 '최대 4줄 표시' 같은
 *    줄 수 제한만 있어 더 담긴다는 보장이 없다. 그래서 텍스트 템플릿 + 줄 단위 분할을 쓴다.
 */
export function finalizeMessages(
    messages,
    limit = BRIEFING_CONFIG.KAKAO_TEXT_LIMIT,
    maxMessages = BRIEFING_CONFIG.MAX_MESSAGES,
) {
    const list = Array.isArray(messages) ? messages : [messages];
    const out = [];
    for (const m of list) {
        if (String(m).trim() === '') continue;
        out.push(...splitMessages(m, limit, maxMessages));
    }
    return out.slice(0, maxMessages);
}
