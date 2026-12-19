// 아침 브리핑 검증. DB 를 쓰지 않는 순수 함수 검증이라 마음껏 돌려도 된다.
//   npm run verify-briefing
//
// 확인하는 것
//   1) 날짜 — 서버가 UTC 여도 '한국 날짜'가 나온다. 주 시작은 월요일.
//   2) 오늘 일정 — 발성/마스터로 갈리고 시간순이며, 연기된 원본은 빠진다. 30분·하프·무료 꼬리표.
//   2-2) 개인일정 — 수업과 섞여 시간순으로 나오고 [개인] 이 붙는다. 상담일지가 있으면 📝.
//        고정(반복) 개인일정은 스케쥴 화면과 같은 판정(반복 규칙·기간·취소·중복·실제일정 우선).
//   3) 재등록 — 화면 배지와 같은 함수(rotationStartsFor). 월정산·아티스트·종료 학생은 뺀다.
//   4) '곧 재등록' 경과일 — 결제일 다음날이 1일째. 25~28일째만 걸린다(24·29 는 안 걸림).
//   5) 점검 — 겹친 수업 / 하프 짝없음(마·보 따로) / 보강날짜 미정 / 이름 불일치 / 사이클중 설정변경.
//   6) 카카오 분할 — 한 건이 200자를 **절대** 안 넘고, 줄이 안 잘리며, 번호가 붙는다.
//      (개인일정이 잔뜩 있는 날도 마찬가지)
//   7) 카카오 요청 — 보내기 주소·헤더·본문 모양, 토큰 갱신, 리프레시 토큰 교체 조건.
//      (가짜 fetch 로 흉내만 낸다. 진짜 카카오에 아무것도 안 보낸다.)
import {
    buildBriefing,
    splitMessages,
    kstDateString,
    mondayOf,
    daysBetween,
    visibleSchedulesOn,
    BRIEFING_CONFIG,
} from '../src/domain/briefing.js';
import { ensureAccessToken, sendMemoText, sendAll } from '../netlify/functions/_lib/kakao.js';

let pass = 0;
let fail = 0;
const eq = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (ok) pass += 1;
    else fail += 1;
    console.log(
        `${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n        기대 ${JSON.stringify(want)}\n        실제 ${JSON.stringify(got)}`}`,
    );
};
const ok = (name, cond) => eq(name, !!cond, true);

const weeks = (m, v, v30 = 0) => [1, 2, 3, 4].map(() => ({ master: String(m), vocal: String(v), vocal30: String(v30) }));
/** 1주차에만 넣는 4주 계획 — 사이클 크기를 작게 잡아 테스트를 짧게 만든다. */
const plan1 = (m, v) => [
    { master: String(m), vocal: String(v), vocal30: '0' },
    { master: '0', vocal: '0', vocal30: '0' },
    { master: '0', vocal: '0', vocal30: '0' },
    { master: '0', vocal: '0', vocal30: '0' },
];
const ST = (id, name, extra = {}) => ({
    id,
    name,
    isActive: true,
    firstDate: '2026-01-01',
    lastDate: '2026-01-01',
    hasPayment: true,
    schedule: weeks(1, 1),
    rates: { master: 300000, vocal: 150000 },
    ...extra,
});
const L = (id, date, grid, extra = {}) => ({
    id,
    date,
    time: '20:00',
    studentId: 'A',
    studentName: '가학생',
    category: '레슨',
    gridType: grid,
    status: 'completed',
    ...extra,
});
/** 섹션 한 덩어리를 뽑는다. */
const sec = (brief, key) => brief.sections.find((s) => s.key === key).lines.join(' | ');

// ── 1. 날짜 ──────────────────────────────────────────────────────
{
    // 한국 오전 11시 = UTC 02:00. UTC 로 읽으면 같은 날, 한국으로도 같은 날이어야 한다.
    eq('UTC 02:00 → 한국 날짜', kstDateString(new Date('2026-12-19T02:00:00Z')), '2026-12-19');
    // 한국 오전 8시 = 전날 UTC 23:00. 서버 날짜(18일)가 아니라 한국 날짜(19일)여야 한다.
    eq('UTC 전날 23:00 → 한국 날짜', kstDateString(new Date('2026-12-18T23:00:00Z')), '2026-12-19');
    eq('월요일 시작 — 토요일', mondayOf('2026-12-19'), '2026-12-14');
    eq('월요일 시작 — 일요일', mondayOf('2026-12-20'), '2026-12-14');
    eq('월요일 시작 — 월요일 당일', mondayOf('2026-12-21'), '2026-12-21');
    eq('결제일 다음날 = 1일째', daysBetween('2026-11-01', '2026-11-02'), 1);
    eq('경과일 — 해 넘김', daysBetween('2025-12-25', '2026-01-01'), 7);
}

// ── 2. 오늘 수업 ─────────────────────────────────────────────────
{
    const students = [ST('A', '가학생'), ST('B', '나학생'), ST('C', '다학생')];
    const today = '2026-12-16'; // 수
    const schedules = [
        L('x1', today, 'master', { time: '21:00', studentId: 'B', studentName: '나학생' }),
        L('x2', today, 'vocal', { time: '13:00', vocalType: 'half' }),
        L('x3', today, 'vocal', { time: '19:00', studentId: 'C', studentName: '다학생', vocalType: '30' }),
        L('x4', today, 'master', { time: '09:00', studentId: 'B', status: 'reschedule' }), // 연기 원본 → 빠진다
        L('x5', today, 'vocal', { time: '22:00', studentId: 'C', isFreeExtra: true, memo: '추가수업' }),
        L('x6', '2026-12-17', 'master', { studentId: 'A' }), // 다른 날 → 빠진다
        { id: 'p1', date: today, time: '18:00', category: '헬스', gridType: 'master' }, // 개인일정 → 섞여 나온다
    ];
    const b = buildBriefing({ today, students, schedules });
    eq('오늘 수업 수', b.counts.lessons, 4);
    eq('오늘 개인일정 수', b.counts.personal, 1);
    eq('발성/마스터 줄 건수(수업+개인)', [b.counts.vocal, b.counts.master], [3, 2]);
    eq('제목에 개인일정 수', b.sections[0].title, '오늘 수업 4 · 개인 1');
    eq(
        '시간순 + 꼬리표 + 개인일정',
        sec(b, 'lessons'),
        '· 발성 3 | 13:00 가학생(하프) · 19:00 다학생(30) · 22:00 다학생[무료]' +
            ' | · 마스터 2 | 18:00 [개인]헬스 · 21:00 나학생',
    );
    // 이름은 학생 문서 것을 쓴다 (옛 라벨이 저장돼 있어도 화면처럼 깨끗하게)
    const b2 = buildBriefing({
        today,
        students: [ST('A', '가학생')],
        schedules: [L('y1', today, 'vocal', { studentName: '가학생 (30분)' })],
    });
    ok('저장된 옛 라벨 대신 학생 문서 이름', sec(b2, 'lessons').includes('가학생') && !sec(b2, 'lessons').includes('(30분)'));
    const b3 = buildBriefing({ today, students, schedules: [] });
    eq('수업 없는 날', sec(b3, 'lessons'), '· 없음');
    eq('개인일정이 없으면 제목도 예전 그대로', b3.sections[0].title, '오늘 수업 0');
}

// ── 2-2. 개인일정 (고정 반복 포함) ───────────────────────────────
// 판정은 스케쥴 화면(ScheduleTab)과 같아야 한다. 여기서는 규칙별로 한 건씩 확인한다.
{
    const today = '2026-12-16'; // 수요일
    const P = (id, extra) => ({ id, date: today, time: '14:00', category: '병원', gridType: 'master', ...extra });
    /** 고정(반복) 개인일정 문서 — 실제 저장 모양 그대로 date 는 'FIXED' */
    const F = (id, extra) => ({
        id,
        date: 'FIXED',
        isFixed: true,
        time: '13:00',
        studentId: '',
        category: '야구',
        gridType: 'master',
        recurrence: 'weekly',
        dayOfWeek: 3, // 수요일
        ...extra,
    });
    const line = (opts) => sec(buildBriefing({ today, students: [], schedules: [], ...opts }), 'lessons');

    eq('개인일정만 있는 날', line({ schedules: [P('p1')] }), '· 마스터 1 | 14:00 [개인]병원');
    eq(
        "'기타'는 메모를 이름으로 쓴다",
        line({ schedules: [P('p2', { category: '기타', memo: '앰프' })] }),
        '· 마스터 1 | 14:00 [개인]앰프',
    );
    eq(
        '상담일지가 있으면 📝',
        line({
            schedules: [P('c1', { category: '상담', gridType: 'vocal', time: '18:00' })],
            consultations: [{ id: 'k1', scheduleId: 'c1' }],
        }),
        '· 발성 1 | 18:00 [개인]상담📝',
    );
    eq(
        '상담일지가 없으면 📝 없음',
        line({ schedules: [P('c2', { category: '상담', gridType: 'vocal', time: '18:00' })] }),
        '· 발성 1 | 18:00 [개인]상담',
    );

    // 고정(반복) — 요일/월/연 규칙은 fixedRecurrence.js 그대로다
    eq('고정 매주 — 그 요일', line({ schedules: [F('f1')] }), '· 마스터 1 | 13:00 [개인]야구');
    eq('고정 매주 — 다른 요일이면 안 나온다', line({ schedules: [F('f2', { dayOfWeek: 1 })] }), '· 없음');
    eq(
        '고정 매월 N일',
        line({ schedules: [F('f3', { recurrence: 'monthlyDate', dayOfMonth: 16, dayOfWeek: null, category: '카드결제' })] }),
        '· 마스터 1 | 13:00 [개인]카드결제',
    );
    eq(
        '고정 매월 말일 — 16일에는 안 나온다',
        line({ schedules: [F('f4', { recurrence: 'monthlyLast', dayOfWeek: null })] }),
        '· 없음',
    );
    eq(
        '고정 매년 — 월·일이 맞을 때만',
        line({ schedules: [F('f5', { recurrence: 'yearlyDate', monthOfYear: 12, dayOfMonth: 16, dayOfWeek: null })] }),
        '· 마스터 1 | 13:00 [개인]야구',
    );
    eq(
        '고정 매년 — 다른 달이면 안 나온다',
        line({ schedules: [F('f6', { recurrence: 'yearlyDate', monthOfYear: 3, dayOfMonth: 16, dayOfWeek: null })] }),
        '· 없음',
    );

    // 적용 기간
    eq('고정 — 시작 전이면 안 나온다', line({ schedules: [F('f7', { fixedStartDate: '2026-12-17' })] }), '· 없음');
    eq('고정 — 시작일 당일은 나온다', line({ schedules: [F('f8', { fixedStartDate: today })] }), '· 마스터 1 | 13:00 [개인]야구');
    eq('고정 — 종료 뒤면 안 나온다', line({ schedules: [F('f9', { fixedEndDate: '2026-12-15' })] }), '· 없음');

    // 취소 — 키는 화면과 같다(날짜|시간|학생|그리드)
    eq(
        '고정 — 그날 취소했으면 안 나온다',
        line({
            schedules: [F('f10')],
            cancellations: [{ date: today, time: '13:00', studentId: '', gridType: 'master' }],
        }),
        '· 없음',
    );
    eq(
        '고정 — 다른 칸 취소에는 안 걸린다',
        line({
            schedules: [F('f11')],
            cancellations: [{ date: today, time: '13:00', studentId: '', gridType: 'vocal' }],
        }),
        '· 마스터 1 | 13:00 [개인]야구',
    );

    // 화면과 같은 겹침 규칙
    eq(
        '같은 칸·같은 시간 고정 3건이어도 하나만 (화면과 동일)',
        line({ schedules: [F('f12'), F('f13'), F('f14')] }),
        '· 마스터 1 | 13:00 [개인]야구',
    );
    eq(
        '그 시간에 실제 일정이 있으면 고정은 숨는다 (화면과 동일)',
        line({ schedules: [F('f15'), P('p3', { time: '13:00' })] }),
        '· 마스터 1 | 13:00 [개인]병원',
    );
    eq(
        '다른 시간이면 둘 다 나온다',
        line({ schedules: [F('f16'), P('p4', { time: '14:00' })] }),
        '· 마스터 2 | 13:00 [개인]야구 · 14:00 [개인]병원',
    );

    // 고정 문서는 '그날 일정' 외의 계산에 끼지 않는다 (회차·점검은 예전 그대로)
    const withFixed = buildBriefing({
        today,
        students: [ST('A', '가학생')],
        schedules: [L('q1', today, 'vocal', { status: '' }), F('f17')],
    });
    eq('고정이 있어도 점검은 조용', sec(withFixed, 'warnings'), '· 없음');
    eq('고정은 수업 수에 안 들어간다', [withFixed.counts.lessons, withFixed.counts.personal], [1, 1]);

    // visibleSchedulesOn 은 시간순으로 돌려준다
    eq(
        '시간순 정렬',
        visibleSchedulesOn({
            date: today,
            schedules: [P('a', { time: '20:00' }), P('b', { time: '09:00' }), F('f18')],
        }).map((x) => x.time),
        ['09:00', '13:00', '20:00'],
    );
}

// ── 3. 재등록 (오늘 / 이번주) ────────────────────────────────────
{
    // 마스터1+보컬1 → 한 사이클 2회. 2회를 끝내면 그 다음 수업이 새 사이클 = 재등록.
    // 마스터1 + 보컬1 = 사이클 2회짜리 학생
    const s = ST('A', '가학생', { firstDate: '2026-11-02', lastDate: '2026-11-02', schedule: plan1(1, 1) });
    const today = '2026-12-16'; // 수요일 (그 주 월요일 = 12-14)
    const mk = (id, d, g) => L(id, d, g, { studentId: 'A' });
    const base = [mk('a1', '2026-11-04', 'master'), mk('a2', '2026-11-05', 'vocal')];

    const todayStart = buildBriefing({ today, students: [s], schedules: [...base, mk('a3', today, 'master')] });
    eq('오늘이 사이클 시작 → 오늘', sec(todayStart, 'reregister'), '· 오늘 가학생');

    const weekStart = buildBriefing({ today, students: [s], schedules: [...base, mk('a3', '2026-12-15', 'master')] });
    eq('이번주 월~일 안이면 이번주', sec(weekStart, 'reregister'), '· 이번주 가학생(12/15)');

    const lastWeek = buildBriefing({ today, students: [s], schedules: [...base, mk('a3', '2026-12-10', 'master')] });
    eq('지난주 시작은 안 뜬다', sec(lastWeek, 'reregister'), '· 없음');

    for (const flag of ['isMonthly', 'isArtist']) {
        const b = buildBriefing({
            today,
            students: [{ ...s, [flag]: true }],
            schedules: [...base, mk('a3', today, 'master')],
        });
        eq(`${flag} 학생은 재등록에서 뺀다`, sec(b, 'reregister'), '· 없음');
    }
    const ended = buildBriefing({
        today,
        students: [{ ...s, isActive: false }],
        schedules: [...base, mk('a3', today, 'master')],
    });
    eq('종료 학생은 뺀다', sec(ended, 'reregister'), '· 없음');
}

// ── 4. '곧 재등록' — 결제 경과일 ──────────────────────────────────
{
    const today = '2026-12-16';
    const s = ST('A', '가학생', { firstDate: '2026-01-01', lastDate: '2026-01-01' });
    const at = (nth) => {
        // 결제일 + nth일 = 오늘 이 되도록 거꾸로 잡는다
        const d = new Date(`${today}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() - nth);
        return d.toISOString().slice(0, 10);
    };
    const run = (nth) =>
        sec(
            buildBriefing({
                today,
                students: [s],
                schedules: [],
                payments: [{ studentId: 'A', paymentDate: at(nth) }],
            }),
            'reregister',
        );
    eq('24일째 — 아직 안 알림', run(24), '· 없음');
    eq('25일째 — 알림 시작', run(25), '· 곧 가학생 25일째');
    eq('28일째 — 마지막', run(28), '· 곧 가학생 28일째');
    eq('29일째 — 지나면 안 알림', run(29), '· 없음');
    eq('범위 설정값', [BRIEFING_CONFIG.SOON_FROM, BRIEFING_CONFIG.SOON_TO], [25, 28]);

    // 결제가 여러 건이면 가장 최근 결제일 기준
    const multi = buildBriefing({
        today,
        students: [s],
        schedules: [],
        payments: [
            { studentId: 'A', paymentDate: at(200) },
            { studentId: 'A', paymentDate: at(26) },
        ],
    });
    eq('최근 결제일 기준', sec(multi, 'reregister'), '· 곧 가학생 26일째');

    // 날짜가 '2026.11.20' 처럼 점으로 저장된 옛 결제도 읽는다
    const dotted = buildBriefing({
        today,
        students: [s],
        schedules: [],
        payments: [{ studentId: 'A', paymentDate: at(27).replace(/-/g, '.') }],
    });
    eq("'.' 로 저장된 옛 결제일도 인식", sec(dotted, 'reregister'), '· 곧 가학생 27일째');
}

// ── 5. 할일 ─────────────────────────────────────────────────────
{
    const today = '2026-12-16';
    const todos = [
        { text: '세무사 연락', targetDate: today, isCompleted: false },
        { text: '끝난 일', targetDate: today, isCompleted: true },
        { text: '다른 날', targetDate: '2026-12-17', isCompleted: false },
        { text: '날짜 없음', targetDate: '', isCompleted: false },
    ];
    const b = buildBriefing({ today, students: [], schedules: [], todos });
    eq('오늘 것만, 완료는 뺀다', sec(b, 'todos'), '· 세무사 연락');
    eq('할일 수', b.counts.todos, 1);
}

// ── 6. 점검 ─────────────────────────────────────────────────────
{
    const today = '2026-12-16'; // 주: 12-14 ~ 12-20, 다음주 ~12-27
    const base = { students: [], schedules: [], payments: [], todos: [] };

    // (a) 같은 칸에 2건
    const dup = buildBriefing({
        ...base,
        today,
        students: [ST('A', '가학생'), ST('B', '나학생')],
        schedules: [
            L('d1', '2026-12-18', 'vocal', { time: '19:00', status: '' }),
            L('d2', '2026-12-18', 'vocal', { time: '19:00', status: '', studentId: 'B', studentName: '나학생' }),
        ],
    });
    eq('겹친 수업', sec(dup, 'warnings'), '· 겹친 수업 12/18 19:00 발성 2건');

    // (b) 하프 짝없음 — 마·보를 **따로** 본다
    const halfS = ST('A', '가학생', { firstDate: '2026-12-01' });
    const one = buildBriefing({
        ...base,
        today,
        students: [halfS],
        schedules: [L('h1', '2026-12-18', 'vocal', { status: '', vocalType: 'half' })],
    });
    eq('하프 1개 → 짝없음', sec(one, 'warnings'), '· 하프 짝없음 가학생');
    const two = buildBriefing({
        ...base,
        today,
        students: [halfS],
        schedules: [
            L('h1', '2026-12-18', 'vocal', { status: '', vocalType: 'half' }),
            L('h2', '2026-12-24', 'vocal', { status: '', vocalType: 'half' }),
        ],
    });
    eq('다른 주라도 짝이 맞으면 조용', sec(two, 'warnings'), '· 없음');
    const mixed = buildBriefing({
        ...base,
        today,
        students: [halfS],
        schedules: [
            L('h1', '2026-12-18', 'vocal', { status: '', vocalType: 'half' }),
            L('h2', '2026-12-19', 'master', { status: '', masterType: 'half' }),
        ],
    });
    eq('마 0.5 + 보 0.5 는 짝이 아니다', sec(mixed, 'warnings'), '· 하프 짝없음 가학생');

    // (d) 보강 날짜 미정
    const resched = buildBriefing({
        ...base,
        today,
        students: [ST('A', '가학생')],
        schedules: [L('r1', '2026-12-17', 'vocal', { status: 'reschedule' })],
    });
    eq('보강날짜 미정', sec(resched, 'warnings'), '· 보강날짜 미정 12/17 가학생');

    // (e) 이름 불일치
    const nameOff = buildBriefing({
        ...base,
        today,
        students: [ST('A', '가학생')],
        schedules: [L('n1', '2026-12-17', 'vocal', { status: '', studentName: '가학생 (2)' })],
    });
    eq('이름 불일치', sec(nameOff, 'warnings'), '· 이름 불일치 12/17 가학생 (2)→가학생');

    // (c) 사이클 도중 설정 변경 — 판정은 cycleAmount.js 의 changedMidCycle 그대로
    // 12-14 수업(완료) ~ 12-18 수업(예정) 사이인 12-16 에 설정이 바뀌었다 → 진행 중 사이클 도중 변경
    const histS = ST('A', '가학생', {
        firstDate: '2026-12-01',
        lastDate: '2026-12-01',
        schedule: plan1(2, 0),
        scheduleHistory: [
            { from: '2026-12-01', schedule: plan1(4, 0) },
            { from: '2026-12-16', schedule: plan1(2, 0) },
        ],
    });
    const mid = buildBriefing({
        ...base,
        today,
        students: [histS],
        schedules: [
            L('c1', '2026-12-14', 'master', { status: 'completed' }),
            L('c2', '2026-12-18', 'master', { status: '' }),
        ],
    });
    ok('사이클중 설정변경을 알린다', sec(mid, 'warnings').includes('사이클중 설정변경 가학생'));

    // 범위 밖(다다음주)은 안 본다
    const far = buildBriefing({
        ...base,
        today,
        students: [ST('A', '가학생'), ST('B', '나학생')],
        schedules: [
            L('f1', '2026-12-30', 'vocal', { time: '19:00', status: '' }),
            L('f2', '2026-12-30', 'vocal', { time: '19:00', status: '', studentId: 'B' }),
        ],
    });
    eq('이번주·다음주 밖은 안 본다', sec(far, 'warnings'), '· 없음');
}

// ── 7. 카카오 분할 ───────────────────────────────────────────────
{
    const LIMIT = BRIEFING_CONFIG.KAKAO_TEXT_LIMIT;
    eq('카카오 상한은 200자', LIMIT, 200);

    const short = splitMessages('짧은 브리핑');
    eq('짧으면 1건 · 번호 없음', short, ['짧은 브리핑']);

    const long = Array.from({ length: 40 }, (_, i) => `· ${i} 열두글자짜리줄입니다`).join('\n');
    const parts = splitMessages(long);
    ok('길면 여러 건', parts.length > 1);
    ok('모든 건이 200자 이하', parts.every((p) => p.length <= LIMIT));
    ok('번호가 붙는다', parts[0].startsWith(`(1/${parts.length})\n`));
    // 줄이 쪼개지지 않고 그대로 살아 있어야 한다
    const restored = parts.map((p) => p.replace(/^\(\d+\/\d+\)\n/, '')).join('\n');
    eq('합치면 원문 그대로', restored, long);

    const oneLongLine = 'ㄱ'.repeat(500);
    const hard = splitMessages(oneLongLine);
    ok('한 줄이 통째로 길어도 200자 이하로 쪼갠다', hard.every((p) => p.length <= LIMIT));
    eq('쪼갠 조각을 합치면 원문', hard.map((p) => p.replace(/^\(\d+\/\d+\)\n/, '')).join(''), oneLongLine);

    // 개인일정이 잔뜩 있는 날도 한 건이 200자를 안 넘는다 (한 줄이 길면 그 줄만 쪼갠다)
    const busy = buildBriefing({
        today: '2026-12-16',
        students: [],
        schedules: Array.from({ length: 14 }, (_, i) => ({
            id: `pp${i}`,
            date: '2026-12-16',
            time: `${13 + (i % 12)}:${i % 2 ? '30' : '00'}`,
            category: '기타',
            memo: `꽤긴개인일정이름${i}`,
            gridType: i % 2 ? 'vocal' : 'master',
        })),
    });
    const busyMsgs = splitMessages(busy.text);
    eq('개인일정 14건이 모두 들어간다', busy.counts.personal, 14);
    ok('개인일정이 많아도 모든 건이 200자 이하', busyMsgs.every((m) => m.length <= LIMIT));
    ok('개인일정이 많으면 여러 건으로 나뉜다', busyMsgs.length > 1);

    const huge = Array.from({ length: 400 }, (_, i) => `· ${i} 아주아주 긴 브리핑 줄입니다`).join('\n');
    const capped = splitMessages(huge);
    eq('메시지 수 상한', capped.length, BRIEFING_CONFIG.MAX_MESSAGES);
    ok('잘렸으면 알려준다', capped[capped.length - 1].includes('이하 생략'));
    ok('상한에 걸려도 200자 이하', capped.every((p) => p.length <= LIMIT));
}

// ── 8. 전체 한 바퀴 ──────────────────────────────────────────────
{
    const today = '2026-12-16';
    const b = buildBriefing({
        today,
        students: [ST('A', '가학생')],
        schedules: [L('z1', today, 'vocal', { status: '' })],
        payments: [],
        todos: [],
    });
    ok('제목에 날짜·요일', b.text.startsWith('🎤 12/16(수) 아침 브리핑'));
    eq('섹션 네 덩어리', b.sections.map((s) => s.key), ['lessons', 'reregister', 'todos', 'warnings']);
    ok('본문이 200자 안쪽이면 한 건', splitMessages(b.text).length === 1);
}

// ── 9. 카카오 요청 모양 · 토큰 갱신 (가짜 fetch — 진짜로 보내지 않는다) ──
{
    // 아주 작은 가짜 Firestore 문서
    const fakeDoc = (data) => {
        const store = { ...data };
        return {
            calls: [],
            get: async () => ({ exists: Object.keys(store).length > 0, data: () => ({ ...store }) }),
            set: async (patch) => Object.assign(store, patch),
            peek: () => ({ ...store }),
        };
    };
    const fakeDb = (doc) => ({ doc: () => doc });

    process.env.VT_KAKAO_REST_API_KEY = 'KEY123';
    process.env.VT_KAKAO_CLIENT_SECRET = 'SECRET123';
    const NOW = 1_700_000_000_000;

    // (1) 리프레시 토큰만 있을 때 — 갱신하고, 새 리프레시 토큰이 **없으면** 쓰던 걸 유지
    {
        const doc = fakeDoc({ refreshToken: 'OLD_REFRESH' });
        let seen = null;
        const fetchImpl = async (url, opt) => {
            seen = { url, body: Object.fromEntries(new URLSearchParams(opt.body)) };
            return { ok: true, status: 200, json: async () => ({ access_token: 'ACC1', expires_in: 43199 }) };
        };
        const r = await ensureAccessToken(fakeDb(doc), { fetchImpl, now: NOW });
        eq('토큰 갱신 주소', seen.url, 'https://kauth.kakao.com/oauth/token');
        eq('갱신 요청 본문', seen.body, {
            grant_type: 'refresh_token',
            client_id: 'KEY123',
            refresh_token: 'OLD_REFRESH',
            client_secret: 'SECRET123',
        });
        eq('액세스 토큰을 받았다', [r.accessToken, r.refreshed, r.rotated], ['ACC1', true, false]);
        eq('리프레시 토큰은 그대로', doc.peek().refreshToken, 'OLD_REFRESH');
        ok('만료시각을 저장한다', doc.peek().accessTokenExpiresAt === NOW + 43199 * 1000);
    }

    // (2) 카카오가 새 리프레시 토큰을 줄 때만 갈아끼운다 (만료 1개월 미만일 때만 온다)
    {
        const doc = fakeDoc({ refreshToken: 'OLD_REFRESH' });
        const fetchImpl = async () => ({
            ok: true,
            status: 200,
            json: async () => ({ access_token: 'ACC2', expires_in: 100, refresh_token: 'NEW_REFRESH', refresh_token_expires_in: 5184000 }),
        });
        const r = await ensureAccessToken(fakeDb(doc), { fetchImpl, now: NOW });
        eq('새 리프레시 토큰으로 교체', [doc.peek().refreshToken, r.rotated], ['NEW_REFRESH', true]);
    }

    // (3) 아직 안 만료된 액세스 토큰은 재사용 — 네트워크를 안 탄다
    {
        const doc = fakeDoc({ refreshToken: 'R', accessToken: 'STILL_OK', accessTokenExpiresAt: NOW + 60 * 60 * 1000 });
        let called = false;
        const r = await ensureAccessToken(fakeDb(doc), { fetchImpl: async () => { called = true; }, now: NOW });
        eq('유효한 토큰 재사용', [r.accessToken, r.refreshed, called], ['STILL_OK', false, false]);
    }

    // (4) 만료 직전(5분 이내)이면 미리 갱신한다
    {
        const doc = fakeDoc({ refreshToken: 'R', accessToken: 'ALMOST', accessTokenExpiresAt: NOW + 60 * 1000 });
        const r = await ensureAccessToken(fakeDb(doc), {
            fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ access_token: 'FRESH', expires_in: 100 }) }),
            now: NOW,
        });
        eq('만료 직전이면 미리 갱신', r.accessToken, 'FRESH');
    }

    // (5) 발송 요청 모양 — 공식 문서의 엔드포인트·헤더·본문
    {
        let seen = null;
        const fetchImpl = async (url, opt) => {
            seen = { url, opt };
            return { ok: true, status: 200, json: async () => ({ result_code: 0 }) };
        };
        await sendMemoText('ACC', '안녕하세요', { linkUrl: 'https://vt-schedule.netlify.app', fetchImpl });
        eq('나에게 보내기 주소', seen.url, 'https://kapi.kakao.com/v2/api/talk/memo/default/send');
        eq('Authorization 헤더', seen.opt.headers.Authorization, 'Bearer ACC');
        eq('Content-Type 헤더', seen.opt.headers['Content-Type'], 'application/x-www-form-urlencoded;charset=utf-8');
        const form = Object.fromEntries(new URLSearchParams(seen.opt.body));
        const obj = JSON.parse(form.template_object);
        eq('텍스트 템플릿 모양', [obj.object_type, obj.text, obj.link.web_url], ['text', '안녕하세요', 'https://vt-schedule.netlify.app']);
    }

    // (6) 실패는 조용히 넘어가지 않는다
    {
        let threw = false;
        try {
            await sendMemoText('BAD', 'x', {
                fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ code: -401, msg: 'bad token' }) }),
            });
        } catch {
            threw = true;
        }
        ok('발송 실패는 오류로 올린다', threw);
    }

    // (7) 여러 건은 순서대로
    {
        const order = [];
        const sent = await sendAll('ACC', ['하나', '둘', '셋'], {
            fetchImpl: async (u, o) => {
                order.push(JSON.parse(Object.fromEntries(new URLSearchParams(o.body)).template_object).text);
                return { ok: true, status: 200, json: async () => ({ result_code: 0 }) };
            },
        });
        eq('보낸 순서가 유지된다', [sent, order], [3, ['하나', '둘', '셋']]);
    }
}

console.log(`\n합계 ${pass + fail}건 — 통과 ${pass} / 실패 ${fail}`);
process.exit(fail ? 1 : 0);
