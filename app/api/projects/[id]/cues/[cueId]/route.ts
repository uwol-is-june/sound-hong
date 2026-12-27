import { NextRequest, NextResponse } from 'next/server';
import { del } from '@vercel/blob';
import { deleteCue, getProject, initDb } from '@/lib/db-server';

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; cueId: string }> }
) {
  await initDb();
  const { id: projectId, cueId } = await params;

  const project = await getProject(projectId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cue = project?.cues?.find((c: any) => c.id === cueId);
  if (cue?.files) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await Promise.all(cue.files.map((f: any) => del(f.file_url).catch(() => {})));
  }

  await deleteCue(cueId);
  return NextResponse.json({ ok: true });
}
