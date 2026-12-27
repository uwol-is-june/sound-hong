import { neon } from '@neondatabase/serverless';

function getSql() {
  return neon(process.env.DATABASE_URL!);
}

export async function initDb() {
  const sql = getSql();
  await sql`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at BIGINT NOT NULL
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS cues (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      fade_in REAL NOT NULL DEFAULT 0,
      fade_out REAL NOT NULL DEFAULT 0
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS cue_files (
      id TEXT PRIMARY KEY,
      cue_id TEXT NOT NULL REFERENCES cues(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      file_url TEXT NOT NULL,
      volume REAL NOT NULL DEFAULT 1.0,
      position INTEGER NOT NULL DEFAULT 0
    )
  `;
  // Migrate old cues (had file_url column) → cue_files
  await sql`
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='cues' AND column_name='file_url') THEN
        INSERT INTO cue_files (id, cue_id, file_name, file_url, volume, position)
        SELECT c.id || '_legacy', c.id, c.file_name, c.file_url, 1.0, 0
        FROM cues c
        WHERE c.file_url IS NOT NULL AND c.file_url != ''
          AND NOT EXISTS (SELECT 1 FROM cue_files cf WHERE cf.cue_id = c.id)
          ON CONFLICT DO NOTHING;
      END IF;
    END$$
  `.catch(() => {});
  // Add fade columns to old cues tables
  await sql`ALTER TABLE cues ADD COLUMN IF NOT EXISTS fade_in REAL NOT NULL DEFAULT 0`;
  await sql`ALTER TABLE cues ADD COLUMN IF NOT EXISTS fade_out REAL NOT NULL DEFAULT 0`;
}

export async function getProject(id: string) {
  const sql = getSql();
  const projects = await sql`SELECT id, name, created_at FROM projects WHERE id = ${id}`;
  if (!projects[0]) return null;
  const cues = await sql`SELECT id, name, position, fade_in, fade_out FROM cues WHERE project_id = ${id} ORDER BY position ASC`;
  for (const cue of cues) {
    cue.files = await sql`SELECT * FROM cue_files WHERE cue_id = ${cue.id} ORDER BY position ASC`;
  }
  return { ...projects[0], cues };
}

export async function getAllProjects() {
  const sql = getSql();
  const projects = await sql`SELECT * FROM projects ORDER BY created_at DESC`;
  const result = [];
  for (const p of projects) {
    const cues = await sql`SELECT id FROM cues WHERE project_id = ${p.id}`;
    result.push({ ...p, cues });
  }
  return result;
}

export async function createProject(id: string, name: string, createdAt: number) {
  const sql = getSql();
  await sql`INSERT INTO projects (id, name, created_at) VALUES (${id}, ${name}, ${createdAt})`;
}

export async function deleteProject(id: string) {
  const sql = getSql();
  await sql`DELETE FROM projects WHERE id = ${id}`;
}

export async function createCue(cue: {
  id: string; projectId: string; name: string; position: number;
  fadeIn?: number; fadeOut?: number;
}) {
  const sql = getSql();
  await sql`
    INSERT INTO cues (id, project_id, name, position, fade_in, fade_out)
    VALUES (${cue.id}, ${cue.projectId}, ${cue.name}, ${cue.position}, ${cue.fadeIn ?? 0}, ${cue.fadeOut ?? 0})
  `;
}

export async function addCueFile(file: {
  id: string; cueId: string; fileName: string; fileUrl: string;
  volume?: number; position?: number;
}) {
  const sql = getSql();
  await sql`
    INSERT INTO cue_files (id, cue_id, file_name, file_url, volume, position)
    VALUES (${file.id}, ${file.cueId}, ${file.fileName}, ${file.fileUrl}, ${file.volume ?? 1.0}, ${file.position ?? 0})
  `;
}

export async function deleteCueFile(id: string) {
  const sql = getSql();
  await sql`DELETE FROM cue_files WHERE id = ${id}`;
}

export async function getCueFileUrl(id: string): Promise<string | null> {
  const sql = getSql();
  const rows = await sql`SELECT file_url FROM cue_files WHERE id = ${id}`;
  return rows[0]?.file_url ?? null;
}

export async function updateCues(
  projectId: string,
  cues: Array<{ id: string; name: string; position: number; fade_in?: number; fade_out?: number }>
) {
  const sql = getSql();
  for (const cue of cues) {
    await sql`
      UPDATE cues SET name=${cue.name}, position=${cue.position}, fade_in=${cue.fade_in ?? 0}, fade_out=${cue.fade_out ?? 0}
      WHERE id=${cue.id} AND project_id=${projectId}
    `;
  }
}

export async function deleteCue(id: string) {
  const sql = getSql();
  await sql`DELETE FROM cues WHERE id = ${id}`;
}
