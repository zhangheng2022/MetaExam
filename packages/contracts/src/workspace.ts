export interface WorkspaceTask {
  id: string;
  name: string;
  kind: 'exam' | 'paper';
  state: 'in_progress' | 'scheduled' | 'pending' | 'draft';
}
export interface WorkspaceGroup {
  key: 'student-exams' | 'grading' | 'exam-drafts' | 'paper-drafts';
  audience: 'student' | 'teacher' | 'admin';
  total: number;
  items: WorkspaceTask[];
}
export interface WorkspaceSummary {
  groups: WorkspaceGroup[];
}
