import { NextRequest, NextResponse } from 'next/server';
import { addCueFile, initDb } from '@/lib/db-server';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; cueId: string }> }
) {
  await initDb();
  const { cueId } = await params;
  const { fileId, fileName, fileUrl, volume, position } = await req.json();
  await addCueFile({ id: fileId, cueId, fileName, fileUrl, volume: volume ?? 1.0, position: position ?? 0 });
  return NextResponse.json({ ok: true });
}
