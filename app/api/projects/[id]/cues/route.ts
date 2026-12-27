import { NextRequest, NextResponse } from 'next/server';
import { createCue, addCueFile, updateCues, initDb } from '@/lib/db-server';

// Create a new cue (with an optional first file)
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  await initDb();
  const { id: projectId } = await params;
  const { cueId, cueName, position, fileId, fileName, fileUrl } = await req.json();

  await createCue({ id: cueId, projectId, name: cueName, position });

  if (fileId && fileName && fileUrl) {
    await addCueFile({ id: fileId, cueId, fileName, fileUrl, volume: 1.0, position: 0 });
  }

  return NextResponse.json({ ok: true });
}

// Bulk update cue order/names/fades
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  await initDb();
  const { id: projectId } = await params;
  const { cues } = await req.json();
  await updateCues(projectId, cues);
  return NextResponse.json({ ok: true });
}
