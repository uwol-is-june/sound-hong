export interface Project {
  id: string;
  name: string;
  createdAt: number;
  cues: Cue[];
}

export interface Cue {
  id: string;
  name: string;
  fileId: string;
  fileName: string;
}
