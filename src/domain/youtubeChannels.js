// 유튜브 채널 — 규칙을 한 곳에 모은 순수 함수.
//
// 저장 구조 (새 컬렉션, 기존 데이터와 겹치지 않음):
//   youtubeChannels/{id} = { uid, name, order, hidden, createdAt }
//
// ⚠️ **channelId 가 없는 내역은 '기본 채널'로 본다.**
//    채널 기능을 넣기 전에 등록한 유튜브 내역에는 channelId 가 없다.
//    기존 문서를 일괄 수정하지 않고, 읽을 때 기본 채널로 간주한다.
//    그래서 기본 채널 문서는 **고정 문서 ID `default`** 를 쓴다
//    (site_settings/* · mgmtSettings/votiz_category_map 과 같은 방식).
//
// 기본 채널은 지우거나 숨길 수 없다 — 옛 내역이 돌아갈 곳이 없어지기 때문이다.

export const DEFAULT_CHANNEL_ID = 'default';
export const DEFAULT_CHANNEL_NAME = '기본 채널';

/** 그 내역이 속한 채널. channelId 가 없으면 기본 채널. */
export function channelIdOf(item) {
    const id = item && item.channelId;
    return id ? String(id) : DEFAULT_CHANNEL_ID;
}

/** 기본 채널인가 (지우기·숨기기 금지 대상). */
export function isDefaultChannel(channel) {
    const id = typeof channel === 'string' ? channel : channel && channel.id;
    return id === DEFAULT_CHANNEL_ID;
}

/** 화면에 쓰는 순서: order → 만든 순 → 이름. 기본 채널은 order 0 이라 맨 앞. */
export function sortChannels(channels) {
    return [...(channels || [])].sort((a, b) => {
        const oa = Number(a.order ?? 0);
        const ob = Number(b.order ?? 0);
        if (oa !== ob) return oa - ob;
        const ca = String(a.createdAt || '');
        const cb = String(b.createdAt || '');
        if (ca !== cb) return ca.localeCompare(cb);
        return String(a.name || '').localeCompare(String(b.name || ''));
    });
}

/** 숨기지 않은 채널만 (입력칸 선택지용). 기본 채널은 숨길 수 없으므로 항상 들어간다. */
export function visibleChannels(channels) {
    return sortChannels(channels).filter((c) => isDefaultChannel(c) || !c.hidden);
}

/** 화면에 쓸 채널 이름. 못 찾으면 기본 채널 이름, 그마저 없으면 '(삭제된 채널)'. */
export function channelNameOf(channels, id) {
    const key = id ? String(id) : DEFAULT_CHANNEL_ID;
    const found = (channels || []).find((c) => c.id === key);
    if (found) return found.name || DEFAULT_CHANNEL_NAME;
    if (key === DEFAULT_CHANNEL_ID) return DEFAULT_CHANNEL_NAME;
    return '(삭제된 채널)';
}

/** 그 채널의 내역만. 'all' 이면 전부. */
export function filterByChannel(list, channelId) {
    if (!channelId || channelId === 'all') return list || [];
    return (list || []).filter((t) => channelIdOf(t) === String(channelId));
}

/**
 * 채널별 수입·지출 합계.
 * ⚠️ 유튜브는 **수입이 달러($) · 지출이 원화(₩)** 라 둘을 빼서 '순수익' 을 내지 않는다
 *    (환율을 임의로 정하면 틀린 숫자가 된다 — 기존 화면도 두 줄로 따로 보여준다).
 * 내역이 하나도 없는 채널도 0 으로 줄을 만든다(숨긴 채널은 내역이 있을 때만).
 */
export function channelSummaries(list, channels) {
    const rows = new Map();
    const push = (id, name) => {
        if (!rows.has(id)) rows.set(id, { id, name, income: 0, expense: 0, count: 0 });
        return rows.get(id);
    };

    sortChannels(channels).forEach((c) => {
        if (isDefaultChannel(c) || !c.hidden) push(c.id, c.name || DEFAULT_CHANNEL_NAME);
    });

    (list || []).forEach((t) => {
        const id = channelIdOf(t);
        const row = push(id, channelNameOf(channels, id));
        const amount = Number(t.amount || 0);
        if (t.type === 'income') row.income += amount;
        else row.expense += amount;
        row.count += 1;
    });

    const order = sortChannels(channels).map((c) => c.id);
    return [...rows.values()].sort((a, b) => {
        const ia = order.indexOf(a.id);
        const ib = order.indexOf(b.id);
        if (ia !== ib) return (ia < 0 ? 9999 : ia) - (ib < 0 ? 9999 : ib);
        return String(a.name).localeCompare(String(b.name));
    });
}

/** 그 채널을 쓰는 내역이 하나라도 있나 (삭제 가능 여부). */
export function channelInUse(list, channelId) {
    return (list || []).some((t) => channelIdOf(t) === String(channelId));
}

/** 새 채널의 order — 지금 가장 큰 order + 1. */
export function nextChannelOrder(channels) {
    const max = (channels || []).reduce((m, c) => Math.max(m, Number(c.order ?? 0)), 0);
    return max + 1;
}

/** ▲▼ 로 자리를 바꾼 뒤의 `{ id, order }` 목록. 바뀐 두 줄만 돌려준다. */
export function reorderChannels(channels, id, dir) {
    const sorted = sortChannels(channels);
    const i = sorted.findIndex((c) => c.id === id);
    const j = i + (dir === 'up' ? -1 : 1);
    if (i < 0 || j < 0 || j >= sorted.length) return [];
    return [
        { id: sorted[i].id, order: j },
        { id: sorted[j].id, order: i },
    ];
}
