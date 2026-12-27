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
  fade_in: number;
  fade_out: number;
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
  const [isDragOver, setIsDragOver] = useState(false);
  const [expandedFade, setExpandedFade] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const dragCountRef = useRef(0);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stateRef = useRef({ nextIndex, project });
  stateRef.current = { nextIndex, project };

  async function loadProject() {
    const res = await fetch(`/api/projects/${id}`);
    if (!res.ok) { router.replace('/'); return; }
    const data = await res.json();
    // Ensure fade defaults
    data.cues = data.cues.map((c: Cue) => ({ ...c, fade_in: c.fade_in ?? 0, fade_out: c.fade_out ?? 0 }));
    setProject(data);
    setLoading(false);
  }

  useEffect(() => { loadProject(); }, [id]);

  // Audio playback with fade in/out
  function playAudio(cue: Cue, onEnd: () => void): HTMLAudioElement {
    const audio = new Audio(cue.file_url);
    audioRef.current = audio;

    if (cue.fade_in > 0) audio.volume = 0;

    audio.addEventListener('timeupdate', () => {
      const t = audio.currentTime;
      const dur = audio.duration || 999;
      const timeLeft = dur - t;

      // Fade in
      if (cue.fade_in > 0 && t < cue.fade_in) {
        audio.volume = Math.min(1, t / cue.fade_in);
      } else if (cue.fade_out > 0 && timeLeft <= cue.fade_out) {
        audio.volume = Math.max(0, timeLeft / cue.fade_out);
      } else {
        if (audio.volume < 1 && cue.fade_in > 0 && t >= cue.fade_in) audio.volume = 1;
      }
    });

    audio.onended = onEnd;
    audio.play().catch(console.error);
    return audio;
  }

  const jumpToCue = useCallback(async (index: number) => {
    const { project: proj } = stateRef.current;
    if (!proj || index < 0 || index >= proj.cues.length) return;

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
    }

    const cue = proj.cues[index];
    setPlayingIndex(index);
    setNextIndex(index + 1);

    playAudio(cue, () => setPlayingIndex(prev => prev === index ? null : prev));

    setTimeout(() => {
      listRef.current?.querySelector(`[data-run-index="${index + 1}"]`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 100);
  }, []);

  const fireCue = useCallback(() => {
    const { nextIndex: idx } = stateRef.current;
    jumpToCue(idx);
  }, [jumpToCue]);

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

  async function processFiles(files: File[]) {
    if (!project || !files.length) return;
    setUploading(true);
    const addedCues: Cue[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const cueId = crypto.randomUUID();
      const name = file.name.replace(/\.[^.]+$/, '');
      const position = project.cues.length + i;

      setUploadFileName(`${i + 1}/${files.length} — ${file.name}`);
      setUploadProgress(0);

      const blob = await upload(`projects/${project.id}/${cueId}-${file.name}`, file, {
        access: 'public',
        handleUploadUrl: '/api/upload',
        onUploadProgress: ({ loaded, total }: { loaded: number; total: number }) => {
          setUploadProgress(Math.round((loaded / total) * 100));
        },
      });

      await fetch(`/api/projects/${project.id}/cues`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cueId, name, fileName: file.name, fileUrl: blob.url, position }),
      });

      addedCues.push({ id: cueId, name, file_name: file.name, file_url: blob.url, position, fade_in: 0, fade_out: 0 });
    }

    setProject(prev => prev ? { ...prev, cues: [...prev.cues, ...addedCues] } : prev);
    setUploading(false);
    setUploadFileName('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function deleteCue(cueId: string) {
    if (!project) return;
    await fetch(`/api/projects/${project.id}/cues/${cueId}`, { method: 'DELETE' });
    setProject(prev => prev ? { ...prev, cues: prev.cues.filter(c => c.id !== cueId) } : prev);
  }

  function persistCues(cues: Cue[]) {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      if (!project) return;
      fetch(`/api/projects/${project.id}/cues`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cues: cues.map(c => ({ id: c.id, name: c.name, position: c.position, fade_in: c.fade_in, fade_out: c.fade_out })),
        }),
      });
    }, 600);
  }

  async function moveCue(index: number, dir: 'up' | 'down') {
    if (!project) return;
    const cues = [...project.cues];
    const target = dir === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= cues.length) return;
    [cues[index], cues[target]] = [cues[target], cues[index]];
    const updated = cues.map((c, i) => ({ ...c, position: i }));
    setProject(prev => prev ? { ...prev, cues: updated } : prev);
    persistCues(updated);
  }

  function updateFade(cueId: string, field: 'fade_in' | 'fade_out', value: number) {
    if (!project) return;
    const updated = project.cues.map(c => c.id === cueId ? { ...c, [field]: Math.max(0, value) } : c);
    setProject(prev => prev ? { ...prev, cues: updated } : prev);
    persistCues(updated);
  }

  async function saveEdit() {
    if (!project || !editingId) return;
    const name = editingName.trim() || (project.cues.find(c => c.id === editingId)?.name ?? '');
    const updated = project.cues.map(c => c.id === editingId ? { ...c, name } : c);
    setProject(prev => prev ? { ...prev, cues: updated } : prev);
    setEditingId(null);
    persistCues(updated);
  }

  // Drag & drop handlers
  function onDragEnter(e: React.DragEvent) {
    e.preventDefault();
    dragCountRef.current++;
    setIsDragOver(true);
  }
  function onDragLeave(e: React.DragEvent) {
    e.preventDefault();
    if (--dragCountRef.current <= 0) { dragCountRef.current = 0; setIsDragOver(false); }
  }
  function onDragOver(e: React.DragEvent) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }
  async function onDrop(e: React.DragEvent) {
    e.preventDefault();
    dragCountRef.current = 0;
    setIsDragOver(false);
    const files = Array.from(e.dataTransfer.files).filter(
      f => f.type.startsWith('audio/') || /\.(mp3|wav|aac|m4a|flac|ogg)$/i.test(f.name)
    );
    if (files.length) processFiles(files);
  }

  if (loading) return (
    <main className="min-h-screen" style={{ background: '#F5F6F8' }}>
      <div className="max-w-7xl mx-auto px-4 sm:px-8 pt-20 space-y-3">
        {[1, 2, 3].map(i => (
          <div key={i} className="bg-white rounded-2xl h-14 animate-pulse" style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.06)' }} />
        ))}
      </div>
    </main>
  );

  if (!project) return null;

  // ── RUN MODE ──────────────────────────────────────────────
  if (mode === 'run') {
    const finished = nextIndex >= project.cues.length && playingIndex === null;

    return (
      <div className="min-h-screen flex flex-col select-none" style={{ background: '#0D1117' }}>
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-8 lg:px-12 pt-10 pb-4">
          <button
            onClick={exitRunMode}
            className="flex items-center gap-1.5 text-sm font-medium px-3 py-1.5 rounded-full"
            style={{ background: 'rgba(255,255,255,0.08)', color: '#8B95A1' }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6" /></svg>
            수정
          </button>
          <p className="text-sm font-semibold" style={{ color: '#6E7681' }}>{project.name}</p>
          <button
            onClick={() => { setNextIndex(0); setPlayingIndex(null); if (audioRef.current) audioRef.current.pause(); }}
            className="text-sm font-medium px-3 py-1.5 rounded-full"
            style={{ background: 'rgba(255,255,255,0.08)', color: '#8B95A1' }}
          >
            처음으로
          </button>
        </div>

        {/* Cue list */}
        <div ref={listRef} className="flex-1 overflow-y-auto px-4 sm:px-8 lg:px-12 pb-32">
          {project.cues.length === 0 ? (
            <div className="text-center py-20" style={{ color: '#4E5968' }}>
              <p>큐가 없어요. 수정 모드에서 추가하세요.</p>
            </div>
          ) : (
            <div className="space-y-1.5 mt-2 max-w-4xl mx-auto">
              {project.cues.map((cue, i) => {
                const isPlaying = playingIndex === i;
                const isNext = i === nextIndex && !finished;
                const isDone = i < nextIndex && !isPlaying;

                return (
                  <div
                    key={cue.id}
                    data-run-index={i}
                    onClick={() => jumpToCue(i)}
                    className="flex items-center gap-4 px-4 sm:px-6 py-4 rounded-2xl transition-all duration-150 cursor-pointer"
                    style={{
                      background: isNext ? 'rgba(49,130,246,0.15)' : isPlaying ? 'rgba(5,192,114,0.12)' : 'rgba(255,255,255,0.03)',
                      border: isNext ? '1.5px solid rgba(49,130,246,0.5)' : isPlaying ? '1.5px solid rgba(5,192,114,0.5)' : '1.5px solid transparent',
                      opacity: isDone ? 0.3 : 1,
                    }}
                  >
                    {/* Status icon */}
                    <div className="w-7 h-7 flex-shrink-0 flex items-center justify-center">
                      {isPlaying ? (
                        <span className="relative flex h-3 w-3">
                          <span className="animate-ping absolute h-full w-full rounded-full opacity-75" style={{ background: '#05C072' }} />
                          <span className="relative rounded-full h-3 w-3" style={{ background: '#05C072' }} />
                        </span>
                      ) : isDone ? (
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#4E5968" strokeWidth="2.5"><polyline points="20 6 9 17 4 12" /></svg>
                      ) : isNext ? (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="#3182F6"><polygon points="5 3 19 12 5 21 5 3" /></svg>
                      ) : (
                        <span className="w-1.5 h-1.5 rounded-full" style={{ background: '#30363D' }} />
                      )}
                    </div>

                    {/* Cue info */}
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold truncate" style={{
                        color: isNext ? '#3182F6' : isPlaying ? '#05C072' : '#CDD5DE',
                        fontSize: isNext ? '1.05rem' : '0.95rem',
                      }}>
                        {cue.name}
                      </p>
                      <p className="text-xs mt-0.5 truncate" style={{ color: '#4A5568' }}>
                        {String(i + 1).padStart(2, '0')} · {cue.file_name}
                        {(cue.fade_in > 0 || cue.fade_out > 0) && (
                          <span className="ml-2 opacity-60">
                            {cue.fade_in > 0 && `↑${cue.fade_in}s`}{cue.fade_in > 0 && cue.fade_out > 0 && ' '}{cue.fade_out > 0 && `↓${cue.fade_out}s`}
                          </span>
                        )}
                      </p>
                    </div>

                    {/* Badge */}
                    {isPlaying && <span className="text-xs font-semibold px-2 py-0.5 rounded-full flex-shrink-0" style={{ background: 'rgba(5,192,114,0.15)', color: '#05C072' }}>재생 중</span>}
                    {isNext && <span className="text-xs font-semibold px-2 py-0.5 rounded-full flex-shrink-0" style={{ background: 'rgba(49,130,246,0.15)', color: '#3182F6' }}>다음</span>}
                  </div>
                );
              })}
              {finished && (
                <div className="text-center py-10" style={{ color: '#4E5968' }}>
                  <p className="text-3xl mb-2">🎉</p>
                  <p className="font-medium">모든 큐 완료</p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Fire button */}
        {!finished && project.cues.length > 0 && (
          <div className="fixed bottom-0 left-0 right-0 p-4 pb-8 sm:pb-6">
            <div className="max-w-2xl mx-auto">
              <button
                onClick={fireCue}
                className="w-full py-5 rounded-2xl font-bold text-xl text-white transition-transform active:scale-[0.98]"
                style={{ background: 'linear-gradient(135deg, #3182F6, #1a6de8)', boxShadow: '0 6px 24px rgba(49,130,246,0.45)' }}
              >
                {nextIndex < project.cues.length
                  ? `큐 ${nextIndex + 1} 실행 · SPACE`
                  : '처음으로 돌아가기'}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ── EDIT MODE ──────────────────────────────────────────────
  return (
    <main
      className="min-h-screen"
      style={{ background: isDragOver ? '#EFF6FF' : '#F5F6F8', transition: 'background 0.15s' }}
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      {/* Drag overlay */}
      {isDragOver && (
        <div className="fixed inset-0 z-50 flex items-center justify-center pointer-events-none">
          <div className="bg-white rounded-3xl px-10 py-8 text-center shadow-2xl border-2 border-blue-400">
            <div className="text-5xl mb-3">🎵</div>
            <p className="text-xl font-bold" style={{ color: '#3182F6' }}>여기에 놓으세요</p>
            <p className="text-sm mt-1" style={{ color: '#8B95A1' }}>오디오 파일을 드롭하면 큐가 추가됩니다</p>
          </div>
        </div>
      )}

      {/* Sticky header */}
      <div className="sticky top-0 z-10 bg-white" style={{ boxShadow: '0 1px 0 #E5E8EB' }}>
        <div className="max-w-7xl mx-auto px-4 sm:px-8 lg:px-12 py-3 sm:py-4">
          <div className="flex items-center gap-3 sm:gap-6">
            <button
              onClick={() => router.push('/')}
              className="w-9 h-9 flex-shrink-0 flex items-center justify-center rounded-full"
              style={{ background: '#F5F6F8', color: '#4E5968' }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6" /></svg>
            </button>
            <h1 className="text-lg font-bold flex-1 truncate" style={{ color: '#191F28' }}>{project.name}</h1>

            {/* Mode toggle */}
            <div className="flex gap-1.5 p-1 rounded-xl flex-shrink-0" style={{ background: '#F5F6F8' }}>
              <button
                className="px-4 py-2 rounded-lg text-sm font-semibold transition-all"
                style={{ background: 'white', color: '#191F28', boxShadow: '0 1px 4px rgba(0,0,0,0.08)' }}
              >
                수정
              </button>
              <button
                onClick={enterRunMode}
                className="px-4 py-2 rounded-lg text-sm font-semibold transition-all"
                style={{ background: 'transparent', color: '#3182F6' }}
              >
                ▶ 실행
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-8 lg:px-12 pt-5 pb-36">

        {/* Desktop table header */}
        {project.cues.length > 0 && (
          <div
            className="hidden md:grid items-center gap-4 px-5 py-2 mb-1 text-xs font-semibold uppercase tracking-wider"
            style={{ gridTemplateColumns: '2.5rem 1fr 11rem 6.5rem 6.5rem 7rem', color: '#8B95A1' }}
          >
            <span>#</span>
            <span>큐 이름</span>
            <span>파일</span>
            <span>페이드 인</span>
            <span>페이드 아웃</span>
            <span></span>
          </div>
        )}

        {/* Empty state */}
        {project.cues.length === 0 && !uploading ? (
          <div
            className={`flex flex-col items-center justify-center py-24 rounded-3xl border-2 border-dashed transition-colors cursor-pointer`}
            style={{ borderColor: isDragOver ? '#3182F6' : '#E5E8EB' }}
            onClick={() => fileInputRef.current?.click()}
          >
            <div className="text-5xl mb-4">🎵</div>
            <p className="font-semibold text-lg" style={{ color: '#4E5968' }}>큐가 없어요</p>
            <p className="text-sm mt-1" style={{ color: '#8B95A1' }}>파일을 드래그하거나 클릭해서 추가하세요</p>
          </div>
        ) : (
          <div className="space-y-2">
            {project.cues.map((cue, i) => (
              <div
                key={cue.id}
                className="bg-white rounded-2xl overflow-hidden transition-shadow hover:shadow-sm"
                style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}
              >
                {/* ── DESKTOP ROW ── */}
                {editingId === cue.id ? (
                  <div
                    className="hidden md:grid items-center gap-4 px-5 py-3"
                    style={{ gridTemplateColumns: '2.5rem 1fr 11rem 6.5rem 6.5rem 7rem' }}
                  >
                    <span className="text-sm font-bold" style={{ color: '#B0B8C1' }}>{String(i + 1).padStart(2, '0')}</span>
                    <input
                      autoFocus
                      value={editingName}
                      onChange={e => setEditingName(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') saveEdit(); if (e.key === 'Escape') setEditingId(null); }}
                      onBlur={saveEdit}
                      className="rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
                      style={{ background: '#F5F6F8', color: '#191F28', border: 'none' }}
                    />
                    <span />
                    <span />
                    <span />
                    <button onClick={saveEdit} className="px-3 py-1.5 rounded-lg text-sm font-semibold text-white" style={{ background: '#3182F6' }}>저장</button>
                  </div>
                ) : (
                  <div
                    className="hidden md:grid items-center gap-4 px-5 py-3"
                    style={{ gridTemplateColumns: '2.5rem 1fr 11rem 6.5rem 6.5rem 7rem' }}
                  >
                    <span className="text-sm font-bold" style={{ color: '#B0B8C1' }}>{String(i + 1).padStart(2, '0')}</span>

                    <span
                      className="font-semibold text-sm truncate cursor-pointer hover:text-blue-500 transition-colors"
                      style={{ color: '#191F28' }}
                      onClick={() => { setEditingId(cue.id); setEditingName(cue.name); }}
                    >
                      {cue.name}
                    </span>

                    <span className="text-xs truncate" style={{ color: '#8B95A1' }}>{cue.file_name}</span>

                    {/* Fade In */}
                    <div className="flex items-center gap-1">
                      <input
                        type="number" min={0} max={60} step={0.1}
                        value={cue.fade_in}
                        onChange={e => updateFade(cue.id, 'fade_in', parseFloat(e.target.value) || 0)}
                        className="w-14 text-sm text-center rounded-lg py-1 focus:outline-none focus:ring-2 focus:ring-blue-400"
                        style={{ background: '#F5F6F8', color: '#191F28', border: 'none' }}
                      />
                      <span className="text-xs" style={{ color: '#8B95A1' }}>s</span>
                    </div>

                    {/* Fade Out */}
                    <div className="flex items-center gap-1">
                      <input
                        type="number" min={0} max={60} step={0.1}
                        value={cue.fade_out}
                        onChange={e => updateFade(cue.id, 'fade_out', parseFloat(e.target.value) || 0)}
                        className="w-14 text-sm text-center rounded-lg py-1 focus:outline-none focus:ring-2 focus:ring-blue-400"
                        style={{ background: '#F5F6F8', color: '#191F28', border: 'none' }}
                      />
                      <span className="text-xs" style={{ color: '#8B95A1' }}>s</span>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-1 justify-end">
                      <button onClick={() => moveCue(i, 'up')} disabled={i === 0} className="w-7 h-7 flex items-center justify-center rounded-lg disabled:opacity-20 hover:bg-gray-100" style={{ color: '#8B95A1' }}>
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M18 15l-6-6-6 6" /></svg>
                      </button>
                      <button onClick={() => moveCue(i, 'down')} disabled={i === project.cues.length - 1} className="w-7 h-7 flex items-center justify-center rounded-lg disabled:opacity-20 hover:bg-gray-100" style={{ color: '#8B95A1' }}>
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M6 9l6 6 6-6" /></svg>
                      </button>
                      <button onClick={() => deleteCue(cue.id)} className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-red-50" style={{ color: '#F04452' }}>
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12" /></svg>
                      </button>
                    </div>
                  </div>
                )}

                {/* ── MOBILE CARD ── */}
                <div className="md:hidden">
                  {editingId === cue.id ? (
                    <div className="p-4 flex gap-2">
                      <input
                        autoFocus
                        value={editingName}
                        onChange={e => setEditingName(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') saveEdit(); if (e.key === 'Escape') setEditingId(null); }}
                        onBlur={saveEdit}
                        className="flex-1 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
                        style={{ background: '#F5F6F8', color: '#191F28', border: 'none' }}
                      />
                      <button onClick={saveEdit} className="px-3 py-2 rounded-xl text-sm font-semibold text-white" style={{ background: '#3182F6' }}>저장</button>
                    </div>
                  ) : (
                    <div className="flex items-center px-4 py-3.5">
                      <span className="text-sm font-bold w-7 flex-shrink-0" style={{ color: '#B0B8C1' }}>{String(i + 1).padStart(2, '0')}</span>
                      <div className="flex-1 min-w-0 mx-2 cursor-pointer" onClick={() => { setEditingId(cue.id); setEditingName(cue.name); }}>
                        <p className="font-semibold truncate text-sm" style={{ color: '#191F28' }}>{cue.name}</p>
                        <p className="text-xs truncate mt-0.5" style={{ color: '#8B95A1' }}>{cue.file_name}</p>
                      </div>
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <button
                          onClick={() => setExpandedFade(expandedFade === cue.id ? null : cue.id)}
                          className="w-8 h-8 flex items-center justify-center rounded-lg"
                          style={{ color: (cue.fade_in > 0 || cue.fade_out > 0) ? '#3182F6' : '#B0B8C1' }}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M12 20h9M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z" />
                          </svg>
                        </button>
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

                  {/* Mobile fade expand */}
                  {expandedFade === cue.id && (
                    <div className="border-t px-4 py-3 flex gap-6" style={{ borderColor: '#F5F6F8' }}>
                      <div className="flex flex-col gap-1">
                        <label className="text-xs font-medium" style={{ color: '#8B95A1' }}>페이드 인 (s)</label>
                        <input
                          type="number" min={0} max={60} step={0.1}
                          value={cue.fade_in}
                          onChange={e => updateFade(cue.id, 'fade_in', parseFloat(e.target.value) || 0)}
                          className="w-20 text-sm text-center rounded-lg py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-400"
                          style={{ background: '#F5F6F8', color: '#191F28', border: 'none' }}
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-xs font-medium" style={{ color: '#8B95A1' }}>페이드 아웃 (s)</label>
                        <input
                          type="number" min={0} max={60} step={0.1}
                          value={cue.fade_out}
                          onChange={e => updateFade(cue.id, 'fade_out', parseFloat(e.target.value) || 0)}
                          className="w-20 text-sm text-center rounded-lg py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-400"
                          style={{ background: '#F5F6F8', color: '#191F28', border: 'none' }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))}

            {/* Upload progress card */}
            {uploading && (
              <div className="bg-white rounded-2xl p-4" style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
                <div className="flex items-center justify-between mb-2">
                  <p className="text-sm font-medium truncate" style={{ color: '#191F28' }}>{uploadFileName}</p>
                  <span className="text-sm font-bold ml-2 flex-shrink-0" style={{ color: '#3182F6' }}>{uploadProgress}%</span>
                </div>
                <div className="h-1.5 rounded-full overflow-hidden" style={{ background: '#F5F6F8' }}>
                  <div className="h-full rounded-full transition-all duration-200" style={{ width: `${uploadProgress}%`, background: '#3182F6' }} />
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <input ref={fileInputRef} type="file" accept="audio/*,.mp3,.wav,.aac,.m4a,.flac,.ogg" multiple onChange={e => processFiles(Array.from(e.target.files ?? []))} className="hidden" />

      {/* Bottom bar */}
      <div className="fixed bottom-0 left-0 right-0 p-4 pb-6 sm:pb-5" style={{ background: 'linear-gradient(to top, #F5F6F8 70%, transparent)' }}>
        <div className="max-w-7xl mx-auto flex gap-3">
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="flex-1 sm:flex-none sm:px-8 py-4 rounded-2xl font-semibold text-white active:scale-[0.98] transition-transform disabled:opacity-50"
            style={{ background: '#3182F6', boxShadow: '0 4px 16px rgba(49,130,246,0.3)' }}
          >
            {uploading ? '업로드 중...' : '+ 큐 추가'}
          </button>
          {project.cues.length > 0 && (
            <button
              onClick={enterRunMode}
              className="flex-1 sm:flex-none sm:px-8 py-4 rounded-2xl font-semibold active:scale-[0.98] transition-transform"
              style={{ background: '#191F28', color: 'white' }}
            >
              ▶ 실행 모드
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
