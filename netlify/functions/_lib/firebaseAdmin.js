// 서버(Netlify 함수)에서 Firestore 에 붙는다.
//
// ⚠️ 서비스 계정 키는 **환경변수로만** 받는다. 저장소·웹 번들에 절대 넣지 않는다.
//    (웹앱 번들은 src/firebase.js 의 공개 설정만 쓴다 — 이 파일은 src 밖이라 번들에 안 들어간다)
//
// 키를 통째로 base64 로 넣는 이유: 서비스 계정 JSON 의 private_key 에는 줄바꿈(\n)이 들어 있어
// 환경변수에 날것으로 넣으면 플랫폼마다 다르게 망가진다. base64 는 한 줄이라 안전하다.

import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const APP_NAME = 'vt-agent';

/** 서비스 계정 JSON 을 환경변수에서 읽어 온다. */
export function loadServiceAccount() {
    const b64 = process.env.VT_SERVICE_ACCOUNT_B64;
    if (!b64) {
        throw new Error('환경변수 VT_SERVICE_ACCOUNT_B64 가 없습니다. (docs/agent-setup.md 참고)');
    }
    let json;
    try {
        json = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
    } catch {
        throw new Error('VT_SERVICE_ACCOUNT_B64 를 JSON 으로 읽지 못했습니다. base64 가 맞는지 확인하세요.');
    }
    if (!json.project_id || !json.client_email || !json.private_key) {
        throw new Error('서비스 계정 JSON 에 project_id / client_email / private_key 가 없습니다.');
    }
    return json;
}

/**
 * Firestore 핸들. 같은 실행 안에서는 한 번만 초기화한다(람다 재사용 대비).
 * @returns {{ db: FirebaseFirestore.Firestore, projectId: string }}
 */
export function getDb() {
    const key = loadServiceAccount();
    const existing = getApps().find((a) => a.name === APP_NAME);
    const app = existing || initializeApp({ credential: cert(key), projectId: key.project_id }, APP_NAME);
    return { db: getFirestore(app), projectId: key.project_id };
}
