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

// ── 수업 분류 (판정은 기존 규칙 그대로) ───────────────────────────

/** 실제 수업인가 (개인일정·상담 제외). */
function isLesson(s) {
    return s.category === '레슨' && !!s.studentId;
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

// ── 본체 ────────────────────────────────────────────────────────

/**
 * 아침 브리핑 본문을 만든다.
 *
 * @param today      'YYYY-MM-DD' (한국 날짜). kstDateString() 으로 만든다.
 * @param students   [{ id, name, isActive, isMonthly, isArtist, schedule, scheduleHistory, rates, ... }]
 * @param schedules  전체 스케쥴 [{ id, date, time, gridType, category, status, studentId, ... }]
 * @param payments   [{ studentId, paymentDate, targetDate }] — '곧 재등록' 경과일 계산용
 * @param todos      짱구 ToDo [{ text, targetDate, isCompleted }]
 * @returns { text, counts, sections }
 */
export function buildBriefing({ today, students = [], schedules = [], payments = [], todos = [] }) {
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

    // ① 오늘 수업 — 발성/마스터로 나눠 시간순
    const todayLessons = schedules
        .filter((s) => s.date === today && isLesson(s) && !isPostponed(s))
        .sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
    const nameOf = (s) => studentById.get(s.studentId)?.name || s.studentName || '?';
    const fmtList = (list) => list.map((s) => `${s.time || '??:??'} ${nameOf(s)}${tagOf(s)}`).join(' · ');
    const vocalToday = todayLessons.filter((s) => !isMasterSched(s));
    const masterToday = todayLessons.filter((s) => isMasterSched(s));
    const lessonLines = [];
    if (vocalToday.length) lessonLines.push(`· 발성 ${vocalToday.length} | ${fmtList(vocalToday)}`);
    if (masterToday.length) lessonLines.push(`· 마스터 ${masterToday.length} | ${fmtList(masterToday)}`);
    if (!lessonLines.length) lessonLines.push('· 없음');
    sections.push({ key: 'lessons', title: `오늘 수업 ${todayLessons.length}`, lines: lessonLines });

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
