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
    SOON_TO: 28,
    /** 카카오 '나에게 보내기' 텍스트 템플릿의 글자 수 상한(공식 문서: 최대 200자). */
    KAKAO_TEXT_LIMIT: 200,
    /** 한 번에 보낼 메시지 수 상한. 넘으면 잘라내고 '…더 있음' 을 붙인다. */
    MAX_MESSAGES: 8,
    /** 점검 항목마다 적을 최대 줄 수(길어지면 메시지가 폭발한다). */
    MAX_WARN_ITEMS: 4,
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

/** 연기된 원본 — 그날 진행하지 않는다. */
function isPostponed(s) {
    return s.status === 'reschedule' || s.status === 'reschedule_assigned';
}

/** 수업 한 건의 꼬리표. 예: '(하프)', '[무료]' */
function tagOf(s) {
    const t = [];
    if (isMasterSched(s)) {
        if (s.masterType === '30' || s.masterType === 'half') t.push('30');
    } else if (s.vocalType === 'half') t.push('하프');
    else if (s.vocalType === '30') t.push('30');
    let out = t.length ? `(${t.join(',')})` : '';
    if (isFreeExtra(s)) out += '[무료]';
    else if (s.memo === '추가수업') out += '[추가]';
    else if (s.memo === '당겨오기') out += '[당겨]';
    if (s.status === 'absent') out += '[결석]';
    return out;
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
    const isFixedDoc = (s) => s.isFixed === true || s.date === 'FIXED';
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
    const nextSunday = addDays(monday, 13);

    const studentById = new Map(students.map((s) => [s.id, s]));

    // 회차·재등록이 쓰는 목록 — App.jsx 의 attSchedulesByStudent 와 같은 기준(완료·결석, 무료 제외).
    const attByStudent = new Map();
    // 사이클 금액이 쓰는 목록 — App.jsx 의 moneySchedsByStudent 와 같은 기준(+ 아직 안 한 예정).
    const moneyByStudent = new Map();
    for (const s of schedules) {
        if (!s.studentId || !s.date || s.date === 'FIXED') continue;
        if (isFreeExtra(s)) continue;
        const done = s.status === 'completed' || s.status === 'absent';
        if (done) {
            const a = attByStudent.get(s.studentId);
            if (a) a.push(s);
            else attByStudent.set(s.studentId, [s]);
        }
        const planned = !s.status && s.date >= today;
        if (done || planned) {
            const a = moneyByStudent.get(s.studentId);
            if (a) a.push(s);
            else moneyByStudent.set(s.studentId, [s]);
        }
    }

    const sections = [];

    // ① 오늘 일정 — 발성/마스터 칸별로, **수업과 개인일정을 섞어** 시간순.
    //    목록은 스케쥴 화면과 같다(고정 개인일정·취소 판정 포함). 줄 앞 숫자는 그 줄의 건수다.
    const todayItems = visibleSchedulesOn({ date: today, schedules, cancellations }).filter(
        (s) => !isPostponed(s),
    );
    const consultIds = new Set(consultations.map((c) => c.scheduleId).filter(Boolean));
    const nameOf = (s) => studentById.get(s.studentId)?.name || s.studentName || '?';
    const fmtOne = (s) =>
        isLesson(s)
            ? `${s.time || '??:??'} ${nameOf(s)}${tagOf(s)}`
            : `${s.time || '??:??'} [개인]${personalLabel(s)}${consultIds.has(s.id) ? '📝' : ''}`;
    const fmtList = (list) => list.map(fmtOne).join(' · ');
    const todayLessons = todayItems.filter(isLesson);
    const todayPersonal = todayItems.filter((s) => !isLesson(s));
    const vocalToday = todayItems.filter((s) => !isMasterSched(s));
    const masterToday = todayItems.filter((s) => isMasterSched(s));
    const lessonLines = [];
    if (vocalToday.length) lessonLines.push(`· 발성 ${vocalToday.length} | ${fmtList(vocalToday)}`);
    if (masterToday.length) lessonLines.push(`· 마스터 ${masterToday.length} | ${fmtList(masterToday)}`);
    if (!lessonLines.length) lessonLines.push('· 없음');
    sections.push({
        key: 'lessons',
        title: todayPersonal.length
            ? `오늘 수업 ${todayLessons.length} · 개인 ${todayPersonal.length}`
            : `오늘 수업 ${todayLessons.length}`,
        lines: lessonLines,
    });

    // ② 재등록 — 오늘 / 이번주 / 곧(결제 N일째)
    //    판정은 화면 배지와 **같은 함수**(rotationStartsFor)이고, 월정산·아티스트는 제외한다.
    const latestPayDate = new Map();
    for (const p of payments) {
        const d = String(p.paymentDate || p.targetDate || '').replace(/\./g, '-').slice(0, 10);
        if (!d || !p.studentId) continue;
        const cur = latestPayDate.get(p.studentId);
        if (!cur || d > cur) latestPayDate.set(p.studentId, d);
    }

    const regToday = [];
    const regWeek = [];
    const regSoon = [];
    for (const st of students) {
        if (st.isMonthly || st.isArtist) continue;
        if (st.isActive === false) continue;
        const starts = rotationStartsFor(st, attByStudent);
        for (const d of starts) {
            if (d === today) regToday.push(st.name);
            else if (d >= monday && d <= sunday) regWeek.push(`${st.name}(${mmdd(d)})`);
        }
        if (starts.has(today)) continue; // 이미 오늘 떴으면 '곧' 로는 안 적는다
        const pay = latestPayDate.get(st.id);
        if (!pay) continue;
        const nth = daysBetween(pay, today); // 결제일 다음날 = 1일째
        if (nth >= cfg.SOON_FROM && nth <= cfg.SOON_TO) regSoon.push(`${st.name} ${nth}일째`);
    }
    const regLines = [];
    if (regToday.length) regLines.push(`· 오늘 ${regToday.join(' · ')}`);
    if (regWeek.length) regLines.push(`· 이번주 ${regWeek.join(' · ')}`);
    if (regSoon.length) regLines.push(`· 곧 ${regSoon.join(' · ')}`);
    if (!regLines.length) regLines.push('· 없음');
    sections.push({ key: 'reregister', title: '재등록', lines: regLines });

    // ③ 오늘 할일 (짱구 ToDo — 완료된 것은 뺀다)
    const todayTodos = todos.filter((t) => !t.isCompleted && t.targetDate === today);
    const todoLines = todayTodos.length ? todayTodos.map((t) => `· ${t.text}`) : ['· 없음'];
    sections.push({ key: 'todos', title: `할일 ${todayTodos.length}`, lines: todoLines });

    // ④ 점검 — 이번주 + 다음주
    const warnings = collectWarnings({
        from: monday,
        to: nextSunday,
        students,
        studentById,
        schedules,
        moneyByStudent,
        maxItems: cfg.MAX_WARN_ITEMS,
    });
    sections.push({
        key: 'warnings',
        title: `점검 ${warnings.length}`,
        lines: warnings.length ? warnings.map((w) => `· ${w}`) : ['· 없음'],
    });

    const text = [`🎤 ${mmddDow(today)} 아침 브리핑`, '']
        .concat(sections.flatMap((s) => [`■ ${s.title}`, ...s.lines, '']))
        .join('\n')
        .trim();

    return {
        text,
        sections,
        counts: {
            lessons: todayLessons.length,
            personal: todayPersonal.length,
            // 발성/마스터 칸의 **건수**(수업 + 개인일정) — 화면에 보이는 줄 수와 같다.
            vocal: vocalToday.length,
            master: masterToday.length,
            reregisterToday: regToday.length,
            reregisterWeek: regWeek.length,
            soon: regSoon.length,
            todos: todayTodos.length,
            warnings: warnings.length,
        },
    };
}

/**
 * 이번주·다음주 점검. 전부 '표시만' 하고 데이터는 건드리지 않는다.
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
