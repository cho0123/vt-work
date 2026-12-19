// 카카오톡 '나에게 보내기'.
//
// 공식 문서(2026-12 확인):
//   · 보내기   POST https://kapi.kakao.com/v2/api/talk/memo/default/send
//              헤더 Authorization: Bearer {액세스토큰}
//                   Content-Type: application/x-www-form-urlencoded;charset=utf-8
//              본문 template_object = {"object_type":"text","text":"...","link":{...}}
//              → 텍스트 템플릿의 text 는 **최대 200자**. 그래서 나눠 보낸다(domain/briefing.js splitMessages).
//   · 갱신     POST https://kauth.kakao.com/oauth/token
//              grant_type=refresh_token & client_id & refresh_token (+ client_secret 이 켜져 있으면 필수)
//   · 동의항목 talk_message. '나에게 보내기' 는 발송 건수 제한이 없다.
//
// ⚠️ 비밀값은 환경변수(REST API 키·client secret)와 Firestore 전용 문서(토큰)에만 둔다.
//    리프레시 토큰은 카카오가 **만료가 1개월 미만 남았을 때만** 새것을 함께 돌려준다 →
//    응답에 refresh_token 이 있을 때만 갈아끼우고, 없으면 쓰던 것을 그대로 둔다.

const TOKEN_URL = 'https://kauth.kakao.com/oauth/token';
const MEMO_URL = 'https://kapi.kakao.com/v2/api/talk/memo/default/send';

/** 토큰을 담아 두는 문서. 클라이언트(웹앱)는 규칙으로 읽기·쓰기가 막혀 있다. */
export const SECRET_DOC = 'agentSecrets/kakao';

/** 액세스 토큰을 이만큼 남겨두고 미리 갱신한다(발송 도중 만료 방지). */
const RENEW_MARGIN_MS = 5 * 60 * 1000;

/**
 * 보낼 수 있는 액세스 토큰을 확보한다. 필요하면 갱신하고, 바뀐 토큰은 Firestore 에 저장한다.
 * @returns {{ accessToken: string, refreshed: boolean, rotated: boolean }}
 */
export async function ensureAccessToken(db, { fetchImpl = fetch, now = Date.now() } = {}) {
    const restApiKey = process.env.VT_KAKAO_REST_API_KEY;
    if (!restApiKey) throw new Error('환경변수 VT_KAKAO_REST_API_KEY 가 없습니다. (docs/agent-setup.md 참고)');
    const clientSecret = process.env.VT_KAKAO_CLIENT_SECRET || '';

    const ref = db.doc(SECRET_DOC);
    const snap = await ref.get();
    const saved = snap.exists ? snap.data() : {};

    // 아직 저장된 적이 없으면 환경변수로 준 '최초 리프레시 토큰' 을 씨앗으로 쓴다.
    const refreshToken = saved.refreshToken || process.env.VT_KAKAO_REFRESH_TOKEN || '';
    if (!refreshToken) {
        throw new Error(
            `리프레시 토큰이 없습니다. ${SECRET_DOC} 문서에 넣거나 환경변수 VT_KAKAO_REFRESH_TOKEN 으로 한 번만 주입하세요.`,
        );
    }

    const stillValid = saved.accessToken && Number(saved.accessTokenExpiresAt || 0) - now > RENEW_MARGIN_MS;
    if (stillValid) return { accessToken: saved.accessToken, refreshed: false, rotated: false };

    const form = new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: restApiKey,
        refresh_token: refreshToken,
    });
    if (clientSecret) form.set('client_secret', clientSecret);

    const res = await fetchImpl(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
        body: form.toString(),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.access_token) {
        throw new Error(`카카오 토큰 갱신 실패 (${res.status}): ${JSON.stringify(body)}`);
    }

    const patch = {
        accessToken: body.access_token,
        accessTokenExpiresAt: now + Number(body.expires_in || 0) * 1000,
        updatedAt: new Date(now).toISOString(),
    };
    // 새 리프레시 토큰은 '만료 1개월 미만' 일 때만 온다. 왔을 때만 갈아끼운다.
    const rotated = Boolean(body.refresh_token);
    if (rotated) {
        patch.refreshToken = body.refresh_token;
        patch.refreshTokenExpiresAt = now + Number(body.refresh_token_expires_in || 0) * 1000;
    } else if (!saved.refreshToken) {
        // 환경변수 씨앗을 처음 쓴 경우 — 이후부터는 Firestore 것을 쓰도록 적어 둔다.
        patch.refreshToken = refreshToken;
    }
    await ref.set(patch, { merge: true });

    return { accessToken: body.access_token, refreshed: true, rotated };
}

/**
 * 텍스트 한 건 보내기. text 는 **200자 이하**여야 한다(호출 전에 잘라서 넘길 것).
 * link 의 도메인은 카카오 개발자 콘솔 '웹 도메인' 에 등록돼 있어야 한다.
 */
export async function sendMemoText(accessToken, text, { linkUrl, fetchImpl = fetch } = {}) {
    const url = linkUrl || process.env.VT_APP_URL || 'https://vt-schedule.netlify.app';
    const templateObject = {
        object_type: 'text',
        text,
        link: { web_url: url, mobile_web_url: url },
    };
    const res = await fetchImpl(MEMO_URL, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
        },
        body: new URLSearchParams({ template_object: JSON.stringify(templateObject) }).toString(),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.result_code !== 0) {
        // -402 insufficient scopes — 토큰에 '카카오톡 메시지 전송'(talk_message) 동의가 없다.
        // 동의 화면에서 '(선택) 서비스 접근권한 동의' 를 체크하지 않고 넘어가면 이렇게 된다.
        // 코드 문제가 아니라 토큰 문제라, 무엇을 해야 하는지 기록에 남는 게 중요하다.
        if (Number(body.code) === -402) {
            throw new Error(
                '카톡 메시지 전송 동의 필요 — 토큰 재발급: 동의 화면에서 [카카오톡 메시지 전송] 을 ' +
                    '반드시 체크하고 동의한 뒤 node scripts/kakao-token.js 로 다시 받아 ' +
                    'agentSecrets/kakao 에 넣으세요. (docs/agent-setup.md 4단계)',
            );
        }
        throw new Error(`카카오 발송 실패 (${res.status}): ${JSON.stringify(body)}`);
    }
    return body;
}

/** 여러 건을 순서대로 보낸다(순서가 뒤집히면 (1/3)(3/3)(2/3) 으로 도착한다). */
export async function sendAll(accessToken, messages, opts = {}) {
    let sent = 0;
    for (const m of messages) {
        await sendMemoText(accessToken, m, opts);
        sent += 1;
    }
    return sent;
}
