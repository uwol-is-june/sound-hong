'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';

interface Project {
  id: string;
  name: string;
  created_at: number;
  cues: Array<{ id: string }>;
}

export default function Home() {
  const router = useRouter();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch('/api/projects')
      .then(r => r.json())
      .then(data => { setProjects(Array.isArray(data) ? data : []); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  async function createProject() {
    const name = newName.trim();
    if (!name || saving) return;
    setSaving(true);
    const id = crypto.randomUUID();
    await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, name, createdAt: Date.now() }),
    });
    setSaving(false);
    setNewName('');
    setCreating(false);
    router.push(`/project/${id}`);
  }

  async function deleteProject(e: React.MouseEvent, id: string) {
    e.stopPropagation();
    if (!confirm('프로젝트를 삭제할까요?')) return;
    await fetch(`/api/projects/${id}`, { method: 'DELETE' });
    setProjects(prev => prev.filter(p => p.id !== id));
  }

  return (
    <main className="min-h-screen" style={{ background: '#F5F6F8' }}>
      <div className="max-w-7xl mx-auto px-4 sm:px-8 lg:px-12 pt-12 pb-32">
        {/* Header */}
        <div className="flex items-end justify-between mb-10">
          <div>
            <h1 className="text-3xl font-bold" style={{ color: '#191F28' }}>sound-hong</h1>
            <p className="text-sm mt-1" style={{ color: '#8B95A1' }}>공연용 오디오 큐 매니저</p>
          </div>
          <button
            onClick={() => setCreating(true)}
            className="hidden sm:flex items-center gap-2 px-5 py-3 rounded-xl font-semibold text-white"
            style={{ background: '#3182F6', boxShadow: '0 4px 16px rgba(49,130,246,0.25)' }}
          >
            + 새 프로젝트
          </button>
        </div>

        {/* Projects grid */}
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map(i => (
              <div key={i} className="bg-white rounded-2xl h-24 animate-pulse" style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.06)' }} />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <div
            className="flex flex-col items-center justify-center py-28 rounded-3xl border-2 border-dashed cursor-pointer"
            style={{ borderColor: '#E5E8EB' }}
            onClick={() => setCreating(true)}
          >
            <div className="text-5xl mb-4">🎵</div>
            <p className="font-semibold text-lg" style={{ color: '#4E5968' }}>프로젝트가 없어요</p>
            <p className="text-sm mt-1" style={{ color: '#8B95A1' }}>클릭해서 새 공연을 만들어보세요</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {projects.map(project => (
              <div
                key={project.id}
                onClick={() => router.push(`/project/${project.id}`)}
                className="bg-white rounded-2xl p-5 flex flex-col gap-3 cursor-pointer active:scale-[0.98] hover:shadow-md transition-all"
                style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.06)' }}
              >
                <div className="flex items-start justify-between">
                  <div className="w-10 h-10 rounded-xl flex items-center justify-center text-xl" style={{ background: '#EFF6FF' }}>
                    🎵
                  </div>
                  <button
                    onClick={e => deleteProject(e, project.id)}
                    className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-red-50 transition-colors"
                    style={{ color: '#D1D5DB' }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M18 6L6 18M6 6l12 12" />
                    </svg>
                  </button>
                </div>
                <div>
                  <p className="font-semibold" style={{ color: '#191F28' }}>{project.name}</p>
                  <p className="text-sm mt-0.5" style={{ color: '#8B95A1' }}>큐 {project.cues?.length ?? 0}개</p>
                </div>
              </div>
            ))}

            {/* Add new card */}
            <button
              onClick={() => setCreating(true)}
              className="bg-white rounded-2xl p-5 flex flex-col items-center justify-center gap-2 border-2 border-dashed hover:border-blue-300 hover:bg-blue-50/30 transition-all min-h-[120px]"
              style={{ borderColor: '#E5E8EB', color: '#8B95A1' }}
            >
              <span className="text-2xl">+</span>
              <span className="text-sm font-medium">새 프로젝트</span>
            </button>
          </div>
        )}
      </div>

      {/* Mobile bottom CTA */}
      <div className="fixed bottom-0 left-0 right-0 p-4 sm:hidden" style={{ background: 'linear-gradient(to top, #F5F6F8 70%, transparent)' }}>
        <button
          onClick={() => setCreating(true)}
          className="w-full py-4 rounded-2xl font-semibold text-white"
          style={{ background: '#3182F6', boxShadow: '0 4px 16px rgba(49,130,246,0.3)' }}
        >
          + 새 프로젝트
        </button>
      </div>

      {/* Create Modal */}
      {creating && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center sm:items-center px-4"
          style={{ background: 'rgba(0,0,0,0.4)' }}
          onClick={() => setCreating(false)}
        >
          <div
            className="bg-white w-full max-w-sm rounded-3xl p-6"
            onClick={e => e.stopPropagation()}
          >
            <h2 className="text-lg font-bold mb-4" style={{ color: '#191F28' }}>새 프로젝트</h2>
            <input
              autoFocus
              value={newName}
              onChange={e => setNewName(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && createProject()}
              placeholder="공연 이름을 입력하세요"
              className="w-full rounded-xl px-4 py-3.5 text-base focus:outline-none focus:ring-2 focus:ring-blue-400"
              style={{ background: '#F5F6F8', color: '#191F28', border: 'none' }}
            />
            <div className="flex gap-3 mt-4">
              <button
                onClick={() => setCreating(false)}
                className="flex-1 py-3.5 rounded-xl font-medium"
                style={{ background: '#F5F6F8', color: '#4E5968' }}
              >
                취소
              </button>
              <button
                onClick={createProject}
                disabled={saving}
                className="flex-1 py-3.5 rounded-xl font-semibold text-white disabled:opacity-50"
                style={{ background: '#3182F6' }}
              >
                {saving ? '만드는 중...' : '만들기'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
