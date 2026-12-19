/**
 * 카카오 '리프레시 토큰' 을 **딱 한 번** 받아 오는 도우미.
 *
 *   1) 주소 만들기 :  node scripts/kakao-token.js --url
 *   2) 그 주소를 브라우저에 붙여넣고 동의 → 주소창의 code= 뒤 글자를 복사
 *   3) 토큰 받기   :  node scripts/kakao-token.js --code=복사한값
 *
 * 필요한 환경변수 (이 PC 에서만, 잠깐):
 *   VT_KAKAO_REST_API_KEY   카카오 REST API 키
 *   VT_KAKAO_CLIENT_SECRET  클라이언트 시크릿 ([ON] 이면 필수)
 *   VT_KAKAO_REDIRECT_URI   카카오에 등록해 둔 Redirect URI
 *
 * ⚠️ 출력된 리프레시 토큰은 **비밀번호와 같다.** 화면을 캡처해 공유하지 말고,
 *    Netlify 환경변수에 붙여넣은 뒤 터미널 기록을 지우는 게 좋다.
 * ⚠️ 이 스크립트는 Firestore 에 접속하지 않는다. 아무 데이터도 읽거나 쓰지 않는다.
 *
 * 자세한 순서는 docs/agent-setup.md 참고.
 */
const AUTH_URL = 'https://kauth.kakao.com/oauth/authorize';
const TOKEN_URL = 'https://kauth.kakao.com/oauth/token';

const args = process.argv.slice(2);
const code = (args.find((a) => a.startsWith('--code=')) || '').slice(7);
const wantUrl = args.includes('--url');

const restApiKey = process.env.VT_KAKAO_REST_API_KEY;
const clientSecret = process.env.VT_KAKAO_CLIENT_SECRET || '';
const redirectUri = process.env.VT_KAKAO_REDIRECT_URI || 'https://vt-schedule.netlify.app';

if (!restApiKey) {
    console.error('🛑 환경변수 VT_KAKAO_REST_API_KEY 가 필요합니다. (docs/agent-setup.md 참고)');
    process.exit(1);
}

if (wantUrl || !code) {
    const url =
        `${AUTH_URL}?response_type=code` +
        `&client_id=${encodeURIComponent(restApiKey)}` +
        `&redirect_uri=${encodeURIComponent(redirectUri)}` +
        `&scope=talk_message`;
    console.log('\n① 아래 주소를 브라우저 주소창에 붙여넣고, 카카오 로그인 후 동의하세요.\n');
    console.log(url);
    console.log('\n② 동의하면 아래 주소로 돌아옵니다. 주소창의 code= 뒤 글자를 통째로 복사하세요.');
    console.log(`   ${redirectUri}?code=여기가복사할값`);
    console.log('\n③ 그런 다음:  node scripts/kakao-token.js --code=복사한값\n');
    process.exit(0);
}

const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: restApiKey,
    redirect_uri: redirectUri,
    code,
});
if (clientSecret) form.set('client_secret', clientSecret);

const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
    body: form.toString(),
});
const body = await res.json().catch(() => ({}));

if (!res.ok || !body.refresh_token) {
    console.error(`\n🛑 토큰 발급 실패 (${res.status})`);
    console.error(JSON.stringify(body, null, 2));
    console.error('\n자주 겪는 원인:');
    console.error('  · code 는 한 번 쓰면 끝입니다. 다시 ①부터 하세요(몇 분 지나도 만료됩니다).');
    console.error('  · redirect_uri 가 카카오에 등록한 값과 글자 하나까지 같아야 합니다.');
    console.error('  · 클라이언트 시크릿이 [ON] 이면 VT_KAKAO_CLIENT_SECRET 이 필요합니다.');
    process.exit(1);
}

const days = Math.round(Number(body.refresh_token_expires_in || 0) / 86400);
console.log('\n✅ 발급됐습니다. 아래 값을 Netlify 환경변수 VT_KAKAO_REFRESH_TOKEN 에 넣으세요.\n');
console.log(body.refresh_token);
console.log(`\n(리프레시 토큰 유효기간 약 ${days}일 — 매일 쓰이는 동안 카카오가 알아서 연장합니다)`);
console.log('⚠️ 이 값은 비밀번호와 같습니다. 공유하지 마세요.\n');
