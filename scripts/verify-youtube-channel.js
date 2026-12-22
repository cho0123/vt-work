// 유튜브 채널 지정 검증. DB 를 쓰지 않는 순수 함수 검증이라 마음껏 돌려도 된다.
//   npm run verify-youtube-channel
//
// 확인하는 것
//   1) channelId 가 없는 **기존 내역은 기본 채널**로 본다 (기존 문서를 안 고치는 근거).
//   2) 목록·합계가 선택한 채널 기준으로 걸린다. '전체' 면 전부.
//   3) 채널별 합계 = 수입($)·지출(₩) 따로. 둘을 빼서 순수익을 내지 않는다.
//   4) 채널별 합계를 전부 더하면 **전체 합계와 같다**(= 상단 카드 금액과 어긋나지 않는다).
//   5) 기본 채널은 지우거나 숨길 수 없고, 내역이 있는 채널도 못 지운다.
//   6) 정렬·순서 바꾸기·선택지(숨긴 채널 제외).
import {
    DEFAULT_CHANNEL_ID, DEFAULT_CHANNEL_NAME, channelIdOf, isDefaultChannel,
    sortChannels, visibleChannels, channelNameOf, filterByChannel, channelSummaries,
    channelInUse, nextChannelOrder, reorderChannels,
} from '../src/domain/youtubeChannels.js';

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

const CH = [
    { id: DEFAULT_CHANNEL_ID, name: '기본 채널', order: 0, hidden: false },
    { id: 'c2', name: '보튜 채널', order: 1, hidden: false },
    { id: 'c3', name: '옛 채널', order: 2, hidden: true },
];

const T = (id, type, amount, channelId) => {
    const t = { id, division: 'youtube', date: '2026-04', type, amount };
    if (channelId !== undefined) t.channelId = channelId;
    return t;
};

// 옛 내역 2건(channelId 없음) + 기본 채널 1건 + c2 2건 + 숨긴 c3 1건
const LIST = [
    T('t1', 'income', 100),              // channelId 없음 → 기본 채널
    T('t2', 'expense', 5000),            // channelId 없음 → 기본 채널
    T('t3', 'income', 50, DEFAULT_CHANNEL_ID),
    T('t4', 'income', 200, 'c2'),
    T('t5', 'expense', 30000, 'c2'),
    T('t6', 'income', 7, 'c3'),
];

// ── 1) channelId 없음 = 기본 채널
eq('옛 내역(channelId 없음) → 기본 채널', channelIdOf(T('x', 'income', 1)), DEFAULT_CHANNEL_ID);
eq('빈 문자열도 기본 채널', channelIdOf({ channelId: '' }), DEFAULT_CHANNEL_ID);
eq('지정된 채널은 그대로', channelIdOf({ channelId: 'c2' }), 'c2');
eq('기본 채널 판정(문서)', isDefaultChannel(CH[0]), true);
eq('기본 채널 판정(id)', isDefaultChannel('c2'), false);

// ── 2) 채널 필터
eq("'전체' 는 전부", filterByChannel(LIST, 'all').map((t) => t.id), ['t1', 't2', 't3', 't4', 't5', 't6']);
eq('기본 채널 = 옛 내역 + 지정분', filterByChannel(LIST, DEFAULT_CHANNEL_ID).map((t) => t.id), ['t1', 't2', 't3']);
eq('c2 만', filterByChannel(LIST, 'c2').map((t) => t.id), ['t4', 't5']);
eq('없는 채널이면 0건', filterByChannel(LIST, 'nope').map((t) => t.id), []);

// ── 3) 채널별 합계 (수입 $ / 지출 ₩ 따로)
const sums = channelSummaries(LIST, CH);
eq('채널별 합계',
    sums.map((s) => [s.name, s.income, s.expense, s.count]),
    [['기본 채널', 150, 5000, 3], ['보튜 채널', 200, 30000, 2], ['옛 채널', 7, 0, 1]]);
eq('합계 줄에 순수익 필드를 안 만든다', Object.keys(sums[0]).sort(), ['count', 'expense', 'id', 'income', 'name']);
// 내역이 없어도 숨기지 않은 채널은 0 으로 줄을 만든다
eq('내역 0건인 채널도 줄이 생긴다',
    channelSummaries([], CH).map((s) => [s.name, s.income, s.expense, s.count]),
    [['기본 채널', 0, 0, 0], ['보튜 채널', 0, 0, 0]]);

// ── 4) 채널별 합계의 총합 = 전체 합계 (상단 카드와 어긋나면 안 된다)
const whole = {
    income: LIST.filter((t) => t.type === 'income').reduce((a, c) => a + c.amount, 0),
    expense: LIST.filter((t) => t.type === 'expense').reduce((a, c) => a + c.amount, 0),
};
eq('채널별 수입 합 = 전체 수입', sums.reduce((a, s) => a + s.income, 0), whole.income);
eq('채널별 지출 합 = 전체 지출', sums.reduce((a, s) => a + s.expense, 0), whole.expense);
eq('건수 합 = 전체 건수', sums.reduce((a, s) => a + s.count, 0), LIST.length);

// ── 5) 지우기 가능 여부
eq('기본 채널은 내역이 있다', channelInUse(LIST, DEFAULT_CHANNEL_ID), true);
eq('c2 는 내역이 있다', channelInUse(LIST, 'c2'), true);
eq('안 쓰는 채널은 지울 수 있다', channelInUse(LIST, 'c9'), false);
eq('옛 내역만 있어도 기본 채널은 쓰는 중', channelInUse([T('z', 'income', 1)], DEFAULT_CHANNEL_ID), true);

// ── 6) 정렬·선택지·순서
eq('order 순 정렬', sortChannels([CH[2], CH[0], CH[1]]).map((c) => c.id), [DEFAULT_CHANNEL_ID, 'c2', 'c3']);
eq('order 같으면 만든 순',
    sortChannels([{ id: 'b', order: 1, createdAt: '2026-02' }, { id: 'a', order: 1, createdAt: '2026-01' }]).map((c) => c.id),
    ['a', 'b']);
eq('선택지는 숨긴 채널 제외', visibleChannels(CH).map((c) => c.id), [DEFAULT_CHANNEL_ID, 'c2']);
eq('기본 채널은 hidden 이어도 선택지에 남는다',
    visibleChannels([{ id: DEFAULT_CHANNEL_ID, name: '기본', order: 0, hidden: true }]).map((c) => c.id),
    [DEFAULT_CHANNEL_ID]);
eq('이름 찾기', channelNameOf(CH, 'c2'), '보튜 채널');
eq('channelId 없으면 기본 채널 이름', channelNameOf(CH, undefined), '기본 채널');
eq('목록에 기본 채널이 아직 없어도 이름이 나온다', channelNameOf([], undefined), DEFAULT_CHANNEL_NAME);
eq('지워진 채널을 가리키면', channelNameOf(CH, 'gone'), '(삭제된 채널)');
eq('새 채널 order', nextChannelOrder(CH), 3);
eq('채널이 없으면 order 1', nextChannelOrder([]), 1);
eq('c2 위로', reorderChannels(CH, 'c2', 'up'), [{ id: 'c2', order: 0 }, { id: DEFAULT_CHANNEL_ID, order: 1 }]);
eq('c2 아래로', reorderChannels(CH, 'c2', 'down'), [{ id: 'c2', order: 2 }, { id: 'c3', order: 1 }]);
eq('맨 위에서 위로는 변화 없음', reorderChannels(CH, DEFAULT_CHANNEL_ID, 'up'), []);
eq('맨 아래에서 아래로는 변화 없음', reorderChannels(CH, 'c3', 'down'), []);

console.log(`\n${pass}/${pass + fail} 통과` + (fail ? ` — ${fail}건 실패` : ''));
process.exit(fail ? 1 : 0);
