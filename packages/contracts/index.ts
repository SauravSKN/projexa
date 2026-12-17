export type Role = 'student' | 'mentor' | 'admin';

export type AccountStatus = 'active' | 'disabled';

export const ROLES: readonly Role[] = ['student', 'mentor', 'admin'] as const;

export const roleLabels: Record<Role, string> = {
  student: 'Student',
  mentor: 'Mentor',
  admin: 'Admin',
};

export interface Profile {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  status: AccountStatus;
  mustChangePassword: boolean;
  createdAt: string;
  enrollment: string | null;
  rollNumber: string | null;
  department: string | null;
  academicSessionId: string | null;
  academicSession: string | null;
  academicYear: string | null;
  semester: string | null;
  batch: string | null;
}

export interface NewAccountInput {
  fullName: string;
  email: string;
  role: 'student' | 'mentor';
  enrollment?: string;
  rollNumber?: string;
  department?: string;
  academicSessionId?: string;
  semester?: string;
  batch?: string;
}

export interface UpdateStudentAcademicsInput {
  enrollment: string;
  rollNumber?: string;
  department: string;
  academicSessionId?: string | null;
  semester?: string;
  batch?: string;
}

export interface ProvisionedAccount {
  user: Profile;
  temporaryPassword: string;
  temporaryUntil: string;
}

export interface UserPage {
  users: Profile[];
  total: number;
  page: number;
  pageSize: number;
  hasNext: boolean;
}

export interface AcademicSessionOption {
  id: string;
  code: string;
  label: string;
  academicYear: string;
  semester: string;
  department: string;
  eligibleBatches: string[];
  state: 'draft' | 'active' | 'closed';
  open: boolean;
}

export interface ImportRow {
  line: number;
  data: {
    fullName: string;
    email: string;
    enrollment: string;
    rollNumber?: string;
    department: string;
    batch: string;
    sessionCode: string;
  };
  errors: string[];
}

export interface ImportRowResult {
  line: number;
  email: string;
  outcome: 'created' | 'skipped' | 'failed';
  messages: string[];
  user?: Profile;
  temporaryPassword?: string;
  temporaryUntil?: string;
}

export interface ImportResult {
  created: number;
  skipped: number;
  failed: number;
  results: ImportRowResult[];
}

export interface AuditEvent {
  id: number;
  action: string;
  reason: string | null;
  createdAt: string;
  actorName: string | null;
  targetName: string | null;
}

export interface HealthResponse {
  status: 'ok';
  database: 'connected';
  roles: Role[];
  timestamp: string;
}

export type ApiEnvelope<T> =
  | { success: true; data: T }
  | { success: false; error: { code: string; message: string; details?: unknown } };
