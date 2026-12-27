'use client';

import { useState, useEffect, useRef, useCallback, Suspense } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { upload } from '@vercel/blob/client';

interface Cue {
  id: string;
  name: string;
  file_name: string;
  file_url: string;
  position: number;
}

interface Project {
  id: string;
  name: string;
  created_at: number;
  cues: Cue[];
}

type Mode = 'edit' | 'run';

function ProjectContent() {
  const { id } = useParams() as { id: string };
  const router = useRouter();

  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<Mode>('edit');
  const [nextIndex, setNextIndex] = useState(0);
  const [playingIndex, setPlayingIndex] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadFileName, setUploadFileName] = useState('');
  const [isFiring, setIsFiring] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const stateRef = useRef({ nextIndex, project, mode, isFiring });
  stateRef.current = { nextIndex, project, mode, isFiring };

  async function loadProject() {
    const res = await fetch(`/api/projects/${id}`);
    if (!res.ok) { router.replace('/'); return; }
    const data = await res.json();
    setProject(data);
    setLoading(false);
  }

  useEffect(() => { loadProject(); }, [id]);

  const fireCue = useCallback(async () => {
    const { nextIndex: idx, project: proj, isFiring: firing } = stateRef.current;
    if (!proj || idx >= proj.cues.length || firing) return;

    setIsFiring(true);
    const cue = proj.cues[idx];
    setPlayingIndex(idx);
    setNextIndex(idx + 1);

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
    }

    const audio = new Audio(cue.file_url);
    audioRef.current = audio;
    audio.onended = () => setPlayingIndex(prev => prev === idx ? null : prev);
    audio.play().catch(console.error);
    setIsFiring(false);

    setTimeout(() => {
      listRef.current?.querySelector(`[data-index="${idx + 1}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 100);
  }, []);

  useEffect(() => {
    if (mode !== 'run') return;
    const handler = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat) { e.preventDefault(); fireCue(); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [mode, fireCue]);

  function enterRunMode() {
    if (audioRef.current) audioRef.current.pause();
    setNextIndex(0);
    setPlayingIndex(null);
    setMode('run');
  }

  function exitRunMode() {
    if (audioRef.current) audioRef.current.pause();
    setPlayingIndex(null);
    setMode('edit');
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (!files.length || !project) return;

    setUploading(true);
    const addedCues: Cue[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const cueId = crypto.randomUUID();
      const name = file.name.replace(/\.[^.]+$/, '');
      const position = project.cues.length + i;

      setUploadFileName(`${i + 1}/${files.length} ${file.name}`);
      setUploadProgress(0);

      const blob = await upload(`projects/${project.id}/${cueId}-${file.name}`, file, {
        access: 'public',
        handleUploadUrl: '/api/upload',
        onUploadProgress: ({ loaded, total }) => {
          setUploadProgress(Math.round((loaded / total) * 100));
        },
      });

      await fetch(`/api/projects/${project.id}/cues`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cueId, name, fileName: file.name, fileUrl: blob.url, position }),
      });

      addedCues.push({ id: cueId, name, file_name: file.name, file_url: blob.url, position });
    }

    setProject(prev => prev ? { ...prev, cues: [...prev.cues, ...addedCues] } : prev);
    setUploading(false);
    setUploadFileName('');
    e.target.value = '';
  }

  async function deleteCue(cueId: string) {
    if (!project) return;
    await fetch(`/api/projects/${project.id}/cues/${cueId}`, { method: 'DELETE' });
    setProject(prev => prev ? { ...prev, cues: prev.cues.filter(c => c.id !== cueId) } : prev);
  }

  async function moveCue(index: number, dir: 'up' | 'down') {
    if (!project) return;
    const cues = [...project.cues];
    const target = dir === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= cues.length) return;
    [cues[index], cues[target]] = [cues[target], cues[index]];
    const updated = cues.map((c, i) => ({ ...c, position: i }));
    setProject(prev => prev ? { ...prev, cues: updated } : prev);
    await fetch(`/api/projects/${project.id}/cues`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cues: updated.map(c => ({ id: c.id, name: c.name, position: c.position })) }),
    });
  }

  function startEdit(cue: Cue) {
    setEditingId(cue.id);
    setEditingName(cue.name);
  }

  async function saveEdit() {
    if (!project || !editingId) return;
    const name = editingName.trim();
    if (!name) { setEditingId(null); return; }
    const updated = project.cues.map(c => c.id === editingId ? { ...c, name } : c);
    setProject(prev => prev ? { ...prev, cues: updated } : prev);
    setEditingId(null);
    await fetch(`/api/projects/${project.id}/cues`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cues: updated.map(c => ({ id: c.id, name: c.name, position: c.position })) }),
    });
  }

  if (loading) {
    return (
      <main className="min-h-screen" style={{ background: '#F5F6F8' }}>
        <div className="max-w-md mx-auto px-4 pt-20 space-y-3">
          {[1, 2, 3].map(i => (
            <div key={i} className="bg-white rounded-2xl h-16 animate-pulse" style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.06)' }} />
          ))}
        </div>
      </main>
    );
  }

  if (!project) return null;

  // ── RUN MODE ──────────────────────────────────────────────
  if (mode === 'run') {
    const finished = nextIndex >= project.cues.length && playingIndex === null;

    return (
      <div
        className="min-h-screen flex flex-col select-none"
        style={{ background: '#0D1117' }}
        onClick={e => { if ((e.target as HTMLElement).closest('button')) return; fireCue(); }}
      >
        <div className="flex items-center justify-between px-4 pt-12 pb-4">
          <button
            onClick={e => { e.stopPropagation(); exitRunMode(); }}
            className="flex items-center gap-1.5 text-sm font-medium px-3 py-1.5 rounded-full"
            style={{ background: 'rgba(255,255,255,0.08)', color: '#8B95A1' }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6" /></svg>
            수정
          </button>
          <p className="text-sm font-medium" style={{ color: '#8B95A1' }}>{project.name}</p>
          <button
            onClick={e => { e.stopPropagation(); setNextIndex(0); setPlayingIndex(null); if (audioRef.current) audioRef.current.pause(); }}
            className="text-sm font-medium px-3 py-1.5 rounded-full"
            style={{ background: 'rgba(255,255,255,0.08)', color: '#8B95A1' }}
          >
            처음으로
          </button>
        </div>

        <div ref={listRef} className="flex-1 overflow-y-auto px-4 pb-32">
          {project.cues.length === 0 ? (
            <div className="text-center py-20" style={{ color: '#4E5968' }}>
              <p>큐가 없어요</p>
              <p className="text-sm mt-1">수정 모드에서 큐를 추가하세요</p>
            </div>
          ) : (
            <div className="space-y-2 mt-2">
              {project.cues.map((cue, i) => {
                const isPlaying = playingIndex === i;
                const isNext = i === nextIndex && !finished;
                const isDone = i < nextIndex && playingIndex !== i;

                return (
                  <div
                    key={cue.id}
                    data-index={i}
                    className="flex items-center gap-4 px-4 py-4 rounded-2xl transition-all duration-200"
                    style={{
                      background: isNext ? 'rgba(49,130,246,0.15)' : isPlaying ? 'rgba(5,192,114,0.12)' : 'rgba(255,255,255,0.03)',
                      border: isNext ? '1px solid rgba(49,130,246,0.4)' : isPlaying ? '1px solid rgba(5,192,114,0.4)' : '1px solid transparent',
                      opacity: isDone ? 0.35 : 1,
                    }}
                  >
                    <div className="w-7 h-7 flex items-center justify-center flex-shrink-0">
                      {isPlaying ? (
                        <span className="relative flex h-3 w-3">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-75" style={{ background: '#05C072' }} />
                          <span className="relative inline-flex rounded-full h-3 w-3" style={{ background: '#05C072' }} />
                        </span>
                      ) : isDone ? (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#4E5968" strokeWidth="2.5"><polyline points="20 6 9 17 4 12" /></svg>
                      ) : isNext ? (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="#3182F6"><polygon points="5 3 19 12 5 21 5 3" /></svg>
                      ) : (
                        <span className="w-2 h-2 rounded-full" style={{ background: '#2D333B' }} />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold truncate" style={{
                        color: isNext ? '#3182F6' : isPlaying ? '#05C072' : '#E6EDF3',
                        fontSize: isNext ? '1.05rem' : '1rem',
                      }}>
                        {cue.name}
                      </p>
                      <p className="text-xs mt-0.5 truncate" style={{ color: '#4E5968' }}>
                        {String(i + 1).padStart(2, '0')} · {cue.file_name}
                      </p>
                    </div>
                    {isPlaying && (
                      <span className="text-xs font-medium px-2 py-0.5 rounded-full flex-shrink-0" style={{ background: 'rgba(5,192,114,0.15)', color: '#05C072' }}>재생 중</span>
                    )}
                    {isNext && !isPlaying && (
                      <span className="text-xs font-medium px-2 py-0.5 rounded-full flex-shrink-0" style={{ background: 'rgba(49,130,246,0.15)', color: '#3182F6' }}>다음</span>
                    )}
                  </div>
                );
              })}
              {finished && (
                <div className="text-center py-8" style={{ color: '#4E5968' }}>
                  <p className="text-2xl mb-2">🎉</p>
                  <p className="font-medium">모든 큐 완료</p>
                </div>
              )}
            </div>
          )}
        </div>

        {!finished && project.cues.length > 0 && (
          <div className="fixed bottom-0 left-0 right-0 p-4 pb-8">
            <div className="max-w-md mx-auto">
              <button
                onClick={e => { e.stopPropagation(); fireCue(); }}
                className="w-full py-5 rounded-2xl font-bold text-lg text-white active:scale-[0.97] transition-transform"
                style={{ background: 'linear-gradient(135deg, #3182F6, #1a6de8)', boxShadow: '0 4px 24px rgba(49,130,246,0.4)' }}
              >
                {`큐 ${nextIndex + 1} 실행 · SPACE`}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ── EDIT MODE ──────────────────────────────────────────────
  return (
    <main className="min-h-screen" style={{ background: '#F5F6F8' }}>
      <div className="bg-white px-4 pt-12 pb-4" style={{ boxShadow: '0 1px 0 #E5E8EB' }}>
        <div className="max-w-md mx-auto">
          <div className="flex items-center gap-3 mb-4">
            <button
              onClick={() => router.push('/')}
              className="w-9 h-9 flex items-center justify-center rounded-full"
              style={{ background: '#F5F6F8', color: '#4E5968' }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6" /></svg>
            </button>
            <h1 className="text-lg font-bold flex-1 truncate" style={{ color: '#191F28' }}>{project.name}</h1>
          </div>
          <div className="flex gap-2 p-1 rounded-xl" style={{ background: '#F5F6F8' }}>
            <button
              className="flex-1 py-2.5 rounded-lg text-sm font-semibold transition-all"
              style={{ background: 'white', color: '#191F28', boxShadow: '0 1px 4px rgba(0,0,0,0.08)' }}
            >
              수정 모드
            </button>
            <button
              onClick={enterRunMode}
              className="flex-1 py-2.5 rounded-lg text-sm font-semibold transition-all"
              style={{ background: 'transparent', color: '#3182F6' }}
            >
              ▶ 실행 모드
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-md mx-auto px-4 pt-4 pb-36">
        {project.cues.length === 0 && !uploading ? (
          <div className="text-center py-16">
            <div className="text-5xl mb-4">🎵</div>
            <p className="font-medium" style={{ color: '#4E5968' }}>큐가 없어요</p>
            <p className="text-sm mt-1" style={{ color: '#8B95A1' }}>아래 버튼으로 MP3를 추가하세요</p>
          </div>
        ) : (
          <div className="space-y-2">
            {project.cues.map((cue, i) => (
              <div key={cue.id} className="bg-white rounded-2xl overflow-hidden" style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.06)' }}>
                {editingId === cue.id ? (
                  <div className="p-4 flex gap-2">
                    <input
                      autoFocus
                      value={editingName}
                      onChange={e => setEditingName(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') saveEdit(); if (e.key === 'Escape') setEditingId(null); }}
                      className="flex-1 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2"
                      style={{ background: '#F5F6F8', color: '#191F28' }}
                    />
                    <button onClick={saveEdit} className="px-3 py-2 rounded-xl text-sm font-semibold text-white" style={{ background: '#3182F6' }}>
                      저장
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center px-4 py-3.5">
                    <span className="text-sm font-bold w-7 flex-shrink-0" style={{ color: '#B0B8C1' }}>
                      {String(i + 1).padStart(2, '0')}
                    </span>
                    <div className="flex-1 min-w-0 mx-2 cursor-pointer" onClick={() => startEdit(cue)}>
                      <p className="font-semibold truncate text-sm" style={{ color: '#191F28' }}>{cue.name}</p>
                      <p className="text-xs truncate mt-0.5" style={{ color: '#8B95A1' }}>{cue.file_name}</p>
                    </div>
                    <div className="flex items-center gap-1 flex-shrink-0">
                      <button onClick={() => moveCue(i, 'up')} disabled={i === 0} className="w-8 h-8 flex items-center justify-center rounded-lg disabled:opacity-20" style={{ color: '#8B95A1' }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M18 15l-6-6-6 6" /></svg>
                      </button>
                      <button onClick={() => moveCue(i, 'down')} disabled={i === project.cues.length - 1} className="w-8 h-8 flex items-center justify-center rounded-lg disabled:opacity-20" style={{ color: '#8B95A1' }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M6 9l6 6 6-6" /></svg>
                      </button>
                      <button onClick={() => deleteCue(cue.id)} className="w-8 h-8 flex items-center justify-center rounded-lg" style={{ color: '#F04452' }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12" /></svg>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}

            {/* Upload progress card */}
            {uploading && (
              <div className="bg-white rounded-2xl p-4" style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.06)' }}>
                <div className="flex items-center justify-between mb-2">
                  <p className="text-sm font-medium truncate" style={{ color: '#191F28' }}>{uploadFileName}</p>
                  <span className="text-sm font-bold ml-2 flex-shrink-0" style={{ color: '#3182F6' }}>{uploadProgress}%</span>
                </div>
                <div className="h-1.5 rounded-full overflow-hidden" style={{ background: '#F5F6F8' }}>
                  <div
                    className="h-full rounded-full transition-all duration-200"
                    style={{ width: `${uploadProgress}%`, background: '#3182F6' }}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <input ref={fileInputRef} type="file" accept="audio/*,.mp3,.wav,.aac,.m4a,.flac,.ogg" multiple onChange={handleFileSelect} className="hidden" />

      <div className="fixed bottom-0 left-0 right-0 p-4 pb-8" style={{ background: 'linear-gradient(to top, #F5F6F8 70%, transparent)' }}>
        <div className="max-w-md mx-auto flex gap-3">
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="flex-1 py-4 rounded-2xl font-semibold active:scale-[0.98] transition-transform text-white disabled:opacity-50"
            style={{ background: '#3182F6', boxShadow: '0 4px 16px rgba(49,130,246,0.3)' }}
          >
            {uploading ? '업로드 중...' : '+ 큐 추가'}
          </button>
          {project.cues.length > 0 && (
            <button
              onClick={enterRunMode}
              className="flex-1 py-4 rounded-2xl font-semibold active:scale-[0.98] transition-transform"
              style={{ background: '#191F28', color: 'white' }}
            >
              ▶ 실행
            </button>
          )}
        </div>
      </div>
    </main>
  );
}

export default function ProjectPage() {
  return (
    <Suspense>
      <ProjectContent />
    </Suspense>
  );
}
