'use client';

import { useState, useEffect, useRef, useCallback, Suspense } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { upload } from '@vercel/blob/client';

interface CueFile {
  id: string;
  cue_id: string;
  file_name: string;
  file_url: string;
  volume: number;
  position: number;
}

interface Cue {
  id: string;
  name: string;
  position: number;
  fade_in: number;
  fade_out: number;
  files: CueFile[];
}

interface Project {
  id: string;
  name: string;
  cues: Cue[];
}

type Mode = 'edit' | 'run';

// Pre-compute waveform data from audio URL
async function computeWaveform(url: string, bars = 120): Promise<number[]> {
  try {
    const res = await fetch(url, { mode: 'cors' });
    const buf = await res.arrayBuffer();
    const ctx = new OfflineAudioContext(1, 1, 44100);
    const decoded = await ctx.decodeAudioData(buf);
    const ch = decoded.getChannelData(0);
    const block = Math.floor(ch.length / bars);
    return Array.from({ length: bars }, (_, i) => {
      let peak = 0;
      for (let j = i * block; j < (i + 1) * block; j++) {
        const v = Math.abs(ch[j] || 0);
        if (v > peak) peak = v;
      }
      return peak;
    });
  } catch {
    return [];
  }
}

function WaveformBar({
  waveform, progress, isLoading, color = '#3182F6', dimColor = '#1E2A3A',
}: {
  waveform: number[]; progress: number; isLoading: boolean;
  color?: string; dimColor?: string;
}) {
  if (isLoading) {
    return (
      <div className="h-10 flex items-center gap-0.5 opacity-40">
        {Array.from({ length: 30 }).map((_, i) => (
          <div key={i} className="flex-1 rounded-full animate-pulse" style={{ height: `${20 + (i % 7) * 8}%`, background: dimColor }} />
        ))}
      </div>
    );
  }
  if (!waveform.length) return null;

  const played = Math.floor(waveform.length * progress);
  return (
    <svg viewBox={`0 0 ${waveform.length * 3} 32`} className="w-full h-10" preserveAspectRatio="none">
      {waveform.map((v, i) => {
        const h = Math.max(2, v * 30);
        return (
          <rect
            key={i} x={i * 3} y={(32 - h) / 2} width={2} height={h}
            fill={i < played ? color : dimColor} rx={1}
          />
        );
      })}
    </svg>
  );
}

function ProjectContent() {
  const { id } = useParams() as { id: string };
  const router = useRouter();

  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<Mode>('edit');
  const [nextIndex, setNextIndex] = useState(0);
  const [playingIndex, setPlayingIndex] = useState<number | null>(null);

  // Edit mode state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [expandedCue, setExpandedCue] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadInfo, setUploadInfo] = useState('');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isDragOver, setIsDragOver] = useState(false);
  const [addingFileTo, setAddingFileTo] = useState<string | null>(null);

  // Cue reorder drag state
  const [cueDragId, setCueDragId] = useState<string | null>(null);
  const [cueDragOverId, setCueDragOverId] = useState<string | null>(null);
  const [cueDragOverPos, setCueDragOverPos] = useState<'before' | 'after'>('before');

  // Run mode state
  const [playingProgress, setPlayingProgress] = useState<Record<string, number>>({});
  const [waveforms, setWaveforms] = useState<Record<string, number[]>>({});
  const [waveformLoading, setWaveformLoading] = useState<Record<string, boolean>>({});
  const [playingDurations, setPlayingDurations] = useState<Record<string, number>>({});

  const audiosRef = useRef<HTMLAudioElement[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const addFileInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const dragCountRef = useRef(0);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const progressTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stateRef = useRef({ nextIndex, project });
  stateRef.current = { nextIndex, project };

  async function loadProject() {
    const res = await fetch(`/api/projects/${id}`);
    if (!res.ok) { router.replace('/'); return; }
    const data = await res.json();
    data.cues = data.cues.map((c: Cue) => ({
      ...c,
      fade_in: c.fade_in ?? 0,
      fade_out: c.fade_out ?? 0,
      files: c.files ?? [],
    }));
    setProject(data);
    setLoading(false);
  }

  useEffect(() => { loadProject(); }, [id]);

  // Stop all audio
  function stopAll() {
    audiosRef.current.forEach(a => { a.pause(); a.onended = null; a.ontimeupdate = null; });
    audiosRef.current = [];
    if (progressTimerRef.current) clearInterval(progressTimerRef.current);
    setPlayingIndex(null);
    setPlayingProgress({});
  }

  // ESC key → stop
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') stopAll();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Load waveform for a cue file
  async function ensureWaveform(fileId: string, fileUrl: string) {
    if (waveforms[fileId] || waveformLoading[fileId]) return;
    setWaveformLoading(prev => ({ ...prev, [fileId]: true }));
    const data = await computeWaveform(fileUrl);
    setWaveforms(prev => ({ ...prev, [fileId]: data }));
    setWaveformLoading(prev => ({ ...prev, [fileId]: false }));
  }

  const jumpToCue = useCallback(async (index: number) => {
    const { project: proj } = stateRef.current;
    if (!proj || index < 0 || index >= proj.cues.length) return;

    stopAll();

    const cue = proj.cues[index];
    if (!cue.files.length) {
      setNextIndex(index + 1);
      return;
    }

    setPlayingIndex(index);
    setNextIndex(index + 1);
    setPlayingProgress({});

    // Pre-load waveforms
    cue.files.forEach(f => ensureWaveform(f.id, f.file_url));

    const newAudios: HTMLAudioElement[] = [];
    let finishedCount = 0;

    for (const file of cue.files) {
      const audio = new Audio(file.file_url);
      audio.volume = file.volume ?? 1;
      if (cue.fade_in > 0) audio.volume = 0;

      audio.addEventListener('timeupdate', () => {
        const t = audio.currentTime;
        const dur = audio.duration || 1;
        const left = dur - t;
        // Fade in
        if (cue.fade_in > 0 && t < cue.fade_in) {
          audio.volume = Math.min(file.volume ?? 1, (t / cue.fade_in) * (file.volume ?? 1));
        } else if (cue.fade_out > 0 && left <= cue.fade_out) {
          audio.volume = Math.max(0, (left / cue.fade_out) * (file.volume ?? 1));
        } else if (cue.fade_in > 0 && t >= cue.fade_in) {
          audio.volume = file.volume ?? 1;
        }
        setPlayingProgress(prev => ({ ...prev, [file.id]: t / dur }));
        setPlayingDurations(prev => ({ ...prev, [file.id]: dur }));
      });

      audio.onended = () => {
        finishedCount++;
        if (finishedCount === cue.files.length) {
          setPlayingIndex(prev => prev === index ? null : prev);
        }
      };

      await audio.play().catch(console.error);
      newAudios.push(audio);
    }

    audiosRef.current = newAudios;

    setTimeout(() => {
      listRef.current?.querySelector(`[data-run-index="${index + 1}"]`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
  }, []);

  const fireCue = useCallback(() => {
    jumpToCue(stateRef.current.nextIndex);
  }, [jumpToCue]);

  // Spacebar
  useEffect(() => {
    if (mode !== 'run') return;
    const handler = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat) { e.preventDefault(); fireCue(); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [mode, fireCue]);

  function setFavicon(href: string) {
    const link = document.querySelector("link[rel~='icon']") as HTMLLinkElement | null;
    if (link) link.href = href;
  }

  function enterRunMode() {
    stopAll();
    setNextIndex(0);
    setMode('run');
    setFavicon('/favicon-run.svg');
  }

  function exitRunMode() {
    stopAll();
    setMode('edit');
    setFavicon('/favicon.svg');
  }

  // Upload audio and add as new cue, or add to existing cue
  async function processFiles(files: File[], targetCueId?: string) {
    if (!project || !files.length) return;
    setUploading(true);

    if (targetCueId) {
      // Add files to existing cue
      const addedFiles: CueFile[] = [];
      const cue = project.cues.find(c => c.id === targetCueId);
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const fileId = crypto.randomUUID();
        const pos = (cue?.files.length ?? 0) + i;
        setUploadInfo(`${file.name} (${i + 1}/${files.length})`);
        setUploadProgress(0);
        const blob = await upload(`projects/${project.id}/${fileId}-${file.name}`, file, {
          access: 'public', handleUploadUrl: '/api/upload',
          onUploadProgress: ({ loaded, total }: { loaded: number; total: number }) =>
            setUploadProgress(Math.round((loaded / total) * 100)),
        });
        await fetch(`/api/projects/${project.id}/cues/${targetCueId}/files`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileId, fileName: file.name, fileUrl: blob.url, volume: 1.0, position: pos }),
        });
        addedFiles.push({ id: fileId, cue_id: targetCueId, file_name: file.name, file_url: blob.url, volume: 1.0, position: pos });
      }
      setProject(prev => prev ? {
        ...prev,
        cues: prev.cues.map(c => c.id === targetCueId ? { ...c, files: [...c.files, ...addedFiles] } : c),
      } : prev);
    } else {
      // Create a new cue per file
      const newCues: Cue[] = [];
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const cueId = crypto.randomUUID();
        const fileId = crypto.randomUUID();
        const cueName = file.name.replace(/\.[^.]+$/, '');
        const pos = project.cues.length + i;
        setUploadInfo(`${file.name} (${i + 1}/${files.length})`);
        setUploadProgress(0);
        const blob = await upload(`projects/${project.id}/${fileId}-${file.name}`, file, {
          access: 'public', handleUploadUrl: '/api/upload',
          onUploadProgress: ({ loaded, total }: { loaded: number; total: number }) =>
            setUploadProgress(Math.round((loaded / total) * 100)),
        });
        await fetch(`/api/projects/${project.id}/cues`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cueId, cueName, position: pos, fileId, fileName: file.name, fileUrl: blob.url }),
        });
        newCues.push({ id: cueId, name: cueName, position: pos, fade_in: 0, fade_out: 0, files: [{ id: fileId, cue_id: cueId, file_name: file.name, file_url: blob.url, volume: 1.0, position: 0 }] });
      }
      setProject(prev => prev ? { ...prev, cues: [...prev.cues, ...newCues] } : prev);
    }

    setUploading(false);
    setUploadInfo('');
    setAddingFileTo(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (addFileInputRef.current) addFileInputRef.current.value = '';
  }

  async function deleteCue(cueId: string) {
    if (!project) return;
    await fetch(`/api/projects/${project.id}/cues/${cueId}`, { method: 'DELETE' });
    setProject(prev => prev ? { ...prev, cues: prev.cues.filter(c => c.id !== cueId) } : prev);
  }

  async function deleteCueFile(cueId: string, fileId: string) {
    if (!project) return;
    await fetch(`/api/projects/${project.id}/cues/${cueId}/files/${fileId}`, { method: 'DELETE' });
    setProject(prev => {
      if (!prev) return prev;
      const cues = prev.cues.map(c => c.id === cueId ? { ...c, files: c.files.filter(f => f.id !== fileId) } : c);
      return { ...prev, cues };
    });
  }

  function persistCues(cues: Cue[]) {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      if (!project) return;
      fetch(`/api/projects/${project.id}/cues`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cues: cues.map(c => ({ id: c.id, name: c.name, position: c.position, fade_in: c.fade_in, fade_out: c.fade_out })) }),
      });
    }, 500);
  }

  function moveCue(index: number, dir: 'up' | 'down') {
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
    const existing = project.cues.find(c => c.id === editingId);
    const name = editingName.trim() || existing?.name || '';
    const updated = project.cues.map(c => c.id === editingId ? { ...c, name } : c);
    setProject(prev => prev ? { ...prev, cues: updated } : prev);
    setEditingId(null);
    persistCues(updated);
  }

  // Cue reorder drag handlers
  function onCueDragStart(e: React.DragEvent, cueId: string) {
    setCueDragId(cueId);
    e.dataTransfer.setData('application/x-cue-id', cueId);
    e.dataTransfer.effectAllowed = 'move';
  }

  function onCueDragEnd() {
    setCueDragId(null);
    setCueDragOverId(null);
  }

  function onCueDragOver(e: React.DragEvent, cueId: string) {
    if (!e.dataTransfer.types.includes('application/x-cue-id')) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setCueDragOverId(cueId);
    setCueDragOverPos(e.clientY < rect.top + rect.height / 2 ? 'before' : 'after');
  }

  function onCueDrop(e: React.DragEvent, targetCueId: string) {
    e.preventDefault();
    e.stopPropagation();
    const draggedId = e.dataTransfer.getData('application/x-cue-id');
    setCueDragId(null);
    setCueDragOverId(null);
    if (!draggedId || !project || draggedId === targetCueId) return;
    const cues = [...project.cues];
    const fromIdx = cues.findIndex(c => c.id === draggedId);
    if (fromIdx === -1) return;
    const [moved] = cues.splice(fromIdx, 1);
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const insertAfter = e.clientY >= rect.top + rect.height / 2;
    let toIdx = cues.findIndex(c => c.id === targetCueId);
    if (insertAfter) toIdx++;
    cues.splice(toIdx, 0, moved);
    const updated = cues.map((c, i) => ({ ...c, position: i }));
    setProject(prev => prev ? { ...prev, cues: updated } : prev);
    persistCues(updated);
  }

  // File drag & drop (page-level)
  const onDragEnter = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.some(t => t === 'Files')) return;
    e.preventDefault(); dragCountRef.current++; setIsDragOver(true);
  };
  const onDragLeave = (e: React.DragEvent) => { e.preventDefault(); if (--dragCountRef.current <= 0) { dragCountRef.current = 0; setIsDragOver(false); } };
  const onDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('application/x-cue-id')) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
  };
  const onDrop = async (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('application/x-cue-id')) return;
    e.preventDefault();
    dragCountRef.current = 0;
    setIsDragOver(false);
    const files = Array.from(e.dataTransfer.files).filter(
      f => f.type.startsWith('audio/') || /\.(mp3|wav|aac|m4a|flac|ogg)$/i.test(f.name)
    );
    if (files.length) processFiles(files);
  };

  function fmt(secs: number) {
    if (!secs || isNaN(secs)) return '0:00';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  }

  if (loading) return (
    <div className="min-h-screen flex items-center justify-center" style={{ background: '#F5F6F8' }}>
      <div className="space-y-3 w-full max-w-3xl px-8">
        {[1, 2, 3].map(i => <div key={i} className="bg-white rounded-2xl h-14 animate-pulse" />)}
      </div>
    </div>
  );

  if (!project) return null;

  // ── RUN MODE ─────────────────────────────────────────────────────────────
  if (mode === 'run') {
    const finished = nextIndex >= project.cues.length && playingIndex === null;
    return (
      <div className="mode-enter min-h-screen flex flex-col select-none" style={{ background: '#0D1117' }}>
        {/* Header */}
        <div className="flex items-center gap-3 sm:gap-6 px-4 sm:px-8 lg:px-12 pt-6 pb-3 border-b" style={{ borderColor: '#1C2128' }}>
          <button onClick={() => router.push('/')}
            className="w-9 h-9 flex-shrink-0 flex items-center justify-center rounded-full"
            style={{ background: 'rgba(255,255,255,0.07)', color: '#6E7681' }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6" /></svg>
          </button>
          <h1 className="text-base font-bold flex-1 truncate" style={{ color: '#8B95A1' }}>{project.name}</h1>
          {/* Mode toggle */}
          <div className="flex gap-1 p-1 rounded-xl flex-shrink-0" style={{ background: 'rgba(255,255,255,0.07)' }}>
            <button onClick={exitRunMode}
              className="px-4 py-2 rounded-lg text-sm font-semibold transition-all"
              style={{ color: '#6E7681' }}>
              수정
            </button>
            <button
              className="px-4 py-2 rounded-lg text-sm font-semibold"
              style={{ background: 'rgba(255,255,255,0.12)', color: '#E6EDF3', boxShadow: '0 1px 4px rgba(0,0,0,0.3)' }}>
              ▶ 실행
            </button>
          </div>
        </div>

        {/* Cue list */}
        <div ref={listRef} className="flex-1 overflow-y-auto px-4 sm:px-8 lg:px-12 py-4 pb-32">
          <div className="max-w-4xl mx-auto space-y-2">
            {project.cues.map((cue, i) => {
              const isPlaying = playingIndex === i;
              const isNext = i === nextIndex && !finished;
              const isDone = i < nextIndex && !isPlaying;

              return (
                <div
                  key={cue.id}
                  data-run-index={i}
                  onClick={() => jumpToCue(i)}
                  className="rounded-2xl overflow-hidden transition-all duration-150 cursor-pointer"
                  style={{
                    background: isNext ? 'rgba(49,130,246,0.14)' : isPlaying ? 'rgba(5,192,114,0.10)' : 'rgba(255,255,255,0.03)',
                    border: `1.5px solid ${isNext ? 'rgba(49,130,246,0.45)' : isPlaying ? 'rgba(5,192,114,0.45)' : 'transparent'}`,
                    opacity: isDone ? 0.28 : 1,
                  }}
                >
                  {/* Cue header row */}
                  <div className="flex items-center gap-3 px-4 sm:px-5 py-3.5">
                    {/* Status */}
                    <div className="w-6 h-6 flex-shrink-0 flex items-center justify-center">
                      {isPlaying ? (
                        <span className="relative flex h-2.5 w-2.5">
                          <span className="animate-ping absolute h-full w-full rounded-full opacity-75" style={{ background: '#05C072' }} />
                          <span className="relative rounded-full h-2.5 w-2.5" style={{ background: '#05C072' }} />
                        </span>
                      ) : isDone ? (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#4E5968" strokeWidth="2.5"><polyline points="20 6 9 17 4 12" /></svg>
                      ) : isNext ? (
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="#3182F6"><polygon points="5 3 19 12 5 21 5 3" /></svg>
                      ) : (
                        <span className="w-1.5 h-1.5 rounded-full" style={{ background: '#30363D' }} />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold truncate" style={{
                        color: isNext ? '#3182F6' : isPlaying ? '#05C072' : '#CDD5DE',
                        fontSize: isNext ? '1.05rem' : '0.95rem',
                      }}>
                        {cue.name}
                      </p>
                      <p className="text-xs mt-0.5" style={{ color: '#4A5568' }}>
                        {String(i + 1).padStart(2, '0')} · {cue.files.length}개 파일
                        {(cue.fade_in > 0 || cue.fade_out > 0) && (
                          <span className="ml-2 opacity-60">
                            {cue.fade_in > 0 && `↑${cue.fade_in}s`} {cue.fade_out > 0 && `↓${cue.fade_out}s`}
                          </span>
                        )}
                      </p>
                    </div>
                    {isPlaying && <span className="text-xs font-semibold px-2 py-0.5 rounded-full flex-shrink-0" style={{ background: 'rgba(5,192,114,0.15)', color: '#05C072' }}>재생 중</span>}
                    {isNext && <span className="text-xs font-semibold px-2 py-0.5 rounded-full flex-shrink-0" style={{ background: 'rgba(49,130,246,0.15)', color: '#3182F6' }}>다음</span>}
                  </div>

                  {/* Per-file progress (shown when playing) */}
                  {isPlaying && cue.files.map(file => {
                    const prog = playingProgress[file.id] ?? 0;
                    const dur = playingDurations[file.id] ?? 0;
                    const elapsed = prog * dur;
                    return (
                      <div key={file.id} className="px-4 sm:px-5 pb-3" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs truncate" style={{ color: '#6E7681' }}>{file.file_name}</span>
                          <span className="text-xs font-mono flex-shrink-0 ml-2" style={{ color: '#6E7681' }}>
                            {fmt(elapsed)} / {fmt(dur)}
                          </span>
                        </div>
                        <WaveformBar
                          waveform={waveforms[file.id] ?? []}
                          progress={prog}
                          isLoading={!!waveformLoading[file.id]}
                          color="#05C072"
                          dimColor="#1C3028"
                        />
                        {/* Progress bar */}
                        <div className="mt-1.5 h-1 rounded-full overflow-hidden" style={{ background: '#1C2128' }}>
                          <div className="h-full rounded-full transition-all" style={{ width: `${prog * 100}%`, background: '#05C072' }} />
                        </div>
                      </div>
                    );
                  })}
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
        </div>

        {/* Fire button */}
        {!finished && project.cues.length > 0 && (
          <div className="fixed bottom-0 left-0 right-0 p-4 pb-8 sm:pb-6">
            <div className="max-w-2xl mx-auto flex gap-3">
              <button
                onClick={fireCue}
                className="flex-1 py-5 rounded-2xl font-bold text-xl text-white transition-transform active:scale-[0.98]"
                style={{ background: 'linear-gradient(135deg, #3182F6, #1a6de8)', boxShadow: '0 6px 24px rgba(49,130,246,0.45)' }}
              >
                {nextIndex < project.cues.length ? `큐 ${nextIndex + 1} 실행 · SPACE` : ''}
              </button>
              <button
                onClick={stopAll}
                className="px-5 py-5 rounded-2xl font-semibold transition-transform active:scale-[0.98]"
                style={{ background: 'rgba(255,255,255,0.08)', color: '#8B95A1' }}
                title="ESC"
              >
                ■
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ── EDIT MODE ─────────────────────────────────────────────────────────────
  return (
    <main
      className="mode-enter min-h-screen"
      style={{ background: isDragOver ? '#EFF6FF' : '#F5F6F8', transition: 'background 0.15s' }}
      onDragEnter={onDragEnter} onDragLeave={onDragLeave} onDragOver={onDragOver} onDrop={onDrop}
    >
      {/* Drag overlay */}
      {isDragOver && (
        <div className="fixed inset-0 z-50 flex items-center justify-center pointer-events-none">
          <div className="bg-white rounded-3xl px-10 py-8 text-center shadow-2xl border-2 border-blue-400">
            <div className="text-5xl mb-3">🎵</div>
            <p className="text-xl font-bold" style={{ color: '#3182F6' }}>여기에 놓으세요</p>
            <p className="text-sm mt-1" style={{ color: '#8B95A1' }}>오디오 파일 드롭 → 새 큐로 추가</p>
          </div>
        </div>
      )}

      {/* Sticky header */}
      <div className="sticky top-0 z-10 bg-white" style={{ boxShadow: '0 1px 0 #E5E8EB' }}>
        <div className="max-w-7xl mx-auto px-4 sm:px-8 lg:px-12 py-3 sm:py-4">
          <div className="flex items-center gap-3 sm:gap-6">
            <button onClick={() => router.push('/')}
              className="w-9 h-9 flex-shrink-0 flex items-center justify-center rounded-full"
              style={{ background: '#F5F6F8', color: '#4E5968' }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6" /></svg>
            </button>
            <h1 className="text-lg font-bold flex-1 truncate" style={{ color: '#191F28' }}>{project.name}</h1>
            <div className="flex gap-1.5 p-1 rounded-xl flex-shrink-0" style={{ background: '#F5F6F8' }}>
              <button
                className="px-4 py-2 rounded-lg text-sm font-semibold"
                style={{ background: 'white', color: '#191F28', boxShadow: '0 1px 4px rgba(0,0,0,0.08)' }}>
                수정
              </button>
              <button onClick={enterRunMode}
                className="px-4 py-2 rounded-lg text-sm font-semibold transition-all"
                style={{ color: '#3182F6' }}>
                ▶ 실행
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-8 lg:px-12 pt-5 pb-24">
        {/* Desktop column headers */}
        {project.cues.length > 0 && (
          <div className="hidden md:grid gap-4 px-5 py-2 mb-1 text-xs font-semibold uppercase tracking-wider"
            style={{ gridTemplateColumns: '1.5rem 2.5rem 1fr 6.5rem 6.5rem 6.5rem', color: '#8B95A1' }}>
            <span></span>
            <span>#</span>
            <span>큐 이름</span>
            <span>페이드 인</span>
            <span>페이드 아웃</span>
            <span></span>
          </div>
        )}

        {/* Empty */}
        {project.cues.length === 0 && !uploading ? (
          <div
            className="flex flex-col items-center justify-center py-24 rounded-3xl border-2 border-dashed cursor-pointer"
            style={{ borderColor: '#E5E8EB' }}
            onClick={() => fileInputRef.current?.click()}>
            <div className="text-5xl mb-4">🎵</div>
            <p className="font-semibold" style={{ color: '#4E5968' }}>큐가 없어요</p>
            <p className="text-sm mt-1" style={{ color: '#8B95A1' }}>파일을 드래그하거나 클릭해서 추가</p>
          </div>
        ) : (
          <div className="space-y-2">
            {project.cues.map((cue, i) => {
              const isDraggingThis = cueDragId === cue.id;
              const isDropTarget = cueDragOverId === cue.id;
              return (
              <div key={cue.id}
                draggable
                onDragStart={e => onCueDragStart(e, cue.id)}
                onDragEnd={onCueDragEnd}
                onDragOver={e => onCueDragOver(e, cue.id)}
                onDrop={e => onCueDrop(e, cue.id)}
                className="bg-white rounded-2xl overflow-hidden transition-all"
                style={{
                  boxShadow: isDraggingThis ? 'none' : '0 1px 3px rgba(0,0,0,0.05)',
                  opacity: isDraggingThis ? 0.4 : 1,
                  borderTop: isDropTarget && cueDragOverPos === 'before' ? '2px solid #3182F6' : '2px solid transparent',
                  borderBottom: isDropTarget && cueDragOverPos === 'after' ? '2px solid #3182F6' : '2px solid transparent',
                }}>

                {/* ── DESKTOP ROW ── */}
                {editingId === cue.id ? (
                  <div className="hidden md:grid items-center gap-4 px-5 py-3"
                    style={{ gridTemplateColumns: '1.5rem 2.5rem 1fr 6.5rem 6.5rem 6.5rem' }}>
                    <span />
                    <span className="text-sm font-bold" style={{ color: '#B0B8C1' }}>{String(i + 1).padStart(2, '0')}</span>
                    <input autoFocus value={editingName}
                      onChange={e => setEditingName(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') saveEdit(); if (e.key === 'Escape') setEditingId(null); }}
                      onBlur={saveEdit}
                      className="rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
                      style={{ background: '#F5F6F8', border: 'none', color: '#191F28' }} />
                    <span /><span />
                    <button onClick={saveEdit} className="px-3 py-1.5 rounded-lg text-sm font-semibold text-white" style={{ background: '#3182F6' }}>저장</button>
                  </div>
                ) : (
                  <div className="hidden md:grid items-center gap-4 px-5 py-3"
                    style={{ gridTemplateColumns: '1.5rem 2.5rem 1fr 6.5rem 6.5rem 6.5rem' }}>
                    {/* Drag handle */}
                    <div className="cursor-grab active:cursor-grabbing flex items-center justify-center h-full" style={{ color: '#C8D0DA' }}>
                      <svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor">
                        <circle cx="3" cy="3" r="1.5"/><circle cx="9" cy="3" r="1.5"/>
                        <circle cx="3" cy="8" r="1.5"/><circle cx="9" cy="8" r="1.5"/>
                        <circle cx="3" cy="13" r="1.5"/><circle cx="9" cy="13" r="1.5"/>
                      </svg>
                    </div>
                    <span className="text-sm font-bold" style={{ color: '#B0B8C1' }}>{String(i + 1).padStart(2, '0')}</span>
                    <div>
                      <span
                        className="font-semibold text-sm cursor-pointer hover:text-blue-500 transition-colors"
                        style={{ color: '#191F28' }}
                        onClick={() => { setEditingId(cue.id); setEditingName(cue.name); }}>
                        {cue.name}
                      </span>
                      <span className="text-xs ml-2" style={{ color: '#B0B8C1' }}>{cue.files.length}개 파일</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <input type="number" min={0} max={60} step={0.1} value={cue.fade_in}
                        onChange={e => updateFade(cue.id, 'fade_in', parseFloat(e.target.value) || 0)}
                        className="w-14 text-sm text-center rounded-lg py-1 focus:outline-none focus:ring-2 focus:ring-blue-400"
                        style={{ background: '#F5F6F8', border: 'none', color: '#191F28' }} />
                      <span className="text-xs" style={{ color: '#8B95A1' }}>s</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <input type="number" min={0} max={60} step={0.1} value={cue.fade_out}
                        onChange={e => updateFade(cue.id, 'fade_out', parseFloat(e.target.value) || 0)}
                        className="w-14 text-sm text-center rounded-lg py-1 focus:outline-none focus:ring-2 focus:ring-blue-400"
                        style={{ background: '#F5F6F8', border: 'none', color: '#191F28' }} />
                      <span className="text-xs" style={{ color: '#8B95A1' }}>s</span>
                    </div>
                    <div className="flex items-center gap-1 justify-end">
                      <button onClick={() => deleteCue(cue.id)}
                        className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-red-50" style={{ color: '#F04452' }}>
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12" /></svg>
                      </button>
                    </div>
                  </div>
                )}

                {/* Desktop: file list under cue */}
                <div className="hidden md:block">
                  {cue.files.map(file => (
                    <div key={file.id} className="flex items-center gap-3 px-5 py-2 border-t" style={{ borderColor: '#F5F6F8' }}>
                      <span className="w-7 flex-shrink-0" />
                      <span className="text-xs" style={{ color: '#8B95A1' }}>🎵</span>
                      <span className="text-xs flex-1 truncate" style={{ color: '#4E5968' }}>{file.file_name}</span>
                      <span className="text-xs" style={{ color: '#B0B8C1' }}>vol {file.volume.toFixed(1)}</span>
                      <button onClick={() => deleteCueFile(cue.id, file.id)}
                        className="w-6 h-6 flex items-center justify-center rounded hover:bg-red-50 flex-shrink-0" style={{ color: '#F04452' }}>
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12" /></svg>
                      </button>
                    </div>
                  ))}
                  {/* Add file to this cue */}
                  <div className="px-5 py-2 border-t" style={{ borderColor: '#F5F6F8' }}>
                    <button
                      onClick={() => { setAddingFileTo(cue.id); addFileInputRef.current?.click(); }}
                      className="text-xs font-medium flex items-center gap-1.5 hover:text-blue-500 transition-colors"
                      style={{ color: '#B0B8C1' }}>
                      <span>+ 이 큐에 파일 추가</span>
                    </button>
                  </div>
                </div>

                {/* ── MOBILE CARD ── */}
                <div className="md:hidden">
                  {editingId === cue.id ? (
                    <div className="p-4 flex gap-2">
                      <input autoFocus value={editingName}
                        onChange={e => setEditingName(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') saveEdit(); if (e.key === 'Escape') setEditingId(null); }}
                        onBlur={saveEdit}
                        className="flex-1 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
                        style={{ background: '#F5F6F8', border: 'none', color: '#191F28' }} />
                      <button onClick={saveEdit} className="px-3 py-2 rounded-xl text-sm font-semibold text-white" style={{ background: '#3182F6' }}>저장</button>
                    </div>
                  ) : (
                    <div className="flex items-center px-3 py-3.5 gap-1">
                      {/* Mobile drag handle */}
                      <div className="cursor-grab active:cursor-grabbing flex-shrink-0 px-1 flex items-center" style={{ color: '#C8D0DA' }}>
                        <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor">
                          <circle cx="2.5" cy="2.5" r="1.5"/><circle cx="7.5" cy="2.5" r="1.5"/>
                          <circle cx="2.5" cy="7" r="1.5"/><circle cx="7.5" cy="7" r="1.5"/>
                          <circle cx="2.5" cy="11.5" r="1.5"/><circle cx="7.5" cy="11.5" r="1.5"/>
                        </svg>
                      </div>
                      <span className="text-sm font-bold w-7 flex-shrink-0" style={{ color: '#B0B8C1' }}>{String(i + 1).padStart(2, '0')}</span>
                      <div className="flex-1 min-w-0 mx-1 cursor-pointer" onClick={() => { setEditingId(cue.id); setEditingName(cue.name); }}>
                        <p className="font-semibold truncate text-sm" style={{ color: '#191F28' }}>{cue.name}</p>
                        <p className="text-xs mt-0.5" style={{ color: '#8B95A1' }}>{cue.files.length}개 파일</p>
                      </div>
                      <div className="flex items-center gap-0.5 flex-shrink-0">
                        <button onClick={() => setExpandedCue(expandedCue === cue.id ? null : cue.id)}
                          className="w-8 h-8 flex items-center justify-center rounded-lg"
                          style={{ color: expandedCue === cue.id ? '#3182F6' : '#B0B8C1' }}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M12 20h9M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z" />
                          </svg>
                        </button>
                        <button onClick={() => deleteCue(cue.id)} className="w-8 h-8 flex items-center justify-center rounded-lg" style={{ color: '#F04452' }}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12" /></svg>
                        </button>
                      </div>
                    </div>
                  )}
                  {expandedCue === cue.id && (
                    <div className="border-t px-4 pb-3 pt-2 space-y-2" style={{ borderColor: '#F5F6F8' }}>
                      {/* Fades */}
                      <div className="flex gap-4 mb-2">
                        <div className="flex flex-col gap-1">
                          <label className="text-xs font-medium" style={{ color: '#8B95A1' }}>페이드 인 (s)</label>
                          <input type="number" min={0} max={60} step={0.1} value={cue.fade_in}
                            onChange={e => updateFade(cue.id, 'fade_in', parseFloat(e.target.value) || 0)}
                            className="w-20 text-sm text-center rounded-lg py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-400"
                            style={{ background: '#F5F6F8', border: 'none', color: '#191F28' }} />
                        </div>
                        <div className="flex flex-col gap-1">
                          <label className="text-xs font-medium" style={{ color: '#8B95A1' }}>페이드 아웃 (s)</label>
                          <input type="number" min={0} max={60} step={0.1} value={cue.fade_out}
                            onChange={e => updateFade(cue.id, 'fade_out', parseFloat(e.target.value) || 0)}
                            className="w-20 text-sm text-center rounded-lg py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-400"
                            style={{ background: '#F5F6F8', border: 'none', color: '#191F28' }} />
                        </div>
                      </div>
                      {/* Files */}
                      {cue.files.map(file => (
                        <div key={file.id} className="flex items-center gap-2 py-1">
                          <span className="text-xs" style={{ color: '#8B95A1' }}>🎵</span>
                          <span className="text-xs flex-1 truncate" style={{ color: '#4E5968' }}>{file.file_name}</span>
                          <button onClick={() => deleteCueFile(cue.id, file.id)} className="w-6 h-6 flex items-center justify-center rounded" style={{ color: '#F04452' }}>
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12" /></svg>
                          </button>
                        </div>
                      ))}
                      <button
                        onClick={() => { setAddingFileTo(cue.id); addFileInputRef.current?.click(); }}
                        className="text-xs font-medium mt-1 flex items-center gap-1" style={{ color: '#3182F6' }}>
                        + 파일 추가
                      </button>
                    </div>
                  )}
                </div>
              </div>
              );
            })}

            {/* Upload progress */}
            {uploading && (
              <div className="bg-white rounded-2xl p-4" style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
                <div className="flex items-center justify-between mb-2">
                  <p className="text-sm font-medium truncate" style={{ color: '#191F28' }}>{uploadInfo}</p>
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

      {/* File inputs */}
      <input ref={fileInputRef} type="file" accept="audio/*,.mp3,.wav,.aac,.m4a,.flac,.ogg" multiple
        onChange={e => processFiles(Array.from(e.target.files ?? []))} className="hidden" />
      <input ref={addFileInputRef} type="file" accept="audio/*,.mp3,.wav,.aac,.m4a,.flac,.ogg" multiple
        onChange={e => { if (addingFileTo) processFiles(Array.from(e.target.files ?? []), addingFileTo); }} className="hidden" />

      {/* Bottom bar — only 큐 추가 */}
      <div className="fixed bottom-0 left-0 right-0 p-4 pb-6" style={{ background: 'linear-gradient(to top, #F5F6F8 70%, transparent)' }}>
        <div className="max-w-7xl mx-auto">
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="w-full sm:w-auto sm:px-10 py-4 rounded-2xl font-semibold text-white active:scale-[0.98] transition-transform disabled:opacity-50"
            style={{ background: '#3182F6', boxShadow: '0 4px 16px rgba(49,130,246,0.3)' }}>
            {uploading ? `업로드 중 ${uploadProgress}%` : '+ 큐 추가 (파일 선택)'}
          </button>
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
