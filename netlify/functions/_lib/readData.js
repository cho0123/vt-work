// 브리핑에 필요한 데이터를 읽어 '평범한 객체'로 돌려준다. (읽기 전용)
//
// ⚠️ 여기서는 아무것도 쓰지 않는다. 계산도 하지 않는다 — 계산은 domain/briefing.js 가 한다.
// ⚠️ 읽기 건수를 세어 함께 돌려준다. 운영은 Blaze(종량제)라 읽기 = 곧 비용이다.

/** 한 번 실행에서 이 이상 읽으면 뭔가 잘못된 것으로 보고 멈춘다(무한 증가 방어). */
export const MAX_READS = 20000;

/**
 * 학원 데이터(운영 Firestore).
 *
 * 왜 전부 읽는가: 재등록·회차 판정은 그 학생의 **전체 이력**을 요구한다(설계상.
 * CLAUDE.md '알려진 설계 이슈' 참고). 날짜로 범위를 좁히면 회차가 틀어진다.
 * 결제도 마찬가지로, 날짜 포맷이 '.'/'-' 로 섞여 있어 정렬·범위 조회를 믿을 수 없다.
 *
 * ⚠️ 전부 '조건 없는' 단순 조회라 **복합 색인이 필요 없다**(색인이 없으면 조용히 실패한다).
 */
export async function readAcademy(db) {
    const [studentSnap, schedSnap, paySnap, cancelSnap, consultSnap] = await Promise.all([
        db.collection('students').get(),
        db.collection('schedules').get(),
        db.collectionGroup('payments').get(),
        // 고정(반복) 개인일정을 그날 취소했는지 — 안 보면 취소한 일정까지 브리핑에 뜬다.
        db.collection('schedule_cancellations').get(),
        // 상담일지가 있는 상담에 📝 를 붙이려고. 뿌리 문서만 읽는다(사진은 하위 컬렉션이라 안 딸려온다).
        db.collection('consultations').get(),
    ]);

    const students = studentSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    // 고정(반복) 일정은 date 가 'FIXED' 인 같은 컬렉션 문서라 여기에 함께 들어온다.
    const schedules = schedSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const payments = paySnap.docs.map((d) => ({
        id: d.id,
        // students/{studentId}/payments/{payId} 라서 부모의 부모가 학생 문서다.
        studentId: d.ref.parent.parent?.id || null,
        ...d.data(),
    }));
    const cancellations = cancelSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const consultations = consultSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    return {
        students,
        schedules,
        payments,
        cancellations,
        consultations,
        reads:
            studentSnap.size + schedSnap.size + paySnap.size + cancelSnap.size + consultSnap.size,
    };
}

// ── 짱구 ToDo (cho-works) — 읽기 전용 ────────────────────────────
//
// 별개 Firebase 프로젝트다. 웹앱은 src/choworks.js 에서 클라이언트 SDK 로 붙는데,
// 서버에서는 **REST 로 읽기만** 한다 — cho-works 규칙이 공개 읽기라 서비스 계정이 필요 없고,
// 그래서 **새로 관리할 비밀값이 하나도 늘지 않는다**.
//
// 아래 두 값은 배포된 ToDo 앱 번들에 그대로 박혀 있는 공개값이다(src/choworks.js 와 같은 값).
const CHO_PROJECT_ID = 'cho-works';
const CHO_API_KEY = 'AIzaSyC1x5B7Nm6iFJ85UPye-vy-aWWefbwmZLw';

/** Firestore REST 의 값 표현({stringValue:...})을 평범한 값으로 푼다. */
function unwrap(v) {
    if (!v || typeof v !== 'object') return v;
    if ('stringValue' in v) return v.stringValue;
    if ('booleanValue' in v) return v.booleanValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return v.doubleValue;
    if ('timestampValue' in v) return v.timestampValue;
    if ('nullValue' in v) return null;
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(unwrap);
    if ('mapValue' in v) {
        const out = {};
        for (const [k, val] of Object.entries(v.mapValue.fields || {})) out[k] = unwrap(val);
        return out;
    }
    return null;
}

/**
 * 짱구 ToDo 의 tasks 를 전부 읽는다.
 * 실패해도 브리핑 본체는 살아야 하므로 던지지 않고 빈 배열 + 경고를 돌려준다.
 */
export async function readTodos(fetchImpl = fetch) {
    const base = `https://firestore.googleapis.com/v1/projects/${CHO_PROJECT_ID}/databases/(default)/documents/tasks`;
    const tasks = [];
    let pageToken = '';
    try {
        for (let page = 0; page < 10; page += 1) {
            const url = `${base}?key=${CHO_API_KEY}&pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
            const res = await fetchImpl(url);
            if (!res.ok) throw new Error(`cho-works ${res.status}`);
            const body = await res.json();
            for (const doc of body.documents || []) {
                const f = {};
                for (const [k, v] of Object.entries(doc.fields || {})) f[k] = unwrap(v);
                tasks.push(f);
            }
            pageToken = body.nextPageToken || '';
            if (!pageToken) break;
        }
        return { todos: tasks, warning: null };
    } catch (e) {
        return { todos: [], warning: `할일(짱구 ToDo)을 못 읽었습니다: ${e.message}` };
    }
}
