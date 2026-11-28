import { neon } from '@neondatabase/serverless';

const people = new Set(['김광택', '김환', '김영두', '서한승', '원유상', '윤대식']);
const responseHeaders = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff'
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: responseHeaders });
}

async function database() {
  if (!process.env.DATABASE_URL) return null;
  const sql = neon(process.env.DATABASE_URL);
  await sql`
    CREATE TABLE IF NOT EXISTS prayer_edits (
      person text PRIMARY KEY,
      items jsonb NOT NULL,
      version integer NOT NULL DEFAULT 1,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `;
  return sql;
}

export async function GET() {
  try {
    const sql = await database();
    if (!sql) return json({ error: '공동 저장소가 연결되지 않았습니다.' }, 503);
    const rows = await sql`SELECT person, items, version FROM prayer_edits`;
    const prayers = {};
    for (const row of rows) {
      if (people.has(row.person) && Array.isArray(row.items)) {
        prayers[row.person] = { items: row.items, version: row.version };
      }
    }
    return json({ prayers });
  } catch {
    return json({ error: '공동 저장소를 읽을 수 없습니다.' }, 503);
  }
}

export async function PUT(request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) {
    return json({ error: '이 사이트에서만 수정할 수 있습니다.' }, 403);
  }
  if (Number(request.headers.get('content-length') || 0) > 8000) {
    return json({ error: '내용이 너무 깁니다.' }, 413);
  }

  let body;
  try {
    const raw = await request.text();
    if (raw.length > 8000) return json({ error: '내용이 너무 깁니다.' }, 413);
    body = JSON.parse(raw);
  } catch {
    return json({ error: '입력 형식이 올바르지 않습니다.' }, 400);
  }

  const { person, items, version } = body || {};
  if (!people.has(person) || !Array.isArray(items) || items.length < 1 || items.length > 10 ||
      !items.every((item) => typeof item === 'string' && item.trim() === item && item.length > 0 && item.length <= 400) ||
      !Number.isSafeInteger(version) || version < 0) {
    return json({ error: '기도제목은 1~10개, 항목당 400자 이내로 입력해 주세요.' }, 400);
  }

  try {
    const sql = await database();
    if (!sql) return json({ error: '공동 저장소가 연결되지 않았습니다.' }, 503);
    const rows = await sql`
      INSERT INTO prayer_edits (person, items, version)
      VALUES (${person}, ${JSON.stringify(items)}::jsonb, 1)
      ON CONFLICT (person) DO UPDATE
      SET items = EXCLUDED.items,
          version = prayer_edits.version + 1,
          updated_at = now()
      WHERE prayer_edits.version = ${version}
      RETURNING version
    `;
    if (!rows.length) return json({ error: '다른 기기에서 먼저 수정했습니다. 새 내용을 불러온 뒤 다시 저장해 주세요.' }, 409);
    return json({ person, items, version: rows[0].version });
  } catch {
    return json({ error: '저장하지 못했습니다. 잠시 후 다시 시도해 주세요.' }, 503);
  }
}
