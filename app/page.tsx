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
      <div className="max-w-md mx-auto px-4 pt-14 pb-32">
        <div className="mb-8">
          <h1 className="text-2xl font-bold" style={{ color: '#191F28' }}>sound-hong</h1>
          <p className="text-sm mt-1" style={{ color: '#8B95A1' }}>공연용 오디오 큐 매니저</p>
        </div>

        {loading ? (
          <div className="space-y-3">
            {[1, 2].map(i => (
              <div key={i} className="bg-white rounded-2xl p-5 h-20 animate-pulse" style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.06)' }} />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <div className="text-center py-20">
            <div className="text-5xl mb-4">🎵</div>
            <p className="font-medium" style={{ color: '#4E5968' }}>프로젝트가 없어요</p>
            <p className="text-sm mt-1" style={{ color: '#8B95A1' }}>아래 버튼으로 새 공연을 만들어보세요</p>
          </div>
        ) : (
          <div className="space-y-3">
            {projects.map(project => (
              <div
                key={project.id}
                onClick={() => router.push(`/project/${project.id}`)}
                className="bg-white rounded-2xl p-5 flex items-center justify-between cursor-pointer active:scale-[0.98] transition-transform"
                style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.06)' }}
              >
                <div>
                  <p className="font-semibold" style={{ color: '#191F28' }}>{project.name}</p>
                  <p className="text-sm mt-0.5" style={{ color: '#8B95A1' }}>큐 {project.cues?.length ?? 0}개</p>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    onClick={e => deleteProject(e, project.id)}
                    className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100"
                    style={{ color: '#B0B8C1' }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <polyline points="3 6 5 6 21 6" />
                      <path d="M19 6l-1 14H6L5 6" />
                      <path d="M10 11v6M14 11v6" />
                      <path d="M9 6V4h6v2" />
                    </svg>
                  </button>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#B0B8C1" strokeWidth="2">
                    <path d="M9 18l6-6-6-6" />
                  </svg>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Bottom CTA */}
      <div className="fixed bottom-0 left-0 right-0 p-4" style={{ background: 'linear-gradient(to top, #F5F6F8 70%, transparent)' }}>
        <div className="max-w-md mx-auto">
          <button
            onClick={() => setCreating(true)}
            className="w-full py-4 rounded-2xl font-semibold text-white active:scale-[0.98] transition-transform"
            style={{ background: '#3182F6', boxShadow: '0 4px 16px rgba(49,130,246,0.3)' }}
          >
            + 새 프로젝트
          </button>
        </div>
      </div>

      {/* Create Modal */}
      {creating && (
        <div
          className="fixed inset-0 z-50 flex items-end"
          style={{ background: 'rgba(0,0,0,0.4)' }}
          onClick={() => setCreating(false)}
        >
          <div className="bg-white w-full rounded-t-3xl p-6" onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-bold mb-4" style={{ color: '#191F28' }}>새 프로젝트</h2>
            <input
              autoFocus
              value={newName}
              onChange={e => setNewName(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && createProject()}
              placeholder="공연 이름을 입력하세요"
              className="w-full rounded-xl px-4 py-3.5 text-base focus:outline-none focus:ring-2"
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
