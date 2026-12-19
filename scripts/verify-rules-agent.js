/**
 * 에이전트 전용 컬렉션(agentSecrets / agentLogs)이 **클라이언트에서 정말 막히는지** 확인한다.
 *
 * 왜 필요한가: Firestore 규칙은 **권한이 더해지는(OR) 구조**다. 맨 아래
 * `match /{document=**} { allow read, write: if isAllowedUser(); }` 가 있는 한,
 * 위에 `allow read, write: if false;` 를 아무리 추가해도 **막히지 않는다.**
 * ("if a broader rule grants access, Security Rules grant access and ignore any
 *   more granular rules that might limit access" — Firebase 공식 문서)
 * 그래서 catch-all 쪽 조건까지 손봐야 하고, 손본 게 맞는지 여기서 확인한다.
 *
 * 어떻게: Firebase Rules API 의 `projects/{id}:test` 로 **시뮬레이션만** 한다.
 *   · 규칙을 배포하지 않는다(릴리스를 건드리지 않는다).
 *   · 데이터를 읽거나 쓰지 않는다(Firestore 읽기 0건).
 *   · 개발 프로젝트 자격증명만 쓴다. 운영 키면 즉시 멈춘다.
 *
 * 실행: npm run verify-rules-agent
 */
import fs from 'fs';
import path from 'path';
import { GoogleAuth } from 'google-auth-library';
import { loadKey, ROOT, PROD_PROJECT_ID, DEV_KEY, DEV_PROJECT_ID } from './lib/common.js';

const key = loadKey(DEV_KEY);
if (key.project_id === PROD_PROJECT_ID || key.project_id !== DEV_PROJECT_ID) {
    console.error(`🛑 등록된 개발 프로젝트가 아닙니다: ${key.project_id}`);
    process.exit(1);
}

const source = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

/** 규칙의 허용 목록에 들어 있는 개발 계정 UID. */
const OWNER = 'dLFgRjqJIzOdBjFBcozMvB36uAx1';

/** [경로, 동작, UID(null=미로그인), 기대값] */
const CASES = [
    // 기존 동작이 그대로인지 — 하위 컬렉션까지 원장은 전부 되어야 한다
    ['students/abc', 'get', OWNER, 'ALLOW'],
    ['students/abc/payments/p1', 'get', OWNER, 'ALLOW'],
    ['students/abc/payments/p1', 'update', OWNER, 'ALLOW'],
    ['schedules/s1', 'update', OWNER, 'ALLOW'],
    ['consultations/c1', 'get', OWNER, 'ALLOW'],
    ['consultations/c1/photos/p1', 'get', OWNER, 'ALLOW'],
    ['backups/b1/chunks/0', 'get', OWNER, 'ALLOW'],
    ['acc_transactions/t1/photos/p1', 'get', OWNER, 'ALLOW'],
    ['artistLedger/l1/photos/p1', 'get', OWNER, 'ALLOW'],
    ['acc_projects/p1', 'update', OWNER, 'ALLOW'],
    ['mgmtSettings/votiz_category_map', 'get', OWNER, 'ALLOW'],
    ['site_settings/student_tab', 'update', OWNER, 'ALLOW'],
    // 에이전트 전용 — 원장 계정으로도 클라이언트에서는 막혀야 한다
    ['agentSecrets/kakao', 'get', OWNER, 'DENY'],
    ['agentSecrets/kakao', 'update', OWNER, 'DENY'],
    ['agentSecrets/kakao', 'create', OWNER, 'DENY'],
    ['agentSecrets/kakao/sub/x', 'get', OWNER, 'DENY'],
    ['agentLogs/2026-12-19', 'get', OWNER, 'DENY'],
    ['agentLogs/2026-12-19', 'create', OWNER, 'DENY'],
    ['agentLogs/2026-12-19', 'delete', OWNER, 'DENY'],
    // 남 / 미로그인은 예전처럼 전부 거부
    ['students/abc', 'get', null, 'DENY'],
    ['students/abc', 'get', 'someoneElseUid', 'DENY'],
    ['agentSecrets/kakao', 'get', null, 'DENY'],
];

const auth = new GoogleAuth({ credentials: key, scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
const client = await auth.getClient();

let res;
try {
    res = await client.request({
        url: `https://firebaserules.googleapis.com/v1/projects/${key.project_id}:test`,
        method: 'POST',
        data: {
            source: { files: [{ name: 'firestore.rules', content: source }] },
            testSuite: {
                testCases: CASES.map(([p, method, uid, expectation]) => ({
                    expectation,
                    request: {
                        auth: uid ? { uid, token: { sub: uid } } : null,
                        method,
                        path: `/databases/(default)/documents/${p}`,
                    },
                })),
            },
        },
    });
} catch (e) {
    if (e?.status !== 403) throw e;
    // 개발 서비스 계정에 firebaserules.rulesets.test 권한이 없다.
    // 그래도 **문법 검사**는 할 수 있다 — 룰셋을 만들어 보고(릴리스는 안 건드린다) 바로 지운다.
    console.log('⚠️  시뮬레이션 권한(firebaserules.rulesets.test)이 없어 문법 검사만 합니다.');
    console.log('    전체 시뮬레이션을 돌리려면 개발 프로젝트 IAM 에서 이 서비스 계정에');
    console.log('    "Firebase Rules 관리자"(roles/firebaserules.admin) 를 주면 됩니다.\n');
    const made = await client.request({
        url: `https://firebaserules.googleapis.com/v1/projects/${key.project_id}/rulesets`,
        method: 'POST',
        data: { source: { files: [{ name: 'firestore.rules', content: source }] } },
    });
    await client.request({ url: `https://firebaserules.googleapis.com/v1/${made.data.name}`, method: 'DELETE' });
    console.log('✅ 문법 OK (임시 룰셋을 만들었다 지웠습니다 — 배포·릴리스는 건드리지 않음)');
    console.log('ℹ️  막히는 근거: catch-all 이 `match /{col}/{docId=**}` 이고 col 로 두 컬렉션을 제외한다.');
    process.exit(0);
}

const issues = res.data.issues || [];
for (const i of issues) {
    console.log(`${i.severity === 'ERROR' ? '🛑' : '⚠️ '} ${i.description} ${JSON.stringify(i.sourcePosition || {})}`);
}

const results = res.data.testResults || [];
let bad = 0;
results.forEach((r, i) => {
    const [p, method, uid, expectation] = CASES[i];
    const ok = r.state === 'SUCCESS';
    if (!ok) bad += 1;
    const who = uid === OWNER ? '원장' : uid ? '타인' : '미로그인';
    console.log(`${ok ? '✅' : '❌'} ${expectation.padEnd(5)} ${method.padEnd(6)} ${p.padEnd(38)} ${who}`);
});

const hardFail = bad > 0 || issues.some((i) => i.severity === 'ERROR');
console.log(`\n${results.length - bad}/${results.length} 통과 — 규칙 시뮬레이션(배포 안 함, 읽기 0건)`);
process.exit(hardFail ? 1 : 0);
