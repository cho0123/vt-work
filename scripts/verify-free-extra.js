// 무료 진행(차감 없음) 추가수업 검증. DB 를 쓰지 않는 순수 함수 검증이라 마음껏 돌려도 된다.
//   npm run verify-free-extra
//
// 확인하는 것
//   1) 필드가 없는 기존 일정은 '무료 아님' (기존 데이터 호환).
//   2) 무료 수업은 회차(R1,R2…)·사이클 묶기·재등록 시점·사이클 금액에 안 들어간다.
//   3) 무료 수업을 끼워 넣어도 다른 수업의 회차·금액이 그대로다(= 차감이 안 된다).
//   4) 아티스트 누적 count 증감 — 체크박스를 켜거나 꺼도 중복 차감/누락이 없다.
//   5) 강사 노임 계산 규칙은 무료 여부와 무관하다(무료도 지급).
import { getRotationInfo, findRotationStarts, computeRequirement, splitByType } from '../src/domain/rotation.js';
import { cycleAmountsOf } from '../src/domain/cycleAmount.js';
import { isFreeExtra, countsForArtist, artistCountDelta } from '../src/domain/freeExtra.js';

let pass = 0;
let fail = 0;
const eq = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (ok) pass += 1;
    else fail += 1;
    console.log(
        `${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n        기대 ${JSON.stringify(want)}\n        실제 ${JSON.stringify(got)}`}`
    );
};

const weeks = (m, v, v30 = 0) => [1, 2, 3, 4].map(() => ({ master: String(m), vocal: String(v), vocal30: String(v30) }));
const L = (id, date, grid, extra = {}) => ({
    id, date, time: '20:00', studentId: 'S', category: '레슨', status: 'completed', gridType: grid, ...extra,
});
const student = {
    id: 'S', name: '무료테스트', firstDate: '2026-01-01',
    rates: { master: '125000', vocal: '125000' }, schedule: weeks(1, 0), // 주1회 × 4주 = 사이클 4회
};
const labels = (list) => list.map((s) => `${s.date} ${getRotationInfo(list, s.id, student, { withSubIndex: true }).label}`);
const amounts = (list) => [...cycleAmountsOf(list, student)].sort().map(([d, v]) => `${d}:${v.amount}`);
const starts = (list) => {
    const { reqM, reqV } = computeRequirement(student);
    return [...findRotationStarts(list, { reqM, reqV, anchorDate: '2026-01-01', student })].sort();
};

// ── 1. 판정 (기존 데이터 호환) ────────────────────────────────────────────
eq('필드 없음 → 무료 아님', isFreeExtra({ id: 'a' }), false);
eq('false → 무료 아님', isFreeExtra({ isFreeExtra: false }), false);
eq('true → 무료', isFreeExtra({ isFreeExtra: true }), true);
eq('문자열 "true" → 무료 아님(=== true 로만 본다)', isFreeExtra({ isFreeExtra: 'true' }), false);
eq('null 안전', isFreeExtra(null), false);

// ── 2. 회차·재등록·금액에서 빠진다 ────────────────────────────────────────
const base = [
    L('m1', '2026-01-05', 'master'),
    L('m2', '2026-01-12', 'master'),
    L('m3', '2026-01-19', 'master'),
    L('m4', '2026-01-26', 'master'),
    L('m5', '2026-02-02', 'master'),
];
const wantLabels = ['2026-01-05 R1-1', '2026-01-12 R1-2', '2026-01-19 R1-3', '2026-01-26 R1-4', '2026-02-02 R2-1'];
eq('기준: 무료 없음', labels(base), wantLabels);
eq('기준: 사이클 금액', amounts(base), ['2026-01-05:500000', '2026-02-02:500000']);
// 앵커(2026-01-01) 뒤 첫 수업도 새 사이클의 시작이라 함께 나온다 — 엔진 기존 동작.
eq('기준: 재등록 시점', starts(base), ['2026-01-05', '2026-02-02']);

// 3번째와 4번째 사이에 무료 수업 1건을 끼운다 → 아무것도 달라지지 않아야 한다.
const withFree = [
    ...base.slice(0, 3),
    L('free1', '2026-01-21', 'master', { memo: '추가수업', isFreeExtra: true }),
    ...base.slice(3),
];
eq('무료를 끼워도 회차 그대로', labels(withFree).filter((x) => !x.startsWith('2026-01-21')), wantLabels);
eq('무료 수업 자신은 회차 없음', getRotationInfo(withFree, 'free1', student).index, -1);
eq('무료를 끼워도 사이클 금액 그대로', amounts(withFree), ['2026-01-05:500000', '2026-02-02:500000']);
eq('무료를 끼워도 재등록 시점 그대로', starts(withFree), ['2026-01-05', '2026-02-02']);
eq('splitByType 이 무료를 걸러낸다', splitByType(withFree).mScheds.map((s) => s.id), ['m1', 'm2', 'm3', 'm4', 'm5']);

// 무료만 4건이면 사이클이 한 바퀴도 안 돈다(= 차감 0).
const onlyFree = [1, 2, 3, 4].map((i) => L(`f${i}`, `2026-03-0${i}`, 'master', { isFreeExtra: true }));
eq('무료만 있으면 회차 없음', labels(onlyFree), ['2026-03-01 ', '2026-03-02 ', '2026-03-03 ', '2026-03-04 ']);
eq('무료만 있으면 사이클 금액 없음', amounts(onlyFree), []);
eq('무료만 있으면 재등록 없음', starts(onlyFree), []);

// 보컬 하프도 같다(0.5 가중치가 새지 않는지).
const vHalf = [
    L('v1', '2026-01-05', 'vocal', { vocalType: 'half' }),
    L('vf', '2026-01-06', 'vocal', { vocalType: 'half', isFreeExtra: true }),
    L('v2', '2026-01-07', 'vocal', { vocalType: 'half' }),
];
eq('하프 무료는 가중치에서도 빠진다', splitByType(vHalf).vScheds.reduce((a, s) => a + s._weight, 0), 1);

// ── 3. 아티스트 누적 count (체크박스 on/off 전환) ──────────────────────────
eq('완료 + 무료아님 → count 대상', countsForArtist('completed', false), true);
eq('완료 + 무료 → count 대상 아님', countsForArtist('completed', true), false);
eq('예정 → count 대상 아님', countsForArtist('', false), false);

const d = (ps, pf, ns, nf) => artistCountDelta({ status: ps, free: pf }, { status: ns, free: nf });
eq('신규 완료(유료)', d('', false, 'completed', false), 1);
eq('신규 완료(무료) → 0', d('', false, 'completed', true), 0);
eq('완료 상태에서 무료 켜기 → -1 (복원)', d('completed', false, 'completed', true), -1);
eq('완료 상태에서 무료 끄기 → +1 (차감)', d('completed', true, 'completed', false), 1);
eq('무료 완료를 그대로 다시 저장 → 0 (중복 없음)', d('completed', true, 'completed', true), 0);
eq('유료 완료를 그대로 다시 저장 → 0 (중복 없음)', d('completed', false, 'completed', false), 0);
eq('무료 완료 → 완료 해제 → 0', d('completed', true, '', true), 0);
eq('유료 완료 → 완료 해제 → -1', d('completed', false, '', false), -1);
eq('무료 예정 → 유료 완료 → +1', d('', true, 'completed', false), 1);
eq('무료 완료 → 유료 예정 → 0', d('completed', true, '', false), 0);
// 같은 값으로 10번 저장해도 합이 1을 넘지 않는다.
{
    let total = 0;
    let prev = { status: '', free: false };
    for (let i = 0; i < 10; i++) {
        const next = { status: 'completed', free: false };
        total += artistCountDelta(prev, next);
        prev = next;
    }
    eq('같은 값 10번 저장해도 합계 1', total, 1);
}

// ── 4. 강사 노임은 무료 여부와 무관 ───────────────────────────────────────
// SettlementTab 의 금액 규칙(1시간 30,000 / 30분 15,000)을 그대로 재현해 무료도 포함되는지 본다.
{
    const wage = (list) =>
        list
            .filter((s) => s.gridType === 'vocal' && s.status === 'completed' && s.isVocalProgress)
            .reduce((a, s) => a + (s.vocalType === '30' ? 15000 : 30000), 0);
    const evs = [
        L('w1', '2026-05-01', 'vocal', { isVocalProgress: true, vocalType: '60' }),
        L('w2', '2026-05-02', 'vocal', { isVocalProgress: true, vocalType: '30' }),
        L('w3', '2026-05-03', 'vocal', { isVocalProgress: true, vocalType: '60', isFreeExtra: true }),
    ];
    eq('무료 수업도 노임에 들어간다', wage(evs), 75000);
    eq('무료 건수', evs.filter(isFreeExtra).length, 1);
}

console.log(`\n합계 ${pass + fail}건 — 통과 ${pass} / 실패 ${fail}`);
process.exit(fail ? 1 : 0);
