import { NextRequest, NextResponse } from 'next/server';
import { del } from '@vercel/blob';
import { deleteCue, getProject, initDb } from '@/lib/db-server';

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; cueId: string }> }
) {
  await initDb();
  const { id: projectId, cueId } = await params;

  // Find file URL to delete from Blob
  const project = await getProject(projectId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cue = project?.cues?.find((c: any) => c.id === cueId);
  if (cue?.file_url) {
    await del(cue.file_url);
  }

  await deleteCue(cueId);
  return NextResponse.json({ ok: true });
}
